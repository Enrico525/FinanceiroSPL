// Sessão em cookie HttpOnly com token assinado (HS256). Sem banco de dados:
// a validade vem da assinatura + expiração, e a autorização do Supabase Auth (worker/auth.ts).
import { jwtVerify, SignJWT } from "jose";
import type { Ambiente } from "./ambiente";

export const COOKIE_SESSAO = "__Host-sessao";
export const DURACAO_SESSAO_S = 8 * 60 * 60; // um expediente

type AmbienteSessao = Pick<Ambiente, "SESSION_SECRET">;

function chave(env: AmbienteSessao): Uint8Array {
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) throw new Error("SESSION_SECRET ausente ou curto");
  return new TextEncoder().encode(env.SESSION_SECRET);
}

export function criarSessao(usuario: string, env: AmbienteSessao, segundos = DURACAO_SESSAO_S): Promise<string> {
  return new SignJWT({ usuario })
    .setProtectedHeader({ alg: "HS256" })
    .setAudience("sessao")
    .setIssuedAt()
    .setExpirationTime(`${segundos}s`)
    .sign(chave(env));
}

/** Id da usuária e quando a sessão foi criada (segundos), se assinatura e validade conferem; senão null. */
export async function lerSessao(request: Request, env: AmbienteSessao): Promise<{ id: string; criada: number } | null> {
  const token = lerCookie(request, COOKIE_SESSAO);
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, chave(env), { audience: "sessao", algorithms: ["HS256"] });
    return typeof payload.usuario === "string" && typeof payload.iat === "number" ? { id: payload.usuario, criada: payload.iat } : null;
  } catch {
    return null;
  }
}

function lerCookie(request: Request, nome: string): string | null {
  for (const parte of (request.headers.get("Cookie") ?? "").split(";")) {
    const [k, ...v] = parte.trim().split("=");
    if (k === nome) return v.join("=");
  }
  return null;
}

/** __Host- exige Secure, Path=/ e nenhum Domain: o cookie fica preso a este endereço. */
export const cookieSessao = (valor: string, maxAge = DURACAO_SESSAO_S) =>
  `${COOKIE_SESSAO}=${valor}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Strict`;

export const apagarSessao = () => cookieSessao("", 0);

// Login em dois passos: depois da senha certa, um cookie curto guarda quem está esperando o código do e-mail.
export const COOKIE_CODIGO = "__Host-codigo";
export const DURACAO_CODIGO_S = 10 * 60;

export const criarPendente = (id: string, email: string, env: AmbienteSessao) =>
  new SignJWT({ usuario: id, email })
    .setProtectedHeader({ alg: "HS256" })
    .setAudience("codigo")
    .setIssuedAt()
    .setExpirationTime(`${DURACAO_CODIGO_S}s`)
    .sign(chave(env));

export async function lerPendente(request: Request, env: AmbienteSessao): Promise<{ id: string; email: string } | null> {
  const token = lerCookie(request, COOKIE_CODIGO);
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, chave(env), { audience: "codigo", algorithms: ["HS256"] });
    return typeof payload.usuario === "string" && typeof payload.email === "string" ? { id: payload.usuario, email: payload.email } : null;
  } catch {
    return null;
  }
}

export const cookieCodigo = (valor: string, maxAge = DURACAO_CODIGO_S) =>
  `${COOKIE_CODIGO}=${valor}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Strict`;

// "Confiar neste computador": depois do código certo, o mesmo computador pula o código (senha e captcha continuam).
export const COOKIE_CONFIAVEL = "__Host-confiavel";
export const DURACAO_CONFIAVEL_S = 30 * 24 * 60 * 60;

export const criarConfiavel = (id: string, env: AmbienteSessao) =>
  new SignJWT({ usuario: id })
    .setProtectedHeader({ alg: "HS256" })
    .setAudience("confiavel")
    .setIssuedAt()
    .setExpirationTime(`${DURACAO_CONFIAVEL_S}s`)
    .sign(chave(env));

/** Id de quem marcou este computador como confiável, ou null. */
export async function lerConfiavel(request: Request, env: AmbienteSessao): Promise<string | null> {
  const token = lerCookie(request, COOKIE_CONFIAVEL);
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, chave(env), { audience: "confiavel", algorithms: ["HS256"] });
    return typeof payload.usuario === "string" ? payload.usuario : null;
  } catch {
    return null;
  }
}

export const cookieConfiavel = (valor: string) =>
  `${COOKIE_CONFIAVEL}=${valor}; Path=/; Max-Age=${DURACAO_CONFIAVEL_S}; HttpOnly; Secure; SameSite=Strict`;

// Pedido de apagar represados (os ids que a tela pediu) ou a conferência do dia (`conferencia`): link no Telegram do
// responsável, assinado.
export const DURACAO_PEDIDO_APAGAR_S = 7 * 24 * 60 * 60;
export type PedidoDeApagar = { ids: number[]; contratos: string[]; por: string; conferencia?: true };

export const criarPedidoApagar = (pedido: PedidoDeApagar, env: AmbienteSessao, segundos = DURACAO_PEDIDO_APAGAR_S) =>
  new SignJWT(pedido).setProtectedHeader({ alg: "HS256" }).setAudience("apagar").setIssuedAt().setExpirationTime(`${segundos}s`).sign(chave(env));

export async function lerPedidoApagar(token: string, env: AmbienteSessao): Promise<PedidoDeApagar | null> {
  try {
    const { payload } = await jwtVerify(token, chave(env), { audience: "apagar", algorithms: ["HS256"] });
    const ids = payload.ids;
    const por = String(payload.por ?? "");
    if (payload.conferencia === true) return { ids: [], contratos: [], por, conferencia: true };
    return Array.isArray(ids) && ids.length && ids.every((i) => Number.isInteger(i) && i > 0)
      ? { ids: ids as number[], contratos: (payload.contratos as string[]) ?? [], por }
      : null;
  } catch {
    return null;
  }
}
