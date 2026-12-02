// Alertas no Telegram: possível bug no app (automático) e "Avisar um problema" (manual).
// Texto puro (sem parse_mode): o conteúdo vem do PDF ou da usuária e não é confiável.
import type { CategoriaAlerta, PedidoAlerta } from "../shared/contrato";
import type { Ambiente } from "./ambiente";

export class ErroAlerta extends Error {}

const O_QUE: Record<CategoriaAlerta, string> = {
  extrato_perdido: "Extrato lido que não ficou na soma nem em nenhum quadro de fora da soma",
  extrato_repetido: "Extrato contado em mais de um lugar",
  soma_nido: "Total do lote no NIDO diferente da soma do app, sem nada que explique",
  leitura: "PDF recusado: a contagem de extratos não bateu com a leitura",
  inesperado: "O app deu erro ao ler um PDF",
  erro_tela: "Erro inesperado na tela do app",
};

const MOTIVO: Record<CategoriaAlerta, string> = {
  extrato_perdido: "Bug na conferência: algum caminho do código descarta o extrato sem avisar, e ele não seria pago. Peça o PDF para reproduzir.",
  extrato_repetido: "Bug na conferência: o mesmo extrato entrou em dois lugares (ex.: na soma e em \"duas versões\"), e o total pode ficar a mais.",
  soma_nido:
    "Algum extrato do lote não veio nos PDFs, o NIDO soma algo que o app não lê, ou a leitura pegou um valor errado. Compare o lote no NIDO com a lista de repasses da soma.",
  leitura: "O layout do extrato pode ter mudado, ou o PDF é de um modelo antigo do NIDO.",
  inesperado: "Bug no código de leitura. Peça à pessoa um PDF de exemplo para reproduzir.",
  erro_tela: "Bug no código da tela (só o tipo do erro vem aqui). Pergunte à pessoa o que ela estava fazendo.",
};

const quando = () => new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });

/** Uma mensagem por pedido: no automático, os itens agrupados por categoria, com o provável motivo uma vez. */
export function montarMensagem(pedido: PedidoAlerta, usuario: string, agora = quando()): string {
  if (pedido.tipo === "manual")
    return [`📝 Problema avisado por ${usuario} · ${agora}`, ...(pedido.contrato ? [`Contrato: ${pedido.contrato}`] : []), "", pedido.texto].join("\n");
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

export async function enviarAlerta(env: Ambiente, pedido: PedidoAlerta, usuario: string): Promise<void> {
  if (!env.TELEGRAM_TOKEN || !env.TELEGRAM_CHAT_ID) throw new ErroAlerta();
  const r = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_TOKEN}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text: montarMensagem(pedido, usuario), link_preview_options: { is_disabled: true } }),
  }).catch(() => {
    throw new ErroAlerta();
  });
  if (!r.ok) throw new ErroAlerta();
}
