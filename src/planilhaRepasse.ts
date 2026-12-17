// Planilha de repasse do proprietário (caixa de represados marcada, pedido do usuário em 17/12/2026): a pessoa anexa
// a planilha .xlsx que já usa e o app troca só os valores da aba escolhida pelos dos extratos conferidos, sem mexer na
// formatação. A pessoa escolhe a aba (padrão: a última). Tudo no navegador; nada é guardado.
//   - linha achada pelo Cód. (= contrato do NIDO); a coluna de cada lançamento sai do cabeçalho do bloco (cada rua tem o seu);
//   - contrato fora da planilha: linha nova no bloco da rua (ou bloco novo no fim), com aviso;
//   - contrato da planilha sem extrato: só aviso, valores antigos ficam;
//   - a aba ganha o nome da quinzena e o vencimento vem do extrato.
import type { LinhaRepasse, Repasse } from "./nido/ler";
import { desescapar, doZip, trocarNoZip } from "./planilha";

type Campo = "und" | "venc" | "cod" | "aluguel" | "multa" | "condo" | "inicio" | "prop" | "iptu" | "abono" | "tag" | "faxineira" | "adm" | "extra" | "total" | "obs";
const FIXOS: Campo[] = ["und", "venc", "cod", "total", "obs"];

const simples = (s: string) =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim();

function campoDoCabecalho(t: string): Campo | null {
  const s = simples(t);
  if (s === "UND") return "und";
  if (s.startsWith("VENC")) return "venc";
  if (s.startsWith("COD")) return "cod";
  if (s.startsWith("ALUGUEL")) return "aluguel";
  if (s.startsWith("MULTA")) return "multa";
  if (s.includes("INICIO")) return "inicio"; // "Desp. Area Comum Inicio Locação"
  if (s.startsWith("DESP")) return "condo";
  if (s.includes("IPTU")) return s.includes("PROP") ? "prop" : "iptu"; // "IPTU/ Prop Area"
  if (s.startsWith("ABONO")) return "abono";
  if (s.startsWith("TAG")) return "tag";
  if (s.startsWith("FAXINEIRA")) return "faxineira";
  if (s.startsWith("TAXA ADM")) return "adm";
  if (s.startsWith("EXTRA")) return "extra";
  if (s.startsWith("TOTAL")) return "total";
  if (s.startsWith("OBS")) return "obs";
  return null;
}

/** Colunas possíveis para o lançamento, da preferida para a última; o que não tiver coluna vai para Extra. */
export function colunasDoHistorico(h: string): Campo[] {
  const s = simples(h);
  if (/^TAXA ADM/.test(s)) return ["adm"];
  if (/^(ACORDO )?ABONO/.test(s)) return ["abono"];
  if (/^(ACORDO )?(DESCONTO SOBRE A )?MULTA|^JUROS/.test(s)) return ["multa"];
  if (/^(ACORDO )?ALUGUEL/.test(s)) return ["aluguel"];
  if (/^TAG/.test(s)) return ["tag"];
  if (/^FAXINEIRA/.test(s)) return ["faxineira"];
  // "Taxa Limpeza, Manutenção, Água, IPTU" é a despesa de área comum; "… Prop de Novembro" é a do início da locação.
  if (/LIMPEZA|MANUTENC|AREA COMUM|CONDOMINIO/.test(s)) return /\bPROP/.test(s) ? ["inicio", "prop", "condo"] : ["condo"];
  if (/^IPTU/.test(s)) return ["iptu", "prop"];
  return [];
}

export const ruaDe = (end: string) => end.split(/\s+-\s+|,/)[0].trim();
export const numeroDe = (end: string) => end.match(/N[º°o]\s*(\d+)/i)?.[1] ?? "";
export function unidadeDe(end: string) {
  const u = end.match(/Und\.\s*(?:Ap\.?\s*)?([A-Za-z0-9]+)/)?.[1];
  if (u && /^\d+$/.test(u)) return String(Number(u));
  if (u && /^[A-Za-z]$/.test(u)) return u.toUpperCase();
  return numeroDe(end); // casa inteira ou "Parte Superior": a planilha usa o número da rua
}

// ---- modelo da aba: linhas com células em XML (sem o r=, posto na hora de gravar) ----
type Linha = { n: number; attrs: string; cel: Map<number, string> };
type Bloco = { titulo: string; tituloLinha: Linha; cab: Linha; colunas: Map<Campo, number>; sub: Linha | null; dados: Linha[] };

const letra = (c: number): string => (c >= 26 ? letra(Math.floor(c / 26) - 1) : "") + String.fromCharCode(65 + (c % 26));
const indice = (ref: string) => [...ref.replace(/[^A-Z]/g, "")].reduce((n, l) => n * 26 + l.charCodeAt(0) - 64, 0) - 1;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const estilo = (xml?: string) => xml?.match(/\ss="\d+"/)?.[0] ?? "";
const numero = (s: string, v: number) => `<c${s}><v>${v}</v></c>`;
const texto = (s: string, t: string) => `<c${s} t="inlineStr"><is><t xml:space="preserve">${esc(t)}</t></is></c>`;
const formula = (s: string, f: string, v: number) => `<c${s}><f>${f}</f><v>${v}</v></c>`;
const temFormula = (xml?: string) => !!xml && /<f[\s>]/.test(xml);

/** Linha ≥ n desce uma: refs "A12", "$L$12" (fora de nomes como LOG10). */
/** Linha ≥ n desce uma, só nas colunas até `ate`: refs "A12", "$L$12" (fora de nomes como LOG10). */
const deslocar = (txt: string, n: number, ate: number) =>
  txt.replace(/(?<![A-Za-z0-9_])(\$?[A-Z]{1,3}\$?)(\d+)(?![\d(A-Za-z_])/g, (m, c: string, r: string) => (Number(r) >= n && indice(c) <= ate ? c + (Number(r) + 1) : m));
const deslocarFormulas = (xml: string, n: number, ate: number) =>
  xml.replace(/(<f\b[^>]*>)([\s\S]*?)(<\/f>)/g, (_, a: string, f: string, b: string) => a.replace(/ref="([^"]*)"/, (_m, r: string) => `ref="${deslocar(r, n, ate)}"`) + deslocar(f, n, ate) + b);

const centavosEmReais = (c: number) => Math.round(c) / 100;
const serialExcel = (data: string) => {
  const [d, m, a] = data.split("/").map(Number);
  return (Date.UTC(a, m - 1, d) - Date.UTC(1899, 11, 30)) / 86400000;
};
const dataOrdem = (d: string) => d.split("/").reverse().join("");

export function nomeDaQuinzena(hoje = new Date()) {
  const mes = hoje.toLocaleDateString("pt-BR", { month: "long" });
  return `${hoje.getDate() <= 15 ? "1ª" : "2ª"} Quinzena ${mes[0].toUpperCase()}${mes.slice(1)} ${hoje.getFullYear()}`;
}

/** Nomes das abas, na ordem do Excel. */
export async function abasDaPlanilha(bytes: Uint8Array): Promise<string[]> {
  const wb = (await doZip(bytes, (n) => n === "xl/workbook.xml")).get("xl/workbook.xml");
  if (!wb) throw new Error("zip");
  return [...wb.matchAll(/<sheet\b[^>]*>/g)].map((m) => desescapar(m[0].match(/\bname="([^"]*)"/)?.[1] ?? ""));
}

/** Preenche a aba `abaEscolhida` (padrão: a última) e dá a ela o nome `nomeAba`. */
export async function preencherPlanilha(bytes: Uint8Array, extratos: Repasse[], nomeAba: string, abaEscolhida?: string): Promise<{ arquivo: Uint8Array; avisos: string[] }> {
  const nome = nomeAba.trim();
  if (!nome || nome.length > 31 || /[[\]:*?/\\]/.test(nome)) throw new Error("Nome da aba: até 31 letras, sem [ ] : * ? / \\.");
  const arq = await doZip(bytes, (n) => /^(xl\/workbook\.xml|xl\/_rels\/workbook\.xml\.rels|xl\/sharedStrings\.xml|docProps\/app\.xml|\[Content_Types\]\.xml|xl\/worksheets\/[^/]+\.xml)$/.test(n));
  const wb = arq.get("xl/workbook.xml");
  const rels = arq.get("xl/_rels/workbook.xml.rels");
  if (!wb || !rels) throw new Error("zip");
  const abas = [...wb.matchAll(/<sheet\b[^>]*>/g)].map((m) => ({ tag: m[0], nome: desescapar(m[0].match(/\bname="([^"]*)"/)?.[1] ?? ""), id: m[0].match(/\br:id="([^"]*)"/)?.[1] ?? "" }));
  const aba = abaEscolhida === undefined ? abas.at(-1) : abas.find((a) => a.nome === abaEscolhida);
  if (!aba) throw new Error(abaEscolhida === undefined ? "zip" : `A aba "${abaEscolhida}" não está na planilha.`);
  if (abas.some((a) => a !== aba && a.nome.toLowerCase() === nome.toLowerCase())) throw new Error(`Já existe outra aba chamada "${nome}".`);
  const alvo = [...rels.matchAll(/<Relationship\b[^>]*>/g)].map((m) => m[0]).find((r) => r.includes(`Id="${aba.id}"`))?.match(/Target="([^"]*)"/)?.[1] ?? "";
  const caminho = alvo.startsWith("/") ? alvo.slice(1) : `xl/${alvo}`;
  const folha = arq.get(caminho);
  if (!folha) throw new Error("zip");
  const textos = [...(arq.get("xl/sharedStrings.xml") ?? "").matchAll(/<si>([\s\S]*?)<\/si>/g)].map((si) =>
    desescapar([...si[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join("")),
  );
  const valor = (xml?: string): string | number => {
    if (!xml) return "";
    const tipo = xml.match(/^<c\b[^>]*\bt="(\w+)"/)?.[1];
    const v = xml.match(/<v>([\s\S]*?)<\/v>/)?.[1];
    if (tipo === "s") return textos[Number(v)] ?? "";
    if (tipo === "inlineStr") return desescapar([...xml.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join(""));
    if (tipo === "str") return desescapar(v ?? "");
    return v === undefined ? "" : Number(v);
  };
  const vazio = (l: Linha) => [...l.cel.values()].every((x) => valor(x) === "" && !temFormula(x));

  // ---- lê as linhas ----
  const m = folha.match(/<sheetData\b[^>]*>([\s\S]*?)<\/sheetData>/);
  const linhas: Linha[] = [...(m?.[1] ?? "").matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)].map((r) => {
    const cel = new Map<number, string>();
    for (const c of (r[2] ?? "").matchAll(/<c\b[^>]*?(?:\/>|>[\s\S]*?<\/c>)/g)) {
      const ref = c[0].match(/\br="([A-Z]+)\d+"/)?.[1];
      if (ref) cel.set(indice(ref), c[0].replace(/\sr="[A-Z]+\d+"/, ""));
    }
    return { n: Number(r[1].match(/\br="(\d+)"/)?.[1]), attrs: r[1].replace(/\s*\br="\d+"/, ""), cel };
  });
  const linha = (n: number) => {
    let l = linhas.find((x) => x.n === n);
    if (!l) linhas.push((l = { n, attrs: "", cel: new Map() }));
    return l;
  };
  // Fora do sheetData: refs de mesclagem, formatação condicional, dimensão…
  const ini = m?.index ?? 0;
  let antes = folha.slice(0, ini);
  let depois = folha.slice(ini + (m?.[0].length ?? 0));
  let nomesDefinidos = wb;
  // Desce só as colunas dos blocos (até `ate`): o que fica ao lado, como o quadro "Contas pagas Special", não sai do lugar.
  const inserir = (n: number, ate: number) => {
    const destino = new Map<Linha, Linha>();
    for (const l of linhas.filter((x) => x.n >= n).sort((a, b) => b.n - a.n)) {
      const abaixo = linha(l.n + 1);
      for (const [c, x] of [...l.cel])
        if (c <= ate) {
          abaixo.cel.set(c, x);
          l.cel.delete(c);
        }
      destino.set(l, abaixo);
    }
    for (const l of linhas) for (const [c, x] of l.cel) if (temFormula(x)) l.cel.set(c, deslocarFormulas(x, n, ate));
    const mover = (l: Linha) => destino.get(l) ?? l;
    for (const b of blocos) {
      b.tituloLinha = mover(b.tituloLinha);
      b.cab = mover(b.cab);
      b.sub = b.sub && mover(b.sub);
      b.dados = b.dados.map(mover);
    }
    for (const l of [...usados]) if (destino.has(l)) {
      usados.delete(l);
      usados.add(mover(l));
    }
    const refs = (x: string) => x.replace(/\b(ref|sqref)="([^"]*)"/g, (_, a: string, v: string) => `${a}="${deslocar(v, n, ate)}"`);
    antes = refs(antes);
    depois = refs(depois);
    const nomeEsc = esc(aba.nome).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    nomesDefinidos = nomesDefinidos.replace(new RegExp(`(<definedName\\b[^>]*>)([^<]*(?:'?${nomeEsc}'?)![^<]*)(</definedName>)`, "g"), (_, a: string, f: string, b: string) => a + deslocar(f, n, ate) + b);
  };

  // ---- blocos: linha "Und | Venct | Cód. | …", título acima e subtotal no fim ----
  const cabecalhos = linhas.filter((l) => simples(String(valor(l.cel.get(0)))) === "UND").sort((a, b) => a.n - b.n);
  const blocos: Bloco[] = cabecalhos.map((cab, i) => {
    const colunas = new Map<Campo, number>();
    for (const [c, x] of [...cab.cel].sort((a, b) => a[0] - b[0])) {
      const campo = campoDoCabecalho(String(valor(x)));
      if (campo && !colunas.has(campo)) colunas.set(campo, c);
    }
    if (!colunas.has("venc")) colunas.set("venc", 1); // um bloco veio sem "Venct" no cabeçalho
    if (!colunas.has("cod")) colunas.set("cod", 2);
    const acima = linhas.filter((l) => l.n < cab.n && !vazio(l)).sort((a, b) => b.n - a.n)[0];
    const fimBloco = cabecalhos[i + 1]?.n ?? Infinity;
    const dentro = linhas.filter((l) => l.n > cab.n && l.n < fimBloco).sort((a, b) => a.n - b.n);
    const cod = (l: Linha) => String(valor(l.cel.get(colunas.get("cod")!))).trim();
    const sub = dentro.find((l) => !cod(l) && valor(l.cel.get(colunas.get("total") ?? -1)) !== "") ?? null;
    return {
      titulo: String(valor([...(acima?.cel.values() ?? [])].find((x) => valor(x) !== "")) ?? "").trim(),
      tituloLinha: acima ?? cab,
      cab,
      colunas,
      sub,
      dados: dentro.filter((l) => (!sub || l.n < sub.n) && cod(l)),
    };
  });
  if (!blocos.length) throw new Error("Não achei nenhum bloco com o cabeçalho \"Und | Venct | Cód.\" na aba escolhida.");

  const avisos: string[] = [];
  const codigo = (b: Bloco, l: Linha) => String(valor(l.cel.get(b.colunas.get("cod")!))).replace(/\D/g, "");
  const blocoDoEndereco = (end: string) => {
    const num = numeroDe(end);
    const palavras = simples(ruaDe(end)).split(" ").filter((p) => p.length >= 4 && !["RUA", "DOUTOR", "SANTO", "SANTA", "AVENIDA", "COSTA"].includes(p));
    const comPalavra = blocos.filter((b) => palavras.some((p) => simples(b.titulo).split(" ").includes(p)));
    return comPalavra.find((b) => simples(b.titulo).split(" ").includes(num)) ?? comPalavra[0];
  };

  const escrever = (b: Bloco, l: Linha, g: Grupo, nova: boolean) => {
    const valores = new Map<number, number>();
    for (const ln of g.linhas) {
      const campo = [...colunasDoHistorico(ln.historico), "extra" as Campo].find((c) => b.colunas.has(c));
      if (campo === undefined) {
        avisos.push(`Contrato ${g.contrato}: "${ln.historico}" não tem coluna nem Extra em "${b.titulo}"; ficou fora da planilha.`);
        continue;
      }
      const c = b.colunas.get(campo)!;
      valores.set(c, (valores.get(c) ?? 0) + ln.credito - ln.debito);
    }
    const modelo = nova ? (b.dados.filter((d) => d !== l).at(-1) ?? l) : l;
    const est = (c: number) => estilo(l.cel.get(c) ?? modelo.cel.get(c));
    const colValores = [...b.colunas].filter(([k]) => !FIXOS.includes(k)).map(([, c]) => c);
    for (const c of colValores) {
      const v = valores.get(c);
      if (v) l.cel.set(c, numero(est(c), centavosEmReais(v)));
      else if (l.cel.has(c) || est(c)) l.cel.set(c, `<c${est(c)}/>`);
    }
    const total = centavosEmReais(g.linhas.reduce((n, x) => n + x.credito - x.debito, 0));
    const cv = b.colunas.get("venc")!;
    const vencAntes = l.cel.get(cv);
    l.cel.set(cv, !nova && typeof valor(vencAntes) === "number" ? numero(est(cv), serialExcel(g.vencimento)) : texto(est(cv), g.vencimento.slice(0, 5)));
    const ct = b.colunas.get("total");
    if (ct !== undefined) {
      const antes = l.cel.get(ct);
      if (!nova && temFormula(antes)) l.cel.set(ct, antes!.replace(/<v>[\s\S]*?<\/v>/, "").replace(/<\/c>$/, `<v>${total}</v></c>`));
      else if (nova && colValores.length) l.cel.set(ct, formula(est(ct), `SUM(${letra(Math.min(...colValores))}${l.n}:${letra(Math.max(...colValores))}${l.n})`, total));
      else l.cel.set(ct, numero(est(ct), total));
    }
    if (nova) {
      const cu = b.colunas.get("und");
      const und = unidadeDe(g.endereco);
      if (cu !== undefined) l.cel.set(cu, /^\d+$/.test(und) ? numero(est(cu), Number(und)) : texto(est(cu), und));
      l.cel.set(b.colunas.get("cod")!, numero(est(b.colunas.get("cod")!), Number(g.contrato)));
    }
  };

  // Subtotal do bloco: a soma "Lx:Ly" passa a ir até a linha nova.
  const esticarSubtotal = (b: Bloco, n: number) => {
    const ct = b.colunas.get("total");
    const x = b.sub && ct !== undefined ? b.sub.cel.get(ct) : undefined;
    if (!b.sub || ct === undefined || !x) return;
    if (!temFormula(x)) {
      avisos.push(`O subtotal de "${b.titulo}" está digitado (sem fórmula): confira depois da linha nova.`);
      return;
    }
    const col = letra(ct);
    b.sub.cel.set(ct, x.replace(/(<f\b[^>]*>)([\s\S]*?)(<\/f>)/, (_, a: string, f: string, z: string) =>
      a + f.replace(new RegExp(`(\\$?${col}\\$?)(\\d+):(\\$?${col}\\$?)(\\d+)`, "g"), (t, c1: string, r1: string, c2: string, r2: string) =>
        Number(r1) < n && Number(r2) < n ? `${c1}${r1}:${c2}${n}` : t) + z));
  };

  const linhaNova = (b: Bloco) => {
    const ultima = b.dados.at(-1) ?? b.cab;
    const limite = b.sub?.n ?? ultima.n + 1;
    for (let n = ultima.n + 1; n < limite; n++) {
      const l = linha(n);
      if (vazio(l)) {
        b.dados.push(l);
        esticarSubtotal(b, n);
        return l;
      }
    }
    inserir(limite, Math.max(...b.colunas.values()));
    const l = linha(limite);
    b.dados.push(l);
    esticarSubtotal(b, limite);
    return l;
  };

  const blocoNovo = (end: string) => {
    const mod = blocos[0];
    const ini = Math.max(...linhas.map((l) => l.n)) + 2;
    const titulo = ruaDe(end).toUpperCase();
    const t = linha(ini);
    const ca = mod.tituloLinha.cel.get(0);
    t.cel.set(0, texto(estilo(ca), titulo));
    const cab = linha(ini + 1);
    for (const [c, x] of mod.cab.cel) cab.cel.set(c, x);
    const b: Bloco = { titulo, tituloLinha: t, cab, colunas: mod.colunas, sub: null, dados: [] };
    const d = linha(ini + 2);
    for (const [c, x] of (mod.dados[0] ?? mod.cab).cel) d.cel.set(c, `<c${estilo(x)}/>`);
    b.dados.push(d);
    const ct = mod.colunas.get("total");
    if (ct !== undefined) {
      const sub = linha(ini + 3);
      sub.cel.set(ct, formula(estilo(mod.sub?.cel.get(ct)), `SUM(${letra(ct)}${ini + 2}:${letra(ct)}${ini + 2})`, 0));
      b.sub = sub;
    }
    blocos.push(b);
    avisos.push(`Endereço "${titulo}" não estava na planilha: bloco novo no fim da aba.`);
    return { b, l: d };
  };

  // ---- extratos conferidos: um por contrato e vencimento (partilhado soma as partes) ----
  type Grupo = { contrato: string; vencimento: string; endereco: string; linhas: LinhaRepasse[] };
  const grupos = new Map<string, Grupo>();
  for (const r of extratos) {
    const k = `${r.contrato}|${r.vencimento}`;
    const g = grupos.get(k) ?? { contrato: r.contrato, vencimento: r.vencimento, endereco: r.endereco, linhas: [] };
    g.linhas.push(...r.linhas);
    grupos.set(k, g);
  }
  const usados = new Set<Linha>();
  for (const g of [...grupos.values()].sort((a, b) => Number(a.contrato) - Number(b.contrato) || dataOrdem(a.vencimento).localeCompare(dataOrdem(b.vencimento)))) {
    const achado = blocos.flatMap((b) => b.dados.map((l) => ({ b, l }))).find(({ b, l }) => !usados.has(l) && codigo(b, l) === g.contrato.replace(/\D/g, ""));
    if (achado) {
      usados.add(achado.l);
      escrever(achado.b, achado.l, g, false);
      continue;
    }
    const b = blocoDoEndereco(g.endereco);
    const { b: bloco, l } = b ? { b, l: linhaNova(b) } : blocoNovo(g.endereco);
    usados.add(l);
    escrever(bloco, l, g, true);
    avisos.push(`Contrato ${g.contrato}: não estava na planilha; linha criada em "${bloco.titulo}" (unidade ${unidadeDe(g.endereco)}).`);
  }
  for (const b of blocos)
    for (const l of b.dados)
      if (!usados.has(l) && codigo(b, l))
        avisos.push(`Contrato ${codigo(b, l)} ("${b.titulo}") está na planilha, mas não veio nesta conferência: valores antigos mantidos.`);

  // Título "PLANILHA …" no topo acompanha o nome da aba.
  const topo = linhas.filter((l) => !vazio(l)).sort((a, b) => a.n - b.n)[0];
  const ct = topo && [...topo.cel].find(([, x]) => /^PLANILHA\b/.test(simples(String(valor(x)))));
  if (ct) topo.cel.set(ct[0], texto(estilo(ct[1]), `PLANILHA ${nome.toUpperCase()}`));

  // ---- grava ----
  const dados = linhas
    .sort((a, b) => a.n - b.n)
    .map((l) => {
      const cels = [...l.cel].sort((a, b) => a[0] - b[0]).map(([c, x]) => x.replace(/^<c/, `<c r="${letra(c)}${l.n}"`)).join("");
      return `<row r="${l.n}"${l.attrs ? ` ${l.attrs.trim()}` : ""}>${cels}</row>`;
    })
    .join("");
  if (!m) throw new Error("zip");
  const novaFolha = `${antes}<sheetData>${dados}</sheetData>${depois}`;

  const antigo = esc(aba.nome);
  let novoWb = nomesDefinidos
    .replace(aba.tag, aba.tag.replace(/\bname="[^"]*"/, `name="${esc(nome)}"`))
    .split(`'${antigo}'!`).join(`'${esc(nome).replace(/'/g, "''")}'!`)
    .split(`>${antigo}!`).join(`>'${esc(nome).replace(/'/g, "''")}'!`);
  // O Excel refaz todas as contas ao abrir (subtotais e totais com fórmula).
  novoWb = /<calcPr\b/.test(novoWb)
    ? novoWb.replace(/<calcPr\b([^>]*?)(\/?)>/, (_, a: string, f: string) => `<calcPr${a.replace(/\sfullCalcOnLoad="[^"]*"/, "")} fullCalcOnLoad="1"${f}>`)
    : novoWb.replace("</workbook>", '<calcPr fullCalcOnLoad="1"/></workbook>');
  const novos = new Map<string, string>([
    [caminho, novaFolha],
    ["xl/workbook.xml", novoWb],
    // A cadeia de cálculo antiga aponta para células que mudaram de lugar: sai, e o Excel monta outra.
    ["xl/_rels/workbook.xml.rels", rels.replace(/<Relationship\b[^>]*calcChain\.xml[^>]*\/>/g, "")],
  ]);
  const tipos = arq.get("[Content_Types].xml");
  if (tipos) novos.set("[Content_Types].xml", tipos.replace(/<Override\b[^>]*calcChain\.xml[^>]*\/>/g, ""));
  const app = arq.get("docProps/app.xml");
  if (app) novos.set("docProps/app.xml", app.split(`<vt:lpstr>${antigo}</vt:lpstr>`).join(`<vt:lpstr>${esc(nome)}</vt:lpstr>`));
  return { arquivo: trocarNoZip(bytes, novos, new Set(["xl/calcChain.xml"])), avisos };
}
