# Special Hub — Special Imóveis

Ferramenta interna para conferir os **Recibos do Locatário** contra os **Extratos de Repasse** exportados do NIDO
e somar o que deve ser repassado por conta (Itaú e Bradesco).
Os PDFs são lidos e conferidos **no navegador**, com regras fixas e sem IA. O PDF nunca sai do computador; só os
dados lidos da conferência do dia (e dos represados) ficam guardados no Supabase até serem concluídos.

**Endereço:** <https://specialhub.specialimoveis.workers.dev> (acesso só com e-mail e senha cadastrados)

> **Status:** em uso com lotes reais. Regras em [docs/REGRAS-CONFERENCIA.md](docs/REGRAS-CONFERENCIA.md);
> perguntas em aberto com o financeiro em [CLAUDE.md](CLAUDE.md#pendências-aguardando-o-negócio).

## Funcionalidades

**Páginas (menu lateral)**

| Página | Para que serve |
|---|---|
| **Juntar PDF** | Junta vários Extratos de Repasse num PDF só e baixa o arquivo para o computador |
| **Repasses únicos** | Os recibos ficam carregados e você confere um ou vários extratos por vez |
| **Repasses juntados** | Todos os recibos × todos os extratos de uma vez (ou o PDF juntado). É a **conferência do dia**, compartilhada |
| **Represados** | Repasses que o proprietário pediu para segurar: separados sozinhos na conferência, conferidos e concluídos aqui |

**Conferência do dia compartilhada** (Repasses juntados)

- A conferência fica guardada no Supabase: só os dados lidos e o que vocês decidem na tela (excluídos, aceitos,
  trocas de conta, lançamentos manuais), **nunca o PDF**. Fechar a janela ou abrir em outro computador mostra a mesma
  conferência, para todas as usuárias.
- A tela salva sozinha 1 s depois de cada mudança e busca o que a outra pessoa mudou a cada 30 s e ao voltar para a
  aba. Se as duas salvarem ao mesmo tempo, aparece "A outra pessoa mudou a conferência ao mesmo tempo", a tela
  atualiza e é só repetir o último clique.
- A conferência do dia é apagada sozinha à meia-noite (horário de Brasília); não há botão para apagar antes. Os represados **não** são apagados por isso.
- Cada ação (conferiu, excluiu, trocou conta, concluiu…) fica num log com quem e quando, só com números de
  contrato e extrato (tabela `conferencia_log` no Supabase, 30 dias).

**Conferência**

- Casa recibo e extrato por **contrato + vencimento** e aplica as regras do financeiro, centavo por centavo.
- Separa o resultado em: com divergência, conferir manualmente, recibo sem extrato, extrato sem recibo e sem divergência.
- Mostra em qual arquivo e página está cada contrato (no PDF juntado, também o arquivo original).
- “Conferi manualmente: marcar como certo” tira o contrato da lista de pendências; dá para desfazer.
- Depois de conferir, dá para **adicionar ou trocar recibos e extratos** (dois campos lado a lado, ao lado do
  "Analisar de novo"): o que for enviado substitui o que havia do mesmo contrato e vencimento (recibo esquecido ou
  versão corrigida; em contrato dividido, a parte dos outros proprietários continua). Também dá para **remover um extrato** da análise, sem recomeçar.
- **Dupla checagem:** o PDF de extratos é recusado se a contagem de extratos no texto não bater com a leitura, e
  extrato com valor diferente da soma das suas linhas aparece em vermelho no topo.
- **Lotes anteriores já pagos** (opcional): extrato que já veio num lote pago sai da soma e aparece em vermelho no
  topo até você confirmar que ainda deve ser pago.

**Relatório**

- Feito para pagar: uma tabela por conta de saída com contrato, proprietário, dados bancários e valor. O que bateu
  e o que foi apontado ficam na tela de resultado, não no relatório.
- **Pesquisa de contrato** acima das tabelas: mostra só os contratos com aquele número (a impressão continua com todos).
- **Total a repassar** no geral e por conta de saída: repasse para Bradesco sai do Bradesco; para qualquer outro
  banco, sai do Itaú.
- **Relatório por conta:** “Todos”, “Só Bradesco” ou “Só Itaú”. Com uma conta escolhida, totais, contratos e
  impressão mostram só aquela conta.
- **Dados bancários** de cada proprietário, como estão no extrato: CPF/CNPJ, forma de pagamento, banco, agência,
  conta, tipo de conta e observação do cadastro (costuma indicar o titular da conta).
- **Extrato sem banco:** fica destacado até você escolher em qual conta somar.
- **Trocar a conta à mão:** “Pagar pelo Itaú/Bradesco” na tabela muda a conta de qualquer repasse. O repasse trocado
  ganha um quadro vinho “Conta trocada à mão: pagar pelo …” (tela e impressão) com o botão “Voltar para o …
  (como veio no extrato)”.
- **Lançamentos manuais:** valores de repasses feitos por fora do NIDO (sem extrato) podem ser digitados e somam
  no total da conta escolhida. Só somam; não são conferidos.
- **Remover extrato:** botão em cada contrato, no quadro “sem banco” e numa lista com pesquisa por número do
  contrato e por valor. O contrato removido sai do resultado e do relatório; “Colocar de volta” desfaz.
- “Imprimir / salvar em PDF” gera a cópia do que está na tela; “Salvar só do Itaú” e “Salvar só do Bradesco”
  já abrem a impressão com o relatório daquela conta.

**Avisos**

- **Possível erro no app:** quando o app acha sinal de bug (extrato que sumiu ou foi contado duas vezes, PDF
  recusado, erro na tela), o responsável recebe um alerta no Telegram, sem nome, CPF, conta nem valor.
- **Chat** (topo da tela): cada pessoa conversa com a administração, com texto, imagem e áudio. As mensagens vão também ao
  Telegram do responsável, que pode responder por lá; no app, ficam 7 dias.
- **Avisar um problema** (topo da tela): abre o chat com a mensagem começada. Se o contrato está na
  conferência aberta, vai junto um arquivo com a cópia dos recibos e extratos lidos dele, **sem nome, CPF/CNPJ,
  conta nem endereço** (proprietários como "Proprietário A/B"), com os lançamentos e valores, para reproduzir o erro.

## Como funciona

1. **Login.** E-mail + senha cadastrados no Supabase Auth pelo administrador. O Worker da Cloudflare confere a senha
   e cria uma sessão de 8 horas num cookie assinado; em toda ação confere se a usuária ainda está ativa. Não há
   cadastro pelo site nem “esqueci a senha”.
2. **Leitura dos PDFs.** O navegador abre os PDFs com o PDF.js e extrai o texto de cada página. O arquivo e o
   texto **não saem do computador**.
3. **Interpretação.** Como os relatórios do NIDO têm layout fixo, o app transforma o texto em registros (contrato,
   vencimento, lançamentos, valores, banco) com regras fixas (`src/nido/ler.ts`).
4. **Conferência.** As regras de [docs/REGRAS-CONFERENCIA.md](docs/REGRAS-CONFERENCIA.md) são aplicadas em
   centavos inteiros (`src/nido/conferir.ts`). Não há IA em nenhuma etapa.
5. **Resultado e relatório.** Em **Repasses juntados**, os dados lidos e as decisões ficam no Supabase até
   a meia-noite. Em **Repasses únicos**, ficam só na memória da página (sair,
   recarregar ou fechar apaga). Não há histórico de dias anteriores.

O servidor (Worker) cuida do login, da conferência do dia, dos represados e dos alertas, e entrega o site. Detalhes em [ARCHITECTURE.md](ARCHITECTURE.md).

## Como usar

1. Entre com **e-mail + senha**.
2. Exporte do NIDO o **Recibo do Locatário** e os **Extratos de Repasse**, em PDF.
   PDF feito por “Imprimir → Microsoft Print to PDF” não tem texto e é recusado.
3. Se os extratos vieram em vários arquivos, use **Juntar PDF** para ter um só (opcional: o app também aceita
   vários arquivos de cada lado).
4. Em **Repasses juntados** (ou **Repasses únicos**), adicione os PDFs e clique em **Conferir**. Se outra pessoa já
   conferiu hoje, a conferência dela aparece direto.
5. Trate as pendências:
   - **Com divergência** e **Conferir manualmente:** confira no NIDO e marque “Conferi manualmente” quando estiver certo.
   - **Recibo sem extrato** e **Extrato sem recibo:** normalmente é arquivo que não foi enviado.
6. Abra **Ver relatório de repasses**. Escolha a conta dos extratos sem banco, digite os lançamentos
   manuais, remova o que não entra no lote e escolha “Só Bradesco” ou “Só Itaú” para imprimir um relatório por conta.
7. “Imprimir / salvar em PDF” guarda a cópia. À meia-noite a conferência do dia é apagada sozinha.

## Gerenciar acessos

Pelo app: rodinha de configurações → **Administrador** (só aparece para o e-mail do Secret `ADMIN_EMAIL`). Lá dá para
criar acesso (e-mail + senha), trocar senha e apagar; senhas não podem ser vistas, só trocadas. A mesma página mostra os
logs e baixa uma cópia da conferência do dia. Ou pelo painel do Supabase (projeto dos represados), em
**Authentication → Users**. Vale na hora, sem publicar o app.

| Situação | Onde |
|---|---|
| Nova pessoa | **Add user → Create new user**: e-mail + senha, com **Auto Confirm User** marcado. Entregue a senha em particular |
| Esqueceu a senha ou a senha vazou | Abra a usuária → troque a senha |
| Tirar o acesso | Apague a usuária (ou bloqueie): perde o acesso na próxima ação |
| Desconectar todo mundo | Trocar o `SESSION_SECRET` (`npx wrangler secret put SESSION_SECRET`) |

- O cadastro aberto precisa ficar **desligado** (Authentication → Sign In / Providers → *Allow new users to sign up*):
  com ele ligado, qualquer pessoa com o endereço do Supabase poderia criar uma conta e entrar.
- A sessão dura 8 horas. Se o Supabase estiver fora do ar, ninguém entra.

## Comandos do projeto

Requisitos: Node.js 22+ (testado com 24) e conta Cloudflare (Workers, plano gratuito serve).

| Comando | O que faz |
|---|---|
| `npm install` | Instala as dependências (primeira vez ou depois de atualizar o projeto) |
| `npm run dev` | App + Worker rodando no computador |
| `npm test` | Testes automáticos (Vitest) |
| `npm run typecheck` | Checagem de tipos |
| `npm run build` | Checagem de tipos + build de produção em `dist/` |
| `npm run preview` | Build + servidor local com a versão de produção |
| `npm run deploy` | Typecheck + testes + build + **publicação no site** |
| `npm run cf-typegen` | Regenera os tipos do Worker após mudar o `wrangler.jsonc` |

### Rodar no computador

```bash
npm install
```

```bash
cp .env.example .dev.vars
```

```bash
npm run dev
```

Em `localhost`, com `AMBIENTE=desenvolvimento` e `DEV_EMAIL` preenchido, o login é pulado.
Para testar o login real, veja [docs/DEPLOY-TESTE.md](docs/DEPLOY-TESTE.md#testar-o-login-localmente).
Use só documentos **fictícios ou anonimizados**: nunca versione PDFs reais (têm CPF, nomes e contas).

### Publicar

```bash
npm run deploy
```

O comando só publica se a checagem de tipos e os testes passarem. Passo a passo da primeira publicação em
[docs/DEPLOY-TESTE.md](docs/DEPLOY-TESTE.md) e checklist em [SECURITY.md](SECURITY.md#checklist-de-implantação).
Secrets na Cloudflare: `SESSION_SECRET`, `SUPABASE_URL`, `SUPABASE_KEY`, `TELEGRAM_TOKEN` e `TELEGRAM_CHAT_ID`.
Tabelas do Supabase: `supabase/represados.sql` e `supabase/conferencia.sql` (rodar no SQL Editor).
Cron diário às 03:00 UTC (meia-noite de Brasília): apaga a conferência do dia e mantém o Supabase grátis ativo.
Nenhum segredo vai para o Git.

## Estrutura do código

| Pasta | Conteúdo |
|---|---|
| `src/` | Site (React): `App.tsx` (páginas e sincronização da conferência do dia), `components/` (login, seletor de PDF, resultado e relatório, avisos), `copia.ts` (cópia sem dados pessoais do "Avisar um problema") |
| `src/pdf/` | `extrair.ts` (leitura do PDF no navegador) e `juntar.ts` (Juntar PDF) |
| `src/nido/` | `ler.ts` (texto do NIDO → registros) e `conferir.ts` (regras e totais), com os testes ao lado |
| `worker/` | Servidor na Cloudflare: login, sessão, rotas, `conferencia.ts` (conferência do dia), `represados.ts`, `alerta.ts` (Telegram) |
| `supabase/` | Tabelas e permissões do Supabase (`represados.sql`, `conferencia.sql`) |
| `shared/` | Limites e contrato, usados pelo site e pelo Worker |
| `docs/` | Regras da conferência, perguntas ao financeiro, guia de publicação e desenhos/planos (`docs/superpowers/`) |

Limites por arquivo: 20 MB e 1.000 páginas (cabe um PDF juntado com ~400 extratos). Não há limite de quantidade de arquivos.

## Identidade visual

Marca: `#EFEBE0` (fundo), `#F3EEE6` (faixas e campos) e `#8A1C17` (vinho: marca, botão principal, página atual e
total a repassar). Texto em `#2B2220` sobre superfícies `#FBF9F5`. Status em tons suaves: verde (bateu), âmbar
(conferir à mão, avisos) e vermelho (divergência). Fontes: Source Sans 3 no texto e Newsreader nos títulos.
O logo mantém as cores originais.

## Documentação

[Regras da conferência](docs/REGRAS-CONFERENCIA.md) · [Publicação e acessos](docs/DEPLOY-TESTE.md) ·
[ARCHITECTURE.md](ARCHITECTURE.md) · [SECURITY.md](SECURITY.md) · [PRIVACY.md](PRIVACY.md) · [CLAUDE.md](CLAUDE.md)
