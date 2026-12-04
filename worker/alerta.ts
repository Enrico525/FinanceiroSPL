// Alertas no Telegram: possível bug no app (automático) e "Avisar um problema" (manual).
// Texto puro (sem parse_mode): o conteúdo vem do PDF ou da usuária e não é confiável.
import { O_QUE, type CategoriaAlerta, type PedidoAlerta, type RespostaChat } from "../shared/contrato";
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

/** Id da mensagem no Telegram (para ligar as respostas ao chat), ou null se não veio. */
export async function enviarAlerta(env: Ambiente, pedido: PedidoAlerta, usuario: string): Promise<number | null> {
  if (!env.TELEGRAM_TOKEN || !env.TELEGRAM_CHAT_ID) throw new ErroAlerta();
  const r = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_TOKEN}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text: montarMensagem(pedido, usuario), link_preview_options: { is_disabled: true } }),
  }).catch(() => {
    throw new ErroAlerta();
  });
  if (!r.ok) throw new ErroAlerta();
  const id = await (r.json() as Promise<{ result?: { message_id?: unknown } }>).then((j) => (typeof j.result?.message_id === "number" ? j.result.message_id : null), () => null);
  if (pedido.tipo !== "manual" || !pedido.copia) return id;
  // Cópia sem dados pessoais (src/copia.ts) como arquivo JSON, para o responsável reproduzir o erro.
  const form = new FormData();
  form.append("chat_id", env.TELEGRAM_CHAT_ID);
  form.append("document", new Blob([JSON.stringify(pedido.copia, null, 2)], { type: "application/json" }), `contrato-${pedido.copia.contrato.replace(/[^0-9A-Za-z]/g, "")}.json`);
  const d = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_TOKEN}/sendDocument`, { method: "POST", body: form }).catch(() => {
    throw new ErroAlerta();
  });
  if (!d.ok) throw new ErroAlerta();
  return id;
}

/**
 * Respostas do responsável às mensagens `ids` desta pessoa. Nada fica guardado no app: lê as mensagens pendentes do
 * bot no próprio Telegram (getUpdates sem confirmar, então outras abas também as veem).
 * shortcut: o Telegram guarda as pendentes por 24 h e devolve até 100; com mais volume, trocar por webhook + Durable Object.
 */
export async function buscarRespostas(env: Ambiente, ids: number[], usuario: string): Promise<RespostaChat[]> {
  if (!env.TELEGRAM_TOKEN || !env.TELEGRAM_CHAT_ID) throw new ErroAlerta();
  const r = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_TOKEN}/getUpdates?allowed_updates=%5B%22message%22%5D`).catch(() => {
    throw new ErroAlerta();
  });
  if (!r.ok) throw new ErroAlerta();
  type Msg = { message_id?: unknown; date?: unknown; text?: unknown; chat?: { id?: unknown }; reply_to_message?: { message_id?: unknown; text?: unknown } };
  const { result } = (await r.json()) as { result?: { message?: Msg }[] };
  return (result ?? []).flatMap(({ message: m }) =>
    // Só do chat do responsável, respondendo a uma mensagem desta aba que é mesmo desta pessoa.
    m && String(m.chat?.id) === env.TELEGRAM_CHAT_ID && typeof m.text === "string" && typeof m.message_id === "number" &&
    ids.includes(m.reply_to_message?.message_id as number) && ehDe(m.reply_to_message?.text, usuario)
      ? [{ id: m.message_id, texto: m.text.slice(0, 4000), quando: Number(m.date) * 1000 }]
      : [],
  );
}
