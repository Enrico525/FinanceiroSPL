// Alertas no Telegram: possível erro nas regras (automático) e "Avisar um problema" (manual).
// Texto puro (sem parse_mode): o conteúdo vem do PDF ou da usuária e não é confiável.
import type { CategoriaAlerta, PedidoAlerta } from "../shared/contrato";
import type { Ambiente } from "./ambiente";

export class ErroAlerta extends Error {}

const O_QUE: Record<CategoriaAlerta, string> = {
  taxa_adm: "Taxa ADM do NIDO diferente da conta do app",
  sem_taxa_adm: "Extrato com aluguel e sem linha de taxa ADM",
  partes: "Partes dos proprietários não batem com o total ou o percentual",
  liquido: "Valor pago/a repassar diferente da soma das linhas do extrato",
  situacao: "Situação do contrato que nenhuma regra prevê",
  leitura: "PDF recusado: a contagem de extratos não bateu com a leitura",
  inesperado: "O app deu erro ao ler um PDF",
};

const MOTIVO: Record<CategoriaAlerta, string> = {
  taxa_adm:
    "Quase sempre é uma linha que o app põe ou tira da base da taxa sem dever (item de condomínio com nome de aluguel, cobrança nova como \"Aluguel Diferido\"). Também pode ser um acerto feito à mão no NIDO.",
  sem_taxa_adm:
    "O NIDO pode estar usando um nome novo para a linha da taxa (já foi assim com \"Taxa Adm\"), ou o contrato não cobra taxa por acordo.",
  partes:
    "O NIDO faz essa conta sozinho, então o mais provável é a leitura do PDF ter pegado um valor ou percentual errado (layout mudou) ou confundido duas linhas parecidas.",
  liquido: "Alguma linha do extrato não foi lida ou foi lida com valor errado: o layout do NIDO pode ter mudado.",
  situacao: "O NIDO tem uma situação nova. Falta definir com o financeiro como conferir.",
  leitura: "O layout do extrato pode ter mudado, ou o PDF é de um modelo antigo do NIDO.",
  inesperado: "Bug no código de leitura. Peça à pessoa um PDF de exemplo para reproduzir.",
};

const quando = () => new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });

/** Uma mensagem por pedido: no automático, os itens agrupados por categoria, com o provável motivo uma vez. */
export function montarMensagem(pedido: PedidoAlerta, usuario: string, agora = quando()): string {
  if (pedido.tipo === "manual")
    return [`📝 Problema avisado por ${usuario} · ${agora}`, ...(pedido.contrato ? [`Contrato: ${pedido.contrato}`] : []), "", pedido.texto].join("\n");
  const partes = [`⚠️ Possível erro nas regras · ${usuario} · ${agora}`];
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
