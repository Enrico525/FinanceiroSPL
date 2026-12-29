// Chat de cada pessoa com a administração, dentro do app e no Telegram do responsável. Guardado no Supabase (tabela em supabase/chat.sql), via REST (PostgREST).
import type { ConversaChat, CopiaContrato, MensagemChat } from "../shared/contrato";
import { arquivoDa, baixarArquivo, enviarAlerta, mandarArquivo, mensagensPendentes, tipoDoArquivo } from "./alerta";
import type { Ambiente } from "./ambiente";
import { supabase as banco } from "./represados";

type AmbienteChat = Pick<Ambiente, "SUPABASE_URL" | "SUPABASE_KEY">;

/** Mensagens não lidas: as respostas na própria conversa e, para administradores, as que as outras pessoas mandaram. */
export async function contarNaoLidas(env: AmbienteChat, id: string, admin: boolean): Promise<number> {
  if (!id) return 0; // login simulado de desenvolvimento
  const filtro = admin ? `or=(and(de_admin.is.false,pessoa.neq.${id}),and(de_admin.is.true,pessoa.eq.${id}))` : `de_admin=is.true&pessoa=eq.${id}`;
  return ((await (await banco(env, `chat?select=id&lida=is.false&${filtro}&limit=100`)).json()) as unknown[]).length;
}

/** Só administradores: as conversas com mensagens, a mais recente primeiro (`id`: quem pede; na própria conversa contam as respostas). */
export async function listarConversas(env: AmbienteChat, id: string): Promise<ConversaChat[]> {
  // shortcut: conta em memória as últimas 1000 mensagens; passar para uma view no banco se 7 dias passarem disso.
  const linhas = (await (await banco(env, "chat?select=pessoa,de_admin,lida&order=id.desc&limit=1000")).json()) as { pessoa: string; de_admin: boolean; lida: boolean }[];
  const conversas = new Map<string, ConversaChat>();
  for (const l of linhas) {
    const c = conversas.get(l.pessoa) ?? { pessoa: l.pessoa, novas: 0 };
    if (l.de_admin === (l.pessoa === id) && !l.lida) c.novas++;
    conversas.set(l.pessoa, c);
  }
  return [...conversas.values()];
}

/** As últimas mensagens da conversa, em ordem; marca como lidas as do outro lado que foram devolvidas. */
export async function abrirConversa(env: AmbienteChat, pessoa: string, admin: boolean): Promise<MensagemChat[]> {
  const linhas = (await (await banco(env, `chat?select=id,autor,de_admin,texto,lida,criada_em,arquivo:arquivo_tipo&pessoa=eq.${pessoa}&order=id.desc&limit=300`)).json()) as (MensagemChat & { lida: boolean })[];
  // Até o último id devolvido: mensagem que chegou depois da leitura continua contando como nova.
  if (linhas.some((m) => m.de_admin !== admin && !m.lida))
    await banco(env, `chat?pessoa=eq.${pessoa}&de_admin=is.${!admin}&lida=is.false&id=lte.${linhas[0].id}`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ lida: true }) });
  return linhas.reverse().map(({ lida: _, ...m }) => m);
}

/**
 * Grava a mensagem e, se não é de administrador respondendo, manda também ao Telegram do responsável. Telegram fora do
 * ar não perde a mensagem: ela já está no app.
 */
export async function enviarMensagem(env: Ambiente, linha: { pessoa: string; autor: string; de_admin: boolean; texto: string }, copia?: CopiaContrato): Promise<void> {
  const r = await banco(env, "chat?select=id", { method: "POST", headers: { Prefer: "return=representation" }, body: JSON.stringify(linha) });
  if (linha.de_admin) return;
  try {
    const [{ id }] = (await r.json()) as { id: number }[];
    const { mensagem } = await enviarAlerta(env, copia ? { tipo: "manual", contrato: "", texto: linha.texto, copia } : { tipo: "chat", texto: linha.texto }, linha.autor);
    if (mensagem) await banco(env, `chat?id=eq.${id}`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ telegram_id: mensagem }) });
  } catch {
    console.error(JSON.stringify({ evento: "erro_telegram", codigo: "falha_chat" }));
  }
}

/** Imagem ou áudio: o arquivo fica só no Telegram (também o de administrador respondendo) e a conversa guarda a referência. */
export async function enviarArquivo(env: Ambiente, linha: { pessoa: string; autor: string; de_admin: boolean }, bytes: Uint8Array<ArrayBuffer>, a: NonNullable<ReturnType<typeof tipoDoArquivo>>, para?: string): Promise<void> {
  const { mensagem, arquivo } = await mandarArquivo(env, bytes, a, linha.autor, para);
  await banco(env, "chat", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ ...linha, texto: "", telegram_id: mensagem, arquivo_id: arquivo, arquivo_tipo: a.tipo }) });
}

/** O arquivo da mensagem `id`; null se ela não existe, não é de `pessoa` (null = administrador, qualquer uma) ou saiu do Telegram. */
export async function lerArquivo(env: Ambiente, id: number, pessoa: string | null) {
  const [linha] = (await (await banco(env, `chat?select=arquivo_id&id=eq.${id}&arquivo_id=not.is.null${pessoa === null ? "" : `&pessoa=eq.${pessoa}`}`)).json()) as { arquivo_id: string }[];
  const bytes = linha && (await baixarArquivo(env, linha.arquivo_id));
  const a = bytes && tipoDoArquivo(bytes);
  return bytes && a ? { bytes, mime: a.mime } : null;
}

/**
 * Traz para o chat as respostas do responsável no Telegram ("Responder" em cima da mensagem). A conversa sai do
 * `telegram_id` guardado, nunca do texto. Sem `pessoa`, de todas (cron). Só consulta o Telegram se há mensagem que foi para lá.
 */
export async function receberDoTelegram(env: Ambiente, pessoa?: string): Promise<void> {
  if (!env.TELEGRAM_TOKEN || !env.TELEGRAM_CHAT_ID) return;
  type Linha = { id: number; pessoa: string; telegram_id: number };
  const linhas = (await (await banco(env, `chat?select=id,pessoa,telegram_id&telegram_id=not.is.null${pessoa ? `&pessoa=eq.${pessoa}` : ""}&order=id.desc&limit=1000`)).json()) as Linha[];
  if (!linhas.length) return;
  const porTelegram = new Map(linhas.map((l) => [l.telegram_id, l]));
  for (const m of await mensagensPendentes(env)) {
    const original = porTelegram.get(m.reply_to_message?.message_id as number);
    const arquivo = arquivoDa(m);
    const texto = [m.text, m.caption].find((t): t is string => typeof t === "string") ?? "";
    // Já gravada, resposta a outra coisa, sem texto nem arquivo que o chat mostre, ou comando do bot ("/apagar").
    if (!original || porTelegram.has(m.message_id) || (!texto.trim() && !arquivo) || texto.startsWith("/")) continue;
    await banco(env, "chat?on_conflict=telegram_id", {
      method: "POST",
      headers: { Prefer: "resolution=ignore-duplicates,return=minimal" }, // duas telas buscando ao mesmo tempo
      body: JSON.stringify({ pessoa: original.pessoa, autor: env.ADMIN_EMAIL?.trim() || "Telegram (responsável)", de_admin: true, texto, arquivo_id: arquivo?.id ?? null, arquivo_tipo: arquivo?.tipo ?? null, criada_em: new Date(Number(m.date) * 1000).toISOString(), telegram_id: m.message_id }),
    });
    // Quem respondeu leu: a mensagem da pessoa deixa de contar como nova para os administradores.
    await banco(env, `chat?pessoa=eq.${original.pessoa}&de_admin=is.false&lida=is.false&id=lte.${original.id}`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ lida: true }) });
  }
}

/** Cron da meia-noite: tira as mensagens com mais de `dias` dias. */
export const apagarMensagensAntigas = (env: AmbienteChat, dias: number) =>
  banco(env, `chat?criada_em=lt.${new Date(Date.now() - dias * 864e5).toISOString()}`, { method: "DELETE", headers: { Prefer: "return=minimal" } });
