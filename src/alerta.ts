// Alerta automático no Telegram (possível bug no app): cada item vai uma vez por conferência.
import type { ItemAlerta } from "../shared/contrato";
import { enviarAlerta } from "./api";

const enviados = new Set<string>();

export function alertar(itens: ItemAlerta[]) {
  const chave = (i: ItemAlerta) => JSON.stringify(i);
  const novos = itens.filter((i) => !enviados.has(chave(i))).slice(0, 30);
  if (!novos.length) return;
  novos.forEach((i) => enviados.add(chave(i)));
  // Falha no envio não atrapalha a conferência; a próxima vez tenta de novo.
  enviarAlerta({ tipo: "automatico", itens: novos }).catch(() => novos.forEach((i) => enviados.delete(chave(i))));
}

/** Nova conferência: o mesmo problema pode ser avisado de novo. */
export const esquecerAlertas = () => enviados.clear();
