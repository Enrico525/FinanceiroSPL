import { describe, expect, it } from "vitest";
import type { Conta } from "../shared/contrato";
import { mudarMes, ocorrenciasDoMes, pendencias, relatorioCsv, tipoDaConta } from "./calendario";
import { corDaRoda, posicaoDaCor } from "./components/RodaDeCores";
import { lerCsv, lerData, lerParcelas, lerValor, lerXlsx, paraContas } from "./planilha";

const conta = (c: Partial<Conta>): Conta => ({ id: "1", nome: "Luz", descricao: "", cor: "", valor: 10000, vencimento: "2026-01-31", mensal: true, parcelas: 0, meses: {}, ...c });

describe("calendário", () => {
  it("mensal repete desde o vencimento e usa o último dia em mês curto; avulsa só no mês dela", () => {
    const contas = [conta({}), conta({ id: "2", nome: "Avulsa", mensal: false, vencimento: "2026-02-05" })];
    expect(ocorrenciasDoMes(contas, "2025-12")).toEqual([]);
    expect(ocorrenciasDoMes(contas, "2026-02").map((o) => [o.conta.nome, o.data])).toEqual([
      ["Avulsa", "2026-02-05"],
      ["Luz", "2026-02-28"],
    ]);
    expect(ocorrenciasDoMes(contas, "2026-03").map((o) => o.data)).toEqual(["2026-03-31"]);
  });

  it("mensal: valor da conta só no primeiro mês; nos seguintes começa vazio até informar", () => {
    let c = mudarMes(conta({}), "2026-03", { valor: 12000 });
    c = mudarMes(c, "2026-03", { paga: true });
    expect(ocorrenciasDoMes([c], "2026-01")[0]).toMatchObject({ valor: 10000, paga: false });
    expect(ocorrenciasDoMes([c], "2026-03")[0]).toMatchObject({ valor: 12000, paga: true });
    expect(ocorrenciasDoMes([c], "2026-04")[0]).toMatchObject({ valor: null, paga: false });
    c = mudarMes(c, "2026-03", { paga: false });
    expect(c.meses).toEqual({ "2026-03": { valor: 12000 } });
  });

  it("mensal: vencimento de um mês só pode mudar de dia (os outros meses seguem o dia de sempre)", () => {
    const c = mudarMes(conta({ vencimento: "2026-01-10" }), "2026-02", { dia: 12 });
    expect(ocorrenciasDoMes([c], "2026-02")[0].data).toBe("2026-02-12");
    expect(ocorrenciasDoMes([c], "2026-03")[0].data).toBe("2026-03-10");
  });

  it("parcelada: repete só a quantidade de parcelas, todas com o valor da conta", () => {
    const c = conta({ vencimento: "2026-11-05", parcelas: 3 });
    expect(["2026-10", "2026-11", "2026-12", "2027-01", "2027-02"].map((m) => ocorrenciasDoMes([c], m).map((o) => [o.parcela, o.valor, tipoDaConta(o)]))).toEqual([
      [],
      [[1, 10000, "Parcela 1 de 3"]],
      [[2, 10000, "Parcela 2 de 3"]],
      [[3, 10000, "Parcela 3 de 3"]],
      [],
    ]);
    expect(tipoDaConta(ocorrenciasDoMes([conta({})], "2026-05")[0])).toBe("Mensal");
  });

  it("pendências: de 2 dias antes a 2 depois uma a uma; paga não volta; antes disso, atrasadas", () => {
    const luz = mudarMes(conta({ vencimento: "2026-10-10" }), "2026-10", { paga: true });
    const avulsa = (id: string, vencimento: string) => conta({ id, nome: id, mensal: false, vencimento });
    const contas = [luz, avulsa("antes", "2026-12-04"), avulsa("borda1", "2026-12-05"), avulsa("borda2", "2026-12-09"), avulsa("depois", "2026-12-10")];
    let p = pendencias(contas, "2026-12-07");
    expect(p.janela.map((o) => o.conta.nome)).toEqual(["borda1", "borda2"]);
    expect(p.atrasadas.map((o) => o.conta.nome)).toEqual(["Luz", "antes"]); // luz de novembro, sem pagar
    expect(p.semValor.map((o) => o.data)).toEqual(["2026-12-10"]); // luz de dezembro, depois da janela
    p = pendencias([...contas.slice(0, 1), mudarMes(avulsa("borda1", "2026-12-05"), "2026-12", { paga: true })], "2026-12-07");
    expect(p.janela).toEqual([]);
    // Janela que cruza o mês: 31/12 olha até 02/01.
    expect(pendencias([avulsa("janeiro", "2027-01-02")], "2026-12-31").janela).toHaveLength(1);
  });
});

describe("planilha", () => {
  it("valores e datas no jeito brasileiro e do Excel", () => {
    expect(["R$ 1.234,56", "1234,5", "1.234", "12.5", 99.9].map(lerValor)).toEqual([123456, 123450, 123400, 1250, 9990]);
    expect(["abc", "-3", "1,2,3"].map(lerValor)).toEqual([null, null, null]);
    expect(["10/12/2026", "1/2/26", "2026-12-10", 46366].map(lerData)).toEqual(["2026-12-10", "2026-02-01", "2026-12-10", "2026-12-10"]);
    expect(["31/02/2026", "ontem"].map(lerData)).toEqual([null, null]);
  });

  it("CSV com ponto e vírgula e aspas; linha ruim vira erro", () => {
    const linhas = lerCsv('Relatório\r\nNome;Valor;Previsão do vencimento;Descrição\r\n"Luz; sede";"1.200,00";10/12/2026; Medidor 2 \r\nÁgua;abc;11/12/2026;\r\n;;;\r\n');
    expect(paraContas(linhas)).toEqual({
      contas: [{ nome: "Luz; sede", descricao: "Medidor 2", cor: "", valor: 120000, vencimento: "2026-12-10", mensal: false, parcelas: 0 }],
      erros: ["Linha 4 (Água): valor não entendido."],
      dias: [null],
    });
    expect(paraContas([["a", "b"]]).erros).toHaveLength(1);
  });

  it("planilha com NOME, DATA (só o dia) e VALOR: contas mensais no mês escolhido", () => {
    const linhas = [["", "", ""], ["NOME", "DATA", "VALOR"], ["Água", 1, 2205.04], ["Seguro", 31, "R$ 1.792,60"], ["Sem data", "", 10]];
    expect(paraContas(linhas, "2027-02")).toEqual({
      contas: [
        { nome: "Água", descricao: "", cor: "", valor: 220504, vencimento: "2027-02-01", mensal: true, parcelas: 0 },
        { nome: "Seguro", descricao: "", cor: "", valor: 179260, vencimento: "2027-02-28", mensal: true, parcelas: 0 },
      ],
      dias: [1, 31],
      erros: ["Linha 5 (Sem data): data de vencimento não entendida."],
    });
  });

  it("coluna de parcelas: total, 10x ou parcela atual / total; valor da parcela não é a coluna", () => {
    expect(["", 1, "10", "10x", "3/10", "3 de 10", 2.5, "11/10", "abc", 400].map(lerParcelas)).toEqual([0, 0, 10, 10, 8, 8, null, null, null, null]);
    const linhas = [["Nome", "Valor da parcela", "Vencimento", "Parcelas"], ["Notebook", "350", "08/12/2026", "3/10"], ["Luz", "90", "10/12/2026", ""], ["Mesa", "50", "11/12/2026", "x"]];
    expect(paraContas(linhas)).toEqual({
      contas: [
        { nome: "Notebook", descricao: "", cor: "", valor: 35000, vencimento: "2026-12-08", mensal: true, parcelas: 8 },
        { nome: "Luz", descricao: "", cor: "", valor: 9000, vencimento: "2026-12-10", mensal: false, parcelas: 0 },
      ],
      dias: [null, null],
      erros: ["Linha 4 (Mesa): parcelas não entendidas (ex.: 10 ou 3/10)."],
    });
  });

  it("xlsx: textos compartilhados, número e data do Excel", async () => {
    const shared = '<sst><si><t>nome</t></si><si><t>valor</t></si><si><t>previsão do vencimento</t></si><si><r><t>Luz &amp; </t></r><r><t>força</t></r></si></sst>';
    const folha =
      '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>' +
      '<row r="2"><c r="A2" t="s"><v>3</v></c><c r="B2"><v>150.5</v></c><c r="C2" s="1"><v>46366</v></c></row></sheetData></worksheet>';
    const contas = paraContas(await lerXlsx(await zip({ "xl/sharedStrings.xml": shared, "xl/worksheets/sheet1.xml": folha })));
    expect(contas).toEqual({ contas: [{ nome: "Luz & força", descricao: "", cor: "", valor: 15050, vencimento: "2026-12-10", mensal: false, parcelas: 0 }], erros: [], dias: [null] });
  });
});

/** Zip mínimo (deflate, sem CRC: o leitor não confere). */
async function zip(arquivos: Record<string, string>): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const partes: Uint8Array<ArrayBuffer>[] = [];
  const centrais: Uint8Array<ArrayBuffer>[] = [];
  const cabecalho = (tam: number, campos: [number, number, 2 | 4][]) => {
    const b = new Uint8Array(tam);
    const dv = new DataView(b.buffer);
    for (const [pos, v, n] of campos) n === 2 ? dv.setUint16(pos, v, true) : dv.setUint32(pos, v, true);
    return b;
  };
  let pos = 0;
  for (const [nome, texto] of Object.entries(arquivos)) {
    const n = enc.encode(nome);
    const dados = new Uint8Array(await new Response(new Blob([enc.encode(texto)]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer());
    partes.push(cabecalho(30, [[0, 0x04034b50, 4], [8, 8, 2], [18, dados.length, 4], [26, n.length, 2]]), n, dados);
    centrais.push(cabecalho(46, [[0, 0x02014b50, 4], [10, 8, 2], [20, dados.length, 4], [28, n.length, 2], [42, pos, 4]]), n);
    pos += 30 + n.length + dados.length;
  }
  const dir = centrais.reduce((t, b) => t + b.length, 0);
  const fim = cabecalho(22, [[0, 0x06054b50, 4], [10, Object.keys(arquivos).length, 2], [12, dir, 4], [16, pos, 4]]);
  return new Uint8Array(await new Blob([...partes, ...centrais, fim]).arrayBuffer());
}

describe("relatório do mês", () => {
  it("CSV com situação, totais e sem virar fórmula no Excel", () => {
    const c = mudarMes(conta({ nome: "=SOMA(A1)", vencimento: "2026-12-05", descricao: 'Medidor "2"' }), "2026-12", { paga: true });
    const csv = relatorioCsv(
      ocorrenciasDoMes([c, conta({ id: "2", nome: "Água", mensal: false, vencimento: "2026-12-10", valor: 123456 }), conta({ id: "3", nome: "Gás", vencimento: "2026-11-20" })], "2026-12"),
      "2026-12-15",
    );
    expect(csv.split("\r\n")).toEqual([
      '\uFEFF"Vencimento";"Conta";"Descrição";"Valor";"Situação";"Tipo"',
      `"05/12/2026";"'=SOMA(A1)";"Medidor ""2""";"100,00";"Paga";"Mensal"`,
      '"10/12/2026";"Água";"";"1234,56";"Vencida";"Avulsa"',
      '"20/12/2026";"Gás";"";"";"Sem valor";"Mensal"',
      "",
      '"";"Total do mês";"";"1334,56";"";""',
      '"";"Pago";"";"100,00";"";""',
      '"";"A pagar";"";"1234,56";"";""',
    ]);
  });
});

describe("roda de cores", () => {
  it("borda é a cor pura, centro é branco e a posição volta da cor", () => {
    expect([corDaRoda(0, 1), corDaRoda(120, 1), corDaRoda(240, 1), corDaRoda(77, 0)]).toEqual(["#ff0000", "#00ff00", "#0000ff", "#ffffff"]);
    const p = posicaoDaCor(corDaRoda(200, 0.6));
    expect(Math.round(p.h)).toBe(200);
    expect(p.s).toBeCloseTo(0.6, 1);
  });
});
