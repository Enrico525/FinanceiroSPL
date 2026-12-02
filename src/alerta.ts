// Alerta automático no Telegram (possível bug no app): cada item vai uma vez por conferência e também aparece na tela
// (quadro "Possível erro no app"), com o resultado do envio.
import { useSyncExternalStore } from "react";
import type { ItemAlerta } from "../shared/contrato";
import { enviarAlerta } from "./api";

/** `avisado`: null enquanto envia; false se o envio falhou. */
export type Aviso = ItemAlerta & { avisado: boolean | null };

const enviados = new Set<string>();
let avisos: Aviso[] = [];
const ouvintes = new Set<() => void>();
const mudar = (novo: Aviso[]) => {
  avisos = novo;
  ouvintes.forEach((f) => f());
};

export function alertar(itens: ItemAlerta[]) {
  const chave = (i: ItemAlerta) => JSON.stringify(i);
  const novos = itens.filter((i) => !enviados.has(chave(i))).slice(0, 30);
  if (!novos.length) return;
  novos.forEach((i) => enviados.add(chave(i)));
  const lote = novos.map((i) => ({ ...i, avisado: null }));
  mudar([...avisos, ...lote]);
  // Falha no envio não atrapalha a conferência: a tela mostra que não deu para avisar.
  const marcar = (avisado: boolean) => mudar(avisos.map((a) => (lote.includes(a as (typeof lote)[number]) ? { ...a, avisado } : a)));
  enviarAlerta({ tipo: "automatico", itens: novos }).then(() => marcar(true), () => marcar(false));
}

/** Nova conferência: o quadro some e o mesmo problema pode ser avisado de novo. */
export function esquecerAlertas() {
  enviados.clear();
  mudar([]);
}

export const useAvisos = () =>
  useSyncExternalStore(
    (f) => {
      ouvintes.add(f);
      return () => ouvintes.delete(f);
    },
    () => avisos,
  );
