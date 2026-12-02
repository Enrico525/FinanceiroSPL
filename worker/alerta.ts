// Alertas no Telegram: possível bug no app (automático) e "Avisar um problema" (manual).
// Texto puro (sem parse_mode): o conteúdo vem do PDF ou da usuária e não é confiável.
import { O_QUE, type CategoriaAlerta, type PedidoAlerta } from "../shared/contrato";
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

const quando = () => new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });

/** Uma mensagem por pedido: no automático, os itens agrupados por categoria, com o provável motivo uma vez. */
export function montarMensagem(pedido: PedidoAlerta, usuario: string, agora = quando()): string {
  if (pedido.tipo === "manual")
    return [`📝 Problema avisado por ${usuario} · ${agora}`, ...(pedido.contrato ? [`Contrato: ${pedido.contrato}`] : []), "", pedido.texto,
      ...(pedido.copia ? ["", "📎 Cópia dos dados lidos do contrato no arquivo a seguir (sem nome, CPF nem conta; com valores)."] : [])].join("\n");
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
  if (pedido.tipo !== "manual" || !pedido.copia) return;
  // Cópia sem dados pessoais (src/copia.ts) como arquivo JSON, para o responsável reproduzir o erro.
  const form = new FormData();
  form.append("chat_id", env.TELEGRAM_CHAT_ID);
  form.append("document", new Blob([JSON.stringify(pedido.copia, null, 2)], { type: "application/json" }), `contrato-${pedido.copia.contrato.replace(/[^0-9A-Za-z]/g, "")}.json`);
  const d = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_TOKEN}/sendDocument`, { method: "POST", body: form }).catch(() => {
    throw new ErroAlerta();
  });
  if (!d.ok) throw new ErroAlerta();
}
