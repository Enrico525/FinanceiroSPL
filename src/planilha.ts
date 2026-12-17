// Lê a planilha de contas (.xlsx ou .csv) no navegador, sem biblioteca: colunas nome, valor e (previsão do) vencimento.
// O .xlsx é um zip de XML: o navegador descompacta (DecompressionStream) e o texto é lido aqui.
import type { ContaNova } from "../shared/contrato";
import { diasNoMes, hoje } from "./calendario";

type Celula = string | number;
export const LIMITE_BYTES_PLANILHA = 5 * 1024 * 1024;
const LIMITE_LINHAS = 500;

const simples = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

/** "R$ 1.234,56", "1234,56", "1234.56" ou número → centavos; null se não for valor válido. */
export function lerValor(v: Celula): number | null {
  if (typeof v === "number") return Number.isFinite(v) && v >= 0 ? Math.round(v * 100) : null;
  let s = v.replace(/R\$|\s/g, "");
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  return Math.round(Number(s) * 100);
}

/** "10/12/2026", "10/12/26", "2026-12-10" ou número de data do Excel → "AAAA-MM-DD"; null se não for data válida. */
export function lerData(v: Celula): string | null {
  let a: number, m: number, d: number;
  if (typeof v === "number") {
    // Excel conta os dias a partir de 30/12/1899.
    const data = new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 86_400_000);
    [a, m, d] = [data.getUTCFullYear(), data.getUTCMonth() + 1, data.getUTCDate()];
  } else {
    const br = v.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/);
    const iso = v.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (br) [d, m, a] = [Number(br[1]), Number(br[2]), Number(br[3].length === 2 ? `20${br[3]}` : br[3])];
    else if (iso) [a, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
    else return null;
  }
  const data = new Date(Date.UTC(a, m - 1, d));
  if (a < 2000 || a > 2100 || data.getUTCMonth() !== m - 1 || data.getUTCDate() !== d) return null;
  return data.toISOString().slice(0, 10);
}

/** Só o dia do mês (1 a 31), como na planilha de contas mensais; null se não for. */
function soDia(v: Celula): number | null {
  const n = typeof v === "number" ? v : /^\s*\d{1,2}\s*$/.test(v) ? Number(v) : NaN;
  return Number.isInteger(n) && n >= 1 && n <= 31 ? n : null;
}
/**
 * Parcelas: "10", "10x" ou "3/10" (parcela 3 de 10: faltam 8, contando a desta linha). Mais de uma → conta parcelada;
 * vazio ou 1 → 0 (sem parcelas); null se não der para entender.
 */
export function lerParcelas(v: Celula): number | null {
  const s = String(v).trim().toLowerCase();
  if (!s) return 0;
  const m = s.match(/^(?:(\d{1,3})\s*(?:\/|de)\s*)?(\d{1,3})\s*x?$/);
  if (!m) return null;
  const n = Number(m[2]) - (m[1] ? Number(m[1]) - 1 : 0);
  return m[1] && (Number(m[1]) < 1 || Number(m[1]) > Number(m[2])) ? null : n <= 1 ? 0 : n <= 360 ? n : null;
}
/** Coluna do vencimento: "vencimento"/"previsão do vencimento" ou, sem ela, "data". */
const colunaVenc = (cab: string[]) => ((i) => (i >= 0 ? i : cab.findIndex((x) => x.startsWith("data"))))(cab.findIndex((x) => x.includes("venc")));

/** Data do dia `dia` no mês `mes` (dia 31 vira o último dia em mês curto). */
export const dataNoMes = (mes: string, dia: number) => `${mes}-${String(Math.min(dia, diasNoMes(mes))).padStart(2, "0")}`;

/**
 * Acha o cabeçalho (nome, valor, vencimento ou data; descrição e parcelas se houver) e monta as contas; linhas com problema viram
 * erro, não somem. Quando a data é só o dia do mês, a conta é mensal e começa em `mes` (`dias[i]` guarda o dia, para a
 * tela trocar o mês).
 */
export function paraContas(linhas: Celula[][], mes = hoje().slice(0, 7)): { contas: ContaNova[]; erros: string[]; dias: (number | null)[] } {
  const ini = linhas.findIndex((l) => {
    const c = l.map((x) => simples(String(x)));
    return c.some((x) => x.includes("nome")) && c.some((x) => x.includes("valor")) && colunaVenc(c) >= 0;
  });
  if (ini < 0) return { contas: [], dias: [], erros: ["Não achei as colunas nome, valor e vencimento (ou data) na primeira aba da planilha."] };
  const cab = linhas[ini].map((x) => simples(String(x)));
  const [iNome, iValor, iDesc] = ["nome", "valor", "descri"].map((n) => cab.findIndex((x) => x.includes(n)));
  const iVenc = colunaVenc(cab);
  const iParc = cab.findIndex((x) => x.includes("parcela") && !x.includes("valor")); // "valor da parcela" é o valor
  const contas: ContaNova[] = [];
  const dias: (number | null)[] = [];
  const erros: string[] = [];
  linhas.slice(ini + 1).forEach((l, i) => {
    if (l.every((x) => String(x).trim() === "")) return;
    const linha = ini + i + 2;
    const nome = String(l[iNome] ?? "").trim().slice(0, 120);
    const valor = lerValor(l[iValor] ?? "");
    const dia = soDia(l[iVenc] ?? "");
    const vencimento = dia ? dataNoMes(mes, dia) : lerData(l[iVenc] ?? "");
    const parcelas = iParc < 0 ? 0 : lerParcelas(l[iParc] ?? "");
    if (!nome) erros.push(`Linha ${linha}: sem nome.`);
    else if (valor === null) erros.push(`Linha ${linha} (${nome}): valor não entendido.`);
    else if (!vencimento) erros.push(`Linha ${linha} (${nome}): data de vencimento não entendida.`);
    else if (parcelas === null) erros.push(`Linha ${linha} (${nome}): parcelas não entendidas (ex.: 10 ou 3/10).`);
    else {
      contas.push({ nome, descricao: iDesc < 0 ? "" : String(l[iDesc] ?? "").trim().slice(0, 500), cor: "", valor, vencimento, mensal: !!dia || parcelas > 0, parcelas });
      dias.push(dia);
    }
  });
  if (contas.length > LIMITE_LINHAS) return { contas: [], dias: [], erros: [`A planilha tem mais de ${LIMITE_LINHAS} contas; divida em partes.`] };
  return { contas, erros, dias };
}

/** CSV do Excel: separador ";" (Excel em português) ou ",", campos entre aspas. */
export function lerCsv(texto: string): Celula[][] {
  const primeira = texto.split(/\r?\n/, 1)[0];
  const sep = (primeira.match(/;/g)?.length ?? 0) >= (primeira.match(/,/g)?.length ?? 0) ? ";" : ",";
  const linhas: string[][] = [[]];
  let campo = "";
  let aspas = false;
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (aspas) {
      if (c === '"' && texto[i + 1] === '"') (campo += '"'), i++;
      else if (c === '"') aspas = false;
      else campo += c;
    } else if (c === '"') aspas = true;
    else if (c === sep) linhas.at(-1)!.push(campo), (campo = "");
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && texto[i + 1] === "\n") i++;
      linhas.at(-1)!.push(campo), (campo = ""), linhas.push([]);
    } else campo += c;
  }
  linhas.at(-1)!.push(campo);
  return linhas;
}

export const desescapar = (s: string) =>
  s.replace(/&(lt|gt|quot|apos|amp|#\d+|#x[0-9a-f]+);/gi, (_, e: string) =>
    e[0] === "#" ? String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ({ lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" } as Record<string, string>)[e.toLowerCase()],
  );

/** Arquivos de dentro do zip (só os pedidos), como texto. */
export async function doZip(bytes: Uint8Array, quero: (nome: string) => boolean): Promise<Map<string, string>> {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let fim = bytes.length - 22;
  while (fim >= 0 && dv.getUint32(fim, true) !== 0x06054b50) fim--;
  if (fim < 0) throw new Error("zip");
  const arquivos = new Map<string, string>();
  const texto = new TextDecoder();
  let p = dv.getUint32(fim + 16, true);
  for (let n = dv.getUint16(fim + 10, true); n > 0; n--) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error("zip");
    const metodo = dv.getUint16(p + 10, true);
    const tamanho = dv.getUint32(p + 20, true);
    const tamNome = dv.getUint16(p + 28, true);
    const local = dv.getUint32(p + 42, true);
    const nome = texto.decode(bytes.subarray(p + 46, p + 46 + tamNome));
    p += 46 + tamNome + dv.getUint16(p + 30, true) + dv.getUint16(p + 32, true);
    if (!quero(nome)) continue;
    const ini = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
    const dados = bytes.slice(ini, ini + tamanho);
    if (metodo === 0) arquivos.set(nome, texto.decode(dados));
    else if (metodo === 8) arquivos.set(nome, await new Response(new Blob([dados]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).text());
    else throw new Error("zip");
  }
  return arquivos;
}

const TABELA_CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (b: Uint8Array) => {
  let c = ~0;
  for (const x of b) c = TABELA_CRC[(c ^ x) & 255] ^ (c >>> 8);
  return ~c >>> 0;
};

/**
 * Novo zip com os arquivos de `novos` trocados (ou acrescentados), sem compressão, e os de `tirar` fora; o resto vai
 * byte a byte como estava (imagens, configurações de impressão…).
 */
export function trocarNoZip(bytes: Uint8Array, novos: Map<string, string>, tirar = new Set<string>()): Uint8Array {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let fim = bytes.length - 22;
  while (fim >= 0 && dv.getUint32(fim, true) !== 0x06054b50) fim--;
  if (fim < 0) throw new Error("zip");
  const texto = new TextDecoder();
  const utf8 = new TextEncoder();
  const entradas: { nome: string; metodo: number; crc: number; tamanho: number; dados: Uint8Array }[] = [];
  let p = dv.getUint32(fim + 16, true);
  for (let n = dv.getUint16(fim + 10, true); n > 0; n--) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error("zip");
    const tamNome = dv.getUint16(p + 28, true);
    const local = dv.getUint32(p + 42, true);
    const nome = texto.decode(bytes.subarray(p + 46, p + 46 + tamNome));
    const ini = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
    const e = { nome, metodo: dv.getUint16(p + 10, true), crc: dv.getUint32(p + 16, true), tamanho: dv.getUint32(p + 24, true), dados: bytes.subarray(ini, ini + dv.getUint32(p + 20, true)) };
    p += 46 + tamNome + dv.getUint16(p + 30, true) + dv.getUint16(p + 32, true);
    if (!tirar.has(nome)) entradas.push(e);
  }
  const novo = (nome: string, conteudo: string) => {
    const dados = utf8.encode(conteudo);
    return { nome, metodo: 0, crc: crc32(dados), tamanho: dados.length, dados };
  };
  const lista = entradas.map((e) => (novos.has(e.nome) ? novo(e.nome, novos.get(e.nome)!) : e));
  for (const [nome, conteudo] of novos) if (!entradas.some((e) => e.nome === nome)) lista.push(novo(nome, conteudo));

  const partes: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let pos = 0;
  for (const e of lista) {
    const nome = utf8.encode(e.nome);
    const cab = new DataView(new ArrayBuffer(30));
    // assinatura, versão 2.0, nomes em UTF-8, método, hora 0, data 01/01/1980, crc, tamanhos, nome
    [[0, 0x04034b50, 4], [4, 20, 2], [6, 0x0800, 2], [8, e.metodo, 2], [12, 0x21, 2], [14, e.crc, 4], [18, e.dados.length, 4], [22, e.tamanho, 4], [26, nome.length, 2]].forEach(([o, v, t]) =>
      t === 4 ? cab.setUint32(o, v, true) : cab.setUint16(o, v, true),
    );
    const cen = new DataView(new ArrayBuffer(46));
    [[0, 0x02014b50, 4], [4, 20, 2], [6, 20, 2], [8, 0x0800, 2], [10, e.metodo, 2], [14, 0x21, 2], [16, e.crc, 4], [20, e.dados.length, 4], [24, e.tamanho, 4], [28, nome.length, 2], [42, pos, 4]].forEach(([o, v, t]) =>
      t === 4 ? cen.setUint32(o, v, true) : cen.setUint16(o, v, true),
    );
    partes.push(new Uint8Array(cab.buffer), nome, e.dados);
    central.push(new Uint8Array(cen.buffer), nome);
    pos += 30 + nome.length + e.dados.length;
  }
  const tamCentral = central.reduce((n, b) => n + b.length, 0);
  const eocd = new DataView(new ArrayBuffer(22));
  eocd.setUint32(0, 0x06054b50, true);
  eocd.setUint16(8, lista.length, true);
  eocd.setUint16(10, lista.length, true);
  eocd.setUint32(12, tamCentral, true);
  eocd.setUint32(16, pos, true);
  const tudo = [...partes, ...central, new Uint8Array(eocd.buffer)];
  const saida = new Uint8Array(tudo.reduce((n, b) => n + b.length, 0));
  let o = 0;
  for (const b of tudo) {
    saida.set(b, o);
    o += b.length;
  }
  return saida;
}

const coluna = (ref: string) => [...ref.replace(/\d/g, "")].reduce((n, l) => n * 26 + l.charCodeAt(0) - 64, 0) - 1;

/** Primeira aba do .xlsx como linhas de células (texto ou número). */
export async function lerXlsx(bytes: Uint8Array): Promise<Celula[][]> {
  // shortcut: lê sempre a sheet1.xml (a primeira aba criada); se a lista estiver noutra aba, ler xl/workbook.xml.
  const arq = await doZip(bytes, (n) => n === "xl/sharedStrings.xml" || n === "xl/worksheets/sheet1.xml");
  const folha = arq.get("xl/worksheets/sheet1.xml");
  if (!folha) throw new Error("zip");
  const textos = [...(arq.get("xl/sharedStrings.xml") ?? "").matchAll(/<si>([\s\S]*?)<\/si>/g)].map((si) =>
    desescapar([...si[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join("")),
  );
  return [...folha.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)].map((row) => {
    const linha: Celula[] = [];
    for (const c of row[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = c[1].match(/\br="([A-Z]+\d+)"/)?.[1];
      const tipo = c[1].match(/\bt="(\w+)"/)?.[1];
      const v = c[2]?.match(/<v>([\s\S]*?)<\/v>/)?.[1];
      const valor =
        tipo === "s" ? (textos[Number(v)] ?? "") : tipo === "inlineStr" ? desescapar([...(c[2] ?? "").matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join("")) : tipo === "str" || tipo === "b" || tipo === "e" ? desescapar(v ?? "") : v === undefined ? "" : Number(v);
      linha[ref ? coluna(ref) : linha.length] = valor;
    }
    return Array.from(linha, (x) => x ?? "");
  });
}

/** Lê o arquivo escolhido (.xlsx ou .csv). */
export async function lerPlanilha(arquivo: File): Promise<ReturnType<typeof paraContas>> {
  if (arquivo.size > LIMITE_BYTES_PLANILHA) return { contas: [], dias: [], erros: ["Planilha grande demais (mais de 5 MB)."] };
  if (!/\.(xlsx|csv)$/i.test(arquivo.name)) return { contas: [], dias: [], erros: ["Só aceito planilha do Excel (.xlsx) ou CSV."] };
  const bytes = new Uint8Array(await arquivo.arrayBuffer());
  try {
    if (/\.csv$/i.test(arquivo.name)) {
      let texto: string;
      try {
        texto = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      } catch {
        texto = new TextDecoder("windows-1252").decode(bytes); // "CSV (separado por vírgulas)" do Excel
      }
      return paraContas(lerCsv(texto.replace(/^﻿/, "")));
    }
    return paraContas(await lerXlsx(bytes));
  } catch {
    return { contas: [], dias: [], erros: ["Não consegui ler o arquivo. Use a planilha do Excel (.xlsx) ou salve como CSV."] };
  }
}
