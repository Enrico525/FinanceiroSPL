// Área do administrador (só o e-mail do Secret ADMIN_EMAIL): usuárias do Supabase Auth e leitura dos logs.
// Senhas nunca são lidas (o Supabase só guarda o hash) nem registradas: só definidas na criação ou na troca.
import type { PedidoNovaUsuaria, PedidoSenha, PedidoUsuaria } from "../shared/contrato";
import type { Ambiente } from "./ambiente";
import { supabaseAuth } from "./login";
import { ErroBanco } from "./represados";

type AmbienteAdmin = Pick<Ambiente, "ADMIN_EMAIL" | "SUPABASE_URL" | "SUPABASE_KEY">;

/** Sem ADMIN_EMAIL, ninguém é administrador. */
export const ehAdmin = (env: Pick<Ambiente, "ADMIN_EMAIL">, usuario: string) =>
  !!env.ADMIN_EMAIL && usuario.toLowerCase() === env.ADMIN_EMAIL.trim().toLowerCase();

/** E-mail já cadastrado ou senha recusada pelo Supabase. */
export class ErroUsuaria extends Error {}

async function auth(env: AmbienteAdmin, caminho: string, init?: RequestInit): Promise<Response> {
  if (!env.SUPABASE_URL || !env.SUPABASE_KEY) throw new ErroBanco();
  const r = await supabaseAuth(env, caminho, init);
  if (r.status === 422 || r.status === 400) throw new ErroUsuaria();
  if (!r.ok) throw new ErroBanco();
  return r;
}

export type Usuaria = { id: string; email: string; criada: string | null; ultimoAcesso: string | null; bloqueada: boolean };

export async function listarUsuarias(env: AmbienteAdmin): Promise<Usuaria[]> {
  const { users } = (await (await auth(env, "admin/users?per_page=200")).json()) as { users?: Record<string, unknown>[] };
  const texto = (v: unknown) => (typeof v === "string" ? v : null);
  return (users ?? []).map((u) => ({
    id: String(u.id),
    email: String(u.email ?? ""),
    criada: texto(u.created_at),
    ultimoAcesso: texto(u.last_sign_in_at),
    bloqueada: typeof u.banned_until === "string" && Date.parse(u.banned_until) > Date.now(),
  }));
}

/** E-mail confirmado na hora: não há envio de e-mail (cadastro aberto desligado). */
export const criarUsuaria = (env: AmbienteAdmin, { email, senha }: PedidoNovaUsuaria) =>
  auth(env, "admin/users", { method: "POST", body: JSON.stringify({ email, password: senha, email_confirm: true }) });

export const trocarSenha = (env: AmbienteAdmin, { id, senha }: PedidoSenha) =>
  auth(env, `admin/users/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify({ password: senha }) });

export const apagarUsuaria = (env: AmbienteAdmin, { id }: PedidoUsuaria) =>
  auth(env, `admin/users/${encodeURIComponent(id)}`, { method: "DELETE" });

/** Os dois logs (30 dias, sem nome nem valor), mais recentes primeiro. */
export async function lerLogs(env: AmbienteAdmin) {
  const ler = async (tabela: string) => {
    const r = await fetch(`${env.SUPABASE_URL}/rest/v1/${tabela}?select=*&order=quando.desc&limit=1000`, { headers: { apikey: env.SUPABASE_KEY } });
    if (!r.ok) throw new ErroBanco();
    return r.json() as Promise<Record<string, unknown>[]>;
  };
  if (!env.SUPABASE_URL || !env.SUPABASE_KEY) throw new ErroBanco();
  const [conferencia, represados] = await Promise.all([ler("conferencia_log"), ler("represados_log")]);
  return { conferencia, represados };
}
