import { useEffect, useState, type FormEvent } from "react";
import { PAGINAS } from "../paginas";
import { Janela } from "./Janela";
import type { Pagina } from "../../shared/contrato";
import {
  apagarGrupo,
  criarGrupo,
  definirGrupos,
  listarGrupos,
  mudarGrupo,
  type Grupo,
  apagarUsuaria,
  criarUsuaria,
  definirAdmin,
  definirMaster,
  deslogarTodas,
  limparBanco,
  listarRepresados,
  apagarRepresados,
  type Represados,
  deslogarUsuaria,
  enviarLink,
  lerConferencia,
  listarConcluidas,
  listarRepresadosConcluidos,
  devolverRepresados,
  lerLogs,
  listarUsuarias,
  trocarSenha,
  type LinhaLog,
  type Usuaria,
} from "../api";
import type { ConferenciaConcluida } from "../../shared/contrato";
import { nomeSimples } from "../nido/conferir";
import { caixasDosRepresados } from "../represados";
import { ArquivoConferencia, VerConferencia, type CaixaVista } from "./VerConferencia";
import { Carregando } from "./Carregando";

const data = (iso: string | null) => (iso ? new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "—");

/**
 * Área do administrador (aberta pela rodinha de configurações; o Worker recusa as outras usuárias).
 * Senhas não podem ser lidas: o Supabase guarda só o hash. Dá para definir na criação e trocar.
 */
export function Administrador({ eu, principal, master }: { eu: string; principal: boolean; master: boolean }) {
  // Adm master: os poderes do principal, menos criar ou tirar outro master e mexer no principal ou em outro master.
  const chefe = principal || master;
  const [usuarias, setUsuarias] = useState<Usuaria[] | null>(null);
  const [logs, setLogs] = useState<{ conferencia: LinhaLog[]; represados: LinhaLog[] } | null>(null);
  const [aviso, setAviso] = useState("");
  const [erro, setErro] = useState("");
  const [email, setEmail] = useState("");
  const [senha, setSenha] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [grupos, setGrupos] = useState<Grupo[]>([]);
  const [nomeGrupo, setNomeGrupo] = useState("");
  const [paginasGrupo, setPaginasGrupo] = useState<Pagina[]>([]);

  const [represados, setRepresados] = useState<Represados | null>(null);
  const recarregar = () =>
    Promise.all([
      listarUsuarias().then(setUsuarias),
      listarGrupos().then(setGrupos),
      chefe ? listarRepresados().then(setRepresados) : null,
    ]).catch((e: Error) => setErro(e.message));
  useEffect(() => {
    recarregar();
  }, []);

  /** Roda a ação, mostra o resultado e recarrega a lista. */
  const fazer = async <T,>(acao: () => Promise<T>, sucesso: string | ((r: T) => string)) => {
    setOcupado(true);
    setErro("");
    setAviso("");
    try {
      const r = await acao();
      setAviso(typeof sucesso === "string" ? sucesso : sucesso(r));
      await recarregar();
      return true;
    } catch (e) {
      setErro((e as Error).message);
      return false;
    } finally {
      setOcupado(false);
    }
  };

  const criar = async (e: FormEvent) => {
    e.preventDefault();
    if (
      await fazer(
        () => criarUsuaria(email.trim(), senha),
        (r) =>
          `Acesso criado para ${email.trim()}. ` +
          (r.email
            ? "A pessoa vai receber um e-mail com o link do app (a senha você passa em mãos)."
            : "Não deu para mandar o e-mail com o link: passe o endereço do app à pessoa.") +
          " No primeiro acesso, a senha precisa ser trocada.",
      )
    ) {
      setEmail("");
      setSenha("");
    }
  };

  const alternar = <T,>(lista: T[], item: T) => (lista.includes(item) ? lista.filter((x) => x !== item) : [...lista, item]);

  const novoGrupo = async (e: FormEvent) => {
    e.preventDefault();
    if (await fazer(() => criarGrupo(nomeGrupo.trim(), paginasGrupo), `Grupo ${nomeGrupo.trim()} criado.`)) {
      setNomeGrupo("");
      setPaginasGrupo([]);
    }
  };
  const mudarPaginaDoGrupo = (g: Grupo, p: Pagina) =>
    fazer(() => mudarGrupo({ ...g, paginas: alternar(g.paginas, p) }), `Páginas do grupo ${g.nome} atualizadas.`);
  const renomearGrupo = (g: Grupo) => {
    const nome = prompt("Novo nome do grupo:", g.nome)?.trim();
    if (nome && nome !== g.nome) fazer(() => mudarGrupo({ ...g, nome }), `Grupo renomeado para ${nome}.`);
  };
  const tirarGrupo = (g: Grupo) => {
    if (!confirm(`Apagar o grupo ${g.nome}? Quem está nele perde as páginas que só ele libera.`)) return;
    fazer(() => apagarGrupo(g.id), `Grupo ${g.nome} apagado.`);
  };
  const [janelaGrupos, setJanelaGrupos] = useState(false);
  const [gruposDe, setGruposDe] = useState<Usuaria | null>(null);
  const [escolhidos, setEscolhidos] = useState<string[]>([]);
  const [exclusivas, setExclusivas] = useState<Pagina[]>([]);
  const abrirGruposDe = (u: Usuaria) => {
    setErro("");
    setEscolhidos(u.grupos.filter((id) => grupos.some((g) => g.id === id)));
    setExclusivas(u.paginas);
    setGruposDe(u);
  };
  const salvarGruposDe = async () => {
    if (gruposDe && (await fazer(() => definirGrupos(gruposDe.id, escolhidos, exclusivas), `Acesso de ${gruposDe.email} atualizado.`)))
      setGruposDe(null);
  };

  const novaSenha = (u: Usuaria) => {
    const s = prompt(`Nova senha para ${u.email} (mínimo 8 caracteres):`);
    if (s === null) return;
    if (s.length < 8) return setErro("A senha precisa de pelo menos 8 caracteres.");
    fazer(
      () => trocarSenha(u.id, s),
      ehEu(u) ? "Sua senha foi trocada." : `Senha de ${u.email} trocada. No próximo acesso, a pessoa escolhe uma senha nova.`,
    );
  };

  const apagar = (u: Usuaria) => {
    if (!confirm(`Apagar o acesso de ${u.email}? A pessoa sai do app na hora e isso não pode ser desfeito.`)) return;
    fazer(() => apagarUsuaria(u.id), `Acesso de ${u.email} apagado.`);
  };

  const mudarAdmin = (u: Usuaria) => {
    const dar = !u.admin;
    const texto = dar
      ? `Dar permissão de administrador a ${u.email}? Com ela, a pessoa poderá criar e apagar acessos, trocar senhas, ver os logs e baixar a conferência do dia.`
      : `Tirar a permissão de administrador de ${u.email}?`;
    if (!confirm(texto)) return;
    fazer(
      () => definirAdmin(u.id, dar),
      dar ? `${u.email} agora tem permissão de administrador.` : `${u.email} não tem mais permissão de administrador.`,
    );
  };

  const mudarMaster = (u: Usuaria) => {
    const dar = !u.master;
    const texto = dar
      ? `Tornar ${u.email} adm master? A pessoa poderá fazer tudo o que você faz, menos criar ou tirar outro adm master e mexer na sua conta.`
      : `Tirar o adm master de ${u.email}? A pessoa continua administrador comum.`;
    if (!confirm(texto)) return;
    fazer(() => definirMaster(u.id, dar), dar ? `${u.email} agora é adm master.` : `${u.email} não é mais adm master.`);
  };

  const deslogar = (u: Usuaria) => {
    if (!confirm(`Deslogar ${u.email}? Na próxima ação, a pessoa volta para a tela de login.`)) return;
    fazer(() => deslogarUsuaria(u.id), `Sessão de ${u.email} encerrada.`);
  };
  // "Enviar link do app": pop-up para escolher a conta e reenviar o e-mail com o link.
  const [janelaLink, setJanelaLink] = useState(false);
  const [linkPara, setLinkPara] = useState("");
  const mandarLink = async () => {
    const u = usuarias?.find((x) => x.id === linkPara);
    if (!u) return;
    const ok = await fazer(
      () => enviarLink(u.id),
      (r) => (r.email ? `Link do app enviado para ${u.email}.` : `Não deu para mandar o e-mail para ${u.email}: passe o endereço do app à pessoa.`),
    );
    if (ok) {
      setJanelaLink(false);
      setLinkPara("");
    }
  };

  const deslogarTodos = () => {
    if (!confirm("Deslogar todos os acessos, menos o seu? Na próxima ação, cada pessoa volta para a tela de login.")) return;
    fazer(deslogarTodas, "Todos os acessos foram deslogados (menos o seu).");
  };

  // Limpar o banco (principal e masters): conferência do dia e/ou todos os represados guardados.
  const [limparConferencia, setLimparConferencia] = useState(true);
  const [limparRepresados, setLimparRepresados] = useState(false);
  const limpar = () => {
    const oQue = [limparConferencia && "a conferência do dia (Repasses juntados)", limparRepresados && "TODOS os represados guardados"].filter(Boolean).join(" e ");
    if (!confirm(`Apagar ${oQue}? Não dá para desfazer.`)) return;
    fazer(() => limparBanco(limparConferencia, limparRepresados), "Banco limpo.");
  };

  // Represados de um nome só: a mesma caixa da página Represados (um proprietário, ou o grupo dos partilhados).
  const caixas = caixasDosRepresados(represados).filter((c) => c.repasses.length);
  const [caixaEscolhida, setCaixaEscolhida] = useState("");
  const limparCaixa = () => {
    const c = caixas.find((x) => x.chave === caixaEscolhida);
    if (!c) return;
    const ids = c.ids;
    if (!confirm(`Apagar os ${ids.length} documentos guardados de ${c.nome}? Não dá para desfazer.`)) return;
    fazer(() => apagarRepresados(ids), `Represados de ${c.nome} apagados.`).then(() => setCaixaEscolhida(""));
  };

  /** O Worker confere de novo; aqui só esconde o que não dá para fazer. */
  const ehEu = (u: Usuaria) => u.email.toLowerCase() === eu.toLowerCase();
  const podeMexer = (u: Usuaria) => ehEu(u) || (!u.principal && (principal || (chefe && !u.master) || !u.admin));

  const [acoesDe, setAcoesDe] = useState<Usuaria | null>(null);
  const temAcoes = (u: Usuaria) => podeMexer(u) || (principal && !ehEu(u) && !u.principal);
  /** Fecha o pop-up e segue para a ação (que pede confirmação ou a senha nova). */
  const fazerAcao = (acao: (u: Usuaria) => void) => {
    const u = acoesDe;
    setAcoesDe(null);
    if (u) acao(u);
  };

  const baixar = (dados: unknown, nome: string) => {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([JSON.stringify(dados, null, 2)], { type: "application/json" }));
    link.download = nome;
    link.click();
    URL.revokeObjectURL(link.href);
  };
  const copiarConferencia = () =>
    fazer(async () => {
      const r = await lerConferencia(null);
      if (!("conferencia" in r) || !r.conferencia) throw new Error("Não há conferência em andamento agora.");
      baixar(r.conferencia, `conferencia-do-dia-${new Date().toISOString().slice(0, 10)}.json`);
    }, "Cópia da conferência em andamento salva no computador.");
  // Concluídas ("Concluir conferência" em Repasses juntados): ficam 7 dias.
  const [concluidas, setConcluidas] = useState<Awaited<ReturnType<typeof listarConcluidas>> | null>(null);
  const verConcluidas = () => fazer(async () => setConcluidas(await listarConcluidas()), "");
  // Represados: cópia de cada caixa concluída (apagada do banco), também 7 dias.
  const [repConcluidos, setRepConcluidos] = useState<ConferenciaConcluida[] | null>(null);
  const verRepConcluidos = () => fazer(async () => setRepConcluidos(await listarRepresadosConcluidos()), "");
  // Ver uma conferência (concluída hoje ou de um arquivo baixado antes) como ela estava na tela.
  const [vendo, setVendo] = useState<(ArquivoConferencia & { titulo: string; caixa?: CaixaVista }) | null>(null);
  // Caixa dos represados: proprietários dos extratos e as marcas de hoje dos nomes (soma caução, sem aviso de banco).
  const abrirCaixa = (c: ConferenciaConcluida, titulo: string) =>
    fazer(async () => {
      const r = await listarRepresados();
      const donos = [...new Set(c.base.repasses.map((x) => x.proprietario))].sort((a, b) => a.localeCompare(b, "pt-BR"));
      const marcado = (nomes: string[] = []) => donos.some((d) => nomes.some((n) => nomeSimples(n) === nomeSimples(d)));
      setVendo({ ...c, titulo, caixa: { donos, somarCaucao: marcado(r.somaCaucao), semAvisoBanco: marcado(r.semAvisoBanco) } });
    }, "");
  // A caixa concluída volta para a página Represados (como antes de concluir) e a cópia sai desta lista.
  const devolver = (c: ConferenciaConcluida, nomes: string) => {
    if (!confirm(`Devolver ${nomes} para a página Represados? Os documentos voltam para o banco e saem desta lista.`)) return;
    fazer(
      async () => {
        const { devolvidos } = await devolverRepresados(c.id);
        setRepConcluidos((l) => l?.filter((x) => x.id !== c.id) ?? null);
        return devolvidos;
      },
      (n) => (n ? `${nomes}: ${n} documento(s) de volta na página Represados.` : `${nomes}: os documentos já estavam na página Represados.`),
    );
  };
  /** Lista das concluídas (conferência do dia ou caixas dos represados), com Abrir e Baixar (e Devolver, nos represados). */
  const listaConcluidas = (itens: ConferenciaConcluida[], arquivo: string, caixa: boolean) => (
    <ul>
      {itens.map((c) => {
        const data = new Date(c.concluida_em);
        const dia = data.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
        const quando = data.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
        const titulo = `concluída em ${dia} às ${quando} por ${c.concluida_por}`;
        const nomes = [...new Set(c.base.repasses.map((x) => x.proprietario))].join(" + ") || "só recibos";
        return (
          <li key={c.id}>
            {dia} {quando} · {c.concluida_por} · {caixa && `${nomes} · `}
            {c.base.repasses.length} extrato(s), {c.base.recibos.length} recibo(s){" "}
            <button type="button" className="botao botao--texto" disabled={ocupado} onClick={() => (caixa ? abrirCaixa(c, titulo) : setVendo({ ...c, titulo }))}>
              Abrir
            </button>{" "}
            <button type="button" className="botao botao--texto" onClick={() => baixar(c, `${arquivo}-${c.concluida_em.slice(0, 10)}-${quando.replace(":", "h")}.json`)}>
              Baixar
            </button>
            {caixa && (
              <>
                {" "}
                <button type="button" className="botao botao--texto" disabled={ocupado} onClick={() => devolver(c, nomes)}>
                  Devolver para Represados
                </button>
              </>
            )}
          </li>
        );
      })}
    </ul>
  );
  const abrirArquivo = async (arquivo: File | undefined) => {
    if (!arquivo) return;
    setErro("");
    try {
      if (!/\.json$/i.test(arquivo.name)) throw new Error();
      const lido = ArquivoConferencia.safeParse(JSON.parse(await arquivo.text()));
      if (!lido.success) throw new Error();
      setVendo({ ...lido.data, titulo: arquivo.name });
    } catch {
      setErro("Esse arquivo não é uma conferência baixada por esta página.");
    }
  };

  if (vendo)
    return (
      <>
        <div className="acoes nao-imprimir">
          <button type="button" className="botao botao--secundario" onClick={() => setVendo(null)}>
            Voltar ao Administrador
          </button>
        </div>
        <h1>Conferência: {vendo.titulo}</h1>
        <p className="subtitulo nao-imprimir">
          {vendo.caixa ? "Cópia da caixa dos represados, guardada ao apagar do banco." : "Como estava na tela de Repasses juntados."} Dá para mexer para
          conferir, mas nada aqui é salvo.
        </p>
        <VerConferencia base={vendo.base} decisoes={vendo.decisoes} caixa={vendo.caixa} />
      </>
    );

  return (
    <>
      <h1>Administrador</h1>
      <p className="subtitulo">
        Só administradores veem esta página{principal ? " (você é o principal: só você cria e tira o adm master)" : master ? " (você é adm master)" : ""}.
        Senhas não podem ser vistas (o Supabase guarda só um código embaralhado): dá para trocar.
      </p>
      {erro && (
        <p className="erro" role="alert">
          {erro}
        </p>
      )}
      {aviso && (
        <p className="caso__meta" role="status">
          {aviso}
        </p>
      )}

      <section className="admin">
        <h2>Acessos</h2>
        <form className="admin__form" onSubmit={criar}>
          <label className="campo">
            E-mail
            <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" />
          </label>
          <label className="campo">
            Senha
            <input
              type="text"
              required
              minLength={8}
              value={senha}
              onChange={(e) => setSenha(e.target.value)}
              autoComplete="new-password"
            />
          </label>
          <button type="submit" className="botao" disabled={ocupado}>
            Criar acesso
          </button>
        </form>
        <p>
          <button type="button" className="botao botao--secundario botao--pequeno" disabled={ocupado || !usuarias} onClick={() => (setErro(""), setJanelaLink(true))}>
            Enviar link do app
          </button>
        </p>
        {janelaLink && usuarias && (
          <Janela titulo="Enviar link do app" aoFechar={() => setJanelaLink(false)}>
            {erro && (
              <p className="erro" role="alert">
                {erro}
              </p>
            )}
            <label className="campo">
              Conta
              <select value={linkPara} onChange={(e) => setLinkPara(e.target.value)}>
                <option value="">Escolha a conta</option>
                {usuarias.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.email}
                  </option>
                ))}
              </select>
            </label>
            <p className="caso__meta">A pessoa recebe o mesmo e-mail de boas-vindas, só com o link do app (sem senha).</p>
            <button type="button" className="botao" disabled={ocupado || !linkPara} onClick={mandarLink}>
              Enviar
            </button>
          </Janela>
        )}
        {chefe && (
          <p>
            <button type="button" className="botao botao--secundario botao--pequeno" disabled={ocupado} onClick={deslogarTodos}>
              Deslogar todos (menos você)
            </button>
          </p>
        )}
        {chefe && (
          <fieldset className="limpar-banco">
            <legend>Limpar o banco de dados</legend>
            <label>
              <input type="checkbox" checked={limparConferencia} onChange={(e) => setLimparConferencia(e.target.checked)} /> Conferência do dia (Repasses
              juntados), a em andamento e as concluídas hoje
            </label>
            <label>
              <input type="checkbox" checked={limparRepresados} onChange={(e) => setLimparRepresados(e.target.checked)} /> Todos os represados guardados (os
              nomes cadastrados ficam)
            </label>
            <button
              type="button"
              className="botao botao--secundario botao--pequeno"
              disabled={ocupado || (!limparConferencia && !limparRepresados)}
              onClick={limpar}
            >
              Limpar
            </button>
            <label className="campo">
              Ou apagar só os represados de
              <select value={caixaEscolhida} onChange={(e) => setCaixaEscolhida(e.target.value)}>
                <option value="">{caixas.length ? "Escolha o nome" : "Nenhum represado guardado"}</option>
                {caixas.map((c) => (
                  <option key={c.chave} value={c.chave}>
                    {c.nome} ({c.repasses.length} extrato(s))
                  </option>
                ))}
              </select>
            </label>
            <button type="button" className="botao botao--secundario botao--pequeno" disabled={ocupado || !caixaEscolhida} onClick={limparCaixa}>
              Apagar desse nome
            </button>
          </fieldset>
        )}
        {!usuarias ? (
          <Carregando />
        ) : (
          <table className="admin__tabela">
            <thead>
              <tr>
                <th scope="col">E-mail</th>
                <th scope="col">Criada em</th>
                <th scope="col">Último acesso</th>
                <th scope="col">Grupos</th>
                <th scope="col">Ações</th>
              </tr>
            </thead>
            <tbody>
              {usuarias.map((u) => (
                <tr key={u.id}>
                  <td>
                    {u.email} {u.principal && <span className="selo">Administrador principal</span>}
                    {u.master ? <span className="selo">Adm master</span> : u.admin && <span className="selo">Administrador</span>}{" "}
                    {u.bloqueada && <span className="selo selo--manual">Bloqueado</span>}
                  </td>
                  <td>{data(u.criada)}</td>
                  <td>{data(u.ultimoAcesso)}</td>
                  <td>
                    {u.admin || u.principal ? (
                      <span className="caso__meta">Todas (administrador)</span>
                    ) : (
                      <button
                        type="button"
                        className="botao botao--pequeno botao--secundario"
                        disabled={ocupado || !podeMexer(u)}
                        onClick={() => abrirGruposDe(u)}
                      >
                        Grupos ({u.grupos.filter((id) => grupos.some((g) => g.id === id)).length})
                        {u.paginas.length > 0 && ` + ${u.paginas.length} exclusiva${u.paginas.length > 1 ? "s" : ""}`}
                      </button>
                    )}
                  </td>
                  <td>
                    {temAcoes(u) && (
                      <button
                        type="button"
                        className="botao botao--pequeno botao--secundario"
                        disabled={ocupado}
                        onClick={() => setAcoesDe(u)}
                      >
                        Ações
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="admin">
        <h2>Grupos de acesso</h2>
        <p className="caso__meta">
          Cada grupo libera páginas. A pessoa vê as páginas de todos os grupos em que está; sem grupo, não vê nenhuma. Administradores veem
          todas.
        </p>
        <button type="button" className="botao botao--secundario" onClick={() => setJanelaGrupos(true)}>
          Grupos de acesso ({grupos.length})
        </button>
        {janelaGrupos && (
          <Janela titulo="Grupos de acesso" aoFechar={() => setJanelaGrupos(false)}>
            {erro && (
              <p className="erro" role="alert">
                {erro}
              </p>
            )}
            <form className="admin__form" onSubmit={novoGrupo}>
              <label className="campo">
                Nome do grupo
                <input required maxLength={60} value={nomeGrupo} onChange={(e) => setNomeGrupo(e.target.value)} />
              </label>
              <fieldset className="admin__grupos">
                <legend>Páginas</legend>
                {PAGINAS.map((p) => (
                  <label key={p.id} className="admin__marca">
                    <input
                      type="checkbox"
                      checked={paginasGrupo.includes(p.id)}
                      onChange={() => setPaginasGrupo(alternar(paginasGrupo, p.id))}
                    />
                    {p.nome}
                  </label>
                ))}
              </fieldset>
              <button type="submit" className="botao" disabled={ocupado}>
                Criar grupo
              </button>
            </form>
            {grupos.length > 0 && (
              <table className="admin__tabela">
                <thead>
                  <tr>
                    <th scope="col">Grupo</th>
                    {PAGINAS.map((p) => (
                      <th key={p.id} scope="col">
                        {p.nome}
                      </th>
                    ))}
                    <th scope="col">Ações</th>
                  </tr>
                </thead>
                <tbody>
                  {grupos.map((g) => (
                    <tr key={g.id}>
                      <td>{g.nome}</td>
                      {PAGINAS.map((p) => (
                        <td key={p.id}>
                          <input
                            type="checkbox"
                            aria-label={`${p.nome} no grupo ${g.nome}`}
                            checked={g.paginas.includes(p.id)}
                            disabled={ocupado}
                            onChange={() => mudarPaginaDoGrupo(g, p.id)}
                          />
                        </td>
                      ))}
                      <td className="admin__acoes">
                        <button type="button" className="botao botao--pequeno" disabled={ocupado} onClick={() => renomearGrupo(g)}>
                          Renomear
                        </button>
                        <button type="button" className="botao botao--pequeno" disabled={ocupado} onClick={() => tirarGrupo(g)}>
                          Apagar
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Janela>
        )}
      </section>

      {acoesDe && (
        <Janela titulo={`Ações para ${acoesDe.email}`} aoFechar={() => setAcoesDe(null)}>
          <div className="janela__lista">
            {podeMexer(acoesDe) && (
              <button type="button" className="botao botao--secundario" onClick={() => fazerAcao(novaSenha)}>
                Trocar senha
              </button>
            )}
            {chefe && podeMexer(acoesDe) && !ehEu(acoesDe) && (
              <button type="button" className="botao botao--secundario" onClick={() => fazerAcao(deslogar)}>
                Deslogar
              </button>
            )}
            {chefe && podeMexer(acoesDe) && !ehEu(acoesDe) && (
              <button type="button" className="botao botao--secundario" onClick={() => fazerAcao(mudarAdmin)}>
                {acoesDe.admin ? "Tirar permissão de administrador" : "Dar permissão de administrador"}
              </button>
            )}
            {principal && !acoesDe.principal && !ehEu(acoesDe) && (
              <button type="button" className="botao botao--secundario" onClick={() => fazerAcao(mudarMaster)}>
                {acoesDe.master ? "Tirar adm master" : "Tornar adm master"}
              </button>
            )}
            {podeMexer(acoesDe) && !ehEu(acoesDe) && (
              <button type="button" className="botao botao--secundario" onClick={() => fazerAcao(apagar)}>
                Apagar acesso
              </button>
            )}
          </div>
        </Janela>
      )}

      {gruposDe && (
        <Janela titulo={`Grupos de ${gruposDe.email}`} aoFechar={() => setGruposDe(null)}>
          {!grupos.length ? (
            <p className="caso__meta">Ainda não há grupos. Crie em "Grupos de acesso".</p>
          ) : (
            <div className="janela__lista">
              {grupos.map((g) => (
                <label key={g.id} className="admin__marca">
                  <input type="checkbox" checked={escolhidos.includes(g.id)} onChange={() => setEscolhidos(alternar(escolhidos, g.id))} />
                  <span>
                    <strong>{g.nome}</strong>
                    <span className="caso__meta">
                      {" "}
                      ·{" "}
                      {g.paginas.length
                        ? PAGINAS.filter((p) => g.paginas.includes(p.id))
                            .map((p) => p.nome)
                            .join(", ")
                        : "nenhuma página"}
                    </span>
                  </span>
                </label>
              ))}
            </div>
          )}
          <fieldset className="admin__grupos">
            <legend>Páginas exclusivas desta pessoa (fora dos grupos)</legend>
            {PAGINAS.map((p) => (
              <label key={p.id} className="admin__marca">
                <input type="checkbox" checked={exclusivas.includes(p.id)} onChange={() => setExclusivas(alternar(exclusivas, p.id))} />
                {p.nome}
              </label>
            ))}
          </fieldset>
          {erro && (
            <p className="erro" role="alert">
              {erro}
            </p>
          )}
          <button type="button" className="botao" disabled={ocupado} onClick={salvarGruposDe}>
            Salvar
          </button>
        </Janela>
      )}

      <section className="admin">
        <h2>Conferência do dia</h2>
        <p className="caso__meta">
          Salva no computador um arquivo com os dados lidos e as decisões da conferência guardada agora (tem nomes, CPF e contas: guarde com
          cuidado).
        </p>
        <button type="button" className="botao botao--secundario" disabled={ocupado} onClick={copiarConferencia}>
          Baixar cópia da conferência em andamento
        </button>
        <h3>Concluídas nos últimos 7 dias</h3>
        <p className="caso__meta">As conferências que alguém concluiu, da mais nova para a mais antiga. Cada uma fica 7 dias.</p>
        <button type="button" className="botao botao--secundario" disabled={ocupado} onClick={verConcluidas}>
          {concluidas ? "Atualizar a lista" : "Ver as concluídas"}
        </button>
        {concluidas &&
          (concluidas.length === 0 ? (
            <p className="caso__meta">Nenhuma conferência concluída nos últimos 7 dias.</p>
          ) : (
            listaConcluidas(concluidas, "conferencia-concluida", false)
          ))}
        <h3>Represados concluídos nos últimos 7 dias</h3>
        <p className="caso__meta">
          Cópia de cada caixa dos represados apagada do banco (Concluir e apagar, apagar de um nome ou pedido pelo Telegram), da mais nova para a
          mais antiga. Cada uma fica 7 dias; "Abrir" confere de novo como na página Represados e "Devolver para Represados" põe a caixa de volta lá.
        </p>
        <button type="button" className="botao botao--secundario" disabled={ocupado} onClick={verRepConcluidos}>
          {repConcluidos ? "Atualizar a lista" : "Ver os represados concluídos"}
        </button>
        {repConcluidos &&
          (repConcluidos.length === 0 ? (
            <p className="caso__meta">Nenhuma caixa dos represados concluída nos últimos 7 dias.</p>
          ) : (
            listaConcluidas(repConcluidos, "represados-concluidos", true)
          ))}
        <h3>Abrir um arquivo baixado</h3>
        <p className="caso__meta">Mostra uma conferência baixada antes (de hoje ou de outro dia) como ela estava na tela. O arquivo é lido só neste computador.</p>
        <label className="botao botao--secundario">
          Escolher arquivo (.json)
          <input type="file" accept=".json,application/json" hidden onChange={(e) => abrirArquivo(e.target.files?.[0]).finally(() => (e.target.value = ""))} />
        </label>
      </section>

      <section className="admin">
        <h2>Logs (últimos 30 dias)</h2>
        {!logs ? (
          <button
            type="button"
            className="botao botao--secundario"
            onClick={() => lerLogs().then(setLogs, (e: Error) => setErro(e.message))}
          >
            Ver logs
          </button>
        ) : (
          <>
            <TabelaLog titulo="Conferência do dia" linhas={logs.conferencia} />
            <TabelaLog titulo="Represados" linhas={logs.represados} />
          </>
        )}
      </section>
    </>
  );
}

function TabelaLog({ titulo, linhas }: { titulo: string; linhas: LinhaLog[] }) {
  return (
    <details className="admin__log" open>
      <summary>
        {titulo} · {linhas.length} registro(s)
      </summary>
      <table className="admin__tabela">
        <thead>
          <tr>
            <th scope="col">Quando</th>
            <th scope="col">Ação</th>
            <th scope="col">Contrato</th>
            <th scope="col">Extrato</th>
            <th scope="col">Quem</th>
          </tr>
        </thead>
        <tbody>
          {linhas.map((l, i) => (
            <tr key={i}>
              <td>{data(l.quando)}</td>
              <td>{[l.acao, l.tipo].filter(Boolean).join(" · ")}</td>
              <td>{l.contrato}</td>
              <td>{l.extrato}</td>
              <td>{l.feito_por || l.guardado_por}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}
