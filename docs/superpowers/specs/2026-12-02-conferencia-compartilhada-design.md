# Conferência do dia compartilhada (02/12/2026)

## Por quê
Duas pessoas fazem a conferência. Ela tem de continuar lá ao fechar a janela e aparecer igual em outro computador.

## Decidido pelo negócio
- Uma conferência só, a mesma para as duas (não é uma por pessoa).
- Guardar **só os dados lidos** dos PDFs, nunca o PDF.
- No fim do dia, depois que elas finalizam, o banco apaga tudo: nada passa para o dia seguinte.
- **Os represados nunca são apagados por isso**: concluir e o cron mexem só na tabela `conferencia`. A tabela
  `represados` continua como hoje (só sai com "Concluir e apagar do banco" na página Represados).

## Abordagens
1. **Uma linha no Supabase com a conferência inteira (escolhida).** Tabela `conferencia` com uma linha só: os dados
   lidos e as decisões da tela em `jsonb`, mais um número de versão. Salva a cada mudança e busca a cada 30 s.
   Se as duas salvarem quase juntas, a segunda recebe "mudou", a tela recarrega e a pessoa repete o clique.
   Simples e no mesmo padrão dos represados.
2. Uma linha por ação (exclusão, troca de conta…) somadas na leitura: junta os cliques das duas sem conflito, mas
   cada tipo de ação vira código de mescla. Muito código para duas pessoas.
3. Supabase Realtime (atualização instantânea): exige chave do Supabase no navegador; quebra a regra de que só o
   Worker acessa o banco. Descartada.

## Desenho
- **Banco** (`supabase/conferencia.sql`): tabela `conferencia` (`id` fixo = 1, `dados jsonb`, `versao int`,
  `atualizado_por`, `atualizado_em`). RLS sem políticas, só `service_role` com select/insert/update/delete.
- **Worker** (`worker/conferencia.ts`):
  - `GET /api/conferencia` → `{ dados, versao }` ou `null`.
  - `POST /api/conferencia` `{ versao, dados }` → grava só se a versão do banco é a mesma (sobe +1); senão
    responde o erro `conferencia_mudou`.
  - `POST /api/conferencia/apagar` → apaga a linha ("Concluir conferência do dia").
  - Cron diário à meia-noite de Brasília (03:00 UTC) apaga a linha. Ele também mantém o Supabase ativo, então
    substitui o cron de 3 em 3 dias.
  - `dados` validado com zod (mesmos `Recibo`/`Repasse` dos represados + listas de ids/escolhas, com limites).
- **O que vai em `dados`**: recibos, extratos e lotes anteriores lidos; excluídos; já pagos liberados; represados
  separados na leva; divergências aceitas; trocas de conta; lançamentos manuais.
- **Tela**: só a página **Repasses juntados**. Ao abrir, carrega a conferência guardada. A cada mudança salva
  (espera 1 s sem cliques). A cada 30 s e ao voltar para a aba, busca a versão do banco. Botão
  "Concluir conferência do dia" (com confirmação) apaga do banco e limpa a tela. Conferir PDFs novos com uma
  conferência guardada pede confirmação para substituir.
- **Log** (pedido do negócio): tabela `conferencia_log`, no mesmo jeito do `represados_log`. Uma linha por ação:
  quando, quem (`feito_por`), ação, nº do contrato e nº do extrato. Ações: `conferiu` (PDFs novos),
  `analisou_de_novo`, `excluiu`, `restaurou`, `liberou_ja_pago`, `aceitou`, `desfez_aceite`, `trocou_conta`,
  `lancou_manual`, `tirou_manual`, `concluiu`, `limpeza_automatica` (cron) e `conflito` (salvou junto com a outra).
  **Sem nome, CPF, conta nem valor** (os ids internos têm o nome do proprietário, por isso só vão os números).
  A tela manda a ação junto com o salvamento; o Worker valida (números só com dígitos) e grava. Guarda 30 dias e
  **não** é apagado pela limpeza da meia-noite. Ver no Table Editor do Supabase; o app não lê o log.
- **Limpezas viram uma linha só** (pedido do negócio, para o log ficar fácil de ler):
  - Conferência: "Concluir conferência do dia" grava uma linha `concluiu`; o cron, uma linha `limpeza_automatica`.
  - Represados: hoje o `represados_log` grava um "apagou" por documento. Passa a gravar **uma linha** por
    "Concluir e apagar do banco": ação `limpou`, quem fez, e os nºs dos contratos e extratos daquela caixa juntos
    (ex.: "14793, 15210"). Sem o nome da caixa (é nome de proprietário). No banco: gatilho de comando
    (`for each statement`, com a tabela dos apagados) em vez de um por linha; `represado_id` passa a aceitar vazio.
    O "guardou" continua uma linha por documento.
- Falha no banco ao salvar: aviso na tela ("Não foi salvo"), a conferência continua na memória.

## Adicionar recibos depois de conferir (pedido do negócio)
Ao lado de "Adicionar ou trocar extratos", um campo "Adicionar ou trocar recibos": recibo esquecido entra sem
voltar ao começo. O mesmo botão "Analisar de novo" lê os dois campos. Recibo de represado é separado como hoje.
Dois retângulos lado a lado (recibos à esquerda, extratos à direita), com o "Analisar de novo" embaixo dos dois.
Regra de troca (confirmada pelo negócio em 02/12/2026): recibo novo substitui os recibos do mesmo contrato e
vencimento, como o extrato (dois boletos no mesmo vencimento: mandar os dois juntos). Fica no log como `analisou_de_novo`.

## Escolhas minhas (corrigir se quiser)
- Repasses únicos fica só na memória (é para olhar um extrato por vez); Represados já é guardado.
- Total do NIDO digitado e campos de pesquisa não são guardados (digita de novo em segundos).
- Limite de requisições próprio para salvar (60/min por pessoa), porque o atual (10/min) trava com cliques seguidos.

## Fora
- Duas conferências ao mesmo tempo, histórico de dias anteriores, edição simultânea sem conflito.
