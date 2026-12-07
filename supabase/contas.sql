-- Calendário de contas (07/12/2026): contas a pagar da Special, digitadas ou importadas de planilha.
-- `valor` em centavos; `mensal` repete no mesmo dia todo mês a partir de `vencimento`; `meses` guarda, por mês
-- ("2026-12"), o valor daquele mês, o dia do vencimento quando muda e se foi paga:
-- { "2026-12": { "valor": 12345, "dia": 11, "paga": true } }.
-- Rodar uma vez no SQL Editor do projeto Supabase (o mesmo dos represados).
create table if not exists public.contas (
  id uuid primary key default gen_random_uuid(),
  nome text not null check (length(nome) between 1 and 120),
  descricao text not null default '' check (length(descricao) <= 500),
  cor text not null default '' check (cor ~ '^(#[0-9a-fA-F]{6})?$'), -- cor escolhida na rodinha, "" = sem cor
  valor bigint not null check (valor >= 0),
  vencimento date not null,
  mensal boolean not null default false,
  parcelas integer not null default 0 check (parcelas between 0 and 360), -- mensal parcelada: só essa quantidade de meses (0 = sem fim)
  meses jsonb not null default '{}',
  criado_em timestamptz not null default now()
);
-- RLS ligado e sem políticas: só o Worker (chave secreta) acessa.
alter table public.contas enable row level security;
revoke all on public.contas from anon, authenticated, service_role;
grant select, insert, update, delete on public.contas to service_role;
