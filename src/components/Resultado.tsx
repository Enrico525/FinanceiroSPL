import { Fragment, useState } from "react";
import { flushSync } from "react-dom";
import { CONTA_BRADESCO, CONTA_ITAU, SEM_BANCO_ESCOLHIDO, caucaoDe, chaveRepasse, compararComNido, copiasRepetidas, ehContasPgSpecial, type Candidato, idRepasse, local, nomeSimples, contaDeSaida, contaDoRepasse, reais, somarRepresados, totais, totalDoDia, type Caso, type ConferenciaCaucao, type Conta, type JaPago, type Manual } from "../nido/conferir";
import { valorDigitado, type Repasse } from "../nido/ler";
import type { Modo } from "../App";
import { normalizarNome } from "../../shared/credenciais";
import { alertar } from "../alerta";
import { PlanilhaRepasse } from "./PlanilhaRepasse";
import { ruaDe } from "../planilhaRepasse";

// O NIDO às vezes traz a Descrição só com "***" (cadastro sem observação): sem letra nem número, não conta.
// O cadastro do NIDO às vezes numera o titular ("1 - José", 15188): o número sai.
const descricaoUtil = (d: string) => (/[\p{L}\d]/u.test(d) ? d.replace(/^\s*\d+\s*[-–]\s*/, "") : "");

const ROTULO = { divergencia: "Divergência", manual: "Conferir", aviso: "Aviso" } as const;
const PESO = { divergencia: 0, manual: 1, aviso: 2 } as const;

/** Conferência de um depósito caução, no card azul: igual ao recibo, ou o selo e o motivo. */
function SeloCaucao({ conferencia: c }: { conferencia: ConferenciaCaucao }) {
  if (c.tipo === "ok") return <span className="selo selo--ok">✓ Igual ao recibo</span>;
  return (
    <>
      <span className={`selo selo--${c.tipo}`}>{ROTULO[c.tipo]}</span> {c.texto}
    </>
  );
}
// Caso que tinha divergência ou ia para conferência manual e a pessoa marcou como certo (só nesta tela).
type Visto = Caso & { aceito?: boolean };
const ACEITO = "Aceito na conferência manual";

// Textos vêm do PDF: renderizados só como texto pelo React (sem HTML).
function CartaoCaso({
  c,
  aoAceitar,
  aoRemoverRepasse,
  comStatus = false,
  olhado,
  aoOlhar,
}: {
  c: Visto;
  aoAceitar: (aceito: boolean) => void;
  aoRemoverRepasse: (id: string) => void;
  comStatus?: boolean;
  olhado?: boolean;
  aoOlhar?: (sim: boolean) => void;
}) {
  const meta = [
    `venc. ${c.vencimento}`,
    c.situacao,
    c.inquilino && `Inquilino: ${c.inquilino}`,
  ].filter(Boolean);
  return (
    <li className="caso">
      <p className="caso__titulo">
        <strong>Contrato {c.contrato}</strong>
        {c.proprietarios.length > 0 && (
          <>
            {" · Proprietário: "}
            <strong>{c.proprietarios.join(", ")}</strong>
          </>
        )}
        {c.aceito && (
          <>
            {" "}
            <span className="selo selo--aceito">{ACEITO}</span>
          </>
        )}
        {comStatus && !c.aceito && (
          <>
            {" "}
            <span className={`selo selo--${c.status === "ok" || c.status === "divergencia" ? c.status : "manual"}`}>
              {c.status === "ok" ? "Certo" : SECOES.find((s) => s.status === c.status)?.titulo}
            </span>
          </>
        )}
      </p>
      <p className="caso__meta">{meta.join(" · ")}</p>
      <ul className="caso__onde" aria-label="Arquivos lidos">
        {c.onde.map((o) => (
          <li key={o}>{o}</li>
        ))}
      </ul>
      {c.apontamentos.length > 0 && (
        <ul>
          {[...c.apontamentos]
            .sort((a, b) => PESO[a.tipo] - PESO[b.tipo])
            .map((a, i) => (
              <li key={i}>
                <span className={`selo selo--${a.tipo}`}>{ROTULO[a.tipo]}</span> {a.texto}
              </li>
            ))}
        </ul>
      )}
      {(c.aceito || c.status === "divergencia" || c.status === "manual") && (
        <button type="button" className="botao botao--texto" onClick={() => aoAceitar(!c.aceito)}>
          {c.aceito ? "Desfazer (voltar para a lista anterior)" : "Conferi manualmente: marcar como certo"}
        </button>
      )}
      {aoOlhar && (
        <label className="caso__olhado">
          <input type="checkbox" checked={!!olhado} onChange={(e) => aoOlhar(e.target.checked)} /> Dei uma olhada
        </label>
      )}
      {c.repasses.map((r) => (
        <button key={r.id} type="button" className="botao botao--texto caso__remover" onClick={() => aoRemoverRepasse(r.id)}>
          Remover extrato de {r.proprietario} desta análise
        </button>
      ))}
    </li>
  );
}

const SECOES: { status: Caso["status"]; titulo: string; nota?: string; aberta?: boolean }[] = [
  { status: "divergencia", titulo: "Com divergência", aberta: true },
  { status: "manual", titulo: "Conferir manualmente", aberta: true },
  {
    status: "sem_extrato",
    titulo: "Recibo sem extrato",
    nota: "O recibo foi pago, mas o repasse não está nos extratos enviados. Confira no NIDO se foi repassado em outro extrato.",
  },
  { status: "sem_recibo", titulo: "Extrato sem recibo", nota: "Normalmente é recibo de outro dia ou banco que não foi enviado." },
  { status: "ok", titulo: "Sem divergência" },
];

// Relatório de repasses (para pagar): totais e uma tabela por conta de saída. Não é guardado;
// para manter uma cópia, a pessoa imprime ou salva em PDF pelo navegador.
type PropsRelatorio = {
  casos: Visto[];
  secoes: typeof SECOES;
  escolhas: Record<string, Conta>;
  aoEscolher: (chave: string, conta: Conta) => void;
  aoFechar: () => void;
  removidos: number;
  aoRemoverRepasse: (id: string) => void;
  aoRestaurar: () => void;
  manuais: Manual[];
  aoMudarManuais: (m: Manual[]) => void;
  represados: Repasse[];
  /** Soma dos represados sem caução e a caução deles (`somarRepresados`), calculada uma vez no Resultado. */
  somaRep: { valor: number; caucao: number };
  donos: string[];
  /** Caixa de represados marcada no Supabase (represados_nomes.soma_caucao): caução entra no valor e no total. */
  somarCaucao: boolean;
  /** Caixa de represados marcada no Supabase (represados_nomes.sem_aviso_banco): sem banco aparece como os outros. */
  semAvisoBanco: boolean;
  /** Caixa partilhada dos represados: relatório só de um dos proprietários ("" = todos). Fica no Resultado porque o
   * quadro vermelho do topo (Barrados) também filtra por ele. */
  dono: string;
  setDono: (nome: string) => void;
  jaPagos: (JaPago & { liberado: boolean })[];
  excluidos: Repasse[];
  /** Depósitos caução da conferência e dos represados (o mesmo do card "Depósito caução"). */
  caucoes: ({ id: string; contrato: string; valor: number; represado: boolean } & Pick<Repasse, "proprietario" | "banco" | "pagamento" | "competencia">)[];
  /** Extratos lidos (para a planilha do proprietário da caixa marcada). */
  extratos: Repasse[];
};

/**
 * Total do lote no NIDO (digitado) × "Total a repassar" do app. Só na tela. Não decide o que o NIDO soma: mostra o que
 * ficou fora (ou entrou a mais) e destaca o que tem exatamente o valor da diferença.
 */
function CompararNido({ app, extratos, faltam, sobram }: { app: number; extratos: number; faltam: Candidato[]; sobram: Candidato[] }) {
  const [texto, setTexto] = useState("");
  const nido = valorDigitado(texto);
  const r = nido === null ? null : compararComNido(nido, app, faltam, sobram);
  // Ao sair do campo (não a cada tecla): diferença sem nada que explique pode ser bug. Sem valores no alerta.
  const avisar = () => {
    if (r && r.diferenca !== 0 && !r.explica.itens.length && !r.explica.grupos.length && !r.explica.combinacoes.length)
      alertar([{ categoria: "soma_nido", contrato: "", extrato: "", detalhe: `app soma ${r.diferenca > 0 ? "menos" : "mais"} que o NIDO; ${extratos} extrato(s) na soma; ${r.candidatos.length} item(ns) fora da soma, nenhum explica` }]);
  };
  const item = (c: Candidato, i: number) => (
    <li key={i}>
      {c.motivo}
      {c.contrato && ` · contrato ${c.contrato}`}
      {c.descricao && ` · ${c.descricao}`} · <strong>{c.tolerancia ? "≈ " : ""}{reais(c.valor)}</strong>
    </li>
  );
  return (
    <div className="comparar nao-imprimir">
      <label className="campo">
        Total do lote no NIDO (para comparar com o total do dia: repasses, represados e caução)
        <input inputMode="decimal" value={texto} onChange={(e) => setTexto(e.target.value)} onBlur={avisar} onKeyDown={(e) => e.key === "Enter" && avisar()} placeholder="Ex.: 152.340,77" />
      </label>
      {texto.trim() && nido === null && <p className="erro">Digite só o valor, ex.: 152.340,77.</p>}
      {nido !== null && r?.diferenca === 0 && (
        <p className="comparar__ok" role="status">
          ✓ Bate certinho: o NIDO e o total do dia somam {reais(nido)}.
        </p>
      )}
      {nido !== null && r && r.diferenca !== 0 && (
        <div className="alerta" role="status">
          <p>
            <strong>Não bate:</strong> o total do dia no app tem <strong>{reais(Math.abs(r.diferenca))}</strong> a {r.diferenca > 0 ? "menos" : "mais"} que o
            NIDO (NIDO {reais(nido)} · total do dia {reais(app)}).
          </p>
          {r.explica.itens.length + r.explica.grupos.length > 0 ? (
            <>
              <p>Provável explicação (valor igual à diferença):</p>
              <ul>
                {r.explica.itens.map(item)}
                {r.explica.grupos.map((m) => (
                  <li key={m}>
                    Todos os itens de “{m}” juntos ({r.candidatos.filter((c) => c.motivo === m).length}) ·{" "}
                    <strong>{reais(Math.abs(r.diferenca))}</strong>
                  </li>
                ))}
              </ul>
            </>
          ) : r.explica.combinacoes.length > 0 ? (
            <>
              <p>Nenhum item sozinho tem esse valor, mas estas combinações somam exatamente a diferença (possível, pode ser coincidência):</p>
              <ul>
                {r.explica.combinacoes.map((g, i) => (
                  <li key={i}>
                    <ul>{g.map(item)}</ul>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            r.candidatos.length > 0 && (
              <>
                <p>Nenhum item tem exatamente esse valor. {r.diferenca > 0 ? "O que ficou fora da soma do app:" : "O que entrou na soma do app sem vir do lote:"}</p>
                <ul>{r.candidatos.map(item)}</ul>
              </>
            )
          )}
          <p className="caso__meta">
            {r.diferenca > 0
              ? "Se nada acima explica, pode ser extrato do lote que não veio nos PDFs enviados: baixe o lote inteiro do NIDO de novo."
              : "Se nada acima explica, pode ser extrato nos PDFs que não é deste lote no NIDO."}
          </p>
        </div>
      )}
    </div>
  );
}

/** Tudo o que foi lido do extrato do contrato (caixa marcada, só na tela). Texto do PDF: só como texto. */
function DadosLidos({ extrato: e }: { extrato?: Repasse }) {
  const campos = (pares: [string, string][]) => (
    <dl className="lido__campos">
      {pares
        .filter(([, v]) => v)
        .map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
    </dl>
  );
  return (
    <div className="lido">
      {e && (
        <div>
          <p>
            <strong>Extrato nº {e.numero}</strong> · {local(e)}
          </p>
          {campos([
            ["Proprietário", e.proprietario],
            ["Documento", e.pagamento.documento],
            ["Endereço", e.endereco],
            ["Inquilino", e.inquilino],
            ["Situação", e.situacao],
            ["Competência", e.competencia],
            ["Vencimento", e.vencimento],
            ["Taxa ADM", e.taxaAdm === null ? "" : `${(e.taxaAdm / 10000).toLocaleString("pt-BR")}%`],
            ["Banco", e.banco],
            ["Forma", e.pagamento.forma],
            ["Agência", e.pagamento.agencia],
            ["Conta", e.pagamento.conta],
            ["Tipo", e.pagamento.tipoConta],
            ["Descrição", e.pagamento.descricao],
          ])}
          <table>
            <thead>
              <tr>
                <th scope="col">Vencimento</th>
                <th scope="col">Histórico</th>
                <th scope="col" className="lido__num">Valor</th>
                <th scope="col" className="lido__num">Part.</th>
                <th scope="col" className="lido__num">Débito</th>
                <th scope="col" className="lido__num">Crédito</th>
              </tr>
            </thead>
            <tbody>
              {e.linhas.map((l, i) => (
                <tr key={i}>
                  <td>{l.vencimento}</td>
                  <td>{l.historico}</td>
                  <td className="lido__num">{reais(l.bruto)}</td>
                  <td className="lido__num">{l.participacao}%</td>
                  <td className="lido__num">{reais(l.debito)}</td>
                  <td className="lido__num">{reais(l.credito)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p>
            Valor do extrato (pago/a repassar): <strong>{reais(e.pago)}</strong>
          </p>
        </div>
      )}
      {!e && <p>Nada lido para este extrato.</p>}
    </div>
  );
}

// "dd/mm/aaaa" vira "aaaammdd" para ordenar.
const dataOrdenavel = (d: string) => d.split("/").reverse().join("");

const NOME_CONTA = { [CONTA_ITAU]: "Itaú", [CONTA_BRADESCO]: "Bradesco" } as const;

function Relatorio({ extratos, caucoes, casos, represados, somaRep, donos, somarCaucao, semAvisoBanco, dono, setDono, jaPagos, excluidos, secoes, escolhas, aoEscolher, aoFechar, removidos, aoRemoverRepasse, aoRestaurar, manuais, aoMudarManuais }: PropsRelatorio) {
  const titulo = Object.fromEntries(SECOES.map((s) => [s.status, s.titulo]));
  // Relatório separado por conta de saída: com "Bradesco" ou "Itaú" escolhido, tudo (totais, lançamentos manuais,
  // contratos e impressão) mostra só os repasses daquela conta. Sem banco e sem conta escolhida: só em "Todos".
  const [filtro, setFiltro] = useState<Conta | "">("");
  // Caixa partilhada dos represados: com dono, relatório só de um dos proprietários (lançamentos manuais não são de ninguém, ficam fora).
  // "Só cauções": lista dos depósitos caução (fora do total) para conferir e imprimir à parte.
  const [soCaucao, setSoCaucao] = useState(false);
  const nasSecoes = secoes.flatMap((s) => casos.filter((c) => c.status === s.status));
  // Caixa que soma a caução: ela passa a fazer parte do valor de cada repasse (e do Total a repassar).
  const todos = somarCaucao
    ? nasSecoes.map((c) => ({ ...c, repasses: c.repasses.map((r) => (r.caucao ? { ...r, caucao: 0, caucaoSomada: r.caucao } : r)) }))
    : nasSecoes;
  const caucaoSomada = todos.flatMap((c) => c.repasses).filter((r) => r.caucaoSomada && (!dono || nomeSimples(r.proprietario) === nomeSimples(dono)));
  const lista = filtro || dono
    ? todos
        .map((c) => ({
          ...c,
          repasses: c.repasses.filter(
            (r) =>
              (!filtro || contaDoRepasse(c.contrato, r, escolhas) === filtro) &&
              (!dono || nomeSimples(r.proprietario) === nomeSimples(dono)),
          ),
        }))
        .filter((c) => c.repasses.length)
    : todos;
  const manuaisDaqui = dono ? [] : manuais.filter((m) => !filtro || m.conta === filtro);
  const t = totais(lista, escolhas, manuaisDaqui);
  // Lançamento manual: repasse feito por fora do NIDO (sem extrato). Só soma; não há o que conferir.
  const [valorManual, setValorManual] = useState("");
  const [contaManual, setContaManual] = useState<Conta>(CONTA_ITAU);
  const [erroManual, setErroManual] = useState(false);
  const adicionarManual = (e: React.FormEvent) => {
    e.preventDefault();
    const valor = valorDigitado(valorManual);
    setErroManual(!valor);
    if (!valor) return;
    aoMudarManuais([...manuais, { conta: filtro || contaManual, valor }]);
    setValorManual("");
  };
  const faltam = t.semBanco.filter((r) => !r.conta).length;
  const extrato = (r: { proprietario: string; numero: string }) => `${r.proprietario} · extrato nº ${r.numero}`;
  const foraDaSoma: Candidato[] = [
    ...todos.flatMap((c) => (c.versoes ?? []).map((v) => ({ motivo: "Extrato em duas versões", contrato: c.contrato, descricao: extrato(v), valor: v.valor }))),
    ...todos.flatMap((c) => (c.duplicados ?? []).map((d) => ({ motivo: "Repasse em duplicidade", contrato: c.contrato, descricao: extrato(d), valor: d.valor }))),
    ...jaPagos.filter((j) => !j.liberado).map((j) => ({ motivo: "Já pago em lote anterior", contrato: j.contrato, descricao: extrato(j), valor: j.valor })),
    ...excluidos.map((r) => ({ motivo: "Excluído pela pessoa", contrato: r.contrato, descricao: extrato(r), valor: r.pago })),
    ...copiasRepetidas(extratos, new Set(todos.flatMap((c) => c.repasses.map((r) => r.id)))).map((r) => ({
      motivo: "Extrato repetido nos PDFs (cópia idêntica, contada uma vez)",
      contrato: r.contrato,
      descricao: `${extrato(r)} · ${local(r)}`,
      valor: r.pago,
    })),
    ...todos.flatMap((c) =>
      c.parteFaltando && c.parteFaltando.valor > 0
        ? [{ motivo: "Falta o extrato de proprietário (partilhado)", contrato: c.contrato, descricao: "parte de quem não veio nos PDFs, estimada pelos extratos enviados", ...c.parteFaltando }]
        : [],
    ),
  ];
  const aMais: Candidato[] = [
    ...manuais.map((m) => ({ motivo: "Lançamento manual", contrato: "", descricao: NOME_CONTA[m.conta], valor: m.valor })),
    ...jaPagos.filter((j) => j.liberado).map((j) => ({ motivo: "Já pago antes, colocado na soma à mão", contrato: j.contrato, descricao: extrato(j), valor: j.valor })),
    // Extrato dos PDFs que o NIDO pode não ter posto no lote. O mesmo valor que entra no Total a repassar (sem caução).
    ...lista.flatMap((c) =>
      c.repasses.filter((r) => r.valor - r.caucao).map((r) => ({ motivo: "Extrato na soma (talvez fora do lote do NIDO)", contrato: c.contrato, descricao: r.proprietario, valor: r.valor - r.caucao })),
    ),
    // A comparação é com o total do dia: represados e caução estão nele, mas o lote do NIDO pode não ter.
    ...represados
      .filter((r) => r.pago - caucaoDe(r))
      .map((r) => ({ motivo: "Represado desta leva (no total do dia)", contrato: r.contrato, descricao: extrato(r), valor: r.pago - caucaoDe(r) })),
    ...caucoes.map((c) => ({ motivo: "Depósito caução (no total do dia)", contrato: c.contrato, descricao: `${c.proprietario}${c.represado ? " · represado" : ""}`, valor: c.valor })),
  ];
  const pagamentos = lista
    .flatMap((c) => c.repasses.map((r) => ({ c, r, conta: contaDoRepasse(c.contrato, r, escolhas) })))
    .filter(({ r }) => r.valor - r.caucao !== 0) // extrato só de caução não é pago; aparece no total à parte
    // Mesmo contrato em vários meses (represados acumulam): em ordem de vencimento.
    .sort((a, b) => Number(a.c.contrato) - Number(b.c.contrato) || dataOrdenavel(a.c.vencimento).localeCompare(dataOrdenavel(b.c.vencimento)));
  // Pesquisa da lista de excluir: só os dígitos contam, então "1.234,56" e "123456" acham o mesmo valor.
  const [buscaContrato, setBuscaContrato] = useState("");
  const [buscaValor, setBuscaValor] = useState("");
  const digitos = (s: string) => s.replace(/\D/g, "");
  // Pesquisa das tabelas de pagamento: só esconde na tela; o que não bate continua na impressão.
  const [buscaPagamento, setBuscaPagamento] = useState("");
  // Com letras, procura no nome do proprietário (sem acento/maiúscula); só números, no contrato.
  const bate = (busca: string, contrato: string, proprietario: string) =>
    /\p{L}/u.test(busca) ? normalizarNome(proprietario).includes(normalizarNome(busca)) : contrato.includes(digitos(busca));
  const [buscaValorPagamento, setBuscaValorPagamento] = useState("");
  const pagamentoAchado = (contrato: string, proprietario: string, valor: number) =>
    bate(buscaPagamento, contrato, proprietario) && digitos(reais(valor)).includes(digitos(buscaValorPagamento));
  const achados = lista.flatMap((c) =>
    c.repasses.filter((r) => bate(buscaContrato, c.contrato, r.proprietario) && digitos(reais(r.valor)).includes(digitos(buscaValor))).map((r) => ({ c, r })),
  );
  // Caixa marcada: rua e número do extrato (sem unidade), para agrupar as tabelas na tela.
  const enderecoDe = new Map(extratos.map((x) => [idRepasse(x), x.endereco]));
  // O NIDO escreve "R Exemplo Nº 1 - Und. 2, Bairro…": o que vem antes do " - " já tem a rua e o número.
  const ruaDo = (p: (typeof pagamentos)[number]) => ruaDe(enderecoDe.get(p.r.id) ?? "");
  const porRua = somarCaucao ? [...pagamentos].sort((a, b) => ruaDo(a).localeCompare(ruaDo(b), "pt-BR", { numeric: true })) : pagamentos;
  const tabelas = (pags: typeof pagamentos, porRua: boolean) =>
    ([CONTA_ITAU, CONTA_BRADESCO, ""] as const).map((conta) => {
        const linhas = pags.filter((p) => p.conta === conta);
        if (!linhas.length) return null;
        // Mesmo contrato e mesma conta de destino (ex.: dois boletos do 14682): linhas juntas e uma soma em destaque.
        // Agência: só os 4 primeiros números (o NIDO traz "2423-6" num extrato e "2423" no outro: 11973).
        const mesmaConta = new Map<string, typeof linhas>();
        for (const p of linhas) {
          const agencia = p.r.pagamento.agencia.replace(/\D/g, "").slice(0, 4);
          const k = p.r.banco && p.r.pagamento.conta ? `${p.c.contrato}|${nomeSimples(p.r.banco)}|${agencia}|${p.r.pagamento.conta}` : p.r.id;
          mesmaConta.set(k, [...(mesmaConta.get(k) ?? []), p]);
        }
        return (
          <section key={conta || "sem"} className="pagamentos">
            <h3>
              {conta ? `Sai do ${NOME_CONTA[conta]}` : semAvisoBanco ? "Outros repasses" : "Sem banco no extrato: escolha a conta acima"} · {linhas.length} repasse(s) ·{" "}
              {reais(linhas.reduce((n, { r }) => n + r.valor - r.caucao, 0))}
            </h3>
            <table className="pagamentos__tabela">
              <thead>
                <tr>
                  <th scope="col">Contrato</th>
                  <th scope="col">Proprietário</th>
                  <th scope="col">Dados bancários</th>
                  <th scope="col">Valor</th>
                </tr>
              </thead>
              <tbody>
                {[...mesmaConta.values()].flatMap((grupo, gi, gs) => [
                  porRua && (gi === 0 || ruaDo(gs[gi - 1][0]) !== ruaDo(grupo[0])) && (
                    <tr key={`rua-${grupo[0].r.id}`} className="pagamentos__rua">
                      <th colSpan={4} scope="rowgroup">
                        {ruaDo(grupo[0]) || "Endereço não lido"}
                      </th>
                    </tr>
                  ),
                  ...grupo.flatMap(({ c, r, conta: atual }, i) => {
                  const titular = descricaoUtil(r.pagamento.descricao);
                  const junto = grupo.length > 1;
                  const achado = pagamentoAchado(c.contrato, r.proprietario, r.valor - r.caucao);
                  return [
                    <tr key={r.id} className={[achado ? "" : "oculto-na-tela", junto ? "pagamentos__parte" : ""].join(" ").trim() || undefined}>
                      <td>
                        <strong className="pagamentos__destaque">{c.contrato}</strong>
                        <span className="caso__meta">{c.competencia && `comp. ${c.competencia}`}</span>
                        {/* Caixa marcada, só na impressão: rua, número e unidade (o que vem antes do bairro). */}
                        {somarCaucao && <span className="caso__meta so-impressao">{(enderecoDe.get(r.id) ?? "").split(",")[0].trim()}</span>}
                        {junto && <span className="caso__meta">Repasse {i + 1} de {grupo.length} · extrato nº {r.id.split("|")[0]}</span>}
                        {c.status !== "ok" && !c.aceito && <span className={`selo selo--${c.status === "divergencia" ? "divergencia" : "manual"}`}>{titulo[c.status]}</span>}
                      </td>
                      <td>
                        {/* Na impressão, só o titular da conta (Descrição do extrato); sem Descrição, o titular é o proprietário. */}
                        {titular && <strong className="pagamentos__destaque so-impressao">{titular}</strong>}
                        <strong className={`pagamentos__destaque ${titular ? "nao-imprimir" : ""}`}>{r.proprietario}</strong>
                        {r.pagamento.documento && <span className="caso__meta">{r.pagamento.documento}</span>}
                      </td>
                      <td>
                        {r.banco ? (
                          <>
                            <strong className="pagamentos__destaque">{r.banco}</strong>
                            <strong className="pagamentos__conta">
                              {[r.pagamento.agencia && `Ag. ${r.pagamento.agencia}`, r.pagamento.conta && `Conta ${r.pagamento.conta}`, r.pagamento.tipoConta]
                                .filter(Boolean)
                                .join(" · ")}
                            </strong>
                            {(r.pagamento.forma || titular) && (
                              <span className="caso__meta">{[r.pagamento.forma, titular].filter(Boolean).join(" · ")}</span>
                            )}
                            {(() => {
                              const original = contaDeSaida(r.banco) as Conta;
                              const chave = chaveRepasse(c.contrato, r);
                              const outra = original === CONTA_ITAU ? CONTA_BRADESCO : CONTA_ITAU;
                              // Trocada: quadro vinho com a conta escolhida e o botão para voltar à do extrato.
                              return atual !== original ? (
                                <span className="troca">
                                  <strong>Conta trocada à mão: pagar pelo {NOME_CONTA[atual as Conta]}</strong>
                                  <button type="button" className="botao botao--texto nao-imprimir" onClick={() => aoEscolher(chave, original)}>
                                    Voltar para o {NOME_CONTA[original]} (como veio no extrato)
                                  </button>
                                </span>
                              ) : (
                                <button type="button" className="botao botao--texto nao-imprimir" onClick={() => aoEscolher(chave, outra)}>
                                  Pagar pelo {NOME_CONTA[outra]}
                                </button>
                              );
                            })()}
                          </>
                        ) : (
                          // Na impressão, sem banco com conta escolhida sai como repasse normal (sem avisos).
                          <>
                            {!semAvisoBanco && <span className={atual ? "nao-imprimir" : undefined}>sem dados bancários no extrato</span>}
                            {/* Caixa sem avisos: sem o quadro "sem banco", a conta se escolhe (e se troca) aqui, só na tela. */}
                            {semAvisoBanco &&
                              ([CONTA_ITAU, CONTA_BRADESCO] as const).filter((conta) => conta !== atual).map((conta) => (
                                <button key={conta} type="button" className="botao botao--texto nao-imprimir" onClick={() => aoEscolher(chaveRepasse(c.contrato, r), conta)}>
                                  Pagar pelo {NOME_CONTA[conta]}
                                </button>
                              ))}
                            {atual && (
                              <span className="troca nao-imprimir">
                                <strong>Conta escolhida à mão: pagar pelo {NOME_CONTA[atual as Conta]}</strong>
                              </span>
                            )}
                          </>
                        )}
                      </td>
                      <td className="pagamentos__valor">
                        <strong>{reais(r.valor - r.caucao)}</strong>
                        {r.caucao > 0 && <span className="caso__meta">+ caução {reais(r.caucao)} (fora do total)</span>}
                        {!!r.caucaoSomada && <span className="caso__meta">inclui caução de {reais(r.caucaoSomada)}</span>}
                        <button type="button" className="botao botao--texto nao-imprimir" onClick={() => aoRemoverRepasse(r.id)}>
                          Excluir
                        </button>
                      </td>
                    </tr>,
                    // shortcut: mesma marca da planilha (soma_caucao), hoje só a caixa que pediu; outra caixa marcada sem
                    // querer isto pede marca própria em represados_nomes.
                    somarCaucao && (
                      <tr key={`lido-${r.id}`} className={`nao-imprimir${achado ? "" : " oculto-na-tela"}`}>
                        <td colSpan={4}>
                          <DadosLidos extrato={extratos.find((x) => idRepasse(x) === r.id)} />
                        </td>
                      </tr>
                    ),
                  ];
                  }),
                  grupo.length > 1 && (
                    <tr
                      key={`soma-${grupo[0].r.id}`}
                      className={`pagamentos__soma${grupo.some(({ c, r }) => pagamentoAchado(c.contrato, r.proprietario, r.valor - r.caucao)) ? "" : " oculto-na-tela"}`}
                    >
                      <td colSpan={3}>
                        <strong>Contrato {grupo[0].c.contrato}: {grupo.length} repasses diferentes para a mesma conta</strong>
                      </td>
                      <td className="pagamentos__valor">
                        <strong>{reais(grupo.reduce((n, { r }) => n + r.valor - r.caucao, 0))}</strong>
                      </td>
                    </tr>
                  ),
                ])}
              </tbody>
            </table>
          </section>
        );
      });
  return (
    <div className="relatorio">
      <div className="acoes nao-imprimir">
        <button type="button" className="botao" onClick={() => window.print()}>
          Imprimir / salvar em PDF
        </button>
        {donos.length > 1 &&
          donos.map((nome) => (
            <button
              key={nome}
              type="button"
              className="botao botao--secundario"
              onClick={() => {
                flushSync(() => {
                  setFiltro("");
                  setSoCaucao(false);
                  setDono(nome);
                });
                window.print();
              }}
            >
              Salvar só de {nome}
            </button>
          ))}
        <button type="button" className="botao botao--secundario" onClick={aoFechar}>
          Voltar ao resultado
        </button>
      </div>
      <div className="acoes filtro nao-imprimir" role="group" aria-label="Escolher o relatório por conta de saída">
        <span>Relatório:</span>
        {(["", CONTA_BRADESCO, CONTA_ITAU] as const).map((conta) => (
          <button
            key={conta}
            type="button"
            className={`botao botao--pequeno ${filtro === conta && !dono && !soCaucao ? "" : "botao--secundario"}`}
            aria-pressed={filtro === conta && !dono && !soCaucao}
            onClick={() => {
              setFiltro(conta);
              setSoCaucao(false);
              setDono("");
            }}
          >
            {conta ? `Só ${NOME_CONTA[conta]}` : "Todos"}
          </button>
        ))}
        {donos.length > 1 &&
          donos.map((nome) => (
            <button
              key={nome}
              type="button"
              className={`botao botao--pequeno ${dono === nome ? "" : "botao--secundario"}`}
              aria-pressed={dono === nome}
              onClick={() => {
                setFiltro("");
                setSoCaucao(false);
                setDono(nome);
              }}
            >
              Só {nome}
            </button>
          ))}
        <button
          type="button"
          className={`botao botao--pequeno ${soCaucao ? "" : "botao--secundario"}`}
          aria-pressed={soCaucao}
          onClick={() => {
            setFiltro("");
            setDono("");
            setSoCaucao(true);
          }}
        >
          Só cauções
        </button>
      </div>
      {soCaucao ? (
        <>
          <h2>Relatório de depósitos caução</h2>
          <p className="caso__meta">Gerado em {new Date().toLocaleString("pt-BR")}</p>
          <p className="totais__geral">
            Total de caução: <strong>{reais(caucoes.reduce((n, c) => n + c.valor, 0))}</strong>
          </p>
          <p className="caso__meta">{caucoes.length} depósito(s) caução, da conferência e dos represados. Depósito caução nunca entra no Total a repassar.</p>
          {/* Mesmas colunas das tabelas de pagamento, na tela e na impressão. */}
          {caucoes.length > 0 && (
            <section className="pagamentos">
              <h3>
                Depósito caução · {caucoes.length} · {reais(caucoes.reduce((n, c) => n + c.valor, 0))}
              </h3>
              <table className="pagamentos__tabela">
                <thead>
                  <tr>
                    <th scope="col">Contrato</th>
                    <th scope="col">Proprietário</th>
                    <th scope="col">Dados bancários</th>
                    <th scope="col">Valor</th>
                  </tr>
                </thead>
                <tbody>
                  {caucoes.map((c) => {
                    const titular = descricaoUtil(c.pagamento.descricao);
                    return (
                      <tr key={c.id}>
                        <td>
                          <strong className="pagamentos__destaque">{c.contrato}</strong>
                          <span className="caso__meta">{c.competencia && `comp. ${c.competencia}`}</span>
                          {c.represado && <span className="caso__meta">represado</span>}
                        </td>
                        <td>
                          {titular && <strong className="pagamentos__destaque so-impressao">{titular}</strong>}
                          <strong className={`pagamentos__destaque ${titular ? "nao-imprimir" : ""}`}>{c.proprietario}</strong>
                          {c.pagamento.documento && <span className="caso__meta">{c.pagamento.documento}</span>}
                        </td>
                        <td>
                          {c.banco ? (
                            <>
                              <strong className="pagamentos__destaque">{c.banco}</strong>
                              <strong className="pagamentos__conta">
                                {[c.pagamento.agencia && `Ag. ${c.pagamento.agencia}`, c.pagamento.conta && `Conta ${c.pagamento.conta}`, c.pagamento.tipoConta]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </strong>
                              {(c.pagamento.forma || titular) && (
                                <span className="caso__meta">{[c.pagamento.forma, titular].filter(Boolean).join(" · ")}</span>
                              )}
                            </>
                          ) : (
                            !semAvisoBanco && "sem dados bancários no extrato"
                          )}
                        </td>
                        <td className="pagamentos__valor">
                          <strong>{reais(c.valor)}</strong>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </section>
          )}
        </>
      ) : (
      <>
      <h2>Relatório de repasses{filtro && ` — ${NOME_CONTA[filtro]}`}{dono && ` — ${dono}`}</h2>
      <p className="caso__meta">Gerado em {new Date().toLocaleString("pt-BR")}</p>
      <section className="totais" aria-label="Totais a repassar">
        {/* Represados na linha do Total a repassar e total do dia embaixo, só na tela (a impressão não mostra represados). */}
        <div className="totais__topo">
          {/* Soma e comparação com o NIDO embaixo do total, para não sobrar buraco ao lado do bloco dos represados. */}
          <div className="totais__esquerda">
            <p className="totais__geral">
              Total a repassar: <strong>{reais(t.geral)}</strong>
            </p>
            <p className="caso__meta">
              Soma do valor pago/a repassar de {t.repasses} extrato(s) desta conferência
              {manuaisDaqui.length > 0 && ` mais ${manuaisDaqui.length} lançamento(s) manual(is), que somam ${reais(t.manual)}`}.
            </p>
            {!filtro && !dono ? (
              <CompararNido app={totalDoDia(t.geral, t.caucao.valor, somaRep)} extratos={t.repasses} faltam={foraDaSoma} sobram={aMais} />
            ) : (
              <p className="caso__meta nao-imprimir">Para comparar com o total do lote no NIDO, volte para “Todos”.</p>
            )}
          </div>
          {/* Sempre à vista em "Todos", com 0 quando não há represados ou caução (pedido do usuário). */}
          {!filtro && !dono && (
            <div className="totais__represados nao-imprimir">
              <p>
                Represados desta leva (fora do total), {represados.length} extrato(s): <strong>{reais(somaRep.valor)}</strong>
              </p>
              <p className="totais__caucao">
                Depósito caução (fora do total), conferência e represados: <strong>{reais(t.caucao.valor + somaRep.caucao)}</strong>
              </p>
              <p className="totais__dia">
                Total do dia com os represados e a caução: <b>{reais(totalDoDia(t.geral, t.caucao.valor, somaRep))}</b>
              </p>
            </div>
          )}
        </div>
        {/* Sempre à vista, com 0 quando não há caução (pedido do usuário). */}
        {caucaoSomada.length > 0 && (
          <p className="caso__meta totais__caucao-somada">
            <strong>Caução somada no total (combinado desta caixa):</strong> {caucaoSomada.length} depósito(s) caução, que somam{" "}
            {reais(caucaoSomada.reduce((n, r) => n + (r.caucaoSomada ?? 0), 0))}.
          </p>
        )}
        <p className="caso__meta">
          <strong>Fora do total:</strong> {t.caucao.extratos} depósito(s) caução, que somam {reais(t.caucao.valor)}. Depósito caução não entra no Total a repassar.
          {!filtro && !dono && represados.length > 0 && ` Caução dos represados, à parte: ${reais(somaRep.caucao)}.`}
        </p>
        {removidos > 0 && (
          <p className="alerta nao-imprimir">
            {removidos} extrato(s) excluído(s) da soma e da análise.{" "}
            <button type="button" className="botao botao--texto" onClick={aoRestaurar}>
              Colocar de volta
            </button>
          </p>
        )}
        <details className="soma-lista nao-imprimir">
          <summary>Ver os {t.repasses} repasses da soma (para excluir algum)</summary>
          <div className="soma-lista__busca">
            <label className="campo">
              Pesquisar por contrato ou proprietário
              <input type="search" value={buscaContrato} onChange={(e) => setBuscaContrato(e.target.value)} placeholder="Ex.: 15215 ou Maria" />
            </label>
            <label className="campo">
              Pesquisar por valor
              <input type="search" inputMode="decimal" value={buscaValor} onChange={(e) => setBuscaValor(e.target.value)} placeholder="Ex.: 1.234,56" />
            </label>
          </div>
          {achados.length === 0 && <p className="caso__meta">Nenhum repasse encontrado.</p>}
          <ul>
            {achados.map(({ c, r }) => (
                <li key={r.id}>
                  <span>
                    <strong>Contrato {c.contrato}</strong> · <strong>{r.proprietario}</strong> · {r.banco || "sem banco"} ·{" "}
                    <strong>{reais(r.valor)}</strong>
                    {r.caucao > 0 && ` (depósito caução de ${reais(r.caucao)}: não soma)`}
                    <span className="caso__meta"> · Extrato: {r.onde}</span>
                  </span>
                  <button type="button" className="botao botao--texto" onClick={() => aoRemoverRepasse(r.id)}>
                    Excluir
                  </button>
                </li>
            ))}
          </ul>
        </details>
        <table className="totais__bancos">
          <thead>
            <tr>
              <th scope="col">Conta de saída</th>
              <th scope="col">Extratos</th>
              <th scope="col">Total</th>
            </tr>
          </thead>
          <tbody>
            {t.bancos.map((b) => (
              <tr key={b.banco} className={b.banco || semAvisoBanco ? undefined : "totais__sem-banco"}>
                <th scope="row">
                  {b.banco === CONTA_ITAU ? "Itaú (todos os bancos, menos Bradesco)" : b.banco || (semAvisoBanco ? "Outros repasses" : "Sem banco: escolha a conta abaixo")}
                  {b.banco && <span className="caso__meta totais__inclui">Inclui: {(semAvisoBanco ? b.bancos.filter((n) => n !== SEM_BANCO_ESCOLHIDO) : b.bancos).join(", ")}</span>}
                </th>
                <td>{b.repasses}</td>
                <td>
                  <strong>{reais(b.valor)}</strong>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!dono && <div className={`sem-banco manuais ${manuaisDaqui.length ? "" : "nao-imprimir"}`}>
          <p className="sem-banco__titulo">
            <strong>Lançamentos manuais (repasses feitos por fora, sem extrato)</strong>
          </p>
          <form className="manuais__form nao-imprimir" onSubmit={adicionarManual}>
            <label className="campo">
              Valor
              <input inputMode="decimal" value={valorManual} onChange={(e) => setValorManual(e.target.value)} placeholder="Ex.: 2.657,61" aria-invalid={erroManual} />
            </label>
            {!filtro && (
              <span className="sem-banco__opcoes" role="radiogroup" aria-label="Conta do lançamento manual">
                {([CONTA_ITAU, CONTA_BRADESCO] as const).map((conta) => (
                  <label key={conta}>
                    <input type="radio" name="conta-manual" checked={contaManual === conta} onChange={() => setContaManual(conta)} /> Somar no {NOME_CONTA[conta]}
                  </label>
                ))}
              </span>
            )}
            <button type="submit" className="botao botao--pequeno">
              Adicionar
            </button>
          </form>
          {erroManual && (
            <p className="alerta" role="alert">
              Digite um valor maior que zero, como 2.657,61.
            </p>
          )}
          <ul>
            {manuais.map((m, i) =>
              filtro && m.conta !== filtro ? null : (
              <li key={i}>
                <span>
                  {NOME_CONTA[m.conta]} · <strong>{reais(m.valor)}</strong>
                </span>
                <button type="button" className="botao botao--texto nao-imprimir" onClick={() => aoMudarManuais(manuais.filter((_, j) => j !== i))}>
                  Remover
                </button>
              </li>
              ),
            )}
          </ul>
        </div>}
        {t.semBanco.length > 0 && !semAvisoBanco && (
          // Na impressão, sem banco com conta escolhida sai como repasse normal: o quadro só imprime os que faltam escolher.
          <div className={`sem-banco sem-banco--destaque ${faltam ? "" : "nao-imprimir"}`}>
            <p className="sem-banco__titulo sem-banco__titulo--destaque">
              <strong>
                {faltam
                  ? `Atenção: ${faltam} repasse(s) sem banco no extrato. Escolha em qual conta somar.`
                  : "Repasses sem banco no extrato: conta escolhida."}
              </strong>
            </p>
            <ul>
              {t.semBanco.map((r) => (
                <li key={r.chave} className={r.conta ? "nao-imprimir" : undefined}>
                  <span>
                    <strong className="sem-banco__contrato">Contrato {r.contrato}</strong> · <strong>{r.proprietario}</strong> · <strong>{reais(r.valor)}</strong>
                    <span className="caso__meta"> · Extrato: {r.onde}</span>
                  </span>
                  <strong className="so-impressao">Conta ainda não escolhida</strong>
                  <span className="sem-banco__opcoes nao-imprimir" role="radiogroup" aria-label={`Conta do repasse do contrato ${r.contrato}`}>
                    {([CONTA_ITAU, CONTA_BRADESCO] as const).map((conta) => (
                      <label key={conta}>
                        <input type="radio" name={r.chave} checked={r.conta === conta} onChange={() => aoEscolher(r.chave, conta)} /> Somar no{" "}
                        {NOME_CONTA[conta]}
                      </label>
                    ))}
                    <button type="button" className="botao botao--pequeno nao-imprimir" onClick={() => aoRemoverRepasse(r.id)}>
                      Remover extrato
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>
      <div className="soma-lista__busca nao-imprimir">
        <label className="campo">
          Pesquisar contrato ou proprietário nas tabelas abaixo
          <input type="search" value={buscaPagamento} onChange={(e) => setBuscaPagamento(e.target.value)} placeholder="Ex.: 15215 ou Maria" />
        </label>
        <label className="campo">
          Pesquisar por valor
          <input
            type="search"
            inputMode="decimal"
            value={buscaValorPagamento}
            onChange={(e) => setBuscaValorPagamento(e.target.value)}
            placeholder="Ex.: 1.234,56"
          />
        </label>
      </div>
      {!pagamentos.some(({ c, r }) => pagamentoAchado(c.contrato, r.proprietario, r.valor - r.caucao)) &&<p className="caso__meta nao-imprimir">Nenhum contrato encontrado.</p>}
      {/* Pagamentos: um quadro por conta de saída, só com o necessário para pagar (a conferência fica na tela de resultado).
          Caixa marcada (soma_caucao): na tela, agrupados pela rua e número do extrato; a impressão segue por contrato. */}
      {somarCaucao ? (
        <>
          <div className="nao-imprimir">{tabelas(porRua, true)}</div>
          <div className="so-impressao">{tabelas(pagamentos, false)}</div>
        </>
      ) : (
        tabelas(pagamentos, false)
      )}
      {/* shortcut: aparece na caixa que soma a caução (soma_caucao), hoje só a do proprietário que pediu; se outra caixa
          for marcada e não quiser a planilha, criar uma marca própria em represados_nomes. */}
      {somarCaucao && (
        <PlanilhaRepasse
          extratos={(() => {
            const ids = new Set(todos.flatMap((c) => c.repasses.map((r) => r.id)));
            return extratos.filter((r, i, a) => ids.has(idRepasse(r)) && a.findIndex((x) => idRepasse(x) === idRepasse(r)) === i);
          })()}
        />
      )}
      {/* Represados desta leva: separados antes da conferência e fora de todos os totais. Só na tela, não imprime. */}
      {!filtro && represados.length > 0 && (
        <section className="sem-banco nao-imprimir" aria-label="Represados desta leva">
          <strong>Represados desta leva (fora da soma): {reais(somaRep.valor)}</strong>
          <ul className="seletor__lista">
            {[...represados]
              .sort((a, b) => Number(a.contrato) - Number(b.contrato))
              .map((r) => (
                <li key={`${r.numero}|${r.proprietario}`}>
                  Contrato {r.contrato} · {r.proprietario} · {reais(r.pago - caucaoDe(r))}
                </li>
              ))}
          </ul>
        </section>
      )}
      </>
      )}
    </div>
  );
}

// Topo em vermelho, na tela e na impressão: o que não deveria entrar na soma como está.
function Barrados({ casos, jaPagos, aoLiberar }: { casos: Caso[]; jaPagos: (JaPago & { liberado: boolean })[]; aoLiberar: (id: string, sim: boolean) => void }) {
  // Valor do extrato diferente da soma das suas linhas: o total do NIDO ou a leitura está errada.
  const errados = casos.flatMap((c) => c.repasses.filter((r) => r.valor !== r.liquido).map((r) => ({ c, r })));
  const versoes = casos.flatMap((c) => (c.versoes ?? []).map((v) => ({ c, v })));
  if (!jaPagos.length && !errados.length && !versoes.length) return null;
  return (
    <section className="barrados" role="alert">
      {versoes.length > 0 && (
        <>
          <h2>Extrato em duas versões diferentes: fora da soma</h2>
          <p>O mesmo extrato veio duas vezes com valores ou linhas diferentes. Nenhuma versão entra na soma até sobrar só a certa (tire o arquivo com a versão errada).</p>
          <ul>
            {versoes.map(({ c, v }, i) => (
              <li key={`${v.id}|${i}`}>
                <span>
                  <strong className="barrados__contrato">Contrato {c.contrato}</strong> · {v.proprietario} · extrato nº {v.numero} · <strong>{reais(v.valor)}</strong>
                  <span className="caso__meta"> · {v.onde}</span>
                </span>
                <strong>FORA DA SOMA</strong>
              </li>
            ))}
          </ul>
        </>
      )}
      {jaPagos.length > 0 && (
        <>
          <h2>Já pagos em lote anterior: {jaPagos.filter((j) => !j.liberado).length} fora da soma</h2>
          <p>Estes extratos já vieram num lote anterior. Provavelmente o lote ficou aberto no NIDO e eles foram baixados de novo.</p>
          <ul>
            {jaPagos.map((j) => (
              <li key={j.id}>
                <span>
                  <strong className="barrados__contrato">Contrato {j.contrato}</strong> · {j.proprietario} · extrato nº {j.numero} ·{" "}
                  <strong>{reais(j.valor)}</strong>
                  {j.valorAntes !== j.valor && ` (no lote anterior: ${reais(j.valorAntes)})`}
                  <span className="caso__meta"> · Agora: {j.onde} · Antes: {j.ondeAntes}</span>
                </span>
                <strong>{j.liberado ? "ENTRA NA SOMA (liberado à mão)" : "FORA DA SOMA"}</strong>
                <button type="button" className="botao botao--pequeno nao-imprimir" onClick={() => aoLiberar(j.id, !j.liberado)}>
                  {j.liberado ? "Tirar da soma de novo" : "Não foi pago: colocar na soma"}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {errados.length > 0 && (
        <>
          <h2>Valor do extrato diferente da soma das linhas: {errados.length}</h2>
          <p>Estão na soma com o valor do NIDO, mas a conta das linhas dá outro valor. Confira no PDF antes de pagar.</p>
          <ul>
            {errados.map(({ c, r }) => (
              <li key={r.id}>
                <span>
                  <strong className="barrados__contrato">Contrato {c.contrato}</strong> · {r.proprietario} · NIDO: <strong>{reais(r.valor)}</strong> · linhas:{" "}
                  <strong>{reais(r.liquido)}</strong>
                  <span className="caso__meta"> · {r.onde}</span>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

type PropsResultado = {
  casos: Caso[];
  modo: Modo;
  jaPagos: (JaPago & { liberado: boolean })[];
  aoLiberar: (id: string, sim: boolean) => void;
  removidos: number;
  aoRemoverRepasse: (id: string) => void;
  aoRestaurar: () => void;
  /** Extratos dos represados separados nesta conferência: só aparecem no relatório, fora da soma. */
  represados: Repasse[];
  /** Nomes da caixa partilhada dos represados: o relatório ganha "Salvar só de <nome>" para cada um. */
  donos: string[];
  /** Caixa de represados que soma a caução no relatório (marcada no Supabase). */
  somarCaucao?: boolean;
  /** Caixa de represados que mostra os repasses sem banco como os outros, sem avisos (marcada no Supabase). */
  semAvisoBanco?: boolean;
  /** Extratos que a pessoa excluiu: entram na comparação com o total do NIDO. */
  excluidos: Repasse[];
  /** Todos os extratos lidos: a planilha do proprietário usa os que estão no relatório. */
  extratos?: Repasse[];
  /** Decisões da tela, guardadas pelo App (conferência compartilhada): divergências aceitas (id do caso), trocas de
   * conta (chaveRepasse) e lançamentos manuais. */
  aceitos: Set<string>;
  aoAceitar: (id: string, sim: boolean) => void;
  escolhas: Record<string, Conta>;
  aoEscolher: (chave: string, conta: Conta) => void;
  manuais: Manual[];
  aoMudarManuais: (m: Manual[]) => void;
};

export function Resultado({ extratos = [], casos: originais, modo, represados, donos, somarCaucao = false, semAvisoBanco = false, excluidos, jaPagos, aoLiberar, removidos, aoRemoverRepasse, aoRestaurar, aceitos, aoAceitar, escolhas, aoEscolher, manuais, aoMudarManuais }: PropsResultado) {
  const [relatorio, setRelatorio] = useState(false);
  const [dono, setDono] = useState("");
  // Dois boletos no mesmo vencimento viram dois casos (separarBoletos): o arquivo/página diferencia.
  const id = (c: Caso) => `${c.contrato}|${c.vencimento}|${c.onde[0] ?? ""}`;
  const casos: Visto[] = originais.map((c) => (aceitos.has(id(c)) ? { ...c, status: "ok", aceito: true } : c));
  const aceitar = (c: Caso, sim: boolean) => aoAceitar(id(c), sim);
  // Um extrato por vez: os demais recibos ficam sem extrato por definição, então essa seção não interessa.
  const secoes = modo === "um" ? SECOES.filter((s) => s.status !== "sem_extrato") : SECOES;
  // Contas PG Special num card à parte (18/12/2026, pedido do usuário); no relatório e nos totais entram como os outros.
  const special = casos.filter((c) => ehContasPgSpecial(c.situacao));
  // Cada um precisa ser marcado como olhado para abrir o relatório (18/12/2026, pedido do usuário); só nesta tela.
  const [olhados, setOlhados] = useState<Set<string>>(new Set());
  const faltaOlhar = special.filter((c) => !olhados.has(id(c))).length;
  const olhar = (c: Caso, sim: boolean) =>
    setOlhados((o) => {
      const n = new Set(o);
      if (sim) n.add(id(c));
      else n.delete(id(c));
      return n;
    });
  // Diferença de consumo passa como certa: card só para dar uma olhada, sem caixinha (18/12/2026, pedido do usuário).
  const consumo = casos.filter((c) => c.consumo?.length);
  const de = (s: Caso["status"]) => casos.filter((c) => c.status === s && !ehContasPgSpecial(c.situacao));
  // Caução separada dos represados: a deles entra aqui, marcada, e não no card dos represados.
  const caucoes = [
    ...casos.flatMap((c) => c.repasses.filter((r) => r.caucao).map((r) => ({ id: r.id, contrato: c.contrato, competencia: c.competencia, proprietario: r.proprietario, banco: r.banco, pagamento: r.pagamento, valor: r.caucao, represado: false, conferencia: c.caucao }))),
    ...represados.filter((r) => caucaoDe(r)).map((r) => ({ id: idRepasse(r), contrato: r.contrato, competencia: r.competencia, proprietario: r.proprietario, banco: r.banco, pagamento: r.pagamento, valor: caucaoDe(r), represado: true, conferencia: undefined })),
  ].sort((a, b) => Number(a.contrato) - Number(b.contrato));
  const somaCaucoes = caucoes.reduce((n, c) => n + c.valor, 0);
  // Caução que está no recibo e não chegou a nenhum extrato: não entra na lista acima, mas é erro de caução.
  const caucaoSoNoRecibo = casos.filter((c) => c.caucao && !c.repasses.some((r) => r.caucao));
  const errosCaucao = casos.filter((c) => c.caucao?.tipo === "divergencia").length;
  const somaRep = somarRepresados(represados);

  // No relatório "Só <nome>" (caixa partilhada dos represados), o quadro vermelho também mostra só o desse proprietário.
  const doDono = (nome: string) => !dono || !relatorio || nomeSimples(nome) === nomeSimples(dono);
  const barrados = (
    <Barrados
      casos={originais.map((c) => ({ ...c, repasses: c.repasses.filter((r) => doDono(r.proprietario)), versoes: c.versoes?.filter((v) => doDono(v.proprietario)) }))}
      jaPagos={jaPagos.filter((j) => doDono(j.proprietario))}
      aoLiberar={aoLiberar}
    />
  );
  if (relatorio)
    return (
      <>
      {barrados}
      <Relatorio
        caucoes={caucoes}
        casos={casos}
        secoes={secoes}
        escolhas={escolhas}
        aoEscolher={aoEscolher}
        aoFechar={() => {
          setRelatorio(false);
          setDono("");
        }}
        removidos={removidos}
        aoRemoverRepasse={aoRemoverRepasse}
        aoRestaurar={aoRestaurar}
        manuais={manuais}
        aoMudarManuais={aoMudarManuais}
        represados={represados}
        somaRep={somaRep}
        donos={donos}
        somarCaucao={somarCaucao}
        semAvisoBanco={semAvisoBanco}
        dono={dono}
        setDono={setDono}
        jaPagos={jaPagos}
        excluidos={excluidos}
        extratos={extratos}
      />
      </>
    );

  return (
    <div className="resultado">
      {barrados}
      <button type="button" className="botao botao--relatorio" disabled={faltaOlhar > 0} onClick={() => setRelatorio(true)}>
        Ver relatório de repasses
      </button>
      {faltaOlhar > 0 && (
        <p className="alerta nao-imprimir">
          Falta marcar “Dei uma olhada” em {faltaOlhar} contrato(s) do card “Contas PG Special” para ver o relatório.
        </p>
      )}
      {removidos > 0 && (
        <p className="alerta">
          {removidos} extrato(s) removido(s) desta análise.{" "}
          <button type="button" className="botao botao--texto" onClick={aoRestaurar}>
            Colocar de volta
          </button>
        </p>
      )}
      {/* O marcado vai para "Sem divergência" (fechada): o desfazer fica aqui à vista também. */}
      {casos.some((c) => c.aceito) && (
        <div className="alerta nao-imprimir">
          <p>Conferidos manualmente (foram para “Sem divergência”):</p>
          <ul>
            {casos
              .filter((c) => c.aceito)
              .map((c) => (
                <li key={id(c)}>
                  Contrato {c.contrato} · venc. {c.vencimento}{" "}
                  <button type="button" className="botao botao--texto" onClick={() => aceitar(c, false)}>
                    Desfazer
                  </button>
                </li>
              ))}
          </ul>
        </div>
      )}
      <ul className="placar" role="status">
        {secoes.map((s) => (
          <li key={s.status} className={`placar__item placar__item--${s.status}`}>
            <strong>{de(s.status).length}</strong> {s.titulo.toLowerCase()}
          </li>
        ))}
        {special.length > 0 && (
          <li className="placar__item placar__item--represado">
            <strong>{special.length}</strong> contas PG Special
          </li>
        )}
        {consumo.length > 0 && (
          <li className="placar__item placar__item--represado">
            <strong>{consumo.length}</strong> diferença de consumo
          </li>
        )}
        {represados.length > 0 && (
          <li className="placar__item placar__item--represado nao-imprimir">
            <strong>{represados.length}</strong>
            {/* Soma embaixo do texto: em linha, o quadradinho ficava largo e caía para a linha de baixo. */}
            <span className="placar__pilha">
              represados<small>{reais(somaRep.valor)}</small>
            </span>
          </li>
        )}
        <li className="placar__item placar__item--caucao nao-imprimir">
          <strong>{caucoes.length}</strong>
          <span className="placar__pilha">
            caução<small>{reais(somaCaucoes)}</small>
          </span>
        </li>
      </ul>

      {secoes.map((s) => {
        const lista = de(s.status);
        // Contas PG Special logo abaixo de "Conferir manualmente" (18/12/2026, pedido do usuário).
        const depois = s.status === "manual" && (special.length > 0 && (
        <section className="secao--special">
          <details open={faltaOlhar > 0 || special.some((c) => c.status !== "ok")}>
            <summary>
              <h2>Contas PG Special ({special.length})</h2>
            </summary>
            <p className="nota">
              <strong>Lembrete: mesmo os certos, dê uma olhada rápida em cada um e marque “Dei uma olhada”; sem isso o relatório não abre.</strong> Aluguel, multa/juros, abono e IRRF vão ao proprietário; condomínio, IPTU e o resto ficam retidos.
            </p>
            <label>
              <input
                type="checkbox"
                checked={faltaOlhar === 0}
                onChange={(e) => setOlhados(new Set(e.target.checked ? special.map(id) : []))}
              />{" "}
              Marcar todos como “Dei uma olhada”
            </label>
            <ul className="casos">
              {special.map((c) => (
                <CartaoCaso key={id(c)} comStatus olhado={olhados.has(id(c))} aoOlhar={(sim) => olhar(c, sim)} c={c} aoAceitar={(sim) => aceitar(c, sim)} aoRemoverRepasse={aoRemoverRepasse} />
              ))}
            </ul>
          </details>
        </section>
      ));
        const consumoDepois = s.status === "manual" && consumo.length > 0 && (
          <section className="secao--special">
            <details open>
              <summary>
                <h2>Diferença de consumo ({consumo.length})</h2>
              </summary>
              <p className="nota">Passam como certas (não cabe ao financeiro conferir); a lista é só para dar uma olhada.</p>
              <ul className="casos">
                {consumo.map((c) => (
                  <li key={id(c)} className="caso">
                    <p className="caso__titulo">
                      <strong>Contrato {c.contrato}</strong>
                      {c.proprietarios.length > 0 && (
                        <>
                          {" · Proprietário: "}
                          <strong>{c.proprietarios.join(", ")}</strong>
                        </>
                      )}
                    </p>
                    <p className="caso__meta">venc. {c.vencimento}</p>
                    <ul>
                      {c.consumo!.map((t) => (
                        <li key={t}>{t}</li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            </details>
          </section>
        );
        if (!lista.length) return depois || consumoDepois ? <Fragment key={s.status}>{depois}{consumoDepois}</Fragment> : null;
        return (
          <Fragment key={s.status}>
          <section className={`secao--${s.status}`}>
            <details open={s.aberta}>
              <summary>
                <h2>
                  {s.titulo} ({lista.length})
                </h2>
              </summary>
              {s.nota && <p className="nota">{s.nota}</p>}
              <ul className="casos">
                {lista.map((c) => (
                  <CartaoCaso key={id(c)} c={c} aoAceitar={(sim) => aceitar(c, sim)} aoRemoverRepasse={aoRemoverRepasse} />
                ))}
              </ul>
            </details>
          </section>
          {depois}
          {consumoDepois}
          </Fragment>
        );
      })}

      {represados.length > 0 && (
        <section className="secao--manual nao-imprimir" aria-label="Represados fora desta conferência">
          <details>
            <summary>
              <h2>Represados fora desta conferência ({represados.length})</h2>
              <strong className="secao__soma">{reais(somaRep.valor)}</strong>
            </summary>
            <p className="nota">
              Guardados no banco e fora da soma (sem caução: a deles está no card “Depósito caução”). Confira e conclua na página “Represados”.
            </p>
            <ul className="seletor__lista">
              {[...represados]
                .sort((a, b) => Number(a.contrato) - Number(b.contrato))
                .map((r) => (
                  <li key={`${r.numero}|${r.proprietario}`}>
                    Contrato {r.contrato} · {r.proprietario} · extrato nº {r.numero} · {reais(r.pago - caucaoDe(r))}
                  </li>
                ))}
            </ul>
          </details>
        </section>
      )}

      {/* Sempre à vista, mesmo sem caução (pedido do usuário). */}
      <section className="secao--caucao nao-imprimir" aria-label="Depósito caução">
        <details>
          <summary>
            <h2>
              Depósito caução ({caucoes.length}){errosCaucao > 0 && <> <span className="selo selo--divergencia">{errosCaucao} com erro</span></>}
            </h2>
            <strong className="secao__soma">{reais(somaCaucoes)}</strong>
          </summary>
          <p className="nota">
            {caucoes.length || caucaoSoNoRecibo.length ? "Depósito caução nunca entra no Total a repassar. Cada caução é conferida com a do recibo." : "Nenhum depósito caução nesta conferência."}
          </p>
          <ul className="seletor__lista">
            {caucaoSoNoRecibo.map((c) => (
              <li key={`${c.contrato}|${c.vencimento}`}>
                Contrato {c.contrato} · <SeloCaucao conferencia={c.caucao!} />
              </li>
            ))}
            {caucoes.map((c) => (
              <li key={c.id}>
                Contrato {c.contrato} · {c.proprietario} · {reais(c.valor)}
                {c.represado && " · represado (conferida na página Represados)"}
                {c.conferencia && (
                  <>
                    {" "}
                    · <SeloCaucao conferencia={c.conferencia} />
                  </>
                )}
              </li>
            ))}
          </ul>
        </details>
      </section>
    </div>
  );
}
