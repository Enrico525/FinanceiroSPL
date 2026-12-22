// Regras de conferência Recibo do Locatário × Extrato de Repasse, definidas com o financeiro.
// Tudo em centavos inteiros. Nenhuma regra aqui depende de IA.
import type { LinhaRepasse, Pagamento, Recibo, Repasse } from "./ler";

export type Apontamento = { tipo: "divergencia" | "manual" | "aviso"; texto: string };
export type Caso = {
  contrato: string;
  vencimento: string;
  competencia: string;
  situacao: string;
  inquilino: string;
  proprietarios: string[];
  /**
   * Um por extrato (proprietário): banco do repasse ("" = não informado) e valor pago/a repassar, em centavos.
   * `caucao`: parte desse valor que é "Depósito Caução" (não entra nos totais do relatório).
   */
  repasses: { id: string; proprietario: string; banco: string; pagamento: Pagamento; valor: number; caucao: number; /** Caução já dentro de `valor` (caixa de represados que soma a caução no relatório). */ caucaoSomada?: number; /** Soma das linhas do extrato (crédito − débito): tem que ser igual a `valor`. */ liquido: number; onde: string }[];
  /** Onde achar no PDF: "Extrato: arquivo.pdf, pág. 3". */
  onde: string[];
  /** sem_extrato / sem_recibo: o outro lado não está nos arquivos enviados. */
  status: "ok" | "divergencia" | "manual" | "sem_extrato" | "sem_recibo";
  apontamentos: Apontamento[];
  /** O que foi conferido e bateu (para o relatório). */
  conferidos: string[];
  /** Contrato partilhado sem o extrato de parte dos proprietários (sem motivo conhecido): valor estimado da parte que falta. */
  parteFaltando?: { valor: number; tolerancia: number };
  /** Repasse em duplicidade (mesmo proprietário duas vezes no mesmo caso): os que ficaram fora da soma. */
  duplicados?: { id: string; proprietario: string; numero: string; valor: number }[];
  /** Extrato que veio em duas versões diferentes: cada versão, fora da soma até sobrar só a certa. */
  versoes?: { id: string; proprietario: string; numero: string; valor: number; onde: string }[];
  /** Conferência do depósito caução (`conferirCaucao`), quando há caução no recibo ou nos extratos. */
  caucao?: ConferenciaCaucao;
  /** Lançamentos de diferença de consumo (passam como certos), para o card "Diferença de consumo" da tela. */
  consumo?: string[];
};
export type ConferenciaCaucao = Apontamento | { tipo: "ok"; texto: string };

export const reais = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/** Sem acento, minúsculas: para comparar nomes. */
export const nomeSimples = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

/**
 * Represados: quem está em mais de uma caixa tem o extrato posto na menor caixa que tem todos os outros proprietários
 * com extrato do mesmo contrato (`outros`: as caixas de cada um); sem caixa assim, na primeira dele.
 */
export const caixaDoExtrato = (caixas: string[], outros: string[][], tamanho: (caixa: string) => number) =>
  caixas.filter((k) => outros.every((o) => o.includes(k))).sort((a, b) => tamanho(a) - tamanho(b))[0] ?? caixas[0];

// O NIDO escreve "Taxa ADM./Aluguel - DOC: …" e às vezes só "Taxa Adm" (15210, 27/11/2026: soma no "Total Taxa Adm").
const ehPagamentoAdm = (h: string) => /^taxa adm\.?(\/aluguel|\s*$)/i.test(h);
const ehIntermediacao = (h: string) => /^taxa (de )?intermedia/i.test(h);
const ehAluguel = (h: string) => /^aluguel/i.test(h);
const ehAbono = (h: string) => /^abono/i.test(h);
const ehMulta = (h: string) => /^(multa|juros)/i.test(h);
// Base da taxa ADM: item de condomínio nunca entra, mesmo com nome de aluguel ou multa (01/12/2026, 15138:
// "Aluguel Salão de festas", "Multa check-in academia"; também "Aluguel Gerador", "Aluguel academia").
const ehDoCondominio = (h: string) => /gerador|sal[aã]o|academia|churrasq|piscina|quadra|brinquedoteca|espa[cç]o|condom/i.test(h);
const ehAluguelDoContrato = (h: string) => ehAluguel(h) && !ehDoCondominio(h);
// Multa de seguro/incêndio fica retida (21/12/2026, pedido do usuário): fora da base da taxa ADM também.
const ehMultaSeguro = (h: string) => /^multa.*(seguro|inc[eê]ndio|fian[cç]a)/i.test(h);
const ehMultaDoAluguel = (h: string) => ehMulta(h) && !ehDoCondominio(h) && !ehMultaSeguro(h);
const ehIrrf = (h: string) => /^irrf/i.test(h);
const ehSeguro = (h: string) => /^seguro/i.test(h);
const ehSeguroCondominial = (h: string) => /^seguro cond/i.test(h);
// Seguro condominial é repassado só a estas duas empresas (18/12/2026, pedido do usuário; nomes como no extrato, via nomeSimples).
export const RECEBEM_SEGURO_CONDOMINIAL = ["fxempreendimentosimobiliariosltda", "cavaempreendimentosimobiliarioseparticipacoesltda"];
const ehDiferenca = (h: string) => /diferen[cç]a/i.test(h);
// Diferença de consumo não cabe ao financeiro conferir: passa como certa (pedido do usuário, 18/12/2026).
const ehDiferencaConsumo = (h: string) => /\bdif(eren[cç]a|\.|\b).*(consumo|[aá]gua|g[aá]s\b|luz\b|energia)/i.test(h);
// Pagos pelo inquilino e retidos pela imobiliária: nunca vão ao proprietário.
const ehRetidoNoRecibo = (h: string) =>
  ehSeguro(h) ||
  ehMultaSeguro(h) ||
  /^(taxa (de )?expediente|honor[aá]rios? judicia(l|is)|servi[cç]o (de )?despachante|despachante|taxa (de )?assinatura digital|taxa (de )?boleto|boleto de cau?[cç]ionamento|matr[ií]cula atualizada)/i.test(
    h,
  );
// Descontos ao proprietário previstos no extrato, sem origem no recibo.
const ehDebitoPrevisto = (h: string) => /^(taxa de repasse|taxa de renova[cç][aã]o|vistoria)/i.test(h);

// Linha com crédito e débito iguais (ex.: IPTU em Contas PG Special, 11039) passa e fica retida: vale uma vez só.
const parte = (l: LinhaRepasse) => Math.max(l.credito, l.debito);

/** "33,33" → 3333 (centésimos de ponto percentual). */
const participacao = (p: string) => {
  const [i, d = ""] = p.split(",");
  return Number(i) * 100 + Number(d.padEnd(2, "0").slice(0, 2));
};

/** (aluguel − abono + multa) × taxa (exceções na base abaixo), arredondado meio-para-cima. Conferido em 106 de 106 extratos reais. */
export function taxaAdmEsperada(linhas: LinhaRepasse[], taxa: number): number {
  const soma = (f: (h: string) => boolean) => linhas.filter((l) => f(l.historico)).reduce((n, l) => n + l.bruto, 0);
  // Definido pelo financeiro: condomínio (gerador, salão, manutenção…) não entra; abono de benfeitoria não reduz a base.
  const base = soma(ehAluguelDoContrato) - soma((h) => ehAbono(h) && !/benfeitoria/i.test(h)) + soma(ehMultaDoAluguel);
  return Math.floor((base * taxa + 500_000) / 1_000_000);
}

type Modo = "normal" | "special" | "pre-cadastro";

export const ehContasPgSpecial = (situacao: string) => nomeSimples(situacao).includes("contaspgspecial");

function regraSituacao(situacao: string): { modo: Modo | null; manual: string | null } {
  const s = nomeSimples(situacao);
  if (s.includes("juridico")) return { modo: null, manual: "Situação Jurídico: analisar manualmente." };
  if (s === "normal" || s.includes("iptupginquilino") || s.includes("garantido")) return { modo: "normal", manual: null };
  if (s.includes("condpginquilino"))
    return { modo: "normal", manual: "Situação Cond. PG Inquilino: conferir manualmente (valores checados abaixo)." };
  // Sem conferência manual desde 18/12/2026 (pedido do usuário): certo fica ok; a tela mostra num card à parte.
  if (ehContasPgSpecial(situacao)) return { modo: "special", manual: null };
  if (s.includes("precadastro")) return { modo: "pre-cadastro", manual: null };
  return { modo: null, manual: `Situação "${situacao}" não prevista: analisar manualmente.` };
}

// Em Contas PG Special só aluguel, multa/juros, abono e IRRF vão ao proprietário; o resto fica retido.
const repassaEmSpecial = (h: string) => ehAluguel(h) || ehMulta(h) || ehAbono(h) || ehIrrf(h);

/** Cada lançamento com as partes de cada proprietário. A 2ª linha igual do mesmo extrato é outro lançamento. */
function agruparLinhas(repasses: Repasse[]) {
  const porLinha = new Map<string, LinhaRepasse[]>();
  for (const r of repasses) {
    const vezes = new Map<string, number>();
    for (const l of r.linhas) {
      const base = `${l.historico}|${l.bruto}|${l.debito > 0}`;
      const n = (vezes.get(base) ?? 0) + 1;
      vezes.set(base, n);
      const k = `${base}|${n}`;
      porLinha.set(k, [...(porLinha.get(k) ?? []), l]);
    }
  }
  return porLinha;
}

/**
 * Contrato partilhado sem o extrato de algum proprietário: quanto a parte que falta receberia (crédito − débito),
 * estimado pelo que sobra de cada lançamento depois das partes enviadas. O NIDO arredonda cada parte: `tolerancia`
 * é 1 centavo por lançamento. Lançamento que vai 100% para quem falta não aparece nos extratos enviados (fica fora).
 */
export function parteQueFalta(repasses: Repasse[]): { valor: number; tolerancia: number } | null {
  let valor = 0;
  let tolerancia = 0;
  for (const partes of agruparLinhas(repasses).values()) {
    if (partes.reduce((n, x) => n + participacao(x.participacao), 0) >= 9990) continue;
    const l = partes[0];
    if (l.credito === l.debito) continue; // retido: não vai a ninguém
    const resto = l.bruto - partes.reduce((n, x) => n + parte(x), 0);
    valor += l.credito > l.debito ? resto : -resto;
    tolerancia++;
  }
  return tolerancia ? { valor, tolerancia } : null;
}

/** Confere um recibo contra os extratos (um por proprietário) do mesmo contrato e vencimento. */
function conferirPar(recibo: Recibo | null, repasses: Repasse[], ap: Apontamento[], ok: string[], faltaExplicada: boolean) {
  const div = (texto: string) => ap.push({ tipo: "divergencia", texto });
  const r0 = repasses[0];
  const { modo, manual } = regraSituacao(r0.situacao);
  if (manual) ap.push({ tipo: "manual", texto: manual });

  // Junta os lançamentos de todos os proprietários (um item pode ir 100% para um só deles) e confere
  // se as partes somam o bruto. O NIDO arredonda cada parte: tolera 1 centavo por proprietário.
  // A 2ª linha igual do mesmo extrato (ex.: dois "Condomínio" de R$ 500) é outro lançamento, não outra parte.
  const porLinha = agruparLinhas(repasses);
  const linhas = [...porLinha.values()].map((partes) => partes[0]);
  for (const l of linhas)
    if (ehDiferenca(l.historico) && !ehDiferencaConsumo(l.historico))
      ap.push({ tipo: "manual", texto: `"${l.historico}" (${reais(l.bruto)}) no extrato: conferir manualmente.` });
  let parcial = false;
  for (const partes of porLinha.values()) {
    const bruto = partes[0].bruto;
    const cobertura = partes.reduce((n, x) => n + participacao(x.participacao), 0);
    if (cobertura >= 9990) {
      // Todos os proprietários nos arquivos: as partes devem somar o total.
      const soma = partes.reduce((n, x) => n + parte(x), 0);
      if (Math.abs(soma - bruto) > (partes.length > 1 ? partes.length : 0))
        div(`"${partes[0].historico}": as partes dos proprietários somam ${reais(soma)}, mas o total é ${reais(bruto)}.`);
      else if (partes.length > 1) ok.push(`"${partes[0].historico}": partes dos proprietários somam o total de ${reais(bruto)}.`);
      continue;
    }
    // Só parte dos proprietários (ex.: um extrato por vez): confere cada parte pelo percentual impresso.
    // O NIDO calcula com mais casas (33,333…%) do que imprime (33,33%): tolera 0,005% do bruto + 1 centavo.
    parcial = true;
    const tolerancia = Math.ceil(bruto / 20_000) + 1;
    for (const x of partes) {
      const esperado = Math.round((bruto * participacao(x.participacao)) / 10_000);
      if (Math.abs(parte(x) - esperado) > tolerancia)
        div(`"${x.historico}": parte de ${reais(parte(x))} não confere com ${x.participacao}% de ${reais(bruto)} (${reais(esperado)}).`);
      else ok.push(`"${x.historico}": parte de ${reais(parte(x))} = ${x.participacao}% de ${reais(bruto)}.`);
    }
  }
  // Extrato faltando sem motivo conhecido: a outra parte não seria paga (12344, 26/11/2026).
  if (parcial)
    ap.push(
      faltaExplicada
        ? { tipo: "aviso", texto: "Nem todos os proprietários deste contrato estão nos arquivos: cada parte foi conferida pelo percentual." }
        : { tipo: "divergencia", texto: "Falta o extrato de parte dos proprietários deste contrato: a parte deles não entrou no pagamento. Cada parte enviada foi conferida pelo percentual." },
    );
  for (const r of repasses) {
    const liquido = r.linhas.reduce((n, l) => n + l.credito - l.debito, 0);
    if (liquido !== r.pago)
      div(`${r.proprietario}: valor pago/a repassar ${reais(r.pago)} diferente do líquido do extrato ${reais(liquido)}.`);
    else ok.push(`${r.proprietario}: valor pago/a repassar ${reais(r.pago)} igual ao líquido do extrato.`);
  }
  // Partes e líquido acima valem em qualquer situação (Sinistro, Jurídico…: 11403, 01/12/2026); o resto, só nas previstas.
  if (!modo) return;

  if (modo === "pre-cadastro") {
    const igual =
      recibo &&
      nomeSimples(recibo.locador) === nomeSimples(r0.proprietario) &&
      nomeSimples(recibo.endereco) === nomeSimples(r0.endereco);
    if (!igual) {
      ap.push({
        tipo: "manual",
        texto: "Pré-cadastro: sem recibo com o mesmo proprietário, endereço e contrato. Analisar manualmente.",
      });
      return;
    }
    if (linhas.some((l) => ehPagamentoAdm(l.historico) || ehIntermediacao(l.historico)))
      div("Pré-cadastro: não pode haver retenção de taxa ADM ou de intermediação.");
  }

  // Taxa: intermediação (primeiro aluguel, 100% do aluguel) ou ADM.
  const intermediacao = linhas.find((l) => ehIntermediacao(l.historico));
  const adm = linhas.find((l) => ehPagamentoAdm(l.historico));
  const aluguel = linhas.filter((l) => ehAluguelDoContrato(l.historico)).reduce((n, l) => n + l.bruto, 0);
  if (intermediacao) {
    if (intermediacao.bruto !== aluguel)
      ap.push({
        tipo: "manual",
        texto: `Taxa de intermediação de ${reais(intermediacao.bruto)} diferente de 100% do aluguel (${reais(aluguel)}): depende do acordo, conferir manualmente.`,
      });
    else ok.push(`Taxa de intermediação de ${reais(intermediacao.bruto)} = 100% do aluguel.`);
  } else if (modo !== "pre-cadastro" && aluguel === 0 && adm) {
    // Ex.: "Acordo ref. aos boletos Alugueis": a base da taxa não é uma linha "Aluguel", então o código não calcula.
    ap.push({ tipo: "manual", texto: `Taxa ADM de ${reais(adm.bruto)} sem linha de aluguel (ex.: acordo): conferir manualmente o valor.` });
  } else if (modo !== "pre-cadastro" && aluguel > 0) {
    if (!adm) div("Taxa ADM não descontada.");
    else if (r0.taxaAdm === null) ap.push({ tipo: "manual", texto: "Percentual da taxa ADM não encontrado no extrato." });
    else {
      const esperada = taxaAdmEsperada(linhas, r0.taxaAdm);
      const pct = `${(r0.taxaAdm / 10000).toLocaleString("pt-BR")}%`;
      if (adm.bruto !== esperada)
        div(`Taxa ADM de ${reais(adm.bruto)}; o esperado é ${reais(esperada)} ((aluguel − abono + multa) × ${pct}).`);
      else ok.push(`Taxa ADM de ${reais(adm.bruto)} = (aluguel − abono + multa) × ${pct}.`);
    }
  }

  if (!recibo) return;

  // Depósito caução tem conferência própria (conferirCaucao); em Contas PG Special fica retido como o resto, aqui.
  const caucaoAParte = (h: string) => modo !== "special" && ehCaucao(h);
  // Cada lançamento do recibo é procurado no repasse pelo valor e pelo sentido (crédito/débito).
  const livres = new Set(linhas.filter((l) => !ehPagamentoAdm(l.historico) && !ehIntermediacao(l.historico)));
  const tirar = (valor: number, credito: boolean, historico: string) => {
    const candidatos = [...livres].filter((l) => l.bruto === valor && (credito ? l.credito > l.debito : l.debito > l.credito));
    const achado = candidatos.find((l) => nomeSimples(l.historico).startsWith(nomeSimples(historico).slice(0, 4))) ?? candidatos[0];
    if (achado) livres.delete(achado);
    return achado;
  };

  for (const l of recibo.linhas) {
    const h = l.historico;
    const valor = l.debito || l.credito;
    // Abono e IRRF são crédito ao inquilino e débito ao proprietário; o resto é o contrário.
    const vaiComoCredito = l.debito > 0;
    // Taxa ADM cobrada no recibo só vale por acordo do contrato (ex.: 7840), que não aparece no PDF.
    if (/^taxa adm/i.test(h)) {
      ap.push({ tipo: "manual", texto: `"${h}" (${reais(valor)}) no recibo: só vale por acordo do contrato, conferir manualmente.` });
      continue;
    }
    if (caucaoAParte(h)) continue;
    if (ehDiferencaConsumo(h)) {
      tirar(valor, vaiComoCredito, h);
      continue;
    }
    if (ehDiferenca(h)) {
      // Se também estiver no extrato, o apontamento manual já sai pelas linhas do extrato.
      if (!tirar(valor, vaiComoCredito, h))
        ap.push({ tipo: "manual", texto: `"${h}" (${reais(valor)}) no recibo: conferir manualmente.` });
      continue;
    }
    const retido = ehRetidoNoRecibo(h) || (modo === "special" && !repassaEmSpecial(h));
    const naoRepassaMulta = ehMulta(h) && !!intermediacao;
    if (retido || naoRepassaMulta) {
      const achado = tirar(valor, vaiComoCredito, h);
      if (achado) {
        const recebem = repasses.filter((r) => r.linhas.some((x) => x.historico === achado.historico && x.credito > x.debito));
        if (ehSeguroCondominial(h) || ehSeguroCondominial(achado.historico)) {
          const fora = recebem.filter((r) => !RECEBEM_SEGURO_CONDOMINIAL.includes(nomeSimples(r.proprietario)));
          if (fora.length) div(`Seguro condominial ("${h}", ${reais(valor)}) repassado a ${fora.map((r) => r.proprietario).join(", ")}: só FX e CAVA recebem.`);
          else ok.push(`Seguro condominial ("${h}", ${reais(valor)}) repassado ao proprietário (regra da FX e da CAVA).`);
        }
        // Seguro repassado cai aqui como divergência direta (21/12/2026, pedido do usuário).
        else
          div(
            naoRepassaMulta
              ? `Multa repassada (${reais(valor)}), mas o contrato cobra taxa de intermediação: a multa deveria ficar retida.`
              : `"${h}" (${reais(valor)}) foi repassado, mas deveria ficar retido.`,
          );
      } else ok.push(`"${h}" de ${reais(valor)} retido (não vai ao proprietário).`);
      continue;
    }
    if (!tirar(valor, vaiComoCredito, h))
      div(
        ehAbono(h) || ehIrrf(h)
          ? `"${h}" de ${reais(valor)} não foi debitado do proprietário.`
          : `"${h}" de ${reais(valor)} não foi repassado ao proprietário.`,
      );
    else ok.push(`"${h}" de ${reais(valor)} ${vaiComoCredito ? "repassado ao" : "debitado do"} proprietário.`);
  }

  for (const l of livres)
    if (ehDiferenca(l.historico) || ehDiferencaConsumo(l.historico) || caucaoAParte(l.historico)) continue;
    else if (l.credito > l.debito) div(`Crédito ao proprietário sem correspondente no recibo: "${l.historico}" ${reais(l.bruto)}.`);
    else if (l.debito > l.credito && !ehDebitoPrevisto(l.historico))
      ap.push({ tipo: "aviso", texto: `Débito ao proprietário sem origem no recibo: "${l.historico}" ${reais(l.bruto)}.` });
}

// Conta de onde sai a transferência: repasse para Bradesco sai do Bradesco; para qualquer outro banco, sai do Itaú.
export const CONTA_BRADESCO = "BRADESCO";
export const CONTA_ITAU = "ITAÚ";
export type Conta = typeof CONTA_BRADESCO | typeof CONTA_ITAU;
export const contaDeSaida = (banco: string) => (!banco ? "" : nomeSimples(banco).includes("bradesco") ? CONTA_BRADESCO : CONTA_ITAU);
// Uma escolha por extrato: o mesmo proprietário pode ter dois extratos no contrato (14990, 14682).
export const chaveRepasse = (contrato: string, r: { id: string }) => `${contrato}|${r.id}`;
/** Conta escolhida na tela (troca à mão, vale até para extrato com banco) ou, sem escolha, a regra pelo banco. */
export const contaDoRepasse = (contrato: string, r: { id: string; proprietario: string; banco: string }, escolhas: Record<string, Conta>) =>
  // `contrato|proprietário`: chave de antes de 10/12/2026, ainda em conferências e arquivos baixados antes disso.
  escolhas[chaveRepasse(contrato, r)] ?? escolhas[`${contrato}|${r.proprietario}`] ?? contaDeSaida(r.banco);

/**
 * Soma dos repasses (valor pago/a repassar), no geral e por conta de saída (maior primeiro).
 * Repasse sem banco no extrato fica em "" até a pessoa escolher a conta em `escolhas` (chave: chaveRepasse);
 * com banco, a escolha troca a conta da regra (ex.: banco Bradesco pago pelo Itaú, acordo fora do PDF).
 * `manuais`: repasses feitos por fora do NIDO (sem extrato), digitados no relatório; só somam, não são conferidos.
 */
export type Manual = { conta: Conta; valor: number };
// Depósito caução nunca entra nos totais a repassar (regra do financeiro, 11/2026).
const ehCaucao = (h: string) => /^dep[oó]sito cau[cç][aã]o/i.test(h);
/** Soma das linhas de depósito caução do extrato. */
export const caucaoDe = (r: Repasse) => r.linhas.filter((l) => ehCaucao(l.historico)).reduce((n, l) => n + l.credito - l.debito, 0);

/**
 * Depósito caução (17/12/2026, pedido do usuário): o total dos lançamentos de caução dos extratos (o bruto, não as
 * partes) tem de ser igual ao do recibo; caução só de um lado também é divergência. Extrato com caução sem recibo:
 * aviso de que não foi conferida. Contas PG Special retém a caução como todo o resto: fica com `conferirPar`.
 * shortcut: com extrato de algum proprietário faltando, caução que vai 100% para ele não aparece e vira divergência
 * (o contrato já aponta a falta); se acontecer com motivo conhecido (represado, removido), tratar aqui.
 */
function conferirCaucao(recibo: Recibo | null, repasses: Repasse[]): ConferenciaCaucao | undefined {
  if (regraSituacao(repasses[0].situacao).modo === "special") return;
  // A caução vai inteira ao proprietário (17/12/2026, pedido do usuário): nada na coluna de débito da linha de caução,
  // nem em linha nenhuma do extrato só de caução (taxa, vistoria…). O Total Pendente já é conferido com as linhas (líquido).
  const soCaucao = (r: Repasse) => r.linhas.some((l) => ehCaucao(l.historico)) && r.linhas.every((l) => ehCaucao(l.historico) || l.credito <= l.debito);
  const debitos = repasses.flatMap((r) => r.linhas.filter((l) => l.debito > 0 && (ehCaucao(l.historico) || soCaucao(r))));
  if (debitos.length)
    return {
      tipo: "divergencia",
      texto: `Débito em depósito caução: ${debitos.map((l) => `"${l.historico}" ${reais(l.debito)}`).join(", ")}. A caução vai inteira ao proprietário, sem débito.`,
    };
  const extrato = [...agruparLinhas(repasses).values()]
    .map((partes) => partes[0])
    .filter((l) => ehCaucao(l.historico))
    .reduce((n, l) => n + Math.sign(l.credito - l.debito) * l.bruto, 0);
  const doRecibo = (recibo?.linhas ?? []).filter((l) => ehCaucao(l.historico)).reduce((n, l) => n + l.debito - l.credito, 0);
  if (!extrato && !doRecibo) return;
  if (!recibo) return { tipo: "aviso", texto: `Depósito caução de ${reais(extrato)} sem recibo para comparar: a caução não foi conferida.` };
  if (extrato !== doRecibo)
    return { tipo: "divergencia", texto: `Depósito caução diferente do recibo: recibo ${reais(doRecibo)}, extrato de repasse ${reais(extrato)}.` };
  return { tipo: "ok", texto: `Depósito caução de ${reais(extrato)} igual ao do recibo.` };
}
/** Represados da leva: `valor` sem caução e a `caucao` deles, à parte. */
export function somarRepresados(represados: Repasse[]) {
  const caucao = represados.reduce((n, r) => n + caucaoDe(r), 0);
  return { valor: represados.reduce((n, r) => n + r.pago, 0) - caucao, caucao };
}
/** Total do dia: Total a repassar + caução da conferência + represados + caução deles. */
export const totalDoDia = (geral: number, caucao: number, rep: { valor: number; caucao: number }) => geral + caucao + rep.valor + rep.caucao;

/** Na linha "Inclui:" do total da conta, o repasse sem banco no extrato com a conta escolhida à mão. */
export const SEM_BANCO_ESCOLHIDO = "sem banco (escolhido)";

export function totais(casos: Caso[], escolhas: Record<string, Conta> = {}, manuais: Manual[] = []) {
  const caucao = { valor: 0, extratos: 0 };
  const porConta = new Map<string, { valor: number; repasses: number; bancos: string[] }>();
  const semBanco: { id: string; chave: string; contrato: string; proprietario: string; valor: number; onde: string; conta: Conta | null }[] = [];
  for (const c of casos)
    for (const r of c.repasses) {
      const valor = r.valor - r.caucao;
      if (r.caucao) {
        caucao.valor += r.caucao;
        caucao.extratos++;
      }
      if (!valor) continue; // extrato só de caução ou de R$ 0,00: nada a pagar, fica fora da soma, da contagem e do quadro "sem banco"
      const conta = contaDoRepasse(c.contrato, r, escolhas);
      if (!r.banco) semBanco.push({ id: r.id, chave: chaveRepasse(c.contrato, r), contrato: c.contrato, proprietario: r.proprietario, valor, onde: r.onde, conta: conta || null });
      const nome = r.banco || SEM_BANCO_ESCOLHIDO;
      const t = porConta.get(conta) ?? { valor: 0, repasses: 0, bancos: [] };
      porConta.set(conta, {
        valor: t.valor + valor,
        repasses: t.repasses + 1,
        bancos: conta && !t.bancos.includes(nome) ? [...t.bancos, nome] : t.bancos,
      });
    }
  for (const m of manuais) {
    const t = porConta.get(m.conta) ?? { valor: 0, repasses: 0, bancos: [] };
    const nome = "lançamentos manuais";
    porConta.set(m.conta, { ...t, valor: t.valor + m.valor, bancos: t.bancos.includes(nome) ? t.bancos : [...t.bancos, nome] });
  }
  const bancos = [...porConta].map(([banco, t]) => ({ banco, ...t })).sort((a, b) => b.valor - a.valor);
  return { geral: bancos.reduce((n, b) => n + b.valor, 0), repasses: bancos.reduce((n, b) => n + b.repasses, 0), manual: manuais.reduce((n, m) => n + m.valor, 0), caucao, bancos, semBanco };
}

/** Identifica um extrato de repasse: o mesmo número e proprietário é o mesmo extrato (cópia ou versão corrigida). */
export const idRepasse = (r: Repasse) => `${r.numero}|${r.proprietario}`;

/**
 * Cópia idêntica de um extrato que está na soma (o mesmo PDF baixado duas vezes, 12614 em 18/12/2026): conta uma vez
 * só, mas quem soma à mão conta as duas. Para a comparação com o NIDO. `naSoma`: ids dos extratos na soma.
 */
export const copiasRepetidas = (extratos: Repasse[], naSoma: Set<string>) =>
  extratos.filter((r, i, a) => naSoma.has(idRepasse(r)) && a.findIndex((x) => idRepasse(x) === idRepasse(r)) !== i);

/**
 * Extrato que já veio num lote anterior já pago (mesmo número e proprietário, valor igual ou não): o NIDO pode
 * mostrar de novo um repasse já pago quando o lote fica aberto (14793, 17/11/2026). Fica fora da soma até a pessoa liberar.
 */
export type JaPago = { id: string; contrato: string; proprietario: string; numero: string; valor: number; onde: string; valorAntes: number; ondeAntes: string };
export function jaPagosAntes(repasses: Repasse[], anteriores: Repasse[]): JaPago[] {
  const antes = new Map(anteriores.filter((r) => r.numero).map((r) => [idRepasse(r), r]));
  return repasses
    .filter((r, i, a) => antes.has(idRepasse(r)) && a.findIndex((x) => idRepasse(x) === idRepasse(r)) === i)
    .map((r) => {
      const a = antes.get(idRepasse(r))!;
      return { id: idRepasse(r), contrato: r.contrato, proprietario: r.proprietario, numero: r.numero, valor: r.pago, onde: local(r), valorAntes: a.pago, ondeAntes: local(a) };
    });
}

/** "arquivo.pdf, pág. 3", e no PDF juntado também o arquivo original. */
export const local = (r: Recibo | Repasse) =>
  `${r.arquivo}, pág. ${r.pagina}${r.origem ? ` (no juntado, veio de ${r.origem})` : ""}`;

/**
 * Conferência sem os extratos que a pessoa excluiu. O contrato que ficou só com o recibo sai junto:
 * não deve voltar ao resultado nem ao relatório como "recibo sem extrato".
 */
export function conferirSem(recibos: Recibo[], repasses: Repasse[], excluidos: Set<string>, explicados = new Set<string>()): Caso[] {
  const fora = new Set(repasses.filter((r) => excluidos.has(idRepasse(r))).map((r) => r.contrato));
  return conferir(
    recibos,
    repasses.filter((r) => !excluidos.has(idRepasse(r))),
    new Set([...explicados, ...fora]),
  ).filter((c) => !(c.status === "sem_extrato" && fora.has(c.contrato)));
}

/** `explicados`: contratos em que faltar extrato de parte dos proprietários é esperado (represado, removido, já pago). */
export function conferir(todosRecibos: Recibo[], todosRepasses: Repasse[], explicados = new Set<string>()): Caso[] {
  // O mesmo recibo/extrato pode vir em dois arquivos enviados: cópia idêntica não é duplicidade.
  // Cada item vira texto uma vez só (comparar com todos os anteriores travava a tela com centenas de extratos).
  const unicosPor = <T>(itens: T[], id: (x: T) => string) => {
    const vistos = new Set<string>();
    return itens.filter((x) => {
      const k = id(x);
      return !vistos.has(k) && !!vistos.add(k);
    });
  };
  const conteudo = (r: Recibo | Repasse) => JSON.stringify({ ...r, arquivo: "", pagina: 0, origem: "" });
  const recibos = unicosPor(todosRecibos, conteudo);
  // Só a cópia idêntica sai; duas versões diferentes do mesmo extrato ficam e viram divergência abaixo.
  const repasses = unicosPor(todosRepasses, conteudo);
  const chave = (contrato: string, vencimento: string) => `${contrato}|${vencimento}`;
  const grupos = new Map<string, { recibos: Recibo[]; repasses: Repasse[] }>();
  const grupo = (k: string) => grupos.get(k) ?? grupos.set(k, { recibos: [], repasses: [] }).get(k)!;
  for (const r of recibos) grupo(chave(r.contrato, r.vencimento)).recibos.push(r);
  for (const r of repasses) grupo(chave(r.contrato, r.vencimento)).repasses.push(r);

  const casos: Caso[] = [];
  for (const [k, g0] of grupos) for (const g of separarBoletos(g0)) {
    const [contrato, vencimento] = k.split("|");
    const ap: Apontamento[] = [];
    const ok: string[] = [];
    const r0 = g.repasses[0];
    const recibo = g.recibos[0] ?? null;

    if (g.recibos.length > 1) ap.push({ tipo: "manual", texto: "Mais de um recibo com o mesmo contrato e vencimento." });
    // Mesmo número e proprietário com conteúdo diferente: original e corrigido enviados juntos.
    for (const r of g.repasses.filter((r, i, a) => a.findIndex((x) => idRepasse(x) === idRepasse(r)) !== i))
      ap.push({
        tipo: "divergencia",
        texto: `Extrato de repasse nº ${r.numero} (${r.proprietario}) veio em duas versões diferentes: fica fora da soma. Use “Adicionar ou trocar extratos” com a versão certa.`,
      });
    // As duas datas de emissão são iguais (15233, 01/12/2026): o app não sabe qual vale, então nenhuma entra na soma.
    const comVersoes = new Set(g.repasses.filter((r, i, a) => a.findIndex((x) => idRepasse(x) === idRepasse(r)) !== i).map(idRepasse));
    const versoes = g.repasses
      .filter((r) => comVersoes.has(idRepasse(r)))
      .map((r) => ({ id: idRepasse(r), proprietario: r.proprietario, numero: r.numero, valor: r.pago, onde: local(r) }));
    // Um extrato por proprietário; o mesmo proprietário duas vezes no mesmo vencimento é repasse em duplicidade, mesmo
    // com competências diferentes (só o primeiro entra na soma: não pode sair calado, 17/12/2026). Vencimentos
    // diferentes são boletos diferentes (inquilino que estava devendo, acordo: 14990).
    const semCopia = unicosPor(g.repasses, idRepasse);
    const duplicados = g.repasses.filter((r) => semCopia.filter((x) => nomeSimples(x.proprietario) === nomeSimples(r.proprietario)).length > 1);
    const competencias = [...new Set(duplicados.map((r) => r.competencia))];
    if (duplicados.length)
      ap.push({
        tipo: "divergencia",
        texto: `Mais de um repasse ${competencias.length > 1 ? "nas competências" : "na competência"} ${competencias.join(" e ")} para o mesmo contrato e proprietário (${[...new Set(duplicados.map((r) => r.proprietario))].join(", ")}).`,
      });
    const unicos = g.repasses.filter((r, i, a) => a.findIndex((x) => nomeSimples(x.proprietario) === nomeSimples(r.proprietario)) === i);
    const naSoma = new Set(unicos.map(idRepasse));
    const duplicadosFora = g.repasses
      .filter((r, i, a) => !naSoma.has(idRepasse(r)) && !comVersoes.has(idRepasse(r)) && a.findIndex((x) => idRepasse(x) === idRepasse(r)) === i)
      .map((r) => ({ id: idRepasse(r), proprietario: r.proprietario, numero: r.numero, valor: r.pago }));

    // Sem o outro lado nos arquivos enviados: separado das divergências, porque pode ser só arquivo faltando.
    let semPar: Caso["status"] | null = null;
    if (!r0) {
      const outro = repasses.find((r) => r.contrato === contrato);
      if (outro)
        ap.push({ tipo: "divergencia", texto: `Vencimento diferente: recibo ${vencimento}, extrato de repasse ${outro.vencimento}.` });
      else semPar = "sem_extrato";
    } else if (!recibo && !nomeSimples(r0.situacao).includes("garantido") && !nomeSimples(r0.situacao).includes("precadastro")) {
      const outro = recibos.find((r) => r.contrato === contrato);
      if (outro)
        ap.push({ tipo: "divergencia", texto: `Vencimento diferente: extrato de repasse ${vencimento}, recibo ${outro.vencimento}.` });
      else semPar = "sem_recibo";
    } else conferirPar(recibo, unicos, ap, ok, explicados.has(contrato));
    const caucao = r0 ? conferirCaucao(recibo, unicos) : undefined;
    // O mesmo texto no recibo e no extrato aparece uma vez só.
    const consumo = [
      ...new Set([
        ...(recibo?.linhas ?? []).filter((l) => ehDiferencaConsumo(l.historico)).map((l) => `"${l.historico}" (${reais(l.debito || l.credito)})`),
        ...unicos.flatMap((r) => r.linhas).filter((l) => ehDiferencaConsumo(l.historico)).map((l) => `"${l.historico}" (${reais(l.bruto)})`),
      ]),
    ];
    if (caucao?.tipo === "ok") ok.push(caucao.texto);
    else if (caucao) ap.push(caucao);
    const parteFaltando = semPar === null && r0 && !explicados.has(contrato) ? parteQueFalta(unicos) : null;

    casos.push({
      contrato,
      vencimento,
      competencia: r0?.competencia ?? "",
      situacao: r0?.situacao ?? "",
      inquilino: recibo?.locatario || r0?.inquilino || "",
      // Sem extrato, o proprietário vem do "LOCADOR" do recibo.
      proprietarios: unicos.length ? unicos.map((r) => r.proprietario) : recibo?.locador ? [recibo.locador] : [],
      repasses: unicos.filter((r) => !comVersoes.has(idRepasse(r))).map((r) => ({ id: idRepasse(r), proprietario: r.proprietario, banco: r.banco, pagamento: r.pagamento, valor: r.pago, caucao: caucaoDe(r), liquido: r.linhas.reduce((n, l) => n + l.credito - l.debito, 0), onde: local(r) })),
      onde: [
        ...g.recibos.map((r) => ["Recibo", r] as const),
        ...g.repasses.map((r) => ["Extrato", r] as const),
      ]
        .map(([tipo, r]) => `${tipo}: ${local(r)}`)
        .filter((x, i, a) => a.indexOf(x) === i),
      status: ap.some((a) => a.tipo === "divergencia")
        ? "divergencia"
        : ap.some((a) => a.tipo === "manual")
          ? "manual"
          : (semPar ?? "ok"),
      apontamentos: ap,
      conferidos: ok,
      ...(versoes.length ? { versoes } : {}),
      ...(parteFaltando ? { parteFaltando } : {}),
      ...(duplicadosFora.length ? { duplicados: duplicadosFora } : {}),
      ...(caucao ? { caucao } : {}),
      ...(consumo.length ? { consumo } : {}),
    });
  }
  const ordem = { divergencia: 0, manual: 1, sem_extrato: 2, sem_recibo: 3, ok: 4 };
  return casos.sort((a, b) => ordem[a.status] - ordem[b.status] || Number(a.contrato) - Number(b.contrato));
}

/**
 * Dois boletos do mesmo contrato no mesmo vencimento (multa rescisória + diferença de aluguel: 14682, 27/11/2026):
 * cada recibo vira um caso com os extratos que creditam só lançamentos dele. Se algum extrato não tiver um recibo só,
 * ou algum recibo ficar sem extrato, tudo fica junto como antes (e a duplicidade é apontada).
 */
function separarBoletos(g: { recibos: Recibo[]; repasses: Repasse[] }) {
  if (g.recibos.length < 2) return [g];
  const doRecibo = g.repasses.map((r) => {
    const creditos = r.linhas.filter((l) => l.credito > l.debito).map((l) => nomeSimples(l.historico));
    const achados = g.recibos.flatMap((rc, i) =>
      creditos.length && creditos.every((h) => rc.linhas.some((l) => nomeSimples(l.historico) === h)) ? [i] : [],
    );
    return achados.length === 1 ? achados[0] : -1;
  });
  if (doRecibo.includes(-1) || g.recibos.some((_, i) => !doRecibo.includes(i))) return [g];
  return g.recibos.map((rc, i) => ({ recibos: [rc], repasses: g.repasses.filter((_, j) => doRecibo[j] === i) }));
}

/** Mesmo conteúdo (sem arquivo/página) dá a mesma chave, em qualquer ordem de campos (o jsonb do banco reordena). */
const estavel = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(estavel) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, estavel((v as Record<string, unknown>)[k])])) : v;
export const chaveConteudo = ({ arquivo: _a, pagina: _p, origem: _o, ...resto }: Recibo | Repasse) => JSON.stringify(estavel(resto));

/**
 * Represados: extratos dos proprietários que pedem para segurar o repasse saem da conferência do dia e vão para o
 * banco, junto com os recibos dos mesmos contratos. O recibo continua na conferência se o contrato também tem extrato
 * de quem não é represado. `guardados` (já no banco) evita guardar a mesma cópia duas vezes; versão diferente é
 * guardada, e a conferência dos represados aponta a divergência.
 */
export function separarRepresados(recibos: Recibo[], repasses: Repasse[], nomes: string[], guardados: (Recibo | Repasse)[]) {
  const represado = new Set(nomes.map(nomeSimples));
  const ehRepresado = (r: Repasse) => represado.has(nomeSimples(r.proprietario));
  const contratosRepresados = new Set(repasses.filter(ehRepresado).map((r) => r.contrato));
  const contratosDoDia = new Set(repasses.filter((r) => !ehRepresado(r)).map((r) => r.contrato));
  const ja = new Set(guardados.map(chaveConteudo));
  const novo = (r: Recibo | Repasse) => {
    const c = chaveConteudo(r);
    return !ja.has(c) && !!ja.add(c);
  };
  return {
    ficam: {
      recibos: recibos.filter((r) => !contratosRepresados.has(r.contrato) || contratosDoDia.has(r.contrato)),
      repasses: repasses.filter((r) => !ehRepresado(r)),
    },
    guardar: {
      recibos: recibos.filter((r) => contratosRepresados.has(r.contrato) && novo(r)),
      repasses: repasses.filter((r) => ehRepresado(r) && novo(r)),
    },
    /** Todos os extratos de represados deste lote (mesmo os já guardados antes): aparecem no relatório, fora da soma. */
    separados: repasses.filter(ehRepresado),
  };
}

/** Valor que o app deixou fora da soma (ou pôs a mais) e pode explicar a diferença para o total do lote no NIDO. */
export type Candidato = { motivo: string; contrato: string; descricao: string; valor: number; /** Valor estimado: aceita esta folga, em centavos. */ tolerancia?: number };

/**
 * Total do lote no NIDO × soma do app. `diferenca` > 0: o app soma menos que o NIDO (procura em `faltam`, o que ficou
 * fora da soma); < 0: soma mais (procura em `sobram`, o que entrou sem estar no lote do NIDO). `explica`: item com o
 * valor exato da diferença, ou o grupo inteiro de um motivo que soma exatamente isso; sem nenhum dos dois,
 * `combinacoes`: 2 ou 3 itens (de motivos quaisquer) que somam a diferença — possível, não certo (pode ser coincidência).
 */
export function compararComNido(nido: number, app: number, faltam: Candidato[], sobram: Candidato[]) {
  const diferenca = nido - app;
  const candidatos = diferenca > 0 ? faltam : diferenca < 0 ? sobram : [];
  const alvo = Math.abs(diferenca);
  const perto = (g: Candidato[]) => Math.abs(g.reduce((n, c) => n + c.valor, 0) - alvo) <= g.reduce((n, c) => n + (c.tolerancia ?? 0), 0);
  const itens = candidatos.filter((c) => perto([c]));
  const grupos = [...new Set(candidatos.map((c) => c.motivo))].filter((m) => {
    const g = candidatos.filter((c) => c.motivo === m);
    return g.length > 1 && perto(g);
  });
  return { diferenca, candidatos, explica: { itens, grupos, combinacoes: itens.length || grupos.length ? [] : combinar(candidatos, perto) } };
}

/** Até `MAX_COMBINACOES` pares e trios de itens (de qualquer motivo) que somam a diferença; pares primeiro. */
const MAX_COMBINACOES = 5;
function combinar(c: Candidato[], perto: (g: Candidato[]) => boolean) {
  const achou: Candidato[][] = [];
  const n = c.length;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (achou.length < MAX_COMBINACOES && perto([c[i], c[j]])) achou.push([c[i], c[j]]);
  // shortcut: trios só até 150 itens (~550 mil somas por tecla); com mais, só pares.
  if (n <= 150)
    for (let i = 0; i < n; i++)
      for (let j = i + 1; j < n; j++)
        for (let k = j + 1; k < n && achou.length < MAX_COMBINACOES; k++) if (perto([c[i], c[j], c[k]])) achou.push([c[i], c[j], c[k]]);
  return achou;
}

/**
 * Conferência do próprio código (bug, não divergência de contrato): todo extrato que entrou na conferência tem de sair
 * em um lugar só — na soma, em "duas versões" ou em "duplicidade". `perdidos`: não está em lugar nenhum (some da soma
 * em silêncio); `repetidos`: está em mais de um (a soma pode ficar a mais). `entrada`: sem os excluídos/já pagos.
 */
export function extratosSemDestino(entrada: Repasse[], casos: Caso[]) {
  const soma = casos.flatMap((c) => c.repasses.map((r) => r.id));
  const fora = new Set(casos.flatMap((c) => [...(c.versoes ?? []), ...(c.duplicados ?? [])].map((x) => x.id)));
  const ids = [...new Map(entrada.map((r) => [idRepasse(r), r])).values()];
  const contagem = (id: string) => soma.filter((x) => x === id).length + (fora.has(id) ? 1 : 0);
  const de = (r: Repasse) => ({ contrato: r.contrato, numero: r.numero });
  return { perdidos: ids.filter((r) => contagem(idRepasse(r)) === 0).map(de), repetidos: ids.filter((r) => contagem(idRepasse(r)) > 1).map(de) };
}

/**
 * "Analisar de novo": o extrato enviado substitui o do mesmo contrato e vencimento, menos a parte de outro
 * proprietário de um contrato dividido (8179: enviar uma metade apagava a outra). Sem divisão, substitui mesmo com
 * outro nome, para a correção de proprietário não somar duas vezes.
 */
export function trocarRepasses(antigos: Repasse[], novos: Repasse[]) {
  const dividido = (r: Repasse) => r.linhas.some((l) => l.participacao !== "100,00");
  const sai = (a: Repasse) =>
    novos.some(
      (n) =>
        n.contrato === a.contrato &&
        n.vencimento === a.vencimento &&
        (nomeSimples(n.proprietario) === nomeSimples(a.proprietario) || !dividido(a) || !dividido(n)),
    );
  return [...antigos.filter((a) => !sai(a)), ...novos];
}
