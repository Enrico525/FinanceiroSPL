import { useEffect, useState } from "react";
import { LIMITES } from "../../shared/contrato";
import { buildIndex, buscarTodos, extractAddresses, iptuEstimado, resultadoCsv, type Base, type Indice, type Linha } from "../areas/busca";
import { SESSAO_ENCERRADA } from "../api";
import { lerPdf } from "../pdf/extrair";
import { desescapar, doZip } from "../planilha";

// Link oficial onde a pessoa confere o IPTU exato pelo SQL.
const CONSULTA = "https://www.prefeitura.sp.gov.br/cidade/secretarias/fazenda/servicos/iptu/";

// A base (13 MB) é baixada uma vez por aba e fica só na memória; o Worker só entrega a quem tem a página.
let baseCarregada: Promise<{ indice: Indice; ano: string; areaMin: number; total: number }> | null = null;
function carregarBase() {
  baseCarregada ??= fetch("/dados/terrenos.json").then(async (r) => {
    if (r.status === 401) window.dispatchEvent(new Event(SESSAO_ENCERRADA));
    if (!r.ok) throw new Error();
    const d = (await r.json()) as Base;
    return { indice: buildIndex(d), ano: d.ano, areaMin: d.areaMin, total: d.rows.length };
  });
  baseCarregada.catch(() => (baseCarregada = null)); // falhou: tenta de novo na próxima vez
  return baseCarregada;
}

/** Texto do .docx (um parágrafo por linha), sem biblioteca: o .docx é um zip com word/document.xml. */
async function lerDocx(arquivo: File): Promise<string> {
  // Word com senha ou estragado não é zip: o erro do leitor ("zip", ou em inglês) não serve para a pessoa.
  const xml = await doZip(new Uint8Array(await arquivo.arrayBuffer()), (n) => n === "word/document.xml").then(
    (a) => a.get("word/document.xml"),
    () => undefined,
  );
  if (!xml) throw new Error("Não consegui ler o Word (.docx). Se ele tiver senha, tire a senha e tente de novo.");
  return desescapar(
    xml
      .replace(/<w:tab\/>/g, " ")
      .replace(/<w:br\b[^>]*\/>|<\/w:p>/g, "\n")
      .replace(/<[^>]+>/g, ""),
  );
}

async function lerArquivo(arquivo: File): Promise<string> {
  if (arquivo.size > LIMITES.bytesPorArquivo) throw new Error(`Arquivo acima do limite de ${LIMITES.bytesPorArquivo / 1024 / 1024} MB.`);
  if (/\.pdf$/i.test(arquivo.name)) return (await lerPdf(arquivo)).paginas.map((p) => p.texto).join("\n");
  if (/\.docx$/i.test(arquivo.name)) return lerDocx(arquivo);
  if (/\.txt$/i.test(arquivo.name)) {
    // Texto de verdade: binário renomeado para .txt não passa no UTF-8 estrito.
    const bytes = await arquivo.arrayBuffer();
    const texto = (() => {
      try {
        return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      } catch {
        return new TextDecoder("windows-1252").decode(bytes); // .txt salvo pelo Bloco de Notas antigo
      }
    })();
    if (!/[\0-\x08\x0e-\x1f]/.test(texto)) return texto; // caracteres de controle = binário renomeado
  }
  throw new Error("Só aceito PDF, Word (.docx) ou texto (.txt).");
}

const m2 = (v: number | null | undefined) => (v == null ? "" : v.toLocaleString("pt-BR", { maximumFractionDigits: 2 }));
const brl = (v: number | null) => (v == null ? "" : v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }));
const selo = (s: string) => (s.startsWith("Encontrado") ? "selo--ok" : s.startsWith("Não") ? "selo--divergencia" : "selo--manual");

export function Areas() {
  const [base, setBase] = useState<Awaited<ReturnType<typeof carregarBase>> | null>(null);
  const [erroBase, setErroBase] = useState(false);
  const [texto, setTexto] = useState("");
  const [aviso, setAviso] = useState("");
  const [erro, setErro] = useState("");
  const [linhas, setLinhas] = useState<Linha[] | null>(null);

  useEffect(() => {
    let ativo = true;
    carregarBase().then(
      (b) => ativo && setBase(b),
      () => ativo && setErroBase(true),
    );
    return () => {
      ativo = false;
    };
  }, []);

  const receber = async (arquivo: File | undefined) => {
    if (!arquivo) return;
    setErro("");
    setAviso("Lendo arquivo…");
    try {
      const achados = extractAddresses(await lerArquivo(arquivo));
      setTexto(achados.join("\n"));
      setAviso(`${achados.length} endereço(s) encontrados no arquivo. Confira a lista e clique em Buscar.`);
    } catch (e) {
      setAviso("");
      setErro(e instanceof Error && e.message ? e.message : "Não consegui ler o arquivo. Use PDF, Word (.docx) ou texto.");
    }
  };

  const baixar = () => {
    if (!linhas) return;
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([resultadoCsv(linhas)], { type: "text/csv;charset=utf-8" }));
    link.download = "conferencia-areas.csv";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };

  const comResultado = linhas ? new Set(linhas.filter((l) => l.h).map((l) => l.nome + "|" + l.q)).size : 0;
  const enderecos = linhas ? new Set(linhas.map((l) => l.nome + "|" + l.q)).size : 0;

  return (
    <>
      <h1>Conferência de áreas — São Paulo</h1>
      <p className="subtitulo">Encontre área do terreno, SQL, zoneamento e IPTU estimado a partir de uma lista de endereços. O arquivo é lido no seu computador; nada é enviado nem salvo.</p>

      <section className="areas__entrada nao-imprimir">
        <h2>1. Envie o documento ou cole os endereços</h2>
        <label className="botao botao--secundario">
          Escolher arquivo (PDF, Word ou texto)
          <input
            type="file"
            accept=".pdf,.docx,.txt"
            hidden
            onChange={(e) => {
              void receber(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </label>
        <label className="campo">
          Endereços (um por linha; opcionalmente “Nome | endereço”)
          <textarea value={texto} rows={8} placeholder={"Ex.:\nAvenida das Nações Unidas, 12901\nRua Frei Caneca 569"} onChange={(e) => setTexto(e.target.value)} />
        </label>
        <div className="acoes">
          <button type="button" className="botao" disabled={!base || !texto.trim()} onClick={() => base && setLinhas(buscarTodos(base.indice, texto))}>
            Buscar
          </button>
          <span className="caso__meta" role="status">
            {erroBase ? "" : !base ? "Carregando base de dados…" : aviso || `Base carregada: ${base.total.toLocaleString("pt-BR")} terrenos (≥ ${base.areaMin} m²), IPTU ${base.ano}.`}
          </span>
        </div>
        {erroBase && (
          <p className="erro" role="alert">
            Não deu para carregar a base de terrenos. Recarregue a página.
          </p>
        )}
        {erro && (
          <p className="erro" role="alert">
            {erro}
          </p>
        )}
      </section>

      {linhas && (
        <section className="areas__resultado">
          <h2 className="nao-imprimir">2. Resultado</h2>
          <div className="acoes nao-imprimir">
            <button type="button" className="botao" onClick={baixar}>
              Baixar planilha
            </button>
            <button type="button" className="botao botao--secundario" onClick={() => print()}>
              Imprimir
            </button>
            <span className="caso__meta">
              {comResultado} de {enderecos} endereços com resultado.
            </span>
          </div>
          <div className="areas__tabela">
            <table className="admin__tabela">
              <thead>
                <tr>
                  <th className="nao-imprimir">Nome</th>
                  <th>Endereço informado</th>
                  <th className="nao-imprimir">Situação</th>
                  <th>SQL</th>
                  <th className="nao-imprimir">Endereço no cadastro</th>
                  <th className="numero">Área do terreno (m²)</th>
                  <th>Zoneamento</th>
                  <th className="numero">IPTU estimado (R$/ano)</th>
                  <th className="nao-imprimir"></th>
                </tr>
              </thead>
              <tbody>
                {linhas.map((l, i) => (
                  <tr key={i}>
                    <td className="nao-imprimir">{l.nome}</td>
                    <td>{l.q}</td>
                    <td className="nao-imprimir">
                      <span className={`selo ${selo(l.status)}`}>{l.status}</span>
                    </td>
                    <td>{l.h?.sql}</td>
                    <td className="nao-imprimir">
                      {l.h?.end}
                      {l.h?.bairro ? ` — ${l.h.bairro}` : ""}
                    </td>
                    <td className="numero">{m2(l.h?.area)}</td>
                    <td>{l.h?.zona}</td>
                    <td className="numero">{brl(iptuEstimado(l.h))}</td>
                    <td className="nao-imprimir">
                      {l.h && (
                        <a href={CONSULTA} target="_blank" rel="noopener noreferrer" title={`Abra e informe o SQL ${l.h.sql}`}>
                          conferir
                        </a>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <p className="caso__meta areas__fonte nao-imprimir">
        Fonte: Cadastro Imobiliário Fiscal (IPTU) da Prefeitura de São Paulo, publicado no GeoSampa{base ? ` — exercício ${base.ano}` : ""}. Área e SQL vêm do cadastro oficial. O <strong>zoneamento</strong> é o da Lei 18.081/24
        (mapa do GeoSampa), cruzado com o desenho do lote; quando o lote fica em mais de uma zona, aparecem todas que cobrem ao menos 10% dele, a maior primeiro. Confirme no GeoSampa antes de
        decidir. O <strong>IPTU estimado</strong> é área × valor do m² do terreno × 1,5% — só uma aproximação (não conta construção, descontos, isenções nem a trava de reajuste). Para o IPTU exato,
        use o link “conferir” de cada SQL.
      </p>
    </>
  );
}
