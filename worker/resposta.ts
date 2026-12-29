import type { CodigoErro } from "../shared/contrato";

const STATUS: Record<CodigoErro, number> = {
  nao_autenticado: 401,
  credenciais_invalidas: 401,
  requisicao_invalida: 400,
  texto_muito_extenso: 413,
  limite_requisicoes: 429,
  falha_banco: 502,
  conferencia_mudou: 409,
  usuaria_recusada: 422,
  nome_repetido: 409,
  sem_permissao: 403,
  captcha_invalido: 403,
  codigo_invalido: 401,
  falha_email: 502,
  falha_alerta: 502,
  arquivo_recusado: 415,
  interno: 500,
};

export function json(corpo: unknown, status = 200, extras: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(corpo), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
      "Referrer-Policy": "no-referrer",
      ...extras,
    },
  });
}

export const erro = (codigo: CodigoErro) => json({ erro: codigo }, STATUS[codigo]);

/** CSRF: só aceita JSON (ou o `tipo` pedido) enviado pelo próprio app (mesma origem + header customizado). */
export const requisicaoDoApp = (request: Request, url: URL, tipo = "application/json") =>
  request.headers.get("Origin") === url.origin &&
  request.headers.get("X-Requested-With") === "plataforma-financeira" &&
  !!request.headers.get("Content-Type")?.startsWith(tipo);

/** Imagem ou áudio do chat, sem cache; atende "Range" (o Safari só toca áudio em partes). */
export function respostaArquivo(request: Request, bytes: Uint8Array<ArrayBuffer>, mime: string): Response {
  const headers: Record<string, string> = {
    "Content-Type": mime,
    "Cache-Control": "no-store",
    "Accept-Ranges": "bytes",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
    "Referrer-Policy": "no-referrer",
  };
  const faixa = request.headers.get("Range")?.match(/^bytes=(\d+)-(\d*)$/);
  const de = Number(faixa?.[1]);
  if (!faixa || de >= bytes.length) return new Response(bytes, { headers });
  const ate = Math.min(faixa[2] ? Number(faixa[2]) : Infinity, bytes.length - 1);
  return new Response(bytes.slice(de, ate + 1), { status: 206, headers: { ...headers, "Content-Range": `bytes ${de}-${ate}/${bytes.length}` } });
}
