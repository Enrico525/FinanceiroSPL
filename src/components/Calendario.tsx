import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { Conta, ContaNova } from "../../shared/contrato";
import { apagarConta, criarContas, mudarConta } from "../api";
import { hoje, JANELA_DIAS, relatorioCsv, situacaoDoMes, tipoDaConta, somar, somarDia, mudarMes, ocorrenciasDoMes, pendencias, proximoMes, diasNoMes, type Ocorrencia } from "../calendario";
import { reais } from "../nido/conferir";
import { dataNoMes, lerPlanilha, lerValor } from "../planilha";
import { Janela } from "./Janela";
import { Carregando } from "./Carregando";
import { RodaDeCores } from "./RodaDeCores";

const SEMANA = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const nomeDoMes = (mes: string) => ((s) => s[0].toUpperCase() + s.slice(1))(new Date(`${mes}-15T12:00:00Z`).toLocaleDateString("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" }));
const dataBr = (d: string) => d.split("-").reverse().join("/");
const valorEmTexto = (c: number) => (c / 100).toFixed(2).replace(".", ",");
// Mesma conta: avulsa pelo nome, valor e data; mensal pelo nome e dia (o valor e o mês mudam).
const chave = (c: ContaNova) => `${c.nome.toLowerCase().replace(/\s+/g, " ")}|${c.mensal ? `m|${c.vencimento.slice(8)}` : `${c.valor}|${c.vencimento}`}`;
const situacao = (o: Ocorrencia, dia: string) => (o.paga ? "paga" : o.data < dia ? "vencida" : o.valor === null ? "semvalor" : "aberta");
// Conta com cor: fundo misturado ao papel (a borda da situação continua por cima).
const comCor = (cor: string) => ({ "--cor-conta": cor }) as CSSProperties;
const valorNaTela = (o: Ocorrencia) => (o.valor === null ? "Informar valor" : reais(o.valor));

/**
 * Aviso em qualquer página: as contas não pagas de 2 dias antes a 2 dias depois de hoje, uma a uma, com "Paga" para
 * dar baixa ali mesmo (paga some do aviso); vencidas há mais tempo e mensais do mês sem valor, resumidas.
 */
export function AvisoContas({ contas, aoMudar, aoAbrir }: { contas: Conta[] | null; aoMudar: () => Promise<void>; aoAbrir?: () => void }) {
  const dia = hoje();
  const { atrasadas, janela, semValor } = useMemo(() => pendencias(contas ?? [], dia), [contas, dia]);
  const [ocupado, setOcupado] = useState("");
  const [erro, setErro] = useState("");
  if (!atrasadas.length && !janela.length && !semValor.length) return null;
  const soma = (l: Ocorrencia[]) => {
    const falta = l.filter((o) => o.valor === null).length;
    const total = somar(l);
    return !falta ? reais(total) : total ? `${reais(total)} + ${falta} sem valor` : "sem valor";
  };
  const curta = (d: string) => dataBr(d).slice(0, 5);
  const marcarPaga = async (o: Ocorrencia) => {
    setOcupado(o.conta.id + o.mes);
    setErro("");
    try {
      await mudarConta(mudarMes(o.conta, o.mes, { paga: true }));
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      await aoMudar().catch(() => undefined);
      setOcupado("");
    }
  };
  return (
    <section className={`alerta aviso-topo aviso-contas${atrasadas.length || janela.some((o) => o.data < dia) ? " aviso-contas--vencida" : ""}`} aria-label="Contas a pagar">
      <div className="aviso-contas__topo">
        <strong>
          Contas a pagar de {curta(somarDia(dia, -JANELA_DIAS))} a {curta(somarDia(dia, JANELA_DIAS))}
        </strong>
        {aoAbrir && (
          <button type="button" className="botao botao--texto" onClick={aoAbrir}>
            Abrir calendário
          </button>
        )}
      </div>
      {janela.length > 0 ? (
        <ul className="aviso-contas__lista">
          {janela.map((o) => (
            <li key={o.conta.id + o.mes} className={`aviso-contas__item aviso-contas__item--${situacao(o, dia)}`}>
              <span className="aviso-contas__data">
                {curta(o.data)}
                {o.data === dia && " · hoje"}
              </span>
              <span className="aviso-contas__nome">{o.conta.nome}</span>
              <strong>{o.valor === null ? "sem valor" : reais(o.valor)}</strong>
              {o.valor === null ? (
                <span className="aviso-contas__falta">informe o valor no calendário</span>
              ) : (
                <button type="button" className="botao botao--secundario" disabled={!!ocupado} onClick={() => marcarPaga(o)}>
                  {ocupado === o.conta.id + o.mes ? "Salvando…" : "✓ Paga"}
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="aviso-contas__linha">Nenhuma conta a pagar nesses dias.</p>
      )}
      {atrasadas.length > 0 && (
        <p className="aviso-contas__linha">
          Mais {atrasadas.length} vencida{atrasadas.length > 1 ? "s" : ""} há mais tempo sem pagar ({soma(atrasadas)}).
        </p>
      )}
      {semValor.length > 0 && (
        <p className="aviso-contas__linha">
          {semValor.length} mensa{semValor.length > 1 ? "is" : "l"} deste mês ainda sem valor.
        </p>
      )}
      {erro && (
        <p className="erro" role="alert">
          {erro}
        </p>
      )}
    </section>
  );
}

type Tipo = "avulsa" | "mensal" | "parcelada";
type Edicao = { conta: Conta | null; nome: string; descricao: string; valor: string; vencimento: string; tipo: Tipo; parcelas: string };
const tipoDe = (c: Conta): Tipo => (!c.mensal ? "avulsa" : c.parcelas ? "parcelada" : "mensal");

export function Calendario({ contas, aoMudar }: { contas: Conta[] | null; aoMudar: () => Promise<void> }) {
  const dia = hoje();
  const [mes, setMes] = useState(dia.slice(0, 7));
  const [aberta, setAberta] = useState<{ id: string; mes: string } | null>(null);
  const [edicao, setEdicao] = useState<Edicao | null>(null);
  // `dias`: planilha só com o dia do mês (contas mensais); a pessoa escolhe em que mês começam (`mesInicio`).
  const [importadas, setImportadas] = useState<{ contas: ContaNova[]; dias: (number | null)[]; mesInicio: string; erros: string[]; repetidas: number } | null>(null);
  const [valorMes, setValorMes] = useState("");
  const [dataMes, setDataMes] = useState("");
  const [erro, setErro] = useState("");
  const [ocupado, setOcupado] = useState(false);
  // Roda de cores aberta no pop-up: a cor sendo escolhida (null = fechada).
  const [corNova, setCorNova] = useState<string | null>(null);
  // Arrastar uma conta para outro dia do mês na grade.
  const arrastada = useRef<Ocorrencia | null>(null);
  const [alvo, setAlvo] = useState("");

  const doMes = useMemo(() => ocorrenciasDoMes(contas ?? [], mes), [contas, mes]);
  const total = somar(doMes);
  const pago = somar(doMes.filter((o) => o.paga));
  const faltaValor = doMes.filter((o) => o.valor === null).length;
  const ocorrencia = aberta && contas ? ocorrenciasDoMes(contas, aberta.mes).find((o) => o.conta.id === aberta.id) : undefined;
  // Mês sem valor: o cursor já vai para o campo (depois do pop-up abrir, que leva o foco para o "Fechar").
  const campoValor = useRef<HTMLInputElement>(null);
  const semValor = ocorrencia?.valor === null;
  useEffect(() => {
    if (semValor) campoValor.current?.focus();
  }, [aberta, semValor]);

  // Toda gravação: mostra o erro e relê do banco (a outra pessoa pode ter mudado algo).
  const gravar = async (acao: () => Promise<unknown>) => {
    setOcupado(true);
    setErro("");
    try {
      await acao();
      return true;
    } catch (e) {
      setErro((e as Error).message);
      return false;
    } finally {
      await aoMudar().catch(() => undefined);
      setOcupado(false);
    }
  };

  const abrir = (o: Ocorrencia) => {
    setAberta({ id: o.conta.id, mes: o.mes });
    setValorMes(o.valor === null ? "" : valorEmTexto(o.valor));
    setDataMes(o.data);
    setCorNova(null);
    setErro("");
  };

  const salvarEdicao = async () => {
    if (!edicao) return;
    const valor = lerValor(edicao.valor);
    if (!edicao.nome.trim() || valor === null || !edicao.vencimento) return setErro("Preencha nome, valor (ex.: 1.234,56) e vencimento.");
    const parcelas = edicao.tipo === "parcelada" ? Number(edicao.parcelas) : 0;
    if (edicao.tipo === "parcelada" && !(Number.isInteger(parcelas) && parcelas >= 2 && parcelas <= 360)) return setErro("Informe quantas parcelas (de 2 a 360).");
    const dados = { nome: edicao.nome.trim(), descricao: edicao.descricao.trim(), cor: edicao.conta?.cor ?? "", valor, vencimento: edicao.vencimento, mensal: edicao.tipo !== "avulsa", parcelas };
    if (await gravar(() => (edicao.conta ? mudarConta({ ...edicao.conta, ...dados }) : criarContas([dados])))) {
      setEdicao(null);
      if (!edicao.conta) setMes(dados.vencimento.slice(0, 7));
    }
  };

  const importar = async (arquivo: File | undefined) => {
    if (!arquivo) return;
    const lido = await lerPlanilha(arquivo);
    const existentes = new Set((contas ?? []).map(chave));
    const fica = lido.contas.map((c) => !existentes.has(chave(c)));
    setImportadas({
      contas: lido.contas.filter((_, i) => fica[i]),
      dias: lido.dias.filter((_, i) => fica[i]),
      mesInicio: dia.slice(0, 7),
      erros: lido.erros,
      repetidas: fica.filter((f) => !f).length,
    });
  };

  // Soltar no dia: mensal muda só o dia daquele mês; avulsa muda o vencimento.
  const soltar = (d: string) => {
    const o = arrastada.current;
    arrastada.current = null;
    setAlvo("");
    if (!o || o.data === d) return;
    const c = o.conta;
    void gravar(() => mudarConta(c.mensal ? mudarMes(c, o.mes, { dia: Number(d.slice(8)) }) : { ...c, vencimento: d }));
  };

  // Grade do mês: dias em branco antes do dia 1 para começar no dia da semana certo.
  const vazios = new Date(`${mes}-01T12:00:00Z`).getUTCDay();
  const dias = Array.from({ length: diasNoMes(mes) }, (_, i) => `${mes}-${String(i + 1).padStart(2, "0")}`);

  // Relatório do mês na tela: planilha (CSV para o Excel) ou impressão (a seção .so-impressao abaixo).
  const baixarPlanilha = () => {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([relatorioCsv(doMes, dia)], { type: "text/csv;charset=utf-8" }));
    link.download = `contas-${mes}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };

  return (
    <>
      <h1 className="nao-imprimir">Calendário de contas</h1>
      <p className="subtitulo">Contas a pagar por data. Clique numa conta para marcar como paga, mudar o valor do mês, a cor ou editar; arraste para outro dia para mudar a data.</p>

      <div className="acoes calendario__barra">
        <button type="button" className="botao" onClick={() => setEdicao({ conta: null, nome: "", descricao: "", valor: "", vencimento: dia, tipo: "avulsa", parcelas: "" })}>
          Nova conta
        </button>
        <label className="botao botao--secundario">
          Importar planilha (.xlsx ou .csv)
          <input
            type="file"
            accept=".xlsx,.csv"
            hidden
            onChange={(e) => {
              void importar(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </label>
      </div>
      {erro && !aberta && !edicao && (
        <p className="erro" role="alert">
          {erro}
        </p>
      )}

      <div className="calendario__mes nao-imprimir">
        <button type="button" className="botao botao--secundario" aria-label="Mês anterior" onClick={() => setMes(proximoMes(mes, -1))}>
          ‹
        </button>
        <h2>{nomeDoMes(mes)}</h2>
        <button type="button" className="botao botao--secundario" aria-label="Próximo mês" onClick={() => setMes(proximoMes(mes))}>
          ›
        </button>
        {mes !== dia.slice(0, 7) && (
          <button type="button" className="botao botao--texto" onClick={() => setMes(dia.slice(0, 7))}>
            Voltar para hoje
          </button>
        )}
      </div>
      <p className="calendario__resumo nao-imprimir">
        Total do mês <strong>{reais(total)}</strong> · Pago <strong>{reais(pago)}</strong> · A pagar <strong>{reais(total - pago)}</strong>
        {faltaValor > 0 && <span className="calendario__falta"> · {faltaValor} sem valor</span>}
      </p>
      <div className="acoes calendario__relatorio-botoes nao-imprimir">
        <span>Relatório de {nomeDoMes(mes)}:</span>
        <button type="button" className="botao botao--secundario" disabled={!doMes.length} onClick={baixarPlanilha}>
          Baixar planilha
        </button>
        <button type="button" className="botao botao--secundario" disabled={!doMes.length} onClick={() => window.print()}>
          Imprimir relatório
        </button>
      </div>

      {contas === null ? (
        <p className="status nao-imprimir"><Carregando texto="Carregando contas…" /></p>
      ) : (
        <div className="calendario nao-imprimir" role="grid" aria-label={`Contas de ${nomeDoMes(mes)}`}>
          {SEMANA.map((s) => (
            <div key={s} className="calendario__semana" role="columnheader">
              {s}
            </div>
          ))}
          {Array.from({ length: vazios }, (_, i) => (
            <div key={`v${i}`} className="calendario__dia calendario__dia--vazio" />
          ))}
          {dias.map((d) => {
            const doDia = doMes.filter((o) => o.data === d);
            return (
              <div
                key={d}
                className={`calendario__dia${d === dia ? " calendario__dia--hoje" : ""}${doDia.length ? "" : " calendario__dia--livre"}${alvo === d ? " calendario__dia--alvo" : ""}`}
                role="gridcell"
                onDragOver={(e) => {
                  if (!arrastada.current) return;
                  e.preventDefault();
                  setAlvo(d);
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node)) setAlvo((a) => (a === d ? "" : a));
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  soltar(d);
                }}
              >
                <span className="calendario__numero">
                  {Number(d.slice(8))}
                  <span className="calendario__semana-curta"> {SEMANA[new Date(`${d}T12:00:00Z`).getUTCDay()]}</span>
                </span>
                {doDia.map((o) => (
                  <button
                    key={o.conta.id}
                    type="button"
                    className={`calendario__conta calendario__conta--${situacao(o, dia)}${o.conta.cor ? " calendario__conta--colorida" : ""}`}
                    style={o.conta.cor ? comCor(o.conta.cor) : undefined}
                    draggable={!ocupado}
                    onDragStart={(e) => {
                      arrastada.current = o;
                      e.dataTransfer.effectAllowed = "move";
                      e.dataTransfer.setData("text/plain", o.conta.nome); // o Firefox só arrasta com dados
                    }}
                    onDragEnd={() => {
                      arrastada.current = null;
                      setAlvo("");
                    }}
                    onClick={() => abrir(o)}
                  >
                    <span>
                      {o.conta.nome}
                      {o.parcela && ` (${o.parcela}/${o.conta.parcelas})`}
                    </span>
                    <strong>{valorNaTela(o)}</strong>
                  </button>
                ))}
                {doDia.length > 1 && <span className="calendario__total">{reais(somar(doDia))}</span>}
              </div>
            );
          })}
        </div>
      )}

      <section className="so-impressao calendario__impressao">
        <h1>Contas a pagar · {nomeDoMes(mes)}</h1>
        <p>Relatório gerado em {dataBr(dia)}.</p>
        <table>
          <thead>
            <tr>
              <th>Vencimento</th>
              <th>Conta</th>
              <th>Valor</th>
              <th>Situação</th>
            </tr>
          </thead>
          <tbody>
            {doMes.map((o) => (
              <tr key={o.conta.id}>
                <td>{dataBr(o.data)}</td>
                <td>
                  {o.conta.nome}
                  {o.conta.mensal && ` (${tipoDaConta(o).toLowerCase()})`}
                  {o.conta.descricao && <small>{o.conta.descricao}</small>}
                </td>
                <td>{o.valor === null ? "—" : reais(o.valor)}</td>
                <td>{situacaoDoMes(o, dia)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={2}>Total do mês</td>
              <td colSpan={2}>{reais(total)}</td>
            </tr>
            <tr>
              <td colSpan={2}>Pago</td>
              <td colSpan={2}>{reais(pago)}</td>
            </tr>
            <tr>
              <td colSpan={2}>A pagar{faltaValor > 0 && ` (mais ${faltaValor} sem valor)`}</td>
              <td colSpan={2}>{reais(total - pago)}</td>
            </tr>
          </tfoot>
        </table>
      </section>

      {ocorrencia && (
        <Janela titulo={ocorrencia.conta.nome} aoFechar={() => setAberta(null)}>
          <p className="janela__texto">
            Vence em {dataBr(ocorrencia.data)} · {tipoDaConta(ocorrencia).toLowerCase()} · <strong>{ocorrencia.paga ? "paga" : situacao(ocorrencia, dia) === "vencida" ? "vencida" : "a pagar"}</strong>
          </p>
          {ocorrencia.conta.descricao && <p className="calendario__descricao">{ocorrencia.conta.descricao}</p>}
          <div className="janela__form">
            {ocorrencia.valor === null && !ocorrencia.paga && <p className="janela__nota">Mês novo: informe o valor de {nomeDoMes(ocorrencia.mes)} para esta conta.</p>}
            <button type="button" className="botao" disabled={ocupado || (ocorrencia.valor === null && !ocorrencia.paga)} onClick={() => gravar(() => mudarConta(mudarMes(ocorrencia.conta, ocorrencia.mes, { paga: !ocorrencia.paga })))}>
              {ocorrencia.paga ? "Desmarcar paga" : "Marcar como paga"}
            </button>
            <label className="campo campo--curto">
              {ocorrencia.conta.mensal ? `Valor de ${nomeDoMes(ocorrencia.mes)}` : "Valor"}
              <input inputMode="decimal" placeholder="0,00" ref={campoValor} value={valorMes} onChange={(e) => setValorMes(e.target.value)} />
            </label>
            <label className="campo campo--curto">
              {ocorrencia.conta.mensal ? `Vencimento de ${nomeDoMes(ocorrencia.mes)}` : "Vencimento"}
              {/* Mensal: muda só o dia daquele mês (a conta que vem 1 ou 2 dias antes ou depois). */}
              <input
                type="date"
                required
                value={dataMes}
                min={ocorrencia.conta.mensal ? `${ocorrencia.mes}-01` : undefined}
                max={ocorrencia.conta.mensal ? `${ocorrencia.mes}-${diasNoMes(ocorrencia.mes)}` : undefined}
                onChange={(e) => setDataMes(e.target.value)}
              />
            </label>
            <div className="acoes">
              <button
                type="button"
                className="botao botao--secundario"
                disabled={ocupado}
                onClick={() => {
                  // Mês ainda sem valor: dá para salvar só a data.
                  const valor = valorMes.trim() || ocorrencia.valor !== null ? lerValor(valorMes) : undefined;
                  if (valor === null) return setErro("Valor não entendido (ex.: 1.234,56).");
                  if (!dataMes || (ocorrencia.conta.mensal && !dataMes.startsWith(ocorrencia.mes))) return setErro(`Escolha uma data em ${nomeDoMes(ocorrencia.mes)}.`);
                  const c = ocorrencia.conta;
                  void gravar(() =>
                    mudarConta(c.mensal ? mudarMes(c, ocorrencia.mes, { valor, dia: Number(dataMes.slice(8)) }) : { ...c, valor: valor ?? c.valor, vencimento: dataMes }),
                  );
                }}
              >
                Salvar valor e data
              </button>
              <button
                type="button"
                className="botao botao--secundario"
                onClick={() => {
                  const c = ocorrencia.conta;
                  setAberta(null);
                  setEdicao({ conta: c, nome: c.nome, descricao: c.descricao, valor: valorEmTexto(c.valor), vencimento: c.vencimento, tipo: tipoDe(c), parcelas: c.parcelas ? String(c.parcelas) : "" });
                }}
              >
                Editar conta
              </button>
              <button type="button" className="botao botao--secundario" aria-expanded={corNova !== null} onClick={() => setCorNova(corNova === null ? ocorrencia.conta.cor : null)}>
                <span className="calendario__amostra" style={{ background: ocorrencia.conta.cor || "transparent" }} aria-hidden="true" />
                Cor
              </button>
              <button
                type="button"
                className="botao botao--texto"
                disabled={ocupado}
                onClick={async () => {
                  const c = ocorrencia.conta;
                  if (!confirm(c.mensal ? `Apagar "${c.nome}" de todos os meses?` : `Apagar "${c.nome}"?`)) return;
                  if (await gravar(() => apagarConta(c.id))) setAberta(null);
                }}
              >
                Apagar conta
              </button>
            </div>
            {corNova !== null && (
              <div className="calendario__cores">
                <RodaDeCores cor={corNova} aoMudar={setCorNova} />
                <div className="calendario__cores-acoes">
                  <span className="calendario__conta calendario__conta--aberta calendario__conta--colorida" style={comCor(corNova || "transparent")}>
                    <span>{corNova ? ocorrencia.conta.nome : "Clique na roda para escolher"}</span>
                  </span>
                  <button type="button" className="botao" disabled={ocupado || !corNova} onClick={async () => (await gravar(() => mudarConta({ ...ocorrencia.conta, cor: corNova }))) && setCorNova(null)}>
                    Salvar cor
                  </button>
                  {ocorrencia.conta.cor && (
                    <button type="button" className="botao botao--secundario" disabled={ocupado} onClick={async () => (await gravar(() => mudarConta({ ...ocorrencia.conta, cor: "" }))) && setCorNova(null)}>
                      Tirar cor
                    </button>
                  )}
                  <button type="button" className="botao botao--texto" onClick={() => setCorNova(null)}>
                    Cancelar
                  </button>
                </div>
              </div>
            )}
            {erro && (
              <p className="erro" role="alert">
                {erro}
              </p>
            )}
          </div>
        </Janela>
      )}

      {edicao && (
        <Janela titulo={edicao.conta ? "Editar conta" : "Nova conta"} aoFechar={() => (setEdicao(null), setErro(""))}>
          <form
            className="janela__form"
            onSubmit={(e) => {
              e.preventDefault();
              void salvarEdicao();
            }}
          >
            <label className="campo">
              Nome
              <input value={edicao.nome} maxLength={120} required onChange={(e) => setEdicao({ ...edicao, nome: e.target.value })} />
            </label>
            <label className="campo">
              Descrição (opcional)
              <textarea value={edicao.descricao} maxLength={500} placeholder="O que é esta conta, de quem é, como pagar…" onChange={(e) => setEdicao({ ...edicao, descricao: e.target.value })} />
            </label>
            <label className="campo campo--curto">
              {edicao.tipo === "mensal" ? "Valor do primeiro mês (nos seguintes, informado mês a mês)" : edicao.tipo === "parcelada" ? "Valor de cada parcela" : "Valor"}
              <input inputMode="decimal" placeholder="0,00" value={edicao.valor} required onChange={(e) => setEdicao({ ...edicao, valor: e.target.value })} />
            </label>
            <label className="campo campo--curto">
              {edicao.tipo === "avulsa" ? "Vencimento" : "Primeiro vencimento"}
              <input type="date" value={edicao.vencimento} required onChange={(e) => setEdicao({ ...edicao, vencimento: e.target.value })} />
            </label>
            <label className="campo campo--curto">
              Repete
              <select value={edicao.tipo} onChange={(e) => setEdicao({ ...edicao, tipo: e.target.value as Tipo })}>
                <option value="avulsa">Não (avulsa)</option>
                <option value="mensal">Todo mês, sem fim</option>
                <option value="parcelada">Parcelada</option>
              </select>
            </label>
            {edicao.tipo === "parcelada" && (
              <label className="campo campo--curto">
                Quantas parcelas (repete todo mês no mesmo dia)
                <input type="number" min={2} max={360} required value={edicao.parcelas} onChange={(e) => setEdicao({ ...edicao, parcelas: e.target.value })} />
              </label>
            )}
            {erro && (
              <p className="erro" role="alert">
                {erro}
              </p>
            )}
            <div className="acoes janela__acoes">
              <button type="submit" className="botao" disabled={ocupado}>
                Salvar
              </button>
            </div>
          </form>
        </Janela>
      )}

      {importadas && (
        <Janela titulo="Importar planilha" aoFechar={() => (setImportadas(null), setErro(""))}>
          <div className="janela__form">
            {importadas.erros.length > 0 && (
              <div className="alerta">
                <strong>Ficaram de fora:</strong>
                <ul>
                  {importadas.erros.map((e) => (
                    <li key={e}>{e}</li>
                  ))}
                </ul>
              </div>
            )}
            {importadas.repetidas > 0 && <p className="janela__nota">{importadas.repetidas} conta(s) já estavam no calendário (mesmo nome, valor e vencimento) e não entram de novo.</p>}
            {importadas.contas.length ? (
              <>
                {importadas.dias.some((d) => d !== null) && (
                  <label className="campo campo--curto">
                    A planilha só tem o dia: as contas mensais começam no mês
                    <input
                      type="month"
                      required
                      value={importadas.mesInicio}
                      onChange={(e) =>
                        /^\d{4}-\d{2}$/.test(e.target.value) &&
                        setImportadas({
                          ...importadas,
                          mesInicio: e.target.value,
                          contas: importadas.contas.map((c, i) => ((d) => (d === null ? c : { ...c, vencimento: dataNoMes(e.target.value, d) }))(importadas.dias[i])),
                        })
                      }
                    />
                  </label>
                )}
                <p className="janela__texto">Marque as contas que repetem todo mês. Parcelada (coluna de parcelas) repete só a quantidade de parcelas.</p>
                <table className="calendario__importar">
                  <thead>
                    <tr>
                      <th>Nome</th>
                      <th>Valor</th>
                      <th>Vencimento</th>
                      <th>Mensal</th>
                      <th>Parcelas</th>
                    </tr>
                  </thead>
                  <tbody>
                    {importadas.contas.map((c, i) => (
                      <tr key={i}>
                        <td>{c.nome}</td>
                        <td>{reais(c.valor)}</td>
                        <td>{dataBr(c.vencimento)}</td>
                        <td>
                          <input
                            type="checkbox"
                            aria-label={`${c.nome} é mensal`}
                            checked={c.mensal}
                            onChange={(e) => setImportadas({ ...importadas, contas: importadas.contas.map((x, j) => (j === i ? { ...x, mensal: e.target.checked } : x)) })}
                          />
                        </td>
                        <td>{c.mensal && c.parcelas ? c.parcelas : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            ) : (
              <p className="janela__texto">Nenhuma conta nova para adicionar.</p>
            )}
            {erro && (
              <p className="erro" role="alert">
                {erro}
              </p>
            )}
            <div className="acoes janela__acoes">
              {importadas.contas.length > 0 && (
                <button
                  type="button"
                  className="botao"
                  disabled={ocupado}
                  onClick={async () => {
                    if (await gravar(() => criarContas(importadas.contas))) setImportadas(null);
                  }}
                >
                  Adicionar {importadas.contas.length} conta{importadas.contas.length > 1 ? "s" : ""}
                </button>
              )}
            </div>
          </div>
        </Janela>
      )}
    </>
  );
}
