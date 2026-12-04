// Grupos de acesso: cada grupo libera páginas do app (tabela `grupos_acesso`); quem está em cada grupo fica no
// app_metadata.grupos da conta (só a chave secreta altera). Administradores veem todas as páginas.
import { PAGINAS, type Pagina, type PedidoGrupo, type PedidoMudarGrupo } from "../shared/contrato";
import type { Ambiente } from "./ambiente";
import { ErroBanco } from "./represados";

type AmbienteGrupos = Pick<Ambiente, "SUPABASE_URL" | "SUPABASE_KEY">;
export type Grupo = { id: string; nome: string; paginas: Pagina[] };

/** Nome de grupo já usado. */
export class ErroNomeRepetido extends Error {}

async function banco(env: AmbienteGrupos, caminho: string, init: RequestInit = {}): Promise<Response> {
  if (!env.SUPABASE_URL || !env.SUPABASE_KEY) throw new ErroBanco();
  const r = await fetch(`${env.SUPABASE_URL}/rest/v1/${caminho}`, {
    ...init,
    headers: { apikey: env.SUPABASE_KEY, "Content-Type": "application/json", ...init.headers },
  });
  if (r.status === 409) throw new ErroNomeRepetido();
  if (!r.ok) throw new ErroBanco();
  return r;
}

const soValidas = (paginas: unknown): Pagina[] => (Array.isArray(paginas) ? PAGINAS.filter((p) => paginas.includes(p)) : []);

export async function listarGrupos(env: AmbienteGrupos): Promise<Grupo[]> {
  const linhas = (await (await banco(env, "grupos_acesso?select=id,nome,paginas&order=nome")).json()) as Grupo[];
  return linhas.map((g) => ({ ...g, paginas: soValidas(g.paginas) }));
}

/** Páginas liberadas pelos grupos da pessoa (ids que não existem mais são ignorados). */
export async function paginasDosGrupos(env: AmbienteGrupos, ids: string[]): Promise<Pagina[]> {
  const validos = ids.filter((id) => /^[0-9a-f-]{36}$/i.test(id));
  if (!validos.length) return [];
  const linhas = (await (await banco(env, `grupos_acesso?select=paginas&id=in.(${validos.join(",")})`)).json()) as { paginas: unknown }[];
  return soValidas(linhas.flatMap((l) => (Array.isArray(l.paginas) ? l.paginas : [])));
}

export const criarGrupo = (env: AmbienteGrupos, { nome, paginas }: PedidoGrupo) =>
  banco(env, "grupos_acesso", { method: "POST", body: JSON.stringify({ nome, paginas }) });

export const mudarGrupo = (env: AmbienteGrupos, { id, nome, paginas }: PedidoMudarGrupo) =>
  banco(env, `grupos_acesso?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ nome, paginas }) });

export const apagarGrupo = (env: AmbienteGrupos, id: string) => banco(env, `grupos_acesso?id=eq.${id}`, { method: "DELETE" });
