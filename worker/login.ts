import type { Ambiente } from "./ambiente";
import { cookieCodigo, cookieConfiavel, cookieSessao, criarConfiavel, criarPendente, criarSessao, lerConfiavel, lerPendente } from "./sessao";
import { erro, json } from "./resposta";

type AmbienteSupabase = Pick<Ambiente, "SUPABASE_URL" | "SUPABASE_KEY">;

/** Chamada ao Supabase Auth com a chave secreta (só no header apikey: a chave nova não é JWT). */
export const supabaseAuth = (env: AmbienteSupabase, caminho: string, init: RequestInit = {}) =>
  fetch(`${env.SUPABASE_URL}/auth/v1/${caminho}`, {
    ...init,
    headers: { apikey: env.SUPABASE_KEY, "Content-Type": "application/json", ...init.headers },
  });

/** Captcha do login (Cloudflare Turnstile). Sem Secret ou sem resposta da Cloudflare = recusado. */
async function captchaValido(env: Ambiente, token: string, ip: string | null): Promise<boolean> {
  if (!env.TURNSTILE_SECRET || !token) return false;
  try {
    const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ secret: env.TURNSTILE_SECRET, response: token, ...(ip && { remoteip: ip }) }),
    });
    return r.ok && ((await r.json()) as { success?: unknown }).success === true;
  } catch {
    return false;
  }
}

/** POST /auth/entrar { email, senha, captcha } → confere o captcha e, no Supabase Auth, a senha; cria a sessão. Mensagem igual para e-mail ou senha errados. */
export async function entrar(request: Request, env: Ambiente): Promise<Response> {
  let corpo: { email?: unknown; senha?: unknown; captcha?: unknown };
  try {
    corpo = await request.json();
  } catch {
    return erro("requisicao_invalida");
  }
  const email = String(corpo?.email ?? "").trim().toLowerCase().slice(0, 200);
  const senha = String(corpo?.senha ?? "").slice(0, 200);
  if (!email || !senha) return erro("credenciais_invalidas");

  // Limite também por e-mail: impede tentar muitas senhas contra a mesma pessoa a partir de vários IPs.
  if (!(await env.LIMITADOR.limit({ key: `login:${email}` })).success) return erro("limite_requisicoes");
  if (!(await captchaValido(env, String(corpo?.captcha ?? "").slice(0, 2048), request.headers.get("CF-Connecting-IP")))) return erro("captcha_invalido");
  if (!env.SUPABASE_URL || !env.SUPABASE_KEY) return erro("falha_banco");

  const r = await supabaseAuth(env, "token?grant_type=password", { method: "POST", body: JSON.stringify({ email, password: senha }) });
  // 400 = e-mail/senha errados (ou e-mail não confirmado); o resto é falha do Supabase.
  if (r.status === 400) return erro("credenciais_invalidas");
  if (r.status === 429) return erro("limite_requisicoes");
  if (!r.ok) return erro("falha_banco");
  const { user } = (await r.json()) as { user?: { id?: unknown; email?: unknown } };
  if (typeof user?.id !== "string") return erro("falha_banco");

  const emailDela = typeof user.email === "string" ? user.email : email;

  // Segundo passo (CODIGO_EMAIL = "ligado"): o Supabase manda um código para o e-mail cadastrado e a sessão só sai com ele.
  // Computador marcado como confiável por esta mesma pessoa pula o código.
  if (env.CODIGO_EMAIL === "ligado" && (await lerConfiavel(request, env)) !== user.id) {
    const envio = await supabaseAuth(env, "otp", { method: "POST", body: JSON.stringify({ email: emailDela, create_user: false }) });
    if (envio.status === 429) return erro("limite_requisicoes");
    if (!envio.ok) return erro("falha_email");
    return json({ codigo: true }, 200, { "Set-Cookie": cookieCodigo(await criarPendente(user.id, emailDela, env)) });
  }

  // A sessão do Supabase é descartada: o app usa o próprio cookie, com o id da usuária.
  const token = await criarSessao(user.id, env);
  return json({ usuario: emailDela }, 200, { "Set-Cookie": cookieSessao(token) });
}

/** POST /auth/codigo { codigo } → confere no Supabase o código enviado por e-mail e cria a sessão. */
export async function confirmarCodigo(request: Request, env: Ambiente): Promise<Response> {
  const pendente = await lerPendente(request, env);
  if (!pendente) return erro("codigo_invalido");
  let corpo: { codigo?: unknown; confiar?: unknown };
  try {
    corpo = await request.json();
  } catch {
    return erro("requisicao_invalida");
  }
  const codigo = String(corpo?.codigo ?? "").replace(/\s/g, "");
  if (!/^\d{6,10}$/.test(codigo)) return erro("codigo_invalido");
  // Poucas tentativas por pessoa: o código tem só 6 dígitos.
  if (!(await env.LIMITADOR.limit({ key: `codigo:${pendente.email}` })).success) return erro("limite_requisicoes");

  const r = await supabaseAuth(env, "verify", { method: "POST", body: JSON.stringify({ type: "email", email: pendente.email, token: codigo }) });
  if (r.status === 429) return erro("limite_requisicoes");
  if (r.status >= 400 && r.status < 500) return erro("codigo_invalido");
  if (!r.ok) return erro("falha_banco");
  const { user } = (await r.json()) as { user?: { id?: unknown } };
  if (user?.id !== pendente.id) return erro("codigo_invalido");

  const resposta = json({ usuario: pendente.email }, 200, { "Set-Cookie": cookieSessao(await criarSessao(pendente.id, env)) });
  resposta.headers.append("Set-Cookie", cookieCodigo("", 0));
  if (corpo.confiar === true) resposta.headers.append("Set-Cookie", cookieConfiavel(await criarConfiavel(pendente.id, env)));
  return resposta;
}
