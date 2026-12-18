// Repasses represados no Supabase (tabela em supabase/represados.sql), via REST (PostgREST), sem biblioteca.
import type { ConferenciaConcluida, PedidoApagar, PedidoGuardar, Represado } from "../shared/contrato";
import { ErroAlerta } from "./alerta";
import type { Ambiente } from "./ambiente";
import { criarPedidoApagar, lerPedidoApagar } from "./sessao";

export class ErroBanco extends Error {}

type AmbienteBanco = Pick<Ambiente, "SUPABASE_URL" | "SUPABASE_KEY">;

/** Tabelas do Supabase (PostgREST) com a chave secreta; a resposta vem como está (quem chama olha o status). */
export async function rest(env: AmbienteBanco, caminho: string, init: RequestInit = {}): Promise<Response> {
  if (!env.SUPABASE_URL || !env.SUPABASE_KEY) throw new ErroBanco();
  return fetch(`${env.SUPABASE_URL}/rest/v1/${caminho}`, {
    ...init,
    // Só "apikey": as chaves novas (sb_secret_…) não são JWT e não vão no Authorization.
    headers: { apikey: env.SUPABASE_KEY, "Content-Type": "application/json", ...init.headers },
  });
}

/** Como `rest`, mas resposta de erro vira ErroBanco. */
export async function supabase(env: AmbienteBanco, caminho: string, init: RequestInit = {}): Promise<Response> {
  const resposta = await rest(env, caminho, init);
  if (!resposta.ok) throw new ErroBanco();
  return resposta;
}

/**
 * Os represados guardados, os nomes dos proprietários que pedem para segurar o repasse e, em `grupos`,
 * nome → grupo de quem é partilhado (mesmo grupo = uma caixa só na página Represados).
 */
export async function listarRepresados(
  env: Ambiente,
): Promise<{ itens: Represado[]; nomes: string[]; grupos: Record<string, string>; somaCaucao: string[]; semAvisoBanco: string[] }> {
  const [itens, nomes] = await Promise.all([
    supabase(env, "represados?select=id,tipo,dados&order=id").then((r) => r.json() as Promise<Represado[]>),
    supabase(env, "represados_nomes?select=nome,grupo,soma_caucao,sem_aviso_banco").then((r) => r.json() as Promise<{ nome: string; grupo: string | null; soma_caucao: boolean; sem_aviso_banco: boolean }[]>),
  ]);
  const grupos = Object.fromEntries(nomes.flatMap((n) => (n.grupo ? [[n.nome, n.grupo]] : [])));
  // `somaCaucao`: nomes cuja caixa soma o depósito caução no relatório (pedido do usuário, 17/12/2026).
  return { itens, nomes: nomes.map((n) => n.nome), grupos, somaCaucao: nomes.filter((n) => n.soma_caucao).map((n) => n.nome),
    // `semAvisoBanco`: nomes cuja caixa mostra os repasses sem banco como os outros, sem avisos (17/12/2026).
    semAvisoBanco: nomes.filter((n) => n.sem_aviso_banco).map((n) => n.nome) };
}

export async function guardarRepresados(env: Ambiente, pedido: PedidoGuardar, usuario: string): Promise<void> {
  const linhas = [
    ...pedido.recibos.map((dados) => ({ tipo: "recibo", dados, guardado_por: usuario })),
    ...pedido.repasses.map((dados) => ({ tipo: "repasse", dados, guardado_por: usuario })),
  ];
  await supabase(env, "represados", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify(linhas) });
}

/**
 * Apaga documentos de uma caixa (concluir, apagar de um nome, link ou "/apagar" do Telegram) e devolve quantos saíram.
 * Antes, guarda uma cópia em `represados_concluidos` (o administrador vê e confere de novo por 7 dias; pedido do usuário,
 * 18/12/2026), com os recibos dos mesmos contratos que ficam no banco (de outra caixa), para a conferência abrir igual.
 * Sem cópia, nada é apagado. `usuario` vai no header X-Usuario: o gatilho grava quem apagou (`represados_log.feito_por`).
 */
export async function apagarRepresados(env: Ambiente, { ids }: PedidoApagar, usuario: string): Promise<number> {
  const todos = (await (await supabase(env, "represados?select=id,tipo,dados")).json()) as Represado[];
  const saem = todos.filter((r) => ids.includes(r.id));
  if (!saem.length) return 0;
  const contratos = new Set(saem.map((r) => r.dados.contrato));
  const base = {
    recibos: todos.flatMap((r) => (r.tipo === "recibo" && contratos.has(r.dados.contrato) ? [r.dados] : [])),
    repasses: saem.flatMap((r) => (r.tipo === "repasse" ? [r.dados] : [])),
    anteriores: [],
  };
  await supabase(env, "represados_concluidos", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ base, concluida_por: usuario }) });
  const apagados = await supabase(env, `represados?id=in.(${ids.join(",")})&select=id`, {
    method: "DELETE",
    headers: { Prefer: "return=representation", "X-Usuario": usuario },
  });
  return ((await apagados.json()) as unknown[]).length;
}

/** Área do administrador: as cópias das caixas concluídas (mais nova primeiro), no formato das conferências concluídas. */
export async function listarRepresadosConcluidos(env: Ambiente): Promise<ConferenciaConcluida[]> {
  const linhas = (await (await supabase(env, "represados_concluidos?select=id,concluida_por,concluida_em,base&order=id.desc")).json()) as Omit<ConferenciaConcluida, "decisoes">[];
  return linhas.map((l) => ({ ...l, decisoes: { removidos: [], liberados: [], separados: [], aceitos: [], escolhas: {}, manuais: [] } }));
}

/**
 * Administrador (18/12/2026, pedido do usuário): devolve aos represados a cópia de uma caixa concluída, que volta para a
 * página Represados, e tira a cópia da lista. Documento idêntico ao que já está no banco (recibo de contrato de outra
 * caixa, ou cópia já devolvida) não entra de novo. Devolve quantos voltaram; o gatilho loga cada um como "guardou".
 */
export async function devolverRepresados(env: Ambiente, id: number, usuario: string): Promise<number> {
  const [copia] = (await (await supabase(env, `represados_concluidos?id=eq.${id}&select=base`)).json()) as Pick<ConferenciaConcluida, "base">[];
  if (!copia) return 0;
  // As duas leituras vêm de jsonb, com as chaves na mesma ordem: o texto igual é o documento igual.
  const texto = (tipo: string, dados: unknown) => JSON.stringify([tipo, dados]);
  const ja = new Set(((await (await supabase(env, "represados?select=tipo,dados")).json()) as Represado[]).map((r) => texto(r.tipo, r.dados)));
  const linhas = [
    ...copia.base.recibos.map((dados) => ({ tipo: "recibo", dados, guardado_por: usuario })),
    ...copia.base.repasses.map((dados) => ({ tipo: "repasse", dados, guardado_por: usuario })),
  ].filter((l) => {
    const t = texto(l.tipo, l.dados);
    if (ja.has(t)) return false;
    ja.add(t); // repetido dentro da própria cópia também entra uma vez só
    return true;
  });
  if (linhas.length) await supabase(env, "represados", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify(linhas) });
  await supabase(env, `represados_concluidos?id=eq.${id}`, { method: "DELETE", headers: { Prefer: "return=minimal" } });
  return linhas.length;
}

/** Cópias com mais de `dias` dias (cron da meia-noite), ou todas (sem `dias`: o "Limpar" do administrador). */
export async function apagarRepresadosConcluidos(env: Ambiente, dias?: number): Promise<void> {
  const filtro = dias === undefined ? "id=gt.0" : `concluida_em=lt.${new Date(Date.now() - dias * 864e5).toISOString()}`;
  await supabase(env, `represados_concluidos?${filtro}`, { method: "DELETE", headers: { Prefer: "return=minimal" } });
}

/** Administrador: apaga todos os represados guardados e as cópias das concluídas (os nomes em `represados_nomes` ficam). */
export async function apagarTodosRepresados(env: Ambiente, usuario: string): Promise<void> {
  // PostgREST não aceita DELETE sem filtro; todo id é positivo.
  await supabase(env, "represados?id=gt.0", { method: "DELETE", headers: { Prefer: "return=minimal", "X-Usuario": usuario } });
  await apagarRepresadosConcluidos(env);
}

/**
 * Depois de conferir uma caixa, a pessoa pede ao responsável para apagar: vai ao Telegram uma mensagem com os
 * contratos (sem nome nem valor) e um botão com o link assinado; no app, o principal ou um master confirma no pop-up.
 */
export async function pedirApagarRepresados(env: Ambiente, { ids }: PedidoApagar, usuario: string, origem: string): Promise<void> {
  if (!env.TELEGRAM_TOKEN || !env.TELEGRAM_CHAT_ID) throw new ErroAlerta();
  const linhas = (await (await supabase(env, `represados?id=in.(${ids.join(",")})&select=id,contrato:dados->>contrato`)).json()) as { id: number; contrato: string }[];
  if (!linhas.length) throw new ErroBanco();
  const contratos = [...new Set(linhas.map((l) => String(l.contrato).replace(/\D/g, "")))].filter(Boolean).sort((a, b) => Number(a) - Number(b));
  const token = await criarPedidoApagar({ ids: linhas.map((l) => l.id), contratos, por: usuario }, env);
  const texto = [
    "Pedido para apagar represados (conferência feita)",
    `Pedido por: ${usuario}`,
    `Contratos: ${contratos.join(", ") || "-"}`,
    `Documentos: ${linhas.length}`,
    "Abra o link (vale 7 dias) e confirme no app, ou responda /apagar em cima desta mensagem (apaga em até 30 minutos).",
  ].join("\n");
  const r = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_TOKEN}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: env.TELEGRAM_CHAT_ID,
      text: texto,
      link_preview_options: { is_disabled: true },
      // Fragmento (#): o token não vai em log de servidor; a tela lê e abre o pop-up.
      reply_markup: { inline_keyboard: [[{ text: "Abrir no app para apagar", url: `${origem}/#apagar=${token}` }]] },
    }),
  }).catch(() => {
    throw new ErroAlerta();
  });
  if (!r.ok) throw new ErroAlerta();
}

const ehApagar = (texto: string) => /^\/?apagar(@\w+)?$/i.test(texto.trim());

/**
 * Cron de cada 30 minutos: "/apagar" respondido pelo responsável em cima de um pedido apaga os ids assinados no link do
 * pedido. Lê as pendentes do bot (getUpdates sem confirmar, como o chat), então vê a mesma resposta por 24 h: só avisa
 * quando apagou algo de fato, e a segunda vez não acha mais nada.
 */
export async function apagarPedidosRespondidos(env: Ambiente): Promise<void> {
  if (!env.TELEGRAM_TOKEN || !env.TELEGRAM_CHAT_ID) return;
  const r = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_TOKEN}/getUpdates?allowed_updates=%5B%22message%22%5D`);
  if (!r.ok) throw new ErroAlerta();
  type Msg = {
    text?: unknown;
    chat?: { id?: unknown };
    reply_to_message?: { message_id?: unknown; reply_markup?: { inline_keyboard?: { url?: unknown }[][] } };
  };
  const { result } = (await r.json()) as { result?: { message?: Msg }[] };
  for (const { message: m } of result ?? []) {
    if (!m || String(m.chat?.id) !== env.TELEGRAM_CHAT_ID || typeof m.text !== "string" || !ehApagar(m.text)) continue;
    const url = m.reply_to_message?.reply_markup?.inline_keyboard?.flat().find((b) => typeof b.url === "string" && b.url.includes("#apagar="))?.url;
    // Só o link assinado vale: sem ele (ou alterado), a resposta é ignorada.
    const pedido = typeof url === "string" ? await lerPedidoApagar(url.split("#apagar=")[1], env) : null;
    if (!pedido) continue;
    const apagados = await apagarRepresados(env, pedido, "Telegram (responsável)");
    if (!apagados) continue;
    await fetch(`https://api.telegram.org/bot${env.TELEGRAM_TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: env.TELEGRAM_CHAT_ID,
        text: `✅ Apagados ${apagados} documento(s) dos represados (contratos ${pedido.contratos.join(", ") || "-"}).`,
        reply_parameters: { message_id: m.reply_to_message?.message_id, allow_sending_without_reply: true },
      }),
    }).catch(() => undefined);
  }
}
