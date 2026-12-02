# Conferência do dia compartilhada — plano

**Spec:** `docs/superpowers/specs/2026-12-02-conferencia-compartilhada-design.md`
**Execução:** nesta sessão (o usuário mandou começar), um revisor no fim.

## Decisões de implementação
- Uma linha (`id = 1`) em `conferencia`: `base jsonb` (recibos/extratos/anteriores lidos; muda só ao conferir ou
  analisar de novo) e `decisoes jsonb` (removidos, liberados, separados, aceitos, escolhas, manuais), `versao int`.
  A tela só manda `base` quando ela mudou, para não subir MBs a cada clique.
- `GET /api/conferencia?versao=N` → `{ mesma: true }` se o banco ainda está na versão N (busca leve a cada 30 s),
  senão `{ conferencia: { versao, base, decisoes } | null }`.
- `POST /api/conferencia` `{ versao: number | null, base?, decisoes, acoes }` → `{ versao }`. `versao: null` = criar
  (insert; 409 = outra criou antes). Senão `PATCH ...&versao=eq.N` com `return=representation`; vazio = conflito.
  Conflito → erro `conferencia_mudou` (409) e log `conflito`.
- `POST /api/conferencia/apagar` → apaga e loga `concluiu`. Cron diário `0 3 * * *` (00:00 de Brasília) apaga e loga
  `limpeza_automatica` só se havia algo; substitui o cron de 3 em 3 dias (também mantém o Supabase ativo).
- Log `conferencia_log` gravado pelo Worker (só `insert` para `service_role`); gatilho apaga > 30 dias.
  Ação + contrato(s) + nº(s) de extrato só com dígitos (a tela tira o resto; o Worker recusa o que não for dígito,
  vírgula ou espaço).
- `represados_log`: "apagou" por linha vira gatilho `for each statement` com `referencing old table`: uma linha
  `limpou` com contratos e extratos juntos.
- Limitador próprio `LIMITADOR_CONFERENCIA` (60/min) para os salvamentos.
- Tela: estado de `Resultado` (aceitos, escolhas, manuais) sobe para `App`. Um efeito salva 1 s depois da última
  mudança (só em "Repasses juntados"), comparando com o último JSON salvo/recebido (assim o que veio do banco não
  volta). Busca a cada 30 s e ao voltar para a aba, exceto com salvamento pendente. "Nova conferência" em
  "Repasses juntados" vira "Concluir conferência do dia" (apaga do banco). Trocar de página/sair sem perguntar
  nesse modo (está salvo).
- Analisar de novo: campos de recibos e extratos lado a lado; recibos novos substituem os do mesmo contrato e
  vencimento. Para separar recibo de represado sozinho, os separados da leva entram como contexto em `separar`.

## Tarefas
1. SQL (`supabase/conferencia.sql` + ajuste do log em `supabase/represados.sql`), aplicar no Supabase.
2. Contrato zod (`PedidoConferencia`, `AcaoConferencia`) + `worker/conferencia.ts` + rotas + cron + testes em
   `worker/worker.test.ts`: cria, conflito (409 e PATCH vazio), recusa letra no contrato do log, apagar loga
   `concluiu`, cron só loga com algo apagado.
3. `src/api.ts` + App/Resultado: carregar, salvar, buscar, concluir, aviso de conflito/falha.
4. Campos lado a lado + recibos no "Analisar de novo".
5. typecheck, testes, teste no navegador (dev), CLAUDE.md/SECURITY/PRIVACY, commit, PR, merge, deploy.

## Riscos a revisar
- Remoto chega enquanto a pessoa digita/clica: não buscar com salvamento pendente.
- A outra concluiu: a busca recebe `null` → limpa a tela e avisa.
- PDF enorme (~400 extratos + lotes anteriores): corpo até 4 MB no Worker.
- Página Represados usa o mesmo estado: nunca salvar fora de "Repasses juntados".
