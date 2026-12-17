// Calendário de contas no Supabase (tabela em supabase/contas.sql), via REST (PostgREST), sem biblioteca.
import type { Conta, ContaNova } from "../shared/contrato";
import type { Ambiente } from "./ambiente";
import { supabase as banco } from "./represados";

type AmbienteContas = Pick<Ambiente, "SUPABASE_URL" | "SUPABASE_KEY">;

export const listarContas = async (env: AmbienteContas): Promise<Conta[]> =>
  (await banco(env, "contas?select=id,nome,descricao,cor,valor,vencimento,mensal,parcelas,meses&order=vencimento,nome")).json();

export const criarContas = (env: AmbienteContas, contas: ContaNova[]) => banco(env, "contas", { method: "POST", body: JSON.stringify(contas) });

// shortcut: grava os meses inteiros (duas pessoas mudando a mesma conta ao mesmo tempo, vale a última); trocar por
// versão, como na conferência do dia, se mais gente passar a usar o calendário.
export const mudarConta = (env: AmbienteContas, { id, ...resto }: Conta) =>
  banco(env, `contas?id=eq.${id}`, { method: "PATCH", body: JSON.stringify(resto) });

export const apagarConta = (env: AmbienteContas, id: string) => banco(env, `contas?id=eq.${id}`, { method: "DELETE" });
