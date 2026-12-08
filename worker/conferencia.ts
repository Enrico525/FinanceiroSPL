// Conferência do dia compartilhada (supabase/conferencia.sql): uma linha só (id = 1), via REST (PostgREST).
import type { Conferencia, ItemLog, PedidoConferencia } from "../shared/contrato";
import type { Ambiente } from "./ambiente";
import { ErroBanco, mandarPedido } from "./represados";
import { criarPedidoApagar } from "./sessao";

/** A outra pessoa salvou antes (versão do banco mudou). */
export class ErroConflito extends Error {}

async function rest(env: Ambiente, caminho: string, init: RequestInit = {}): Promise<Response> {
  if (!env.SUPABASE_URL || !env.SUPABASE_KEY) throw new ErroBanco();
  return fetch(`${env.SUPABASE_URL}/rest/v1/${caminho}`, {
    ...init,
    headers: { apikey: env.SUPABASE_KEY, "Content-Type": "application/json", ...init.headers },
  });
}

async function ok(r: Promise<Response>): Promise<Response> {
  const resposta = await r;
  if (!resposta.ok) throw new ErroBanco();
  return resposta;
}

async function registrar(env: Ambiente, itens: (Omit<ItemLog, "acao"> & { acao: string })[], usuario: string) {
  if (!itens.length) return;
  await ok(
    rest(env, "conferencia_log", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify(itens.map((i) => ({ ...i, feito_por: usuario }))),
    }),
  );
}

/** `versao` = a que a tela já tem: se o banco ainda está nela, devolve `{ mesma: true }` sem baixar os dados. */
export async function lerConferencia(env: Ambiente, versao: number | null): Promise<{ mesma: true } | { conferencia: Conferencia | null }> {
  if (versao !== null) {
    const [linha] = (await (await ok(rest(env, "conferencia?select=versao&id=eq.1"))).json()) as { versao: number }[];
    if (linha?.versao === versao) return { mesma: true };
  }
  const [linha] = (await (await ok(rest(env, "conferencia?select=versao,base,decisoes&id=eq.1"))).json()) as Conferencia[];
  return { conferencia: linha ?? null };
}

/** Grava só se o banco ainda está na versão que a tela tinha (senão ErroConflito). Devolve a versão nova. */
export async function salvarConferencia(env: Ambiente, pedido: PedidoConferencia, usuario: string): Promise<number> {
  const campos = { decisoes: pedido.decisoes, atualizado_por: usuario, atualizado_em: new Date().toISOString() };
  let versao: number;
  if (pedido.versao === null) {
    if (!pedido.base) throw new ErroConflito();
    const r = await rest(env, "conferencia", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ id: 1, base: pedido.base, versao: 1, ...campos }),
    });
    // 409: a outra pessoa criou a conferência antes.
    if (r.status === 409) throw new ErroConflito();
    if (!r.ok) throw new ErroBanco();
    versao = 1;
  } else {
    const r = await ok(
      rest(env, `conferencia?id=eq.1&versao=eq.${pedido.versao}&select=versao`, {
        method: "PATCH",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify({ ...(pedido.base && { base: pedido.base }), versao: pedido.versao + 1, ...campos }),
      }),
    );
    // Nenhuma linha com essa versão: a outra pessoa salvou (ou concluiu) antes.
    if (!((await r.json()) as unknown[]).length) throw new ErroConflito();
    versao = pedido.versao + 1;
  }
  await registrar(env, pedido.acoes, usuario);
  return versao;
}

export const registrarConflito = (env: Ambiente, usuario: string) =>
  registrar(env, [{ acao: "conflito", contrato: "", extrato: "" }], usuario);

/** Cron da meia-noite (ou administrador, com `usuario`): apaga a conferência do dia; loga só se havia algo. */
export async function apagarConferencia(env: Ambiente, usuario?: string): Promise<boolean> {
  const r = await ok(rest(env, "conferencia?id=eq.1&select=id", { method: "DELETE", headers: { Prefer: "return=representation" } }));
  const apagou = ((await r.json()) as unknown[]).length > 0;
  if (apagou)
    await registrar(env, [{ acao: usuario ? "limpou_admin" : "limpeza_automatica", contrato: "", extrato: "" }], usuario ?? "limpeza automática");
  return apagou;
}

/**
 * "Pedir para apagar" em Repasses juntados: link no Telegram para o principal ou um master apagar a conferência do dia.
 * Vale só até a meia-noite de Brasília (03:00 UTC): depois disso o cron já apagou e seria a conferência de outro dia.
 */
export async function pedirApagarConferencia(env: Ambiente, usuario: string, origem: string, agora = Date.now()): Promise<void> {
  const r = await ok(rest(env, "conferencia?id=eq.1&select=id"));
  if (!((await r.json()) as unknown[]).length) throw new ErroBanco();
  const corte = new Date(agora);
  corte.setUTCHours(3, 0, 0, 0);
  if (corte.getTime() <= agora) corte.setUTCDate(corte.getUTCDate() + 1);
  const token = await criarPedidoApagar({ ids: [], contratos: [], por: usuario, conferencia: true }, env, Math.ceil((corte.getTime() - agora) / 1000));
  const texto = [
    "Pedido para apagar a conferência do dia (Repasses juntados)",
    `Pedido por: ${usuario}`,
    "Abra o link (vale até a meia-noite) e confirme no app, ou responda /apagar em cima desta mensagem (apaga em até 30 minutos).",
  ].join("\n");
  await mandarPedido(env, texto, `${origem}/#apagar=${token}`);
}
