import { describe, expect, it } from "vitest";
import type { Represados } from "./api";
import { caixasDosRepresados } from "./represados";

const extrato = (id: number, proprietario: string) => ({ id, tipo: "repasse", dados: { contrato: "500", proprietario, numero: String(id) } });
const RECIBO = { id: 9, tipo: "recibo", dados: { contrato: "500" } };
const caixas = (itens: object[], grupos: Record<string, string> = {}) =>
  caixasDosRepresados({ itens, nomes: ["ANA", "BETO"], grupos } as unknown as Represados);

describe("caixas dos represados", () => {
  it("recibo de contrato dividido entre duas caixas só sai do banco com a última", () => {
    const [ana, beto] = caixas([extrato(1, "ANA"), extrato(2, "BETO"), RECIBO]);
    // As duas conferem com o recibo, mas concluir uma não o apaga.
    expect([ana, beto].map((c) => c.contratos[0].recibos.map((r) => r.id))).toEqual([[9], [9]]);
    expect([ana.ids, beto.ids]).toEqual([[1], [2]]);
    // ANA concluída: BETO é a última e leva o recibo.
    expect(caixas([extrato(2, "BETO"), RECIBO]).find((c) => c.nome === "BETO")?.ids).toEqual([2, 9]);
  });

  it("no mesmo grupo, uma caixa só apaga tudo", () => {
    expect(caixas([extrato(1, "ANA"), extrato(2, "BETO"), RECIBO], { ANA: "Silva", BETO: "Silva" }).map((c) => c.ids)).toEqual([[1, 2, 9]]);
  });
});
