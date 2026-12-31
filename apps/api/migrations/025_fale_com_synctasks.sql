-- Item 134: chat "Fale com o SyncTasks". Só acrescenta; nenhum dado existente muda.
-- A conversa NÃO é guardada: chat_usage tem só a contagem de perguntas e o custo, por pessoa e por dia,
-- para o limite diário de cada pessoa e o teto de gasto do mês.
-- app_settings.chat_all: a administração libera o chat para todos (desligado = só quem está na lista do Render).

CREATE TABLE chat_usage (
  user_id       uuid NOT NULL REFERENCES users(id),
  day           date NOT NULL,
  questions     int NOT NULL DEFAULT 0,
  input_tokens  int NOT NULL DEFAULT 0,
  output_tokens int NOT NULL DEFAULT 0,
  cost_usd      numeric(10, 5) NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, day)
);
CREATE INDEX chat_usage_day ON chat_usage (day);

ALTER TABLE app_settings ADD COLUMN chat_all boolean NOT NULL DEFAULT false;
