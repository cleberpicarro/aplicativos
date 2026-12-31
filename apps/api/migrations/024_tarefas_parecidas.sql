-- Item 132: tarefas parecidas (teste). Só acrescenta duas tabelas novas; nenhum dado existente muda.
-- similar_runs: cada busca (quem pediu, quantas tarefas, os pares achados e quanto custou no Claude).
-- similar_ignored: pares que a pessoa mandou ignorar, para não aparecerem de novo.

CREATE TABLE similar_runs (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES users(id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  compared      int NOT NULL DEFAULT 0,
  candidates    int NOT NULL DEFAULT 0,
  judged        int NOT NULL DEFAULT 0,
  pairs         jsonb NOT NULL DEFAULT '[]',
  input_tokens  int NOT NULL DEFAULT 0,
  output_tokens int NOT NULL DEFAULT 0,
  cost_usd      numeric(10, 5) NOT NULL DEFAULT 0,
  stopped       text
);
CREATE INDEX similar_runs_user ON similar_runs (user_id, created_at DESC);
CREATE INDEX similar_runs_month ON similar_runs (created_at);

CREATE TABLE similar_ignored (
  user_id    uuid NOT NULL REFERENCES users(id),
  card_a     uuid NOT NULL REFERENCES cards(id),
  card_b     uuid NOT NULL REFERENCES cards(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, card_a, card_b),
  CHECK (card_a < card_b)
);
