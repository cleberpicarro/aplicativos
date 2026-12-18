import { one, many, type Db } from '../lib/db.js';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { isDirectReport, directReports, subWhere, type Actor } from './actors.js';
import { loadCard, selectCards, nextPosition, cardRef, numOf, isLate } from './cards.js';
import { ownList } from './boards.js';
import { logEvent } from './events.js';
import { notify } from './notify.js';
import { copyFollowers } from './followers.js';
import { completeCard, archiveCard, type AutoClose } from './tasks.js';

const first = (name: string) => name.split(' ')[0];

/** Item 41: recusa ao tentar repassar uma tarefa marcada como "não pode ser redelegada". */
const noPassMessage = (delegatorName: string) => `${first(delegatorName)} pediu que você mesmo faça esta tarefa: ela não pode ser redelegada.`;

/**
 * Item 122: avisos de "concluiu: aguardando seu ciente" e "devolveu" que ainda não foram lidos deixam de valer quando a
 * situação muda (quem delegou já agiu, ou quem recebeu desfez a conclusão). Ficam como lidos, para não parecer pendência.
 */
export async function settleNotices(db: Db, delegatorId: string, cardId: string, types: string[] = ['completed', 'declined']) {
  await db.query(
    `UPDATE notifications SET read_at = now() WHERE user_id = $1 AND card_id = $2 AND type = ANY($3::text[]) AND read_at IS NULL`,
    [delegatorId, cardId, types],
  );
}

/** Item 122: a delegação "para baixo" ainda em aberto de uma tarefa (quem recebeu repassou a alguém da equipe). */
export async function openChildOf(db: Db, cardId: string) {
  return one<{ id: string; owner_name: string }>(
    db,
    `SELECT d.id, u.name AS owner_name FROM delegations d JOIN cards c ON c.id = d.card_id JOIN users u ON u.id = c.owner_id
      WHERE d.parent_card_id = $1 AND d.status IN ('PENDING_ACCEPT','IN_PROGRESS','AWAITING_ACK','DECLINED')`,
    [cardId],
  );
}

/**
 * Item 122: quando uma delegação é cancelada ou retomada por quem delegou, a tarefa de quem recebeu sai do quadro dela.
 * Se essa pessoa tinha repassado a tarefa a alguém da equipe, essa delegação "neta" é cancelada junto (no mesmo instante,
 * para o Desfazer trazer tudo de volta), e assim por diante para baixo. Quem estava com a neta é avisado.
 */
async function cascadeCancel(db: Db, actor: Actor, cardId: string, depth = 0) {
  if (depth > 20) return;
  const child = await one(
    db,
    `SELECT d.id, d.status, d.card_id, d.delegator_id, c.owner_id, c.num, c.code, c.title, c.list_id, c.position
       FROM delegations d JOIN cards c ON c.id = d.card_id
      WHERE d.parent_card_id = $1 AND d.status IN ('PENDING_ACCEPT','IN_PROGRESS','AWAITING_ACK','DECLINED') FOR UPDATE OF d`,
    [cardId],
  );
  if (!child) return;
  await db.query(
    `UPDATE delegations SET status = 'CANCELED', canceled_at = now(), updated_at = now(),
       cancel_prev_status = $2, cancel_prev_list_id = $3, cancel_prev_position = $4 WHERE id = $1`,
    [child.id, child.status, child.list_id, child.position],
  );
  await db.query('UPDATE cards SET archived_at = now(), list_id = NULL, updated_at = now() WHERE id = $1', [child.card_id]);
  await logEvent(db, child.card_id, actor.id, 'canceled', undefined, { cascade: true, by: actor.name });
  await settleNotices(db, child.delegator_id, child.card_id);
  if (child.status !== 'DECLINED') {
    await notify(db, child.owner_id, 'canceled', `${first(actor.name)} cancelou a tarefa de origem: você não precisa mais fazer esta tarefa`, { id: child.card_id, num: child.num, title: child.title });
  }
  await cascadeCancel(db, actor, child.card_id, depth + 1);
}

/** Item 122: o Desfazer de um cancelamento traz de volta também as delegações netas canceladas junto (mesmo instante). */
async function cascadeUndo(db: Db, actor: Actor, cardId: string, canceledAt: string, depth = 0) {
  if (depth > 20) return;
  const child = await one(
    db,
    `SELECT d.id, d.card_id, d.cancel_prev_status, d.cancel_prev_list_id, d.cancel_prev_position, c.owner_id, c.num, c.code, c.title
       FROM delegations d JOIN cards c ON c.id = d.card_id
      WHERE d.parent_card_id = $1 AND d.status = 'CANCELED' AND d.canceled_at = $2::timestamptz AND d.cancel_prev_status IS NOT NULL
      FOR UPDATE OF d`,
    [cardId, canceledAt],
  );
  if (!child) return;
  await db.query('UPDATE cards SET list_id = $2, position = coalesce($3, position), updated_at = now() WHERE id = $1', [child.card_id, child.cancel_prev_list_id, child.cancel_prev_position]);
  await db.query('UPDATE cards SET archived_at = NULL, updated_at = now() WHERE id = $1', [child.card_id]);
  await db.query(
    `UPDATE delegations SET status = $2, canceled_at = NULL, updated_at = now(),
       cancel_prev_status = NULL, cancel_prev_list_id = NULL, cancel_prev_position = NULL WHERE id = $1`,
    [child.id, child.cancel_prev_status],
  );
  await logEvent(db, child.card_id, actor.id, 'cancel_undone', undefined, { status: child.cancel_prev_status, cascade: true });
  if (child.cancel_prev_status !== 'DECLINED') {
    await notify(db, child.owner_id, 'cancel_undone', `${first(actor.name)} desfez o cancelamento: a tarefa voltou para você`, { id: child.card_id, num: child.num, title: child.title });
  }
  await cascadeUndo(db, actor, child.card_id, canceledAt, depth + 1);
}

/** RN-14 a RN-19: delega a partir de uma tarefa existente, criando um cartão ligado para o subordinado direto. */
export async function delegate(db: Db, actor: Actor, cardId: string, input: { toUserId: string; suggestedDue?: string | null; note?: string; noPass?: boolean }) {
  const { row, role } = await loadCard(db, actor, cardId, { lock: true });
  if (role !== 'owner') throw forbidden('Só quem tem a tarefa pode delegá-la.');
  if (row.archived_at || row.completed_at) throw conflict('Tarefa concluída ou arquivada não pode ser delegada.');
  if (row.d_id && row.d_no_pass) throw conflict(noPassMessage(row.d_delegator_name));
  if (!row.list_id) throw conflict('Organize a tarefa pela caixa de entrada antes de delegá-la.');
  if (row.child_delegation_id && !['ACKED', 'CANCELED'].includes(row.child_status)) {
    throw conflict('Esta tarefa já tem uma delegação em aberto.');
  }
  if (!(await isDirectReport(db, actor.id, input.toUserId))) {
    throw forbidden('Você só pode delegar para um subordinado direto.');
  }
  const due = input.suggestedDue === undefined ? row.due_date : input.suggestedDue;
  const child = await one(
    db,
    `INSERT INTO cards (owner_id, list_id, title, description, due_date, due_time, created_by)
     VALUES ($1, NULL, $2, $3, $4, $5, $6) RETURNING id, code, num, title`,
    // Item 128: a hora do prazo vai junto quando a data sugerida é a mesma da tarefa de origem.
    [input.toUserId, row.title, row.description, due, due && due === row.due_date ? row.due_time : null, actor.id],
  );
  const noPass = !!input.noPass;
  const del = await one(
    db,
    `INSERT INTO delegations (card_id, parent_card_id, delegator_id, status, suggested_due, no_pass)
     VALUES ($1, $2, $3, 'PENDING_ACCEPT', $4, $5) RETURNING id`,
    [child.id, row.id, actor.id, due, noPass],
  );
  // Item 43: tarefa delegada não pode ser privada; ao delegar uma privada, ela passa a ser visível.
  if (row.is_private) {
    await db.query('UPDATE cards SET is_private = false, updated_at = now() WHERE id = $1', [row.id]);
    await logEvent(db, row.id, actor.id, 'privacy_changed', { isPrivate: true }, { isPrivate: false, reason: 'delegated' });
  }
  const to = await one(db, 'SELECT name FROM users WHERE id = $1', [input.toUserId]);
  await logEvent(db, child.id, actor.id, 'delegated', undefined, { from: actor.name, to: to.name, suggestedDue: due, parentNum: row.num, ...(noPass ? { noPass } : {}) });
  await logEvent(db, row.id, actor.id, 'delegated_down', undefined, { to: to.name, childNum: child.num });
  await copyFollowers(db, row.id, child.id);
  if (input.note?.trim()) {
    await db.query('INSERT INTO comments (card_id, author_id, body) VALUES ($1, $2, $3)', [child.id, actor.id, input.note.trim()]);
    await logEvent(db, child.id, actor.id, 'comment_added', undefined, { body: input.note.trim() });
  }
  await notify(db, input.toUserId, 'delegated', `${first(actor.name)} delegou: ${row.title}`, cardRef(child));
  return { cardId: child.id, code: child.code, num: child.num, delegationId: del.id };
}

export async function inbox(db: Db, actor: Actor) {
  return selectCards(
    db,
    `c.owner_id = $1 AND c.list_id IS NULL AND c.archived_at IS NULL AND (d.id IS NULL OR d.status = 'PENDING_ACCEPT')${subWhere(actor)}`,
    [actor.id],
    'c.updated_at DESC',
  );
}

export async function accept(db: Db, actor: Actor, cardId: string, listId: string) {
  const { row, role } = await loadCard(db, actor, cardId, { lock: true });
  if (role !== 'owner' || row.list_id || row.archived_at) throw conflict('Esta tarefa não está na sua caixa de entrada.');
  if (row.d_id && row.d_status !== 'PENDING_ACCEPT') throw conflict('Esta tarefa não está na sua caixa de entrada.');
  const list = await ownList(db, actor, listId);
  const pos = await nextPosition(db, 'SELECT max(position) AS max FROM cards WHERE list_id = $1', [listId]);
  await db.query('UPDATE cards SET list_id = $2, position = $3, updated_at = now() WHERE id = $1', [cardId, listId, pos]);
  if (row.d_id) await db.query(`UPDATE delegations SET status = 'IN_PROGRESS', updated_at = now() WHERE id = $1`, [row.d_id]);
  const board = await one(db, 'SELECT name FROM boards WHERE id = $1', [list.board_id]);
  const num = await numOf(db, cardId);
  await logEvent(db, cardId, actor.id, 'accepted', undefined, { board: board.name, list: list.name, num });
  // Item 46: quem delegou fica sabendo do aceite (no sininho e por e-mail). Transferência aceita não avisa: o delegador não mudou de ideia.
  if (row.d_id && row.d_status === 'PENDING_ACCEPT' && !row.transferred_from_id) {
    await notify(db, row.d_delegator_id, 'accepted', `${first(actor.name)} aceitou a tarefa`, { ...cardRef(row), num });
  }
}

/**
 * Item 50: "Delegar" direto da caixa de entrada. Aceita a tarefa no quadro e fase escolhidos (é a cópia que fica com
 * quem delega, para acompanhar) e delega na mesma transação: se a delegação for recusada, o aceite também é desfeito.
 */
export async function acceptAndDelegate(db: Db, actor: Actor, cardId: string, input: { listId: string; toUserId: string; suggestedDue?: string | null; note?: string; noPass?: boolean }) {
  const { listId, ...rest } = input;
  await accept(db, actor, cardId, listId);
  return delegate(db, actor, cardId, rest);
}

/** RN-23: devolver exige justificativa; a tarefa volta ao delegador. */
export async function decline(db: Db, actor: Actor, cardId: string, reason: string) {
  const { row, role } = await loadCard(db, actor, cardId, { lock: true });
  if (role !== 'owner' || !row.d_id) throw conflict('Só é possível devolver uma tarefa recebida por delegação.');
  if (row.transferred_from_id) throw conflict('Tarefa transferida não pode ser devolvida. Você pode transferi-la novamente.');
  if (!['PENDING_ACCEPT', 'IN_PROGRESS'].includes(row.d_status)) throw conflict('Esta tarefa não pode ser devolvida agora.');
  const r = (reason ?? '').trim();
  if (r.length < 3) throw badRequest('A justificativa é obrigatória.');
  // Item 122: quem repassou a tarefa para alguém da equipe precisa encerrar essa delegação antes de devolver.
  const open = await openChildOf(db, cardId);
  if (open) throw conflict(`Você delegou esta tarefa para ${open.owner_name}. Cancele ou retome essa delegação antes de devolver.`);
  await db.query(
    `UPDATE delegations SET status = 'DECLINED', decline_reason = $2, updated_at = now() WHERE id = $1`,
    [row.d_id, r],
  );
  await db.query('UPDATE cards SET list_id = NULL, completed_at = NULL, updated_at = now() WHERE id = $1', [cardId]);
  await logEvent(db, cardId, actor.id, 'declined', undefined, { reason: r });
  await notify(db, row.d_delegator_id, 'declined', `${first(actor.name)} devolveu a tarefa: ${r}`, cardRef(row));
}

async function delegatorDelegation(db: Db, actor: Actor, delegationId: string) {
  const d = await one(db, 'SELECT * FROM delegations WHERE id = $1 FOR UPDATE', [delegationId]);
  if (!d || d.delegator_id !== actor.id) throw notFound('Delegação não encontrada.');
  const card = await one(db, 'SELECT id, code, num, title, owner_id, due_date FROM cards WHERE id = $1', [d.card_id]);
  return { d, card };
}

export async function ack(db: Db, actor: Actor, delegationId: string) {
  const { d, card } = await delegatorDelegation(db, actor, delegationId);
  if (d.status !== 'AWAITING_ACK') throw conflict('Só é possível dar ciente em tarefa concluída.');
  await db.query(`UPDATE delegations SET status = 'ACKED', acked_at = now(), updated_at = now() WHERE id = $1`, [d.id]);
  await db.query('UPDATE cards SET archived_at = now(), updated_at = now() WHERE id = $1', [card.id]);
  await logEvent(db, card.id, actor.id, 'acked');
  await settleNotices(db, actor.id, card.id);
  await notify(db, card.owner_id, 'acked', `${first(actor.name)} deu ciente: tarefa arquivada`, cardRef(card));
  // Item 129: a tarefa de origem de quem deu o ciente é concluída (e arquivada, se for própria) junto. O aviso traz Desfazer.
  const parent = d.parent_card_id ? await closeParent(db, actor, d.parent_card_id, { auto: 'ack', childNum: card.num }) : null;
  return { parent };
}

export type ClosedParent = { id: string; num: number; title: string; archived: boolean; completed: boolean; open: number };

/**
 * Item 129: depois do ciente, a tarefa de origem deixa de esperar algo. Só mexe se ela é de quem deu o ciente, está aberta
 * num quadro e não tem outra delegação para baixo em aberto. Própria: concluída e arquivada. Recebida de cima (em andamento):
 * só concluída, e vai para o ciente de quem delegou a ela. Própria já concluída: só arquivada. `open` = itens do checklist ainda desmarcados (só para o aviso).
 */
export async function closeParent(db: Db, actor: Actor, parentId: string, auto: AutoClose): Promise<ClosedParent | null> {
  const p = await one(
    db,
    `SELECT c.id, c.num, c.title, c.owner_id, c.list_id, c.completed_at, c.archived_at, pd.id AS pd_id, pd.status AS pd_status,
       (SELECT count(*) FROM checklist_items i WHERE i.card_id = c.id AND NOT i.done)::int AS open
       FROM cards c LEFT JOIN delegations pd ON pd.card_id = c.id WHERE c.id = $1 FOR UPDATE OF c`,
    [parentId],
  );
  if (!p || p.owner_id !== actor.id || p.archived_at || !p.list_id) return null;
  // Já concluída: a própria só é arquivada; a recebida de cima já está com quem delegou a ela.
  if (p.completed_at && p.pd_id) return null;
  if (!p.completed_at && p.pd_id && p.pd_status !== 'IN_PROGRESS') return null;
  if (await openChildOf(db, p.id)) return null;
  if (!p.completed_at) await completeCard(db, actor, p.id, auto);
  if (!p.pd_id) await archiveCard(db, actor, p.id, auto);
  return { id: p.id, num: p.num, title: p.title, archived: !p.pd_id, completed: !p.completed_at, open: p.open };
}

export async function reopen(db: Db, actor: Actor, delegationId: string, comment: string) {
  const { d, card } = await delegatorDelegation(db, actor, delegationId);
  if (d.status !== 'AWAITING_ACK') throw conflict('Só é possível reabrir tarefa concluída aguardando ciente.');
  const owner = await one(db, 'SELECT name, active FROM users WHERE id = $1', [card.owner_id]);
  if (!owner.active) throw conflict(`${owner.name} foi desativado(a): dê o ciente e, se precisar refazer, crie uma nova tarefa.`);
  const c = (comment ?? '').trim();
  if (c.length < 3) throw badRequest('Explique o motivo da reabertura.');
  await db.query(`UPDATE delegations SET status = 'IN_PROGRESS', reopened = true, updated_at = now() WHERE id = $1`, [d.id]);
  await db.query('UPDATE cards SET completed_at = NULL, updated_at = now() WHERE id = $1', [card.id]);
  await db.query(`INSERT INTO comments (card_id, author_id, body, kind) VALUES ($1, $2, $3, 'reopen')`, [card.id, actor.id, c]);
  await logEvent(db, card.id, actor.id, 'reopened', undefined, { reason: c });
  await settleNotices(db, actor.id, card.id);
  await notify(db, card.owner_id, 'reopened', `${first(actor.name)} reabriu a tarefa: ${c}`, cardRef(card));
}

export async function cancel(db: Db, actor: Actor, delegationId: string) {
  const { d, card } = await delegatorDelegation(db, actor, delegationId);
  if (!['PENDING_ACCEPT', 'IN_PROGRESS', 'DECLINED'].includes(d.status)) throw conflict('Esta delegação não pode ser cancelada.');
  // Item 48: guarda onde a tarefa estava, para o "Desfazer" devolvê-la ao mesmo lugar.
  const where = await one(db, 'SELECT list_id, position FROM cards WHERE id = $1', [card.id]);
  await db.query(
    `UPDATE delegations SET status = 'CANCELED', canceled_at = now(), updated_at = now(),
       cancel_prev_status = $2, cancel_prev_list_id = $3, cancel_prev_position = $4 WHERE id = $1`,
    [d.id, d.status, where.list_id, where.position],
  );
  await db.query('UPDATE cards SET archived_at = now(), list_id = NULL, updated_at = now() WHERE id = $1', [card.id]);
  await logEvent(db, card.id, actor.id, 'canceled');
  await settleNotices(db, actor.id, card.id);
  await cascadeCancel(db, actor, card.id);
  // Item 131: a tarefa de origem continua no quadro de quem delegou, onde estava, para ele decidir o que fazer com ela
  // (antes, itens 75 e 93, ela ia para Arquivadas). Só o cartão de quem recebeu é arquivado.
  if (d.parent_card_id) await logEvent(db, d.parent_card_id, actor.id, 'child_canceled', undefined, { childNum: card.num });
  // A devolvida já saiu da pessoa: o cancelamento não muda nada para ela, mas o aviso fica (como antes).
  await notify(db, card.owner_id, 'canceled', `${first(actor.name)} cancelou a delegação: você não precisa mais fazer esta tarefa`, cardRef(card));
  return { parentArchived: false };
}

/**
 * Item 75: a tarefa de origem de uma delegação. `received` diz se ela mesma chegou por delegação de cima e ainda está
 * em aberto: nesse caso ela continua no quadro (quem delegou a ela espera a conclusão), nem arquiva nem vai para a caixa.
 */
async function parentCard(db: Db, parentId: string) {
  return one<{ id: string; num: number; archived_at: string | null; received: boolean }>(
    db,
    `SELECT c.id, c.num, c.archived_at, (pd.id IS NOT NULL) AS received
       FROM cards c LEFT JOIN delegations pd ON pd.card_id = c.id
      WHERE c.id = $1 FOR UPDATE OF c`,
    [parentId],
  );
}

/**
 * Item 75: "Retomar" uma tarefa devolvida. A delegação é encerrada (como cancelada, sem aviso: a pessoa já devolveu)
 * e a tarefa de origem volta para a caixa de entrada de quem delegou, com a justificativa da devolução como comentário.
 */
export async function resume(db: Db, actor: Actor, delegationId: string) {
  const { d, card } = await delegatorDelegation(db, actor, delegationId);
  if (['PENDING_ACCEPT', 'IN_PROGRESS'].includes(d.status)) return resumeOpen(db, actor, d, card);
  if (d.status !== 'DECLINED') throw conflict('Só é possível retomar uma tarefa delegada em aberto ou devolvida.');
  const parent = d.parent_card_id ? await parentCard(db, d.parent_card_id) : null;
  if (!parent) throw conflict('Esta tarefa não tem uma tarefa de origem para retomar. Use Redelegar ou Cancelar.');
  if (parent.archived_at) throw conflict('A tarefa de origem está arquivada. Desarquive-a em Arquivadas ou use Redelegar.');
  await db.query(`UPDATE delegations SET status = 'CANCELED', canceled_at = now(), updated_at = now() WHERE id = $1`, [d.id]);
  await db.query('UPDATE cards SET archived_at = now(), list_id = NULL, updated_at = now() WHERE id = $1', [card.id]);
  const inbox = !parent.received;
  if (inbox) await db.query('UPDATE cards SET list_id = NULL, completed_at = NULL, updated_at = now() WHERE id = $1', [parent.id]);
  const owner = await one(db, 'SELECT name FROM users WHERE id = $1', [card.owner_id]);
  const body = `Devolvida por ${owner.name}: “${d.decline_reason ?? ''}”`;
  await db.query(`INSERT INTO comments (card_id, author_id, body, kind) VALUES ($1, $2, $3, 'returned')`, [parent.id, actor.id, body]);
  await logEvent(db, card.id, actor.id, 'resumed');
  await settleNotices(db, actor.id, card.id);
  await cascadeCancel(db, actor, card.id);
  await logEvent(db, parent.id, actor.id, 'child_resumed', undefined, { childNum: card.num, inbox, num: await numOf(db, parent.id) });
  await logEvent(db, parent.id, actor.id, 'comment_added', undefined, { body });
  return { cardId: parent.id, inbox };
}

/**
 * Item 93: "Retomar" uma delegação ainda em aberto (na caixa de entrada ou em andamento com quem recebeu). A delegação é
 * encerrada, a tarefa sai do quadro de quem recebeu (que é avisado) e quem delegou fica com a tarefa de origem onde ela
 * já está. O que a pessoa tinha marcado no checklist ou comentado continua no log da tarefa dela, que vai para Arquivadas.
 */
async function resumeOpen(db: Db, actor: Actor, d: any, card: { id: string; num: number; code: string; title: string; owner_id: string }) {
  const parent = d.parent_card_id ? await parentCard(db, d.parent_card_id) : null;
  if (!parent) throw conflict('Esta tarefa não tem uma tarefa de origem para retomar. Use Cancelar.');
  if (parent.archived_at) throw conflict('A tarefa de origem está arquivada. Desarquive-a em Arquivadas ou use Cancelar.');
  await db.query(`UPDATE delegations SET status = 'CANCELED', canceled_at = now(), updated_at = now() WHERE id = $1`, [d.id]);
  await db.query('UPDATE cards SET archived_at = now(), list_id = NULL, updated_at = now() WHERE id = $1', [card.id]);
  const inPhase = await one(db, 'SELECT list_id IS NOT NULL AS ok FROM cards WHERE id = $1', [parent.id]);
  await logEvent(db, card.id, actor.id, 'resumed', undefined, { open: true });
  await settleNotices(db, actor.id, card.id);
  await cascadeCancel(db, actor, card.id);
  await logEvent(db, parent.id, actor.id, 'child_resumed', undefined, { childNum: card.num, inbox: !inPhase.ok, open: true, num: await numOf(db, parent.id) });
  await notify(db, card.owner_id, 'canceled', `${first(actor.name)} retomou a tarefa: você não precisa mais fazê-la`, cardRef(card));
  return { cardId: parent.id, inbox: !inPhase.ok };
}

/** Item 48: por quanto tempo, depois de cancelar, o "Desfazer" ainda funciona. */
export const UNDO_CANCEL_MINUTES = 10;

/**
 * Item 48: desfaz o cancelamento logo depois de cancelar. A delegação volta à situação anterior e a tarefa
 * volta ao mesmo quadro, fase e número da pessoa, com o que ela tinha escrito.
 */
export async function undoCancel(db: Db, actor: Actor, delegationId: string) {
  const { d, card } = await delegatorDelegation(db, actor, delegationId);
  if (d.status !== 'CANCELED' || !d.cancel_prev_status) throw conflict('Esta delegação não está cancelada.');
  const recent = await one(db, `SELECT $1::timestamptz > now() - make_interval(mins => $2) AS ok`, [d.canceled_at, UNDO_CANCEL_MINUTES]);
  if (!recent.ok) throw conflict('Já passou o tempo para desfazer o cancelamento. Se precisar, delegue a tarefa de novo.');
  // Item 122: se a tarefa de origem foi cancelada por quem delegou a ela (cancelamento em cascata), só esse cancelamento pode ser desfeito.
  if (d.parent_card_id && (await one(db, `SELECT 1 FROM delegations WHERE card_id = $1 AND status = 'CANCELED'`, [d.parent_card_id]))) {
    throw conflict('A tarefa de origem foi cancelada por quem a delegou a você: não dá para desfazer este cancelamento.');
  }
  // Horário exato do cancelamento, em texto (o horário em JavaScript perde os microssegundos), para o Desfazer em cascata.
  const canceledAt = (await one(db, 'SELECT canceled_at::text AS t FROM delegations WHERE id = $1', [d.id])).t as string;
  if (d.parent_card_id) {
    // Itens 75 e 93: o cancelamento arquivou junto a tarefa de origem (no mesmo instante); o Desfazer a traz de volta.
    // (Compara no banco: o horário em JavaScript perde os microssegundos.)
    const parent = await one(
      db,
      `SELECT c.archived_at, c.archived_at = d.canceled_at AS by_cancel, c.completed_at, c.owner_id, c.is_private
         FROM cards c, delegations d WHERE c.id = $1 AND d.id = $2 FOR UPDATE OF c`,
      [d.parent_card_id, d.id],
    );
    if (parent?.archived_at && !parent.by_cancel) {
      throw conflict('A tarefa de origem foi arquivada: não dá para desfazer o cancelamento.');
    }
    // Item 131: a tarefa de origem fica aberta com quem delegou depois do cancelamento; se ela mudou de dono ou foi
    // concluída nesse meio-tempo, a delegação não volta.
    if (parent && parent.owner_id !== actor.id) throw conflict('A tarefa de origem foi transferida: não dá para desfazer o cancelamento.');
    if (parent?.completed_at) throw conflict('A tarefa de origem foi concluída: não dá para desfazer o cancelamento.');
    // RN-08 e item 43: tarefa delegada não pode ser privada; se ficou privada depois do cancelamento, volta a ser visível.
    if (parent?.is_private) {
      await db.query('UPDATE cards SET is_private = false, updated_at = now() WHERE id = $1', [d.parent_card_id]);
      await logEvent(db, d.parent_card_id, actor.id, 'privacy_changed', { isPrivate: true }, { isPrivate: false, reason: 'delegated' });
    }
    const again = await one(db, `SELECT 1 FROM delegations WHERE parent_card_id = $1 AND id <> $2 AND status <> 'CANCELED'`, [d.parent_card_id, d.id]);
    if (again) throw conflict('A tarefa já foi delegada de novo: não dá para desfazer o cancelamento.');
  }
  const owner = await one(db, 'SELECT name, active FROM users WHERE id = $1', [card.owner_id]);
  if (!owner.active) throw conflict(`${owner.name} foi desativado(a): não dá para desfazer o cancelamento.`);
  if (d.cancel_prev_list_id) {
    const list = await one(
      db,
      `SELECT 1 FROM lists l JOIN boards b ON b.id = l.board_id
        WHERE l.id = $1 AND l.archived_at IS NULL AND b.archived_at IS NULL AND b.owner_id = $2`,
      [d.cancel_prev_list_id, card.owner_id],
    );
    if (!list) throw conflict(`A fase onde a tarefa estava no quadro de ${first(owner.name)} não existe mais: delegue a tarefa de novo.`);
  }
  // Duas etapas para manter o número: primeiro volta à fase ainda arquivada, depois sai do arquivo (cards_num não renumera).
  await db.query('UPDATE cards SET list_id = $2, position = coalesce($3, position), updated_at = now() WHERE id = $1', [card.id, d.cancel_prev_list_id, d.cancel_prev_position]);
  await db.query('UPDATE cards SET archived_at = NULL, updated_at = now() WHERE id = $1', [card.id]);
  await db.query(
    `UPDATE delegations SET status = $2, canceled_at = NULL, updated_at = now(),
       cancel_prev_status = NULL, cancel_prev_list_id = NULL, cancel_prev_position = NULL WHERE id = $1`,
    [d.id, d.cancel_prev_status],
  );
  await logEvent(db, card.id, actor.id, 'cancel_undone', undefined, { status: d.cancel_prev_status });
  await cascadeUndo(db, actor, card.id, canceledAt);
  if (d.parent_card_id) {
    const back = await one(db, 'UPDATE cards SET archived_at = NULL, updated_at = now() WHERE id = $1 AND archived_at IS NOT NULL RETURNING id', [d.parent_card_id]);
    await logEvent(db, d.parent_card_id, actor.id, 'child_cancel_undone', undefined, { childNum: card.num, ...(back ? { unarchived: true } : {}) });
  }
  // A devolvida já tinha saído da pessoa: o cancelamento desfeito não muda nada para ela.
  if (d.cancel_prev_status !== 'DECLINED') {
    await notify(db, card.owner_id, 'cancel_undone', `${first(actor.name)} desfez o cancelamento: a tarefa voltou para você`, cardRef(card));
  }
}

/** RN-29: redelegar tarefa devolvida mantém o código. */
export async function redelegate(db: Db, actor: Actor, delegationId: string, input: { toUserId: string; suggestedDue?: string | null; noPass?: boolean }) {
  const { d, card } = await delegatorDelegation(db, actor, delegationId);
  if (d.status !== 'DECLINED') throw conflict('Só é possível redelegar uma tarefa devolvida.');
  if (!(await isDirectReport(db, actor.id, input.toUserId))) throw forbidden('Você só pode delegar para um subordinado direto.');
  const due = input.suggestedDue === undefined ? card.due_date : input.suggestedDue;
  const noPass = input.noPass ?? d.no_pass;
  await db.query(
    `UPDATE delegations SET status = 'PENDING_ACCEPT', decline_reason = NULL, reopened = false, suggested_due = $2, no_pass = $3,
       nudged_at = NULL, nudge_count = 0, nudge_message = NULL, updated_at = now() WHERE id = $1`,
    [d.id, due, noPass],
  );
  await db.query(
    `UPDATE cards SET owner_id = $2, list_id = NULL, transferred_from_id = NULL, completed_at = NULL, due_date = $3,
       due_time = CASE WHEN $3::date IS NOT DISTINCT FROM due_date THEN due_time END, color = NULL, updated_at = now() WHERE id = $1`,
    [card.id, input.toUserId, due],
  );
  const to = await one(db, 'SELECT name FROM users WHERE id = $1', [input.toUserId]);
  await settleNotices(db, actor.id, card.id);
  await logEvent(db, card.id, actor.id, 'redelegated', undefined, { to: to.name, suggestedDue: due, ...(noPass ? { noPass } : {}) });
  await notify(db, input.toUserId, 'delegated', `${first(actor.name)} delegou: ${card.title}`, { ...cardRef(card), num: await numOf(db, card.id) });
}

/** Item 90: intervalo mínimo entre duas cobranças da mesma tarefa (evita aviso repetido por clique duplo ou insistência). */
export const NUDGE_MIN_MINUTES = 60;

/**
 * Item 90: cobrar a tarefa delegada. Quem recebeu ganha um aviso na hora (balão + sino + e-mail); a cobrança fica no log
 * e aparece na tarefa de quem recebeu ("Cobrada por ... em ..."). Só o delegador, com a delegação em aberto.
 */
export async function nudge(db: Db, actor: Actor, delegationId: string, message?: string) {
  const { d, card } = await delegatorDelegation(db, actor, delegationId);
  if (!['PENDING_ACCEPT', 'IN_PROGRESS'].includes(d.status)) throw conflict('Só é possível cobrar uma tarefa delegada que ainda está em aberto.');
  const owner = await one(db, 'SELECT name, active FROM users WHERE id = $1', [card.owner_id]);
  if (!owner.active) throw conflict(`${owner.name} foi desativado(a) e não recebe mais avisos.`);
  const recent = await one(
    db,
    `SELECT to_char(nudged_at AT TIME ZONE 'America/Sao_Paulo', 'HH24:MI') AS at FROM delegations
      WHERE id = $1 AND nudged_at > now() - make_interval(mins => $2)`,
    [d.id, NUDGE_MIN_MINUTES],
  );
  if (recent) throw conflict(`Você já cobrou esta tarefa às ${recent.at}. Espere pelo menos 1 hora para cobrar de novo.`);
  const msg = (message ?? '').trim() || null;
  const upd = await one(
    db,
    `UPDATE delegations SET nudged_at = now(), nudge_count = nudge_count + 1, nudge_message = $2, updated_at = now() WHERE id = $1
     RETURNING nudge_count`,
    [d.id, msg],
  );
  await logEvent(db, card.id, actor.id, 'nudged', undefined, { to: owner.name, count: upd.nudge_count, ...(msg ? { message: msg } : {}) });
  const late = card.due_date && (await one(db, `SELECT $1::date < (now() AT TIME ZONE 'America/Sao_Paulo')::date AS late`, [card.due_date])).late;
  const text = `${first(actor.name)} cobrou${late ? ' (prazo vencido)' : ''}: ${card.title}${msg ? ` · “${msg}”` : ''}`;
  await notify(db, card.owner_id, 'nudged', text, { ...cardRef(card), num: await numOf(db, card.id) });
  return { count: upd.nudge_count as number };
}

/** Item 41: só o delegador liga ou desliga a marca "não pode ser redelegada", enquanto a delegação está em aberto. */
export async function setNoPass(db: Db, actor: Actor, delegationId: string, noPass: boolean) {
  const { d, card } = await delegatorDelegation(db, actor, delegationId);
  if (['ACKED', 'CANCELED'].includes(d.status)) throw conflict('Esta delegação já foi encerrada.');
  if (d.no_pass === noPass) return;
  await db.query('UPDATE delegations SET no_pass = $2, updated_at = now() WHERE id = $1', [d.id, noPass]);
  await logEvent(db, card.id, actor.id, 'no_pass_changed', { noPass: d.no_pass }, { noPass });
  if (d.status !== 'DECLINED') {
    await notify(db, card.owner_id, 'no_pass',
      noPass ? `${first(actor.name)} pediu que você mesmo faça a tarefa: ela não pode ser redelegada` : `${first(actor.name)} liberou redelegar a tarefa`, cardRef(card));
  }
}

/** Destinos de transferência: subordinados diretos, colegas do mesmo nível com o mesmo superior e o superior direto. */
export async function transferTargets(db: Db, actor: Actor, delegatorId: string | null, noPass = false) {
  const rows = await many(
    db,
    `SELECT id, name, role_title, 'subordinate' AS relation FROM users WHERE manager_id = $1 AND active
     UNION ALL
     SELECT id, name, role_title, 'peer' FROM users WHERE $2::uuid IS NOT NULL AND manager_id = $2 AND level IS NOT DISTINCT FROM $3 AND id <> $1 AND active
     UNION ALL
     SELECT id, name, role_title, 'manager' FROM users WHERE id = $2 AND active`,
    [actor.id, actor.managerId, actor.level],
  );
  // Item 41: tarefa que não pode ser redelegada não vai para subordinado (seria outro jeito de delegar).
  return rows.filter((r) => r.id !== delegatorId && !(noPass && r.relation === 'subordinate'));
}

export async function transfer(db: Db, actor: Actor, cardId: string, toUserId: string) {
  const { row, role } = await loadCard(db, actor, cardId, { lock: true });
  if (role !== 'owner') throw forbidden('Só quem tem a tarefa pode transferi-la.');
  if (row.archived_at || row.completed_at) throw conflict('Tarefa concluída ou arquivada não pode ser transferida.');
  if (row.child_delegation_id && !['ACKED', 'CANCELED'].includes(row.child_status)) {
    throw conflict('Esta tarefa tem uma delegação em aberto. Cancele a delegação ou aguarde o ciente antes de transferir.');
  }
  const noPass = !!(row.d_id && row.d_no_pass);
  if (noPass && (await isDirectReport(db, actor.id, toUserId))) throw conflict(noPassMessage(row.d_delegator_name));
  const targets = await transferTargets(db, actor, row.d_delegator_id ?? null, noPass);
  if (!targets.some((t) => t.id === toUserId)) {
    throw forbidden('Você pode transferir apenas para um subordinado direto, um colega do mesmo nível ou seu superior direto.');
  }
  await db.query(
    'UPDATE cards SET owner_id = $2, list_id = NULL, transferred_from_id = $3, color = NULL, updated_at = now() WHERE id = $1',
    [cardId, toUserId, actor.id],
  );
  if (row.d_id && row.d_status === 'IN_PROGRESS') {
    await db.query(`UPDATE delegations SET status = 'PENDING_ACCEPT', updated_at = now() WHERE id = $1`, [row.d_id]);
  }
  const to = await one(db, 'SELECT name FROM users WHERE id = $1', [toUserId]);
  await logEvent(db, cardId, actor.id, 'transferred', { owner: actor.name }, { owner: to.name });
  await notify(db, toUserId, 'transferred', `${first(actor.name)} transferiu uma tarefa para você: ${row.title}`, { ...cardRef(row), num: await numOf(db, cardId) });
}

/** Tela Tarefas delegadas: o que precisa de ação e um grupo por pessoa, com contadores (RN-34, RN-35). */
export async function delegationsOverview(db: Db, actor: Actor, includeArchived: boolean) {
  const cards = await selectCards(
    db,
    `d.delegator_id = $1 ${includeArchived ? '' : 'AND c.archived_at IS NULL'}`,
    [actor.id],
    'c.due_date NULLS LAST, c.due_time NULLS LAST, c.seq',
  );
  const reports = await directReports(db, actor.id);
  const people = new Map<string, { id: string; name: string; roleTitle: string; direct: boolean }>();
  for (const r of reports) people.set(r.id, { id: r.id, name: r.name, roleTitle: r.role_title, direct: true });
  for (const c of cards) {
    if (!people.has(c.ownerId)) {
      const u = await one(db, 'SELECT id, name, role_title FROM users WHERE id = $1', [c.ownerId]);
      people.set(u.id, { id: u.id, name: u.name, roleTitle: u.role_title, direct: false });
    }
  }
  const ids = [...people.keys()];
  const ownCounts = ids.length
    ? await many(
        db,
        `SELECT c.owner_id, count(*)::int AS n FROM cards c LEFT JOIN delegations d ON d.card_id = c.id
          WHERE c.owner_id = ANY($1::uuid[]) AND d.id IS NULL AND c.archived_at IS NULL AND c.completed_at IS NULL AND NOT c.is_private
          GROUP BY c.owner_id`,
        [ids],
      )
    : [];
  const own = new Map(ownCounts.map((r) => [r.owner_id, r.n]));
  const clock = (await one(db, `SELECT (now() AT TIME ZONE 'America/Sao_Paulo')::date AS d, to_char(now() AT TIME ZONE 'America/Sao_Paulo', 'HH24:MI') AS t`))!;
  const today = clock.d as string;
  const now = clock.t as string;

  const groups = [...people.values()].map((p) => {
    const tasks = cards.filter((c) => c.ownerId === p.id);
    const active = tasks.filter((c) => !c.archivedAt);
    const open = active.filter((c) => ['PENDING_ACCEPT', 'IN_PROGRESS'].includes(c.delegation!.status));
    return {
      person: p,
      counts: {
        open: open.length,
        late: open.filter((c) => isLate(c, today, now)).length,
        awaitingAck: active.filter((c) => c.delegation!.status === 'AWAITING_ACK').length,
        declined: active.filter((c) => c.delegation!.status === 'DECLINED').length,
        own: own.get(p.id) ?? 0,
      },
      tasks,
    };
  });
  const needAction = cards.filter((c) => !c.archivedAt && ['AWAITING_ACK', 'DECLINED'].includes(c.delegation!.status));
  return { today, now, needAction, groups: groups.filter((g) => g.person.direct || g.tasks.length) };
}
