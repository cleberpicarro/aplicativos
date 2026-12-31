-- Item 130: histórico de atividades por pessoa e período no conector (historico_atividades).
CREATE INDEX IF NOT EXISTS card_events_actor ON card_events (actor_id, created_at);
