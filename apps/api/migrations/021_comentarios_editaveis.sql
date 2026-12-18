-- Item 124: comentários podem ser editados e excluídos pelo autor e marcados como concluídos.
-- Nada se apaga de verdade: o comentário excluído continua aqui (deleted_at) e o texto de antes vai para o log.
-- A trava do banco continua proibindo DELETE e mudança de autor, tarefa, data, tipo e "escrito por".

ALTER TABLE comments
  ADD COLUMN kind       text NOT NULL DEFAULT 'note' CHECK (kind IN ('note', 'reopen', 'returned')),
  ADD COLUMN edited_at  timestamptz,
  ADD COLUMN deleted_at timestamptz,
  ADD COLUMN deleted_by uuid REFERENCES users(id),
  ADD COLUMN done_at    timestamptz,
  ADD COLUMN done_by    uuid REFERENCES users(id);

-- Marca os comentários automáticos que já existem (só preenche a coluna nova; o texto não muda).
-- reopen = motivo do "Reabrir" (gravado na mesma transação do registro 'reopened' do log, mesmo horário).
-- returned = justificativa da devolução no "Retomar" (mesma transação do 'child_resumed').
ALTER TABLE comments DISABLE TRIGGER comments_immutable;
UPDATE comments cm SET kind = 'reopen'
 WHERE EXISTS (SELECT 1 FROM card_events e WHERE e.card_id = cm.card_id AND e.type = 'reopened' AND e.created_at = cm.created_at);
UPDATE comments cm SET kind = 'returned'
 WHERE cm.body LIKE 'Devolvida por %'
   AND EXISTS (SELECT 1 FROM card_events e WHERE e.card_id = cm.card_id AND e.type = 'child_resumed' AND e.created_at = cm.created_at);
ALTER TABLE comments ENABLE TRIGGER comments_immutable;

CREATE FUNCTION comments_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'comments: comentários não podem ser apagados (use deleted_at)';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.card_id IS DISTINCT FROM OLD.card_id OR NEW.author_id IS DISTINCT FROM OLD.author_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at OR NEW.via_user_id IS DISTINCT FROM OLD.via_user_id OR NEW.kind IS DISTINCT FROM OLD.kind THEN
    RAISE EXCEPTION 'comments: autor, tarefa, data e tipo do comentário não podem ser alterados';
  END IF;
  IF OLD.deleted_at IS NOT NULL AND (NEW.deleted_at IS NULL OR NEW.body IS DISTINCT FROM OLD.body) THEN
    RAISE EXCEPTION 'comments: comentário excluído não volta nem muda';
  END IF;
  RETURN NEW;
END
$$ LANGUAGE plpgsql;

DROP TRIGGER comments_immutable ON comments;
CREATE TRIGGER comments_guard BEFORE UPDATE OR DELETE ON comments
  FOR EACH ROW EXECUTE FUNCTION comments_guard();
