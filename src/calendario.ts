// Calendário de contas: em que dia cada conta cai em cada mês. Datas "AAAA-MM-DD", meses "AAAA-MM".
import type { Conta } from "../shared/contrato";

/** `valor` null: mês seguinte de conta mensal ainda sem o valor (a pessoa informa a cada mês). */
export type Ocorrencia = { conta: Conta; mes: string; data: string; valor: number | null; paga: boolean };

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
/** Soma dos valores (mês sem valor conta zero). */
export const somar = (l: Ocorrencia[]) => l.reduce((s, o) => s + (o.valor ?? 0), 0);
export const somarDia = (data: string) => new Date(Date.parse(`${data}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/**
 * Contas do mês. A mensal cai no mesmo dia todo mês desde o vencimento (dia 31 vira o último dia em mês curto); o valor
 * da conta vale só para o primeiro mês e, nos seguintes, começa vazio até a pessoa informar (pedido do usuário).
 */
export function ocorrenciasDoMes(contas: Conta[], mes: string): Ocorrencia[] {
  return contas
    .flatMap((conta) => {
      const inicio = conta.vencimento.slice(0, 7);
      if (conta.mensal ? mes < inicio : mes !== inicio) return [];
      const doMes = conta.meses[mes] ?? {};
      const dia = Math.min(doMes.dia ?? Number(conta.vencimento.slice(8)), diasNoMes(mes));
      return [{ conta, mes, data: `${mes}-${doisDigitos(dia)}`, valor: doMes.valor ?? (mes === inicio ? conta.valor : null), paga: !!doMes.paga }];
    })
    .sort((a, b) => a.data.localeCompare(b.data) || a.conta.nome.localeCompare(b.conta.nome));
}

/** Não pagas: vencidas (antes de `dia`), as que vencem em `dia` ou no dia seguinte e as do mês ainda sem valor. */
export function pendencias(contas: Conta[], dia: string): { vencidas: Ocorrencia[]; proximas: Ocorrencia[]; semValor: Ocorrencia[] } {
  const amanha = somarDia(dia);
  const abertas: Ocorrencia[] = [];
  if (contas.length) {
    const ultimo = amanha.slice(0, 7);
    for (let mes = contas.map((c) => c.vencimento.slice(0, 7)).sort()[0]; mes <= ultimo; mes = proximoMes(mes))
      abertas.push(...ocorrenciasDoMes(contas, mes).filter((o) => !o.paga && o.data <= amanha));
  }
  return {
    vencidas: abertas.filter((o) => o.data < dia),
    proximas: abertas.filter((o) => o.data >= dia),
    semValor: ocorrenciasDoMes(contas, dia.slice(0, 7)).filter((o) => !o.paga && o.valor === null),
  };
}

/** Grava o valor, o dia do vencimento e/ou o "paga" de um mês na conta. */
export function mudarMes(conta: Conta, mes: string, mudanca: { valor?: number; dia?: number; paga?: boolean }): Conta {
  const novo = { ...conta.meses[mes], ...mudanca };
  if (!novo.paga) delete novo.paga;
  const meses = { ...conta.meses };
  if (Object.keys(novo).length) meses[mes] = novo;
  else delete meses[mes];
  return { ...conta, meses };
}
