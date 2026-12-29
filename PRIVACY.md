# Privacidade e tratamento de dados

> Rascunho técnico. **Não** declara conformidade com a LGPD. Os itens marcados ⚖️ exigem validação jurídica/DPO.

## Finalidade

Conferência interna de documentos financeiros da imobiliária por funcionários autorizados.

## Dados tratados

Conteúdo textual de documentos financeiros, que pode incluir dados pessoais de clientes, proprietários,
inquilinos, funcionários e fornecedores (nomes, CPF/CNPJ, valores, endereços e dados bancários dos proprietários:
banco, agência e conta). E-mail da usuária para login (conta no Supabase Auth).

## Fluxo e retenção

| Local | O que existe | Retenção |
|---|---|---|
| Navegador do usuário | PDFs, texto, registros lidos, resultado, relatório e lançamentos manuais digitados (em memória; em "Repasses juntados" os dados lidos e as decisões também vão ao Supabase, ver abaixo) | Até nova conferência, sair, recarregar ou fechar a página (melhor esforço) |
| Computador do usuário | PDF baixado pelo "Juntar PDF" e relatório impresso/salvo em PDF (contém CPF/CNPJ e dados bancários) | Fora do controle do app: cabe ao usuário guardar e descartar ⚖️ |
| Cloudflare Worker | Nenhum dado dos documentos (a conferência roda no navegador) | — |
| Cookie de sessão (navegador) | Nome do usuário, assinado | Até 8 h ou até sair |
| Supabase (tabela `represados`) | Só os **represados**: dados lidos dos recibos e extratos (nomes, CPF/CNPJ, valores, endereço, dados bancários) e o nome de quem guardou, mais a lista de nomes dos proprietários represados. O PDF não. | Até a pessoa concluir a conferência daquele proprietário (apaga na hora) ⚖️ |
| Supabase (tabela `represados_concluidos`) | Cópia de cada caixa dos represados apagada do banco: os mesmos dados lidos (nomes, CPF/CNPJ, valores, endereço, dados bancários) e quem concluiu. Só administradores veem e baixam. O PDF não. | 7 dias (cron da meia-noite) ⚖️ |
| Supabase (tabela `represados_log`) | Log dos represados: uma linha por documento guardado e uma por documento apagado (a troca para uma linha só por limpeza, "limpou", está em `supabase/represados.sql` e falta rodar no SQL Editor); quando, tipo, quem guardou e quem apagou. Sem nome, CPF ou valor. | 30 dias (cada gravação apaga o que for mais antigo) |
| Supabase (tabela `conferencia`) | A **conferência do dia** de "Repasses juntados", compartilhada pelas usuárias: dados lidos dos recibos, extratos e lotes anteriores (nomes, CPF/CNPJ, valores, endereço, dados bancários), extratos excluídos e liberados, represados separados na leva, divergências aceitas, trocas de conta, lançamentos manuais e quem salvou por último. O PDF não. | Até a meia-noite de Brasília (cron apaga) ⚖️ |
| Supabase (tabela `contas`) | **Calendário de contas**: contas a pagar da Special (nome, descrição, cor, valor, vencimento, mensal ou não, quantas parcelas, e por mês o valor, o dia e se foi paga), digitadas ou importadas de planilha (a planilha não é enviada; só as contas lidas). | Até alguém apagar a conta no calendário ⚖️ |
| Supabase (tabela `chat`) | **Chat com a administração**: texto das mensagens, e-mail de quem escreveu, quando, se foi lida e o id dela no Telegram. A mensagem da pessoa também vai ao Telegram do responsável, de onde o app não a apaga. **Imagens e áudios** ficam só no Telegram do responsável (até ele apagar); a tabela guarda a referência. Podem mostrar dados pessoais: a tela pede para conferir antes de enviar. Lido pela própria pessoa e por todos os administradores. É texto livre: a tela pede para não escrever CPF nem dados de conta. | 7 dias (cron da meia-noite), ou até a conta ser apagada ⚖️ |
| Navegador (memória da aba) | **Conferência de áreas**: o documento ou a lista de endereços (e nomes, se houver) e o resultado. Nada vai ao Worker nem ao Supabase; a base de terrenos vem do app e não tem nome de dono. | Até fechar ou recarregar a aba |
| Supabase (tabela `conferencia_log`) | Log da conferência do dia: quando, quem, ação (conferiu, excluiu, trocou conta, limpeza automática…) e nºs de contrato e extrato. Sem nome, CPF, conta ou valor. | 30 dias (cada gravação apaga o que for mais antigo); não é apagado pela limpeza da meia-noite |

| Telegram (chat do responsável) | **Alertas**: (1) automático quando o app acha sinal de bug (extrato perdido ou contado duas vezes, soma do NIDO sem explicação, PDF recusado, erro na tela): categoria, nº do contrato e do extrato e um detalhe curto (ex.: tipo do erro), sem nome, CPF, conta nem valor; (2) chat e "Avisar um problema": o texto, as imagens e os áudios da pessoa, mais (no "Avisar um problema", se o contrato está na conferência em tela) um arquivo com a cópia dos recibos e extratos lidos dele: lançamentos e valores, sem nome, CPF/CNPJ, conta, endereço nem nome de arquivo (proprietários como "Proprietário A/B"). Os dois levam o e-mail de quem conferiu ou enviou. O app não guarda os alertas nem a cópia; o texto do chat, sim (tabela `chat`). | No Telegram, até o responsável apagar ⚖️ |

Logs técnicos contêm apenas categoria de erro e rota, sem conteúdo.

## Fornecedores

- **Supabase**: guarda os represados, a conferência do dia e as contas de login (projeto Supabase separado). Acesso só pelo Worker, com chave secreta; RLS ligado sem políticas. ⚖️ contrato/DPA com o Supabase.
- **Cloudflare Turnstile** (captcha do login): a página de login carrega o script da Cloudflare, que avalia o navegador (sem cookies de rastreamento, segundo a Cloudflare). Não recebe e-mail nem senha.

- **Telegram**: recebe os alertas (bot do responsável). Conversa com bot não tem criptografia de ponta a ponta: o Telegram consegue ler. O chat pede para não escrever nem mostrar nome de cliente, CPF nem dados de conta, mas quem decide é a pessoa. ⚖️

- **Cloudflare** — hospedagem. Processamento fora do Brasil. ⚖️

## Pontos para o jurídico / DPO ⚖️

- Base legal do tratamento (art. 7º / 11 da LGPD).
- Transferência internacional (art. 33) e contratos (DPA) com Cloudflare.
- Transparência aos titulares e canal de atendimento aos direitos (art. 18).
- Encarregado (DPO) e canal de contato: **a definir**.
- Registro de auditoria: logs dos represados (`represados_log`) e da conferência do dia (`conferencia_log`), 30 dias, visíveis ao administrador no app.
- O administrador pode baixar um JSON com a conferência do dia (dados lidos, com nomes, CPF e contas) para o próprio computador; o app não guarda essa cópia.
- Guarda e descarte dos relatórios impressos ou salvos em PDF, que trazem CPF/CNPJ e dados bancários.
