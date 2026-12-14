// Conferência do dia compartilhada (supabase/conferencia.sql): uma linha só (id = 1), via REST (PostgREST).
import type { Conferencia, ConferenciaConcluida, ItemLog, PedidoConferencia } from "../shared/contrato";
import type { Ambiente } from "./ambiente";
import { ErroBanco } from "./represados";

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

/** Concluídas ficam 7 dias (14/12/2026, pedido do usuário: ver a de ontem); o "Limpar" do administrador apaga todas. */
export const DIAS_CONCLUIDAS = 7;

/** Cron da meia-noite (ou administrador, com `usuario`): apaga a conferência do dia; loga só se havia algo. */
export async function apagarConferencia(env: Ambiente, usuario?: string): Promise<void> {
  const apagar = async (caminho: string) =>
    ((await (await ok(rest(env, caminho, { method: "DELETE", headers: { Prefer: "return=representation" } }))).json()) as unknown[]).length > 0;
  // A conferência em andamento e as concluídas: no cron, só as com mais de DIAS_CONCLUIDAS dias.
  const limite = new Date(Date.now() - DIAS_CONCLUIDAS * 864e5).toISOString();
  const concluidas = usuario ? "id=gt.0" : `concluida_em=lt.${limite}`;
  const apagou = [await apagar("conferencia?id=eq.1&select=id"), await apagar(`conferencias_concluidas?${concluidas}&select=id`)].includes(true);
  if (apagou)
    await registrar(env, [{ acao: usuario ? "limpou_admin" : "limpeza_automatica", contrato: "", extrato: "" }], usuario ?? "limpeza automática");
}

/**
 * "Concluir conferência" (08/12/2026): a conferência em andamento vai para `conferencias_concluidas` (o administrador vê
 * e baixa por DIAS_CONCLUIDAS dias) e a linha da tela sai, para começar outra. Copia antes de apagar: se a outra pessoa mudou
 * no meio, desfaz a cópia e recusa (ErroConflito), sem perder nada.
 */
export async function concluirConferencia(env: Ambiente, versao: number, usuario: string): Promise<void> {
  const [linha] = (await (await ok(rest(env, "conferencia?select=versao,base,decisoes&id=eq.1"))).json()) as Conferencia[];
  if (!linha || linha.versao !== versao) throw new ErroConflito();
  const copia = await ok(
    rest(env, "conferencias_concluidas?select=id", {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({ base: linha.base, decisoes: linha.decisoes, concluida_por: usuario }),
    }),
  );
  const [{ id }] = (await copia.json()) as { id: number }[];
  const saiu = await ok(rest(env, `conferencia?id=eq.1&versao=eq.${versao}&select=id`, { method: "DELETE", headers: { Prefer: "return=representation" } }));
  if (!((await saiu.json()) as unknown[]).length) {
    await rest(env, `conferencias_concluidas?id=eq.${id}`, { method: "DELETE" });
    throw new ErroConflito();
  }
  await registrar(env, [{ acao: "concluiu", contrato: "", extrato: "" }], usuario);
}

/** Área do administrador: as conferências concluídas nos últimos dias (mais nova primeiro), com os dados para baixar. */
export async function listarConcluidas(env: Ambiente): Promise<ConferenciaConcluida[]> {
  return (await (await ok(rest(env, "conferencias_concluidas?select=id,concluida_por,concluida_em,base,decisoes&order=id.desc"))).json()) as ConferenciaConcluida[];
}
