// Chat de cada pessoa com a administração no Supabase (tabela em supabase/chat.sql), via REST (PostgREST).
import type { ConversaChat, MensagemChat } from "../shared/contrato";
import type { Ambiente } from "./ambiente";
import { supabase as banco } from "./represados";

type AmbienteChat = Pick<Ambiente, "SUPABASE_URL" | "SUPABASE_KEY">;

/** Mensagens não lidas: para administradores, de todas as pessoas; para as outras contas, só da própria conversa. */
export async function contarNaoLidas(env: AmbienteChat, id: string, admin: boolean): Promise<number> {
  if (!admin && !id) return 0; // login simulado de desenvolvimento
  const filtro = admin ? "de_admin=is.false" : `de_admin=is.true&pessoa=eq.${id}`;
  return ((await (await banco(env, `chat?select=id&lida=is.false&${filtro}&limit=100`)).json()) as unknown[]).length;
}

/** Só administradores: as conversas com mensagens, a mais recente primeiro. */
export async function listarConversas(env: AmbienteChat): Promise<ConversaChat[]> {
  // shortcut: conta em memória as últimas 1000 mensagens; passar para uma view no banco se 7 dias passarem disso.
  const linhas = (await (await banco(env, "chat?select=pessoa,de_admin,lida&order=id.desc&limit=1000")).json()) as { pessoa: string; de_admin: boolean; lida: boolean }[];
  const conversas = new Map<string, ConversaChat>();
  for (const l of linhas) {
    const c = conversas.get(l.pessoa) ?? { pessoa: l.pessoa, novas: 0 };
    if (!l.de_admin && !l.lida) c.novas++;
    conversas.set(l.pessoa, c);
  }
  return [...conversas.values()];
}

/** As últimas mensagens da conversa, em ordem; marca como lidas as do outro lado que foram devolvidas. */
export async function abrirConversa(env: AmbienteChat, pessoa: string, admin: boolean): Promise<MensagemChat[]> {
  const linhas = (await (await banco(env, `chat?select=id,autor,de_admin,texto,lida,criada_em&pessoa=eq.${pessoa}&order=id.desc&limit=300`)).json()) as (MensagemChat & { lida: boolean })[];
  // Até o último id devolvido: mensagem que chegou depois da leitura continua contando como nova.
  if (linhas.some((m) => m.de_admin !== admin && !m.lida))
    await banco(env, `chat?pessoa=eq.${pessoa}&de_admin=is.${!admin}&lida=is.false&id=lte.${linhas[0].id}`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ lida: true }) });
  return linhas.reverse().map(({ lida: _, ...m }) => m);
}

export const enviarMensagem = (env: AmbienteChat, linha: { pessoa: string; autor: string; de_admin: boolean; texto: string }) =>
  banco(env, "chat", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify(linha) });

/** Cron da meia-noite: tira as mensagens com mais de `dias` dias. */
export const apagarMensagensAntigas = (env: AmbienteChat, dias: number) =>
  banco(env, `chat?criada_em=lt.${new Date(Date.now() - dias * 864e5).toISOString()}`, { method: "DELETE", headers: { Prefer: "return=minimal" } });
