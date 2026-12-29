# Arquitetura

```
Navegador (React)
  ├─ Tela de login: nome + senha (sem sessão)
  ├─ PDF.js (worker servido pelo app) → texto por página
  ├─ src/pdf/juntar.ts: junta extratos num PDF só (pdf-lib) e baixa o arquivo
  ├─ src/nido/ler.ts: lê Recibos do Locatário e Extratos de Repasse do NIDO
  ├─ src/nido/conferir.ts: regras de conferência e totais por conta (docs/REGRAS-CONFERENCIA.md), sem IA
  ├─ src/components/Resultado.tsx: resultado e relatório (por conta, dados bancários, lançamentos manuais)
  └─ Estado apenas em memória
        │ HTTPS · login/sessão e os dados lidos dos represados (a conferência do dia não envia o resto)
        ▼
Cloudflare Worker (Static Assets + /api/* + /auth/*)
  ├─ /auth/*: login por e-mail + senha conferidos no Supabase Auth, sessão em cookie assinado
  ├─ Em toda chamada /api: valida cookie (HS256) + usuária ainda ativa no Supabase Auth
  ├─ CSRF: Origin + X-Requested-With + Content-Type JSON
  ├─ Rate limiting (por usuário na API; por IP e por e-mail no login)
  └─ Valida corpo (zod, corpo até 4 MB)
```

## Endpoints

- `POST /api/alerta`: manda ao Telegram (`worker/alerta.ts`) o alerta automático de possível bug (`{ tipo: "automatico", itens }`, `src/alerta.ts`: extrato sem destino ou repetido — `extratosSemDestino` —, soma do NIDO sem explicação, PDF recusado pela contagem, erro no leitor, erro de JavaScript não tratado) ou o "Avisar um problema" (`{ tipo: "manual", contrato, texto }`). Cada tipo de alerta vai com um provável motivo fixo, sem IA.
- `GET /api/represados`, `POST /api/represados` (guardar), `POST /api/represados/apagar` (`{ ids }`): represados no Supabase (`worker/represados.ts`, REST sem biblioteca). Apagar guarda antes uma cópia da caixa em `represados_concluidos` (7 dias; `GET /api/admin/represados-concluidos` lista para o administrador e `POST /api/admin/represados-concluidos/devolver` (`{ id }`) põe a cópia de volta nos represados; o cron das 03:00 UTC apaga as velhas). Gatilho no banco grava o log (`represados_log`): uma linha por documento guardado e, depois de rodar o `supabase/represados.sql` atual no SQL Editor, uma "limpou" por limpeza (hoje ainda um "apagou" por documento).
- `GET /api/contas`, `POST /api/contas` (`{ contas }`, 1 a 500: nova ou importadas), `POST /api/contas/mudar` (a conta inteira, com `meses`), `POST /api/contas/apagar` (`{ id }`): calendário de contas (`worker/contas.ts`, tabela `contas`), só com a página "calendario". Limitador da conferência (60/min).
- `GET /api/chat` (só administradores: conversas e não lidas), `POST /api/chat/abrir` (`{ pessoa? }`: mensagens, marcando como lidas as do outro lado), `POST /api/chat` (`{ texto, pessoa?, copia? }`; sem `pessoa`, a própria conversa, que vai também ao Telegram), `POST /api/chat/arquivo[?pessoa=]` (corpo = o arquivo, que fica só no Telegram) e `GET /api/chat/arquivo?id=` (busca lá): chat de cada conta com a administração (`worker/chat.ts`, tabela `chat`, 7 dias). `pessoa` só é aceita de administradores. Limitador da conferência (60/min). As não lidas vêm em `chatNovas` no `/api/eu`.
- `GET /dados/terrenos.json`: base da Conferência de áreas (arquivo de `public/dados`, entregue pelo binding `ASSETS` depois do login), só com a página "areas"; `Cache-Control: private, no-cache`.
- `GET /api/conferencia[?versao=N]`, `POST /api/conferencia` (`{ versao, base?, decisoes, acoes }`): conferência do dia compartilhada (`worker/conferencia.ts`, tabela `conferencia`, uma linha). Com `versao`, a busca responde `{ mesma: true }` sem baixar os dados. Salvar só grava se o banco ainda está na versão da tela (senão `conferencia_mudou`, 409); `base` só vai quando os dados lidos mudaram. Cada ação vai para `conferencia_log` (só números). Limitador próprio, 60/min. Cron diário às 03:00 UTC (meia-noite de Brasília) apaga a conferência (os represados ficam) e mantém o Supabase grátis ativo.

| Rota | Método | Descrição |
|---|---|---|
| `/auth/entrar` | POST | `{ email, senha }` → confere no Supabase Auth e cria a sessão (8 h). Erro igual para e-mail ou senha errados |
| `/auth/sair` | POST | Apaga a sessão |
| `/api/eu` | GET | Nome do usuário autenticado |

Erros da API: `{ "erro": CodigoErro }` (ver `shared/contrato.ts`). O frontend traduz para pt-BR.

## Autenticação

- **Credencial:** e-mail + senha no Supabase Auth, criados pelo administrador no app ou no painel (cadastro aberto desligado), com captcha (Cloudflare Turnstile) conferido no Worker antes da senha e, com `CODIGO_EMAIL` ligado, um código mandado pelo Supabase ao e-mail cadastrado (`/auth/codigo`).
- **Autorização:** em toda requisição o Worker confere no Supabase (`admin/users/<id>`) se a usuária existe e não está bloqueada.
- **Sessão:** JWT HS256 com o id da usuária no cookie `__Host-sessao` (HttpOnly, Secure, SameSite=Strict), assinado com o Secret `SESSION_SECRET`. Expira em 8 h.
- **Revogação:** apagar ou bloquear a usuária no painel (imediato) ou trocar `SESSION_SECRET` (derruba todos).
- Os arquivos estáticos (HTML/JS/CSS/logo) são públicos e não contêm dados; tudo que tem dado passa pela API.

## Fluxo da conferência (todo no navegador)

1. Usuário adiciona PDFs de recibos e de extratos → `lerPdf` valida tamanho, assinatura `%PDF-`, senha, corrupção,
   nº de páginas e extrai texto.
2. PDF sem texto (impresso via “Microsoft Print to PDF”) é recusado: o relatório precisa ser exportado do NIDO.
3. `lerRecibos`/`lerRepasses` transformam o texto em registros; arquivo sem nenhum registro é recusado.
   Do cabeçalho do extrato saem também os dados bancários do proprietário (CPF/CNPJ, forma, banco, agência, conta,
   tipo e descrição). Em PDF de extratos, `extratosNaoLidos` conta os extratos pelo texto ("Total Pendente
   Contrato N") e o arquivo é recusado se não bater com o que foi lido.
4. `conferir` casa recibo × extrato por contrato + vencimento e aplica as regras (valores em centavos).
5. Os registros lidos ficam em memória enquanto a conferência está na tela (em "Repasses juntados", também no
   Supabase: a tela salva 1 s depois da última mudança e busca a cada 30 s e ao voltar para a aba), para permitir
   adicionar ou trocar recibos e extratos e excluir um extrato sem recomeçar (`conferirSem` refaz a conferência sem os excluídos). Extratos de
   lotes anteriores já pagos (opcional) são comparados por número e proprietário (`jaPagosAntes`) e ficam fora da
   soma até a pessoa liberar.
6. O relatório calcula os totais por conta de saída (`totais`), somando os lançamentos manuais digitados, e pode
   ser filtrado por conta (Todos / Só Bradesco / Só Itaú). A conta de cada repasse pode ser trocada à mão
   (`contaDoRepasse`). A impressão é feita pelo navegador (`window.print`).
7. "Sair", recarregar ou fechar a página apagam da tela registros, resultado, escolhas de conta e lançamentos
   manuais. Em "Repasses juntados" eles continuam no banco até a meia-noite (o cron apaga).

**Juntar PDF** (`src/pdf/juntar.ts`): copia as páginas originais dos extratos para um PDF novo, grava no próprio
arquivo de qual PDF veio cada página e só **baixa** o resultado; o app lê esse PDF como qualquer outro.

## Limites (provisórios, `shared/contrato.ts`)

20 MB por arquivo · 1.000 páginas por documento · corpo até 4 MB.

## Ambientes

- **Desenvolvimento:** `npm run dev` + `.dev.vars` (login simulado só em localhost).
- **Teste/produção:** `*.workers.dev` (sem domínio próprio: uso temporário), variáveis em `wrangler.jsonc`, segredos como Secret.

OCR não é necessário: PDF sem texto é recusado e a pessoa exporta o relatório direto do NIDO.
