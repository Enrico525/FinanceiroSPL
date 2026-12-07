// Calendário de contas: em que dia cada conta cai em cada mês. Datas "AAAA-MM-DD", meses "AAAA-MM".
import type { Conta } from "../shared/contrato";

/** `valor` null: mês seguinte de conta mensal ainda sem o valor (a pessoa informa a cada mês). `parcela`: nº da parcela. */
export type Ocorrencia = { conta: Conta; mes: string; data: string; valor: number | null; paga: boolean; parcela?: number };

const doisDigitos = (n: number) => String(n).padStart(2, "0");
export const proximoMes = (mes: string, passo = 1) => {
  const [a, m] = mes.split("-").map(Number);
  const d = new Date(Date.UTC(a, m - 1 + passo, 1));
  return `${d.getUTCFullYear()}-${doisDigitos(d.getUTCMonth() + 1)}`;
};
/** Meses de `de` até `ate` (0 = mesmo mês). */
const mesesEntre = (de: string, ate: string) => {
  const [a1, m1] = de.split("-").map(Number);
  const [a2, m2] = ate.split("-").map(Number);
  return (a2 - a1) * 12 + m2 - m1;
};
export const diasNoMes = (mes: string) => {
  const [a, m] = mes.split("-").map(Number);
  return new Date(Date.UTC(a, m, 0)).getUTCDate();
};
/** Hoje no fuso do computador, "AAAA-MM-DD". */
export const hoje = () => new Date().toLocaleDateString("sv-SE");
/** Soma dos valores (mês sem valor conta zero). */
export const somar = (l: Ocorrencia[]) => l.reduce((s, o) => s + (o.valor ?? 0), 0);
export const somarDia = (data: string, dias = 1) => new Date(Date.parse(`${data}T00:00:00Z`) + dias * 86_400_000).toISOString().slice(0, 10);

/**
 * Contas do mês. A mensal cai no mesmo dia todo mês desde o vencimento (dia 31 vira o último dia em mês curto); o valor
 * da conta vale só para o primeiro mês e, nos seguintes, começa vazio até a pessoa informar (pedido do usuário).
 * Parcelada (mensal com `parcelas`): só essa quantidade de meses, todas com o mesmo valor (dá para mudar no mês).
 */
export function ocorrenciasDoMes(contas: Conta[], mes: string): Ocorrencia[] {
  return contas
    .flatMap((conta) => {
      const inicio = conta.vencimento.slice(0, 7);
      if (conta.mensal ? mes < inicio : mes !== inicio) return [];
      const parcela = conta.mensal && conta.parcelas ? mesesEntre(inicio, mes) + 1 : undefined;
      if (parcela && parcela > conta.parcelas) return [];
      const doMes = conta.meses[mes] ?? {};
      const dia = Math.min(doMes.dia ?? Number(conta.vencimento.slice(8)), diasNoMes(mes));
      return [{ conta, mes, data: `${mes}-${doisDigitos(dia)}`, valor: doMes.valor ?? (mes === inicio || parcela ? conta.valor : null), paga: !!doMes.paga, parcela }];
    })
    .sort((a, b) => a.data.localeCompare(b.data) || a.conta.nome.localeCompare(b.conta.nome));
}

/** Quantos dias antes e depois de hoje o aviso lista conta a conta (a data real varia 1 ou 2 dias). */
export const JANELA_DIAS = 2;

/**
 * Não pagas para o aviso: `janela` de 2 dias antes a 2 dias depois de `dia` (uma a uma, para marcar paga),
 * `atrasadas` antes disso e `semValor` as do mês atual, depois da janela, ainda sem o valor do mês.
 */
export function pendencias(contas: Conta[], dia: string): { atrasadas: Ocorrencia[]; janela: Ocorrencia[]; semValor: Ocorrencia[] } {
  const inicio = somarDia(dia, -JANELA_DIAS);
  const fim = somarDia(dia, JANELA_DIAS);
  const abertas: Ocorrencia[] = [];
  if (contas.length)
    for (let mes = contas.map((c) => c.vencimento.slice(0, 7)).sort()[0]; mes <= fim.slice(0, 7); mes = proximoMes(mes))
      abertas.push(...ocorrenciasDoMes(contas, mes).filter((o) => !o.paga));
  return {
    atrasadas: abertas.filter((o) => o.data < inicio),
    janela: abertas.filter((o) => o.data >= inicio && o.data <= fim),
    semValor: abertas.filter((o) => o.data > fim && o.data.startsWith(dia.slice(0, 7)) && o.valor === null),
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

/** "Avulsa", "Mensal" ou "Parcela 2 de 10". */
export const tipoDaConta = (o: Ocorrencia) => (o.parcela ? `Parcela ${o.parcela} de ${o.conta.parcelas}` : o.conta.mensal ? "Mensal" : "Avulsa");

/** Situação da conta no relatório. */
export const situacaoDoMes = (o: Ocorrencia, dia: string) => (o.paga ? "Paga" : o.valor === null ? "Sem valor" : o.data < dia ? "Vencida" : "A pagar");

/** Relatório do mês em CSV para o Excel em português (";", vírgula decimal, BOM para os acentos). */
export function relatorioCsv(doMes: Ocorrencia[], dia: string): string {
  const valor = (c: number | null) => (c === null ? "" : (c / 100).toFixed(2).replace(".", ","));
  // Texto que começa com = + - @ viraria fórmula no Excel.
  const campo = (s: string) => `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
  const pago = somar(doMes.filter((o) => o.paga));
  const linhas = [
    ["Vencimento", "Conta", "Descrição", "Valor", "Situação", "Tipo"],
    ...doMes.map((o) => [o.data.split("-").reverse().join("/"), o.conta.nome, o.conta.descricao, valor(o.valor), situacaoDoMes(o, dia), tipoDaConta(o)]),
    [],
    ["", "Total do mês", "", valor(somar(doMes)), "", ""],
    ["", "Pago", "", valor(pago), "", ""],
    ["", "A pagar", "", valor(somar(doMes) - pago), "", ""],
  ];
  return "\uFEFF" + linhas.map((l) => l.map(campo).join(";")).join("\r\n");
}
