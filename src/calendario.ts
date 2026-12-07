// Calendário de contas: em que dia cada conta cai em cada mês. Datas "AAAA-MM-DD", meses "AAAA-MM".
import type { Conta } from "../shared/contrato";

export type Ocorrencia = { conta: Conta; mes: string; data: string; valor: number; paga: boolean };

const doisDigitos = (n: number) => String(n).padStart(2, "0");
export const proximoMes = (mes: string, passo = 1) => {
  const [a, m] = mes.split("-").map(Number);
  const d = new Date(Date.UTC(a, m - 1 + passo, 1));
  return `${d.getUTCFullYear()}-${doisDigitos(d.getUTCMonth() + 1)}`;
};
export const diasNoMes = (mes: string) => {
  const [a, m] = mes.split("-").map(Number);
  return new Date(Date.UTC(a, m, 0)).getUTCDate();
};
/** Hoje no fuso do computador, "AAAA-MM-DD". */
export const hoje = () => new Date().toLocaleDateString("sv-SE");
export const somarDia = (data: string) => new Date(Date.parse(`${data}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/** Contas do mês. A mensal cai no mesmo dia todo mês desde o vencimento (dia 31 vira o último dia em mês curto). */
export function ocorrenciasDoMes(contas: Conta[], mes: string): Ocorrencia[] {
  return contas
    .flatMap((conta) => {
      const inicio = conta.vencimento.slice(0, 7);
      if (conta.mensal ? mes < inicio : mes !== inicio) return [];
      const dia = Math.min(Number(conta.vencimento.slice(8)), diasNoMes(mes));
      const doMes = conta.meses[mes] ?? {};
      return [{ conta, mes, data: `${mes}-${doisDigitos(dia)}`, valor: doMes.valor ?? conta.valor, paga: !!doMes.paga }];
    })
    .sort((a, b) => a.data.localeCompare(b.data) || a.conta.nome.localeCompare(b.conta.nome));
}

/** Não pagas: vencidas (antes de `dia`) e as que vencem em `dia` ou no dia seguinte. */
export function pendencias(contas: Conta[], dia: string): { vencidas: Ocorrencia[]; proximas: Ocorrencia[] } {
  const amanha = somarDia(dia);
  const abertas: Ocorrencia[] = [];
  if (contas.length) {
    const ultimo = amanha.slice(0, 7);
    for (let mes = contas.map((c) => c.vencimento.slice(0, 7)).sort()[0]; mes <= ultimo; mes = proximoMes(mes))
      abertas.push(...ocorrenciasDoMes(contas, mes).filter((o) => !o.paga && o.data <= amanha));
  }
  return { vencidas: abertas.filter((o) => o.data < dia), proximas: abertas.filter((o) => o.data >= dia) };
}

/** Grava o valor e/ou o "paga" de um mês na conta (valor igual ao padrão não é guardado). */
export function mudarMes(conta: Conta, mes: string, mudanca: { valor?: number; paga?: boolean }): Conta {
  const novo = { ...conta.meses[mes], ...mudanca };
  if (novo.valor === conta.valor) delete novo.valor;
  if (!novo.paga) delete novo.paga;
  const meses = { ...conta.meses };
  if (Object.keys(novo).length) meses[mes] = novo;
  else delete meses[mes];
  return { ...conta, meses };
}
