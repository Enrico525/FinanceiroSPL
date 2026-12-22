import { describe, expect, it } from "vitest";
import { caixaDoExtrato, caucaoDe, somarRepresados, totalDoDia, extratosSemDestino, compararComNido, copiasRepetidas, parteQueFalta, conferir, conferirSem, idRepasse, jaPagosAntes, separarRepresados, taxaAdmEsperada, totais, trocarRepasses } from "./conferir";
import { lerRepasses, type LinhaRepasse, type Recibo, type Repasse } from "./ler";

const V = "05/11/2026";
const recibo = (linhas: [string, number, number][], extra: Partial<Recibo> = {}): Recibo => ({
  arquivo: "recibos.pdf",
  pagina: 1,
  contrato: "100",
  locatario: "INQUILINO",
  locador: "DONO",
  endereco: "R Exemplo Nº 1",
  vencimento: V,
  linhas: linhas.map(([historico, debito, credito]) => ({ vencimento: V, historico, debito, credito })),
  pago: linhas.reduce((n, [, d, c]) => n + d - c, 0),
  ...extra,
});
// [histórico, bruto, crédito? (senão débito), participação]
const repasse = (linhas: [string, number, boolean, number?][], extra: Partial<Repasse> = {}): Repasse => {
  const ls: LinhaRepasse[] = linhas.map(([historico, bruto, credito, part = 1]) => {
    const v = Math.round(bruto * part);
    const participacao = (part * 100).toFixed(2).replace(".", ",");
    return { vencimento: V, historico, bruto, participacao, debito: credito ? 0 : v, credito: credito ? v : 0 };
  });
  return {
    arquivo: "repasses.pdf",
    pagina: 1,
    proprietario: "DONO",
    banco: "",
    pagamento: { documento: "", forma: "", agencia: "", conta: "", tipoConta: "", descricao: "" },
    contrato: "100",
    endereco: "R Exemplo Nº 1",
    situacao: "Normal",
    taxaAdm: 50000,
    inquilino: "INQUILINO",
    numero: "1",
    competencia: "10/2026",
    vencimento: V,
    linhas: ls,
    pago: ls.reduce((n, l) => n + l.credito - l.debito, 0),
    ...extra,
  };
};
// toLocaleString usa espaço não separável em "R$ 1,00".
const textos = (r: Recibo[], p: Repasse[]) =>
  conferir(r, p).flatMap((c) => c.apontamentos.map((a) => `${a.tipo}: ${a.texto}`.replace(/ /g, " ")));
const status = (r: Recibo[], p: Repasse[]) => conferir(r, p).map((c) => c.status);

const RECIBO_NORMAL = recibo([
  ["Aluguel 03/12", 200000, 0],
  ["Taxa de Expediente", 750, 0],
  ["IPTU 2026 10/10", 30000, 0],
  ["Condomínio", 50000, 0],
]);
const REPASSE_NORMAL = repasse([
  ["Aluguel 03/12", 200000, true],
  ["IPTU 2026 10/10", 30000, true],
  ["Condomínio", 50000, true],
  ["Taxa ADM./Aluguel", 10000, false],
]);

describe("taxa ADM", () => {
  it("é (aluguel − abono + multa) × %, arredondada meio-para-cima", () => {
    const linhas = repasse([
      ["Aluguel", 285235, true],
      ["Abono Aluguel 6/12", 35235, false],
      ["Multa Ref. 09/2026", 27539, true],
    ]).linhas;
    expect(taxaAdmEsperada(linhas, 70000)).toBe(19428); // caso real conferido
    expect(taxaAdmEsperada(repasse([["Aluguel", 1375390, true]]).linhas, 500000)).toBe(687695); // 50% → exato
    expect(taxaAdmEsperada(repasse([["Aluguel", 13753, true]]).linhas, 50000)).toBe(688); // 687,65 → 688
  });

  it("não inclui Aluguel Gerador nem manutenção na base", () => {
    const linhas = repasse([
      ["Aluguel 11/12 - Ref. 16/10/2026 a 15/11/2026", 250000, true],
      ["Aluguel Gerador", 2016, true],
      ["Manutenção Elevador 2/4", 750000, false],
    ]).linhas;
    expect(taxaAdmEsperada(linhas, 60000)).toBe(15000); // 2.500,00 × 6%, como o NIDO
  });

  it("item de condomínio com nome de aluguel ou multa não entra na base (15138)", () => {
    const linhas = repasse([
      ["Aluguel 04/12 - Ref. 28/10/2026 a 27/11/2026", 175000, true],
      ["Aluguel Salão de festas 11/10", 16210, true],
      ["Multa check-in academia", 5000, true],
      ["Multa Aluguel", 10000, true],
      ["Juros", 1000, true],
    ]).linhas;
    expect(taxaAdmEsperada(linhas, 60000)).toBe(11160); // (1.750,00 + 100,00 + 10,00) × 6%
  });

  it("abono de benfeitoria não diminui a base", () => {
    const linhas = repasse([
      ["Aluguel 05/12 - Ref. 12/10/2026 a 11/11/2026", 300000, true],
      ["Abono/ Benfeitoria 4/4", 300000, false],
    ]).linhas;
    expect(taxaAdmEsperada(linhas, 50000)).toBe(15000); // 3.000,00 × 5%, como o NIDO
  });
});

describe("conferência recibo × repasse", () => {
  it("diz em qual arquivo e página está cada lado, e de onde veio no PDF juntado", () => {
    const [c] = conferir([RECIBO_NORMAL], [{ ...REPASSE_NORMAL, arquivo: "juntado.pdf", pagina: 3, origem: "extrato-8.pdf, pág. 1" }]);
    expect(c.onde).toEqual([
      "Recibo: recibos.pdf, pág. 1",
      "Extrato: juntado.pdf, pág. 3 (no juntado, veio de extrato-8.pdf, pág. 1)",
    ]);
  });

  it("situação Normal correta: sem apontamentos", () => {
    expect(textos([RECIBO_NORMAL], [REPASSE_NORMAL])).toEqual([]);
    expect(status([RECIBO_NORMAL], [REPASSE_NORMAL])).toEqual(["ok"]);
  });

  it("extrato excluído: o contrato some, sem virar recibo sem extrato", () => {
    const a = repasse([["Aluguel", 100000, true]], { contrato: "100", numero: "1" });
    const b = repasse([["Aluguel", 100000, true]], { contrato: "200", numero: "2" });
    const recibos = [recibo([["Aluguel", 100000, 0]]), recibo([["Aluguel", 100000, 0]], { contrato: "200" }), recibo([["Aluguel", 100000, 0]], { contrato: "300" })];
    const casos = conferirSem(recibos, [a, b], new Set([idRepasse(a)]));
    // 100 foi excluído; 200 continua; 300 nunca teve extrato e segue como "recibo sem extrato".
    expect(casos.map((c) => [c.contrato, c.status === "sem_extrato"])).toEqual([
      ["200", false],
      ["300", true],
    ]);
    expect(conferirSem(recibos, [a, b], new Set()).map((c) => c.contrato)).toEqual(["100", "200", "300"]);
  });

  it("depósito caução não entra nos totais", () => {
    const casos = conferir([], [
      repasse([["Aluguel", 100000, true]], { contrato: "1", numero: "1", banco: "ITAU" }),
      // Só caução: fora da soma, da contagem e do quadro "sem banco".
      repasse([["Depósito Caução", 1050000, true]], { contrato: "2", numero: "2", banco: "", situacao: "PRE-CADASTRO" }),
      repasse([["Depósito Caução", 750000, true]], { contrato: "3", numero: "3", banco: "BRADESCO", situacao: "PRE-CADASTRO" }),
      // Caução junto com aluguel: só o aluguel soma.
      repasse([["Aluguel", 200000, true], ["Deposito Caucao", 50000, true]], { contrato: "4", numero: "4", banco: "BRADESCO" }),
    ]);
    expect(totais(casos)).toMatchObject({
      geral: 300000,
      repasses: 2,
      caucao: { valor: 1850000, extratos: 3 },
      bancos: [
        { banco: "BRADESCO", valor: 200000, repasses: 1 },
        { banco: "ITAÚ", valor: 100000, repasses: 1 },
      ],
      semBanco: [],
    });
  });

  it("soma os repasses: Bradesco separado, todos os outros bancos no Itaú", () => {
    const r = (n: string, valor: number, banco: string) => repasse([["Aluguel", valor, true]], { contrato: n, numero: n, banco });
    const casos = conferir([], [
      r("1", 100000, "BRADESCO"),
      r("2", 30000, "SANTANDER"),
      r("3", 50000, "Banco Bradesco S.A."),
      r("4", 20000, "INTER"),
      r("5", 10000, "ITAU"),
      r("6", 7000, ""),
    ]);
    expect(totais(casos)).toMatchObject({
      geral: 217000,
      repasses: 6,
      bancos: [
        { banco: "BRADESCO", valor: 150000, repasses: 2, bancos: ["BRADESCO", "Banco Bradesco S.A."] },
        { banco: "ITAÚ", valor: 60000, repasses: 3, bancos: ["SANTANDER", "INTER", "ITAU"] },
        { banco: "", valor: 7000, repasses: 1, bancos: [] },
      ],
      semBanco: [{ chave: "6|6|DONO", valor: 7000, conta: null }],
    });
    // Escolhido Bradesco para o repasse sem banco: sai da linha à parte e soma no Bradesco.
    expect(totais(casos, { "6|6|DONO": "BRADESCO" })).toMatchObject({
      geral: 217000,
      bancos: [
        { banco: "BRADESCO", valor: 157000, repasses: 3 },
        { banco: "ITAÚ", valor: 60000, repasses: 3 },
      ],
      semBanco: [{ chave: "6|6|DONO", conta: "BRADESCO" }],
    });
    // Conta trocada à mão num extrato com banco (Bradesco pago pelo Itaú): sai de uma conta e entra na outra.
    expect(totais(casos, { "1|1|DONO": "ITAÚ" })).toMatchObject({
      geral: 217000,
      bancos: [
        { banco: "ITAÚ", valor: 160000, repasses: 4 },
        { banco: "BRADESCO", valor: 50000, repasses: 1 },
        { banco: "", valor: 7000 },
      ],
      semBanco: [{ chave: "6|6|DONO" }],
    });
    // Lançamentos manuais (repasses por fora, sem extrato): somam na conta e no geral, sem contar como extrato.
    expect(totais(casos, {}, [{ conta: "ITAÚ", valor: 1000 }, { conta: "ITAÚ", valor: 500 }])).toMatchObject({
      geral: 218500,
      repasses: 6,
      manual: 1500,
      bancos: [
        { banco: "BRADESCO", valor: 150000, repasses: 2 },
        { banco: "ITAÚ", valor: 61500, repasses: 3, bancos: ["SANTANDER", "INTER", "ITAU", "lançamentos manuais"] },
        { banco: "", valor: 7000 },
      ],
    });
    // Conta sem nenhum extrato também ganha linha.
    expect(totais([], {}, [{ conta: "BRADESCO", valor: 1000 }]).bancos).toMatchObject([{ banco: "BRADESCO", valor: 1000, repasses: 0 }]);
  });

  it("troca a conta de um extrato só, mesmo com outro do mesmo proprietário no contrato (14990)", () => {
    const r = (numero: string, valor: number, vencimento: string, competencia: string) =>
      repasse([["Aluguel", valor, true]], { contrato: "7", numero, banco: "BRADESCO", vencimento, competencia });
    const casos = conferir([], [r("70", 100000, "05/11/2026", "10/2026"), r("71", 50000, "05/12/2026", "11/2026")]);
    expect(totais(casos, { "7|70|DONO": "ITAÚ" }).bancos).toMatchObject([
      { banco: "ITAÚ", valor: 100000, repasses: 1 },
      { banco: "BRADESCO", valor: 50000, repasses: 1 },
    ]);
    // Chave de antes (contrato|proprietário), de conferência salva antes da mudança: continua valendo para os dois.
    expect(totais(casos, { "7|DONO": "ITAÚ" }).bancos).toMatchObject([{ banco: "ITAÚ", valor: 150000, repasses: 2 }]);
  });

  it("extrato de R$ 0,00 não soma, não conta e não pede conta", () => {
    const casos = conferir([], [
      repasse([["Aluguel", 100000, true]], { contrato: "1", numero: "1", banco: "ITAU" }),
      repasse([["Aluguel", 100000, true], ["Abono Aluguel", 100000, false]], { contrato: "2", numero: "2", banco: "" }),
    ]);
    expect(totais(casos)).toMatchObject({ geral: 100000, repasses: 1, semBanco: [] });
  });

  it("registra o que foi conferido para o relatório", () => {
    const [c] = conferir([RECIBO_NORMAL], [REPASSE_NORMAL]);
    expect(c.conferidos.map((t) => t.replace(/ /g, " "))).toEqual([
      "DONO: valor pago/a repassar R$ 2.700,00 igual ao líquido do extrato.",
      "Taxa ADM de R$ 100,00 = (aluguel − abono + multa) × 5%.",
      '"Aluguel 03/12" de R$ 2.000,00 repassado ao proprietário.',
      '"Taxa de Expediente" de R$ 7,50 retido (não vai ao proprietário).',
      '"IPTU 2026 10/10" de R$ 300,00 repassado ao proprietário.',
      '"Condomínio" de R$ 500,00 repassado ao proprietário.',
    ]);
  });

  it("aponta IPTU, condomínio e multa não repassados", () => {
    const r = recibo([
      ["Aluguel", 200000, 0],
      ["IPTU", 30000, 0],
      ["Condomínio", 50000, 0],
      ["Multa", 4000, 0],
    ]);
    const p = repasse([
      ["Aluguel", 200000, true],
      ["Taxa ADM./Aluguel", 10000, false],
    ]);
    expect(textos([r], [p])).toEqual([
      'divergencia: "IPTU" de R$ 300,00 não foi repassado ao proprietário.',
      'divergencia: "Condomínio" de R$ 500,00 não foi repassado ao proprietário.',
      'divergencia: "Multa" de R$ 40,00 não foi repassado ao proprietário.',
    ]);
  });

  it("duas linhas iguais no mesmo extrato são dois lançamentos, não duas partes", () => {
    const r = recibo([
      ["Aluguel", 100000, 0],
      ["Aluguel", 100000, 0],
      ["Condomínio", 50000, 0],
      ["Condomínio", 50000, 0],
    ]);
    const p = repasse([
      ["Aluguel", 100000, true],
      ["Aluguel", 100000, true],
      ["Condomínio", 50000, true],
      ["Condomínio", 50000, true],
      ["Taxa ADM./Aluguel", 10000, false],
    ]);
    expect(textos([r], [p])).toEqual([]);
  });

  it("aponta taxa ADM ausente ou com valor errado", () => {
    const sem = repasse([["Aluguel 03/12", 200000, true], ["IPTU 2026 10/10", 30000, true], ["Condomínio", 50000, true]]);
    expect(textos([RECIBO_NORMAL], [sem])).toEqual(["divergencia: Taxa ADM não descontada."]);
    const errada = repasse([
      ["Aluguel 03/12", 200000, true],
      ["IPTU 2026 10/10", 30000, true],
      ["Condomínio", 50000, true],
      ["Taxa ADM./Aluguel", 12000, false],
    ]);
    expect(textos([RECIBO_NORMAL], [errada])[0]).toMatch(/Taxa ADM de R\$ 120,00; o esperado é R\$ 100,00/);
  });

  it("linha \"Taxa Adm\" (sem /Aluguel) é a taxa ADM (15210)", () => {
    const ex = repasse(REPASSE_NORMAL.linhas.map((l) => [l.historico === "Taxa ADM./Aluguel" ? "Taxa Adm" : l.historico, l.bruto, l.credito > 0] as [string, number, boolean]));
    expect(textos([RECIBO_NORMAL], [ex])).toEqual([]);
    // "Taxa Adm" com outro texto depois não é a linha da taxa ADM.
    const outra = repasse(REPASSE_NORMAL.linhas.map((l) => [l.historico === "Taxa ADM./Aluguel" ? "Taxa Adm Condomínio" : l.historico, l.bruto, l.credito > 0] as [string, number, boolean]));
    expect(textos([RECIBO_NORMAL], [outra])).toContain("divergencia: Taxa ADM não descontada.");
  });

  it("taxa ADM sem linha de aluguel (acordo) vai para conferência manual", () => {
    const acordo = repasse([["Acordo ref. aos boletos Alugueis 1/12", 167052, true], ["Taxa ADM./Aluguel - DOC: 1", 8353, false]], {
      situacao: "Aluguel Garantido", // extrato sem recibo é normal: a conferência roda só com o extrato
    });
    expect(textos([], [acordo])).toContain(
      "manual: Taxa ADM de R$ 83,53 sem linha de aluguel (ex.: acordo): conferir manualmente o valor.",
    );
  });

  it("taxa ADM no recibo vai para conferência manual", () => {
    const r = recibo([...RECIBO_NORMAL.linhas.map((l) => [l.historico, l.debito, l.credito] as [string, number, number]), ["Taxa Adm", 5000, 0]]);
    expect(textos([r], [REPASSE_NORMAL])).toEqual([
      'manual: "Taxa Adm" (R$ 50,00) no recibo: só vale por acordo do contrato, conferir manualmente.',
    ]);
  });

  it("taxa de expediente repassada é divergência", () => {
    const p = repasse([...REPASSE_NORMAL.linhas.map((l) => [l.historico, l.bruto, l.credito > 0] as [string, number, boolean]), ["Taxa de Expediente", 750, true]]);
    expect(textos([RECIBO_NORMAL], [p])).toEqual(['divergencia: "Taxa de Expediente" (R$ 7,50) foi repassado, mas deveria ficar retido.']);
  });

  it('"Taxa Expediente" (sem "de") também fica retida (8867, 18/11/2026)', () => {
    const r = recibo([["Aluguel 03/12", 200000, 0], ["Taxa Expediente", 750, 0]]);
    const p = repasse([["Aluguel 03/12", 200000, true], ["Taxa ADM./Aluguel", 10000, false]]);
    expect(textos([r], [p])).toEqual([]);
  });

  it("honorário judicial fica sempre com a Special", () => {
    const r = recibo([["Aluguel 03/12", 200000, 0], ["Honorário Judicial 4/7", 51920, 0]]);
    const p = repasse([["Aluguel 03/12", 200000, true], ["Taxa ADM./Aluguel", 10000, false]]);
    expect(textos([r], [p])).toEqual([]);
    const repassou = repasse([...p.linhas.map((l) => [l.historico, l.bruto, l.credito > 0] as [string, number, boolean]), ["Honorário Judicial 4/7", 51920, true]]);
    expect(textos([r], [repassou])).toEqual(['divergencia: "Honorário Judicial 4/7" (R$ 519,20) foi repassado, mas deveria ficar retido.']);
  });

  it("abono e IRRF são débito ao proprietário", () => {
    const r = recibo([
      ["Aluguel", 200000, 0],
      ["Abono Aluguel 1/2", 0, 20000],
      ["IRRF (Imposto de Renda Retido na Fonte)", 0, 5000],
    ]);
    const ok = repasse([
      ["Aluguel", 200000, true],
      ["Abono Aluguel 1/2", 20000, false],
      ["IRRF (Imposto de Renda Retido na Fonte)", 5000, false],
      ["Taxa ADM./Aluguel", 9000, false],
    ]);
    expect(textos([r], [ok])).toEqual([]);
    const semAbono = repasse([
      ["Aluguel", 200000, true],
      ["IRRF (Imposto de Renda Retido na Fonte)", 5000, false],
      ["Taxa ADM./Aluguel", 10000, false],
    ]);
    expect(textos([r], [semAbono])).toEqual(['divergencia: "Abono Aluguel 1/2" de R$ 200,00 não foi debitado do proprietário.']);
  });

  it("intermediação: 100% do primeiro aluguel e multa não repassada", () => {
    const r = recibo([["Aluguel 01/12", 140000, 0], ["Multa", 2000, 0]]);
    const ok = repasse([["Aluguel 01/12", 140000, true], ["Taxa Intermediação", 140000, false]]);
    expect(textos([r], [ok])).toEqual([]);
    const comMulta = repasse([["Aluguel 01/12", 140000, true], ["Multa Ref.", 2000, true], ["Taxa Intermediação", 140000, false]]);
    expect(textos([r], [comMulta])[0]).toMatch(/^divergencia: Multa repassada/);
    const diferente = repasse([["Aluguel 01/12", 140000, true], ["Taxa Intermediação", 70000, false]]);
    expect(status([r], [diferente])).toEqual(["manual"]);
  });

  it("Contas PG Special: IPTU com crédito e débito na mesma linha fica retido (11039, 18/11/2026)", () => {
    const r = recibo([["Aluguel", 200000, 0], ["IPTU", 30000, 0]]);
    const p = repasse([["Aluguel", 200000, true], ["Taxa ADM./Aluguel", 10000, false]], { situacao: "Contas PG Special" });
    p.linhas.push({ vencimento: V, historico: "IPTU", bruto: 30000, participacao: "100,00", debito: 30000, credito: 30000 });
    expect(textos([r], [p])).toEqual([]);
    expect(status([r], [p])).toEqual(["ok"]);
  });

  it("Contas PG Special: retém condomínio e IPTU, repassa aluguel e multa, e certo fica ok (18/12/2026)", () => {
    const r = recibo([["Aluguel", 200000, 0], ["Condomínio", 50000, 0], ["IPTU", 30000, 0], ["Multa", 4000, 0]]);
    const ok = repasse(
      [["Aluguel", 200000, true], ["Multa Ref.", 4000, true], ["Taxa ADM./Aluguel", 10200, false]],
      { situacao: "Contas PG Special" },
    );
    expect(status([r], [ok])).toEqual(["ok"]);
    const repassouCond = repasse(
      [["Aluguel", 200000, true], ["Multa Ref.", 4000, true], ["Condomínio", 50000, true], ["Taxa ADM./Aluguel", 10200, false]],
      { situacao: "Contas PG Special" },
    );
    expect(textos([r], [repassouCond])).toContain('divergencia: "Condomínio" (R$ 500,00) foi repassado, mas deveria ficar retido.');
  });

  it("Jurídico e situação desconhecida vão para conferência manual sem outras regras", () => {
    const p = repasse([["Aluguel", 1, true]], { situacao: "Jurídico" });
    expect(textos([RECIBO_NORMAL], [p])).toEqual(["manual: Situação Jurídico: analisar manualmente."]);
    expect(status([RECIBO_NORMAL], [{ ...p, situacao: "Outra Coisa" }])).toEqual(["manual"]);
  });

  it("aluguel garantido: repasse sem recibo é normal", () => {
    const p = repasse([["Aluguel", 200000, true], ["Taxa ADM./Aluguel", 10000, false]], { situacao: "Aluguel Garantido" });
    expect(status([], [p])).toEqual(["ok"]);
    expect(status([], [{ ...p, situacao: "Normal" }])).toEqual(["sem_recibo"]);
  });

  it("sem par nos arquivos fica separado; vencimento diferente é divergência", () => {
    expect(status([RECIBO_NORMAL], [])).toEqual(["sem_extrato"]);
    expect(status([], [REPASSE_NORMAL])).toEqual(["sem_recibo"]);
    expect(textos([RECIBO_NORMAL], [])).toEqual([]);
    const outroVenc = { ...REPASSE_NORMAL, vencimento: "06/11/2026" };
    expect(textos([RECIBO_NORMAL], [outroVenc])[0]).toMatch(/^divergencia: Vencimento diferente/);
    // Repasse em duplicidade continua grave mesmo sem recibo enviado.
    expect(status([], [REPASSE_NORMAL, { ...REPASSE_NORMAL, numero: "2" }])).toEqual(["divergencia"]);
  });

  it("vencimentos diferentes na mesma competência não são duplicidade (inquilino devendo, 14990)", () => {
    const outro = { ...REPASSE_NORMAL, numero: "2", vencimento: "15/11/2026" };
    expect(textos([], [REPASSE_NORMAL, outro]).filter((t) => t.includes("Mais de um repasse"))).toEqual([]);
  });

  it("dois repasses na mesma competência para o mesmo contrato e proprietário", () => {
    const outro = { ...REPASSE_NORMAL, numero: "2" };
    expect(textos([RECIBO_NORMAL], [REPASSE_NORMAL, outro])[0]).toMatch(/^divergencia: Mais de um repasse na competência 10\/2026/);
  });

  it("mesmo proprietário duas vezes no mesmo vencimento, com competências diferentes, não sai da soma calado", () => {
    const p = repasse([["Aluguel", 100000, true]], { situacao: "Aluguel Garantido" });
    const casos = conferir([], [p, { ...p, numero: "2", competencia: "11/2026" }]);
    expect(casos.map((c) => c.status)).toEqual(["divergencia"]);
    expect(casos[0].apontamentos[0].texto).toMatch(/^Mais de um repasse nas competências 10\/2026 e 11\/2026/);
    expect(casos[0].duplicados?.map((d) => d.numero)).toEqual(["2"]);
  });

  it("dois boletos no mesmo vencimento, cada um com seu recibo e extrato, são conferidos separados (14682)", () => {
    const multa = recibo([["Multa Rescisória 50%", 100000, 0], ["Taxa de Expediente", 750, 0]], { pagina: 1 });
    const dif = recibo([["Dif. 8 dias aluguel", 30000, 0], ["Taxa de Expediente", 750, 0]], { pagina: 2 });
    const exMulta = repasse([["Multa Rescisória 50%", 100000, true], ["Taxa ADM./Aluguel", 5000, false]], { numero: "1", pagina: 1 });
    const exDif = repasse([["Dif. 8 dias aluguel", 30000, true], ["Taxa ADM./Aluguel", 1500, false]], { numero: "2", pagina: 2 });
    const casos = conferir([dif, multa], [exMulta, exDif]);
    expect(casos.map((c) => c.repasses.map((r) => r.valor))).toEqual([[28500], [95000]]);
    expect(casos.flatMap((c) => c.apontamentos).filter((a) => a.tipo === "divergencia")).toEqual([]);
    expect(totais(casos).geral).toBe(123500);
    // Recibos iguais: não dá para saber de qual é cada extrato, a duplicidade continua apontada.
    expect(status([multa, { ...multa, pagina: 2, pago: 1 }], [exMulta, { ...exMulta, numero: "2" }])).toEqual(["divergencia"]);
  });

  it("o mesmo recibo/extrato em dois arquivos não é duplicidade", () => {
    const copiaRecibo = { ...RECIBO_NORMAL, arquivo: "outro.pdf", pagina: 9 };
    const copiaRepasse = { ...REPASSE_NORMAL, arquivo: "outro.pdf", pagina: 9 };
    expect(textos([RECIBO_NORMAL, copiaRecibo], [REPASSE_NORMAL, copiaRepasse])).toEqual([]);
  });

  it("o mesmo extrato em duas versões diferentes é divergência, não some em silêncio", () => {
    const corrigido = repasse(
      [["Aluguel 03/12", 200000, true], ["IPTU 2026 10/10", 30000, true], ["Condomínio", 50000, true], ["Taxa ADM./Aluguel", 10000, false], ["Água", 1000, true]],
      { arquivo: "corrigido.pdf" },
    );
    expect(textos([RECIBO_NORMAL], [REPASSE_NORMAL, corrigido]).filter((t) => t.startsWith("divergencia: Extrato"))).toEqual([
      "divergencia: Extrato de repasse nº 1 (DONO) veio em duas versões diferentes: fica fora da soma. Use “Adicionar ou trocar extratos” com a versão certa.",
    ]);
  });

  it("duas versões do mesmo extrato ficam fora da soma e aparecem as duas", () => {
    const corrigido = { ...REPASSE_NORMAL, arquivo: "corrigido.pdf", pago: REPASSE_NORMAL.pago + 7000, linhas: [...REPASSE_NORMAL.linhas] };
    const [c] = conferir([RECIBO_NORMAL], [REPASSE_NORMAL, corrigido]);
    expect(c.repasses).toEqual([]);
    expect(c.versoes?.map((v) => v.valor)).toEqual([REPASSE_NORMAL.pago, REPASSE_NORMAL.pago + 7000]);
    expect(totais([c]).geral).toBe(0);
  });

  it("falta de parte dos proprietários é avisada mesmo em situação não prevista (Sinistro)", () => {
    const r = recibo([["Aluguel 10/12", 200000, 0]]);
    const metade = repasse([["Aluguel 10/12", 200000, true, 0.5], ["Taxa ADM./Aluguel", 10000, false, 0.5]], { situacao: "Sinistro" });
    expect(textos([r], [metade])).toContain(
      "divergencia: Falta o extrato de parte dos proprietários deste contrato: a parte deles não entrou no pagamento. Cada parte enviada foi conferida pelo percentual.",
    );
  });

  it("vários proprietários: tolera 1 centavo de arredondamento por proprietário", () => {
    const r = recibo([["Aluguel", 255402, 0]]);
    const dono = (nome: string, numero: string, aluguel: number, adm: number) => ({
      ...repasse([["Aluguel", 255402, true], ["Taxa ADM./Aluguel", 12770, false]]),
      proprietario: nome,
      numero,
      linhas: [
        { vencimento: V, historico: "Aluguel", bruto: 255402, participacao: "33,33", debito: 0, credito: aluguel },
        { vencimento: V, historico: "Taxa ADM./Aluguel", bruto: 12770, participacao: "33,33", debito: adm, credito: 0 },
      ],
      pago: aluguel - adm,
    });
    const ok = [dono("A", "1", 85134, 4257), dono("B", "2", 85134, 4257), dono("C", "3", 85133, 4257)];
    expect(textos([r], ok)).toEqual([]);
    const errado = [dono("A", "1", 85134, 4257), dono("B", "2", 85134, 4257), dono("C", "3", 85100, 4257)];
    expect(textos([r], errado)[0]).toMatch(/as partes dos proprietários somam/);
  });

  it("só um dos proprietários enviado: confere a parte dele pelo percentual", () => {
    const r = recibo([["Aluguel", 906027, 0]]);
    const so = (aluguel: number) => ({
      ...repasse([]),
      linhas: [
        { vencimento: V, historico: "Aluguel", bruto: 906027, participacao: "33,33", debito: 0, credito: aluguel },
        { vencimento: V, historico: "Taxa ADM./Aluguel", bruto: 45301, participacao: "33,33", debito: 15100, credito: 0 },
      ],
      pago: aluguel - 15100,
    });
    // Caso real: NIDO calcula 33,333…% (3.020,06) e imprime 33,33% (3.019,79).
    // Falta explicada (represado, removido, já pago): só aviso.
    const [ok] = conferir([r], [so(302006)], new Set(["100"]));
    expect(ok.status).toBe("ok");
    expect(ok.apontamentos.map((a) => a.tipo)).toEqual(["aviso"]);
    expect(textos([r], [so(250000)])[0]).toMatch(/^divergencia: "Aluguel": parte de R\$ 2\.500,00 não confere com 33,33%/);
    // Sem motivo (12344, 26/11/2026): a outra parte não seria paga, então é divergência.
    const [falta] = conferir([r], [so(302006)]);
    expect(falta.status).toBe("divergencia");
    expect(falta.apontamentos.map((a) => a.texto)).toEqual([expect.stringMatching(/^Falta o extrato de parte dos proprietários/)]);
  });

  it("metade removida pela pessoa: a outra metade fica só com aviso", () => {
    const metade = (proprietario: string, numero: string) =>
      repasse([["Aluguel", 200000, true, 0.5], ["Taxa ADM./Aluguel", 10000, false, 0.5]], { numero, proprietario });
    const a = metade("A", "1");
    const b = metade("B", "2");
    const r = recibo([["Aluguel", 200000, 0]]);
    expect(conferirSem([r], [a, b], new Set()).map((c) => c.status)).toEqual(["ok"]);
    const [c] = conferirSem([r], [a, b], new Set([idRepasse(b)]));
    expect(c.status).toBe("ok");
    expect(c.apontamentos.map((x) => x.tipo)).toEqual(["aviso"]);
    // Sem remover, só com uma metade no arquivo: divergência.
    expect(conferir([r], [a]).map((x) => x.status)).toEqual(["divergencia"]);
  });

  it("pré-cadastro: repassa sem taxa ADM quando recibo bate em proprietário, endereço e contrato", () => {
    const r = recibo([["Depósito Caução", 1050000, 0]]);
    const p = repasse([["Depósito Caução", 1050000, true]], { situacao: "PRE-CADASTRO" });
    expect(status([r], [p])).toEqual(["ok"]);
    expect(status([{ ...r, locador: "OUTRA PESSOA" }], [p])).toEqual(["manual"]);
    expect(status([], [p])).toEqual(["manual"]);
    const comAdm = repasse([["Depósito Caução", 1050000, true], ["Taxa ADM./Aluguel", 1000, false]], { situacao: "PRE-CADASTRO" });
    expect(status([r], [comAdm])).toEqual(["divergencia"]);
  });

  it("depósito caução: conferido com o do recibo, só de um lado é divergência, sem recibo avisa", () => {
    const pre = { situacao: "PRE-CADASTRO" };
    const caucao = (c: ReturnType<typeof conferir>[number]) => c.caucao && `${c.caucao.tipo}: ${c.caucao.texto}`.replace(/\u00a0/g, " ");
    const [igual] = conferir([recibo([["Depósito Caução", 1050000, 0]])], [repasse([["Depósito Caução", 1050000, true]], pre)]);
    expect([igual.status, caucao(igual)]).toEqual(["ok", "ok: Depósito caução de R$ 10.500,00 igual ao do recibo."]);
    expect(igual.conferidos).toContain(igual.caucao!.texto);
    // Valor diferente: uma divergência só, a da caução (a conferência linha a linha não repete).
    expect(textos([recibo([["Depósito Caução", 1050000, 0]])], [repasse([["Depósito Caução", 1000000, true]], pre)])).toEqual([
      "divergencia: Depósito caução diferente do recibo: recibo R$ 10.500,00, extrato de repasse R$ 10.000,00.",
    ]);
    // Só no recibo, junto com o aluguel.
    const [soRecibo] = conferir([linhasRecibo([["Depósito Caução", 600000, 0]])], [REPASSE_NORMAL]);
    expect([soRecibo.status, caucao(soRecibo)]).toEqual(["divergencia", "divergencia: Depósito caução diferente do recibo: recibo R$ 6.000,00, extrato de repasse R$ 0,00."]);
    // Só no extrato.
    expect(textos([RECIBO_NORMAL], [linhasRepasse([["Depósito Caução", 600000, true]])])).toEqual([
      "divergencia: Depósito caução diferente do recibo: recibo R$ 0,00, extrato de repasse R$ 6.000,00.",
    ]);
    // Contrato partilhado: vale o total do lançamento, não a parte de cada um.
    const metade = (proprietario: string, numero: string) => repasse([["Depósito Caução", 600000, true, 0.5]], { ...pre, proprietario, numero });
    expect(conferir([recibo([["Depósito Caução", 600000, 0]], { locador: "A" })], [metade("A", "1"), metade("B", "2")])[0].caucao?.tipo).toBe("ok");
    // Sem recibo (Aluguel Garantido): aviso, sem mudar o status.
    const [semRecibo] = conferir([], [repasse([["Depósito Caução", 300000, true]], { situacao: "Aluguel Garantido" })]);
    expect([semRecibo.status, caucao(semRecibo)]).toEqual(["ok", "aviso: Depósito caução de R$ 3.000,00 sem recibo para comparar: a caução não foi conferida."]);
    // Sem caução de nenhum lado: nada.
    expect(conferir([RECIBO_NORMAL], [REPASSE_NORMAL])[0].caucao).toBeUndefined();
    // Contas PG Special retém a caução como o resto (regra de antes, sem conferência à parte).
    const special = conferir([recibo([["Aluguel", 200000, 0], ["Depósito Caução", 600000, 0]])], [repasse([["Aluguel", 200000, true], ["Taxa ADM./Aluguel", 10000, false]], { situacao: "Contas PG Special" })]);
    expect([special[0].status, special[0].caucao]).toEqual(["ok", undefined]);
  });

  it("depósito caução não pode ter débito: nem na linha da caução, nem no extrato só de caução", () => {
    const pre = { situacao: "PRE-CADASTRO" };
    const caucao = (r: Recibo[], p: Repasse[]) => conferir(r, p).map((c) => [c.status, c.caucao?.texto.replace(/ /g, " ")])[0];
    const r = recibo([["Depósito Caução", 300000, 0]]);
    // Extrato só de caução com uma taxa descontada (mesmo sem recibo).
    const comTaxa = repasse([["Depósito Caução", 300000, true], ["Vistoria", 20000, false]], pre);
    const msg = 'Débito em depósito caução: "Vistoria" R$ 200,00. A caução vai inteira ao proprietário, sem débito.';
    expect(caucao([r], [comTaxa])).toEqual(["divergencia", msg]);
    expect(caucao([], [comTaxa])).toEqual(["divergencia", msg]);
    // Débito na própria linha da caução, mesmo com aluguel no extrato.
    expect(caucao([linhasRecibo([["Depósito Caução", 300000, 0]])], [linhasRepasse([["Depósito Caução", 300000, false]])])).toEqual([
      "divergencia",
      'Débito em depósito caução: "Depósito Caução" R$ 3.000,00. A caução vai inteira ao proprietário, sem débito.',
    ]);
    // Formato do NIDO (exemplo de 17/12/2026, dados fictícios): o débito do PAGAMENTO é o pagamento, não débito da caução.
    const extrato = (debito = "") =>
      lerRepasses([
        {
          numero: 1,
          texto: `Extrato de Repasse
FULANO - (ID: 1) CPF: 000.000.000-00 FULANO - (ID: 1) CPF: 000.000.000-00
Contrato 100 - R Exemplo Nº 1 Contrato 100 - R Exemplo Nº 1   Situação: Normal Situação: Normal
INQ.: CPF: 000.000.000-00 - CICLANO INQ.: CPF: 000.000.000-00 - CICLANO   Taxa Adm: 6,0000 % Taxa Adm: 6,0000 %
Repasse: Repasse:   1 - Competência: 11/2026 1 - Competência: 11/2026
23/12/2026   Depósito Caução   4.000,00   100,00%   0,00   4.000,00
${debito}18/12/2026   PAGAMENTO AGUARDANDO EFETIVAÇÃO PAGAMENTO AGUARDANDO EFETIVAÇÃO   4.000,00   100,00%   4.000,00   0,00
Total de débitos e créditos Total de débitos e créditos   0,00 0,00   4.000,00 4.000,00 `,
        },
      ]);
    const doNido = recibo([["Depósito Caução", 400000, 0]], { vencimento: "23/12/2026" });
    expect(caucao([doNido], extrato())).toEqual(["ok", "Depósito caução de R$ 4.000,00 igual ao do recibo."]);
    expect(caucao([doNido], extrato("23/12/2026   Taxa de Repasse   200,00   100,00%   200,00   0,00\n"))[0]).toBe("divergencia");
    // Caução junto com aluguel: a taxa ADM do aluguel não é débito da caução.
    expect(caucao([linhasRecibo([["Depósito Caução", 300000, 0]])], [linhasRepasse([["Depósito Caução", 300000, true]])])).toEqual([
      "ok",
      "Depósito caução de R$ 3.000,00 igual ao do recibo.",
    ]);
  });

  const linhasRecibo = (extra: [string, number, number][]) =>
    recibo([...RECIBO_NORMAL.linhas.map((l) => [l.historico, l.debito, l.credito] as [string, number, number]), ...extra]);
  const linhasRepasse = (extra: [string, number, boolean][]) =>
    repasse([...REPASSE_NORMAL.linhas.map((l) => [l.historico, l.bruto, l.credito > 0] as [string, number, boolean]), ...extra]);

  it("taxas pagas pelo inquilino ficam retidas", () => {
    const r = linhasRecibo([
      ["Serviço de Despachante", 5000, 0],
      ["Serviço Despachante Enel/Sabesp", 15000, 0], // caso real, contrato 15259
      ["Taxa Assinatura Digital", 3000, 0],
      ["Taxa Boleto", 350, 0],
      ["Matrícula Atualizada", 6000, 0],
      ["Seguro Incêndio 1/4", 7522, 0],
      ["Seguro Fiança 22/29", 9000, 0],
      ["Seguro Essencial 8/11", 5000, 0],
    ]);
    expect(textos([r], [REPASSE_NORMAL])).toEqual([]);
    expect(textos([r], [linhasRepasse([["Serviço de Despachante", 5000, true]])])).toEqual([
      'divergencia: "Serviço de Despachante" (R$ 50,00) foi repassado, mas deveria ficar retido.',
    ]);
  });

  it("seguro repassado é divergência", () => {
    const r = linhasRecibo([["Seguro Fiança 1/12", 9000, 0]]);
    expect(textos([r], [linhasRepasse([["Seguro Fiança 1/12", 9000, true]])])).toEqual([
      'divergencia: "Seguro Fiança 1/12" (R$ 90,00) foi repassado, mas deveria ficar retido.',
    ]);
  });

  it("multa de seguro/incêndio fica retida", () => {
    const r = linhasRecibo([["Multa Seguro Incêndio", 4000, 0]]);
    expect(textos([r], [REPASSE_NORMAL])).toEqual([]);
    expect(textos([r], [linhasRepasse([["Multa Seguro Incêndio", 4000, true]])])).toEqual([
      'divergencia: "Multa Seguro Incêndio" (R$ 40,00) foi repassado, mas deveria ficar retido.',
    ]);
  });

  it("multa de fiança fica retida", () => {
    const r = linhasRecibo([["Multa Fiança", 4000, 0]]);
    expect(textos([r], [linhasRepasse([["Multa Fiança", 4000, true]])])).toEqual([
      'divergencia: "Multa Fiança" (R$ 40,00) foi repassado, mas deveria ficar retido.',
    ]);
  });

  it("seguro condominial só pode ser repassado à FX e à CAVA", () => {
    const r = linhasRecibo([["Seguro condominial 2/6", 3137, 0]]);
    const p = linhasRepasse([["Seguro condominial 2/6", 3137, true]]);
    const cava = { ...p, proprietario: "CAVA EMPREENDIMENTOS IMOBILIÁRIOS E PARTICIPAÇÕES LTDA" };
    expect(textos([r], [cava])).toEqual([]);
    expect(textos([r], [p])).toEqual([
      'divergencia: Seguro condominial ("Seguro condominial 2/6", R$ 31,37) repassado a DONO: só FX e CAVA recebem.',
    ]);
  });

  it("taxa de repasse, renovação e vistoria podem ser descontadas do proprietário", () => {
    const p = linhasRepasse([["Taxa de Repasse", 1000, false], ["Taxa de Renovação", 20000, false], ["Vistoria", 15000, false]]);
    expect(textos([RECIBO_NORMAL], [p])).toEqual([]);
    const r3 = linhasRecibo([["Desconto ref. diferença água setembro 1/1", 6077, 0]]);
    expect(textos([r3], [REPASSE_NORMAL])).toEqual([]);
    const r2 = linhasRecibo([["Dif. consumo agua", 6077, 0]]);
    const p2 = linhasRepasse([["Dif. consumo agua", 6077, true]]);
    expect(textos([r2], [p2])).toEqual([]);
    expect(textos([r2], [REPASSE_NORMAL])).toEqual([]);
    expect(textos([RECIBO_NORMAL], [p2])).toEqual([]);
  });

  it("lançamento com 'diferença' vai para conferência manual", () => {
    const r = linhasRecibo([["Diferença de aluguel", 6077, 0]]);
    const p = linhasRepasse([["Diferença de aluguel", 6077, true]]);
    expect(textos([r], [p])).toEqual(['manual: "Diferença de aluguel" (R$ 60,77) no extrato: conferir manualmente.']);
    expect(textos([r], [REPASSE_NORMAL])).toEqual(['manual: "Diferença de aluguel" (R$ 60,77) no recibo: conferir manualmente.']);
  });

  it("diferença de consumo passa como certa, com ou sem repasse", () => {
    const r = linhasRecibo([["Diferença consumos outubro", 6077, 0]]);
    const p = linhasRepasse([["Diferença consumos outubro", 6077, true]]);
    expect(textos([r], [p])).toEqual([]);
    expect(textos([r], [REPASSE_NORMAL])).toEqual([]);
    expect(textos([RECIBO_NORMAL], [p])).toEqual([]);
    // Lista para o card "Diferença de consumo": o mesmo lançamento no recibo e no extrato sai uma vez.
    expect(conferir([r], [p])[0].consumo?.map((t) => t.replace(/\u00a0/g, " "))).toEqual(['"Diferença consumos outubro" (R$ 60,77)']);
    expect(conferir([RECIBO_NORMAL], [REPASSE_NORMAL])[0].consumo).toBeUndefined();
  });

  it("débito ao proprietário sem origem no recibo é só aviso", () => {
    const p = repasse([...REPASSE_NORMAL.linhas.map((l) => [l.historico, l.bruto, l.credito > 0] as [string, number, boolean]), ["Fundo de Reserva", 5500, false]]);
    const [caso] = conferir([RECIBO_NORMAL], [p]);
    expect(caso.status).toBe("ok");
    expect(caso.apontamentos[0].tipo).toBe("aviso");
  });
});

describe("jaPagosAntes", () => {
  it("acha o extrato que já veio num lote anterior pelo número e proprietário, mesmo com outro valor", () => {
    const agora = repasse([["Aluguel", 672186, true]], { contrato: "14793", numero: "361775" });
    const outro = repasse([["Aluguel", 1000, true]], { contrato: "2", numero: "2" });
    const antes = repasse([["Aluguel", 709686, true]], { contrato: "14793", numero: "361775", arquivo: "lote-16.pdf" });
    const achados = jaPagosAntes([agora, agora, outro], [antes, { ...outro, numero: "" , proprietario: "OUTRO" }]);
    expect(achados).toMatchObject([{ id: idRepasse(agora), contrato: "14793", valor: 672186, valorAntes: 709686 }]);
    // Fora da soma: some do relatório até a pessoa liberar.
    expect(conferirSem([], [agora, outro], new Set(achados.map((j) => j.id))).flatMap((c) => c.repasses.map((r) => r.valor))).toEqual([1000]);
  });
  it("leva a soma das linhas de cada extrato para o relatório", () => {
    const [c] = conferir([], [{ ...repasse([["Aluguel", 1000, true]]), pago: 999 }]);
    expect(c.repasses[0]).toMatchObject({ valor: 999, liquido: 1000 });
  });
});

describe("separarRepresados", () => {
  const rA = repasse([["Aluguel", 100000, true]], { contrato: "1", proprietario: "JOSÉ DA SILVA", numero: "10" });
  const rB = repasse([["Aluguel", 50000, true]], { contrato: "2", proprietario: "MARIA SOUZA", numero: "20" });
  // Contrato 3 dividido: uma parte é de represado, a outra não.
  const rC1 = repasse([["Aluguel", 30000, true]], { contrato: "3", proprietario: "JOSE DA SILVA", numero: "31" });
  const rC2 = repasse([["Aluguel", 30000, true]], { contrato: "3", proprietario: "MARIA SOUZA", numero: "32" });
  const rec = (contrato: string) => recibo([["Aluguel", 100000, 0]], { contrato });
  const recibos = [rec("1"), rec("2"), rec("3"), rec("4")];

  it("tira os extratos dos nomes da lista (sem acento/maiúscula) e leva os recibos dos mesmos contratos", () => {
    const s = separarRepresados(recibos, [rA, rB, rC1, rC2], ["jose da silva"], []);
    expect(s.ficam.repasses).toEqual([rB, rC2]);
    expect(s.ficam.recibos.map((r) => r.contrato)).toEqual(["2", "3", "4"]);
    expect(s.guardar.repasses).toEqual([rA, rC1]);
    expect(s.guardar.recibos.map((r) => r.contrato)).toEqual(["1", "3"]);
    expect(s.separados).toEqual([rA, rC1]);
  });

  it("não guarda de novo a mesma cópia (mesmo vinda de outro arquivo ou com campos em outra ordem); versão nova é guardada", () => {
    const jaNoBanco = JSON.parse(JSON.stringify({ ...rA, arquivo: "outro.pdf", pagina: 9 }));
    const reordenado = Object.fromEntries(Object.entries(jaNoBanco).reverse()) as Repasse;
    const versaoNova = { ...rA, pago: 99999 };
    const s = separarRepresados([], [rA, rA, versaoNova], ["José da Silva"], [reordenado]);
    expect(s.guardar.repasses).toEqual([versaoNova]);
    expect(s.ficam.repasses).toEqual([]);
  });

  it("sem nomes na lista, nada muda", () => {
    const s = separarRepresados(recibos, [rA, rB], [], []);
    expect(s.ficam).toEqual({ recibos, repasses: [rA, rB] });
    expect(s.guardar).toEqual({ recibos: [], repasses: [] });
  });
});

describe("caixaDoExtrato", () => {
  // tio em "amaral" (com a esposa) e "teixeira" (com os sobrinhos); sobrinhos em "teixeira" e "sobrinhos" (só eles).
  const tamanho = (k: string) => ({ amaral: 2, teixeira: 4, sobrinhos: 3 })[k] ?? 0;
  const tio = ["amaral", "teixeira"];
  const sobrinho = ["teixeira", "sobrinhos"];
  it("vai para a menor caixa com todos os donos do contrato", () => {
    expect(caixaDoExtrato(tio, [sobrinho], tamanho)).toBe("teixeira");
    expect(caixaDoExtrato(sobrinho, [tio, sobrinho], tamanho)).toBe("teixeira");
    expect(caixaDoExtrato(sobrinho, [sobrinho], tamanho)).toBe("sobrinhos");
    expect(caixaDoExtrato(sobrinho, [], tamanho)).toBe("sobrinhos");
    expect(caixaDoExtrato(tio, [["amaral"]], tamanho)).toBe("amaral");
    expect(caixaDoExtrato(tio, [], tamanho)).toBe("amaral");
  });
  it("sem caixa com todos, fica na primeira", () => {
    expect(caixaDoExtrato(tio, [["outra"]], tamanho)).toBe("amaral");
  });
});

describe("todo extrato sai em um lugar só (alerta de bug)", () => {
  it("conferência normal, duas versões e duplicidade: nada perdido nem repetido", () => {
    const a = repasse([["Aluguel", 100000, true]], { numero: "1" });
    const v2 = { ...a, pago: 1 }; // mesma nº e proprietário, conteúdo diferente
    const dup = repasse([["Aluguel", 100000, true]], { numero: "2" }); // mesmo proprietário e competência
    for (const entrada of [[REPASSE_NORMAL], [a, v2], [a, dup]]) {
      const casos = conferir([recibo([["Aluguel", 100000, 0]])], entrada);
      expect(extratosSemDestino(entrada, casos)).toEqual({ perdidos: [], repetidos: [] });
    }
    const [c] = conferir([], [a, dup]);
    expect(c.duplicados?.map((d) => d.numero)).toEqual(["2"]);
  });

  it("acusa extrato que sumiu ou que aparece duas vezes", () => {
    const casos = conferir([RECIBO_NORMAL], [REPASSE_NORMAL]);
    const outro = { ...REPASSE_NORMAL, contrato: "200", numero: "9" };
    expect(extratosSemDestino([REPASSE_NORMAL, outro], casos).perdidos).toEqual([{ contrato: "200", numero: "9" }]);
    expect(extratosSemDestino([REPASSE_NORMAL], [...casos, ...casos]).repetidos).toEqual([{ contrato: "100", numero: "1" }]);
  });
});

describe("total do NIDO × soma do app", () => {
  const fora = [
    { motivo: "Duas versões", contrato: "15233", descricao: "extrato 1", valor: 7000 },
    { motivo: "Depósito caução", contrato: "1", descricao: "", valor: 3000 },
    { motivo: "Depósito caução", contrato: "2", descricao: "", valor: 4000 },
  ];
  const manual = [{ motivo: "Lançamento manual", contrato: "", descricao: "", valor: 500 }];

  it("cópia idêntica de extrato na soma vira candidata (conta uma vez, a soma à mão conta duas)", () => {
    const a = repasse([["Aluguel", 93374, false]], { numero: "364164" });
    const b = repasse([["Aluguel", 50000, false]], { numero: "2" });
    expect(copiasRepetidas([a, b, { ...a, arquivo: "outro.pdf" }, b], new Set([idRepasse(a)]))).toEqual([{ ...a, arquivo: "outro.pdf" }]);
  });

  it("bate certinho: diferença zero e nada a explicar", () => {
    expect(compararComNido(100000, 100000, fora, manual)).toEqual({ diferenca: 0, candidatos: [], explica: { itens: [], grupos: [], combinacoes: [] } });
  });

  it("app soma menos: acha o item e o grupo com o valor exato da diferença", () => {
    const r = compararComNido(107000, 100000, fora, manual);
    expect(r.diferenca).toBe(7000);
    expect(r.explica.itens.map((i) => i.contrato)).toEqual(["15233"]);
    expect(r.explica.grupos).toEqual(["Depósito caução"]); // 30,00 + 40,00
  });

  it("app soma mais: procura no que entrou a mais (lançamento manual)", () => {
    const r = compararComNido(99500, 100000, fora, manual);
    expect(r.diferenca).toBe(-500);
    expect(r.explica.itens).toEqual(manual);
  });

  it("diferença sem explicação: devolve os candidatos para procurar à mão", () => {
    const r = compararComNido(100100, 100000, fora, manual);
    expect(r.explica).toEqual({ itens: [], grupos: [], combinacoes: [] });
    expect(r.candidatos).toHaveLength(3);
  });

  it("nenhum item nem motivo explica: acha pares e trios de motivos diferentes", () => {
    expect(compararComNido(110000, 100000, fora, manual).explica.combinacoes.map((g) => g.map((c) => c.contrato))).toEqual([["15233", "1"]]);
    expect(compararComNido(114000, 100000, fora, manual).explica.combinacoes.map((g) => g.length)).toEqual([3]);
    // Item ou grupo exato já explica: não procura combinações.
    expect(compararComNido(107000, 100000, fora, manual).explica.combinacoes).toEqual([]);
  });
});

describe("parte que falta em contrato partilhado", () => {
  const metade = (proprietario: string, numero: string) =>
    repasse([["Aluguel", 200001, true, 0.5], ["Taxa ADM./Aluguel", 10001, false, 0.5]], { numero, proprietario });
  const r = recibo([["Aluguel", 200001, 0]]);

  it("estima a parte de quem não veio e entra na comparação com o NIDO", () => {
    const a = metade("A", "1");
    const [c] = conferir([r], [a]);
    // Aluguel 2.000,01 − 1.000,01 = 1.000,00; taxa 100,01 − 50,01 = 50,00 → 950,00 (1 centavo de folga por lançamento).
    expect(c.parteFaltando).toEqual({ valor: 95000, tolerancia: 2 });
    const candidato = { motivo: "Falta", contrato: "100", descricao: "", ...c.parteFaltando! };
    expect(compararComNido(a.pago + 95001, a.pago, [candidato], []).explica.itens).toHaveLength(1);
    expect(compararComNido(a.pago + 95010, a.pago, [candidato], []).explica.itens).toHaveLength(0);
  });

  it("com todos os proprietários, ou falta explicada (removido, represado), não estima nada", () => {
    expect(conferir([r], [metade("A", "1"), metade("B", "2")])[0].parteFaltando).toBeUndefined();
    expect(conferir([r], [metade("A", "1")], new Set(["100"]))[0].parteFaltando).toBeUndefined();
    expect(parteQueFalta([repasse([["Aluguel", 1000, true]])])).toBeNull();
  });
});

describe("caucaoDe", () => {
  it("soma só as linhas de depósito caução", () => {
    expect(caucaoDe(repasse([["Aluguel", 100000, true], ["Depósito Caução", 300000, true], ["Taxa ADM./Aluguel", 10000, false]]))).toBe(300000);
    expect(caucaoDe(repasse([["Aluguel", 100000, true]]))).toBe(0);
  });
});

describe("somarRepresados e totalDoDia", () => {
  it("represados sem caução, caução à parte, e o dia soma tudo uma vez só", () => {
    const comCaucao = repasse([["Aluguel", 100000, true], ["Depósito Caução", 300000, true]]);
    const semCaucao = repasse([["Aluguel", 50000, true]], { numero: "2" });
    const rep = somarRepresados([comCaucao, semCaucao]);
    expect(rep).toEqual({ valor: 150000, caucao: 300000 });
    // Total a repassar 1.000,00 + caução da conferência 200,00 + represados 1.500,00 + caução deles 3.000,00
    expect(totalDoDia(100000, 20000, rep)).toBe(570000);
    expect(somarRepresados([])).toEqual({ valor: 0, caucao: 0 });
  });
});

describe("trocarRepasses", () => {
  const meia = (numero: string, proprietario: string) => repasse([["Aluguel", 100000, true, 0.5]], { numero, proprietario });
  const numeros = (rs: Repasse[]) => rs.map((r) => r.numero);

  it("mantém a parte do outro proprietário e troca a versão do mesmo", () => {
    expect(numeros(trocarRepasses([meia("1", "ANA")], [meia("2", "BIA")]))).toEqual(["1", "2"]);
    expect(numeros(trocarRepasses([meia("1", "ANA"), meia("2", "BIA")], [meia("3", "Ana")]))).toEqual(["2", "3"]);
  });

  it("sem divisão, o novo substitui mesmo com outro nome; outro vencimento fica", () => {
    const inteiro = (numero: string, proprietario: string, extra = {}) => repasse([["Aluguel", 100000, true]], { numero, proprietario, ...extra });
    const antigos = [inteiro("1", "ANA"), inteiro("2", "ANA", { vencimento: "01/01/2000" })];
    expect(numeros(trocarRepasses(antigos, [inteiro("3", "BIA")]))).toEqual(["2", "3"]);
  });
});
