# Segurança

## Controles implementados

| Área | Controle | Onde |
|---|---|---|
| Login | E-mail + senha conferidos no Supabase Auth pelo Worker (chave secreta só no Worker; senha com bcrypt no Supabase); mesma resposta para e-mail ou senha errados; cadastro aberto desligado no Supabase | `worker/login.ts` |
| Sessão | JWT HS256 em cookie `__Host-sessao` (HttpOnly, Secure, SameSite=Strict), 8 h | `worker/sessao.ts` |
| Autorização | Usuária precisa existir e não estar bloqueada no Supabase Auth em **toda** requisição (revogação imediata; Supabase fora do ar = sem acesso) | `worker/auth.ts` (+ testes) |
| Força bruta | Login limitado por IP e por e-mail (10/min) + limite do próprio Supabase Auth + CSRF (Origin e header do app) | `worker/index.ts`, `worker/login.ts` |
| Dev | Login simulado só com `AMBIENTE=desenvolvimento` **e** host `localhost` | `worker/auth.ts` (+ testes) |
| CSRF | Exige `Origin` igual, `X-Requested-With` e `Content-Type: application/json` | `worker/index.ts` |
| Abuso/custo | Rate limiting por usuário (10/min), limites de tamanho, `max_output_tokens`, timeout | `wrangler.jsonc`, `worker/` |
| Validação | Entrada e saída validadas com zod (objetos estritos) | `shared/contrato.ts` |
| Segredos | `SESSION_SECRET`, `SUPABASE_KEY` só como Secret; `.dev.vars`/`.env` no `.gitignore` | — |
| Cache | `Cache-Control: no-store` em toda a API | `worker/index.ts` |
| Cabeçalhos | CSP restrita, HSTS, nosniff, Referrer-Policy, anti-clickjacking | `public/_headers` |
| XSS | Conteúdo de PDF/IA renderizado só como texto pelo React | `src/components/` |
| PDF.js | Versão 6 (sem caminho de `eval`), worker servido pelo próprio app, CSP sem `unsafe-eval` | `src/pdf/extrair.ts` |
| Prompt injection | O app não usa IA (regras em `src/nido/conferir.ts`; a rota OpenAI saiu em 17/12/2026) | — |
| Código por e-mail no login | Com `CODIGO_EMAIL` = "ligado": senha certa só gera um cookie curto (10 min) e o envio do código pelo Supabase; a sessão sai só com o código certo, com limite de tentativas por e-mail | `worker/login.ts`, `worker/sessao.ts` |
| Adm master | `app_metadata.master`, só o principal dá e tira; poderes do principal sobre contas comuns e de administrador comum, nunca sobre o principal ou outro master | `worker/index.ts`, `worker/admin.ts` |
| Grupos de acesso | Páginas liberadas por grupo (`grupos_acesso` + `app_metadata.grupos`); o Worker recusa com `sem_permissao` as rotas de página não liberada; administradores veem tudo | `worker/grupos.ts`, `worker/index.ts` |
| Calendário de contas | Rotas `/api/contas*` só com a página "calendario" liberada; zod estrito (datas reais, valores inteiros ≥ 0, ids uuid) antes de gravar; tabela `contas` com RLS sem políticas. Planilha lida no navegador, sem biblioteca, e só como texto | `worker/contas.ts`, `worker/index.ts`, `src/planilha.ts` |
| Chat com a administração | Conta comum só alcança a própria conversa (id da sessão; `pessoa` no corpo é recusada); autor e lado vêm da sessão; administrador só escreve para conta existente; resposta do Telegram só do chat do responsável e ligada pelo `telegram_id` guardado, nunca pelo texto; arquivos só PNG/JPG/WebP/áudio pelo conteúdo, até 10 MB, entregues só a quem é da conversa ou administrador, com `nosniff` e sem cache; microfone liberado só para o próprio site (`Permissions-Policy`); zod estrito, até 1200 caracteres, mostrado só como texto; tabela `chat` com RLS sem políticas, 7 dias | `worker/chat.ts`, `worker/index.ts` |
| Conferência de áreas | A base (`public/dados/terrenos.json`, dados públicos da Prefeitura) passa pelo Worker (`run_worker_first`) e só sai com login e a página "areas" liberada; sem cache compartilhado. PDF, Word e texto lidos no navegador, sem biblioteca de fora (CSP `script-src 'self'`); resultado só como texto | `worker/index.ts`, `src/components/Areas.tsx`, `src/areas/busca.ts` |
| Troca de senha no primeiro acesso | `app_metadata.trocar_senha` na criação e na troca pelo administrador; pop-up obrigatório; `/api/minha-senha` só mexe na própria conta | `worker/admin.ts`, `worker/index.ts`, `src/components/TrocarSenha.tsx` |
| Deslogar | Só o principal; grava `app_metadata.sair_antes` e o Worker recusa sessão criada antes disso na próxima requisição | `worker/admin.ts`, `worker/auth.ts` |
| Computador confiável | Cookie `__Host-confiavel` assinado, 30 dias, só para a mesma usuária; pula só o código (captcha e senha continuam); trocar `SESSION_SECRET` revoga todos | `worker/sessao.ts`, `worker/login.ts` |
| Captcha no login | Cloudflare Turnstile conferido no Worker antes da senha; sem `TURNSTILE_SECRET`, login recusado | `worker/login.ts`, `src/components/Login.tsx` |
| Área do administrador | O principal (`ADMIN_EMAIL`) e as administradoras que só ele nomeia (`app_metadata.admin`, lido no Worker a cada requisição); demais recebem 404. Nomeada não mexe em contas de administrador nem dá permissão. Senhas nunca lidas nem registradas; o administrador não apaga a si mesmo | `worker/admin.ts`, `worker/index.ts` |
| Logs | Só `{evento, rota, codigo}`; invocation logs desligados | `worker/index.ts`, `wrangler.jsonc` |

## Checklist de implantação

- [ ] Represados e conferência do dia: rodar `supabase/represados.sql`, `supabase/conferencia.sql`, `supabase/grupos.sql`, `supabase/contas.sql` e `supabase/chat.sql` no projeto Supabase e gravar `SUPABASE_URL` e `SUPABASE_KEY` com `npx wrangler secret put`.

- [ ] Alertas: criar o bot no @BotFather e gravar `TELEGRAM_TOKEN` e `TELEGRAM_CHAT_ID` com `npx wrangler secret put` (sem eles, os alertas falham em silêncio e o chat funciona só dentro do app, sem imagens nem áudio).

- [ ] `TURNSTILE_SECRET` gravado com `npx wrangler secret put` (widget em Cloudflare → Turnstile, com o domínio do app).
- [ ] `ADMIN_EMAIL` gravado com `npx wrangler secret put` (só esse e-mail vê a área do administrador e gerencia acessos).
- [ ] Supabase → Authentication → Users mostra só as pessoas autorizadas, e *Allow new users to sign up* está desligado.
- [ ] Senhas entregues por canal privado; ninguém compartilha a própria senha.
- [ ] `SESSION_SECRET` (≥ 32 caracteres aleatórios) via `wrangler secret put`.
- [ ] Sem login, `/api/eu` retorna 401; senha errada é recusada.
- [ ] `preview_urls: false`.
- [ ] Workers Logs/Logpush revisados: nenhum conteúdo de documento.
- [ ] WAF *payload logging* desabilitado para este domínio.
- [ ] Nenhum analytics/RUM que capture conteúdo da página.
- [ ] `npm audit` sem vulnerabilidades altas.

## Riscos conhecidos

- Alertas no Telegram: o token do bot só como Secret; mensagem em texto puro (sem `parse_mode`), números de contrato/extrato só com letras, dígitos e `./-` (não servem para passar texto), limite por usuária (10/min). Quem tiver o token manda mensagem como o bot, mas não lê o app.
- Represados no Supabase: CPF/CNPJ e dados bancários ficam guardados até a conclusão. Mitigação: só o Worker acessa (Secret `SUPABASE_KEY`, nunca no navegador), RLS sem políticas para `anon`/`authenticated`, dados validados (zod) antes de gravar, apagados ao concluir. A cópia das caixas concluídas (`represados_concluidos`) fica no máximo 7 dias (cron), com os mesmos cuidados, e só administradores a leem. Quem tiver a chave secreta lê tudo: guardar só como Secret.
- Conferência do dia no Supabase (`conferencia`): mesmos cuidados dos represados (só o Worker, RLS sem políticas, zod antes de gravar). Fica no máximo até a meia-noite (cron). O log (`conferencia_log`) só recebe números (o Worker recusa letras); `service_role` só tem `insert` nele.

- O relatório (tela e impressão) mostra CPF/CNPJ e dados bancários dos proprietários. O app guarda só a conferência do dia (até concluir ou a meia-noite), mas o
  PDF impresso ou salvo fica com o usuário: tratar como documento sigiloso.
- A limpeza de memória no navegador é de melhor esforço.
- Sessões não podem ser derrubadas individualmente (sem banco): apagar ou bloquear a usuária no Supabase Auth corta o acesso na hora; trocar `SESSION_SECRET` derruba todos.
- Sem verificação em duas etapas (pode ser acrescentada com código de app autenticador) e sem “esqueci a senha” automático.
- Hash rápido (SHA-256) só é seguro porque as senhas são geradas e longas. Nunca aceitar senha escolhida por pessoa sem trocar para PBKDF2/Argon2.
- Arquivos estáticos (HTML/JS/CSS/logo) são acessíveis sem login; não contêm dados.
- O login e o site passam pela Cloudflare; os documentos não saem do navegador (ver PRIVACY.md).

## Reportar problemas

Comunicar o responsável técnico diretamente. Não abrir issues públicas com detalhes.
