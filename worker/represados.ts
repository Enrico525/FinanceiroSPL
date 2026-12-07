// Repasses represados no Supabase (tabela em supabase/represados.sql), via REST (PostgREST), sem biblioteca.
import type { PedidoApagar, PedidoGuardar, Represado } from "../shared/contrato";
import { ErroAlerta } from "./alerta";
import type { Ambiente } from "./ambiente";
import { criarPedidoApagar } from "./sessao";

export class ErroBanco extends Error {}

async function supabase(env: Ambiente, caminho: string, init: RequestInit = {}): Promise<Response> {
  if (!env.SUPABASE_URL || !env.SUPABASE_KEY) throw new ErroBanco();
  const resposta = await fetch(`${env.SUPABASE_URL}/rest/v1/${caminho}`, {
    ...init,
    // Só "apikey": as chaves novas (sb_secret_…) não são JWT e não vão no Authorization.
    headers: { apikey: env.SUPABASE_KEY, "Content-Type": "application/json", ...init.headers },
  });
  if (!resposta.ok) throw new ErroBanco();
  return resposta;
}

/**
 * Os represados guardados, os nomes dos proprietários que pedem para segurar o repasse e, em `grupos`,
 * nome → grupo de quem é partilhado (mesmo grupo = uma caixa só na página Represados).
 */
export async function listarRepresados(
  env: Ambiente,
): Promise<{ itens: Represado[]; nomes: string[]; grupos: Record<string, string> }> {
  const [itens, nomes] = await Promise.all([
    supabase(env, "represados?select=id,tipo,dados&order=id").then((r) => r.json() as Promise<Represado[]>),
    supabase(env, "represados_nomes?select=nome,grupo").then((r) => r.json() as Promise<{ nome: string; grupo: string | null }[]>),
  ]);
  const grupos = Object.fromEntries(nomes.flatMap((n) => (n.grupo ? [[n.nome, n.grupo]] : [])));
  return { itens, nomes: nomes.map((n) => n.nome), grupos };
}

export async function guardarRepresados(env: Ambiente, pedido: PedidoGuardar, usuario: string): Promise<void> {
  const linhas = [
    ...pedido.recibos.map((dados) => ({ tipo: "recibo", dados, guardado_por: usuario })),
    ...pedido.repasses.map((dados) => ({ tipo: "repasse", dados, guardado_por: usuario })),
  ];
  await supabase(env, "represados", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify(linhas) });
}

/** `usuario` vai no header X-Usuario: o gatilho do banco grava no log quem apagou (`represados_log.feito_por`). */
export async function apagarRepresados(env: Ambiente, { ids }: PedidoApagar, usuario: string): Promise<void> {
  await supabase(env, `represados?id=in.(${ids.join(",")})`, {
    method: "DELETE",
    headers: { Prefer: "return=minimal", "X-Usuario": usuario },
  });
}

/** Administrador: apaga todos os represados guardados (os nomes em `represados_nomes` ficam). */
export async function apagarTodosRepresados(env: Ambiente, usuario: string): Promise<void> {
  // PostgREST não aceita DELETE sem filtro; todo id é positivo.
  await supabase(env, "represados?id=gt.0", { method: "DELETE", headers: { Prefer: "return=minimal", "X-Usuario": usuario } });
}

/**
 * Depois de conferir uma caixa, a pessoa pede ao responsável para apagar: vai ao Telegram uma mensagem com os
 * contratos (sem nome nem valor) e um botão com o link assinado; no app, o principal ou um master confirma no pop-up.
 */
export async function pedirApagarRepresados(env: Ambiente, { ids }: PedidoApagar, usuario: string, origem: string): Promise<void> {
  if (!env.TELEGRAM_TOKEN || !env.TELEGRAM_CHAT_ID) throw new ErroAlerta();
  const linhas = (await (await supabase(env, `represados?id=in.(${ids.join(",")})&select=id,contrato:dados->>contrato`)).json()) as { id: number; contrato: string }[];
  if (!linhas.length) throw new ErroBanco();
  const contratos = [...new Set(linhas.map((l) => String(l.contrato).replace(/\D/g, "")))].filter(Boolean).sort((a, b) => Number(a) - Number(b));
  const token = await criarPedidoApagar({ ids: linhas.map((l) => l.id), contratos, por: usuario }, env);
  const texto = [
    "Pedido para apagar represados (conferência feita)",
    `Pedido por: ${usuario}`,
    `Contratos: ${contratos.join(", ") || "-"}`,
    `Documentos: ${linhas.length}`,
    "Abra o link (vale 7 dias) e confirme no app.",
  ].join("\n");
  const r = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_TOKEN}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: env.TELEGRAM_CHAT_ID,
      text: texto,
      link_preview_options: { is_disabled: true },
      // Fragmento (#): o token não vai em log de servidor; a tela lê e abre o pop-up.
      reply_markup: { inline_keyboard: [[{ text: "Abrir no app para apagar", url: `${origem}/#apagar=${token}` }]] },
    }),
  }).catch(() => {
    throw new ErroAlerta();
  });
  if (!r.ok) throw new ErroAlerta();
}
