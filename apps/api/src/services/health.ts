import { config } from '../config.js';
import { one, many, type Db, type Pool } from '../lib/db.js';
import { forbidden } from '../lib/errors.js';
import type { Actor } from './actors.js';
import { queueEmail } from './notify.js';
import { logEvent } from './events.js';

/*
 * Item 100 (revisão geral, R5): alguém fica sabendo quando algo dá errado.
 * - Erro inesperado do servidor (resposta 500) fica guardado em app_problems.
 * - Uma vez por dia, a partir das 8h (Brasília), se houve erro, e-mail que falhou ou e-mail parado na fila,
 *   cada administrador recebe um e-mail com o resumo. Sem problema, nenhum e-mail.
 * - A tela Configurações mostra o mesmo resumo dos últimos 7 dias e deixa tentar de novo os e-mails que falharam.
 *
 * Item 101 (R8): faxina diária. Apaga só o que ninguém usa mais: logins vencidos, links de senha vencidos,
 * e-mails enviados há mais de 90 dias, avisos lidos há mais de 180 dias e problemas com mais de 90 dias.
 * Tarefas, comentários e o log das tarefas nunca são apagados.
 */

export const REPORT_FROM_HOUR = 8;
/** E-mail na fila há mais tempo que isso conta como "parado". */
const STUCK_MINUTES = 60;

/** Guarda um erro inesperado. Nunca derruba nada: se falhar, só fica no log. */
export async function recordError(pool: Pool, where: string, err: unknown): Promise<void> {
  const msg = err instanceof Error ? err.message : String(err);
  await pool.query(`INSERT INTO app_problems (detail) VALUES ($1)`, [`${where}: ${msg}`.slice(0, 500)]);
}

export interface HealthSummary {
  errors: number;
  errorSamples: { detail: string; count: number; last: string }[];
  failedMail: number;
  failedSamples: { id: string; to: string; subject: string; error: string | null; at: string }[];
  stuckMail: number;
  /** Item 122: delegações fora de sincronia agora (não depende do período). */
  syncIssues: number;
  syncSamples: { kind: 'estado' | 'neta'; text: string }[];
}

/**
 * Item 122: conferência das delegações. Procura, nos dados de agora:
 * - "estado": a situação da delegação não bate com a tarefa (ex.: "em andamento" mas fora do quadro);
 * - "neta": delegação repassada para baixo ainda em aberto, mas a tarefa do meio já saiu de quem a repassou
 *   (cancelada, devolvida, concluída ou arquivada). Quando o acompanhamento passou a outra pessoa de propósito
 *   (desativação com sucessor, troca de superior), não conta. As regras do item 122 impedem casos novos; as netas
 *   anteriores à correção (24/11/2026, 20h) ficam de fora porque o Cleber decidiu que seguem como estão (ex.: #6 com o Marcelo Jr.).
 */
export const NETA_DESDE = '2026-11-24T20:00:00-03:00';
export async function syncCheck(db: Db): Promise<{ syncIssues: number; syncSamples: HealthSummary['syncSamples'] }> {
  const rows = await many(
    db,
    `SELECT 'estado' AS kind, u.name AS who, c.num, c.title, d.status, NULL::text AS other
       FROM delegations d JOIN cards c ON c.id = d.card_id JOIN users u ON u.id = c.owner_id
      WHERE (d.status = 'PENDING_ACCEPT' AND (c.list_id IS NOT NULL OR c.archived_at IS NOT NULL OR c.completed_at IS NOT NULL))
         OR (d.status = 'IN_PROGRESS'    AND (c.list_id IS NULL OR c.completed_at IS NOT NULL OR c.archived_at IS NOT NULL))
         OR (d.status = 'AWAITING_ACK'   AND (c.completed_at IS NULL OR c.archived_at IS NOT NULL))
         OR (d.status = 'DECLINED'       AND (c.list_id IS NOT NULL OR c.archived_at IS NOT NULL))
         OR (d.status IN ('ACKED','CANCELED') AND c.archived_at IS NULL)
     UNION ALL
     SELECT 'neta', u.name, c.num, c.title, d.status, g.name
       FROM delegations d JOIN cards c ON c.id = d.card_id JOIN users u ON u.id = c.owner_id JOIN users g ON g.id = d.delegator_id
       JOIN cards p ON p.id = d.parent_card_id LEFT JOIN delegations pd ON pd.card_id = p.id
      WHERE d.status IN ('PENDING_ACCEPT','IN_PROGRESS','AWAITING_ACK','DECLINED') AND d.created_at >= $1::timestamptz
        AND p.owner_id = d.delegator_id AND (p.archived_at IS NOT NULL OR pd.status IN ('DECLINED','CANCELED','ACKED','AWAITING_ACK'))
      ORDER BY 1, 3`,
    [NETA_DESDE],
  );
  const label: Record<string, string> = { PENDING_ACCEPT: 'na caixa de entrada', IN_PROGRESS: 'em andamento', AWAITING_ACK: 'aguardando ciente', DECLINED: 'devolvida', ACKED: 'com ciente', CANCELED: 'cancelada' };
  const syncSamples = rows.slice(0, 10).map((r) => ({
    kind: r.kind as 'estado' | 'neta',
    text: r.kind === 'neta'
      ? `#${r.num} “${r.title}”: ${r.who} está com ela (${label[r.status]}), delegada por ${r.other}, mas a tarefa de ${r.other} já foi encerrada.`
      : `#${r.num} “${r.title}” de ${r.who}: a delegação diz “${label[r.status]}”, mas a tarefa não está nessa situação.`,
  }));
  return { syncIssues: rows.length, syncSamples };
}

async function summary(db: Db, since: string): Promise<HealthSummary> {
  const e = await one(db, `SELECT count(*)::int AS n FROM app_problems WHERE created_at > $1`, [since]);
  const errorSamples = await many(
    db,
    `SELECT detail, count(*)::int AS count, max(created_at) AS last FROM app_problems WHERE created_at > $1
      GROUP BY detail ORDER BY max(created_at) DESC LIMIT 5`,
    [since],
  );
  const f = await one(db, `SELECT count(*)::int AS n FROM email_outbox WHERE status = 'failed' AND created_at > $1`, [since]);
  const failedSamples = await many(
    db,
    `SELECT id, to_email AS "to", subject, last_error AS error, created_at AS at FROM email_outbox
      WHERE status = 'failed' AND created_at > $1 ORDER BY created_at DESC LIMIT 10`,
    [since],
  );
  const s = await one(
    db,
    `SELECT count(*)::int AS n FROM email_outbox WHERE status = 'pending' AND created_at < now() - ($1 || ' minutes')::interval`,
    [String(STUCK_MINUTES)],
  );
  return {
    errors: e.n,
    errorSamples: errorSamples.map((r) => ({ ...r, last: new Date(r.last).toISOString() })),
    failedMail: f.n,
    failedSamples: failedSamples.map((r) => ({ ...r, at: new Date(r.at).toISOString() })),
    stuckMail: s.n,
    ...(await syncCheck(db)),
  };
}

/** Para a tela Configurações (só administração): últimos 7 dias. */
export async function getHealth(db: Db, a: Actor): Promise<HealthSummary> {
  if (!a.isAdmin) throw forbidden();
  return summary(db, new Date(Date.now() - 7 * 86400_000).toISOString());
}

/*
 * Item 129: faxina única das tarefas que ficaram abertas depois do ciente. Antes do item 129, dar ciente arquivava só a
 * tarefa delegada; a de origem, de quem deu o ciente, ficava aberta com "Delegada para … · Arquivada" (ex.: #112 do Cleber).
 * Entram só as tarefas próprias (não recebidas de cima), abertas num quadro, sem repetição, cuja última delegação teve
 * ciente de quem é dono delas e sem outra delegação aberta. A administração vê a lista e confirma; cada tarefa é concluída
 * e arquivada, com o log em nome de quem confirmou. Desfazer: Arquivadas > Desarquivar e, na tarefa, Desfazer conclusão.
 */
const ACKED_OPEN = `
  SELECT c.id, c.num, c.title, o.name AS owner, chc.num AS child_num, cho.name AS child_owner, ch.acked_at
    FROM cards c
    JOIN users o ON o.id = c.owner_id
    JOIN LATERAL (SELECT * FROM delegations x WHERE x.parent_card_id = c.id AND x.status <> 'CANCELED' ORDER BY x.created_at DESC LIMIT 1) ch ON true
    JOIN cards chc ON chc.id = ch.card_id
    JOIN users cho ON cho.id = chc.owner_id
   WHERE ch.status = 'ACKED' AND ch.delegator_id = c.owner_id
     AND c.archived_at IS NULL AND c.completed_at IS NULL AND c.list_id IS NOT NULL AND c.repeat_kind IS NULL
     AND NOT EXISTS (SELECT 1 FROM delegations pd WHERE pd.card_id = c.id)
     -- Ciente dado já com o item 129: se a tarefa está aberta, foi o Desfazer (a pessoa quis continuar); fica de fora.
     AND NOT EXISTS (SELECT 1 FROM card_events ev WHERE ev.card_id = c.id AND ev.type = 'completed' AND ev.after->>'auto' = 'ack')
     AND NOT EXISTS (SELECT 1 FROM delegations y WHERE y.parent_card_id = c.id AND y.status IN ('PENDING_ACCEPT','IN_PROGRESS','AWAITING_ACK','DECLINED'))`;

export interface AckedOpen { id: string; num: number; title: string; owner: string; childNum: number; childOwner: string; ackedAt: string | null }

export async function ackedOpenList(db: Db, a: Actor): Promise<AckedOpen[]> {
  if (!a.isAdmin) throw forbidden();
  const rows = await many(db, `${ACKED_OPEN} ORDER BY o.name, c.num`);
  return rows.map((r) => ({ id: r.id, num: r.num, title: r.title, owner: r.owner, childNum: r.child_num, childOwner: r.child_owner, ackedAt: r.acked_at ? new Date(r.acked_at).toISOString() : null }));
}

/** Fecha só as que a administração viu na lista (`ids`) e que ainda estão nessa situação agora. */
export async function closeAckedOpen(db: Db, a: Actor, ids: string[]): Promise<{ closed: number }> {
  if (!a.isAdmin) throw forbidden();
  const rows = await many(db, `${ACKED_OPEN} AND c.id = ANY($1::uuid[]) FOR UPDATE OF c`, [ids]);
  for (const r of rows) {
    const before = await one(db, 'SELECT coalesce(max(id), 0) AS m FROM card_events WHERE card_id = $1', [r.id]);
    await db.query('UPDATE cards SET completed_at = now(), archived_at = now(), updated_at = now() WHERE id = $1', [r.id]);
    const meta = { auto: 'cleanup', childNum: r.child_num, by: a.name };
    await logEvent(db, r.id, a.id, 'completed', undefined, meta);
    await logEvent(db, r.id, a.id, 'archived', undefined, meta);
    // Ninguém é avisado: os seguidores em dia não recebem e-mail por causa da faxina (os que tinham novidade pendente, sim).
    await db.query(
      `UPDATE card_followers SET last_event_id = (SELECT max(id) FROM card_events WHERE card_id = $1) WHERE card_id = $1 AND last_event_id >= $2`,
      [r.id, before.m],
    );
  }
  return { closed: rows.length };
}

/** Põe de novo na fila os e-mails que falharam nos últimos 7 dias (por exemplo, depois que o limite do Gmail voltou). */
export async function retryFailedMail(db: Db, a: Actor): Promise<{ queued: number }> {
  if (!a.isAdmin) throw forbidden();
  const r = await db.query(
    `UPDATE email_outbox SET status = 'pending', attempts = 0 WHERE status = 'failed' AND created_at > now() - interval '7 days'`,
  );
  return { queued: r.rowCount ?? 0 };
}

const clockSql = `SELECT (l)::date::text AS today, extract(hour FROM l)::int AS hour
                    FROM (SELECT $1::timestamptz AT TIME ZONE 'America/Sao_Paulo' AS l) x`;

/** Aviso diário para a administração. Devolve quantos e-mails entraram na fila. `at` é o "agora" (testes). */
export async function runHealthReport(db: Db, at: Date = new Date()): Promise<number> {
  const clock = await one(db, clockSql, [at.toISOString()]);
  if (clock.hour < REPORT_FROM_HOUR) return 0;
  const st = await one(
    db,
    `SELECT problems_reported_at AS since FROM app_settings
      WHERE health_report_on IS DISTINCT FROM $1::date FOR UPDATE SKIP LOCKED`,
    [clock.today],
  );
  if (!st) return 0;
  const since = new Date(st.since).toISOString();
  const s = await summary(db, since);
  await db.query(`UPDATE app_settings SET problems_reported_at = $1, health_report_on = $2::date`, [at.toISOString(), clock.today]);
  if (!s.errors && !s.failedMail && !s.stuckMail && !s.syncIssues) return 0;

  const lines: string[] = ['Olá! Este é o aviso diário do SyncTasks, enviado só quando algo não saiu como devia.', ''];
  if (s.failedMail) {
    lines.push(`• ${s.failedMail} e-mail(s) não foram enviados (o app tentou 5 vezes cada).`);
    for (const m of s.failedSamples.slice(0, 5)) lines.push(`   - para ${m.to}: “${m.subject}”${m.error ? ` (motivo: ${m.error.slice(0, 160)})` : ''}`);
    lines.push('  Uma causa comum é o limite diário de envios da conta de e-mail. Em Configurações há o botão “Tentar de novo”.');
  }
  if (s.stuckMail) lines.push(`• ${s.stuckMail} e-mail(s) estão na fila há mais de ${STUCK_MINUTES} minutos, sem conseguir sair.`);
  if (s.errors) {
    lines.push(`• ${s.errors} erro(s) inesperado(s) no servidor. Os mais recentes:`);
    for (const e of s.errorSamples) lines.push(`   - ${e.detail}${e.count > 1 ? ` (${e.count} vezes)` : ''}`);
  }
  if (s.syncIssues) {
    lines.push(`• ${s.syncIssues} delegação(ões) fora de sincronia:`);
    for (const x of s.syncSamples) lines.push(`   - ${x.text}`);
    lines.push('  Isso não deveria acontecer. Encaminhe este e-mail para quem cuida do SyncTasks investigar.');
  }
  lines.push('', `Detalhes em Configurações: ${config.appUrl}/#/configuracoes`);
  const admins = await many(db, `SELECT email FROM users WHERE is_admin AND active ORDER BY name`);
  for (const ad of admins) await queueEmail(db, ad.email, 'SyncTasks: aviso de problemas', lines.join('\n'));
  return admins.length;
}

export interface CleanupResult { sessions: number; tokens: number; emails: number; notifications: number; problems: number }

/** Faxina, uma vez por dia. */
export async function runCleanup(db: Db, at: Date = new Date()): Promise<CleanupResult | null> {
  const clock = await one(db, clockSql, [at.toISOString()]);
  const st = await one(db, `SELECT 1 FROM app_settings WHERE cleanup_on IS DISTINCT FROM $1::date FOR UPDATE SKIP LOCKED`, [clock.today]);
  if (!st) return null;
  const now = at.toISOString();
  const n = async (sql: string) => (await db.query(sql, [now])).rowCount ?? 0;
  const result: CleanupResult = {
    sessions: await n(`DELETE FROM sessions WHERE expires_at < $1`),
    tokens: await n(`DELETE FROM password_tokens WHERE expires_at < $1::timestamptz - interval '30 days'`),
    emails: await n(`DELETE FROM email_outbox WHERE status = 'sent' AND sent_at < $1::timestamptz - interval '90 days'`),
    notifications: await n(`DELETE FROM notifications WHERE read_at < $1::timestamptz - interval '180 days'`),
    problems: await n(`DELETE FROM app_problems WHERE created_at < $1::timestamptz - interval '90 days'`),
  };
  await db.query(`UPDATE app_settings SET cleanup_on = $1::date`, [clock.today]);
  return result;
}

/**
 * Item 101 (R7): trava de tarefa automática. Se um dia houver dois servidores ligados, só um roda cada tarefa
 * por vez (evita e-mail em dobro). Vale até o fim da transação.
 */
export async function jobLock(db: Db, name: string): Promise<boolean> {
  const r = await one(db, `SELECT pg_try_advisory_xact_lock(hashtext($1)) AS ok`, [`synctasks:${name}`]);
  return !!r?.ok;
}
