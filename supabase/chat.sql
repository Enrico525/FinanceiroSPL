-- Chat com a administração (29/12/2026): uma conversa por pessoa (`pessoa` = id da conta), lida por todos os
-- administradores. Mensagens com mais de 7 dias saem no cron da meia-noite; apagar a conta apaga a conversa.
-- Rodar uma vez no SQL Editor do projeto Supabase (o mesmo dos represados).
create table if not exists public.chat (
  id bigint generated always as identity primary key,
  pessoa uuid not null references auth.users (id) on delete cascade,
  autor text not null, -- e-mail de quem escreveu
  de_admin boolean not null,
  texto text not null check (length(texto) <= 4096), -- 4096: limite de uma resposta no Telegram
  lida boolean not null default false, -- pelo outro lado (um administrador abriu = lida para todos eles)
  criada_em timestamptz not null default now(),
  telegram_id bigint unique -- a mensagem no Telegram do responsável: liga a resposta à conversa e não a grava duas vezes
  -- Imagem ou áudio: o arquivo fica só no Telegram; aqui, a referência (file_id) para buscá-lo.
  arquivo_id text,
  arquivo_tipo text check (arquivo_tipo in ('imagem', 'audio')),
  check (texto <> '' or arquivo_id is not null)
);
create index if not exists chat_pessoa on public.chat (pessoa, id);
-- RLS ligado e sem políticas: só o Worker (chave secreta) acessa.
alter table public.chat enable row level security;
revoke all on public.chat from anon, authenticated, service_role;
grant select, insert, update, delete on public.chat to service_role;
