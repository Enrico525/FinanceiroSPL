# Contexto do projeto

Plataforma **interna** da Special Imóveis (nome no app: **Special Hub**, desde 10/12/2026) para conferir **Recibos do Locatário × Extratos de Repasse** exportados do
sistema NIDO. A conferência roda **no navegador, com regras fixas e sem IA** (`src/nido/`); regras de negócio em
`docs/REGRAS-CONFERENCIA.md`. Toda a aplicação em **português brasileiro**.

## Regras inegociáveis

- **Sem banco de dados e sem persistência** de PDFs, textos, resultados ou histórico. Nada de D1, R2, KV, IndexedDB, localStorage, sessionStorage.
  **Exceções, no Supabase:** os represados (ver Decisões), só os dados lidos e só até concluir (depois, uma cópia de
  cada caixa concluída em `represados_concluidos` por 7 dias, só para o administrador; pedido do usuário em 18/12/2026); e as contas de login
  (Supabase Auth: e-mail e hash da senha); e o log dos represados (`represados_log`, sem nome nem valor, 30 dias);
  e a conferência do dia de "Repasses juntados" (`conferencia`, só dados lidos e decisões, até concluir ou a
  meia-noite; as concluídas ficam em `conferencias_concluidas` por 7 dias, só para o administrador; eram até a meia-noite, aumentado a pedido do usuário em 14/12/2026) com o log dela (`conferencia_log`, só números, 30 dias); e os grupos de acesso (`grupos_acesso`: só nome
  do grupo e páginas); e as contas do calendário (`contas`: nome, descrição, cor, valor, vencimento, mensal, parcelas e, por mês, valor, dia e paga;
  até alguém apagar; pedido do usuário em 07/12/2026); e o chat com a administração (`chat`: mensagens e quem escreveu,
  7 dias; pedido do usuário em 29/12/2026).
- **O PDF original nunca sai do navegador.** Só o texto extraído (por página) vai ao Worker.
- **Logs só com categorias de erro.** Nunca corpo da requisição, texto ou mensagens de exceção.
- Conteúdo de PDF é **não confiável**: renderizar só como texto (sem `dangerouslySetInnerHTML`, sem markdown).
- Autorização validada no Worker em toda requisição (cookie de sessão assinado + usuária ainda ativa no Supabase Auth).
- Não inventar regras de negócio: perguntar.
- **Só administradores criam usuárias**: o principal (e-mail do Secret `ADMIN_EMAIL`) e as administradoras que **só
  ele** nomeia na página Administrador (04/12/2026), ou o principal no painel do Supabase. Nenhuma tela de cadastro no app e **cadastro aberto sempre desligado** no Supabase (pedido do
  usuário em 04/12/2026).

## Decisões tomadas

- Stack: React + Vite + TypeScript, Cloudflare Worker com Static Assets (uma app, mesmo domínio).
- Autenticação (11/2026): **e-mail + senha no Supabase Auth** (mesmo projeto dos represados), conferidos pelo Worker
  (`worker/login.ts`, grant `password` com a chave secreta). A sessão do Supabase é descartada: o app cria o próprio
  JWT HS256 com o id da usuária no cookie `__Host-sessao` (HttpOnly, Secure, SameSite=Strict, 8 h), assinado com
  `SESSION_SECRET`. Em toda requisição o Worker consulta `auth/v1/admin/users/<id>` (`worker/auth.ts`): apagada ou
  bloqueada perde o acesso na hora; Supabase fora do ar = sem acesso. Usuárias criadas pelo administrador no painel
  (senha definida por ele, hash bcrypt do Supabase); **cadastro aberto desligado** no Supabase. Sem Google, Auth0 ou
  Cloudflare Access (o usuário não pode usar Zero Trust). Substituiu o login nome + senha gerada do Secret `USUARIOS`.
- Captcha no login (03/12/2026): Cloudflare Turnstile (widget "Special Hub - login", modo managed, domínios
  do workers.dev e localhost). Chave do site pública em `src/components/Login.tsx`; a secreta no Secret
  `TURNSTILE_SECRET`. O Worker confere o token em `/auth/entrar` antes de tentar a senha; sem Secret ou sem resposta da
  Cloudflare, ninguém entra. Local: chaves de teste da Cloudflare (sempre passam). CSP libera challenges.cloudflare.com.
- Código por e-mail no login (03/12/2026, 2FA pedido pelo usuário, para todas): depois do captcha e da senha, o Worker
  pede ao Supabase Auth (`auth/v1/otp`, `create_user: false`) um código para o e-mail cadastrado e devolve só um cookie
  curto `__Host-codigo` (JWT com id + e-mail, 10 min, audience "codigo"); `/auth/codigo` confere no Supabase
  (`auth/v1/verify`, tipo "email", limite por e-mail) e só então cria a sessão. Liga com o Secret `CODIGO_EMAIL` =
  "ligado" (ligado em 04/12/2026; sem ele, só senha). Envio por SMTP próprio no Supabase: uma **conta Gmail criada só
  para isso** (smtp.gmail.com:465, senha de app do Google, configurada pelo usuário no painel); a caixa da Universonet
  não funcionou (servidor do site × servidor de e-mail, erro 535) e o SMTP padrão do Supabase só manda para membros do
  projeto. Modelo "Magic Link" do Supabase com `{{ .Token }}` (sem link) e a logo do app; código vale 3 min (Email OTP
  Expiration = 180). Sem app autenticador (o usuário preferiu e-mail).
  "Confiar neste computador" (04/12/2026, para não digitar o código todo dia): caixa no passo do código; marcada, o
  Worker grava o cookie `__Host-confiavel` (JWT com o id, audience "confiavel", 30 dias, HttpOnly) e o login dessa
  mesma pessoa nesse computador pula o código (captcha e senha continuam). Cookie de outra pessoa não vale. Para
  desconfiar de todos de uma vez: trocar o `SESSION_SECRET`.
- Administradoras nomeadas (04/12/2026): na página Administrador, **só o principal** (`ADMIN_EMAIL`) tem "Tornar admin"
  / "Tirar admin"; a permissão fica em `app_metadata.admin` da conta no Supabase Auth (só a chave secreta altera) e o
  Worker a lê em toda requisição (`autenticarComPapel`), então tirar vale na hora. Nomeada vê a mesma página, mas só
  mexe (senha, apagar) em usuárias comuns e na própria senha; conta de administradora só o principal mexe; a conta do
  principal ninguém mexe (só ele troca a própria senha); ninguém apaga a si mesmo. Pedido do usuário.
- Grupos de acesso (04/12/2026, pedido do usuário): cada grupo libera **página por página** (Juntar PDF, Repasses
  únicos, Repasses juntados, Represados, Calendário de contas — este pronto em 07/12/2026, para uma conta só além dos administradores —, Conferência de áreas). Tabela `grupos_acesso`
  (`supabase/grupos.sql`, `worker/grupos.ts`); quem está em cada grupo fica em `app_metadata.grupos` (lista de ids).
  A pessoa pode estar em vários grupos e soma as páginas; **sem grupo, não vê nenhuma** (decisão do usuário: quem já
  usava ficou sem grupo até ser colocado). Administradores veem todas. Criam, renomeiam e apagam grupos e põem as
  pessoas neles: o principal e as administradoras nomeadas (estas só em contas comuns). O Worker confere em cada
  chamada: conferência do dia só com "Repasses juntados"; lista e guardar represados com Repasses únicos, juntados
  ou Represados; concluir e apagar represados só com Represados e sendo administrador (desde 07/12/2026). Juntar PDF não usa o Worker (só some da lateral).
  A tela relê as páginas a cada 30 s, junto com a conferência da sessão.
  Páginas exclusivas (04/12/2026, pedido do usuário, para o calendário): fora dos grupos, cada conta pode ter páginas
  só dela em `app_metadata.paginas`, marcadas no mesmo pop-up "Grupos (n)"; somam com as dos grupos.
  Na página Administrador (pedido do usuário): um botão "Grupos de acesso" abre um pop-up para criar e editar
  grupos, e cada pessoa tem um botão "Grupos (n)" que abre um pop-up para marcar os grupos dela e salvar (`Janela.tsx`); as ações de cada pessoa (trocar senha,
  deslogar, permissão de administrador, apagar) também ficam num pop-up, aberto pelo botão "Ações".
- E-mail ao criar conta (04/12/2026, pedido do usuário): o administrador continua criando a conta no app; logo
  depois o Worker pede ao Supabase o envio de "redefinir senha" (`auth/v1/recover`, `mandarBoasVindas`), cujo modelo
  "Reset password" foi trocado por **só o link do app** (`docs/email-boas-vindas.html`, colado pelo usuário no
  painel; sem senha nem link de redefinição; o app não tem "esqueci a senha"). Falha no envio não desfaz a conta: a
  tela avisa para passar o endereço à mão.
  Reenviar (10/12/2026, pedido do usuário): botão "Enviar link do app" em Acessos abre um pop-up para escolher a
  conta e manda o mesmo e-mail (`/api/admin/usuarias/link`, qualquer administrador; o endereço vem do Supabase).
- Troca de senha obrigatória (04/12/2026, pedido do usuário): conta criada pelo administrador, ou com a senha trocada
  por ele (menos a própria), ganha `app_metadata.trocar_senha`; `/api/eu` avisa e o app abre um pop-up na frente de
  tudo (`TrocarSenha.tsx`, `<dialog>` modal, sem fechar com Esc; só "Trocar senha" ou "Sair"). A pessoa troca em
  `/api/minha-senha` (só a própria conta), que desliga a marca. O Worker não bloqueia as outras rotas: a pessoa já
  passou por captcha, senha e código.
- Adm master (04/12/2026, pedido do usuário): nível acima do administrador comum, com **os mesmos poderes do
  principal** (deslogar uma pessoa ou todas, dar e tirar administrador comum, mexer em contas de administrador comum),
  menos: criar ou tirar outro master (**só o principal**, "Tornar adm master" no pop-up de Ações) e mexer na conta do
  principal ou de outro master. Fica em `app_metadata.master` (master é sempre administrador; tirar o administrador
  tira o master). "Deslogar todos" do master pula ele, o principal e os outros masters. O Worker confere em toda
  requisição (`chefe` em `worker/index.ts`).
- Deslogar (04/12/2026, pedido do usuário): na página Administrador, **só o principal** tem "Deslogar" em cada usuária
  (menos ele) e "Deslogar todas (menos você)". O Worker grava `app_metadata.sair_antes` (segundos) na conta, lendo e
  regravando o app_metadata inteiro para não perder `admin`; em toda requisição, sessão com `iat` até esse instante não
  vale (`autenticarComPapel`). A tela confere a sessão a cada 30 s (era 5 s; trocado em 04/12/2026 para poupar o limite de 100 mil requisições/dia do Workers grátis) (só com a aba à vista) e ao voltar para ela, e qualquer "não
  autenticado" leva ao login sozinho (`SESSAO_ENCERRADA` em `src/api.ts`). Não desfaz o "Confiar neste computador" (para isso, trocar o `SESSION_SECRET`).
- Área do administrador (03/12/2026, substitui "sem área admin no app"): página "Administrador", aberta pela rodinha de
  configurações, só para o e-mail do Secret `ADMIN_EMAIL` (o Worker confere em toda chamada; para as outras, as rotas
  `/api/admin/*` respondem 404; sem o Secret, ninguém é administrador). Lá: listar, criar (e-mail + senha, e-mail já
  confirmado), trocar senha e apagar usuárias (`worker/admin.ts`, API admin do Supabase Auth); o administrador não apaga
  a si mesmo. **Senhas não podem ser vistas** (o Supabase guarda só o hash), só definidas ou trocadas. Também: ver os
  dois logs (`conferencia_log` e `represados_log`; `service_role` passou a ter `select` neles) e baixar um JSON com a
  conferência do dia guardada (dados lidos + decisões, com nomes/CPF/contas; só vai para o computador dele). O painel do
  Supabase continua valendo. Sem “esqueci a senha” automático.
  Limpar o banco (07/12/2026, pedido do usuário): **só o principal e os masters**, na página Administrador, marcam
  "Conferência do dia" e/ou "Todos os represados guardados" e clicam "Limpar" (confirmação; `/api/admin/limpar`). A
  conferência sai como no cron, com "limpou_admin" e quem fez no `conferencia_log`; os represados saem todos (os nomes
  em `represados_nomes` ficam), com o log do gatilho. Ali também dá para apagar só os represados de um nome (07/12/2026, pedido do
  usuário): a lista é a das caixas da página Represados (`caixasDosRepresados` em `src/represados.ts`; o grupo
  partilhado é uma caixa só) e apaga os extratos e recibos daquela caixa, como o "Concluir e apagar do banco".
- Assets estáticos são públicos (não contêm dados); só a API exige login.
- Contrato frontend↔Worker em `shared/contrato.ts` (zod).

- Conferência NIDO (11/2026): os PDFs do NIDO têm layout fixo, então a leitura (`src/nido/ler.ts`) e as regras
  (`src/nido/conferir.ts`) são determinísticas, em centavos inteiros. A IA foi dispensada.
- Rota OpenAI (`/api/analisar`, `worker/openai.ts`): removida em 17/12/2026 a pedido do usuário (sem chave nem modelo
  configurados, o app não a chamava). Voltar a usar IA é decisão nova: perguntar antes.
- Hospedagem (11/2026): segue no `*.workers.dev` da Cloudflare, sem domínio próprio (uso temporário). Endereço `specialhub.specialimoveis.workers.dev` desde 10/12/2026 (o Worker `financeirospl` foi renomeado pela API, mantendo Secrets e crons; o Turnstile aceita os dois endereços).
- PDF gerado por "Imprimir → Microsoft Print to PDF" não tem texto (letras viram desenho): o app recusa e pede o
  relatório exportado direto do NIDO. OCR não é necessário.
- Juntar PDF (11/2026): página que junta vários Extratos de Repasse num PDF só (`src/pdf/juntar.ts`, pdf-lib,
  copiando as páginas originais) e só **baixa** o arquivo para o computador; o app lê esse PDF como qualquer outro.
  Lateral com 3 páginas: Juntar PDF, Repasses únicos (modo "um") e Repasses juntados (modo "geral").
- Página no endereço (17/12/2026, pedido do usuário): a página atual fica no `#` da URL (`#geral`, `#calendario`,
  `#admin`…), então o F5 volta para ela em vez da primeira. Não é armazenamento (nada no navegador); página não
  liberada ou desconhecida no endereço cai na primeira liberada. O `#apagar=` do link do Telegram tem prioridade.
  Em Represados, a caixa aberta vai junto (`#represados/<código>`, e `/conferindo` com a conferência aberta): o F5
  reabre a caixa e refaz a conferência dela, sem as decisões da tela (só em memória). O código é um hash da chave
  (`codigoCaixa`), para o nome do proprietário não ir para o histórico do navegador; caixa que sumiu volta aos cartões.
- Lançamentos manuais (11/2026): repasses feitos por fora do NIDO (sem extrato) são digitados no relatório, com a
  conta (Itaú/Bradesco); só somam nos totais, sem conferência, e ficam só em memória.
- Dados bancários no relatório (11/2026): CPF/CNPJ, forma, banco, agência, conta, tipo e descrição do cabeçalho do
  extrato aparecem em cada contrato do relatório (tela e impressão), só como texto e só em memória.
- Relatório de repasses (11/2026): é para pagar, não para conferir. Uma tabela por conta de saída (Itaú, Bradesco,
  sem banco) com contrato, proprietário + CPF/CNPJ, dados bancários e valor, em destaque; sem a lista de
  apontamentos e conferidos (ficam na tela de resultado). Recibo sem extrato e extrato só de caução ficam fora.
- Extrato excluído pela pessoa (11/2026): o contrato sai do resultado e do relatório, em vez de virar "recibo sem
  extrato" (`conferirSem`).
- Mesmo contrato e mesma conta de destino (banco + agência + conta) na tabela de pagamentos (27/11/2026): as linhas
  ficam juntas, cada uma com "Repasse i de n · extrato nº", e uma linha de soma em destaque (tela e impressão). Os
  totais não mudam; cada repasse continua com Excluir e troca de conta próprios. A agência é comparada só pelos 4
  primeiros números (03/12/2026: no 11973 o NIDO trouxe "2423" num extrato e "2423-6" nos outros).
- Seguro condominial (18/12/2026, pedido do usuário): é repassado só à FX e à CAVA (`RECEBEM_SEGURO_CONDOMINIAL` em
  `src/nido/conferir.ts`, nomes como no extrato); repassado a elas fica certo (antes ia para conferência manual), a
  qualquer outro proprietário é divergência. Os outros seguros repassados são divergência (21/12/2026, pedido do usuário; antes: conferência manual). "Multa seguro/incêndio/fiança" (`ehMultaSeguro`) também fica retida e fora da base da taxa ADM.
- Contas PG Special (18/12/2026, pedido do usuário): deixou de ir sempre para conferência manual; certo fica ok,
  errado continua com o selo. Na tela de resultado sai das seções de status para um card próprio "Contas PG Special", logo abaixo de "Conferir manualmente"
  (selo Certo/Com divergência em cada contrato, e lembrete para dar uma olhada mesmo nos certos);
  cada contrato do card tem a caixa "Dei uma olhada" (e uma "Marcar todos" no topo do card, pedido do usuário em 18/12/2026) e o "Ver relatório de repasses" só libera com todas marcadas
  (só na memória da tela: recarregar ou outra pessoa na conferência compartilhada marca de novo) e um quadradinho no placar; relatório e totais não mudam.
- Diferença de consumo (18/12/2026, pedido do usuário): não cabe ao financeiro conferir, então qualquer lançamento
  "Diferença"/"Dif." seguido de consumo, água, gás, luz ou energia (ex.: "Desconto ref. diferença água setembro", 14782) passa como certo (no recibo, no extrato ou nos dois). As outras "diferenças" continuam em
  conferência manual. Na tela de resultado, um card "Diferença de consumo (n)" logo abaixo de "Conferir manualmente"
  (e um quadradinho no placar) lista os contratos com esses lançamentos (`consumo` no `Caso`), só para dar uma olhada:
  sem caixinha e sem travar o relatório (18/12/2026, pedido do usuário); os contratos continuam nas seções de status.
- Taxa de intermediação (11/2026): o normal é 100% do aluguel, mas varia conforme o acordo (fora do PDF); diferente
  de 100% continua indo para conferência manual.
- Taxa Adm no recibo (11/2026): só é certa por acordo do contrato (ex.: 7840), então vira conferência manual.
- Juros (11/2026): são cobrados só sobre o aluguel e entram na base da taxa ADM, junto com a multa.
- Depósito caução (11/2026): a linha "Depósito Caução" do extrato nunca soma nos totais do relatório (`totais`);
  a conferência do contrato não muda.
  Conferência da caução (17/12/2026, pedido do usuário): `conferirCaucao` compara o total dos lançamentos de caução
  dos extratos (o bruto, não as partes) com o do recibo, em qualquer situação; diferente ou só de um lado é
  divergência (uma só: a conferência linha a linha pula a caução). Extrato com caução sem recibo: aviso "não foi
  conferida". Contas PG Special continua retendo a caução (fica com `conferirPar`). Valor × aluguéis não é
  conferido (decisão do usuário). O card azul mostra em cada caução "Igual ao recibo" ou o erro, e a caução só no recibo.
  Sem débito (17/12/2026, pedido do usuário): débito na linha da caução, ou qualquer débito no extrato só de caução,
  é divergência (com ou sem recibo). Lido das linhas, não da linha "Total de débitos e créditos": um campo novo no
  `Repasse` mudaria a chave de conteúdo dos extratos já guardados (viraria "duas versões"); linha não lida já dá
  divergência pelo líquido × Total Pendente.
- "Só cauções" no relatório (10/12/2026, pedido do usuário): ao lado de Todos/Só Bradesco/Só Itaú, mostra só os
  depósitos caução (conferência e represados, os mesmos do card azul) numa tabela com as mesmas colunas das de
  pagamento (contrato + competência, proprietário/titular + CPF/CNPJ, dados bancários, valor) e o total;
  "Imprimir" imprime essa lista. Só em memória.
- Pesquisa de contrato nas tabelas de pagamento do relatório (11/2026): só esconde na tela (`oculto-na-tela`);
  totais e impressão continuam com todos os contratos. Ela e a da lista da soma aceitam número do contrato ou nome
  do proprietário (com letras, busca no nome sem acento/maiúscula). As duas também têm um campo de valor (só os
  dígitos contam; nas tabelas de pagamento é o valor mostrado, já sem caução).
- Titular da conta na impressão (11/2026): o NIDO não tem campo de beneficiário; só na impressão, a "Descrição" do
  extrato (quando existe) vai na coluna Proprietário **no lugar** do nome do proprietário (desde 03/12/2026; antes o
  nome do proprietário ficava menor embaixo). Sem Descrição, sai o proprietário. Na tela nada muda.
  Quadro "sem banco no extrato" na área da soma (03/12/2026): sempre em destaque âmbar na tela, mesmo depois de
  escolhida a conta. Na impressão (07/12/2026, pedido do usuário), o repasse sem banco com conta escolhida sai como
  um normal: fora do quadro e sem "sem dados bancários"/"Conta escolhida à mão" na tabela; o quadro só imprime os que
  ainda não têm conta. Descrição só com símbolos (o NIDO traz "***" em cadastros sem observação) é ignorada; número no começo
  ("1 - José", 15188, 27/11/2026) sai, na tela e na impressão.
- Extrato faltando em contrato partilhado (01/12/2026): com só parte dos proprietários nos arquivos, cada parte
  continua conferida pelo percentual, mas o contrato vira **divergência** (a outra parte não seria paga: 12344 em
  26/11). Fica só aviso quando a falta tem motivo: extrato removido pela pessoa, já pago em lote anterior, represado
  separado nessa leva, ou na página Represados (`explicados` em `conferir`).
- Extrato em duas versões (11/2026): mesmo número e proprietário com conteúdo diferente é divergência (antes o
  primeiro ficava em silêncio); cópia idêntica continua contando uma vez. Desde 01/12/2026 **nenhuma versão entra na
  soma** (antes entrava a primeira: 15233, R$ 70 a menos que o lote do NIDO) e as duas aparecem em `Barrados`; a data
  de emissão do NIDO é só o dia, então o app não sabe qual é a nova.
- Adicionar ou trocar extratos (01/12/2026): "Analisar de novo" descarta tudo o que havia do mesmo contrato **e
  vencimento** dos extratos novos (antes: só o mesmo número + proprietário); outros vencimentos do contrato ficam
  (14014 tinha três meses na mesma leva).
  Contrato dividido (22/12/2026, 8179: enviar uma metade apagava a outra): a parte de outro proprietário continua
  (`trocarRepasses`), e o "conferido manualmente" do contrato que mudou é desfeito.
- Condomínio fora da base da taxa ADM (01/12/2026, financeiro): nenhum item de condomínio entra, mesmo com nome de
  aluguel ou multa (15138: "Aluguel Salão de festas", "Multa check-in academia"; `ehDoCondominio`).
- Extrato faltando em qualquer situação (01/12/2026): Sinistro, Jurídico e situações não previstas também conferem
  as partes dos proprietários e avisam a falta (11403 vinha só com uma metade, sem aviso).
- Inquilino com nome longo (02/12/2026): o resto do nome e o "Taxa Adm: n %" do cabeçalho quebram para a linha de
  baixo; o leitor junta o nome e pega o percentual de lá (12655 aparecia como "percentual da taxa ADM não encontrado").
- Taxa ADM sem linha "Aluguel" (acordos, 11/2026): conferência manual, sem calcular a base.
- Linha "Taxa Adm" (27/11/2026): além de "Taxa ADM./Aluguel", o NIDO às vezes escreve só "Taxa Adm" (15210, 13735);
  é a mesma taxa ADM (o NIDO soma no "Total Taxa Adm"). "Taxa Adm" seguida de outro texto não conta.
- Troca de conta à mão (11/2026): na tabela de pagamentos, qualquer repasse (mesmo com banco no extrato) pode ser
  mudado de conta ("Pagar pelo Itaú/Bradesco"); usa as mesmas `escolhas` do "sem banco" (`contaDoRepasse`), só em
  memória, e a impressão mostra "Conta trocada à mão". Trocada (02/12/2026): quadro vinho "Conta trocada à mão:
  pagar pelo X" (tela e impressão) com "Voltar para o Y (como veio no extrato)", que só aparece depois da troca. (Criada para o 14481, que no fim estava certo: contrato
  dividido, uma metade em cada banco.)
- Dupla checagem da soma (11/2026): ao ler um PDF de extratos, o app conta os extratos direto do texto
  ("Total Pendente Contrato N", `extratosNaoLidos`) e **recusa o arquivo** se não bater com o que foi lido (extrato
  sem ler some da soma em silêncio; o `extrato-de-repasse-8.pdf` antigo cai nisso). No relatório, extrato com valor
  diferente da soma das linhas aparece em vermelho no topo (bloco `Barrados`), mesmo sem recibo.
- Lotes anteriores já pagos (11/2026): campo opcional com os PDFs dos lotes já pagos, só em memória. Extrato com o
  mesmo número e proprietário de um lote anterior (`jaPagosAntes`) sai da soma e aparece em vermelho no topo até a
  pessoa liberar. Caso real: 14793 baixado de novo em 17/11 porque o lote de 16/11 ficou aberto no NIDO.
- Extrato de R$ 0,00 (11/2026): fora da soma, da contagem e do quadro "sem banco", como o só de caução.
- Linhas iguais no mesmo extrato (11/2026): dois lançamentos com o mesmo histórico e valor (ex.: dois "Condomínio")
  são lançamentos distintos, não partes de proprietários diferentes (antes viravam divergência falsa).
- Crédito e débito na mesma linha (11/2026): o líquido manda (11039: IPTU em Contas PG Special é retido); "Taxa
  Expediente" sem "de" também fica retida (8867).
- Honorário judicial (11/2026): fica sempre com a Special (retido, como a taxa de expediente).
- Mesmo proprietário duas vezes no mesmo vencimento (17/12/2026): é duplicidade mesmo com competências diferentes
  (antes o segundo saía da soma calado, sem divergência); só o primeiro entra na soma, até alguém decidir.
- Vários repasses na mesma competência (11/2026): só é duplicidade com o mesmo vencimento; vencimentos diferentes são
  boletos diferentes (inquilino que estava devendo, acordo: 14990). No mesmo vencimento, dois recibos diferentes,
  cada um com o extrato que credita só lançamentos dele, também são boletos diferentes (`separarBoletos`, 14682,
  27/11/2026: multa rescisória + dif. de aluguel; antes o 2º extrato saía da soma).
- Aviso de versão nova (11/2026): a cada 30 s e ao voltar para a aba, o app compara o `/assets/index-*.js` do
  index.html do servidor com o carregado (`AvisoAtualizacao.tsx`) e mostra "Atualizar agora", num aviso preso embaixo da tela (visível em qualquer ponto da página, 04/12/2026). Atualizar limpa a tela.
- Represados (11/2026): ~11 proprietários pedem para segurar os repasses. A lista de nomes fica no Supabase (tabela
  `represados_nomes`, editada no painel ou pelo MCP do Supabase; nomes reais nunca no código nem neste arquivo; 12 cadastrados em 26/11/2026).
  O nome tem de ser igual ao do extrato, ignorando acento, maiúscula, espaço e pontuação (`nomeSimples`): empresa vai
  com o nome completo ("… LTDA"), e em contrato partilhado cada proprietário é cadastrado separado. Ao "Conferir" (e "Analisar de novo"), o app
  separa **sozinho** os extratos desses proprietários e os recibos só deles (`separarRepresados`; recibo de contrato
  dividido com quem não é represado fica nos dois), guarda os dados lidos (nunca o PDF) na tabela `represados` e tira da
  conferência do dia. Se o banco falhar, a conferência não começa. Cópia idêntica não é guardada duas vezes. Projeto
  Supabase separado (usado pelos represados, pela conferência do dia e pelo login; o cron evita a pausa do plano grátis); todas as usuárias veem os mesmos. A página
  "Represados" não tem upload: lista cada nome com os dados guardados separados por contrato, e a conferência roda
  **uma caixa por vez** (nunca todos juntos): um proprietário, ou os partilhados com o mesmo `grupo` na
  `represados_nomes` (26/11/2026: caixa com os nomes juntos e cada extrato mostra de quem é). Quem divide contratos com grupos
  diferentes tem vários grupos separados por vírgula (ex.: "Amaral, Teixeira") e aparece em cada caixa; o extrato vai
  para a menor caixa que tem todos os proprietários com extrato do mesmo contrato, senão para a primeira
  (`caixaDoExtrato`). Caso real: tio em "Amaral" (com a esposa) e "Teixeira" (com os sobrinhos); sobrinhos em
  "Teixeira" e "Teixeira sobrinhos" (só eles). A página mostra um cartão por caixa; As metades de contrato partilhado vêm sempre no mesmo dia
  (mesmo em PDFs separados), então a caixa escolhida pelos extratos guardados é confiável.
  clicar abre só os extratos daquela caixa, com "Voltar para os proprietários". No relatório de repasses, um campo
  "Represados desta leva (fora da soma)" lista só os extratos separados naquela conferência (contrato, proprietário,
  valor), só na tela (não imprime) e só em memória. Somas (09/12/2026, pedido do usuário): no fim da tela
  de resultado, depois das seções, um card âmbar "Represados fora desta conferência (n)" com a soma ao lado do título
  lista cada extrato represado (contrato, proprietário, nº, valor); no relatório, em "Todos", ao lado do "Total a
  repassar" aparece a soma dos represados da leva e, embaixo dela, o total do dia com eles e com toda a caução
  (da conferência e dos represados; pedido do usuário, 09/12/2026). O Total a repassar não muda; só na tela. Caução dos represados fica fora da soma deles e separada (09/12/2026):
  entra no card e no quadradinho azuis da caução (marcada "represado"), não no card dos represados; no relatório, na linha "Fora do total", com valor à parte, e em azul embaixo da soma dos represados (conferência + represados; o bloco da direita aparece sempre em "Todos", com 0). Sempre à vista, com R$ 0,00 quando não há. Na caixa partilhada (mais de um nome), o relatório tem "Só <nome>" e
  "Salvar só de <nome>" para cada proprietário (lançamentos manuais ficam fora; o quadro vermelho do topo também
  mostra só o dele, 17/12/2026).
  Caução somada (17/12/2026, pedido do usuário): `represados_nomes.soma_caucao` marca os nomes cuja caixa soma o
  depósito caução no valor de cada contrato e no Total a repassar do relatório ("inclui caução de R$ X" e uma linha
  "Caução somada no total"), na tela e na impressão. Ligado só no grupo de duas empresas pedido pelo usuário (nome
  no banco, não no código); as outras caixas e a conferência do dia continuam com a caução fora do total.
  Sem aviso de banco (17/12/2026, pedido do usuário, mesmo grupo): `represados_nomes.sem_aviso_banco` tira do
  relatório da caixa o quadro âmbar "sem banco", o "sem dados bancários no extrato" e o destaque da linha; esses
  repasses ficam em "Outros repasses" (totais e tabela) como os demais. A conta ainda pode ser escolhida na tela
  ("Pagar pelo Itaú/Bradesco" na linha, não imprime).
  Planilha do proprietário (17/12/2026, pedido do usuário, só nessa caixa: aparece com `soma_caucao`): no relatório,
  "Escolher planilha" recebe o .xlsx que ele já usa; uma caixa seletora lista as abas da planilha (padrão: a última) e
  "Baixar preenchida" baixa o mesmo arquivo com a aba escolhida preenchida pelos extratos do relatório; depois a tela
  segue com a planilha já preenchida e a lista mostra o nome novo da aba (`src/planilhaRepasse.ts`; só no navegador, nada guardado). Muda só valores
  (formatação igual): linha achada pelo Cód. (= contrato); a coluna de cada lançamento vem do cabeçalho do bloco da rua
  (Aluguel, Multa, Desp. Área Comum, "… Prop" → Desp. início locação, IPTU, Abono, TAG, Faxineira, Taxa Adm.; o resto,
  caução inclusive, em Extra); vencimento do extrato; total com fórmula fica fórmula, digitado vira a soma. Contrato fora
  da planilha: linha nova no bloco da rua (bloco novo no fim se a rua não existe) e aviso; inserir linha desce só as
  colunas dos blocos, e o quadro "Contas pagas Special" ao lado nunca é mexido (17/12/2026, pedido do usuário). Contrato da planilha sem
  extrato: só aviso, valores antigos ficam. A aba e o título "PLANILHA …" ganham o nome digitado (padrão: quinzena de hoje).
  Dados lidos no relatório (17/12/2026, pedido do usuário, só nessa caixa: aparece com `soma_caucao`): embaixo de cada
  repasse das tabelas de pagamento, tudo o que foi lido do extrato (cabeçalho, dados bancários, linhas, valor; o recibo
  não, pedido do usuário) (`DadosLidos` em `Resultado.tsx`); só na tela, a impressão não muda.
  Na tela, as tabelas de pagamento dessa caixa saem agrupadas pela rua e número do extrato (sem a unidade; `ruaDe` e
  `numeroDe` da planilha), com uma faixa vinho por rua; a impressão continua por contrato (17/12/2026, pedido do usuário), com o endereço do extrato até o bairro (rua, número e
  unidade) embaixo do contrato (18/12/2026, pedido do usuário; só na impressão). Nas tabelas de pagamento, o mesmo contrato em vários meses sai em ordem de vencimento. "Concluir e apagar do banco" apaga só os documentos daquela caixa (o recibo de contrato com extrato em outra
  caixa fica até a última concluir, `ids` em `caixasDosRepresados`, 17/12/2026; inclusive extrato removido da análise: se foi removido, não era
  para estar ali, então não fica guardado; decidido em 26/11/2026). Acesso só pelo Worker (`worker/represados.ts`, Secrets
  `SUPABASE_URL`/`SUPABASE_KEY`, chave `sb_secret_…` só no header `apikey`). RLS ligado sem políticas, sem permissão para
  `anon`/`authenticated`; o projeto não dá acesso automático às tabelas novas, então `service_role` recebe só o necessário
  (`supabase/represados.sql`; sem `truncate`/`references`/`trigger`, que o Supabase dá por padrão, e a função
  `rls_auto_enable` criada pelo Supabase sem `execute` para `public`/`anon`/`authenticated`). Alerta "RLS sem
  políticas" é intencional; proteção contra senha vazada não existe no plano grátis. O cron diário da conferência do dia também mantém o Supabase grátis ativo.
  Cópia das concluídas (18/12/2026, pedido do usuário): antes de apagar documentos de uma caixa (Concluir e apagar,
  apagar de um nome no Administrador, link ou `/apagar` do Telegram), o Worker guarda uma cópia em
  `represados_concluidos` (`apagarRepresados`: os dados lidos que saem mais os recibos dos mesmos contratos que ficam no
  banco, de outra caixa; quem e quando); sem cópia, nada é apagado. Na página Administrador, "Represados concluídos nos
  últimos 7 dias" lista, abre (confere de novo como na página Represados: falta de metade partilhada esperada,
  "Só <nome>" e as marcas de hoje dos nomes, soma da caução e sem aviso de banco) e baixa cada uma (mesmo JSON das
  conferências concluídas). O cron da meia-noite apaga as com mais de 7 dias; o "Limpar → Todos os represados" apaga todas.
  "Devolver para Represados" (18/12/2026, pedido do usuário; qualquer administrador, com confirmação): a cópia volta para
  a tabela `represados` (aparece de novo na página Represados, `guardado_por` = quem devolveu) e sai da lista
  (`devolverRepresados`, `/api/admin/represados-concluidos/devolver`); documento idêntico ao que já está no banco não
  entra de novo.
  Pedir para apagar (07/12/2026, pedido do usuário): na caixa em conferência, "Pedir para apagar" manda ao
  responsável uma mensagem com quem pediu, os nºs de contrato e quantos documentos (sem nome nem valor) e um botão
  com o link `/#apagar=<token>` (JWT HS256 com os ids, audience "apagar", 7 dias; no fragmento, não vai a log). Abrir o
  link no app (depois do login, se precisar) mostra um pop-up com os nomes e "Apagar do banco"; **só o principal e os
  masters** apagam (`/api/admin/apagar-pedido`), e só os ids assinados. Apagar direto no Telegram (botão de callback)
  exigiria webhook, que derruba o `getUpdates` do chat; por isso é link. "Concluir e apagar do banco" ficou **só para
  administradores** (07/12/2026, pedido do usuário; o Worker recusa `/api/represados/apagar` às outras contas).
  `/apagar` no Telegram (07/12/2026, pedido do usuário): respondido em cima do pedido, apaga os ids do link do
  próprio pedido (assinatura conferida; só do chat do responsável). Quem lê é um **cron de cada 30 minutos**
  (`*/30 * * * *`, `apagarPedidosRespondidos`; era de cada minuto, aumentado a pedido do usuário), com `getUpdates` sem confirmar;
  só avisa "Apagados n" quando apagou algo, então a mesma resposta pendente não repete. No log: "Telegram (responsável)".
  Log (26/11/2026): gatilho no banco grava em `represados_log` cada documento que sobe ("guardou") e, desde
  02/12/2026, uma linha só por limpeza ("limpou": contratos e extratos juntos; antes era um "apagou" por documento):
  quando, tipo, contrato, nº do extrato, quem guardou e `feito_por` (no "limpou", quem concluiu: o Worker manda no
  header `X-Usuario`); sem nome nem valor. Cada gravação apaga o log com
  mais de 30 dias. Ver na página Administrador ou no Table Editor do Supabase (`service_role` só lê, desde 03/12/2026).
- Alertas no Telegram (02/12/2026): o responsável recebe no Telegram (bot, Secrets `TELEGRAM_TOKEN` e
  `TELEGRAM_CHAT_ID`; `worker/alerta.ts`, rota `/api/alerta`). (1) **Automático** (`src/alerta.ts`, cada item uma vez
  por conferência): **só sinal de bug no app, nunca divergência de contrato** (decidido pelo usuário: divergência já
  aparece na tela). Sinais: extrato que entrou e não ficou em lugar nenhum, ou ficou em dois (`extratosSemDestino`:
  soma, duas versões ou duplicidade); total do NIDO digitado na comparação sem nada que explique (ao sair do campo);
  PDF recusado pela contagem; erro no leitor do NIDO; erro de JavaScript não tratado (só o tipo do erro, nunca a
  mensagem). Vai categoria, nº do contrato e do extrato e um detalhe curto; **nunca nome, CPF, conta nem valor**. Cada
  categoria tem um "provável motivo" fixo no Worker, sem IA. Falha no envio não atrapalha a conferência. Na tela, o mesmo alerta aparece no quadro vermelho "Possível erro no app"
  no topo (`AvisosDeErro`, só na tela), com "Responsável avisado" ou "Não deu para avisar"; some ao começar outra
  conferência. (2) **"Avisar
  um problema"** no topo: a pessoa escreve o que viu (até 1000 caracteres, com aviso para não pôr dados pessoais) e o
  contrato. Não é sistema de chamados: nada fica guardado no app. Com o contrato na conferência em tela, vai junto
  (02/12/2026) um arquivo JSON no Telegram com a cópia dos recibos e extratos lidos dele (`src/copia.ts`): lançamentos
  e **valores** (liberados pelo usuário só nessa cópia), sem nome, CPF/CNPJ, conta, endereço nem nome de arquivo;
  proprietários viram "Proprietário A/B" (mesmo apelido = mesma pessoa). O Worker recusa cópia com nome ou campo a mais. Texto puro no Telegram (sem `parse_mode`).
  Chat (04/12/2026, pedido do usuário): depois de enviar, a janela vira conversa; a pessoa manda mais mensagens e o
  responsável responde no Telegram com "Responder" em cima da mensagem dela. O Worker lê as pendentes do bot
  (`getUpdates` sem confirmar, `/api/alerta/respostas`) e devolve só respostas do chat do responsável a mensagens daquela
  aba cujo cabeçalho traz o e-mail da pessoa. **Nada fica guardado no app**: a conversa vive na memória da aba (fechar
  apaga); o Telegram segura as pendentes por 24 h (até 100). Busca a cada 5 s só com a janela aberta e a aba à vista.
  Encerrar (04/12/2026, pedido do usuário): "Encerrar chamado" no app, ou `/fechar` respondido em cima de uma mensagem
  do chamado no Telegram, apaga as mensagens da conversa no Telegram (`deleteMessages`; mais de 48 h o Telegram não
  apaga) e limpa a aba. Cada mensagem vai com um selo HMAC (`SESSION_SECRET` + e-mail): o Worker só apaga as da própria
  pessoa. Encerrado pela pessoa, o bot avisa "encerrou o chamado". O `/fechar` só age com a aba dela aberta.
- Total do NIDO × soma do app (02/12/2026): no relatório (só em "Todos", só na tela), a pessoa digita o total do lote
  no NIDO e o app compara com o "Total do dia" (repasses + represados da leva + toda a caução; era o "Total a
  repassar" até 18/12/2026, pedido do usuário) (`compararComNido`). Bate: ✓. Não bate: mostra a diferença e o que
  tem exatamente esse valor entre o que ficou fora da soma (duas versões, duplicidade, já pago antes,
  excluído, **parte de proprietário que falta em contrato partilhado**, **cópia idêntica de extrato repetida nos PDFs**,
  contada uma vez: 12614 em 18/12/2026, a soma à mão contou as duas; `copiasRepetidas`) ou entrou a mais (lançamento manual, já pago
  liberado, e desde 18/12/2026 cada extrato da soma, cada represado da leva e cada caução, que o NIDO pode não ter posto
  no lote), item a item ou um motivo inteiro. Sem nenhum dos dois, procura pares e trios de itens de motivos
  quaisquer que somam a diferença (18/12/2026, pedido do usuário; até 5, trios só com até 150 itens) e mostra como
  "possível, pode ser coincidência"; com combinação achada, não manda o alerta do Telegram. A parte que falta é estimada pelo que sobra de cada lançamento depois
  das partes enviadas (`parteQueFalta`, folga de 1 centavo por lançamento; só quando a falta não tem motivo conhecido;
  lançamento 100% de quem falta não aparece e fica fora da estimativa). O app **não decide**
  o que o NIDO soma (ex.: se o lote inclui caução): só aponta. Nada fica guardado.
- Visual (02/12/2026, redesenho): marca em bege, creme e vinho; texto corrido em tinta escura quente (`--texto`),
  superfícies claras (`--papel`) e o vinho só para marca, botão principal, página atual e "Total a repassar".
  **Cores de status liberadas pelo usuário**: verde = bateu (`--ok`), âmbar = conferir à mão / aviso (`--manual`),
  vermelho = divergência / barrados (`--diverge`), em fundos suaves; azul (`--azul`) só na caução (quadradinho do placar e
  card no fim do resultado, 09/12/2026, pedido do usuário). Um botão principal por tela; o resto secundário.
  Modo escuro (02/12/2026): botão redondo de configurações no topo (`Configuracoes.tsx`) com Automático (segue o
  sistema, padrão), Claro e Escuro; muda as variáveis em `:root[data-tema="escuro"]`, só na tela (impressão sempre
  clara). A escolha não é guardada (sem localStorage): ao recarregar volta para Automático. Login sempre claro.
  Carregando (10/12/2026, pedido do usuário): no lugar do texto "Carregando…", o ícone da logo enche de vinho de baixo
  para cima, sem parar (`Carregando.tsx`; sem movimento no sistema, só pulsa). Ícone em vetor (`public/marca/icone.svg`, 10/12/2026, vetorizado do `assets/logos/special-imoveis-icone.png`): usado no Carregando, no símbolo grande do login e no ícone da aba. Fontes servidas pelo app em `public/fontes` (CSP `font-src 'self'`): Source Sans 3 no
  texto e Newsreader nos títulos e no "Total a repassar".
- Conferência do dia compartilhada (02/12/2026): duas pessoas conferem juntas, de qualquer computador. Em "Repasses
  juntados" a tela guarda no Supabase (`worker/conferencia.ts`, `supabase/conferencia.sql`, uma linha só) os dados
  lidos (nunca o PDF) e as decisões (excluídos, já pagos liberados, represados separados na leva, aceitos, trocas de
  conta, lançamentos manuais); salva 1 s depois da última mudança e busca a cada 30 s (só com a aba à vista, 04/12/2026) e ao voltar para a aba.
  Versão no banco: se as duas salvam juntas, a segunda recebe "a outra pessoa mudou", a tela recarrega e ela repete
  o clique (nada se perde em silêncio). "Concluir conferência" (08/12/2026, pedido do usuário; o
  "Concluir" de antes, que apagava, saiu em 07/12 e a rota `/api/conferencia/apagar` não existe mais): **não apaga** —
  copia a conferência para `conferencias_concluidas` (quem e quando) e só então tira a linha da tela, para começar
  outra (`concluirConferencia`; mudança da outra pessoa no meio desfaz a cópia e dá "a outra pessoa mudou"). Na
  página Administrador, "Concluídas nos últimos 7 dias" lista (com dia e hora), abre e baixa cada uma em JSON; "Abrir um arquivo baixado" (09/12/2026,
  pedido do usuário) lê um JSON baixado antes (validado com `ArquivoConferencia`, lido só no navegador) e mostra a
  conferência como estava na tela, com resultado e relatório (`VerConferencia.tsx`; dá para mexer, nada é salvo). O cron das 03:00 UTC (meia-noite de
  Brasília) apaga a em andamento e as concluídas com mais de 7 dias (`DIAS_CONCLUIDAS`); o "Limpar" do administrador também. **Os represados nunca são apagados por isso.**
  Total do NIDO digitado e pesquisas não são guardados; "Repasses únicos" continua só na memória. Log
  `conferencia_log` (pedido do negócio): uma linha por ação (conferiu, analisou de novo, excluiu, restaurou,
  liberou/desfez, aceitou/desfez, trocou conta, lançou/tirou manual, concluiu, limpeza automática, conflito) com
  quem, quando e nºs de contrato/extrato, sem nome nem valor; cada limpeza é **uma linha só** (também no
  `represados_log`: "limpou" com os contratos e extratos da caixa juntos, em vez de um "apagou" por documento).
- Adicionar recibos depois de conferir (02/12/2026): ao lado de "Adicionar ou trocar extratos", um campo "Adicionar
  ou trocar recibos" (dois retângulos lado a lado, só em "Repasses juntados"). Recibo novo substitui os recibos do
  mesmo contrato e vencimento, como o extrato (confirmado pelo negócio). Recibo só de represado é separado e
  guardado como na conferência (os extratos já na tela entram de contexto em `separar`).
- Conferência de áreas (10/12/2026, pedido do usuário): página "Conferência de áreas" (`areas`) trazida do repositório
  Confer-ncia-reas (site em conferencia-areas.pages.dev, que fica no ar até o usuário desligar). Recebe PDF, Word
  (.docx) ou lista de endereços e devolve SQL, área do terreno, zoneamento e IPTU estimado de São Paulo
  (`src/areas/busca.ts`, regras sem mudança do `match.js` de lá; `src/components/Areas.tsx`). Tudo no navegador e só em
  memória (o tema e o aviso de novidade em localStorage do site antigo saíram; bibliotecas do cdnjs trocadas pelo
  leitor de PDF do app e pelo `doZip` da planilha). Base `public/dados/terrenos.json` (13 MB, cadastro público do IPTU,
  sem nome de dono), entregue pelo Worker (`/dados/*`, binding `ASSETS`) só com login e a página liberada. Planilha
  em CSV (não .xlsx). **Não entra em grupo nenhum sozinha**: o usuário põe no grupo dele (separado do financeiro);
  administradores veem. Atualização anual: o `robo-iptu.ps1` do outro repositório gera a base e copia para
  `public/dados/`; depois, commit e deploy daqui.
- Calendário de contas (07/12/2026, pedido do usuário): página "Calendário de contas" com as contas a pagar da Special
  numa grade do mês (lista no celular), guardadas no Supabase (`supabase/contas.sql`, `worker/contas.ts`). Conta
  digitada ("Nova conta") ou importada de planilha **.xlsx ou .csv** (`src/planilha.ts`, sem biblioteca: o .xlsx é
  descompactado pelo navegador; lê a primeira aba, `sheet1.xml`). Colunas: nome, valor e (previsão do) vencimento ou "Data", e descrição se houver. Data só com o dia do
  mês (planilha do Google do usuário, NOME/DATA/VALOR, 07/12/2026): a conta vira mensal e a prévia pede o mês em que
  começa (padrão: o atual); conta mensal igual é a de mesmo nome e dia (o valor muda), não entra de novo; Descrição opcional (até 500 letras) mostrada
  só no pop-up da conta, não na grade (pedido do usuário);
  linha com valor ou data ilegível aparece como "ficou de fora"; conta igual (nome, valor e vencimento) não entra de
  novo. A planilha não diz se é mensal: a pessoa marca na prévia ou na conta. Mensal repete no mesmo dia todo mês desde
  o vencimento (dia 31 vira o último dia em mês curto); o valor da conta vale **só para o primeiro mês**: cada mês
  seguinte começa sem valor ("Informar valor", âmbar) e a pessoa digita o valor novo (`meses`), sem poder marcar paga
  antes (pedido do usuário, 07/12/2026). A data também varia 1 ou 2 dias: cada mês nasce no dia de sempre e o
  pop-up muda só a daquele mês, dentro do mês (`meses[mes].dia`); a avulsa muda o vencimento dela. Cada mês é marcado como paga (`src/calendario.ts`). Totais do mês e do dia
  (sem valor conta zero e aparece "n sem valor"). **Aviso em qualquer página** (para quem tem o calendário, 07/12/2026): lista uma a uma as
  não pagas de **2 dias antes a 2 dias depois de hoje** (a data real varia), cada uma com "✓ Paga" para dar baixa ali
  mesmo (paga some e não volta; sem valor pede o valor no calendário); vencidas há mais tempo e mensais do mês sem
  valor numa linha resumida; relê a cada 5 min com a aba à
  vista e ao voltar para ela. Relatório do mês (07/12/2026, pedido do usuário): "Baixar planilha" (CSV para o
  Excel: vencimento, conta, descrição, valor, situação, tipo e os totais; `relatorioCsv`) e "Imprimir relatório" (seção
  `so-impressao`), do mês que está na tela; gerado no navegador, nada sai para outro lugar. Cor e arrastar (07/12/2026, pedido do usuário): "Cor" no pop-up abre
  uma roda de cores (`RodaDeCores.tsx`; matiz em volta, branco no centro; setas no teclado) e grava `cor` ("#rrggbb",
  "" = sem cor) na conta inteira; na grade o fundo fica na cor e a faixa da esquerda continua dizendo a situação.
  Arrastar a conta para outro dia da grade muda a data: mensal só naquele mês (`meses[mes].dia`), avulsa o vencimento.
  Parcelada (07/12/2026, pedido do usuário): "Repete: Parcelada" + quantas parcelas (2 a 360, coluna `parcelas`; é
  mensal com fim); repete só essa quantidade de meses, cada uma com o **mesmo valor** da conta (dá para mudar no mês,
  escolha do app: parcela costuma ser igual), e mostra "(2/10)" na grade e "Parcela 2 de 10" no pop-up e relatório.
  Na planilha (07/12/2026): coluna "Parcelas" opcional com "10", "10x" ou "3/10" (parcela 3 de 10: entram as 8 que
  faltam, a partir da data da linha; `lerParcelas`); "Valor da parcela" continua sendo o valor. Duas pessoas mudando a mesma conta ao mesmo tempo: vale a última (sem versão; uma conta só usa).
- Chat com a administração (29/12/2026, pedido do usuário, que escolheu **só com o admin**, sem conversa entre colegas):
  botão "Chat" no topo, em qualquer página e para qualquer conta, sem depender de grupo (`src/components/Chat.tsx`,
  `worker/chat.ts`, `supabase/chat.sql`). Cada conta comum tem **uma conversa**, que todos os administradores leem e
  respondem; administrador escolhe a pessoa numa lista. Administrador só tem conversa própria pelo "Avisar um problema". O Worker tira a pessoa e o autor da sessão: conta comum nunca alcança a conversa de outra. Texto até
  1000 caracteres; apagadas do app pelo cron da meia-noite depois de 7 dias, ou junto com a conta. Um administrador abriu =
  lida para todos eles. Janela aberta busca a cada 10 s; o número de não lidas vem no `/api/eu` (30 s; falha vira 0).
  Telegram (29/12/2026, pedido do usuário): a mensagem da pessoa vai também ao Telegram do responsável (a do
  administrador respondendo no app, não); ele responde com "Responder" em cima dela e a resposta entra na conversa, com o
  e-mail do `ADMIN_EMAIL`. O id da mensagem no Telegram fica em `chat.telegram_id` (é ele, nunca o texto, que diz de quem
  é a conversa, e impede gravar duas vezes). As respostas são lidas com `getUpdates` sem confirmar ao abrir o chat (10 s),
  no `/api/eu` (30 s, só de quem tem mensagem que foi ao Telegram) e no cron de 30 minutos. O que começa com "/"
  é ignorado. As mensagens no Telegram não são apagadas pelo app.
  Imagens e áudio (29/12/2026, pedido do usuário, que escolheu **guardar os arquivos só no Telegram**): PNG, JPG, WebP (anexar
  ou colar) e áudio gravado no navegador (até 5 min), até 10 MB, conferidos pelo começo do arquivo (`tipoDoArquivo`). O
  banco guarda só a referência (`chat.arquivo_id`); `/api/chat/arquivo?id=` busca no Telegram a cada abertura, só para
  quem é da conversa ou administrador. Por isso o arquivo de administrador respondendo no app também vai ao Telegram do
  responsável. Texto e arquivo juntos viram duas mensagens. Foto, voz e áudio respondidos no Telegram entram na conversa;
  vídeo e outros documentos, não. A tela pede para conferir antes de enviar: o app não sabe o que há numa imagem.
  "Avisar um problema" (29/12/2026, pedido do usuário) abre a própria conversa com a mensagem começada (página e o que o
  app detectou), o contrato opcional e a cópia sem dados pessoais (só vai ao Telegram, não é guardada). Substituiu a janela
  de chamado descrita em "Alertas no Telegram" (2). O código antigo (`AvisarProblema.tsx`, `/api/alerta/respostas`,
  `/api/alerta/encerrar`, tipos "manual" e "chat" do `/api/alerta`) sai quando o usuário confirmar que testou o chat.
- Secrets por linha de comando (11/2026): gravar com `printf '%s' valor | npx wrangler secret put NOME` ou digitando no
  prompt; `"valor" | ...` no PowerShell acrescenta quebra de linha e quebrou a `SUPABASE_URL` (login e represados com erro 500).
- Só o tipo certo em cada anexo (10/12/2026, pedido do usuário, por segurança): campos de PDF só aceitam `.pdf`
  que começa com `%PDF-` (`lerPdf`); Conferência de áreas só PDF, Word (.docx) ou texto (.txt sem caracteres de
  controle; antes lia qualquer arquivo como texto); calendário só .xlsx/.csv; conferência baixada só .json; chat só imagem PNG/JPG/WebP e áudio. Arrastar
  outro tipo dá erro na tela.
- Testes usam só dados fictícios. **Nunca** versionar PDFs ou textos reais (têm CPF, nomes, contas).

## Pendências (aguardando o negócio)

- Juros/multa de condomínio não entram na base da taxa ADM (decidido em 01/12/2026), mas o código só reconhece a
  linha se ela citar condomínio ou um espaço dele (`ehDoCondominio`): falta ver como "juros de condomínio" aparece
  no extrato. Perguntas para o financeiro em `docs/REGRAS-PARA-FINANCEIRO.md`.
- "Cobrança de Aluguel Diferido" (6469, 01/12/2026): o NIDO cobra taxa ADM sobre ela; o app não põe na base e acusa
  divergência. Falta o financeiro dizer se entra.
- Gerar a remessa de pagamento do Itaú (SISPAG CNAB 240) com os repasses que bateram 100% e estão "AGUARDANDO
  EFETIVAÇÃO": pausado a pedido do negócio. Faltam: tabela nome do banco → código, origem do "seu número", formas de
  pagamento além de transferência, onde guardar os dados da conta da Special (Secret no Worker) e validar com o Itaú.

## Estrutura

- `src/` frontend (`represados.ts` caixas dos represados, `pdf/extrair.ts` leitura local, `pdf/juntar.ts` Juntar PDF, `nido/ler.ts` + `nido/conferir.ts` conferência e totais, `api.ts`, `copia.ts` cópia sem dados pessoais do chamado, `components/` com resultado e relatório em `Resultado.tsx`; `App.tsx` sincroniza a conferência do dia)
- `worker/` API (`auth.ts` sessão + usuária ativa no Supabase Auth, `admin.ts` área do administrador, `login.ts` e-mail/senha no Supabase Auth, `represados.ts`, `conferencia.ts` conferência do dia + log, `chat.ts` chat com a administração, `alerta.ts` Telegram, `sessao.ts` cookies assinados, `index.ts` rotas/validação/rate limit)
- `shared/` contrato, limites e `normalizarNome`
- `supabase/represados.sql` e `supabase/conferencia.sql` tabelas e permissões do Supabase (rodar no SQL Editor; o MCP recusa trocar gatilhos)

Atualize este arquivo e ARCHITECTURE/SECURITY/PRIVACY quando decisões mudarem.
