import type { Ambiente } from "./ambiente";
import { supabaseAuth } from "./login";
import { lerSessao } from "./sessao";

type AmbienteAuth = Pick<Ambiente, "AMBIENTE" | "DEV_EMAIL" | "SESSION_SECRET" | "SUPABASE_URL" | "SUPABASE_KEY">;

/** E-mail da usuária autenticada, ou null (ver `autenticarComPapel`). */
export async function autenticar(request: Request, env: AmbienteAuth): Promise<string | null> {
  return (await autenticarComPapel(request, env))?.email ?? null;
}

/**
 * Retorna o e-mail da usuária autenticada e se ela foi nomeada administradora (`app_metadata.admin`, que só a chave
 * secreta altera), ou null.
 * Em toda requisição: confere a assinatura/validade do cookie de sessão E se a usuária continua no
 * Supabase Auth, sem bloqueio (apagar ou banir no painel revoga o acesso na hora) e sem "Deslogar" depois do login
 * (`app_metadata.sair_antes`). Supabase fora do ar = sem acesso.
 */
export async function autenticarComPapel(request: Request, env: AmbienteAuth): Promise<{ id: string; email: string; nomeada: boolean; master: boolean; trocarSenha: boolean; grupos: string[]; paginas: string[] } | null> {
  const host = new URL(request.url).hostname;
  // Desenvolvimento local sem login real. Exige as duas condições para nunca valer em produção.
  if (env.AMBIENTE === "desenvolvimento" && env.DEV_EMAIL && (host === "localhost" || host === "127.0.0.1")) {
    return { id: "", email: env.DEV_EMAIL, nomeada: false, master: false, trocarSenha: false, grupos: [], paginas: [] };
  }

  const sessao = await lerSessao(request, env);
  if (!sessao || !env.SUPABASE_URL || !env.SUPABASE_KEY) return null;
  try {
    const { id } = sessao;
    const r = await supabaseAuth(env, `admin/users/${encodeURIComponent(id)}`);
    if (!r.ok) return null;
    const u = (await r.json()) as { id?: unknown; email?: unknown; banned_until?: unknown; deleted_at?: unknown; app_metadata?: { admin?: unknown; sair_antes?: unknown; trocar_senha?: unknown; grupos?: unknown; paginas?: unknown; master?: unknown } };
    if (u.id !== id || typeof u.email !== "string" || u.deleted_at) return null;
    if (typeof u.banned_until === "string" && Date.parse(u.banned_until) > Date.now()) return null;
    // "Deslogar" na página Administrador: sessão criada até esse instante (segundos) não vale mais.
    const sairAntes = u.app_metadata?.sair_antes;
    if (typeof sairAntes === "number" && sessao.criada <= sairAntes) return null;
    return { id, email: u.email, nomeada: u.app_metadata?.admin === true, master: u.app_metadata?.master === true, trocarSenha: u.app_metadata?.trocar_senha === true, grupos: Array.isArray(u.app_metadata?.grupos) ? u.app_metadata.grupos.filter((g): g is string => typeof g === "string") : [], paginas: Array.isArray(u.app_metadata?.paginas) ? u.app_metadata.paginas.filter((g): g is string => typeof g === "string") : [] };
  } catch {
    return null;
  }
}
