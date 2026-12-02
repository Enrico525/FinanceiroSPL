// Cópia de um contrato para o "Avisar um problema": o responsável reproduz o erro de regra sem receber dados pessoais.
import type { CopiaContrato } from "../shared/contrato";
import { idRepasse, nomeSimples } from "./nido/conferir";
import type { Recibo, Repasse } from "./nido/ler";

/** Recibos e extratos lidos do contrato, sem nome, CPF/CNPJ, conta, endereço nem nome de arquivo; null se não há nada. */
export function copiaDoContrato(
  contrato: string,
  base: { recibos: Recibo[]; repasses: Repasse[] },
  separados: Repasse[],
  removidos: Set<string>,
): CopiaContrato | null {
  const recibos = base.recibos.filter((r) => r.contrato === contrato);
  const extratos = [
    ...base.repasses.filter((r) => r.contrato === contrato).map((r) => ({ r, naTela: removidos.has(idRepasse(r)) ? ("excluído" as const) : ("na conferência" as const) })),
    ...separados.filter((r) => r.contrato === contrato).map((r) => ({ r, naTela: "represado" as const })),
  ];
  if (!recibos.length && !extratos.length) return null;
  // Mesmo proprietário (sem acento/maiúscula) = mesmo apelido.
  const apelidos = new Map<string, string>();
  const apelido = (nome: string) => {
    const k = nomeSimples(nome);
    if (!apelidos.has(k)) apelidos.set(k, `Proprietário ${String.fromCharCode(65 + (apelidos.size % 26)).repeat(1 + Math.floor(apelidos.size / 26))}`);
    return apelidos.get(k)!;
  };
  return {
    contrato,
    recibos: recibos.map((r) => ({ pagina: r.pagina, vencimento: r.vencimento, pago: r.pago, linhas: r.linhas })),
    extratos: extratos.map(({ r, naTela }) => ({
      proprietario: apelido(r.proprietario),
      naTela,
      pagina: r.pagina,
      numero: r.numero,
      competencia: r.competencia,
      vencimento: r.vencimento,
      situacao: r.situacao,
      taxaAdm: r.taxaAdm,
      pago: r.pago,
      linhas: r.linhas,
    })),
  };
}
