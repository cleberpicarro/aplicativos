# SyncTasks: especificação funcional e técnica

> O aplicativo se chamava **SyncTasks** até a terceira rodada de ajustes (ver `docs/feedback.md`, item 13).

| | |
|---|---|
| **Versão** | 1.0 (rascunho para validação) |
| **Data** | 04/10/2026 |
| **Status** | Jornadas validadas. Amostra visual aprovada. **Primeira versão implementada** (`apps/api`, `apps/web`), com três rodadas de ajustes do teste (`docs/feedback.md`); ver README. |
| **Público** | ~90 a 99 pessoas da Nerus |
| **Protótipo navegável** | https://claude.ai/artifact/PzRKBmbgfbtbztuQDLnWcd |
| **Amostra do visual aprovado** | https://claude.ai/artifact/VS56Z1i99KfRCXToV47EHm |

---

## Sumário

1. [Contexto e objetivo](#1-contexto-e-objetivo)
2. [Escopo](#2-escopo)
3. [Glossário](#3-glossário)
4. [Papéis e hierarquia](#4-papéis-e-hierarquia)
5. [Visibilidade e permissões](#5-visibilidade-e-permissões)
6. [Jornadas](#6-jornadas)
7. [Regras de negócio](#7-regras-de-negócio)
8. [Código da tarefa](#8-código-da-tarefa)
9. [Ciclo de vida da delegação](#9-ciclo-de-vida-da-delegação)
10. [Log (histórico) da tarefa](#10-log-histórico-da-tarefa)
11. [Avisos e e-mails](#11-avisos-e-e-mails)
12. [Telas](#12-telas)
13. [Diretrizes de interface](#13-diretrizes-de-interface)
14. [Modelo de dados](#14-modelo-de-dados)
15. [API](#15-api)
16. [Requisitos não funcionais](#16-requisitos-não-funcionais)
17. [Arquitetura, hospedagem e custos](#17-arquitetura-hospedagem-e-custos)
18. [Plano de entrega](#18-plano-de-entrega)
19. [Critérios de aceite](#19-critérios-de-aceite)
20. [Questões em aberto](#20-questões-em-aberto)
    - [Painel e captura da web](#20a-painel-e-captura-da-web-terceira-rodada)
21. [Fora do escopo e evoluções futuras](#21-fora-do-escopo-e-evoluções-futuras)

---

## 1. Contexto e objetivo

A Nerus tem cerca de 90 pessoas organizadas em quatro níveis: **CEO > Diretores > Gestores > Funcionários**. Cada pessoa precisa organizar o próprio trabalho com liberdade, como no Trello. Os superiores precisam saber, sem esforço, o que delegaram e em que pé está.

**O problema que o produto resolve:**

> "Quais atividades deleguei para meus funcionários que ainda não foram concluídas? Posso mandar mais tarefas?"

**Objetivos da primeira versão:**

1. Cada pessoa organiza suas tarefas em quadros e fases livres.
2. O superior delega tarefas ao subordinado direto e acompanha o status até dar o ciente.
3. O superior vê, numa única tela, a situação de cada subordinado: abertas, atrasadas, aguardando ciente, devolvidas e volume de tarefas próprias.
4. Tudo o que acontece com uma tarefa fica registrado e pode ser consultado a qualquer momento.
5. Cada evento importante gera aviso no app e por e-mail.

---

## 2. Escopo

### 2.1 Dentro do escopo (v1)

- Cadastro de pessoas e da hierarquia, feito pelo administrador.
- Login com e-mail e senha. A senha é definida pelo link enviado por e-mail.
- Quadros pessoais com fases (listas) livres: criar, renomear, reordenar e arquivar (só quando vazias).
- Tarefas com título, descrição, prazo, checklist, comentários, privacidade e código único.
- Arrastar tarefas entre fases.
- Delegação ao subordinado direto, com caixa de entrada, devolução justificada, conclusão, ciente, reabertura, cancelamento e redelegação.
- Transferência de tarefa (diferente de delegar).
- Transferência de gestão, feita pelo administrador.
- Tela **Tarefas delegadas** para quem tem subordinados.
- Log completo e imutável de cada tarefa.
- Busca por texto e por código.
- Avisos no app e e-mails pelo Google Workspace.
- PWA instalável no celular. Tamanho do texto ajustável. Tema claro e escuro.

### 2.2 Fora do escopo (v1)

Anexos e integração com o Google Drive, trabalho entre times, vários responsáveis por tarefa, quadros compartilhados, indicador de performance, registro de horas, etiquetas, @menções, data de início, lembretes, modelos, filtros avançados, calendário, automações e integrações. A seção 21 traz a lista completa.

---

## 3. Glossário

| Termo | Significado |
|---|---|
| **Quadro** | Espaço pessoal de organização. Cada pessoa cria quantos quiser. |
| **Fase (lista)** | Coluna de um quadro, como "A fazer" ou "Fazendo". Nomes e quantidade são livres. |
| **Tarefa (cartão)** | Item de trabalho. Pertence a uma única pessoa (o **detentor**). |
| **Tarefa própria** | Tarefa criada pela própria pessoa, sem delegação. |
| **Delegar** | O superior entrega uma tarefa ao **subordinado direto** e continua acompanhando até dar o ciente. |
| **Delegador** | Quem delegou. |
| **Cartão ligado** | Na delegação, o delegador mantém o próprio cartão e o subordinado recebe um cartão novo, ligado ao primeiro. |
| **Desdobramento** | O cartão recebido por delegação, visto em relação ao cartão de origem. |
| **Caixa de entrada** | Lugar onde chegam delegações e transferências antes de a pessoa colocá-las num quadro. |
| **Devolver** | O subordinado recusa a delegação, com justificativa obrigatória. |
| **Concluir** | Marcar a tarefa como feita. Independe da fase em que ela está. |
| **Ciente** | Validação do delegador sobre uma tarefa concluída. Arquiva a tarefa. |
| **Reabrir** | O delegador não aceita a conclusão e devolve a tarefa com comentário. |
| **Transferir** | Passar a tarefa a outra pessoa. Quem transfere deixa de acompanhar. |
| **Transferir gestão** | O administrador muda o superior direto de uma pessoa, pelo campo **Superior direto** em **Editar dados**. |
| **Log** | Registro imutável de tudo o que aconteceu com a tarefa. |

---

## 4. Papéis e hierarquia

### 4.1 Níveis

| Nível | Papel | Superior direto |
|---|---|---|
| 0 | CEO | nenhum |
| 1 | Diretor | CEO |
| 2 | Gestor | Diretor ou CEO |
| 3 | Funcionário | Gestor, Diretor ou CEO (item 32) |
| (fora da árvore) | Administrador | não se aplica |

- Cada pessoa tem **exatamente um** superior direto, exceto o CEO.
- O superior de uma pessoa está **num nível acima** dela. O **diretor** responde ao CEO; o **gestor** responde a um diretor ou **direto ao CEO** (item 29); o **funcionário** responde a um gestor, a um diretor ou **direto ao CEO** (item 32). Assim uma pessoa pode ser CEO, fazer o papel de diretor de uma área e ser administradora com uma conta só, sem criar níveis novos.
- A hierarquia é uma árvore de pessoas. Não existe o conceito de "time" como entidade.
- **Subordinados diretos** são as pessoas cujo superior direto é você.
- O **administrador** é um papel de sistema, fora da árvore. Ele não delega nem recebe tarefas. A mesma pessoa pode ter as duas coisas: um cargo na árvore e a permissão de administrador.

### 4.2 Administração da estrutura

Só o administrador:
- cadastra pessoas (nome, e-mail, cargo, superior direto);
- desativa pessoas, resolvendo as pendências delas numa vez só, e as reativa (seção 7.10, item 44);
- executa a **transferência de gestão** (seção 7.9).

---

## 5. Visibilidade e permissões

### 5.1 Princípios

1. **Os quadros são pessoais.** Ninguém além do dono vê os quadros e as fases de uma pessoa.
2. **O superior vê só as delegações que ele mesmo fez,** e apenas aos subordinados diretos.
3. **De cada subordinado, o superior vê só um número de tarefas próprias,** apenas para conhecimento. O conteúdo dessas tarefas nunca aparece.
4. **Tarefas privadas nunca aparecem para superiores.**
5. **Por enquanto, o log é visível só para administrador, CEO e diretores** (seção 10).
6. Toda regra é verificada no servidor. A interface apenas reflete o que a API permite.

### 5.2 Matriz

| Ação ou dado | Funcionário | Gestor | Diretor | CEO | Admin |
|---|:-:|:-:|:-:|:-:|:-:|
| Ver e editar os próprios quadros, fases e tarefas | ✔ | ✔ | ✔ | ✔ | — |
| Ver quadros de outra pessoa | ✘ | ✘ | ✘ | ✘ | ✘ |
| Ver e gerenciar os quadros de quem você substitui (seção 7.11) | ✔ ** | ✔ ** | ✔ ** | ✔ ** | — |
| Escolher o substituto de outra pessoa | ✘ | ✘ | ✘ | ✘ | ✔ |
| Delegar (ao subordinado direto) | ✘ | ✔ | ✔ | ✔ | — |
| Ver a tela Tarefas delegadas | ✘ | ✔ | ✔ | ✔ | — |
| Ver as tarefas que **ele** delegou | — | ✔ | ✔ | ✔ | — |
| Ver delegações feitas por outros (drill-down) | ✘ | ✘ | ✘ | ✘ | ✘ |
| Ver o contador de tarefas próprias de subordinado direto | — | ✔ | ✔ | ✔ | — |
| Ver o log de tarefas | ✘ | ✘ | ✔ * | ✔ * | ✔ * |
| Cadastrar pessoas e definir superior | ✘ | ✘ | ✘ | ✘ | ✔ |
| Transferir gestão | ✘ | ✘ | ✘ | ✘ | ✔ |

\* A abrangência ainda está em aberto: todas as tarefas ou só as da diretoria. Ver a seção 20.
\** Só enquanto a pessoa estiver ausente e tiver escolhido você; nunca as privadas e, se ela não compartilhou, também não as tarefas comuns (RN-54 a RN-58).

---

## 6. Jornadas

### 6.1 Funcionário

1. Abre o app em **Tarefas** e organiza as tarefas nas fases que criou.
2. Vê um número na **Caixa de entrada** quando chega uma delegação.
3. Abre a caixa de entrada e, para cada item:
   - **aceita**, escolhendo em qual quadro e fase colocar; ou
   - **devolve**, com justificativa obrigatória.
4. Trabalha na tarefa: move entre fases, marca itens do checklist, comenta e ajusta o prazo se precisar. Ao mudar o prazo, o delegador recebe aviso.
5. Clica em **Concluir**. A tarefa fica "aguardando ciente" para o superior.
6. Recebe aviso quando o superior dá o ciente (a tarefa é arquivada) ou reabre (com o motivo).

### 6.2 Gestor (vale também para diretor e CEO)

1. Cria a tarefa no próprio quadro.
2. Abre a tarefa e usa **Delegar**: escolhe o subordinado direto, o prazo sugerido e, se quiser, uma observação.
3. Acompanha em **Tarefas delegadas**:
   - a seção **Precisam da sua ação** lista o que aguarda ciente e o que foi devolvido;
   - a seção **Equipe** traz uma linha por subordinado, com contadores (abertas, atrasadas, aguardando ciente, devolvidas, próprias) e a lista de tarefas delegadas a cada um.
4. Para tarefas concluídas: **Dar ciente** (arquiva) ou **Reabrir** (com comentário obrigatório).
5. Para tarefas devolvidas: **Redelegar**, para a mesma ou outra pessoa, **Retomar** (a tarefa volta para a caixa de entrada de quem delegou) ou **Cancelar** (a tarefa de origem vai para Arquivadas) (item 75).
5a. Para tarefas aguardando aceite ou em andamento: **Cobrar** (item 90, RN-29c), **Retomar** (item 93, RN-29b) ou **Cancelar** (desistir: a tarefa de origem vai para Arquivadas, item 93).
6. Decide se pode mandar mais trabalho olhando os contadores. Por enquanto, a avaliação é só visual.

### 6.3 Delegação em cadeia (diretor, gestor e funcionário)

1. O diretor delega uma tarefa ao gestor. O cartão do gestor chega na caixa de entrada dele.
2. O gestor abre esse cartão e usa **Delegar** para delegar ao funcionário. O funcionário recebe um **novo** cartão, com código próprio, ligado ao cartão do gestor.
3. O cartão do gestor ganha o ícone **delegada para [funcionário]**. O diretor também vê esse ícone, só para conhecimento.
4. O funcionário conclui e o gestor dá o ciente; com isso, o cartão do gestor é concluído junto (RN-25a). Então o diretor dá o ciente, e o cartão do diretor é concluído e arquivado.
5. Se o diretor marcar **“Não pode ser redelegada”** ao delegar (item 41, RN-20a), o gestor não consegue redelegar: precisa fazer a tarefa ele mesmo.

### 6.4 Administrador

1. Cadastra uma pessoa com nome, e-mail, cargo e superior direto. A pessoa recebe o link para definir a senha.
2. Quando alguém muda de gestor, troca o **Superior direto** em **Editar dados**. As delegações em aberto passam ao novo gestor e o histórico fica com o antigo.
3. Desativa pessoas pela janela de pendências (seção 7.10) ou as reativa.

---

## 7. Regras de negócio

### 7.1 Quadros e fases

- **RN-01** Cada pessoa cria quantos quadros quiser. Um quadro novo começa com as fases "A fazer", "Fazendo" e "Feito".
- **RN-02** Fases podem ser criadas, renomeadas e reordenadas livremente.
- **RN-03** Uma fase **só pode ser arquivada se estiver vazia**. Se houver tarefas, o app bloqueia e pede para movê-las antes.
- **RN-04** A fase em que a tarefa está não define se ela está concluída. A conclusão é um ato explícito (RN-12).
- **RN-05** Todo usuário novo recebe automaticamente um quadro "Meu trabalho".
- **RN-03a** (item 42) Um **quadro só pode ser arquivado se estiver vazio**: nenhuma tarefa ativa em nenhuma fase (concluídas ainda não arquivadas e tarefas repassadas contam). As fases vão junto. O **último quadro** da pessoa não pode ser arquivado. Não existe apagar quadro. O quadro arquivado aparece em **Arquivadas** e pode ser desarquivado: volta como a última aba, com fases, cor e fundo, e a numeração das tarefas continua de onde parou (RN-45).
- **RN-05a** O detentor pode **arquivar uma tarefa própria concluída** e desarquivá-la depois. Não pode arquivar tarefa recebida por delegação (quem arquiva é o delegador, ao dar o ciente, RN-25) nem tarefa com delegação para baixo em aberto.
- **RN-05b** (item 82) Não existe **apagar** tarefa (o número nunca é reaproveitado e o log não se apaga). Para tirar do quadro uma tarefa que não vai ser feita (por exemplo, criada por engano), o detentor usa **Descartar**, dentro da tarefa: vale para tarefa **própria e aberta** (a concluída se arquiva, RN-05a), que não foi recebida por delegação (essa se devolve, RN-23) e sem delegação para baixo em aberto (cancele antes, RN-28). Ela vai para **Arquivadas** com a etiqueta **“Descartada”**, sem concluir, e guarda o quadro, a fase e a posição; o aviso traz **Desfazer** e, depois, **Desarquivar** a devolve ao mesmo lugar com o mesmo número. Ninguém é avisado; o log registra “descartou a tarefa, sem concluir”. Na caixa de entrada, vale a RN-24b.
- **RN-05c** (item 85) A **ordem das tarefas na fase é a prioridade** da pessoa (1º é o topo). O campo **Prioridade** da tarefa aberta mostra “Nª de total em [fase]” e muda a posição; essa mudança fica no log (“mudou a prioridade na fase”); arrastar no quadro ou na fase expandida não entra no log, como antes. Tarefa na caixa de entrada não tem prioridade. Na **fase expandida** (só no computador), as **ações em massa** valem só para tarefas da própria pessoa (se uma não for, nada acontece); as que a regra não deixa (por exemplo, descartar uma recebida por delegação ou arquivar uma aberta) **ficam de fora com o motivo** e as outras seguem. **Delegar e transferir continuam uma tarefa por vez** (RN-14). A fase pode ser **recolhida** e ter um **limite de tarefas** (só alerta: acima dele o contador fica laranja); as duas escolhas ficam gravadas na fase.

### 7.2 Tarefas

- **RN-06** Campos: título (obrigatório, até 200 caracteres), descrição (texto, opcional), prazo (data, opcional), checklist, comentários, privacidade e código (seção 8).
- **RN-07** Toda tarefa tem **um único detentor**.
- **RN-08** Uma **tarefa privada** nunca aparece para superiores, nem nos contadores de tarefas próprias. Uma tarefa que **tem ou teve delegação** (recebida, ou delegada para alguém, menos a delegação cancelada) **não pode** ser privada (item 43): a opção some e o servidor recusa. Ao delegar uma tarefa privada, ela passa a ser visível, com aviso antes de confirmar e registro no log.
- **RN-09** O **checklist** é uma lista de itens com texto e marcação. Mostra o progresso (por exemplo, 3/5) no cartão e na tela Tarefas delegadas. Quem edita o checklist é o detentor.
- **RN-10** Comentários são permitidos ao detentor e, em tarefas delegadas, ao delegador. (Item 124) Quem escreveu pode **editar** e **excluir** o próprio comentário enquanto a tarefa não estiver arquivada; o comentário editado mostra “editado” e o excluído vira “Comentário excluído por Fulano”. Nada se apaga de verdade: o texto anterior (ou o excluído) fica no log. O motivo do Reabrir pode ser corrigido, mas não excluído; a justificativa da devolução (Retomar) não se edita nem se exclui. Detentor e delegador podem **marcar qualquer comentário como concluído** (e reabrir), o que não muda a tarefa; os concluídos ficam recolhidos. O admin não altera comentário de ninguém; o substituto só altera o que ele mesmo escreveu.
- **RN-11** Uma tarefa é ordenada dentro da fase por posição fracionária, para que reordenar não exija regravar as demais.
- **RN-12** O botão **Concluir** marca a tarefa como feita. Em tarefa própria, a tarefa simplesmente fica concluída. Em tarefa delegada, ela passa a **aguardar o ciente** do delegador (seção 9).
- **RN-13** Uma tarefa concluída e ainda sem ciente pode ser desmarcada pelo detentor. Ela volta a "em andamento".

### 7.3 Delegação

- **RN-14** Só delega quem tem subordinados diretos, e **só para um subordinado direto**. Nunca se delega para cima nem para quem não é subordinado direto (o CEO delega a um gestor só se esse gestor responder direto a ele).
- **RN-15** **Não existe "delegar" avulso.** A tarefa é criada primeiro (ou recebida) e o botão **Delegar** fica dentro dela.
- **RN-16** Ao delegar, o sistema cria **um novo cartão** para o subordinado, com **número próprio** (o da caixa de entrada dele; ao aceitar, o do quadro onde ele organiza), ligado ao cartão de origem (`parent`). O título e a descrição são copiados. Prazo sugerido e observação são opcionais. A observação vira o primeiro comentário.
- **RN-17** Cada cartão pode ter **uma delegação ativa** por vez. Para delegar de novo, a anterior precisa estar cancelada ou ter recebido o ciente (com o ciente, a tarefa de origem é encerrada junto, RN-25a; para delegá-la de novo, use o Desfazer do aviso ou desarquive e desfaça a conclusão).
- **RN-18** A delegação vai para **uma pessoa**. Para três pessoas, são três tarefas.
- **RN-19** O cartão delegado chega na **caixa de entrada** do subordinado.
- **RN-20a** (item 41) Ao delegar ou redelegar, o delegador pode marcar **“Não pode ser redelegada”**. Quem recebe vê o aviso na tarefa e não pode **delegá-la** nem **transferi-la para um subordinado** (o servidor recusa); transferir para colega ou para o superior direto continua liberado, e a marca acompanha a tarefa. Só o delegador liga ou desliga a marca, enquanto a delegação está em aberto; cada mudança vai para o log e avisa quem recebeu. A marca não desfaz uma delegação para baixo que já existia: só impede novas.
- **RN-20** O **prazo** sugerido pode ser alterado livremente pelo subordinado. Cada alteração avisa o delegador por e-mail e fica registrada no log, com o valor anterior e o novo.

### 7.4 Caixa de entrada

- **RN-21** Ficam na caixa de entrada as delegações novas e as tarefas transferidas, até serem colocadas num quadro.
- **RN-22** **Aceitar** significa escolher o quadro e a fase de destino.
- **RN-23** **Devolver** exige justificativa. A tarefa sai do subordinado e aparece para o delegador como **Devolvida**.
- **RN-24** Uma tarefa transferida não pode ser devolvida pela caixa de entrada, só aceita. Se o detentor não quiser, pode transferi-la de novo.
- **RN-24a** (item 50) **Delegar direto da caixa de entrada:** quem tem equipe escolhe, numa janela só, o quadro e a fase de destino (a tarefa que fica com ele, para acompanhar) e o subordinado direto. O sistema aceita e delega na mesma transação; se a delegação for recusada (destino fora da equipe, “não pode ser redelegada”), o aceite também é desfeito.
- **RN-24b** (item 50) **Descartar** tira da caixa de entrada, sem concluir, uma tarefa **própria** (capturada, transferida ou vinda de quem foi desativado). Ela fica arquivada como **descartada**, aparece em Arquivadas e, ao ser desarquivada, volta para a caixa de entrada com o mesmo número. Ninguém é avisado; o log registra `discarded`. Tarefa recebida por delegação não se descarta (devolve-se, RN-23). Dá para descartar até 1.000 de uma vez, e é tudo ou nada: se uma não puder, nenhuma é descartada.

### 7.5 Ciente, reabertura, cancelamento e redelegação

- **RN-25** **Dar ciente** em tarefa concluída arquiva a tarefa e avisa o detentor.
- **RN-25a** (item 129) O ciente também **encerra a tarefa de origem** de quem deu o ciente: se ela é própria, é **concluída e arquivada** (se já estava concluída, só arquivada); se ela chegou por delegação de cima e está em andamento, é **concluída** e passa a aguardar o ciente de quem delegou a ela. Só vale quando a tarefa de origem é de quem deu o ciente, está num quadro e não tem outra delegação aberta. Itens do checklist desmarcados não impedem (o aviso diz quantos ficaram). O aviso traz **Desfazer**, que devolve a tarefa de origem ao quadro, em andamento; o ciente continua dado. O log marca que foi junto com o ciente. Uma tarefa que se repete cria a próxima repetição, como ao concluir.
- **RN-25b** (item 129) **Faxina única** em Configurações (só administração): lista as tarefas próprias que ficaram abertas depois de um ciente dado antes do RN-25a e, ao confirmar, conclui e arquiva as da lista, com o log em nome de quem confirmou. Fica de fora a tarefa que já teve ciente com o RN-25a e voltou pelo Desfazer. Ninguém é avisado (nem os seguidores por e-mail); a dona desarquiva em Arquivadas, se precisar. Sem nenhuma, o bloco não aparece.
- **RN-26** **Reabrir** exige comentário com o motivo. A tarefa volta para "em andamento", marcada como reaberta, e o detentor é avisado.
- **RN-27** Sem ciente, a tarefa fica pendente na tela do delegador **indefinidamente**. Não há prazo automático.
- **RN-28** **Cancelar** uma delegação, aguardando aceite, em andamento ou devolvida, arquiva o cartão do subordinado como cancelado e o avisa. O cartão de origem fica livre para nova delegação. Quem delegou cancela pela tela Tarefas delegadas, ao abrir a tarefa delegada ou **de dentro da própria tarefa**, no bloco “Delegada para” (item 48). Desde o item 131, a **tarefa de origem continua no quadro de quem delegou**, aberta e no mesmo lugar, sem a delegação, para ele decidir o que fazer com ela (fazer, delegar de novo, concluir ou descartar); vale para aguardando aceite, em andamento e devolvida. (Antes, itens 75 e 93, cancelar arquivava também a tarefa de origem; as que foram arquivadas assim continuam em Arquivadas com a etiqueta “Cancelada” e voltam ao quadro ao ser desarquivadas.)
- **RN-28a** (item 48) Logo depois de cancelar, o aviso traz **Desfazer**: só quem delegou, em até **10 minutos**, enquanto a tarefa de origem não foi delegada de novo, arquivada, concluída nem transferida (se ficou privada, volta a ser visível, RN-08), a pessoa continua ativa e a fase onde o cartão estava ainda existe. A delegação volta à situação anterior e o cartão volta ao mesmo quadro, fase, posição e **número** da pessoa, com o que ela tinha escrito; o log registra “desfez o cancelamento” e a pessoa recebe aviso e e-mail (menos na devolvida, que já tinha saído dela).
- **RN-29** **Redelegar** uma tarefa devolvida a envia para o mesmo ou outro subordinado direto, opcionalmente com novo prazo. É o **mesmo cartão**: chega à caixa de entrada de quem recebe, com o número de lá (item 37).
- **RN-29a** (item 75) **Retomar** uma tarefa devolvida: só quem delegou. A delegação é encerrada (fica como cancelada, sem aviso a quem devolveu) e a tarefa de origem vai para a **caixa de entrada** de quem delegou, com o número de lá, desmarcada se estava concluída; a justificativa da devolução vira um comentário (“Devolvida por Fulano: …”). O log registra “retomou a tarefa devolvida”. Se a tarefa de origem chegou por delegação de cima, ainda em aberto, ela continua no quadro (não pode voltar à caixa de entrada sem desfazer a delegação recebida). Tarefa de origem arquivada não se retoma.
- **RN-29b** (item 93) **Retomar** também a delegação **aguardando aceite ou em andamento**: só quem delegou. A delegação é encerrada (fica como cancelada), o cartão de quem recebeu vai para Arquivadas e a pessoa recebe aviso e e-mail (“Fulano retomou a tarefa: você não precisa mais fazê-la”). A tarefa de origem continua onde está, livre para nova delegação. O log registra “retomou a tarefa delegada”.
- **RN-29c** (item 90) **Cobrar** a tarefa delegada **aguardando aceite ou em andamento**: só quem delegou (ou o substituto dele), com recado opcional (até 500 caracteres). Quem recebeu ganha um **balão** na tela, aviso no sino e e-mail (“Fulano cobrou (prazo vencido): título · “recado””); a tarefa dela mostra “Fulano cobrou esta tarefa”, com data, hora, quantas vezes e o recado. O log registra “cobrou Fulano (2ª vez): “recado””. Intervalo mínimo de **1 hora** entre duas cobranças da mesma tarefa. Redelegar zera as cobranças. Pessoa desativada não pode ser cobrada.

### 7.6 Transferência de tarefa

- **RN-30** O detentor pode transferir uma tarefa para: um **subordinado direto**, um **colega do mesmo nível com o mesmo superior** ou o **próprio superior direto**.
- **RN-31** Quem transfere **deixa de acompanhar** a tarefa.
- **RN-32** Se a tarefa transferida tiver sido **delegada**, o delegador original **continua acompanhando**, com a marca "delegada para [novo detentor]", e continua responsável pelo ciente. O delegador não aparece como destino possível.
- **RN-33** A tarefa transferida chega na caixa de entrada do destino, com o próximo número da caixa de entrada dele (item 37). A cor do cartão não vai junto (item 38).

### 7.7 Visibilidade nas telas do superior

- **RN-34** A tela Tarefas delegadas lista só os subordinados diretos e só as tarefas que o usuário delegou.
- **RN-35** O contador **próprias** mostra quantas tarefas não delegadas, abertas e não privadas o subordinado tem, sem mostrar o conteúdo.

### 7.8 Busca

- **RN-36** O campo de busca aceita um **número** (`12` ou `#12`, item 37), que abre a tarefa 12 do quadro aberto (ou a única tarefa 12 da pessoa) e, se houver tarefa 12 em outros quadros dela, mostra a lista para escolher; os códigos antigos (`ST-000123`, `NT-000123`) continuam abrindo a tarefa direto; ou um **texto**, que busca no título e na descrição.
- **RN-37** A busca só retorna tarefas que o usuário pode ver: as dele e as que ele delegou.

### 7.9 Transferência de gestão

- **RN-38** O administrador abre **Editar dados** da pessoa e escolhe o novo superior no campo **Superior direto** (item 33; antes era a ação separada “Transferir gestão”). O novo superior deve estar num nível acima (para gestor: um diretor ou o CEO; para funcionário: um gestor, um diretor ou o CEO).
- **RN-39** **Todas as delegações em aberto** que o superior antigo fez a essa pessoa passam a ter o novo superior como delegador. Isso inclui as aguardando aceite, em andamento, concluídas aguardando ciente e devolvidas.
- **RN-40** O histórico e as tarefas já arquivadas continuam com o superior antigo.
- **RN-41** Os três envolvidos são avisados: a pessoa, o novo superior e o antigo. A mudança fica registrada em `ManagerChange` e no log de cada tarefa afetada.

### 7.10 Pessoas desativadas

- **RN-42** Uma pessoa desativada não faz login (as sessões abertas caem na hora), não aparece como destino de delegação nem de transferência, e mantém seus registros no log. Não existe excluir pessoa. O e-mail continua com ela: para usá-lo de novo, reative a pessoa.
- **RN-43** (item 44) **Desativar** abre uma janela com as pendências da pessoa e as resolve numa transação só, passando para um **sucessor** escolhido pelo administrador (alguém ativo do mesmo nível ou o superior direto dela): (a) os **subordinados diretos** passam a responder ao sucessor, como na troca de superior (RN-38 a RN-41); (b) as **delegações que ela fez e estão em aberto** passam a ter o sucessor como delegador; (c) as **tarefas que ela recebeu e não terminou** voltam a quem delegou como **devolvidas** (“Devolvida porque [nome] foi desativado(a).”); as concluídas aguardando ciente ficam para o ciente (reabrir é recusado); (d) as **tarefas próprias abertas e não privadas** vão para a **caixa de entrada do sucessor**, com registro no log; (e) privadas, quadros, concluídas, arquivadas e o log ficam com ela. Sem pendências, não precisa de sucessor. Todos os envolvidos recebem aviso.
- **RN-43a** **Reativar** devolve o acesso: a pessoa encontra os quadros e as privadas como deixou; o que foi passado adiante não volta sozinho.

### 7.11 Substituição em férias e ausências (item 72)

- **RN-54** Quem vai sair de férias ou se ausentar escolhe um **substituto** em **Meus dados › Férias e ausências**; numa saída de surpresa, a administração escolhe por ela em **Pessoas** (menu **…** › Substituto em férias e ausências). O substituto pode ser **qualquer pessoa ativa**, menos a própria (item 73: inclusive alguém da equipe dela; o CEO, por exemplo, só tem gente da equipe). Quem também está ausente aparece marcado “também ausente”. Há uma substituição em vigor por pessoa; escolher outro substituto encerra a anterior.
- **RN-55** A pessoa escolhe se **compartilha as tarefas comuns**. O substituto **sempre** vê os quadros e as fases dela e, nas tarefas: as ligadas a delegação (recebidas ou repassadas a alguém, menos a cancelada), as que vieram de outra pessoa por transferência e as que ele mesmo criou ali. As **comuns** aparecem só se ela compartilhou. As **privadas nunca** aparecem, em nenhuma tela, busca, tabela, arquivadas ou contador.
- **RN-56** A substituição vale até o **último dia fora** informado (no dia seguinte acaba sozinha) ou até alguém encerrar (a própria pessoa ou a administração). O substituto é avisado ao começar e ao terminar; a pessoa é avisada quando a administração liga ou encerra por ela.
- **RN-56a** (item 76) Com um **primeiro dia fora** no futuro, a substituição fica **agendada**: o seletor do topo só aparece a partir desse dia (dia de Brasília). O substituto (e a pessoa, se foi a administração) é avisado ao agendar e, de novo, no dia em que começa. A agendada pode ser alterada ou **cancelada** antes de começar. O último dia fora não pode ser antes do primeiro.
- **RN-56b** (item 76) A administração vê em **Pessoas › Férias e ausências** todas as substituições em vigor e agendadas (quem saiu, quem substitui, datas, compartilhamento e quem escolheu), cria, altera, encerra ou cancela qualquer uma e consulta o histórico das encerradas; a lista de Pessoas tem a coluna **Ausência**.
- **RN-57** Para quem substitui, aparece um **seletor no topo** (“Minhas tarefas” / “Substituindo [nome]”), com uma faixa de aviso enquanto estiver agindo pela pessoa. Nesse modo ele usa Tarefas (quadro e tabela), Caixa de entrada, Arquivadas e Tarefas delegadas (com os números do antigo Painel) **como a pessoa**: aceitar, devolver, descartar, delegar à equipe dela, dar ciente, reabrir, cancelar, transferir, criar e mover tarefas. Não ficam disponíveis: Avisos, Meus dados (e-mails, assistente, substituição), exportar e importar, fundo da área de trabalho, captura, o **log** e qualquer função de administração; só a própria pessoa marca ou desmarca uma tarefa como **privada**. A escolha do seletor vale para a aba do navegador.
- **RN-58** Tudo o que o substituto faz fica no **log** da tarefa em nome da pessoa, com “por [substituto], substituto”; os **comentários** mostram “escrito por [substituto], substituto”. Os avisos e e-mails a terceiros saem em nome da pessoa substituída.


---

## 8. Código da tarefa

Desde o item 37 (09/10/2026), o código que aparece é **só um número, com numeração própria em cada quadro**.

- **RN-44** Toda tarefa tem um **número no quadro** onde está, sem prefixo e sem zeros, mostrado como **`#12`**. Cada quadro conta as próprias tarefas a partir de 1, e a **caixa de entrada** de cada pessoa tem numeração própria. O mesmo número pode existir em quadros diferentes e em pessoas diferentes.
- **RN-45** O número vem de um contador do quadro (ou da caixa de entrada) e **nunca é reaproveitado** nesse lugar, nem depois de arquivar, cancelar ou de a tarefa sair dele.
- **RN-46** Por dentro, cada tarefa continua com um **código único no sistema** (`ST-000123`, antes `NT-`), que nunca muda. Ele não aparece na tela, mas os links e códigos antigos (dos e-mails já enviados, por exemplo) continuam abrindo a tarefa certa. Os links novos usam o identificador da tarefa.
- **RN-47** A tarefa recebe o **próximo número de onde chega** ao: ser criada, capturada ou importada; mudar de quadro (item 16); sair da caixa de entrada para um quadro (aceitar); voltar à caixa de entrada (devolução); redelegar; transferir; desarquivar em outro quadro. Mudar de fase no mesmo quadro, concluir, arquivar, dar ciente e reabrir mantêm o número. O log guarda o número antigo quando a tarefa muda de quadro.
- **RN-48** O número aparece no cartão, nas listas, na caixa de entrada, na tabela, nas arquivadas, nos avisos, no log e no **assunto dos e-mails** (`[#12]`). Numa tarefa delegada, cada um vê o número do próprio quadro: na tela Tarefas delegadas, o delegador vê o número do cartão dele; dentro da tarefa aberta aparecem os dois ("Desdobramento da tarefa #7 de Carlos", "Delegada para João #3").

**Capacidade.** O contador de cada quadro vai até 2 bilhões; o código interno não tem teto.

---

## 9. Ciclo de vida da delegação

### 9.1 Estados

| Estado | Ícone | Significado | Cor |
|---|---|---|---|
| `PENDING_ACCEPT` | caixa de entrada | Na caixa de entrada do subordinado, ainda não aceita | neutra |
| `IN_PROGRESS` | relógio | Aceita, em andamento | neutra |
| `IN_PROGRESS` + `reopened` | seta circular | Reaberta pelo delegador, em andamento | neutra |
| `AWAITING_ACK` | ampulheta | Concluída, aguardando ciente | **âmbar** (pede ação) |
| `DECLINED` | seta de retorno | Devolvida com justificativa | **âmbar** (pede ação) |
| `ACKED` | arquivo | Ciente dado, tarefa arquivada | neutra |
| `CANCELED` | x | Cancelada pelo delegador | neutra |

"Atrasada" não é um estado: é uma condição (`prazo < hoje`, ou prazo hoje com hora que já passou, item 128, e tarefa não concluída). Aparece em **vermelho** no prazo.

### 9.2 Transições

| De | Ação | Quem | Para | Efeitos |
|---|---|---|---|---|
| (novo) | Delegar | delegador | `PENDING_ACCEPT` | cria cartão ligado; aviso e e-mail ao subordinado |
| `PENDING_ACCEPT` | Aceitar | subordinado | `IN_PROGRESS` | cartão vai para o quadro e fase escolhidos; aviso e e-mail ao delegador (item 46) |
| `PENDING_ACCEPT` / `IN_PROGRESS` | Devolver (justificativa) | subordinado | `DECLINED` | some do subordinado; aviso e e-mail ao delegador |
| `IN_PROGRESS` | Concluir | subordinado | `AWAITING_ACK` | aviso e e-mail ao delegador |
| `AWAITING_ACK` | Desmarcar conclusão | subordinado | `IN_PROGRESS` | registro no log |
| `AWAITING_ACK` | Dar ciente | delegador | `ACKED` | arquiva; aviso e e-mail ao subordinado; encerra a tarefa de origem do delegador (RN-25a) |
| `AWAITING_ACK` | Reabrir (comentário) | delegador | `IN_PROGRESS` + `reopened` | aviso e e-mail ao subordinado |
| `DECLINED` | Redelegar | delegador | `PENDING_ACCEPT` | mesmo código; novo destinatário possível |
| `PENDING_ACCEPT` / `IN_PROGRESS` / `DECLINED` | Cancelar | delegador | `CANCELED` | arquiva o cartão do subordinado; aviso a ele; a tarefa de origem continua aberta no quadro de quem delegou (item 131) |
| `DECLINED` | Retomar | delegador | `CANCELED` | tarefa de origem vai para a caixa de entrada de quem delegou, com a justificativa como comentário; sem aviso (item 75, RN-29a) |
| `PENDING_ACCEPT` / `IN_PROGRESS` | Retomar | delegador | `CANCELED` | cartão do subordinado arquivado; aviso e e-mail a ele; a origem continua onde está (item 93, RN-29b) |
| `PENDING_ACCEPT` / `IN_PROGRESS` | Cobrar (recado opcional) | delegador | (mesmo) | balão, aviso e e-mail ao subordinado; registro no log; no máximo 1 por hora (item 90, RN-29c) |
| `CANCELED` (até 10 min) | Desfazer cancelamento | delegador | situação anterior | mesmo quadro, fase e número; aviso ao subordinado (item 48, RN-28a) |
| qualquer aberto | Alterar prazo | subordinado | (mesmo) | aviso e e-mail ao delegador |
| qualquer aberto | Transferir | detentor | `PENDING_ACCEPT` no destino | delegador mantido (RN-32) |

Qualquer transição não listada é rejeitada pela API com erro 409.

```mermaid
stateDiagram-v2
  [*] --> PENDING_ACCEPT: Delegar
  PENDING_ACCEPT --> IN_PROGRESS: Aceitar
  PENDING_ACCEPT --> DECLINED: Devolver
  IN_PROGRESS --> DECLINED: Devolver
  IN_PROGRESS --> AWAITING_ACK: Concluir
  AWAITING_ACK --> IN_PROGRESS: Desmarcar / Reabrir
  AWAITING_ACK --> ACKED: Dar ciente
  DECLINED --> PENDING_ACCEPT: Redelegar
  PENDING_ACCEPT --> CANCELED: Cancelar
  IN_PROGRESS --> CANCELED: Cancelar
  DECLINED --> CANCELED: Cancelar
  ACKED --> [*]
  CANCELED --> [*]
```

---

## 10. Log (histórico) da tarefa

- **RN-49** **Tudo** o que acontece com uma tarefa é gravado.
- **RN-50** O log é **somente inserção**. Ninguém edita nem apaga registros, nem o administrador. A regra é garantida no banco (permissões e trigger).
- **RN-51** Cada registro guarda: data e hora (UTC, exibidas em America/Sao_Paulo), autor, tipo de evento, tarefa (código) e, quando houver, **valor anterior e novo**.
- **RN-52** O log fica acessível **a qualquer momento**, inclusive depois de a tarefa ser arquivada ou cancelada, pelo código.
- **RN-53** **Por enquanto, só administrador, CEO e diretores** veem o log. A abrangência está em aberto (seção 20).
- **RN-53a** (item 81) **Seguidores** de uma tarefa recebem o log dela por e-mail (12.4), sem acesso ao app.
- **RN-53b** (item 94) **Destaque de atrasadas e de hoje:** o administrador liga ou desliga, para todos, o destaque em cor sólida (cartão ou linha inteira, letras em negrito) das tarefas atrasadas e das que vencem hoje (dia em America/Sao_Paulo), escolhendo a cor de cada um. Concluída, arquivada ou aguardando ciente não é destacada.

**Eventos registrados**

| Grupo | Eventos |
|---|---|
| Criação e edição | criada; título alterado; descrição alterada; prazo alterado; privacidade alterada |
| Organização | movida de fase ou quadro; aceita (destino) |
| Checklist | item adicionado, editado, removido, marcado, desmarcado |
| Comentários | comentário adicionado, editado (antes e depois), excluído (com o texto), concluído e reaberto (item 124) |
| Delegação | delegada (para quem, prazo sugerido); devolvida (justificativa); concluída; conclusão desfeita; ciente dado; reaberta (motivo); cancelada; redelegada |
| Transferência | transferida (de, para) |
| Estrutura | gestão transferida (delegador antigo → novo) |
| Seguidores (item 81) | seguidor incluído; seguidor tirado (ou saiu pelo link do e-mail) |

---

## 11. Avisos e e-mails

### 11.1 Eventos

Cada evento gera um **aviso no app** e um **e-mail**:

| Evento | Quem recebe | Assunto do e-mail (exemplo) |
|---|---|---|
| Nova delegação | subordinado | `[#12] Marina delegou: Conferir notas fiscais` |
| Delegação aceita (item 46) | delegador | `[#12] João aceitou a tarefa` |
| Delegação devolvida | delegador | `[#12] João devolveu: Conferir notas fiscais` |
| Prazo alterado | delegador | `[#12] Prazo alterado para 10/10` |
| Tarefa concluída (aguardando ciente) | delegador | `[#12] Concluída, aguardando seu ciente` |
| Tarefa reaberta | subordinado | `[#12] Reaberta por Marina` |
| Ciente dado (arquivada) | subordinado | `[#12] Ciente dado, tarefa arquivada` |
| Tarefa transferida para você | destino | `[#12] Carlos transferiu para você` |
| Delegação cancelada | subordinado | `[#12] Delegação cancelada` |
| Cancelamento desfeito (item 48) | subordinado | `[#12] Marina desfez o cancelamento: a tarefa voltou para você` |
| Gestão transferida | pessoa, novo e antigo superior | `Mudança de gestão: João agora responde a Paulo` |
| Convite / definir senha | pessoa nova | `Seu acesso ao SyncTasks` |

### 11.2 Regras

- Os e-mails saem pelo **Google Workspace da Nerus** (conta remetente dedicada, por exemplo `tarefas@…`).
- Os envios usam uma fila com tentativas repetidas. Uma falha de e-mail não impede a ação no app.
- Todo e-mail traz um link direto para a tarefa.
- Os avisos no app ficam na tela **Avisos**, com contador de não lidos no menu.
- Comentários não geram e-mail na v1 (para quem usa o app; os seguidores do item 81 recebem tudo do log).
- **Balão** (item 80): tarefa delegada ou transferida que chega gera, além do aviso, um balão no canto de baixo da tela, uma vez só (fica marcado no aviso, `popped_at`), até 1 minuto depois (o app confere a cada minuto) ou ao entrar. Uma: “Marina delegou: … · Clique para ver”, que abre a tarefa; várias: “N tarefas novas chegaram para você”, que abre a caixa de entrada. Clicar marca como lido. Some sozinho em 10 segundos. Não aparece para o substituto agindo por outra pessoa.

### 11.2a Seguidores (item 81)

- Na tarefa aberta, o campo **Seguidores** aceita só e-mails **@nerus.com.br** (a pessoa não precisa ter conta), até 20 por tarefa. Incluem e tiram quem está com a tarefa e quem a delegou (não a auditoria, nem o substituto). Tarefa **privada** não aceita seguidores e, se ficar privada depois, não manda nada sobre esse período.
- Cada novidade do log da tarefa gera um e-mail para cada seguidor, com o que aconteceu e o **log completo**; novidades com menos de **5 minutos** entre si vão num e-mail só (o servidor confere a cada minuto). Assunto: `[ST-000123] concluiu a tarefa: Título` ou `[ST-000123] 3 novidades: Título`. O primeiro e-mail sai logo depois da inclusão, com o registro dela e o log completo.
- Todo e-mail traz **Parar de seguir** (`/seguir/sair?t=…`, sem login): o link abre uma página com o botão, e só o botão tira o seguidor (leitores de e-mail abrem links sozinhos). Fica no log.
- Ao **delegar**, os seguidores são copiados para o cartão de quem recebe.

### 11.3 E-mails automáticos: prazo e resumo diário (item 46)

Saem sozinhos, sem aviso no app. O servidor (sempre ligado no plano Starter) confere a cada 15 minutos e marca no banco o que já foi enviado, para não repetir.

| E-mail | Quem recebe | Quando | Assunto (exemplo) |
|---|---|---|---|
| Prazo amanhã | quem está com a tarefa aberta | na véspera do prazo, uma vez | `[#12] Prazo amanhã: Conferir notas fiscais` |
| Prazo vencido | quem está com a tarefa aberta e, se for delegada, também quem delegou | no dia seguinte ao prazo, se continuar aberta, uma vez | `[#12] Prazo vencido: Conferir notas fiscais` (para quem delegou: `… (com João)`, com o número e o link da tarefa dele) |
| Resumo diário | cada pessoa da hierarquia | às 7h (Brasília), de segunda a sexta, só se houver algo | `Resumo do dia: 2 vencem hoje, 1 atrasada, 1 para aceitar, 1 aguarda seu ciente` |

- Os dias contam em **America/Sao_Paulo**. Se o prazo mudar, os avisos valem para a nova data. Tarefas atrasadas há mais tempo não recebem o “vencido” de novo.
- Não entram: tarefa concluída, arquivada, devolvida ou cancelada, nem a tarefa de origem de uma delegação em aberto (quem cuida dela é quem recebeu; quem delegou recebe só o “vencido”).
- O resumo traz, cada um com número e link: o que vence hoje, o que está atrasado (com quem delegou, se for o caso), as delegações aguardando aceite na caixa de entrada, as tarefas concluídas aguardando o ciente da pessoa e, desde o item 92, as **tarefas que ela delegou e estão atrasadas** (com quem está cada uma, o prazo e a data da última cobrança; o link abre a tarefa de origem, onde fica o Cobrar) (até 30 por grupo). Dia sem nada, sem e-mail. Se o servidor reiniciar de manhã, o resumo ainda sai até o meio-dia.
- Tarefa privada só aparece no e-mail do dono. Pessoas desativadas e administradores fora da hierarquia não recebem.
- Em **Meus dados** (clique no nome, no menu à esquerda), cada pessoa liga ou desliga **Receber resumo diário por e-mail** e **Receber avisos de prazo por e-mail** (ligados por padrão). Os avisos de delegação continuam sempre.

---

## 12. Telas

### 12.1 Navegação

Menu lateral, **nesta ordem**:

1. **Painel** (só para quem tem subordinados; desde o item 58 a tela inicial de todos na hierarquia é **Tarefas**)
2. **Tarefas** (antes “Meus quadros”; quadros ou tabela, item 36)
3. **Caixa de entrada** (com contador)
4. **Arquivadas** (item 35)
5. **Tarefas delegadas** (só para quem tem subordinados; contador do que precisa de ação, em âmbar)
6. **Avisos** (contador de não lidos)
7. **Pessoas** (só para o administrador)

No topo de cada tela: título, campo de **busca** (texto ou código) e controle **A− / A+**. No celular, o menu vira uma barra horizontal rolável.

**Resposta imediata (item 54):** concluir, desfazer, arrastar, mover pela tarefa, criar, renomear, prazo, descrição, cor, privada, checklist e aceitar com um clique aparecem na tela antes da resposta do servidor; se ele recusar, a tela volta e um aviso mostra o motivo. Depois de uma mudança numa tarefa, o app recarrega só o que depende dela. A tarefa aberta a partir do quadro aparece na hora com os dados do cartão (item 55); checklist, comentários e log chegam em seguida.

**Atalhos de teclado (item 56):** fora de campos de texto, **N** (nova tarefa na primeira fase do quadro), **/** (busca), **?** (lista de atalhos, também em **Atalhos** no menu); na tarefa aberta, **C** (concluir ou desfazer) e **D** (delegar); **Ctrl+Enter** envia o comentário, salva a descrição ou confirma a janela com formulário; **Esc** fecha.

### 12.2 Tarefas: quadros

- No topo, à direita, a chave **Quadro / Tabela** (item 36) troca entre os quadros (kanban, descritos abaixo) e a tabela (12.2a). A escolha fica guardada no navegador.

- Abas com os quadros da pessoa à esquerda; à direita, discretos, **+ Quadro** e o menu **…** do quadro (renomear, **cor do quadro**, nova fase, mover o quadro para a esquerda/direita, **fundo da área de trabalho**, separados **Importar arquivo JSON** e **Exportar tarefas (JSON)** e, por último, **Arquivar quadro** (item 42, RN-03a), com confirmação e **Desfazer** no aviso).
- **Exportar tarefas (JSON)** (item 62, substitui o “Exportar para o Trello” do item 31): baixa o arquivo `synctasks-tarefas-AAAA-MM-DD.json` com **todas** as tarefas da pessoa: todos os quadros (os arquivados marcados como arquivados), a caixa de entrada (como um quadro à parte), as fases e as tarefas, inclusive arquivadas e privadas. Cada quadro segue o formato do JSON que o Trello exporta (listas, cartões, checklists e comentários); o que só existe no SyncTasks (número, privada, cor, datas, delegação, transferência) vai no campo `synctasks` de cada cartão. O log não vai. Não fala com o Trello e nada muda no SyncTasks (rota `GET /api/export`, só as tarefas da própria pessoa).
- **Importar arquivo JSON** (itens 31 e 62): lê o JSON de um quadro do Trello ou o arquivo do Exportar tarefas; cada quadro escolhido vira um quadro novo de quem importa, com fases, tarefas, prazo, concluída, checklist e comentários (em nome de quem importa, com autor e data no texto); do arquivo do SyncTasks vêm também a cor do quadro e da tarefa e a marca de privada. Delegações não voltam; tarefas, fases e quadros arquivados ficam de fora; cada tarefa ganha número novo (RN-47) e origem “Importada do Trello” ou “Importada de arquivo do SyncTasks”.
- **Zoom do quadro** (item 34): à direita das abas, botões **−**, **porcentagem** e **+**; de 70% a 130%, de 10 em 10; clicar na porcentagem volta a 100%. Muda só o tamanho das fases e dos cartões (menu, abas e a janela da tarefa ficam iguais). Fica guardado no navegador (vale para todos os quadros naquele computador).
- **Ordem dos quadros:** arrastando a aba (uma linha mostra onde vai entrar) ou pelo menu do quadro. Fica gravada no servidor.
- **Fundo da área de trabalho:** padrão (branco) ou 7 cores mais firmes (cinza-azulado, azul, verde-água, verde, areia, lilás, rosa), com versões para o tema escuro. Vale para todas as telas e fica gravado na conta da pessoa. Fases e cartões continuam claros; a cor do quadro, se houver, fica por cima, só na área do quadro.
- **Cor do quadro:** paleta de 8 cores suaves (azul, verde, amarelo, laranja, vermelho, roxo, rosa, cinza) com versões para os temas claro e escuro. Fica gravada no quadro, não no navegador.
- Colunas de fases, com rolagem horizontal própria. **Item 78:** a fase se arrasta pelo cabeçalho (nome) para a esquerda ou a direita; uma linha azul vertical mostra onde ela vai entrar, a nova ordem aparece na hora e é gravada no servidor. Cada coluna tem nome, contador e menu (renomear, mover, **ordenar por** nome, data de criação ou prazo, arquivar). Ordenar reorganiza a fase uma vez; o arrastar continua valendo depois.
- Arrastar funciona entre fases e **dentro da mesma fase**: uma linha mostra onde a tarefa vai cair (acima ou abaixo do cartão, conforme a metade em que o ponteiro está).
- No cartão aberto, **Mover para** escolhe quadro e fase, ou leva a tarefa **para o topo / para o fim** da fase. Mudar de quadro fica no log com o quadro e a fase de origem.
- **+ Fase** ao final.
- **Clicar fora** (item 77): no campo **Adicionar tarefa**, clicar fora com o título digitado cria a tarefa (como o Enter) e fecha o campo; vazio, só fecha; várias linhas abrem a pergunta do item 30. **Esc** e **Cancelar** descartam. Na janela de **Nova fase** e **Novo quadro**, clicar fora com o nome digitado cria.
- **Cartão no quadro:** botão de concluir (círculo), título (até 2 linhas), número (#12), prazo, progresso do checklist, **etiquetas de delegação** (opção A, decidida em 17/10: roxa **De [nome]** na tarefa recebida, verde-azulada **Para [nome]** na tarefa que a pessoa delegou, com o primeiro nome) e ícones (privada, **não pode ser redelegada** (item 41), aguardando ciente, reaberta). **Itens 60 e 61:** todo cartão tem a **mesma altura** (2 linhas de título, mesmo se curto, e 1 linha de marcas). Na linha de marcas vêm primeiro número, prazo, etiquetas De/Para e situação; checklist, privada e “não pode ser redelegada” saem, da direita para a esquerda, se não couberem, e viram um “+N” com dica. No computador, parar o mouse 0,5 s sobre o cartão abre um **balão** ao lado (à direita; à esquerda se não couber) com título completo, descrição (até 15 linhas), com quem está e a situação, prazo, checklist e privada; some ao tirar o mouse, clicar no cartão, rolar, apertar uma tecla ou arrastar, e não existe no celular. **Itens 70 e 71:** o balão continua aberto enquanto o mouse vai do cartão até ele (0,3 s de tolerância) e fica sobre ele; tem os links clicáveis e um ícone de **copiar** que copia a descrição (ou o título, se não houver descrição) e mostra “Copiado” por 2 s. Endereços `http://`, `https://`, `www.` e e-mails na descrição, nos comentários e no título viram links que abrem numa aba nova (só esses tipos; o texto gravado não muda). Na tarefa aberta, a descrição aparece como texto com os links; clicar fora de um link ou em **Editar** abre a caixa de edição.
- **Altura do quadro e rolagem lateral** (item 86): no computador, o quadro ocupa exatamente a altura que sobra na janela e a barra de rolagem lateral fica sempre no pé da janela; a página não rola, e cada fase rola por dentro. A dica de como arrastar fica no ícone **?** ao lado do zoom. No celular, cada fase tem no máximo a altura da tela (item 69) e a dica fica embaixo do quadro.
- **Filtro no quadro** (item 47): a mesma barra de filtro da tabela (12.2a), com os atalhos **Delegadas para mim** e **Delegadas por mim**. No computador e no notebook (item 59), o botão **Filtro**, os atalhos e **Condição** ficam na barra do topo, à esquerda de Quadro / Tabela; até 1.440 pixels de largura, e no celular, os atalhos aparecem como **Para mim** e **Por mim**. A linha acima das fases só aparece com filtro ligado, com as etiquetas com ×. No celular (até 820 pixels), os botões ficam acima das fases. Com filtro ligado, os cartões que não atendem somem e as fases ficam no lugar, cada uma com a contagem “3 de 10”; a faixa “Filtro ligado: mostrando 12 de 40 tarefas deste quadro” tem o botão **Limpar filtro**. O filtro vale para o quadro aberto; as condições Quadro e Arquivada ficam fora da lista de campos ali e, num filtro que as tenha, aparecem riscadas e são ignoradas, com um aviso. O servidor diz quais tarefas do quadro atendem ao filtro (`GET /api/boards/:id/match`), com as mesmas regras da tabela. Quando um cartão deixa de atender (por exemplo, concluído num filtro de abertas) ou é criado sem atender, ele some e um aviso explica.
- Arrastar e soltar entre fases. No celular, usar "Mover para" dentro do cartão.
- **Arquivar tarefa concluída:** ícone de arquivo no cartão concluído (só em tarefa própria), **Arquivar** dentro da tarefa e **Arquivar as concluídas** no menu da fase, sempre com **Desfazer** no aviso. A arquivada continua na busca e pode ser **desarquivada** (volta à mesma fase, ou à primeira fase do quadro se a fase foi arquivada). Arquivar e desarquivar entram no log.
- **Descartar** (item 82, RN-05b): dentro da tarefa própria e aberta, abaixo de Transferir, sem janela de confirmação: o aviso “Tarefa descartada.” traz **Desfazer**. Em Arquivadas, a descartada do quadro mostra a etiqueta “Descartada” e o quadro e a fase de onde saiu.
- **Fase expandida** (item 85, RN-05c, só no computador): pelo menu **…** da fase (**Expandir fase**), pelo ícone ao lado do contador ou com duplo clique no nome. A fase abre em tela cheia como lista, no endereço `#/quadros?fase=…` (F5 e fechar uma tarefa voltam a ela); **Voltar ao quadro** ou **Esc** fecham. Colunas: **Prioridade** (1º, 2º…), Código e Tarefa sempre; Prazo, Situação, Delegação, Checklist, Criada em, Concluída em, Privada, Origem e Descrição pelo botão **Colunas** (lembrado no navegador; padrão: Prazo, Delegação, Checklist). **Busca** só na fase e atalhos com contadores: Todas, Atrasadas, Hoje, Próximos 7 dias, Sem prazo, Delegadas, Com cor, Concluídas; o filtro do topo também vale. Na ordem da prioridade, as linhas se **arrastam** (linha azul), **Alt+↑/↓** sobe ou desce uma posição e clicar no número abre a caixa para digitar a nova posição. Ordenar por outra coluna é só para olhar; **Aplicar esta ordem no quadro** grava, com Desfazer. **Ações em massa** (caixinhas, inclusive “marcar todas”): Mover para (quadro e fase; entram no fim), Para o topo, Para o fim, Prazo (data ou tirar), Cor (ou sem cor), Concluir, Arquivar (só as concluídas) e Descartar (com confirmação); o aviso diz quantas mudaram e quantas ficaram de fora, com o motivo, e traz **Desfazer**.
- **Recolher fase** (item 85): no menu **…** da fase; ela vira uma faixa estreita com o contador e o nome em pé; clicar abre. Gravado na fase (vale em qualquer computador). No celular, a fase aparece aberta.
- **Limite de tarefas** (item 85): no menu **…** da fase; acima do limite, o contador fica laranja (alerta de acúmulo; nada é bloqueado). **Tirar o limite** na mesma janela.
- **Estado vazio:** "Você ainda não tem quadros…", com o botão de criar.

### 12.2a Tarefas: tabela e filtros (item 36)

- **Barra do topo igual à do Quadro** (item 64): no computador e no notebook, **Filtro**, os atalhos, **Condição** (ou **Editar filtro**), **Colunas** e **Exportar planilha** ficam na barra do topo, à esquerda de Quadro / Tabela, nos mesmos lugares e com os mesmos nomes do Quadro; a chave Quadro / Tabela não muda de posição ao trocar de visão. Até 1.440 pixels de largura, Colunas e Exportar planilha mostram só o ícone (o nome aparece ao passar o mouse). Acima da tabela, só as etiquetas com ×, quando há filtro. No celular, os botões ficam acima da tabela, como no Quadro.
- Mostra numa tabela as tarefas **da própria pessoa** de todos os quadros e da caixa de entrada (as mesmas que ela vê nos quadros e na caixa de entrada; nunca de outra pessoa). Arquivadas só com a condição “Arquivada · é · Sim”; as apagadas pelo “Desfazer” da criação (item 30) nunca aparecem.
- **Colunas padrão:** Código (o número #12, item 37), Tarefa (com uma bolinha da cor do cartão, item 38), Quadro · Fase (ou “Caixa de entrada”), Prazo (vermelho quando atrasado), Situação (Aberta, Concluída, Arquivada), Delegação (“Delegada para X”, com “aguarda seu ciente” quando for o caso, “Recebida de X” ou “Transferida por X”), Checklist e Criada em. Opcionais pelo botão **Colunas**: Concluída em, Arquivada em, Privada, Origem e Descrição. A escolha fica no navegador.
- Clicar no título da coluna ordena (outro clique inverte); clicar na linha abre a tarefa. Mostra 100 por vez, com **Carregar mais**.
- **Filtro por condições** (como no Pipedrive): cada condição é campo + operador + valor. Dois blocos: **Todas estas condições** (E) e **Qualquer uma destas condições** (OU); bloco vazio não conta. Campos: Título, Descrição, Código, Quadro, Fase, Situação, Prazo, Criada em, Concluída em, Delegada para, Recebida de, Privada, Arquivada, Origem e Cor (item 38). Código aceita 12 ou #12 (e os códigos antigos ST-/NT-). Operadores: texto (contém, não contém, é, está vazio, não está vazio); quadro, fase, situação e origem (é, não é); data (antes de, depois de, é, entre, nos últimos N dias, nos próximos N dias, está vazio, não está vazio, com “Hoje” como valor, que é o dia em Brasília); pessoa (é, não é, é alguém, é ninguém); privada e arquivada (sim ou não); cor (é, não é, com alguma cor, sem cor).
- As condições em uso aparecem como etiquetas acima da tabela; o × tira a condição na hora.
- **Um filtro só para Tabela e Quadro** (item 47): o filtro escolhido e os atalhos continuam ligados ao trocar de visão.
- **Atalhos de delegadas** (item 47): ao lado do botão Filtro, **Delegadas para mim** (tarefas recebidas por delegação; aparece para quem tem superior) e **Delegadas por mim** (tarefas que a pessoa delegou e ainda não receberam o ciente; aparece para quem tem subordinados). Um clique liga, outro desliga; aparecem também como etiqueta com ×. Somam-se ao filtro escolhido (E); com os dois ligados, vale qualquer um (OU). Ficam guardados no navegador, separados do filtro salvo.
- **Filtros prontos:** Todas as abertas, Atrasadas, Vencem nos próximos 7 dias, Delegadas por mim em aberto, Concluídas nos últimos 30 dias. **Filtros salvos** com nome (até 50 por pessoa), visíveis só para quem os criou; podem ser editados e excluídos. O último filtro usado fica guardado no navegador.
- **Exportar planilha:** CSV com separador “;” (abre direto no Excel em português), com as colunas e o filtro da tela, até 5.000 tarefas.
- O servidor só aceita campos e operadores da lista; os valores sempre entram como parâmetros da consulta.

### 12.3 Caixa de entrada

- Lista com ícone, título, código, origem ("Delegada por…" ou "Transferida por…"), prazo sugerido e observação.
- Ações em cada linha (item 50): **Aceitar** (escolher quadro e fase; desde o item 57, depois da primeira vez, um clique repete o último quadro e fase usados, guardados no navegador, e a setinha **Aceitar em…** abre a escolha), **Delegar** (para quem tem equipe e se a tarefa não está marcada como “não pode ser redelegada”; RN-24a), **Descartar** (só tarefa própria; RN-24b) e **Devolver** (só delegações, com justificativa obrigatória).
- **Várias de uma vez** (item 50): caixinha em cada tarefa que pode ser descartada, **Selecionar todas**, **Selecionar de…** (agrupa pela origem: a pessoa que transferiu, “Capturada da web”, “Capturada do e-mail”) e **Descartar selecionadas**, sem confirmação desde o item 58. O aviso de descarte traz **Desfazer**.
- **Estado vazio:** "Nada novo por aqui…".

### 12.3a Arquivadas (item 35)

- Lista as tarefas arquivadas **pela própria pessoa**, da mais recente para a mais antiga, 50 por vez com **Carregar mais**: código, título, quadro e fase de onde saiu, data de conclusão e data de arquivamento.
- Item 50: as tarefas **descartadas** da caixa de entrada aparecem com a etiqueta cinza **“Descartada”** e “Caixa de entrada” no lugar do quadro; **Desarquivar** as devolve à caixa de entrada.
- No topo, **Quadros arquivados** (item 42): nome, cor, data e quantas tarefas arquivadas o quadro tem, com o botão **Desarquivar** (o quadro volta como a última aba). Na lista de tarefas, a de um quadro arquivado mostra “(quadro arquivado)”; desarquivá-la leva a tarefa para a primeira fase do primeiro quadro.
- Entram: as tarefas **próprias** que ela arquivou (botão **Desarquivar** na linha, com **Desfazer** no aviso; volta à mesma fase e posição, ou à primeira fase do quadro se a fase foi arquivada) e as tarefas que ela **delegou e em que deu o ciente**, marcadas **“Delegada para X”**, só para consulta (o ciente não se desfaz; o quadro do subordinado não aparece).
- Não entram: tarefas recebidas por delegação (quem arquivou foi o superior), delegações canceladas e as tarefas apagadas pelo “Desfazer” da criação (item 30).
- **Pesquisa** pelo número (12 ou #12; na delegada, o número do cartão de quem delegou), pelo código antigo (ST-, NT-) ou por texto do título e da descrição.

### 12.4 Cartão (tarefa aberta)

- **Linha de cima** (item 79): com quem está, **Criada por [nome] em dd/mm/aaaa** (quem criou a tarefa de origem, subindo pelas delegações) e, numa tarefa recebida, **Delegada por [nome] em dd/mm/aaaa** (quem delegou por último; na redelegada, a data da redelegação). Quem estava antes e devolveu não aparece.
- **Seguidores** (item 81, 11.2a).
- Título editável, número (#12), status **com texto**, botão **Cor** (item 38: 7 cores + Sem cor, sem vermelho desde o item 127, que também põe a mesma escolha no **⋯** do cartão; cartão que já era vermelho aparece e é exportado como laranja; o cartão fica todo dessa cor no quadro, em tom sólido médio com texto escuro no tema claro e branco no escuro, item 40; só o dono vê e muda, não entra no log) e prazo, com **Hora (opcional)** abaixo da data (item 128: com hora, a tarefa de hoje atrasa quando a hora passa; mudar a data mantém a hora, tirar a data tira a hora; ao delegar com a mesma data, a hora vai junto).
- Descrição.
- Prazo. Quando é uma delegação, mostra também o prazo sugerido original.
- **Prioridade** (item 85, RN-05c): “[N] de [total]” na fase em que a tarefa está; digitar outra posição e teclar Enter muda o quadro e fica no log. Só para quem tem a tarefa e só no quadro.
- Checklist, com progresso.
- Mover para outra fase.
- Privacidade, só em tarefa própria que não tem nem teve delegação (item 43).
- **Não pode ser redelegada** (item 41): quem recebeu vê o aviso “[delegador] pediu que você mesmo faça esta tarefa” e não vê **Delegar**; quem delegou tem a caixinha para ligar ou desligar a marca no bloco “Delegada para” (ou ao abrir a tarefa delegada).
- Bloco **Desdobramento**: "Delegada para X #3 (status)" ou "Desdobramento da tarefa #7 de Carlos". No bloco “Delegada para”, quem delegou tem **Cancelar delegação** enquanto ela aguarda aceite, está em andamento ou foi devolvida (item 48), com a mesma confirmação e **Desfazer** no aviso.
- Comentários.
- **Log:** só para administrador, CEO e diretores.
- **Ações do detentor:** Concluir ou Desfazer, Delegar (se tiver subordinados e não houver delegação ativa), Transferir e Devolver ao delegador (se for delegação em andamento).
- **Ações do delegador** (ao abrir uma tarefa que delegou): Dar ciente, Reabrir (com comentário), Redelegar, Cancelar.

### 12.5 Tarefas delegadas

Visual de referência: a amostra aprovada.

- **Precisam da sua ação:** uma linha por tarefa aguardando ciente ou devolvida. Mostra ícone, título, justificativa (se devolvida), pessoa, código, prazo e as ações (Dar ciente e Reabrir, ou Redelegar e Cancelar).
- **Equipe:** um grupo por subordinado direto, expansível. O cabeçalho do grupo tem avatar, nome, cargo e os contadores **abertas · atrasadas · aguardando ciente · devolvidas · próprias**.
  - Contador zerado aparece apagado.
  - "Atrasadas" em vermelho.
  - "Aguardando ciente" e "devolvidas" em âmbar.
- **Linhas das tarefas:** ícone de status, título, código, prazo, ícone "delegada para" e ações quando cabem. As colunas têm largura fixa para alinhar entre as linhas.
- **Rodapé de cada grupo:** "Para delegar a X, abra um cartão seu e use Delegar."
- Opção de mostrar arquivadas e canceladas.

### 12.6 Avisos

- Lista cronológica, com os não lidos destacados e link para a tarefa. Abrir a tela marca os avisos como lidos.

### 12.7 Pessoas (administrador)

- Tabela: pessoa, e-mail, cargo, superior direto, número de subordinados, situação (ativa ou inativa).
- Ações: **Novo usuário**, **Editar dados** (nome, e-mail, cargo exibido, administrador e superior direto; ninguém tira o próprio acesso de administrador), **Reenviar convite**, **Desativar** (janela de pendências com o sucessor, RN-43) ou **Reativar**.
- Caixinha **Esconder inativas** acima da tabela (só aparece quando há pessoa inativa); a escolha fica gravada na conta de cada administrador (item 66).
- Abas **Lista** (a tabela) e **Organograma** (item 95, só no computador; no celular fica só a lista): árvore montada pelo superior direto, CEO no topo, funcionários de cada gestor empilhados; clicar na pessoa abre **Editar dados**; **−** recolhe o ramo (**+ N**); inativas seguem **Esconder inativas**; administradores sem nível em **Fora da hierarquia**. Usa a mesma lista de `/api/admin/users`, sem rota nova.
- O campo **Superior direto** mostra o cargo entre parênteses depois de cada nome (item 32), porque a lista mistura níveis.
- Ao trocar o superior direto, a janela avisa antes de salvar que as delegações em aberto passam ao novo superior e, depois, informa quantas foram movidas. Nome, cargo e superior são salvos juntos: ou tudo, ou nada.

### 12.8 Login

- E-mail e senha, "Esqueci minha senha" e a tela de definir senha (acessada pelo link do convite). Todo campo de senha tem um botão de olho para mostrar ou ocultar o que foi digitado; começa sempre oculto.

### 12.9 Tela inicial

Item 58: todos na hierarquia abrem em **Tarefas**; o administrador fora da hierarquia abre em **Pessoas**.

---

## 13. Diretrizes de interface

A base é a **amostra visual aprovada**.

### 13.1 Princípios

1. **É uma ferramenta de trabalho, não um site.** A interface é densa, com linhas baixas (cerca de 36 a 40px), separadas por fios finos. Não há caixas com sombra em volta de cada bloco.
2. **Cor só onde pede ação.** A base é neutra, em cinza.
   - **Vermelho:** atrasado.
   - **Âmbar:** precisa da sua ação (aguardando ciente, devolvida).
   - **Cor de destaque** (verde-petróleo): só o botão principal e o item ativo.
   - **Exceções escolhidas pela pessoa:** a cor do quadro (item 12), o fundo da área de trabalho (item 24) e a **cor de um cartão** (item 38), com versão para o tema escuro. O quadro e o fundo usam tons suaves; o cartão usa tons **sólidos médios** (item 40), com texto escuro no tema claro e branco no escuro (contraste entre 5,7 e 11,9). Os sinais de atrasado e de ação continuam por cima: no cartão colorido, o prazo atrasado, o “hoje” e o ícone de ação viram uma etiqueta com fundo próprio.
3. **Status por ícone, com dica** ao passar o mouse ou tocar, em vez de texto longo. Dentro do cartão aberto o status aparece com texto. O botão **Legenda** explica todos os ícones.
4. **O título da tarefa tem prioridade.** O tamanho e o peso são os mesmos em todo lugar. Nas listas, ocupa uma linha com reticências. No quadro, até 2 linhas. O nome completo aparece na dica (no quadro, no balão do item 61). Nada ao lado dele o encolhe: o que encolhe primeiro são a justificativa e a observação.
5. **Uma só família de fonte** (Geist, com fontes do sistema como alternativa), com dois pesos. Código e datas usam a variante monoespaçada, alinhados em coluna.
6. **Avatares neutros:** iniciais centralizadas em círculo cinza. Precisam ficar centralizadas em qualquer tamanho de texto e tema. Esse ponto foi uma pendência de bug no protótipo e deve ser verificado.
7. **Tamanho do texto ajustável** (A− / A+): 6 níveis (12, 13, 14, 15, 16 e 18 px), com 14 como padrão. A escolha fica lembrada no navegador. Tudo escala junto: ícones, avatares e larguras de coluna.
8. **Tema claro e escuro** automáticos, seguindo o sistema. Os dois recebem o mesmo cuidado.
9. **Celular:** a interface funciona a partir de 360px de largura, sem rolagem horizontal da página. As colunas do quadro rolam dentro da própria área.

### 13.2 Tokens de referência (tema claro)

| Token | Valor | Uso |
|---|---|---|
| `--bg` | `#FFFFFF` | fundo do conteúdo |
| `--side` | `#F7F7F5` | menu lateral |
| `--fg` | `#1B1D1F` | texto |
| `--muted` | `#6B7075` | texto secundário |
| `--faint` | `#9EA3A8` | ícones e códigos |
| `--line` | `#ECECE9` | fios divisórios |
| `--accent` | `#2F6F68` | botão principal, item ativo |
| `--late` | `#C4372A` | atrasado |
| `--attn` | `#A86A12` | precisa de ação |

O tema escuro tem equivalentes definidos na amostra.

### 13.3 Ícones

| Ícone | Significado |
|---|---|
| relógio | Em andamento |
| caixa de entrada | Aguardando aceite |
| ampulheta (âmbar) | Concluída, aguardando ciente |
| seta de retorno (âmbar) | Devolvida |
| seta circular | Reaberta |
| arquivo | Arquivada (ciente dado) |
| x em círculo | Cancelada |
| etiqueta roxa “De Ana” (seta entrando) | Delegada por alguém acima (no cartão do quadro) |
| etiqueta verde-azulada “Para João” (seta saindo) | Delegada para um subordinado (no cartão do quadro) |
| cadeado | Privada |
| triângulo (vermelho) | Atrasada (junto do prazo) |

### 13.4 Acessibilidade

- Contraste mínimo WCAG AA nos dois temas.
- Todos os ícones têm `aria-label` e dica acessível também pelo teclado (foco).
- Navegação completa pelo teclado, com foco visível.
- Respeita "reduzir movimento" do sistema.

---

## 14. Modelo de dados

PostgreSQL. As chaves são UUID, exceto a sequência do código da tarefa.

### 14.1 Tabelas

**`users`**
| Campo | Tipo | Notas |
|---|---|---|
| id | uuid PK | |
| name | text | |
| email | citext único | |
| password_hash | text null | nulo até definir a senha |
| level | smallint | 0 CEO, 1 Diretor, 2 Gestor, 3 Funcionário |
| role_title | text | cargo exibido |
| manager_id | uuid FK users null | nulo só para o CEO |
| is_admin | boolean | |
| active | boolean | |
| created_at, updated_at | timestamptz | |

Restrição: `manager.level = level - 1`, validada na aplicação e em trigger.

**`manager_changes`**: id, user_id, from_manager_id, to_manager_id, admin_id, moved_open_delegations (int), created_at.

**`boards`**: id, owner_id, name, position, archived_at, created_at.

**`lists`** (fases): id, board_id, name, position (float8), archived_at.

**`cards`**
| Campo | Tipo | Notas |
|---|---|---|
| id | uuid PK | |
| seq | bigint único | da sequência `card_code_seq` |
| code | text gerado | `'ST-' \|\| lpad(seq::text, 6, '0')`. Código interno: links e códigos antigos |
| num | int | item 37: número no quadro (ou na caixa de entrada), dado pelo gatilho `cards_num` a partir de `boards.next_num` / `users.inbox_next_num` |
| color | text null | item 38: cor do cartão (mesmos nomes da paleta do quadro, tons sólidos médios no cartão, item 40); só o dono muda |
| owner_id | uuid FK users | detentor |
| list_id | uuid FK lists null | nulo = na caixa de entrada |
| position | float8 | |
| title | varchar(200) | |
| description | text | |
| due_date | date null | |
| due_time | time null | item 128: hora opcional do prazo; só vale com due_date |
| is_private | boolean | proibido `true` quando há delegação recebida |
| completed_at | timestamptz null | |
| archived_at | timestamptz null | |
| transferred_from_id | uuid null | |
| parent_card_id | uuid FK cards null | origem da delegação |
| created_by | uuid | |
| created_at, updated_at | timestamptz | |
| search | tsvector | título e descrição, com índice GIN (busca, configuração `portuguese`) |

**`delegations`**
| Campo | Tipo | Notas |
|---|---|---|
| id | uuid PK | |
| card_id | uuid FK cards único | cartão do subordinado |
| parent_card_id | uuid FK cards null | cartão do delegador |
| delegator_id | uuid FK users | muda na transferência de gestão |
| status | enum | `PENDING_ACCEPT`, `IN_PROGRESS`, `AWAITING_ACK`, `DECLINED`, `ACKED`, `CANCELED` |
| reopened | boolean | |
| decline_reason | text null | |
| no_pass | boolean | item 41: não pode ser redelegada |
| suggested_due | date null | prazo original |
| created_at, updated_at, acked_at, canceled_at | timestamptz | |

**`checklist_items`**: id, card_id, text, done, position, created_at, updated_at.

**`comments`**: id, card_id, author_id, body, created_at. Sem edição nem exclusão.

**`card_events`** (log)
| Campo | Tipo | Notas |
|---|---|---|
| id | bigserial PK | |
| card_id | uuid | |
| actor_id | uuid null | nulo = sistema |
| type | text | por exemplo `title_changed`, `delegated`, `acked` |
| before | jsonb null | |
| after | jsonb null | |
| created_at | timestamptz | |

Triggers bloqueiam `UPDATE` e `DELETE` nessa tabela.

**`notifications`**: id, user_id, card_id null, type, payload jsonb, read_at, popped_at (item 80: já apareceu como balão), email_status (`pending`, `sent`, `failed`), email_attempts, created_at.

**`card_followers`** (item 81): card_id, email (`@nerus.com.br`), added_by, token (link “parar de seguir”), last_event_id (último registro do log já enviado), created_at.

**`sessions` / `password_tokens`**: tokens de sessão e de definição de senha, com expiração.

**`saved_filters`** (item 36): id, owner_id, name (até 80), filter jsonb (`{all: [...], any: [...]}`, cada condição `{field, op, value}`), created_at, updated_at. Só a dona ou o dono vê e altera.

### 14.2 Índices principais

- `cards(owner_id, archived_at)`
- `delegations(delegator_id, status)`
- `cards(list_id, position)`
- `card_events(card_id, created_at)`
- `notifications(user_id, read_at)`
- GIN em `cards.search`

---

## 15. API

REST com JSON, sob `/api`. A autenticação usa cookie httpOnly de sessão. Todas as rotas verificam no servidor a hierarquia e a posse da tarefa.

| Método e rota | Descrição |
|---|---|
| `POST /auth/login` · `POST /auth/logout` · `POST /auth/password/forgot` · `POST /auth/password/set` | autenticação |
| `GET /me` · `PATCH /me/prefs` `{workspaceBg?, emailDigest?, emailDue?}` | usuário logado, subordinados diretos, contadores do menu; preferências da própria pessoa (fundo, e-mails do item 46) |
| `GET/POST /boards` · `PATCH /boards/:id` | quadros |
| `POST /boards/:id/archive` · `POST /boards/:id/unarchive` `{back?}` · `GET /boards/archived` | arquivar quadro vazio e desarquivar (item 42) |
| `POST /boards/:id/lists` · `PATCH /lists/:id` `{name?, position?, collapsed?, cardLimit?}` · `POST /lists/:id/archive` | fases (archive retorna 409 se não estiver vazia); item 85: recolhida e limite de tarefas (`null` tira) |
| `POST /cards` · `GET/PATCH /cards/:id` · `POST /cards/:id/move` | tarefas |
| `GET /cards/by-code/:code` | abrir pelo código |
| `POST /cards/:id/complete` · `POST /cards/:id/uncomplete` | concluir e desfazer |
| `POST/PATCH/DELETE /cards/:id/checklist[/:itemId]` | checklist |
| `GET/POST /cards/:id/comments` | comentários |
| `PATCH/DELETE /cards/:id/comments/:commentId`, `POST /cards/:id/comments/:commentId/done` | editar, excluir e concluir comentário (item 124) |
| `POST /cards/:id/delegate` | delegar `{toUserId, suggestedDue?, note?, noPass?}` |
| `GET /inbox` · `POST /cards/:id/accept` `{listId}` · `POST /cards/:id/decline` `{reason}` | caixa de entrada |
| `POST /cards/:id/accept-delegate` `{listId, toUserId, suggestedDue?, note?, noPass?}` · `POST /inbox/discard` `{ids}` · `POST /inbox/restore` `{ids}` | item 50: delegar direto da caixa e descartar (com desfazer) |
| `POST /cards/:id/discard` | item 82: descartar a tarefa própria e aberta (do quadro ou da caixa); desfaz-se com `POST /cards/:id/unarchive` |
| `POST /cards/:id/priority` `{rank}` · `POST /cards/bulk` `{action, ids \| items, …}` | item 85: prioridade (posição na fase, 1 = topo, fica no log) e ações em massa da fase expandida: `complete`, `uncomplete`, `archive`, `unarchive`, `discard` `{ids}`; `move` `{ids, listId, place: top\|end}`; `place` `{items: [{id, listId, position}]}` (desfazer e aplicar ordem); `due` `{items: [{id, dueDate}]}`; `color` `{items: [{id, color}]}`. Responde `{done, skipped: [{id, title, reason}]}`; até 1.000 tarefas |
| `POST /delegations/:id/ack` · `POST /delegations/:id/reopen` `{comment}` · `POST /delegations/:id/cancel` · `POST /delegations/:id/redelegate` `{toUserId, suggestedDue?, noPass?}` · `POST /delegations/:id/no-pass` `{noPass}` · `POST /delegations/:id/undo-cancel` (item 48) | ações do delegador |
| `POST /cards/:id/transfer` `{toUserId}` | transferir |
| `GET /delegations?scope=mine` | dados da tela Tarefas delegadas (agrupados por subordinado, com contadores) |
| `GET /cards/:id/events` | log (admin, CEO e diretor) |
| `GET /search?q=` | busca por texto ou código |
| `GET /archived?q=&offset=` | tela Arquivadas (item 35) |
| `GET /table?filter=&sort=&dir=&offset=&limit=` · `GET /table/options` | tabela com filtro por condições (item 36); o filtro aceita `quick: {toMe, byMe}` (item 47) |
| `GET /boards/:id/match?filter=` | quais tarefas do quadro (só do dono) atendem ao filtro: `{ids, ignored}` (item 47) |
| `GET/POST /filters` · `PATCH/DELETE /filters/:id` | filtros salvos da tabela (só os da própria pessoa) |
| `GET /notifications` · `POST /notifications/read` | avisos |
| `POST /notifications/popped` `{ids, read?}` | item 80: balões que já apareceram (com `read`, também lidos); `GET /me` traz `fresh` |
| `POST /cards/:id/followers` `{email}` · `POST /cards/:id/followers/remove` `{email}` · `GET`/`POST /seguir/sair` | seguidores (item 81); `GET /cards/:id` traz `followers` e `origin` (item 79) |
| `GET/POST/PATCH /admin/users` · `POST /admin/users/:id/transfer-management` · `POST /admin/users/:id/active` `{active}` | administração |
| `GET /admin/users/:id/deactivation` · `POST /admin/users/:id/deactivate` `{successorId?}` | pendências e desativação com sucessor (item 44) |
| `GET /substitution?userId=` · `POST /substitution` `{userId?, substituteId, shareCommon, startsOn?, endsOn?}` · `POST /substitution/end` `{userId?}` · `GET /admin/substitutions` | substituição em férias (item 72; agendada e quadro da administração, item 76): da própria pessoa ou, com `userId`, pela administração. Com o cabeçalho `X-SyncTasks-Como: <id da pessoa>`, o substituto age por ela, só nas rotas de tarefas (RN-57; as demais respondem 403) |

**Erros:** 401 (não autenticado), 403 (sem permissão), 404 (não existe ou não visível; não revela que a tarefa existe), 409 (transição inválida ou fase não vazia), 422 (validação).

---

## 16. Requisitos não funcionais

| Tema | Requisito |
|---|---|
| **Segurança** | Senhas com scrypt (custo N=16384; tão seguro quanto Argon2id para este uso). Cabeçalhos de segurança do navegador (CSP, X-Frame-Options, HSTS). Cookies `httpOnly`, `Secure`, `SameSite=Lax`. Proteção CSRF. Limite de tentativas de login. Autorização sempre no servidor. HTTPS obrigatório. |
| **Privacidade (LGPD)** | Dados mínimos (nome, e-mail, cargo). Tarefas privadas invisíveis a superiores. Exportação e anonimização de dados de quem sai, sem quebrar o log (o autor vira "Usuário removido"). Item 118: em Pessoas, para quem já está inativo, **Baixar dados (JSON)** (`GET /admin/users/:id/export`) e **Anonimizar** (`POST /admin/users/:id/anonymize`, sem volta): nome, e-mail, senha, acessos, filtros, avisos e e-mails pendentes saem; as privadas perdem título, descrição e checklist (comentários e log são imutáveis, RN-50, e continuam); a pessoa não pode ser reativada. |
| **Integridade** | Log imutável (RN-50). Transições validadas por máquina de estados. Operações compostas em transação. |
| **Desempenho** | Telas principais em menos de 1 s com 100 usuários e 1 milhão de tarefas. Busca em menos de 500 ms. |
| **Disponibilidade** | Horário comercial como prioridade. Recuperação do próprio Render (dias conforme o plano) e cópia semanal fora do Render, trancada com senha, guardada por 90 dias e com a restauração testada a cada cópia (item 97). |
| **PWA** | Instalável no Android e iOS, com ícone e nome. O app abre offline em modo somente leitura da última carga. As ações exigem conexão. |
| **Compatibilidade** | Chrome, Edge, Safari e Firefox atuais. Celular a partir de 360px. |
| **Idioma e fuso** | Português do Brasil. Datas em `America/Sao_Paulo`. |
| **Observabilidade** | Logs estruturados no servidor. Erros inesperados e e-mails que falharam vão para um aviso diário aos administradores e para a tela Configurações (item 100). Faxina diária do que não se usa mais (item 101). |
| **Acessibilidade** | WCAG 2.1 AA (seção 13.4). |

---

## 17. Arquitetura, hospedagem e custos

### 17.1 Stack

- **Front-end:** React, Vite e TypeScript, com TanStack Query, `@dnd-kit` (arrastar), Tailwind e `vite-plugin-pwa`.
- **Back-end:** Node, TypeScript e Fastify, com Prisma, Zod e Nodemailer (SMTP do Google Workspace), mais uma fila de e-mails simples no próprio banco.
- **Banco:** PostgreSQL 16.
- **Empacotamento:** um único contêiner Docker. A API serve o front já compilado, o que deixa o app portável para qualquer hospedagem.
- **Repositório:** monorepo (`apps/api`, `apps/web`), com `docker-compose` para desenvolvimento (Postgres e Mailpit para testar e-mails).

### 17.2 Hospedagem

- **Render ou Railway:** app e PostgreSQL gerenciado, com deploy a cada push e HTTPS incluso.
- **E-mail:** Google Workspace da Nerus, por SMTP com uma conta dedicada. O envio fica num módulo isolado: se o host bloquear SMTP, troca-se pela API do Gmail sem afetar o resto.
- **Domínio:** subdomínio da Nerus, por exemplo `tarefas.<domínio>`.

### 17.3 Custo mensal estimado

| Item | Estimativa |
|---|---|
| App (hospedagem) | US$ 7 a 25 |
| PostgreSQL gerenciado com backup | US$ 7 a 20 |
| E-mail (Google Workspace existente) | sem custo extra |
| Domínio | subdomínio existente: sem custo |
| **Total** | **≈ US$ 15 a 50 por mês** |

Os valores devem ser confirmados no momento da contratação.

---

## 18. Plano de entrega

| Etapa | Entregas |
|---|---|
| 1. Base | Monorepo, Docker, banco e migrações, dados de exemplo (CEO, diretor, gestores, funcionários) |
| 2. Pessoas e acesso | Login, definir senha, administração de pessoas, hierarquia, transferência de gestão |
| 3. Quadros | Quadros, fases (criar, renomear, reordenar, arquivar vazia), tarefas, checklist, comentários, código, arrastar |
| 4. Delegação | Máquina de estados completa, caixa de entrada, transferência, cadeia de cartões ligados |
| 5. Log e busca | Log imutável, tela de log (admin, CEO, diretor), busca por texto e código |
| 6. Avisos | Avisos no app, fila de e-mails, modelos de e-mail |
| 7. Tarefas delegadas | Tela principal do superior, com contadores |
| 8. Acabamento | Visual final (seção 13), A− / A+, temas, PWA, celular, acessibilidade |
| 9. Publicação | Hospedagem, domínio, e-mail de produção, backup, piloto com um time |

Cada etapa termina com testes automáticos passando e uma demonstração.

---

## 19. Critérios de aceite

Os testes automáticos da API e o roteiro manual devem comprovar:

1. Só o superior direto delega, e para um subordinado direto. Tentativas de pular nível ou delegar para cima retornam 403.
2. Delegar cria um cartão novo, com código próprio, ligado ao de origem.
3. Devolver sem justificativa retorna 422. Com justificativa, a tarefa aparece como Devolvida ao delegador.
4. Concluir leva a "aguardando ciente". O ciente arquiva e avisa. Reabrir exige comentário.
5. Redelegar mantém o código. Cancelar arquiva e libera o cartão de origem.
6. Transferir respeita os destinos permitidos. Numa tarefa delegada, o delegador continua acompanhando.
7. Transferir gestão move todas as delegações em aberto e preserva o histórico com o antigo superior.
8. O superior nunca vê quadros de outra pessoa, tarefas privadas, nem delegações feitas por outros.
9. O log registra todos os eventos da seção 10. Tentativas de alterar ou apagar o log falham no banco.
10. Só administrador, CEO e diretores acessam o log.
11. Arquivar uma fase com tarefas retorna 409.
12. Os códigos são únicos, nunca reutilizados, com no mínimo 6 dígitos, e passam de 999.999 sem erro.
13. A busca encontra por código e por texto, só dentro do que o usuário pode ver.
14. Cada evento da seção 11 gera aviso no app e e-mail com o código no assunto.
15. Roteiro ponta a ponta: o diretor delega ao gestor, o gestor repassa ao funcionário, o funcionário conclui, o gestor dá ciente e conclui, e o diretor dá ciente. Os e-mails são conferidos a cada passo.
16. A interface atende à seção 13 nos dois temas, em 3 tamanhos de texto e a 360px de largura. Os avatares ficam com as iniciais centralizadas.

---

## 20. Questões em aberto

> Para a primeira versão foram adotadas respostas provisórias para todas as questões abaixo. Elas estão listadas no README, em "Decisões provisórias", e podem ser revistas a qualquer momento.

| # | Questão | Impacto |
|---|---|---|
| Q1 | O **diretor** vê o log de qualquer tarefa da empresa ou só das tarefas da própria diretoria? E o **CEO**, de todas? | permissões e consultas |
| Q2 | Como CEO e diretor chegam ao log de tarefas que não delegaram: só pelo código, ou com uma tela de consulta de logs? | nova tela |
| Q3 | O log de **tarefas privadas** fica visível para administrador, CEO e diretores? | privacidade |
| Q4 | Na cadeia de delegação, o log do cartão de cima mostra os eventos do cartão de baixo, ou cada cartão tem o seu? | exibição do log |
| Q5 | Edições de título e descrição guardam o texto antigo e o novo, ou só registram que houve edição? Esta especificação assume **antigo e novo**. | volume do log |
| Q6 | **Tela inicial:** todos abrem em Meus quadros, ou quem tem subordinados abre em Tarefas delegadas? | navegação |
| Q7 | Quem pode **editar o checklist** de uma tarefa delegada: só o detentor (como assumido aqui) ou também o delegador? | permissões |
| Q8 | Os contadores **próprias** devem incluir tarefas concluídas não arquivadas? Esta especificação assume **só abertas**. | contadores |

---

## 20a. Painel e captura da web (terceira rodada)

### Painel (quem tem subordinados)

Usa só as tarefas que a pessoa delegou, com a mesma visibilidade de Tarefas delegadas (RN-34).

- **Resumo:** em aberto (aguardando aceite ou em andamento), atrasadas, aguardando seu ciente e devolvidas.
- **Carga por pessoa:** barra empilhada por subordinado direto: no prazo ou sem prazo (cinza), vence em até 7 dias (âmbar), atrasadas (vermelho), com legenda e dica ao passar o mouse; ao lado, o total aberto e as tarefas próprias (RN-35).
- **Próximos 14 dias:** tarefas em aberto por dia de vencimento, com as atrasadas no topo.
- **Paradas:** sem aceite há mais de 2 dias, sem movimento (nenhum evento no log) há mais de 7 dias e aguardando ciente há mais de 2 dias.
- Cada número ou barra abre Tarefas delegadas com filtro (`#/delegadas?filtro=abertas|atrasadas|semana|noprazo|ciente|devolvidas&pessoa=<id>`).
- Fora por enquanto: indicador de entregas no prazo e visão da cadeia inteira para diretor e CEO.

### Capturar da web

- **Favorito “+ SyncTasks”** (bookmarklet): abre uma janela pequena do app com o título, o endereço e o texto selecionado da página atual. A pessoa confere o título e salva.
- **Android:** o PWA instalado aparece no **Compartilhar** (`share_target`, `GET /compartilhar`, que redireciona para a mesma tela de captura).
- A tarefa vai para a **caixa de entrada** de quem capturou (`cards.source = 'web'`), com o link e o trecho na descrição, e o log registra `captured`. Só aceita endereços `http://` ou `https://`.
- **E-mail do Gmail:** se a página é uma mensagem aberta no Gmail (`mail.google.com/...#<pasta>/<id>`), o título vira o assunto (sem “- nome@… - Gmail”), o link abre a mensagem e a origem é `email` (“capturada do e-mail”).
- Extensão do Chrome fica para depois, conforme o uso.

### Conector para assistentes de IA (item 65)

- O SyncTasks é um **servidor MCP remoto** (Model Context Protocol, transporte HTTP “streamable”, só pedido e resposta, sem SSE) em `POST /mcp`. Qualquer assistente compatível (Claude, Gemini CLI e outros) pode se ligar; a tela “Permitir” mostra o nome informado pelo assistente e o domínio do endereço de volta.
- **Autorização:** OAuth 2.1 com PKCE (S256) e cadastro dinâmico de cliente. Descoberta em `/.well-known/oauth-protected-resource[/mcp]` e `/.well-known/oauth-authorization-server`; `POST /oauth/register`; `GET /oauth/authorize` redireciona para a tela `#/conectar` do app (login antes, se preciso), que chama `GET /api/oauth/request` e `POST /api/oauth/decide`; `POST /oauth/token` (authorization_code e refresh_token). Endereço de volta só `https://` ou `http://localhost`/`127.0.0.1`. Código de uso único, 10 minutos. Chave de acesso de 1 hora e de renovação de 60 dias, as duas trocadas a cada renovação; o banco guarda só o hash (`oauth_clients`, `oauth_codes`, `oauth_grants`, migração 008).
- **Ferramentas:** `listar_quadros`; `criar_tarefas` (1 a 20, título, descrição, prazo AAAA-MM-DD, quadro e fase pelo nome, sem diferenciar maiúsculas e acentos; tudo ou nada; sem quadro vai para a caixa de entrada); `ver_tarefas` (abertas, atrasadas, hoje, próximos 7 dias ou caixa de entrada, com busca no título e quadro); `editar_tarefa` (item 125: muda título, descrição e/ou prazo de uma tarefa aberta da pessoa, indicada pelo número `#12` ou pelo link; se o número se repetir entre quadros, pede o quadro; prazo `""` tira o prazo; usa a mesma função do app, então grava no log e avisa quem delegou quando o prazo muda).
- **Consultas de gestor (item 130, só leitura):** `consultar_tarefas` (responsável por nome ou e-mail; situação abertas, atrasadas, concluídas ou todas; período de/até aplicado à criação, conclusão, prazo ou última alteração; busca no título; páginas de 50) traz em cada tarefa responsável, quadro e fase, prazo, situação, criada, concluída e última alteração (maior entre `cards.updated_at` e o último evento do log). `historico_atividades` (pessoa, ou “todas”; período, padrão últimos 7 dias; tipos criada, concluída, reaberta, delegada, fase, prazo e comentário; páginas de 50) lista as ações feitas pela pessoa, com data e hora de Brasília, a partir de `card_events`. **Quem:** gestores = CEO, diretores e gestores (nível 0 a 2) consultam **qualquer pessoa** da hierarquia; funcionários só a si mesmos. **Exceções pedidas às regras gerais:** pelo conector, o gestor vê o quadro e a fase das tarefas de outras pessoas e o histórico de ações (o log no app continua restrito a admin, CEO e diretores). **Continua valendo:** tarefa privada de outra pessoa nunca aparece, nem as ações nela (RN-08); tarefas apagadas pelo “Desfazer” ficam de fora; o link só vem nas tarefas da própria pessoa; nada pode ser alterado por essas ferramentas. Tudo em nome da pessoa que permitiu, pelas mesmas funções do app: só os quadros e as tarefas dela. Tarefas criadas assim têm `cards.source = 'assistente'` (“criada pelo assistente”, também no filtro Origem).
- **Meus dados:** mostra o endereço do conector (com Copiar) e os assistentes ligados, com data e último uso; **Desligar** corta na hora (`GET /api/me/assistants`, `DELETE /api/me/assistants/:id`). Pessoa desativada perde o acesso. Administrador fora da hierarquia não liga assistente (não tem quadros).

---

## 21. Fora do escopo e evoluções futuras

**Decidido que fica fora da v1:**
- Anexos e integração com o Google Drive
- Trabalho entre pessoas de linhas diferentes (outros times)
- Vários responsáveis por tarefa e quadros compartilhados
- Drill-down: superior ver delegações feitas por seus subordinados
- Indicador de performance e de carga (hoje a avaliação é só visual)
- Registro de horas
- Etiquetas, @menções, data de início, lembretes, copiar e modelos de tarefa, filtros avançados
- Visões de calendário, tabela e linha do tempo
- Automações e integrações (Slack, Calendar etc.)
- ~~Notificações push no celular~~ (feito no item 119: avisos no aparelho)
- Login com conta Google

**Candidatos para a v2**, conforme o uso real: indicador de carga por pessoa, drill-down na hierarquia, lembretes de prazo, anexos no Drive, login Google e relatórios de entrega no prazo.
