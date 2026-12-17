// Caixas da página Represados (um proprietário, ou o grupo dos partilhados), usadas também pelo Administrador.
import type { Represado } from "../shared/contrato";
import type { Represados } from "./api";
import { caixaDoExtrato, nomeSimples } from "./nido/conferir";

// Uma caixa por proprietário, ou por grupo dos partilhados: os nomes da lista e quem ainda tem dados guardados
// (mesmo se saiu da lista).
export function caixasDosRepresados(represados: Represados | null) {
  const itens = represados?.itens ?? [];
  const recibos = itens.flatMap((r) => (r.tipo === "recibo" ? [r] : []));
  // `grupo` pode ter vários, separados por vírgula: o nome entra em cada uma dessas caixas.
  const chavesDoNome = new Map<string, string[]>();
  for (const nome of represados?.nomes ?? []) {
    const gs = (represados?.grupos[nome] ?? "").split(",").map((g) => nomeSimples(g)).filter(Boolean);
    chavesDoNome.set(nomeSimples(nome), gs.length ? gs.map((g) => `grupo:${g}`) : [nomeSimples(nome)]);
  }
  const chaves = (proprietario: string) => chavesDoNome.get(nomeSimples(proprietario)) ?? [nomeSimples(proprietario)];
  const porChave = new Map<string, { nomes: string[]; repasses: Extract<Represado, { tipo: "repasse" }>[] }>();
  const caixa = (chave: string) => porChave.get(chave) ?? porChave.set(chave, { nomes: [], repasses: [] }).get(chave)!;
  for (const nome of represados?.nomes ?? []) for (const k of chaves(nome)) caixa(k).nomes.push(nome);
  const extratos = itens.flatMap((r) => (r.tipo === "repasse" ? [r] : []));
  for (const r of extratos) {
    const simples = nomeSimples(r.dados.proprietario);
    const outros = extratos
      .filter((o) => o.dados.contrato === r.dados.contrato && nomeSimples(o.dados.proprietario) !== simples)
      .map((o) => chaves(o.dados.proprietario));
    const g = caixa(caixaDoExtrato(chaves(r.dados.proprietario), outros, (k) => porChave.get(k)?.nomes.length ?? 0));
    if (!g.nomes.some((n) => nomeSimples(n) === simples)) g.nomes.push(r.dados.proprietario);
    g.repasses.push(r);
  }
  return [...porChave].map(([chave, { nomes, repasses }]) => {
    const g = { nome: nomes.sort((a, b) => a.localeCompare(b, "pt-BR")).join(" + "), repasses };
    const contratos = [...new Set(g.repasses.map((r) => r.dados.contrato))].sort((a, b) => a.localeCompare(b, "pt-BR", { numeric: true }));
    const marcados = new Set((represados?.somaCaucao ?? []).map(nomeSimples));
    const semAviso = new Set((represados?.semAvisoBanco ?? []).map(nomeSimples));
    // Recibo de contrato com extrato em outra caixa fica no banco até a última concluir (senão ela fica sem recibo).
    const deOutra = (contrato: string) => [...porChave].some(([k, o]) => k !== chave && o.repasses.some((r) => r.dados.contrato === contrato));
    return {
      chave,
      nomes,
      /** O que "Concluir e apagar do banco" (e o "apagar de um nome" do Administrador) apaga desta caixa. */
      ids: [...g.repasses, ...recibos.filter((r) => contratos.includes(r.dados.contrato) && !deOutra(r.dados.contrato))].map((r) => r.id),
      // Caixa marcada no Supabase (represados_nomes.soma_caucao): o relatório soma a caução no total.
      somaCaucao: nomes.some((n) => marcados.has(nomeSimples(n))),
      // Marcada em represados_nomes.sem_aviso_banco: sem banco aparece como os outros, sem avisos.
      semAvisoBanco: nomes.some((n) => semAviso.has(nomeSimples(n))),
      ...g,
      contratos: contratos.map((c) => ({
        contrato: c,
        repasses: g.repasses.filter((r) => r.dados.contrato === c),
        recibos: recibos.filter((r) => r.dados.contrato === c),
      })),
    };
  }).sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
}
