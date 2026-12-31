# SyncTasks

<img src="apps/web/public/icon.svg" width="48" alt="">

Quadros pessoais no estilo Trello, com **delegação hierárquica** (CEO → Diretores → Gestores → Funcionários), ciente do superior, log imutável e avisos por e-mail.

A especificação completa está em [`docs/especificacao.md`](docs/especificacao.md).

## O que tem nesta versão

- **Meus quadros:** quadros e fases livres (criar, renomear, reordenar, arquivar fase vazia), tarefas com código `ST-000001` (links antigos com `NT-` continuam funcionando), prazo, descrição, checklist, comentários e privacidade. As tarefas se arrastam entre as fases e dentro da mesma fase (com linha indicando onde vão cair). Cada fase pode ser ordenada por nome, data de criação ou prazo, cada quadro pode ter uma cor de fundo, e no cartão aberto **Mover para** leva a tarefa a outro quadro e fase, ao topo ou ao fim.
- **Delegação:** o botão **Delegar** fica dentro da tarefa e só aceita um subordinado direto. A delegação cria um cartão ligado, com código próprio. A pessoa recebe na **Caixa de entrada**, onde aceita ou devolve com justificativa. Depois de concluída, a tarefa fica aguardando o ciente. Quem delegou pode dar o ciente (arquiva), reabrir com comentário, redelegar ou cancelar.
- **Painel:** primeira tela de quem tem subordinados. Resumo (em aberto, atrasadas, aguardando ciente, devolvidas), carga por pessoa (no prazo / vence em 7 dias / atrasadas), agenda dos próximos 14 dias e tarefas paradas. Cada número ou barra abre **Tarefas delegadas** já filtrada.
- **Tarefas delegadas:** onde se age. Mostra o que precisa da sua ação e um grupo por pessoa, em colunas fixas, com os contadores abertas · atrasadas · aguardando ciente · devolvidas · próprias, e o botão Expandir/Recolher tudo.
- **Capturar da web:** o botão **+ SyncTasks** (arrastado para a barra de favoritos) e o **Compartilhar** do Android criam uma tarefa com o título, o link e o trecho selecionado da página. Ela cai na Caixa de entrada marcada como “capturada da web”. Com um e-mail aberto no Gmail, o título é o assunto e o link abre a mensagem (“capturada do e-mail”).
- **Claude e outros assistentes:** o SyncTasks é um conector MCP (`/mcp`, com OAuth). Em **Meus dados** está o endereço para colar em Configurações › Conectores do Claude; depois de **Permitir**, o assistente lista os quadros, cria tarefas (na caixa de entrada ou num quadro) e consulta as tarefas da pessoa. **Desligar** em Meus dados corta o acesso.
- **Transferir:** para um subordinado, um colega do mesmo nível ou o superior direto. Numa tarefa delegada, quem delegou continua acompanhando.
- **Log:** registro imutável de tudo o que acontece com cada tarefa, garantido por trigger no banco. É visível para a administração, o CEO e a diretoria.
- **Exportar tarefas (JSON):** no menu … do quadro, baixa um arquivo com todas as suas tarefas, de todos os quadros, sem falar com o Trello.
- **Importar arquivo JSON:** lê o arquivo do Exportar tarefas ou o JSON exportado de um quadro do Trello. Cada quadro vira um quadro novo seu, com fases, tarefas, prazos, checklists e comentários. O arquivo é lido no navegador e só os dados necessários vão para o servidor. Ficam de fora os itens arquivados e, do Trello, as etiquetas e os anexos.
- **Busca** por texto ou código. **Avisos** no app e por e-mail, com o código no assunto.
- **Pessoas (administração):** cadastro com convite por e-mail, transferência de gestão (as delegações em aberto passam ao novo superior) e ativação ou desativação.
- **Interface:** segue o visual aprovado na amostra. Tem controle de tamanho do texto (A− / A+), temas claro e escuro, funciona no celular e pode ser instalada como PWA.

## Rodar localmente

Requisitos: Node 20.12+ e PostgreSQL 16.

O banco pode vir do Docker (`docker compose up -d db mail`, que já cria o usuário e o banco) ou de uma instalação local do PostgreSQL. Na instalação local, crie o usuário e o banco uma vez:

```bash
psql -U postgres -c "CREATE USER nerus WITH PASSWORD 'nerus';" -c "CREATE DATABASE nerus OWNER nerus;"
```

Depois:

```bash
npm install
cp .env.example .env            # opcional: os padrões já apontam para o banco acima; sem SMTP_HOST os e-mails só aparecem no log da API
npm run db:seed:demo            # cria o banco e a equipe de exemplo (senha de todos: nerus2026)
npm run dev:api                 # API em http://localhost:3000
npm run dev:web                 # app em http://localhost:5173
```

Na equipe de exemplo, entre como `marina@nerus.com.br` (gestora), `joao@nerus.com.br` (funcionário), `carlos@nerus.com.br` (diretor), `helena@nerus.com.br` (CEO) ou `renata@nerus.com.br` (administração).

Para começar com um banco vazio, sem a equipe de exemplo, crie o primeiro administrador:

```bash
npm run admin:create -- "Nome Completo" email@suaempresa.com.br
```

O comando imprime o link para definir a senha. Depois disso, o restante das pessoas é cadastrado pela tela **Pessoas**.

## Testes

```bash
npm run typecheck
npm test            # API (PostgreSQL real, banco nerus_test): regras, permissões em massa e uso caótico; mais os testes das telas
npm run build && npm run test:telas   # roteiros de tela com Playwright (computador e celular), banco nerus_e2e
npm run test:carga  # sob demanda: ~100 pessoas ao mesmo tempo numa cópia local (banco nerus_carga)
```

- O banco de teste é definido por `TEST_DATABASE_URL` (padrão: `postgres://nerus:nerus@localhost:5432/nerus_test`) e é **apagado** a cada execução. Os roteiros de tela usam `E2E_DATABASE_URL` (padrão `nerus_e2e`) e o teste de carga `CARGA_DATABASE_URL` (padrão `nerus_carga`); os dois também são apagados.
- Uso caótico mais pesado: `CHAOS_STEPS=5000 CHAOS_SEEDS=1,2,3,4,5 npm test -w apps/api -- chaos`. Se falhar, a mensagem mostra a semente e as últimas ações para repetir o caso.
- Teste de carga: `CARGA_PESSOAS`, `CARGA_SEGUNDOS` e `CARGA_LIMITE_MS` (padrão 100 pessoas, 60 segundos, 95% abaixo de 800 ms).
- **Verificação automática:** `.github/workflows/testes.yml` roda tudo (menos a carga) a cada envio para o GitHub. O Render só publica quando ela passa (`autoDeployTrigger: checksPass` no `render.yaml`). Se a verificação falhar, as fotos das telas ficam no GitHub, em Actions, no item “roteiros-de-tela”.

## Produção

O app vira **um único contêiner**: a API serve o front-end compilado e aplica as migrações ao iniciar.

```bash
docker build -t synctask .
docker run -p 3000:3000 \
  -e DATABASE_URL=postgres://... \
  -e APP_URL=https://tarefas.suaempresa.com.br \
  -e SMTP_HOST=smtp.gmail.com -e SMTP_PORT=587 \
  -e SMTP_USER=tarefas@suaempresa.com.br -e SMTP_PASS=senha-de-app \
  -e MAIL_FROM="SyncTasks <tarefas@suaempresa.com.br>" \
  synctask
```

### Render (blueprint pronto)

O arquivo `render.yaml` cria o app e o banco de uma vez. No painel do Render, escolha **New → Blueprint**, selecione este repositório e o branch, e clique em **Apply**. O blueprint vem pronto para uso real: serviço no plano Starter, banco pago e `SEED_DEMO=false`. Num banco vazio, crie o primeiro administrador pela tela **Shell** do serviço com `npm run admin:create -- "Nome" email@empresa.com.br`. Para um ambiente de demonstração, use `SEED_DEMO=true`, que cria a equipe de exemplo (senha `nerus2026`) se o banco estiver vazio.

No **Railway** ou em outro provedor, crie um serviço a partir deste repositório usando o `Dockerfile`, adicione um PostgreSQL gerenciado e configure as variáveis acima. O e-mail sai pelo Google Workspace, com uma conta dedicada e uma senha de app. Se o provedor bloquear SMTP no plano escolhido, troque o envio em `apps/api/src/lib/mailer.ts` pela API do Gmail.

Sem compilar, também dá para rodar com `npm run build && npm start`.

### Cópia de segurança (fora do Render)

Todo domingo às 3h (Brasília) o GitHub copia o banco inteiro, **testa a restauração** num banco vazio (confere pessoas, quadros, tarefas, comentários, log e delegações) e guarda a cópia **trancada com senha** por 90 dias (`.github/workflows/copia-seguranca.yml` e `scripts/copia-seguranca.sh`). Para ligar, uma vez só:

1. No Render, abra o banco **nerus-db** → **Connect** → copie o **External Database URL**.
2. No GitHub, abra o repositório → **Settings** → **Secrets and variables** → **Actions** → **New repository secret** e crie `BACKUP_DATABASE_URL` com o endereço copiado.
3. Crie também `BACKUP_PASSWORD` com uma senha longa (guarde-a num gerenciador de senhas: sem ela a cópia não abre).
4. Para testar na hora: aba **Actions** → **Cópia de segurança** → **Run workflow**.

Sem os dois segredos, a tarefa só mostra um aviso amarelo e não faz nada. Se a restauração não bater, ela fica vermelha e o GitHub manda e-mail.

**Para restaurar:** baixe a cópia na aba **Actions** (execução mais recente → **Artifacts**), destranque com `gpg -d synctasks-AAAA-MM-DD.dump.gpg > copia.dump` (pede a senha) e restaure num banco vazio com `pg_restore --no-owner --dbname=ENDERECO copia.dump`.

### Avisos no celular e no computador (notificações)

Cada pessoa pode ligar em **Meus dados › Avisos neste aparelho** para receber os avisos do SyncTasks como notificação do navegador, na hora, mesmo com o app fechado (Android e computador; no iPhone, só com o SyncTasks instalado na tela inicial). Fica desligado até o servidor ter duas chaves. Para ligar, uma vez só:

1. No Render, abra o serviço **synctasks** → **Shell** e rode `npx web-push generate-vapid-keys`. Aparecem duas chaves: *Public Key* e *Private Key*.
2. No mesmo serviço, **Environment** → **Add Environment Variable**: `VAPID_PUBLIC_KEY` com a Public Key e `VAPID_PRIVATE_KEY` com a Private Key. Salve (o Render reinicia o app).
3. Opcional: `VAPID_SUBJECT` com `mailto:` e um e-mail de contato da empresa (sem ela, vale o endereço do app).

A chave privada **nunca** vai para o repositório (ele é público). Se trocar as chaves, cada pessoa precisa ligar os avisos de novo.

### Tarefas parecidas (item 132, teste)

Bloco em **Configurações** que procura, nas tarefas abertas da própria pessoa, pares que parecem a mesma tarefa: o servidor compara os textos (sem custo) e o **Claude Haiku 5.5** confirma só os pares mais parecidos. Nada muda sozinho: a pessoa escolhe Mesclar ou Ignorar. Só aparece para administrador que estiver na lista. Para ligar, no serviço **synctasks** → **Environment**:

1. `TAREFAS_PARECIDAS_EMAILS`: os e-mails de login de quem pode usar, separados por vírgula.
2. `ANTHROPIC_API_KEY`: uma chave criada em platform.claude.com (**API Keys** → **Create Key**), numa conta com crédito.
3. Opcional: `TAREFAS_PARECIDAS_TETO_USD`, teto de gasto por mês somando todas as buscas (padrão 1 dólar).

Os títulos e as descrições das tarefas abertas da pessoa vão para a Anthropic na busca. A chave **nunca** vai para o repositório.

### Fale com o SyncTasks (item 134, chat)

Botão azul **Pergunte ao SyncTasks** no topo, ao lado do título da tela (item 135; na primeira vez, um balão de Novidade aponta para ele): um chat com o **Claude Haiku 5.5** que responde dúvidas de uso (com o texto da tela Ajuda) e sobre as tarefas que a pessoa já pode ver no app; gestores também consultam a equipe (privadas de outros, nunca). Ele só lê: nunca cria, muda, delega ou conclui nada. Pode levar a uma tela, abrir uma tarefa e fazer piscar o botão certo. Aceita print (Anexar ou Ctrl+V) e voz (Falar, no Chrome e no Edge). A conversa não fica guardada; o banco guarda só quantas perguntas cada pessoa fez por dia e o custo. Fica desligado no modo substituto. Usa a mesma `ANTHROPIC_API_KEY` das tarefas parecidas. No serviço **synctasks** → **Environment** (todas opcionais):

1. `CHAT_EMAILS`: quem usa enquanto não estiver liberado para todos (e-mails separados por vírgula). Sem ela, vale a lista de `TAREFAS_PARECIDAS_EMAILS`.
2. `CHAT_TETO_USD`: teto de gasto por mês (padrão 10 dólares). `CHAT_LIMITE_DIA`: perguntas por pessoa por dia (padrão 30).

Para liberar para todos: **Configurações** → bloco **Fale com o SyncTasks** → **Liberar para todas as pessoas**. As tarefas que o chat consulta e os prints vão para a Anthropic na hora da pergunta.

### Avisos de problemas e faxina

Se um e-mail não sair (depois de 5 tentativas), ficar parado na fila ou houver um erro inesperado no servidor, cada administrador recebe **um e-mail por dia**, a partir das 8h, com o resumo; a tela **Configurações** mostra os últimos 7 dias e tem **Tentar de novo** para os e-mails. Uma vez por dia o app apaga logins vencidos, e-mails enviados há mais de 90 dias, avisos lidos há mais de 180 dias e erros com mais de 90 dias. Tarefas, comentários e o log nunca são apagados. As tarefas automáticas usam uma trava no banco (`pg_try_advisory_xact_lock`), então dois servidores ligados ao mesmo tempo não mandam e-mail em dobro.

## Estrutura

```
apps/api     Fastify + PostgreSQL (regras de negócio, autorização, log, e-mails)
  migrations/  esquema do banco (SQL)
  src/services/ delegação, quadros, tarefas, administração, busca
  test/        testes de API
apps/web     React + Vite (interface e PWA)
docs/        especificação
```

## Decisões provisórias (questões em aberto da especificação)

Para não travar a primeira versão, assumi as respostas abaixo. Todas são fáceis de mudar.

| Questão | Decisão nesta versão |
|---|---|
| Q1: abrangência do log do diretor | Administração e CEO veem todas as tarefas. O diretor vê as da própria diretoria (detentor ou delegador abaixo dele). |
| Q2: como chegar ao log | Abrindo a tarefa, inclusive pela busca por código. A aba **Log** aparece para quem tem acesso. |
| Q3: log de tarefa privada | Fica oculto para todos, menos o dono. |
| Q4: log na cadeia | Cada cartão tem o seu. O cartão de cima registra a delegação para baixo e o cancelamento dela. |
| Q5: edições no log | Guardam o texto antigo e o novo. |
| Q6: tela inicial | Quem tem subordinados abre em **Tarefas delegadas**. Os demais abrem em **Meus quadros**. A administração abre em **Pessoas**. |
| Q7: quem edita o checklist | Só quem tem a tarefa. |
| Q8: contador "próprias" | Só tarefas abertas e não privadas. |
