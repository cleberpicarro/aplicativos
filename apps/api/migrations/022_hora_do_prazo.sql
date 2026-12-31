-- Item 128: hora opcional do prazo. Só acrescenta uma coluna vazia; nenhum dado existente muda.
-- Sem data (due_date nula) a hora não vale (o app ignora e limpa ao tirar o prazo).
ALTER TABLE cards ADD COLUMN due_time time;
