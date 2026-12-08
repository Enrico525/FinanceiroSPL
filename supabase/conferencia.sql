-- Conferência do dia compartilhada pelas usuárias: só os dados lidos dos PDFs (nunca o arquivo) e as decisões da tela.
-- Uma linha só (id = 1). Apagada ao "Concluir conferência do dia" ou pelo cron à meia-noite de Brasília.
-- Rodar uma vez no SQL Editor do projeto Supabase (o mesmo dos represados).
create table if not exists public.conferencia (
  id int primary key check (id = 1),
  base jsonb not null,
  decisoes jsonb not null,
  versao int not null,
  atualizado_por text not null,
  atualizado_em timestamptz not null default now()
);
-- RLS ligado e sem políticas: só o Worker (chave secreta) acessa.
alter table public.conferencia enable row level security;
revoke all on public.conferencia from anon, authenticated;
grant select, insert, update, delete on public.conferencia to service_role;
revoke truncate, references, trigger on public.conferencia from service_role;

-- Log das ações na conferência (ver no Table Editor). Sem nome, CPF, conta nem valor: só ação, quem, quando e os
-- números de contrato/extrato (vários separados por vírgula). Gravado pelo Worker; guarda 30 dias.
-- Não é apagado pela limpeza da meia-noite.
create table if not exists public.conferencia_log (
  id bigint generated always as identity primary key,
  quando timestamptz not null default now(),
  acao text not null,
  contrato text not null default '',
  extrato text not null default '',
  feito_por text not null
);
alter table public.conferencia_log enable row level security;
revoke all on public.conferencia_log from anon, authenticated, service_role;
-- O Worker acrescenta e lê (área do administrador, 03/12/2026); não apaga o log.
grant select, insert on public.conferencia_log to service_role;
grant usage on sequence public.conferencia_log_id_seq to service_role;

create or replace function public.conferencia_log_limpar() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.conferencia_log where quando < now() - interval '30 days';
  return null;
end $$;
revoke execute on function public.conferencia_log_limpar() from public, anon, authenticated, service_role;

drop trigger if exists conferencia_log_limpar on public.conferencia_log;
create trigger conferencia_log_limpar after insert on public.conferencia_log
  for each statement execute function public.conferencia_log_limpar();

-- Conferências concluídas no dia ("Concluir conferência", 08/12/2026): a tela de quem concluiu fica limpa para outra
-- conferência, e o administrador vê e baixa estas na página Administrador. Só dados lidos e decisões, como a
-- `conferencia`; apagadas pelo cron à meia-noite de Brasília (ou pelo "Limpar" do administrador).
create table if not exists public.conferencias_concluidas (
  id bigint generated always as identity primary key,
  base jsonb not null,
  decisoes jsonb not null,
  concluida_por text not null,
  concluida_em timestamptz not null default now()
);
alter table public.conferencias_concluidas enable row level security;
revoke all on public.conferencias_concluidas from anon, authenticated, service_role;
grant select, insert, delete on public.conferencias_concluidas to service_role;
grant usage on sequence public.conferencias_concluidas_id_seq to service_role;
