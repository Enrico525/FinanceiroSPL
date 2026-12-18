-- Repasses represados: só os dados lidos do PDF (nunca o arquivo), apagados quando a conferência é concluída.
-- Rodar uma vez no SQL Editor do projeto Supabase.
create table if not exists public.represados (
  id bigint generated always as identity primary key,
  tipo text not null check (tipo in ('recibo', 'repasse')),
  dados jsonb not null,
  guardado_por text not null,
  guardado_em timestamptz not null default now()
);

-- RLS ligado e sem nenhuma política: anon/authenticated não leem nem gravam.
-- Só o Worker, com a chave secreta (SUPABASE_KEY), acessa a tabela.
alter table public.represados enable row level security;
revoke all on public.represados from anon, authenticated;

-- Proprietários que pedem para segurar o repasse. A conferência separa sozinha os extratos com esses nomes
-- (comparação sem acento e sem maiúscula, nome igual ao do extrato do NIDO). Editar pelo Table Editor do Supabase.
create table if not exists public.represados_nomes (
  nome text primary key
);
-- Proprietários partilhados: mesmo `grupo` = uma caixa só (e uma conferência só) na página Represados.
-- Vários grupos separados por vírgula: o nome aparece em cada caixa.
alter table public.represados_nomes add column if not exists grupo text;
-- Caixa que soma o depósito caução no valor e no Total a repassar do relatório (pedido do usuário, 17/12/2026).
alter table public.represados_nomes add column if not exists soma_caucao boolean not null default false;
-- Caixa cujo relatório mostra os repasses sem banco como os outros, sem avisos (pedido do usuário, 17/12/2026).
alter table public.represados_nomes add column if not exists sem_aviso_banco boolean not null default false;
alter table public.represados_nomes enable row level security;
revoke all on public.represados_nomes from anon, authenticated;

-- Projetos novos do Supabase não dão acesso automático às tabelas: o Worker (chave secreta = service_role) precisa disto.
grant select, insert, delete on public.represados to service_role;
grant usage on sequence public.represados_id_seq to service_role;
grant select on public.represados_nomes to service_role;
-- O Supabase dá estas por padrão; o Worker não usa (truncate apagaria tudo de uma vez).
revoke truncate, references, trigger on public.represados, public.represados_nomes from service_role;
-- Função criada pelo Supabase (liga o RLS em tabela nova): ninguém de fora precisa executá-la.
revoke execute on function public.rls_auto_enable() from public, anon, authenticated;
-- Exemplo: insert into public.represados_nomes (nome) values ('NOME COMO VEM NO EXTRATO');

-- Log do que sobe e do que é apagado dos represados, para conferir no Table Editor (represados_log).
-- Sem nome nem valor: só quando, ação, tipo, contrato, nº do extrato, quem guardou e quem fez (no "apagou", quem
-- concluiu: o Worker manda no header X-Usuario). Guarda 30 dias:
-- cada gravação apaga o que tiver mais que isso.
create table if not exists public.represados_log (
  id bigint generated always as identity primary key,
  quando timestamptz not null default now(),
  acao text not null check (acao in ('guardou', 'apagou')),
  represado_id bigint not null,
  tipo text not null,
  contrato text,
  extrato text,
  guardado_por text,
  feito_por text
);
alter table public.represados_log enable row level security;
revoke all on public.represados_log from anon, authenticated, service_role;
-- Só leitura pelo Worker, na área do administrador (03/12/2026); quem grava é o gatilho.
grant select on public.represados_log to service_role;

-- "Concluir e apagar do banco" (02/12/2026): uma linha só por limpeza, "limpou", com os contratos e extratos juntos.
alter table public.represados_log alter column represado_id drop not null;
alter table public.represados_log drop constraint if exists represados_log_acao_check;
alter table public.represados_log add constraint represados_log_acao_check check (acao in ('guardou', 'apagou', 'limpou'));

create or replace function public.represados_registrar() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.represados_log where quando < now() - interval '30 days';
  insert into public.represados_log (acao, represado_id, tipo, contrato, extrato, guardado_por, feito_por)
  values ('guardou', new.id, new.tipo, new.dados->>'contrato', new.dados->>'numero', new.guardado_por, new.guardado_por);
  return null;
end $$;
revoke execute on function public.represados_registrar() from public, anon, authenticated, service_role;

create or replace function public.represados_limpou() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from apagados) then return null; end if;
  delete from public.represados_log where quando < now() - interval '30 days';
  -- Quem apagou vem do Worker no header X-Usuario (o PostgREST expõe os headers em minúsculas).
  insert into public.represados_log (acao, tipo, contrato, extrato, feito_por)
  select 'limpou', count(*) || ' documento(s)',
         string_agg(distinct dados->>'contrato', ', '),
         coalesce(string_agg(dados->>'numero', ', ') filter (where tipo = 'repasse'), ''),
         current_setting('request.headers', true)::json->>'x-usuario'
  from apagados;
  return null;
end $$;
revoke execute on function public.represados_limpou() from public, anon, authenticated, service_role;

drop trigger if exists represados_log on public.represados;
create trigger represados_log after insert on public.represados
  for each row execute function public.represados_registrar();
drop trigger if exists represados_limpou on public.represados;
create trigger represados_limpou after delete on public.represados
  referencing old table as apagados
  for each statement execute function public.represados_limpou();

-- Cópia de cada caixa concluída (18/12/2026, pedido do usuário): antes de apagar os documentos de uma caixa
-- ("Concluir e apagar do banco", apagar de um nome, link ou "/apagar" do Telegram), o Worker guarda aqui os dados lidos
-- (nunca o PDF), para o administrador conferir de novo na página Administrador. Ficam 7 dias (cron da meia-noite);
-- o "Limpar → Todos os represados guardados" do administrador apaga todas.
create table if not exists public.represados_concluidos (
  id bigint generated always as identity primary key,
  base jsonb not null,
  concluida_por text not null,
  concluida_em timestamptz not null default now()
);
alter table public.represados_concluidos enable row level security;
revoke all on public.represados_concluidos from anon, authenticated, service_role;
grant select, insert, delete on public.represados_concluidos to service_role;
grant usage on sequence public.represados_concluidos_id_seq to service_role;
