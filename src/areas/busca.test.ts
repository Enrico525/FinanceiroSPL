// Testes trazidos do test.js do repositório Confer-ncia-reas (base fictícia).
import { describe, expect, it } from "vitest";
import { buildIndex, buscarTodos, extractAddresses, lookup, resultadoCsv, splitLine } from "./busca";

const idx = buildIndex({
  cols: ["sql", "logradouro", "numero", "complemento", "bairro", "cep", "area", "zona", "vm2", "n"],
  rows: [
    ["085.123.0001-1", "AV DAS NACOES UNIDAS", "12901", "", "BROOKLIN", "04578-000", 25000, 0, 3000, 1],
    ["010.020.0030-4", "R VINTE E CINCO DE MARCO", "100", "", "SE", "01021-000", 1200, 800, 5000, 1],
    ["020.030.0040-5", "R 25 DE MARCO", "300", "", "SE", "01021-000", 1500, 0, 5000, 1],
    ["030.040.0050-6", "R DR ARNALDO", "455", "", "CERQUEIRA CESAR", "01246-903", 9000, "ZEU / ZM", 4000, 1],
    ["124.030.0019-0", "AV JORN PAULO ZINGG", "1225", "", "VILA JARAGUA", "05157-030", 4646, 0, 900, 1],
    ["067.170.0028-7", "R PDE LEAO PERUCHE", "445", "", "TUCURUVI", "02309-130", 775, 0, 900, 1],
    ["083.031.0051-3", "R FERNAO DIAS", "210", "", "", "", 538, 0, 900, 1],
  ],
});

describe("lookup", () => {
  it("acha pelo nome e número, com abreviações e títulos", () => {
    expect(lookup(idx, "Avenida das Nações Unidas, 12901").status).toBe("Encontrado");
    expect(lookup(idx, "Av. Nações Unidas nº 12901 - Brooklin").hits[0].sql).toBe("085.123.0001-1");
    expect(lookup(idx, "Rua 25 de Março, 300").hits[0].sql).toBe("020.030.0040-5"); // número no nome da rua
    expect(lookup(idx, "Rua Doutor Arnaldo 455").status).toBe("Encontrado"); // título abreviado x por extenso
    expect(lookup(idx, "Rua Dr Arnaldu 455").status).toBe("Encontrado"); // 1 letra de diferença
    expect(lookup(idx, "Rua Dr Arnaldo 455").hits[0].zona).toBe("ZEU / ZM");
    expect(lookup(idx, "Avenida Jornalista Paulo Zingg, 1225").status).toBe("Encontrado"); // JORN no cadastro
    expect(lookup(idx, "Rua Padre Leão Peruche, 445").status).toBe("Encontrado"); // PDE no cadastro
    const condessa = buildIndex({ cols: ["sql", "logradouro", "numero"], rows: [["062.1", "AV CDSSA ELISABETH DE ROBIANO", "1792"]] });
    expect(lookup(condessa, "Av. Condessa Elisabeth de Robiano, 1792").status).toBe("Encontrado");
  });

  it("aproxima o número, recusa nome parcial e sinaliza sem número", () => {
    expect(lookup(idx, "Av Nacoes Unidas 12950").status).toMatch(/^Aproximado/);
    expect(lookup(idx, "Rua Inexistente 10").status).toBe("Não encontrado");
    expect(lookup(idx, "Av Nacoes Unidas 99999").status).toMatch(/número não/);
    expect(lookup(idx, "Rua Doutor Arnaldo Silva 455").status).toBe("Não encontrado"); // só parte das palavras não basta
    expect(lookup(idx, "Av Nacoes Unidas km 12").status).toMatch(/Sem número/);
    expect(lookup(idx, "Rodovia Fernão Dias, s/n - Km 84 - Tremembé").hits).toHaveLength(0);
    expect(lookup(idx, "Avenida das Nações Unidas - Brooklin").status).toBe("Sem número — conferir");
  });

  it("lote sem zona (0 na base) fica sem zoneamento", () => {
    expect(lookup(idx, "Rua 25 de Março, 300").hits[0].zona).toBe("");
  });
});

describe("extractAddresses", () => {
  it("pega só linhas com endereço e número", () => {
    expect(extractAddresses("Imóvel 1: Avenida das Nações Unidas, 12901 - Área 25.000 m²\nTexto qualquer sobre a rua sem número\nR. Dr. Arnaldo, 455")).toHaveLength(2);
  });

  it("nome na linha de cima e telefone no fim", () => {
    const lista = extractAddresses(
      "Motéis ZONA NORTE\n\nAlphis Motel\nAvenida Coronel Sezefredo Fagundes, 8150 - Tucuruvi Fone: 11 2995-2316 | 2206-8566\n\nMotel Eskimó Rua Estela Borges Morato, 271 - Freguesia do Ó - São Paulo, SP Fone: 11 3931-0645",
    );
    expect(lista).toEqual(["Alphis Motel | Avenida Coronel Sezefredo Fagundes, 8150 - Tucuruvi", "Motel Eskimó | Rua Estela Borges Morato, 271 - Freguesia do Ó - São Paulo, SP"]);
    expect(splitLine(lista[0])).toEqual({ nome: "Alphis Motel", end: "Avenida Coronel Sezefredo Fagundes, 8150 - Tucuruvi" });
    expect(splitLine("Rua X, 10")).toEqual({ nome: "", end: "Rua X, 10" });
  });

  it("separa nome grudado no endereço sem quebrar o Dr.", () => {
    expect(extractAddresses("Motéis ZONA NORTE\n\nAffinity MotelRua Doutor Vidal Reis, 150 - Parque Novo Mundo Fone: 11 2967-2153\n\nMotel Makaku'sRua da Coroa, 1400 - Vila Guilherme\n\nHotel CantareiraAvenida Parada Pinto, 1740")).toEqual([
      "Affinity Motel | Rua Doutor Vidal Reis, 150 - Parque Novo Mundo",
      "Motel Makaku's | Rua da Coroa, 1400 - Vila Guilherme",
      "Hotel Cantareira | Avenida Parada Pinto, 1740",
    ]);
    expect(extractAddresses("MOTEL XRua Augusta, 10\n\nMotel 24Rua Augusta, 20\n\nMOTEL YRUA AUGUSTA, 30\n\nMotel BomAv. Dr. Arnaldo, 455")).toEqual([
      "MOTEL X | Rua Augusta, 10",
      "Motel 24 | Rua Augusta, 20",
      "MOTEL Y | RUA AUGUSTA, 30",
      "Motel Bom | Av. Dr. Arnaldo, 455",
    ]);
  });
});

describe("resultadoCsv", () => {
  it("uma linha por terreno, número com vírgula e proteção contra fórmula", () => {
    const linhas = buscarTodos(idx, "=Teste | Rua Dr Arnaldo 455\nRua Inexistente 10");
    expect(linhas).toHaveLength(2);
    const csv = resultadoCsv(linhas).split("\r\n");
    expect(csv).toHaveLength(3);
    expect(csv[1]).toContain(`"'=Teste"`);
    expect(csv[1]).toContain(";9000;");
    expect(csv[1]).toContain(";540000;"); // IPTU estimado: 9000 × 4000 × 1,5%
    expect(csv[2]).toContain(`"Não encontrado"`);
  });
});
