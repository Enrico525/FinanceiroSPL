// Alertas no Telegram: possível bug no app (automático) e "Avisar um problema" (manual).
// Texto puro (sem parse_mode): o conteúdo vem do PDF ou da usuária e não é confiável.
import { O_QUE, type CategoriaAlerta, type PedidoAlerta, type PedidoEncerrar, type RespostaChat, type Selado } from "../shared/contrato";
import type { Ambiente } from "./ambiente";

export class ErroAlerta extends Error {}

const MOTIVO: Record<CategoriaAlerta, string> = {
  extrato_perdido: "Bug na conferência: algum caminho do código descarta o extrato sem avisar, e ele não seria pago. Peça o PDF para reproduzir.",
  extrato_repetido: "Bug na conferência: o mesmo extrato entrou em dois lugares (ex.: na soma e em \"duas versões\"), e o total pode ficar a mais.",
  soma_nido:
    "Algum extrato do lote não veio nos PDFs, o NIDO soma algo que o app não lê, ou a leitura pegou um valor errado. Compare o lote no NIDO com a lista de repasses da soma.",
  leitura: "O layout do extrato pode ter mudado, ou o PDF é de um modelo antigo do NIDO.",
  inesperado: "Bug no código de leitura. Peça à pessoa um PDF de exemplo para reproduzir.",
  erro_tela: "Bug no código da tela (só o tipo do erro vem aqui). Pergunte à pessoa o que ela estava fazendo.",
};

const CHAT = "💬";
const AVISO = "📝 Problema avisado por";
const RESPONDA = "↩️ Responda a esta mensagem para a pessoa ver no app.";

/** A mensagem do bot é um chamado ou chat desta pessoa (o cabeçalho traz o e-mail dela). */
const ehDe = (texto: unknown, usuario: string) =>
  typeof texto === "string" && (texto.startsWith(`${AVISO} ${usuario} · `) || texto.startsWith(`${CHAT} ${usuario} · `));

const quando = () => new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });

/** Uma mensagem por pedido: no automático, os itens agrupados por categoria, com o provável motivo uma vez. */
export function montarMensagem(pedido: PedidoAlerta, usuario: string, agora = quando()): string {
  if (pedido.tipo === "chat") return [`${CHAT} ${usuario} · ${agora}`, "", pedido.texto, "", RESPONDA].join("\n");
  if (pedido.tipo === "manual")
    return [`${AVISO} ${usuario} · ${agora}`, ...(pedido.contrato ? [`Contrato: ${pedido.contrato}`] : []), "", pedido.texto,
      ...(pedido.copia ? ["", "📎 Cópia dos dados lidos do contrato no arquivo a seguir (sem nome, CPF nem conta; com valores)."] : []), "", RESPONDA].join("\n");
  const partes = [`⚠️ Possível erro no app · ${usuario} · ${agora}`];
  for (const categoria of [...new Set(pedido.itens.map((i) => i.categoria))]) {
    partes.push("", `${O_QUE[categoria]}:`);
    for (const i of pedido.itens.filter((x) => x.categoria === categoria)) {
      const onde = [i.contrato && `contrato ${i.contrato}`, i.extrato && `extrato ${i.extrato}`].filter(Boolean).join(", ");
      partes.push(`• ${[onde, i.detalhe].filter(Boolean).join(": ") || "(sem detalhe)"}`);
    }
    partes.push(`Provável motivo: ${MOTIVO[categoria]}`);
  }
  // Limite do Telegram: 4096 caracteres.
  return partes.join("\n").slice(0, 4000);
}

/**
 * Assinatura das mensagens de uma conversa (HMAC com o SESSION_SECRET, ligada ao e-mail): só quem recebeu o selo
 * consegue pedir para apagá-las no Telegram, e nunca as de outra pessoa.
 */
const chave = (env: Ambiente) =>
  crypto.subtle.importKey("raw", new TextEncoder().encode(env.SESSION_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
const daAssinatura = (ids: number[], usuario: string) => new TextEncoder().encode(`chat:${usuario}:${ids.join(",")}`);
export async function selar(env: Ambiente, ids: number[], usuario: string): Promise<Selado> {
  const assinatura = new Uint8Array(await crypto.subtle.sign("HMAC", await chave(env), daAssinatura(ids, usuario)));
  return { ids, selo: btoa(String.fromCharCode(...assinatura)) };
}
async function seloValido(env: Ambiente, { ids, selo }: Selado, usuario: string): Promise<boolean> {
  try {
    const bytes = Uint8Array.from(atob(selo), (c) => c.charCodeAt(0));
    return await crypto.subtle.verify("HMAC", await chave(env), bytes, daAssinatura(ids, usuario));
  } catch {
    return false;
  }
}

const idDa = (r: Response) =>
  (r.json() as Promise<{ result?: { message_id?: unknown } }>).then((j) => (typeof j.result?.message_id === "number" ? j.result.message_id : null), () => null);

/** Manda ao Telegram; devolve o id da mensagem (liga as respostas ao chat) e o selo das mensagens enviadas. */
export async function enviarAlerta(env: Ambiente, pedido: PedidoAlerta, usuario: string): Promise<{ mensagem: number | null; selado: Selado | null }> {
  if (!env.TELEGRAM_TOKEN || !env.TELEGRAM_CHAT_ID) throw new ErroAlerta();
  const r = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_TOKEN}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text: montarMensagem(pedido, usuario), link_preview_options: { is_disabled: true } }),
  }).catch(() => {
    throw new ErroAlerta();
  });
  if (!r.ok) throw new ErroAlerta();
  const id = await idDa(r);
  const ids = id ? [id] : [];
  if (pedido.tipo === "manual" && pedido.copia) {
    // Cópia sem dados pessoais (src/copia.ts) como arquivo JSON, para o responsável reproduzir o erro.
    const form = new FormData();
    form.append("chat_id", env.TELEGRAM_CHAT_ID);
    form.append("document", new Blob([JSON.stringify(pedido.copia, null, 2)], { type: "application/json" }), `contrato-${pedido.copia.contrato.replace(/[^0-9A-Za-z]/g, "")}.json`);
    // A mensagem já foi: arquivo que falha não pode perder o id dela (é ele que liga a resposta ao chat).
    const d = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_TOKEN}/sendDocument`, { method: "POST", body: form }).catch(() => null);
    if (!d?.ok) console.error(JSON.stringify({ evento: "erro_telegram", codigo: "falha_copia" }));
    const doc = d?.ok ? await idDa(d) : null;
    if (doc) ids.push(doc);
  }
  return { mensagem: id, selado: ids.length ? await selar(env, ids, usuario) : null };
}

/** "/fechar" (ou "fechar") respondido em cima de uma mensagem do chamado encerra a conversa. */
const ehFechar = (texto: string) => /^\/?fechar(@\w+)?$/i.test(texto.trim());

type ArquivoTelegram = { file_id: string; mime_type?: string };
export type MensagemTelegram = { message_id: number; date?: unknown; text?: unknown; caption?: unknown; photo?: ArquivoTelegram[]; voice?: ArquivoTelegram; audio?: ArquivoTelegram; document?: ArquivoTelegram; chat?: { id?: unknown }; reply_to_message?: { message_id?: unknown; text?: unknown } };

/** Mensagens pendentes no bot, só do chat do responsável (getUpdates sem confirmar: outros leitores também as veem). */
export async function mensagensPendentes(env: Ambiente): Promise<MensagemTelegram[]> {
  if (!env.TELEGRAM_TOKEN || !env.TELEGRAM_CHAT_ID) throw new ErroAlerta();
  // Com prazo: o /api/eu passa por aqui, e Telegram travado não pode segurar a entrada no app.
  const r = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_TOKEN}/getUpdates?allowed_updates=%5B%22message%22%5D`, { signal: AbortSignal.timeout(4000) }).catch(() => {
    throw new ErroAlerta();
  });
  if (!r.ok) throw new ErroAlerta();
  const { result } = (await r.json()) as { result?: { message?: MensagemTelegram }[] };
  return (result ?? []).flatMap(({ message: m }) => (m && String(m.chat?.id) === env.TELEGRAM_CHAT_ID && typeof m.message_id === "number" ? [m] : []));
}

/** A foto (na maior resolução) ou o áudio de uma mensagem do Telegram, ou null. */
export function arquivoDa(m: MensagemTelegram): { id: string; tipo: "imagem" | "audio" } | null {
  const imagem = m.photo?.at(-1) ?? (/^image\/(png|jpeg|webp)$/.test(m.document?.mime_type ?? "") ? m.document : undefined);
  if (imagem) return { id: imagem.file_id, tipo: "imagem" };
  const audio = m.voice ?? m.audio ?? (m.document?.mime_type?.startsWith("audio/") ? m.document : undefined);
  return audio ? { id: audio.file_id, tipo: "audio" } : null;
}

/** Tipo pelo começo do arquivo (nunca pelo nome ou pelo que o navegador diz); null = não é imagem nem áudio aceito. */
export function tipoDoArquivo(b: Uint8Array): { mime: string; ext: string; tipo: "imagem" | "audio" } | null {
  const ascii = (de: number, ate: number) => String.fromCharCode(...b.subarray(de, ate));
  if (ascii(0, 4) === "\x89PNG") return { mime: "image/png", ext: "png", tipo: "imagem" };
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { mime: "image/jpeg", ext: "jpg", tipo: "imagem" };
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return { mime: "image/webp", ext: "webp", tipo: "imagem" };
  if (ascii(0, 4) === "OggS") return { mime: "audio/ogg", ext: "ogg", tipo: "audio" };
  if (ascii(0, 4) === "\x1aE\xdf\xa3") return { mime: "audio/webm", ext: "webm", tipo: "audio" };
  // HEIC e AVIF também são "ftyp", mas são imagens que nem todo navegador abre.
  if (ascii(4, 8) === "ftyp" && !/^(he|mif|msf|avi)/.test(ascii(8, 12))) return { mime: "audio/mp4", ext: "m4a", tipo: "audio" };
  if (ascii(0, 3) === "ID3" || (b[0] === 0xff && (b[1] & 0xe6) === 0xe2)) return { mime: "audio/mpeg", ext: "mp3", tipo: "audio" };
  return null;
}

/** Manda uma imagem ou um áudio ao Telegram, onde o arquivo fica; devolve os ids da mensagem e do arquivo. */
export async function mandarArquivo(env: Ambiente, bytes: Uint8Array<ArrayBuffer>, a: NonNullable<ReturnType<typeof tipoDoArquivo>>, de: string, para?: string): Promise<{ mensagem: number; arquivo: string }> {
  if (!env.TELEGRAM_TOKEN || !env.TELEGRAM_CHAT_ID) throw new ErroAlerta();
  const legenda = para ? `📎 ${de} respondeu a ${para} · ${quando()}` : `${CHAT} ${de} · ${quando()}\n\n${RESPONDA}`;
  const mandar = async (metodo: string, campo: string) => {
    const form = new FormData();
    form.append("chat_id", env.TELEGRAM_CHAT_ID!);
    form.append("caption", legenda);
    if (campo === "document") form.append("disable_content_type_detection", "true"); // senão o Telegram pode transformar em vídeo
    form.append(campo, new Blob([bytes], { type: a.mime }), `${a.tipo}.${a.ext}`);
    const r = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_TOKEN}/${metodo}`, { method: "POST", body: form }).catch(() => {
      throw new ErroAlerta();
    });
    return r.ok ? ((await r.json()) as { result: MensagemTelegram }).result : null;
  };
  // Formato ou proporção que o Telegram não aceita como foto ou mensagem de voz (ex.: webm do Chrome) vai como documento.
  const m = (a.ext === "webm" ? null : await (a.tipo === "imagem" ? mandar("sendPhoto", "photo") : mandar("sendVoice", "voice"))) ?? (await mandar("sendDocument", "document"));
  const arquivo = m && (m.photo?.at(-1) ?? m.voice ?? m.audio ?? m.document)?.file_id;
  if (!m || !arquivo) throw new ErroAlerta();
  return { mensagem: m.message_id, arquivo };
}

/** Busca no Telegram um arquivo já enviado (até 20 MB); null se não está mais lá. */
export async function baixarArquivo(env: Ambiente, id: string): Promise<Uint8Array<ArrayBuffer> | null> {
  if (!env.TELEGRAM_TOKEN) throw new ErroAlerta();
  const buscar = (caminho: string) =>
    fetch(`https://api.telegram.org/${caminho}`).catch(() => {
      throw new ErroAlerta();
    });
  const r = await buscar(`bot${env.TELEGRAM_TOKEN}/getFile?file_id=${encodeURIComponent(id)}`);
  const caminho = r.ok ? ((await r.json()) as { result?: { file_path?: string } }).result?.file_path : null;
  if (!caminho) return null;
  const arquivo = await buscar(`file/bot${env.TELEGRAM_TOKEN}/${caminho}`);
  return arquivo.ok ? new Uint8Array(await arquivo.arrayBuffer()) : null;
}

/**
 * Respostas do responsável às mensagens `ids` desta pessoa, e se ele fechou o chamado. Nada fica guardado no app: lê
 * as mensagens pendentes do bot no próprio Telegram (getUpdates sem confirmar, então outras abas também as veem).
 * shortcut: o Telegram guarda as pendentes por 24 h e devolve até 100; com mais volume, trocar por webhook + Durable Object.
 */
export async function buscarRespostas(env: Ambiente, ids: number[], usuario: string): Promise<{ respostas: RespostaChat[]; fechado: Selado | null }> {
  // Respondendo a uma mensagem desta aba que é mesmo desta pessoa.
  const daConversa = (await mensagensPendentes(env)).flatMap((m) =>
    typeof m.text === "string" && ids.includes(m.reply_to_message?.message_id as number) && ehDe(m.reply_to_message?.text, usuario)
      ? [{ id: m.message_id, texto: m.text.slice(0, 4000), quando: Number(m.date) * 1000 }]
      : [],
  );
  const fechar = daConversa.filter((m) => ehFechar(m.texto)).map((m) => m.id);
  return {
    respostas: await Promise.all(daConversa.filter((m) => !ehFechar(m.texto)).map(async (m) => ({ ...m, selado: await selar(env, [m.id], usuario) }))),
    fechado: fechar.length ? await selar(env, fechar, usuario) : null,
  };
}

/** Encerra o chamado: apaga no Telegram as mensagens seladas desta pessoa e, se foi ela, avisa o responsável. */
export async function encerrarChamado(env: Ambiente, { grupos, avisar }: PedidoEncerrar, usuario: string): Promise<void> {
  if (!env.TELEGRAM_TOKEN || !env.TELEGRAM_CHAT_ID) throw new ErroAlerta();
  const validos = await Promise.all(grupos.map((g) => seloValido(env, g, usuario)));
  if (validos.includes(false)) throw new ErroSelo();
  const ids = [...new Set(grupos.flatMap((g) => g.ids))];
  for (let i = 0; i < ids.length; i += 100) {
    // Mensagem com mais de 48 h o Telegram não apaga; o resto sai mesmo assim.
    await fetch(`https://api.telegram.org/bot${env.TELEGRAM_TOKEN}/deleteMessages`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, message_ids: ids.slice(i, i + 100) }),
    }).catch(() => {
      throw new ErroAlerta();
    });
  }
  if (avisar)
    await fetch(`https://api.telegram.org/bot${env.TELEGRAM_TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text: `✅ ${usuario} encerrou o chamado. A conversa foi apagada.` }),
    }).catch(() => undefined);
}

export class ErroSelo extends Error {}
