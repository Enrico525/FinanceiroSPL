import { describe, expect, it } from "vitest";
import { CopiaContrato } from "../shared/contrato";
import { copiaDoContrato } from "./copia";
import type { Recibo, Repasse } from "./nido/ler";

const recibo: Recibo = { arquivo: "Recibo Fulano.pdf", pagina: 2, contrato: "100", locatario: "FULANO", locador: "BELTRANO", endereco: "Rua A", vencimento: "10/12/2026", linhas: [{ vencimento: "10/12/2026", historico: "Aluguel", debito: 100000, credito: 0 }], pago: 100000 };
const extrato = (proprietario: string, numero: string): Repasse => ({
  arquivo: "e.pdf", pagina: 1, proprietario, banco: "Itaú",
  pagamento: { documento: "CPF: 111.111.111-11", forma: "TED", agencia: "1", conta: "2", tipoConta: "CC", descricao: "x" },
  contrato: "100", endereco: "Rua A", situacao: "Normal", taxaAdm: null, inquilino: "FULANO", numero, competencia: "11/2026", vencimento: "10/12/2026",
  linhas: [{ vencimento: "10/12/2026", historico: "Taxa ADM./Aluguel", bruto: 5000, participacao: "50,00", debito: 2500, credito: 0 }], pago: 47500,
});

describe("copiaDoContrato", () => {
  it("leva linhas e valores, troca nomes por apelidos e não leva CPF, conta, endereço nem arquivo", () => {
    const a = extrato("MARIA SÁ", "1");
    const c = copiaDoContrato("100", { recibos: [recibo, { ...recibo, contrato: "200" }], repasses: [a, extrato("Maria Sa", "2"), extrato("JOÃO", "3")] }, [extrato("ANA", "4")], new Set(["3|JOÃO"]))!;
    expect(CopiaContrato.parse(c)).toEqual(c);
    expect(c.recibos).toHaveLength(1);
    expect(c.extratos.map((e) => [e.proprietario, e.numero, e.naTela])).toEqual([
      ["Proprietário A", "1", "na conferência"],
      ["Proprietário A", "2", "na conferência"],
      ["Proprietário B", "3", "excluído"],
      ["Proprietário C", "4", "represado"],
    ]);
    const json = JSON.stringify(c);
    for (const pessoal of ["MARIA", "JOÃO", "ANA", "FULANO", "BELTRANO", "111.111", "Rua A", "Recibo Fulano", "Itaú"]) expect(json).not.toContain(pessoal);
    expect(c.extratos[0].linhas[0]).toMatchObject({ historico: "Taxa ADM./Aluguel", debito: 2500 });
  });

  it("contrato que não está na conferência: sem cópia", () => {
    expect(copiaDoContrato("999", { recibos: [recibo], repasses: [] }, [], new Set())).toBeNull();
  });
});
