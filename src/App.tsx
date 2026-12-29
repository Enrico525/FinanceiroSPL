import { useEffect, useMemo, useRef, useState } from "react";
import { caixasDosRepresados } from "./represados";
import { ApagarPeloLink } from "./components/ApagarPeloLink";
import { apagarRepresados, concluirConferencia, pedirApagarRepresados, buscarUsuario, listarContas, SESSAO_ENCERRADA, type Represados, ErroApi, guardarRepresados, lerConferencia, listarRepresados, sair, salvarConferencia } from "./api";
import { PAGINAS } from "./paginas";
import type { Pagina as PaginaLiberavel, AcaoConferencia, Conferencia, DecisoesConferencia, ItemLog } from "../shared/contrato";
import { alertar, esquecerAlertas } from "./alerta";
import { lerPdf, ErroLeitura } from "./pdf/extrair";
import { juntarPdfs } from "./pdf/juntar";
import { extratosNaoLidos, lerRecibos, lerRepasses, type Recibo, type Repasse } from "./nido/ler";
import { type Conta, type Manual, conferirSem, extratosSemDestino, idRepasse, jaPagosAntes, reais, separarRepresados, trocarRepasses } from "./nido/conferir";
import { AvisoAtualizacao } from "./components/AvisoAtualizacao";
import { SeletorPdf, type ArquivoLido } from "./components/SeletorPdf";
import { Resultado } from "./components/Resultado";
import { Login } from "./components/Login";
import { Chat } from "./components/Chat";
import { copiaDoContrato } from "./copia";
import { AvisosDeErro } from "./components/AvisosDeErro";
import { Administrador } from "./components/Administrador";
import { Configuracoes } from "./components/Configuracoes";
import { TrocarSenha } from "./components/TrocarSenha";
import { AvisoContas, Calendario } from "./components/Calendario";
import { Areas } from "./components/Areas";
import { Carregando } from "./components/Carregando";
import type { Conta as ContaAPagar } from "../shared/contrato";

type Lado = "recibos" | "repasses" | "anteriores";
/** geral: todos os extratos de uma vez. um: um extrato por vez, mantendo os recibos carregados. */
export type Modo = "geral" | "um";
type Pagina = PaginaLiberavel | "admin";
// Código da caixa dos represados no endereço: a chave é nome de proprietário, que não deve ir para o histórico.
const codigoCaixa = (chave: string) => [...chave].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7).toString(36);
type Arquivos = { recibos: ArquivoLido<Recibo>[]; repasses: ArquivoLido<Repasse>[]; anteriores: ArquivoLido<Repasse>[] };
const VAZIO: Arquivos = { recibos: [], repasses: [], anteriores: [] };

const LADOS = {
  recibos: { rotulo: "Recibos do Locatário", plural: "recibos", titulo: "Recibo do Locatário", ler: lerRecibos },
  repasses: { rotulo: "Extratos de Repasse", plural: "extratos", titulo: "Extrato de Repasse", ler: lerRepasses },
  // Extratos de lotes já pagos: só para achar repasse que voltou num lote novo (não entram na conferência).
  anteriores: { rotulo: "Lotes anteriores já pagos (opcional)", plural: "extratos", titulo: "Extrato de Repasse", ler: lerRepasses },
} as const;

export function App() {
  const [usuario, setUsuario] = useState<string | null>(null);
  const [desenvolvimento, setDesenvolvimento] = useState(false);
  // Só para mostrar a rodinha "Administrador": quem decide é o Worker (ADMIN_EMAIL).
  const [admin, setAdmin] = useState(false);
  const [principal, setPrincipal] = useState(false);
  const [master, setMaster] = useState(false);
  const [trocarSenha, setTrocarSenha] = useState(false);
  // Páginas que os grupos de acesso liberam (o Worker confere de novo em cada chamada).
  const [liberadas, setLiberadas] = useState<PaginaLiberavel[] | null>(null);
  const [chatNovas, setChatNovas] = useState(0);
  const [avisoSair, setAvisoSair] = useState(false);
  // Calendário de contas: carregado para quem tem a página, para o aviso de vencidas aparecer em qualquer página.
  const [contas, setContas] = useState<ContaAPagar[] | null>(null);
  const veCalendario = !!liberadas?.includes("calendario");
  const recarregarContas = () => listarContas().then(setContas);
  const [erroSessao, setErroSessao] = useState<string | null>(null);
  const [naoLogado, setNaoLogado] = useState(false);
  // Link do Telegram "Pedir para apagar" (#apagar=token): guardado antes do login, abre o pop-up depois.
  const [linkApagar, setLinkApagar] = useState(() => (location.hash.startsWith("#apagar=") ? location.hash.slice("#apagar=".length) : ""));
  const [arquivos, setArquivos] = useState<Arquivos>(VAZIO);
  // Dados lidos da conferência em tela (só em memória): permitem remover ou adicionar extratos e analisar de novo.
  const [base, setBase] = useState<{ recibos: Recibo[]; repasses: Repasse[]; anteriores: Repasse[] } | null>(null);
  const [removidos, setRemovidos] = useState<Set<string>>(new Set());
  // Já pagos em lote anterior saem da soma sozinhos; `liberados` são os que a pessoa confirmou que ainda deve pagar.
  const [liberados, setLiberados] = useState<Set<string>>(new Set());
  const jaPagos = useMemo(() => (base ? jaPagosAntes(base.repasses, base.anteriores) : []), [base]);
  // A página fica no endereço (#geral, #represados/<caixa>[/conferindo]) para o F5 voltar a ela; nada é guardado no navegador.
  const [pagina, setPagina] = useState<Pagina>(() => {
    const h = location.hash.slice(1).split("/")[0];
    return h === "admin" || PAGINAS.some((p) => p.id === h) ? (h as Pagina) : "geral";
  });
  const caixaDoEndereco = useRef(location.hash.startsWith("#represados/") ? location.hash.split("/").slice(1) : []);
  const modo: Modo = pagina === "um" ? "um" : "geral";
  // Represados guardados no banco (todas as usuárias veem os mesmos); `usados` são os ids da conferência em tela.
  const [represados, setRepresados] = useState<Represados | null>(null);
  // Conferência dos represados: uma caixa por vez (chave = grupo dos partilhados, ou o nome sem acento/maiúscula).
  const [selecionado, setSelecionado] = useState<string | null>(null);
  // Caixa aberta na página Represados (null = os cartões de todos os proprietários).
  const [aberto, setAberto] = useState<string | null>(null);
  const [usados, setUsados] = useState<number[]>([]);
  const [avisoRepresados, setAvisoRepresados] = useState("");
  // Proprietários represados que a conferência do dia separou e guardou no banco.
  const [separados, setSeparados] = useState<Repasse[]>([]);
  // Decisões do relatório: divergências aceitas (id do caso), trocas de conta (chaveRepasse) e lançamentos manuais.
  const [aceitos, setAceitos] = useState<Set<string>>(new Set());
  const [escolhas, setEscolhas] = useState<Record<string, Conta>>({});
  const [manuais, setManuais] = useState<Manual[]>([]);
  // "Repasses juntados" é a conferência do dia compartilhada pelas usuárias (guardada no Supabase até concluir).
  const compartilhada = pagina === "geral" && !!liberadas?.includes("geral");
  const [avisoConferencia, setAvisoConferencia] = useState("");
  const decisoes: DecisoesConferencia = useMemo(
    () => ({ removidos: [...removidos], liberados: [...liberados], separados, aceitos: [...aceitos], escolhas, manuais }),
    [removidos, liberados, separados, aceitos, escolhas, manuais],
  );
  // Fora da conferência: excluídos pela pessoa e já pagos em lote anterior que ela não liberou.
  const fora = useMemo(() => new Set([...removidos, ...jaPagos.map((j) => j.id).filter((id) => !liberados.has(id))]), [removidos, jaPagos, liberados]);
  const casos = useMemo(
    () =>
      base &&
      conferirSem(
        base.recibos,
        base.repasses,
        fora,
        // Metade represada separada nesta leva, ou caixa dos represados (a outra metade é paga no dia): falta esperada.
        new Set((pagina === "represados" ? base.repasses : separados).map((r) => r.contrato)),
      ),
    [base, fora, pagina, separados],
  );
  // Alerta no Telegram (possível bug): extrato que sumiu da conferência ou foi contado duas vezes.
  useEffect(() => {
    if (!base || !casos) return;
    const { perdidos, repetidos } = extratosSemDestino(base.repasses.filter((r) => !fora.has(idRepasse(r))), casos);
    alertar([
      ...perdidos.map((p) => ({ categoria: "extrato_perdido" as const, contrato: p.contrato, extrato: p.numero, detalhe: "" })),
      ...repetidos.map((p) => ({ categoria: "extrato_repetido" as const, contrato: p.contrato, extrato: p.numero, detalhe: "" })),
    ]);
  }, [casos]);
  // Erro de JavaScript não tratado em qualquer tela: só o tipo do erro (a mensagem pode ter dados do PDF).
  useEffect(() => {
    const aoErro = (e: ErrorEvent | PromiseRejectionEvent) => {
      const erro = "reason" in e ? e.reason : e.error;
      // Sem objeto de erro (extensão do navegador, "ResizeObserver loop"…): não é do app.
      if (erro instanceof Error) alertar([{ categoria: "erro_tela", contrato: "", extrato: "", detalhe: erro.name.slice(0, 60) }]);
    };
    window.addEventListener("error", aoErro);
    window.addEventListener("unhandledrejection", aoErro);
    return () => {
      window.removeEventListener("error", aoErro);
      window.removeEventListener("unhandledrejection", aoErro);
    };
  }, []);
  const recarregarRepresados = () =>
    listarRepresados().then(setRepresados, (e: Error) => setAvisoRepresados(e.message));
  useEffect(() => {
    if (pagina === "represados" && usuario) recarregarRepresados();
  }, [pagina, usuario]);
  const proximoId = useRef(0);

  useEffect(() => {
    buscarUsuario()
      .then((u) => {
        setUsuario(u.usuario);
        setDesenvolvimento(u.desenvolvimento);
        setAdmin(!!u.admin);
        setPrincipal(!!u.principal);
        setMaster(!!u.master);
        setTrocarSenha(!!u.trocarSenha);
        setLiberadas(u.paginas);
        setChatNovas(u.chatNovas);
      })
      .catch((e: Error) => {
        if (e instanceof ErroApi && e.codigo === "nao_autenticado") setNaoLogado(true);
        else setErroSessao(e.message);
      });
  }, []);

  // Sincronização: `atual` tem o estado da última renderização (os timers leem daqui); `salvo`, o JSON do que o banco
  // tem (o que veio do banco não volta para ele); `pendente`, o salvamento esperando 1 s sem cliques.
  const atual = useRef({ base, decisoes, versao: null as number | null });
  atual.current.base = base;
  atual.current.decisoes = decisoes;
  const salvo = useRef({ base: "", decisoes: "" });
  const pendente = useRef<number | undefined>(undefined);
  const fila = useRef<Promise<void>>(Promise.resolve());
  const acoes = useRef<ItemLog[]>([]);
  // Os objetos internos vêm do banco por referência; só a ordem das chaves de topo do jsonb muda.
  const jsonDecisoes = (d: DecisoesConferencia) => JSON.stringify([d.removidos, d.liberados, d.separados, d.aceitos, d.escolhas, d.manuais]);
  // Log sem nome, CPF, conta nem valor: só os números de contrato e extrato.
  const anotar = (acao: AcaoConferencia, contrato = "", extrato = "") => {
    if (compartilhada) acoes.current.push({ acao, contrato: contrato.replace(/[^0-9, ]/g, ""), extrato: extrato.replace(/[^0-9, ]/g, "") });
  };
  const doId = (id: string) => ({ contrato: base?.repasses.find((r) => idRepasse(r) === id)?.contrato ?? "", extrato: id.split("|")[0] });

  const esquecerConferencia = () => {
    clearTimeout(pendente.current);
    pendente.current = undefined;
    atual.current.versao = null;
    salvo.current = { base: "", decisoes: "" };
    acoes.current = [];
  };

  const limparTudo = () => {
    esquecerConferencia();
    setArquivos(VAZIO);
    setBase(null);
    setRemovidos(new Set());
    setLiberados(new Set());
    setAceitos(new Set());
    setEscolhas({});
    setManuais([]);
    setSelecionado(null);
    setUsados([]);
    setSeparados([]);
    esquecerAlertas();
  };

  const aplicar = (c: Conferencia | null, tudo: boolean) => {
    if (!c) {
      if (atual.current.versao !== null || tudo) {
        limparTudo();
        setAvisoConferencia("A conferência do dia foi concluída ou apagada (por outra pessoa, pela limpeza da meia-noite ou pelo administrador).");
      }
      return;
    }
    atual.current.versao = c.versao;
    salvo.current = { base: JSON.stringify(c.base), decisoes: jsonDecisoes(c.decisoes) };
    setBase(c.base);
    setRemovidos(new Set(c.decisoes.removidos));
    setLiberados(new Set(c.decisoes.liberados));
    setSeparados(c.decisoes.separados);
    setAceitos(new Set(c.decisoes.aceitos));
    setEscolhas(c.decisoes.escolhas);
    setManuais(c.decisoes.manuais);
  };

  // Busca o que a outra pessoa mudou. Com salvamento esperando, não busca: o clique daqui vale (e o banco avisa conflito).
  // `tudo`: baixa tudo de novo, mesmo na mesma versão (depois de um conflito).
  const buscar = async (tudo = false) => {
    if (pendente.current) return;
    try {
      const r = await lerConferencia(tudo ? null : atual.current.versao);
      if (!("mesma" in r) && !pendente.current) aplicar(r.conferencia, tudo);
      setAvisoConferencia((a) => (a.startsWith("Não foi possível buscar") ? "" : a));
    } catch (e) {
      setAvisoConferencia(`Não foi possível buscar a conferência do dia. ${(e as Error).message}`);
    }
  };

  const salvar = async () => {
    pendente.current = undefined;
    const { base: b, decisoes: d, versao } = atual.current;
    if (!b) return;
    const jb = JSON.stringify(b);
    const jd = jsonDecisoes(d);
    if (versao !== null && jb === salvo.current.base && jd === salvo.current.decisoes) return;
    const feitas = acoes.current.splice(0);
    try {
      const r = await salvarConferencia({ versao, base: versao === null || jb !== salvo.current.base ? b : undefined, decisoes: d, acoes: feitas });
      atual.current.versao = r.versao;
      salvo.current = { base: jb, decisoes: jd };
      setAvisoConferencia("");
    } catch (e) {
      if (e instanceof ErroApi && e.codigo === "conferencia_mudou") {
        setAvisoConferencia(e.message);
        await buscar(true);
      } else {
        acoes.current.unshift(...feitas);
        setAvisoConferencia(`A última mudança não foi salva (continua só nesta tela). ${(e as Error).message}`);
      }
    }
  };
  // Manda já o que estava esperando (antes de sair da página ou concluir).
  const descarregar = () => {
    if (!pendente.current) return fila.current;
    clearTimeout(pendente.current);
    return (fila.current = fila.current.then(salvar));
  };

  // "Concluir conferência": não apaga do banco; vai para as concluídas do dia (o administrador vê por 7 dias) e a
  // tela fica limpa para outra conferência.
  const [concluindo, setConcluindo] = useState(false);
  const concluirDoDia = async () => {
    if (!confirm("Concluir a conferência? A tela fica limpa para outra conferência; o administrador continua vendo esta por 7 dias.")) return;
    setConcluindo(true);
    try {
      // Salva de novo o que está na tela, mesmo depois de um salvamento que falhou: senão concluiria a versão velha do banco.
      const naTela = { base: JSON.stringify(atual.current.base), decisoes: jsonDecisoes(atual.current.decisoes) };
      clearTimeout(pendente.current);
      await (fila.current = fila.current.then(salvar));
      if (naTela.base !== salvo.current.base || naTela.decisoes !== salvo.current.decisoes)
        throw new Error("Nada foi concluído: a última mudança não foi salva no banco. Veja o aviso no topo da página e tente de novo.");
      const versao = atual.current.versao;
      if (versao === null) throw new Error("A conferência ainda não foi salva no banco. Tente de novo em alguns segundos.");
      await concluirConferencia(versao);
      limparTudo();
      setAvisoConferencia("Conferência concluída. Pode começar outra.");
    } catch (e) {
      alert((e as Error).message);
      if (e instanceof ErroApi && e.codigo === "conferencia_mudou") await buscar(true);
    } finally {
      setConcluindo(false);
    }
  };

  useEffect(() => {
    if (!compartilhada || !base) return;
    if (atual.current.versao !== null && JSON.stringify(base) === salvo.current.base && jsonDecisoes(decisoes) === salvo.current.decisoes) return;
    clearTimeout(pendente.current);
    pendente.current = window.setTimeout(() => (fila.current = fila.current.then(salvar)), 1000);
  }, [base, decisoes, compartilhada]);

  // Ao abrir "Repasses juntados", a cada 30 s com a aba à vista e ao voltar para ela: busca a conferência do dia.
  useEffect(() => {
    if (!compartilhada || !usuario) return;
    buscar();
    const aoVoltar = () => document.visibilityState === "visible" && buscar();
    const timer = window.setInterval(() => document.visibilityState === "visible" && buscar(), 30_000);
    document.addEventListener("visibilitychange", aoVoltar);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", aoVoltar);
    };
  }, [compartilhada, usuario]);

  // Limpeza de melhor esforço ao sair da página.
  useEffect(() => {
    // Antes, manda o salvamento que estava esperando (melhor esforço: o navegador pode cortar).
    const aoSair = () => {
      if (pendente.current) {
        clearTimeout(pendente.current);
        salvar();
      }
      limparTudo();
    };
    window.addEventListener("pagehide", aoSair);
    return () => window.removeEventListener("pagehide", aoSair);
  }, []);

  // Atualiza um arquivo pelo id; se ele já foi removido, a leitura que terminou depois é descartada.
  const atualizar = (lado: Lado, id: number, novo: ArquivoLido<Recibo> | ArquivoLido<Repasse>) =>
    setArquivos((s) => ({ ...s, [lado]: s[lado].map((a) => (a.id === id ? novo : a)) }));

  const adicionar = async (lado: Lado, lista: File[]) => {
    const novos = lista.map((arquivo) => ({ id: ++proximoId.current, nome: arquivo.name, arquivo }));
    setArquivos((s) => ({
      ...s,
      [lado]: [...s[lado], ...novos.map(({ id, nome }) => ({ id, nome, estado: "lendo" as const }))],
    }));
    for (const { id, nome, arquivo } of novos) {
      try {
        const doc = await lerPdf(arquivo);
        if (doc.possivelmenteDigitalizado)
          throw new ErroLeitura(
            "Este PDF não tem texto (provavelmente foi gerado por “Imprimir”). Exporte o relatório direto do NIDO.",
          );
        const registros = LADOS[lado]
          .ler(doc.paginas, nome)
          .map((r) => ({ ...r, origem: doc.paginas[r.pagina - 1]?.origem }));
        if (!registros.length)
          throw new ErroLeitura(`Nenhum “${LADOS[lado].titulo}” encontrado. Confira se este é o relatório certo do NIDO.`);
        // Dupla checagem: um extrato que fica sem ler some da soma em silêncio, então o arquivo inteiro é recusado.
        const faltam = lado === "recibos" ? "" : extratosNaoLidos(doc.paginas, registros as Repasse[]);
        if (faltam) {
          alertar([{ categoria: "leitura", contrato: "", extrato: "", detalhe: faltam.slice(0, 300) }]);
          throw new ErroLeitura(
            `A contagem do PDF não bateu com a leitura: ${faltam}. A soma ficaria errada, por isso o arquivo foi recusado. Exporte de novo do NIDO ou mande cada extrato em um PDF.`,
          );
        }
        const ok = { id, nome, estado: "ok", paginas: doc.paginas.length, registros, arquivo } as ArquivoLido<Recibo>;
        atualizar(lado, id, ok);
      } catch (e) {
        // lerPdf só lança ErroLeitura: outro erro aqui é bug na leitura do NIDO (só o tipo do erro vai no alerta).
        if (!(e instanceof ErroLeitura)) alertar([{ categoria: "inesperado", contrato: "", extrato: "", detalhe: `${LADOS[lado].titulo} · ${(e as Error)?.name ?? "erro"}` }]);
        const mensagem = e instanceof ErroLeitura ? e.message : "Não foi possível ler o PDF.";
        atualizar(lado, id, { id, nome, estado: "erro", mensagem });
      }
    }
  };

  const remover = (lado: Lado, id: number) =>
    setArquivos((s) => ({ ...s, [lado]: s[lado].filter((a) => a.id !== id) }));

  // O PDF juntado é só baixado para o computador; o app não guarda nada.
  const juntarRepasses = async () => {
    try {
      const bytes = await juntarPdfs(arquivos.repasses.flatMap((a) => (a.estado === "ok" ? [a.arquivo] : [])));
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/pdf" }));
      link.download = `Extratos de Repasse - ${new Date().toLocaleDateString("pt-BR").replaceAll("/", "-")}.pdf`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    } catch (e) {
      alert(e instanceof ErroLeitura ? e.message : "Não foi possível juntar os PDFs.");
    }
  };

  const lidos = <T,>(lista: ArquivoLido<T>[]) => lista.flatMap((a) => (a.estado === "ok" ? a.registros : []));
  const todos = [...arquivos.recibos, ...arquivos.repasses, ...arquivos.anteriores];
  const prontos =
    !todos.some((a) => a.estado !== "ok") && lidos(arquivos.recibos).length > 0 && lidos(arquivos.repasses).length > 0;

  const [separando, setSeparando] = useState(false);
  /**
   * Tira da conferência os extratos dos proprietários represados (e os recibos só deles) e guarda no banco.
   * Se o banco falhar, devolve null e a conferência não começa: um represado não pode cair no pagamento do dia.
   */
  // `contexto`: extratos que já estão na conferência (do dia e represados separados), só para saber de quem é o
  // contrato de um recibo enviado depois; não são guardados de novo nem voltam.
  const separar = async (recibos: Recibo[], repasses: Repasse[], contexto: Repasse[] = []) => {
    setSeparando(true);
    try {
      const { itens, nomes } = await listarRepresados();
      const s = separarRepresados(recibos, [...repasses, ...contexto], nomes, itens.map((i) => i.dados));
      const enviados = new Set(repasses);
      const guardar = { recibos: s.guardar.recibos, repasses: s.guardar.repasses.filter((r) => enviados.has(r)) };
      if (guardar.recibos.length + guardar.repasses.length) await guardarRepresados(guardar);
      // Um por extrato (número + proprietário): "Analisar de novo" com o mesmo extrato não repete a linha.
      const novosSeparados = s.separados.filter((r) => enviados.has(r));
      if (novosSeparados.length) setSeparados((antes) => [...new Map([...antes, ...novosSeparados].map((r) => [idRepasse(r), r])).values()]);
      return { recibos: s.ficam.recibos, repasses: s.ficam.repasses.filter((r) => enviados.has(r)) };
    } catch (e) {
      alert(`Não foi possível separar os represados, por isso a conferência não começou. ${(e as Error).message}`);
      return null;
    } finally {
      setSeparando(false);
    }
  };

  const iniciar = async () => {
    const ficam = await separar(lidos(arquivos.recibos), lidos(arquivos.repasses));
    if (!ficam) return;
    setBase({ ...ficam, anteriores: lidos(arquivos.anteriores) });
    setRemovidos(new Set());
    setLiberados(new Set());
    anotar("conferiu");
    // A lista de arquivos é esvaziada; os dados lidos ficam em `base` enquanto o resultado está na tela.
    // No modo "um", os recibos ficam carregados para o próximo extrato.
    setArquivos(modo === "um" ? { ...arquivos, repasses: [] } : VAZIO);
  };

  // Recibos e extratos adicionados com o resultado na tela: o que havia do mesmo contrato e vencimento sai (menos a
  // parte de outro proprietário, `trocarRepasses`) e entram os novos (versão corrigida, 01/12/2026; recibos esquecidos, 02/12/2026); os outros contratos e os
  // outros vencimentos do contrato continuam. No modo "um", os recibos carregados são os da conferência.
  const recibosExtras = modo === "um" ? [] : arquivos.recibos;
  const analisarDeNovo = async () => {
    const enviados = lidos(arquivos.repasses);
    const ficam = await separar(lidos(recibosExtras), enviados, [...(base?.repasses ?? []), ...separados]);
    if (!ficam) return;
    const novos = ficam.repasses;
    const ids = new Set(novos.map(idRepasse));
    const chave = (r: { contrato: string; vencimento: string }) => `${r.contrato}|${r.vencimento}`;
    const recibosTrocados = new Set(ficam.recibos.map(chave));
    setBase(
      (b) =>
        b && {
          ...b,
          recibos: [...b.recibos.filter((r) => !recibosTrocados.has(chave(r))), ...ficam.recibos],
          repasses: trocarRepasses(b.repasses, novos),
        },
    );
    setRemovidos((s) => new Set([...s].filter((id) => !ids.has(id))));
    // O "conferido manualmente" valia para os documentos de antes: o contrato que mudou volta a ser apontado.
    const mudaram = new Set([...novos, ...ficam.recibos].map(chave));
    setAceitos((s) => new Set([...s].filter((id) => !mudaram.has(id.split("|", 2).join("|")))));
    setArquivos((s) => ({ ...s, repasses: [], recibos: modo === "um" ? s.recibos : [] }));
    const contratos = [...new Set([...ficam.recibos, ...enviados].map((r) => r.contrato))];
    anotar("analisou_de_novo", contratos.join(", "), enviados.map((r) => r.numero).join(", "));
  };
  const extras = [...recibosExtras, ...arquivos.repasses];
  const extrasProntos = extras.length > 0 && extras.every((a) => a.estado === "ok");

  const grupos = caixasDosRepresados(represados);
  const grupoEmTela = grupos.find((g) => g.chave === selecionado);

  const conferirRepresado = (chave: string) => {
    const g = grupos.find((x) => x.chave === chave);
    if (!g) return;
    const recibos = g.contratos.flatMap((c) => c.recibos);
    setSelecionado(chave);
    setUsados(g.ids);
    setBase({ recibos: recibos.map((r) => r.dados), repasses: g.repasses.map((r) => r.dados), anteriores: [] });
    setRemovidos(new Set());
    setLiberados(new Set());
    setAvisoRepresados("");
  };

  useEffect(() => {
    if (linkApagar) return;
    const caixa = pagina === "represados" && aberto ? `/${codigoCaixa(aberto)}${selecionado ? "/conferindo" : ""}` : "";
    history.replaceState(null, "", `#${pagina}${caixa}`);
  }, [pagina, linkApagar, aberto, selecionado]);
  // F5: reabre a caixa do endereço (e a conferência dela, sem as decisões da tela) quando os represados chegam.
  useEffect(() => {
    const [codigo, conferindo] = caixaDoEndereco.current;
    if (!represados || !codigo) return;
    caixaDoEndereco.current = [];
    const g = grupos.find((x) => codigoCaixa(x.chave) === codigo);
    if (!g) return;
    setAberto(g.chave);
    if (conferindo && g.repasses.length) conferirRepresado(g.chave);
  }, [represados]);

  const concluirRepresados = async () => {
    if (!confirm(`Concluir a conferência de ${grupoEmTela?.nome} e apagar do banco os ${usados.length} documentos dela? Uma cópia fica 7 dias na página Administrador.`)) return;
    try {
      await apagarRepresados(usados);
      limparTudo();
      setAberto(null);
      setAvisoRepresados("Conferência concluída: os dados foram apagados do banco (uma cópia fica 7 dias na página Administrador).");
      await recarregarRepresados();
    } catch (e) {
      alert((e as Error).message);
    }
  };

  // Em vez de apagar, pede ao responsável: chega no Telegram com o link para ele confirmar no app.
  const [pedindo, setPedindo] = useState(false);
  const pedirApagar = async () => {
    if (!confirm(`Pedir ao responsável para apagar os ${usados.length} documentos de ${grupoEmTela?.nome}? Ele recebe no Telegram e confirma.`)) return;
    setPedindo(true);
    try {
      await pedirApagarRepresados(usados);
      limparTudo();
      setAberto(null);
      setAvisoRepresados("Pedido enviado: o responsável recebeu no Telegram e vai apagar.");
    } catch (e) {
      alert((e as Error).message);
    } finally {
      setPedindo(false);
    }
  };

  const pedirLimpeza = () => {
    if (casos && !confirm("Começar uma nova conferência? O resultado atual não poderá ser recuperado.")) return;
    limparTudo();
  };

  const trocarPagina = async (novo: Pagina) => {
    if (novo === pagina) return;
    // Em "Repasses juntados" o resultado fica guardado no banco; só os PDFs escolhidos e não conferidos se perdem.
    if (pagina === "represados") {
      // Os represados ficam no banco e reabrem iguais; só as decisões feitas na tela se perdem.
      const mexeu = removidos.size || liberados.size || aceitos.size || manuais.length || Object.keys(escolhas).length;
      if (mexeu && !confirm("Os represados continuam guardados no banco. Só as mudanças feitas na tela (exclusões, trocas de conta, lançamentos) se perdem. Continuar?")) return;
    } else {
      const perde = compartilhada ? todos.length > 0 : casos || todos.length;
      if (perde && !confirm("Trocar de página apaga os arquivos e o resultado atuais. Continuar?")) return;
    }
    await descarregar();
    limparTudo();
    setAvisoConferencia("");
    setAberto(null);
    setPagina(novo);
  };

  // Grupo mudou (ou a página do endereço não está liberada): vai para a primeira página liberada.
  useEffect(() => {
    if (!liberadas || (pagina === "admin" ? admin : liberadas.includes(pagina)) || !liberadas.length) return;
    limparTudo();
    setPagina(PAGINAS.find((p) => liberadas.includes(p.id))!.id);
  }, [liberadas, pagina, admin]);

  const voltarAoLogin = () => {
    limparTudo();
    setUsuario(null);
    setAdmin(false);
    setPrincipal(false);
    setMaster(false);
    setTrocarSenha(false);
    setLiberadas(null);
    setNaoLogado(true);
  };
  const voltarAoLoginRef = useRef(voltarAoLogin);
  voltarAoLoginRef.current = voltarAoLogin;

  // Sessão derrubada (ex.: "Deslogar" na página Administrador): confere a cada 30 s com a aba à vista e ao voltar para ela,
  // e qualquer chamada que receba "não autenticado" também leva ao login.
  useEffect(() => {
    if (!usuario) return;
    const aoCair = () => voltarAoLoginRef.current();
    const conferir = () => document.visibilityState === "visible" && buscarUsuario().then((u) => {
      setLiberadas(u.paginas);
      setChatNovas(u.chatNovas);
    }, () => undefined);
    const aoVoltar = () => conferir();
    // shortcut: consulta a cada 30 s em vez de aviso instantâneo (WebSocket); trocar se o volume de acessos crescer.
    const timer = window.setInterval(conferir, 30_000);
    window.addEventListener(SESSAO_ENCERRADA, aoCair);
    document.addEventListener("visibilitychange", aoVoltar);
    return () => {
      clearInterval(timer);
      window.removeEventListener(SESSAO_ENCERRADA, aoCair);
      document.removeEventListener("visibilitychange", aoVoltar);
    };
  }, [usuario]);

  // Relê as contas ao entrar, a cada 5 min com a aba à vista e ao voltar para ela (poupa o limite de requisições).
  useEffect(() => {
    if (!veCalendario) return setContas(null);
    const buscar = () => document.visibilityState === "visible" && listarContas().then(setContas, () => undefined);
    buscar();
    const timer = window.setInterval(buscar, 5 * 60_000);
    document.addEventListener("visibilitychange", buscar);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", buscar);
    };
  }, [veCalendario]);

  const encerrar = async () => {
    if (desenvolvimento && usuario?.includes("@")) return setAvisoSair(true); // login simulado
    if (casos && !compartilhada && !confirm("Sair agora apaga o resultado da conferência. Continuar?")) return;
    await descarregar();
    limparTudo();
    await sair().catch(() => undefined); // mesmo se falhar, a tela volta ao login; o cookie expira sozinho
    voltarAoLogin();
  };

  if (naoLogado)
    return (
      <Login
        aoEntrar={(u) => {
          setUsuario(u);
          setNaoLogado(false);
          buscarUsuario().then((d) => {
            setDesenvolvimento(d.desenvolvimento);
            setAdmin(!!d.admin);
            setPrincipal(!!d.principal);
            setMaster(!!d.master);
            setTrocarSenha(!!d.trocarSenha);
            setLiberadas(d.paginas);
            setChatNovas(d.chatNovas);
          }, () => undefined);
        }}
      />
    );
  // Não mostra a área interna antes de confirmar o login.
  if (!usuario && !erroSessao) return <Carregando pagina />;

  return (
    <>
      <header className="topo">
        <img src="/marca/logo-login.png" alt="Special Imóveis" className="topo__logo" />
        <span className="topo__titulo">Special Hub</span>
        <div className="topo__usuario">
          {desenvolvimento && <span className="selo">Desenvolvimento</span>}
          {usuario && <span>{usuario}</span>}
          <Configuracoes aoAbrirAdmin={admin ? () => trocarPagina("admin") : undefined} />
          {usuario && (
            <Chat
              eu={usuario}
              admin={admin}
              novas={chatNovas}
              pagina={PAGINAS.find((p) => p.id === pagina)?.nome ?? "Administrador"}
              copiar={(c) => (base ? copiaDoContrato(c, base, separados, removidos) : null)}
              aoLer={() => buscarUsuario().then((u) => setChatNovas(u.chatNovas), () => undefined)}
            />
          )}
          <button type="button" className="botao botao--texto" onClick={encerrar}>
            Sair
          </button>
        </div>
      </header>
      {trocarSenha && <TrocarSenha aoTrocar={() => setTrocarSenha(false)} aoSair={encerrar} />}
      {linkApagar && liberadas && (
        <ApagarPeloLink
          token={linkApagar}
          pode={principal || master}
          aoFechar={() => {
            setLinkApagar("");
            if (pagina === "represados") recarregarRepresados();
          }}
        />
      )}
      <AvisoAtualizacao />
      <AvisosDeErro />
      {veCalendario && <AvisoContas contas={contas} aoMudar={recarregarContas} aoAbrir={pagina === "calendario" ? undefined : () => trocarPagina("calendario")} />}
      {avisoSair && (
        <p className="alerta aviso-topo" role="status">
          O login simulado de desenvolvimento (DEV_EMAIL) está ativo, então não há sessão para encerrar. Para testar o
          login real localmente, deixe DEV_EMAIL vazio no .dev.vars.{" "}
          <button type="button" className="botao botao--texto" onClick={() => setAvisoSair(false)}>
            Fechar
          </button>
        </p>
      )}

      <div className="layout">
        <nav className="lateral" aria-label="Páginas">
          {PAGINAS.filter((p) => liberadas?.includes(p.id)).map((p) => (
            <button
              key={p.id}
              type="button"
              className="modo"
              aria-current={pagina === p.id ? "page" : undefined}
              onClick={() => trocarPagina(p.id)}
            >
              <strong>{p.nome}</strong>
              <span>{p.descricao}</span>
            </button>
          ))}
        </nav>
        <main className="conteudo">
          {erroSessao ? (
            <p className="erro" role="alert">
              {erroSessao}
            </p>
          ) : (
            <>
              {pagina === "admin" && admin ? (
                <Administrador eu={usuario ?? ""} principal={principal} master={master} />
              ) : pagina === "admin" || !liberadas?.includes(pagina) ? (
                liberadas && (
                  <>
                    <h1>Sem páginas liberadas</h1>
                    <p className="subtitulo">Seu acesso ainda não libera nenhuma página. Fale com o administrador para entrar num grupo.</p>
                  </>
                )
              ) : pagina === "calendario" ? (
                <Calendario contas={contas} aoMudar={recarregarContas} />
              ) : pagina === "areas" ? (
                <Areas />
              ) : pagina === "juntar" ? (
                <>
                  <h1>Juntar PDF</h1>
                  <p className="subtitulo">
                    Junte vários Extratos de Repasse em um PDF só e salve no seu computador. Depois, use esse PDF em
                    “Repasses juntados”. Nada é enviado nem salvo pelo app.
                  </p>
                  <div className="seletores seletores--juntar">
                    <SeletorPdf
                      rotulo={LADOS.repasses.rotulo}
                      plural={LADOS.repasses.plural}
                      arquivos={arquivos.repasses}
                      aoSelecionar={(f) => adicionar("repasses", f)}
                      aoRemover={(id) => remover("repasses", id)}
                    />
                  </div>
                  <div className="acoes">
                    <button
                      type="button"
                      className="botao"
                      disabled={arquivos.repasses.length < 2 || arquivos.repasses.some((a) => a.estado !== "ok")}
                      onClick={juntarRepasses}
                    >
                      Juntar e salvar PDF
                    </button>
                    {arquivos.repasses.length < 2 && <p className="caso__meta">Escolha pelo menos dois PDFs para juntar.</p>}
                  </div>
                </>
              ) : (
                <>
                  <h1>
                    {PAGINAS.find((p) => p.id === pagina)?.nome}
                    {pagina === "represados" && casos && grupoEmTela ? `: ${grupoEmTela.nome}` : ""}
                  </h1>
                  {pagina === "represados" ? (
                    <p className="subtitulo">
                      Repasses que o proprietário pediu para segurar. A conferência do dia separa sozinha os extratos
                      destes proprietários e guarda no banco só os dados lidos (o PDF não). Ao concluir a conferência
                      aqui, os dados dela são apagados.
                    </p>
                  ) : compartilhada ? (
                    <p className="subtitulo">
                      Recibos do Locatário × Extratos de Repasse exportados do NIDO. Os PDFs são lidos no seu
                      computador e não são enviados. A conferência do dia (só os dados lidos e o que vocês decidem na
                      tela) fica guardada para as duas usuárias até ser concluída, ou até a meia-noite.
                    </p>
                  ) : (
                    <p className="subtitulo">
                      Recibos do Locatário × Extratos de Repasse exportados do NIDO. Os PDFs são lidos e conferidos no
                      seu computador: nada é enviado nem salvo.
                    </p>
                  )}
                  {compartilhada && avisoConferencia && (
                    <p className="alerta" role="status">
                      {avisoConferencia}
                    </p>
                  )}
                  {pagina === "represados" && avisoRepresados && (
                    <p className="alerta" role="status">
                      {avisoRepresados}
                    </p>
                  )}

                  {modo === "um" && (
                    <p className="alerta">
                      Neste modo, repasse em dobro só é detectado entre os extratos da mesma conferência: o app não
                      guarda as conferências anteriores.
                    </p>
                  )}

                  {!casos && pagina === "represados" && (
                    <section aria-label="Conferir represados">
                      {!represados ? (
                        !avisoRepresados && <Carregando />
                      ) : !grupos.length ? (
                        <p className="caso__meta">Nenhum proprietário represado cadastrado (tabela represados_nomes no Supabase).</p>
                      ) : (
                        (() => {
                          const contagem = (g: (typeof grupos)[number]) => `${g.contratos.length} contrato(s) · ${g.repasses.length} extrato(s)`;
                          const total = (g: (typeof grupos)[number]) => reais(g.repasses.reduce((n, r) => n + r.dados.pago, 0));
                          const g = grupos.find((x) => x.chave === aberto);
                          if (!g)
                            return (
                              <div className="cartoes">
                                {grupos.map((x) => (
                                  <button key={x.chave} type="button" className={`cartao${x.repasses.length ? "" : " cartao--vazio"}`} onClick={() => setAberto(x.chave)}>
                                    <strong className="cartao__nome">{x.nome}</strong>
                                    {x.repasses.length ? (
                                      <>
                                        <span className="cartao__valor">{total(x)}</span>
                                        <span className="caso__meta">{contagem(x)}</span>
                                      </>
                                    ) : (
                                      <span className="caso__meta">Nada guardado</span>
                                    )}
                                  </button>
                                ))}
                              </div>
                            );
                          return (
                            <>
                              <button type="button" className="botao botao--texto" onClick={() => setAberto(null)}>
                                ← Voltar para os proprietários
                              </button>
                              <div className="represado">
                                <div className="represado__topo">
                                  <h2>{g.nome}</h2>
                                  <p className="caso__meta">
                                    {g.repasses.length ? (
                                      <>
                                        {contagem(g)} · <strong className="represado__total">{total(g)}</strong>
                                      </>
                                    ) : (
                                      "Nada guardado"
                                    )}
                                  </p>
                                </div>
                                {g.repasses.length > 0 && (
                                  <div className="acoes represado__acoes">
                                    <button type="button" className="botao" onClick={() => conferirRepresado(g.chave)}>
                                      Conferir {g.nome}
                                    </button>
                                  </div>
                                )}
                                {g.contratos.map((c) => (
                                  <div key={c.contrato} className="represado__contrato">
                                    <h3>Contrato {c.contrato}</h3>
                                    <ul className="represado__lista">
                                      {c.repasses.map((r) => (
                                        <li key={r.id}>
                                          <span>
                                            <span className="selo">Extrato nº {r.dados.numero}</span>{" "}
                                            {g.nome.includes(" + ") && <strong>{r.dados.proprietario} · </strong>}competência {r.dados.competencia} · venc. {r.dados.vencimento}
                                          </span>
                                          <strong className="represado__valor">{reais(r.dados.pago)}</strong>
                                        </li>
                                      ))}
                                      {c.recibos.map((r) => (
                                        <li key={r.id}>
                                          <span>
                                            <span className="selo selo--aviso">Recibo</span> venc. {r.dados.vencimento} · inquilino {r.dados.locatario}
                                          </span>
                                          <span className="represado__valor">pago {reais(r.dados.pago)}</span>
                                        </li>
                                      ))}
                                      {!c.recibos.length && <li className="caso__meta">Sem recibo guardado para este contrato.</li>}
                                    </ul>
                                  </div>
                                ))}
                              </div>
                            </>
                          );
                        })()
                      )}
                    </section>
                  )}

                  {!casos && pagina !== "represados" && (
                    <div className="seletores">
                      {(["recibos", "repasses", "anteriores"] as const).map((lado) => (
                        <SeletorPdf
                          key={lado}
                          rotulo={LADOS[lado].rotulo}
                          plural={LADOS[lado].plural}
                          arquivos={arquivos[lado]}
                          aoSelecionar={(f) => adicionar(lado, f)}
                          aoRemover={(id) => remover(lado, id)}
                        />
                      ))}
                    </div>
                  )}

                  <div className="acoes">
                    {!casos && pagina === "represados" ? null : !casos ? (
                      <button type="button" className="botao" disabled={!prontos || separando} onClick={iniciar}>
                        {separando ? "Separando represados…" : "Conferir"}
                      </button>
                    ) : pagina === "represados" ? (
                      <>
                        {/* Só administradores apagam direto; os outros pedem ao responsável (o Worker confere de novo). */}
                        {admin && (
                          <button type="button" className="botao" onClick={concluirRepresados}>
                            Concluir e apagar do banco
                          </button>
                        )}
                        <button type="button" className={`botao ${admin ? "botao--secundario" : ""}`} disabled={pedindo} onClick={pedirApagar}>
                          {pedindo ? "Enviando pedido…" : "Pedir para apagar"}
                        </button>
                        <button type="button" className="botao botao--secundario" onClick={limparTudo}>
                          Voltar sem concluir
                        </button>
                      </>
                    ) : modo === "um" ? (
                      <>
                        <button
                          type="button"
                          className="botao"
                          onClick={() => {
                            // Aceites, trocas de conta e lançamentos manuais eram deste extrato.
                            setBase(null);
                            setAceitos(new Set());
                            setEscolhas({});
                            setManuais([]);
                          }}
                        >
                          Conferir outros extratos
                        </button>
                        <button type="button" className="botao botao--secundario" onClick={pedirLimpeza}>
                          Trocar os recibos
                        </button>
                      </>
                    ) : compartilhada ? (
                      <button type="button" className="botao" disabled={concluindo} onClick={concluirDoDia}>
                        {concluindo ? "Concluindo…" : "Concluir conferência"}
                      </button>
                    ) : null}
                  </div>

                  {casos && pagina !== "represados" && (
                    <section className="adicionar nao-imprimir" aria-label="Adicionar recibos e extratos">
                      <div className="seletores">
                        {modo !== "um" && (
                          <SeletorPdf
                            rotulo="Adicionar ou trocar recibos"
                            plural={LADOS.recibos.plural}
                            arquivos={arquivos.recibos}
                            aoSelecionar={(f) => adicionar("recibos", f)}
                            aoRemover={(id) => remover("recibos", id)}
                          />
                        )}
                        <SeletorPdf
                          rotulo="Adicionar ou trocar extratos"
                          plural={LADOS.repasses.plural}
                          arquivos={arquivos.repasses}
                          aoSelecionar={(f) => adicionar("repasses", f)}
                          aoRemover={(id) => remover("repasses", id)}
                        />
                      </div>
                      <p className="caso__meta">
                        Os outros contratos continuam. Os recibos e extratos enviados aqui substituem o que havia
                        do mesmo contrato e vencimento (use para o que ficou esquecido ou para a versão corrigida; em
                        contrato partilhado, a parte dos outros proprietários continua; com dois boletos no mesmo
                        vencimento, mande os dois recibos).
                      </p>
                      <button type="button" className="botao" disabled={!extrasProntos || separando} onClick={analisarDeNovo}>
                        Analisar de novo
                      </button>
                    </section>
                  )}

                  {casos && (
                    <Resultado
                      casos={casos}
                      modo={modo}
                      represados={pagina === "represados" ? [] : separados}
                      donos={pagina === "represados" && grupoEmTela ? grupoEmTela.nomes : []}
                      somarCaucao={pagina === "represados" && !!grupoEmTela?.somaCaucao}
                      semAvisoBanco={pagina === "represados" && !!grupoEmTela?.semAvisoBanco}
                      extratos={base?.repasses ?? []}
                      removidos={removidos.size}
                      excluidos={(base?.repasses ?? []).filter((r, i, a) => removidos.has(idRepasse(r)) && a.findIndex((x) => idRepasse(x) === idRepasse(r)) === i)}
                      jaPagos={jaPagos.map((j) => ({ ...j, liberado: liberados.has(j.id) }))}
                      aoLiberar={(id, sim) => {
                        anotar(sim ? "liberou_ja_pago" : "desfez_liberacao", doId(id).contrato, doId(id).extrato);
                        setLiberados((s) => { const n = new Set(s); if (sim) n.add(id); else n.delete(id); return n; });
                      }}
                      aoRemoverRepasse={(id) => {
                        anotar("excluiu", doId(id).contrato, doId(id).extrato);
                        setRemovidos((s) => new Set(s).add(id));
                      }}
                      aoRestaurar={() => {
                        anotar("restaurou", [...new Set([...removidos].map((id) => doId(id).contrato))].join(", "), [...removidos].map((id) => doId(id).extrato).join(", "));
                        setRemovidos(new Set());
                      }}
                      aceitos={aceitos}
                      aoAceitar={(id, sim) => {
                        anotar(sim ? "aceitou" : "desfez_aceite", id.split("|")[0]);
                        setAceitos((s) => { const n = new Set(s); if (sim) n.add(id); else n.delete(id); return n; });
                      }}
                      escolhas={escolhas}
                      aoEscolher={(chave, conta) => {
                        anotar("trocou_conta", chave.split("|")[0]);
                        setEscolhas((e) => ({ ...e, [chave]: conta }));
                      }}
                      manuais={manuais}
                      aoMudarManuais={(m) => {
                        anotar(m.length > manuais.length ? "lancou_manual" : "tirou_manual");
                        setManuais(m);
                      }}
                    />
                  )}
                </>
              )}
            </>
          )}
        </main>
      </div>
    </>
  );
}
