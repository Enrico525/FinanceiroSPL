-- Grupos de acesso (04/12/2026): cada grupo libera páginas do app. Quem está em cada grupo fica no
-- app_metadata.grupos da conta no Supabase Auth (lista de ids). Sem dados pessoais: só o nome do grupo e as páginas.
-- Rodar uma vez no SQL Editor do projeto Supabase (o mesmo dos represados).
create table if not exists public.grupos_acesso (
  id uuid primary key default gen_random_uuid(),
  nome text not null unique check (length(nome) between 1 and 60),
  paginas text[] not null default '{}',
  criado_em timestamptz not null default now()
);
-- RLS ligado e sem políticas: só o Worker (chave secreta) acessa.
alter table public.grupos_acesso enable row level security;
revoke all on public.grupos_acesso from anon, authenticated, service_role;
grant select, insert, update, delete on public.grupos_acesso to service_role;
