import { describe, expect, it } from "vitest";
import type { Repasse } from "./nido/ler";
import { doZip, trocarNoZip } from "./planilha";
import { abasDaPlanilha, colunasDoHistorico, preencherPlanilha, unidadeDe } from "./planilhaRepasse";

// Planilha fictícia no formato da do proprietário: título, um bloco por rua, subtotal com fórmula.
const s = (t: string) => `t="inlineStr"><is><t>${t}</t></is>`;
const cab = (n: number) =>
  `<row r="${n}"><c r="A${n}" ${s("Und")}</c><c r="B${n}" ${s("Venct")}</c><c r="C${n}" ${s("Cód.")}</c><c r="D${n}" ${s("Aluguel")}</c><c r="E${n}" ${s("Multa")}</c><c r="F${n}" ${s("Desp. Area Comum")}</c><c r="G${n}" ${s("Abono")}</c><c r="H${n}" ${s("Taxa Adm.")}</c><c r="I${n}" ${s("Extra")}</c><c r="J${n}" ${s("Total")}</c><c r="K${n}" ${s("OBS")}</c></row>`;
const folha = `<?xml version="1.0"?><worksheet><dimension ref="A1:K20"/><sheetData>
<row r="1"><c r="A1" ${s("PLANILHA 1ª QUINZENA NOVEMBRO 2026")}</c></row>
<row r="3"><c r="A3" ${s("RUA SIRIA, nº 367")}</c></row>
${cab(4)}
<row r="5"><c r="A5"><v>3</v></c><c r="B5" s="2"><v>46348</v></c><c r="C5"><v>11111</v></c><c r="D5" s="1"><v>1000</v></c><c r="E5" s="1"><v>99</v></c><c r="J5" s="1"><v>1099</v></c><c r="K5" ${s("velha")}</c></row>
<row r="6"><c r="A6"><v>4</v></c><c r="B6" s="2"><v>46348</v></c><c r="C6"><v>22222</v></c><c r="D6" s="1"><v>500</v></c><c r="J6" s="1"><v>500</v></c></row>
<row r="7"/>
<row r="8"><c r="J8" s="1"><f>SUM(J5:J7)</f><v>1599</v></c><c r="N8" ${s("SABESP")}</c></row>
<row r="10"><c r="A10" ${s("RUA SANTO ELIAS, 394")}</c><c r="N10"><f>SUM(N8:N8)</f><v>0</v></c></row>
${cab(11)}
<row r="12"><c r="A12"><v>1</v></c><c r="B12" ${s("10/12")}</c><c r="C12"><v>33333</v></c><c r="D12" s="1"><v>800</v></c><c r="J12" s="1"><f>SUM(D12:I12)</f><v>800</v></c></row>
<row r="13"><c r="J13" s="1"><f>SUM(J12:J12)</f><v>800</v></c></row>
</sheetData><mergeCells count="1"><mergeCell ref="A10:K10"/></mergeCells></worksheet>`;
const xlsx = () =>
  trocarNoZip(
    new Uint8Array([0x50, 0x4b, 5, 6, ...new Array(18).fill(0)]),
    new Map([
      ["[Content_Types].xml", '<Types><Override PartName="/xl/calcChain.xml" ContentType="x"/></Types>'],
      ["xl/workbook.xml", `<workbook><sheets><sheet name="Velha" sheetId="1" r:id="rId1"/><sheet name="Nov 26" sheetId="2" r:id="rId2"/></sheets><definedNames><definedName name="_xlnm.Print_Area" localSheetId="1">'Nov 26'!$A$1:$K$13</definedName></definedNames><calcPr calcId="1"/></workbook>`],
      ["xl/_rels/workbook.xml.rels", '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Target="calcChain.xml"/></Relationships>'],
      ["xl/worksheets/sheet1.xml", "<worksheet><sheetData/></worksheet>"],
      ["xl/worksheets/sheet2.xml", folha],
      ["xl/calcChain.xml", "<calcChain/>"],
    ]),
  );

const linha = (historico: string, credito: number, debito = 0) => ({ vencimento: "10/12/2026", historico, bruto: 0, participacao: "100", debito, credito });
const extrato = (contrato: string, endereco: string, linhas: ReturnType<typeof linha>[], vencimento = "10/12/2026"): Repasse =>
  ({ contrato, endereco, vencimento, linhas, proprietario: "Fulano", numero: contrato, pago: 0 }) as unknown as Repasse;

describe("planilha do proprietário", () => {
  it("lê endereço e lançamento do NIDO", () => {
    expect(unidadeDe("R Síria Nº 367 - Und. 25, Parque São Jorge")).toBe("25");
    expect(unidadeDe("R Santa Elvira Nº 244 - Und. Ap. 15 - Residencial")).toBe("15");
    expect(unidadeDe("R Guaranésia Nº 678 - Und. Parte Superior, Vila Maria")).toBe("678");
    expect(unidadeDe("R Soldado X Nº 1 - Und. A, Ponte Grande")).toBe("A");
    expect(colunasDoHistorico("Taxa Limpeza, Manutenção, Água, IPTU 06/12")).toEqual(["condo"]);
    expect(colunasDoHistorico("Taxa Limpeza, Manutenção, Água, IPTU Prop de Novembro")[0]).toBe("inicio");
    expect(colunasDoHistorico("Acordo Desconto sobre a multa rescisória")).toEqual(["multa"]);
    expect(colunasDoHistorico("Depósito Caução")).toEqual([]);
  });

  it("troca os valores, cria o que falta, avisa e renomeia a aba", async () => {
    const { arquivo, avisos } = await preencherPlanilha(
      xlsx(),
      [
        extrato("11111", "R Síria Nº 367 - Und. 3, X", [linha("Aluguel 12/12", 172000), linha("Taxa ADM./Aluguel", 0, 8600), linha("Depósito Caução", 50000)]),
        extrato("44444", "R Síria Nº 367 - Und. 9, X", [linha("Aluguel 01/12", 150000), linha("Abono Aluguel", 0, 1000)]),
        extrato("55555", "R Síria Nº 367 - Und. 10, X", [linha("Aluguel 01/12", 100000)]),
        extrato("66666", "R Miller Nº 557 , Brás", [linha("Aluguel 01/12", 2000000)]),
        extrato("33333", "R Santo Elias Nº 394 - Und. 1, X", [linha("Aluguel 01/12", 90000)]),
      ],
      "1ª Quinzena Dezembro 2026",
    );
    const arq = await doZip(arquivo, () => true);
    const f = arq.get("xl/worksheets/sheet2.xml")!;
    const cel = (ref: string) => f.match(new RegExp(`<c r="${ref}"[^>]*?(?:/>|>[\\s\\S]*?</c>)`))?.[0] ?? "";
    // contrato achado: valores novos, multa antiga limpa, OBS fica, vencimento continua data do Excel
    expect(cel("D5")).toBe('<c r="D5" s="1"><v>1720</v></c>');
    expect(cel("E5")).toBe('<c r="E5" s="1"/>');
    expect(cel("H5")).toContain("<v>-86</v>");
    expect(cel("I5")).toContain("<v>500</v>"); // caução vai para Extra
    expect(cel("J5")).toContain("<v>2134</v>");
    expect(cel("K5")).toContain("velha");
    expect(cel("B5")).toContain("<v>46366</v>");
    // 44444 na linha vazia do bloco; 55555 em linha inserida antes do subtotal, que passa a somar até ela
    expect(cel("C7")).toContain("<v>44444</v>");
    expect(cel("J7")).toContain("<f>SUM(D7:I7)</f>");
    expect(cel("C8")).toContain("<v>55555</v>");
    expect(cel("J9")).toContain("<f>SUM(J5:J8)</f>");
    expect(cel("J14")).toContain("<f>SUM(J13:J13)</f>"); // bloco de baixo desceu uma linha
    expect(cel("B13")).toContain("10/12"); // vencimento em texto continua texto
    expect(f).toContain('<mergeCell ref="A11:K11"/>');
    // quadro ao lado dos blocos (como "Contas pagas Special") fica onde estava
    expect(cel("N8")).toContain("SABESP");
    expect(cel("N10")).toContain("<f>SUM(N8:N8)</f>");
    // rua que não existia: bloco novo no fim
    expect(f).toMatch(/R MILLER Nº 557/);
    expect(avisos.join("\n")).toMatch(/22222.*não veio/);
    expect(avisos.join("\n")).toMatch(/Endereço "R MILLER Nº 557"/);
    expect(avisos.filter((a) => a.includes("linha criada"))).toHaveLength(3);
    // aba e título renomeados, área de impressão segue a aba e desce uma linha; cálculo refeito ao abrir
    const wb = arq.get("xl/workbook.xml")!;
    expect(wb).toContain('name="1ª Quinzena Dezembro 2026"');
    expect(wb).toContain("'1ª Quinzena Dezembro 2026'!$A$1:$K$14");
    expect(wb).toContain('fullCalcOnLoad="1"');
    expect(cel("A1")).toContain("PLANILHA 1ª QUINZENA DEZEMBRO 2026");
    expect(arq.has("xl/calcChain.xml")).toBe(false);
    expect(arq.get("[Content_Types].xml")).not.toContain("calcChain");
    expect(arq.get("xl/worksheets/sheet1.xml")).toBe("<worksheet><sheetData/></worksheet>");
  });

  it("lista as abas e preenche a escolhida", async () => {
    expect(await abasDaPlanilha(xlsx())).toEqual(["Velha", "Nov 26"]);
    await expect(preencherPlanilha(xlsx(), [], "X", "Velha")).rejects.toThrow(/cabeçalho/); // aba sem blocos
    const { arquivo } = await preencherPlanilha(xlsx(), [], "Dez 26", "Nov 26");
    expect(await abasDaPlanilha(arquivo)).toEqual(["Velha", "Dez 26"]);
    await expect(preencherPlanilha(xlsx(), [], "X", "Não existe")).rejects.toThrow(/não está na planilha/);
  });

  it("recusa nome de aba inválido", async () => {
    await expect(preencherPlanilha(xlsx(), [], "a/b")).rejects.toThrow(/Nome da aba/);
    await expect(preencherPlanilha(xlsx(), [], "velha")).rejects.toThrow(/Já existe/);
  });
});
