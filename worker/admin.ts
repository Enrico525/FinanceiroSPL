// Área do administrador: o principal (e-mail do Secret ADMIN_EMAIL) e as administradoras que ele nomeia
// (`app_metadata.admin`). Usuárias do Supabase Auth e leitura dos logs. Só o principal dá ou tira a permissão.
// Senhas nunca são lidas (o Supabase só guarda o hash) nem registradas: só definidas na criação ou na troca.
import type { PedidoAdmin, PedidoNovaUsuaria, PedidoSenha, PedidoUsuaria } from "../shared/contrato";
import type { Ambiente } from "./ambiente";
import { supabaseAuth } from "./login";
import { ErroBanco } from "./represados";

type AmbienteAdmin = Pick<Ambiente, "ADMIN_EMAIL" | "SUPABASE_URL" | "SUPABASE_KEY">;

/** O administrador principal. Sem ADMIN_EMAIL, ninguém é. */
export const ehPrincipal = (env: Pick<Ambiente, "ADMIN_EMAIL">, usuario: string) =>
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

export type Usuaria = {
  id: string;
  email: string;
  criada: string | null;
  ultimoAcesso: string | null;
  bloqueada: boolean;
  /** Administradora nomeada pelo principal. */
  admin: boolean;
  /** Adm master: tudo o que o principal faz, menos criar ou tirar outro master (só o principal). */
  master: boolean;
  /** Ids dos grupos de acesso. */
  grupos: string[];
  /** Páginas exclusivas da pessoa, fora dos grupos. */
  paginas: string[];
  /** O administrador principal (ADMIN_EMAIL): ninguém mexe na conta dele. */
  principal?: boolean;
};

const comoUsuaria = (u: Record<string, unknown>): Usuaria => {
  const texto = (v: unknown) => (typeof v === "string" ? v : null);
  return {
    id: String(u.id),
    email: String(u.email ?? ""),
    criada: texto(u.created_at),
    ultimoAcesso: texto(u.last_sign_in_at),
    bloqueada: typeof u.banned_until === "string" && Date.parse(u.banned_until) > Date.now(),
    // Master é sempre administrador também.
    admin: ["admin", "master"].some((k) => (u.app_metadata as Record<string, unknown> | undefined)?.[k] === true),
    master: (u.app_metadata as { master?: unknown } | undefined)?.master === true,
    grupos: ((g) => (Array.isArray(g) ? g.filter((x): x is string => typeof x === "string") : []))((u.app_metadata as { grupos?: unknown } | undefined)?.grupos),
    paginas: ((g) => (Array.isArray(g) ? g.filter((x): x is string => typeof x === "string") : []))((u.app_metadata as { paginas?: unknown } | undefined)?.paginas),
  };
};

export async function listarUsuarias(env: AmbienteAdmin): Promise<Usuaria[]> {
  const { users } = (await (await auth(env, "admin/users?per_page=200")).json()) as { users?: Record<string, unknown>[] };
  return (users ?? []).map((u) => {
    const usuaria = comoUsuaria(u);
    return { ...usuaria, principal: ehPrincipal(env, usuaria.email) };
  });
}

/** A usuária com esse id, ou null se não existe. */
export async function buscarUsuaria(env: AmbienteAdmin, id: string): Promise<Usuaria | null> {
  if (!env.SUPABASE_URL || !env.SUPABASE_KEY) throw new ErroBanco();
  const r = await supabaseAuth(env, `admin/users/${encodeURIComponent(id)}`);
  if (r.status === 404) return null;
  if (!r.ok) throw new ErroBanco();
  return comoUsuaria((await r.json()) as Record<string, unknown>);
}

/** Muda campos do app_metadata guardando os outros (lê a conta e grava tudo junto: admin e sair_antes convivem). */
async function mudarAppMetadata(env: AmbienteAdmin, id: string, mudanca: Record<string, unknown>, outros: Record<string, unknown> = {}) {
  const conta = (await (await auth(env, `admin/users/${encodeURIComponent(id)}`)).json()) as { app_metadata?: Record<string, unknown> };
  await auth(env, `admin/users/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify({ ...outros, app_metadata: { ...conta.app_metadata, ...mudanca } }) });
}

/** Derruba as sessões abertas: as criadas até agora deixam de valer (worker/auth.ts). */
export const deslogar = (env: AmbienteAdmin, id: string) => mudarAppMetadata(env, id, { sair_antes: Math.floor(Date.now() / 1000) });

/** Grupos de acesso e páginas exclusivas da pessoa (substitui as listas inteiras). */
export const definirGrupos = (env: AmbienteAdmin, id: string, grupos: string[], paginas: string[]) => mudarAppMetadata(env, id, { grupos, paginas });

/** Dá ou tira a permissão de administradora (só o principal chama; o Worker confere). */
export const definirAdmin = (env: AmbienteAdmin, { id, admin }: PedidoAdmin) => mudarAppMetadata(env, id, admin ? { admin } : { admin, master: false });

/** Dá ou tira o adm master (só o principal chama). Dar também torna administrador. */
export const definirMaster = (env: AmbienteAdmin, { id, admin: master }: PedidoAdmin) =>
  mudarAppMetadata(env, id, master ? { admin: true, master } : { master });

/** E-mail confirmado na hora: não há envio de e-mail (cadastro aberto desligado). No primeiro acesso, a pessoa troca a senha. */
export const criarUsuaria = (env: AmbienteAdmin, { email, senha }: PedidoNovaUsuaria) =>
  auth(env, "admin/users", { method: "POST", body: JSON.stringify({ email, password: senha, email_confirm: true, app_metadata: { trocar_senha: true } }) });

/**
 * Boas-vindas com o link do app para a conta recém-criada. Usa o envio de "redefinir senha" do Supabase (o app não tem
 * "esqueci a senha"), com o modelo "Reset password" trocado por um texto de boas-vindas, sem link de redefinição.
 * Falha no envio não desfaz a conta: só avisa o administrador.
 */
export async function mandarBoasVindas(env: AmbienteAdmin, email: string): Promise<boolean> {
  try {
    return (await supabaseAuth(env, "recover", { method: "POST", body: JSON.stringify({ email }) })).ok;
  } catch {
    return false;
  }
}

/**
 * Senha definida por um administrador para outra pessoa: ela troca no próximo acesso (`obrigarTroca`) e quem já estava
 * logado com a senha velha sai na hora (senha vazada). A própria, não.
 */
export const trocarSenha = (env: AmbienteAdmin, { id, senha }: PedidoSenha, obrigarTroca: boolean) =>
  mudarAppMetadata(env, id, obrigarTroca ? { trocar_senha: true, sair_antes: Math.floor(Date.now() / 1000) } : { trocar_senha: false }, { password: senha });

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
