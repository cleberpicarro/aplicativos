import { one, many, type Db } from '../lib/db.js';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { subWhere, type Actor } from './actors.js';
import { loadCard, nextPosition, cardRef, numOf, isDiscarded } from './cards.js';
import { CARD_COLORS, ownList } from './boards.js';
import { logEvent } from './events.js';
import { notify } from './notify.js';
import { openChildOf, settleNotices } from './delegation.js';

const OPEN = ['PENDING_ACCEPT', 'IN_PROGRESS', 'AWAITING_ACK'];

/** Item 129: marca no log que a conclusão/arquivamento foi automático (ao dar ciente) ou da faxina, com o número da delegada. */
export type AutoClose = { auto: 'ack' | 'cleanup'; childNum: number; by?: string };

function fmtDate(d: string | null, time?: string | null) {
  if (!d) return 'sem prazo';
  const [y, m, day] = d.split('-');
  return `${day}/${m}/${y}${time ? ` ${time}` : ''}`;
}

/** Item 128: hora do prazo como 'HH:MM' (o banco devolve 'HH:MM:SS'); sem data, a hora não vale. */
export const hm = (date: string | null | undefined, time: string | null | undefined): string | null => (date && time ? time.slice(0, 5) : null);

export async function createCard(db: Db, actor: Actor, listId: string, title: string, description = '') {
  const clean = title.trim();
  if (!clean) throw badRequest('Informe o título da tarefa.');
  await ownList(db, actor, listId);
  return insertCard(db, actor, listId, clean, description.trim());
}

async function insertCard(db: Db, actor: Actor, listId: string, title: string, description: string) {
  const position = await nextPosition(db, 'SELECT max(position) AS max FROM cards WHERE list_id = $1', [listId]);
  const c = await one(
    db,
    `INSERT INTO cards (owner_id, list_id, position, title, description, created_by) VALUES ($1, $2, $3, $4, $5, $1) RETURNING id, code, num, title`,
    [actor.id, listId, position, title, description],
  );
  await logEvent(db, c.id, actor.id, 'created', undefined, description ? { title, description } : { title });
  return c;
}

/** Item 30: uma tarefa por linha, na ordem do texto, no fim da fase. Tudo ou nada. */
export const MAX_BATCH = 50;
export async function createCards(db: Db, actor: Actor, listId: string, titles: string[]) {
  const clean = titles.map((t) => t.trim()).filter(Boolean);
  if (!clean.length) throw badRequest('Informe o título da tarefa.');
  if (clean.length > MAX_BATCH) throw badRequest(`Crie no máximo ${MAX_BATCH} tarefas de uma vez.`);
  await ownList(db, actor, listId);
  const cards = [];
  for (const t of clean) cards.push(await insertCard(db, actor, listId, t, ''));
  return { cards };
}

/**
 * Item 30: “Desfazer” logo depois de criar várias tarefas. O código nunca é reutilizado e o log não se apaga,
 * então a tarefa não some: é arquivada. Só vale para tarefa própria, criada pela pessoa há pouco
 * e que não foi mexida por mais ninguém (sem delegação nem transferência); as outras ficam como estão.
 */
export async function undoCreate(db: Db, actor: Actor, ids: string[]) {
  const unique = [...new Set(ids)];
  const own = await one<{ n: number }>(db, 'SELECT count(*)::int AS n FROM cards WHERE id = ANY($1::uuid[]) AND owner_id = $2 AND created_by = $2', [unique, actor.id]);
  if (own!.n !== unique.length) throw forbidden('Só quem criou as tarefas pode desfazer a criação.');
  const rows = await many<{ id: string }>(
    db,
    `SELECT c.id FROM cards c
      WHERE c.id = ANY($1::uuid[]) AND c.owner_id = $2 AND c.created_by = $2 AND c.archived_at IS NULL
        AND c.transferred_from_id IS NULL AND c.created_at > now() - interval '15 minutes'
        AND NOT EXISTS (SELECT 1 FROM delegations d WHERE d.card_id = c.id OR d.parent_card_id = c.id)
      FOR UPDATE`,
    [unique, actor.id],
  );
  for (const r of rows) {
    await db.query('UPDATE cards SET archived_at = now(), updated_at = now() WHERE id = $1', [r.id]);
    await logEvent(db, r.id, actor.id, 'archived', undefined, { undo: true });
  }
  return { archived: rows.length };
}

export interface CardPatch {
  title?: string;
  description?: string;
  dueDate?: string | null;
  /** Item 128: hora opcional do prazo ('HH:MM'); null tira a hora. */
  dueTime?: string | null;
  isPrivate?: boolean;
  color?: string | null;
  /** Item 103: null tira a repetição. */
  repeat?: { kind: RepeatKind; n?: number | null } | null;
}

export async function updateCard(db: Db, actor: Actor, cardId: string, patch: CardPatch) {
  const { row, role } = await loadCard(db, actor, cardId, { lock: true });
  if (role !== 'owner') throw forbidden('Só quem tem a tarefa pode editá-la.');
  if (row.archived_at) throw conflict('Tarefa arquivada não pode ser editada.');

  if (patch.title !== undefined && patch.title.trim() !== row.title) {
    const t = patch.title.trim();
    if (!t) throw badRequest('O título não pode ficar vazio.');
    await db.query('UPDATE cards SET title = $2, updated_at = now() WHERE id = $1', [cardId, t]);
    await logEvent(db, cardId, actor.id, 'title_changed', { title: row.title }, { title: t });
  }
  if (patch.description !== undefined && patch.description !== row.description) {
    await db.query('UPDATE cards SET description = $2, updated_at = now() WHERE id = $1', [cardId, patch.description]);
    await logEvent(db, cardId, actor.id, 'description_changed', { description: row.description }, { description: patch.description });
  }
  // Item 128: data e hora do prazo mudam juntas. Tirar a data tira a hora; mudar só a data mantém a hora.
  const beforeTime = hm(row.due_date, row.due_time);
  const newDate = patch.dueDate !== undefined ? patch.dueDate : row.due_date;
  if (patch.dueTime && !newDate) throw badRequest('Escolha a data do prazo antes da hora.');
  const newTime = newDate ? (patch.dueTime !== undefined ? patch.dueTime : beforeTime) : null;
  if (newDate !== row.due_date || newTime !== beforeTime) {
    await db.query('UPDATE cards SET due_date = $2, due_time = $3, updated_at = now() WHERE id = $1', [cardId, newDate, newTime]);
    const withTime = beforeTime || newTime;
    await logEvent(db, cardId, actor.id, 'due_changed', { dueDate: row.due_date, ...(withTime ? { dueTime: beforeTime } : {}) }, { dueDate: newDate, ...(withTime ? { dueTime: newTime } : {}) });
    if (row.d_id && OPEN.includes(row.d_status)) {
      await notify(db, row.d_delegator_id, 'due_changed', `${actor.name.split(' ')[0]} alterou o prazo para ${fmtDate(newDate, newTime)} (antes ${fmtDate(row.due_date, beforeTime)})`, cardRef(row));
    }
  }
  // Item 38: a cor do cartão é só aparência e só de quem tem a tarefa: não entra no log.
  if (patch.color !== undefined && patch.color !== row.color) {
    // Item 127: vermelho não é cor de cartão (fica só para o destaque de atrasada).
    if (patch.color !== null && !(CARD_COLORS as readonly string[]).includes(patch.color)) throw badRequest('Cor inválida.');
    await db.query('UPDATE cards SET color = $2 WHERE id = $1', [cardId, patch.color]);
  }
  if (patch.repeat !== undefined) await setRepeat(db, actor, row, patch.repeat);
  if (patch.isPrivate !== undefined && patch.isPrivate !== row.is_private) {
    // Item 72: só a própria pessoa decide o que é privado; o substituto não liga nem desliga.
    if (actor.sub) throw forbidden('Só a própria pessoa marca ou desmarca uma tarefa como privada.');
    // RN-08 e item 43: tarefa que tem ou teve delegação (recebida ou delegada, menos a cancelada) não pode ser privada.
    if (patch.isPrivate && (row.d_id || (await one(db, `SELECT 1 FROM delegations WHERE parent_card_id = $1 AND status <> 'CANCELED'`, [cardId])))) {
      throw conflict('Uma tarefa delegada não pode ser privada.');
    }
    await db.query('UPDATE cards SET is_private = $2, updated_at = now() WHERE id = $1', [cardId, patch.isPrivate]);
    await logEvent(db, cardId, actor.id, 'privacy_changed', { isPrivate: row.is_private }, { isPrivate: patch.isPrivate });
  }
}

/**
 * Move a tarefa para uma fase de qualquer quadro da pessoa (item 16).
 * `place` coloca no topo ou no fim da fase (item 10); `position` é usada pelo arrastar.
 */
export async function moveCard(db: Db, actor: Actor, cardId: string, listId: string, position?: number, place?: 'top' | 'end') {
  const { row, role } = await loadCard(db, actor, cardId, { lock: true });
  if (role !== 'owner') throw forbidden();
  if (row.archived_at) throw conflict('Tarefa arquivada não pode ser movida.');
  if (!row.list_id) throw conflict('Organize a tarefa pela caixa de entrada primeiro.');
  const list = await ownList(db, actor, listId);
  let pos = position;
  if (pos === undefined) {
    const r = await one<{ min: number | null; max: number | null }>(
      db, 'SELECT min(position) AS min, max(position) AS max FROM cards WHERE list_id = $1 AND id <> $2 AND archived_at IS NULL', [listId, cardId],
    );
    pos = place === 'top' ? (r?.min ?? 1) - 1 : (r?.max ?? 0) + 1;
  }
  await db.query('UPDATE cards SET list_id = $2, position = $3, updated_at = now() WHERE id = $1', [cardId, listId, pos]);
  if (row.list_id !== listId) {
    const from = await one(db, 'SELECT l.name AS list, b.name AS board, b.id AS board_id FROM lists l JOIN boards b ON b.id = l.board_id WHERE l.id = $1', [row.list_id]);
    const to = await one(db, 'SELECT name FROM boards WHERE id = $1', [list.board_id]);
    const otherBoard = from && from.board_id !== list.board_id;
    // Item 37: em outro quadro a tarefa recebe o próximo número de lá; o log guarda o número antigo.
    await logEvent(db, cardId, actor.id, 'moved',
      otherBoard ? { board: from.board, list: from.list, num: row.num } : { list: from?.list ?? null },
      otherBoard ? { board: to.name, list: list.name, num: await numOf(db, cardId) } : { list: list.name });
  }
}

/** `auto` (item 129): conclusão feita pelo sistema (ciente na delegada ou faxina); fica marcada no log. */
export async function completeCard(db: Db, actor: Actor, cardId: string, auto?: AutoClose) {
  const { row, role } = await loadCard(db, actor, cardId, { lock: true });
  if (role !== 'owner') throw forbidden();
  if (row.archived_at) throw conflict('Tarefa arquivada.');
  if (row.completed_at) throw conflict('A tarefa já está concluída.');
  if (row.d_id) {
    if (row.d_status !== 'IN_PROGRESS') throw conflict('Aceite a tarefa na caixa de entrada antes de concluí-la.');
    // Item 122: tarefa recebida e repassada a alguém da equipe só é concluída depois que essa delegação terminar.
    const open = await openChildOf(db, cardId);
    if (open) throw conflict(`Você delegou esta tarefa para ${open.owner_name}. Dê o ciente, retome ou cancele essa delegação antes de concluir.`);
    await settleNotices(db, row.d_delegator_id, cardId, ['completed']);
    await db.query(`UPDATE delegations SET status = 'AWAITING_ACK', reopened = false, updated_at = now() WHERE id = $1`, [row.d_id]);
    await notify(db, row.d_delegator_id, 'completed', `${actor.name.split(' ')[0]} concluiu a tarefa: aguardando seu ciente`, cardRef(row));
  } else if (!row.list_id) {
    throw conflict('Organize a tarefa pela caixa de entrada primeiro.');
  }
  await db.query('UPDATE cards SET completed_at = now(), updated_at = now() WHERE id = $1', [cardId]);
  await logEvent(db, cardId, actor.id, 'completed', undefined, auto);
  const next = row.repeat_kind && !row.d_id ? await createRepeat(db, actor, row) : null;
  return { next };
}

export async function uncompleteCard(db: Db, actor: Actor, cardId: string) {
  const { row, role } = await loadCard(db, actor, cardId, { lock: true });
  if (role !== 'owner') throw forbidden();
  if (row.archived_at) throw conflict('Tarefa arquivada.');
  if (!row.completed_at) throw conflict('A tarefa não está concluída.');
  if (row.d_id) {
    if (row.d_status !== 'AWAITING_ACK') throw conflict('Não é possível desfazer a conclusão agora.');
    await db.query(`UPDATE delegations SET status = 'IN_PROGRESS', updated_at = now() WHERE id = $1`, [row.d_id]);
    // Item 122: quem delegou recebeu "concluiu: aguardando seu ciente". Esse aviso deixa de valer e ele fica sabendo.
    await settleNotices(db, row.d_delegator_id, cardId, ['completed']);
    await notify(db, row.d_delegator_id, 'completion_undone', `${actor.name.split(' ')[0]} desfez a conclusão: a tarefa voltou para andamento`, cardRef(row));
  }
  await db.query('UPDATE cards SET completed_at = NULL, updated_at = now() WHERE id = $1', [cardId]);
  await logEvent(db, cardId, actor.id, 'completion_undone');
  // Item 103: desfazer a conclusão tira a próxima repetição, se ninguém mexeu nela (descartada, como no item 82).
  if (row.repeat_next_id) {
    const n = await one(
      db,
      `SELECT c.id, c.repeat_kind, c.repeat_n FROM cards c WHERE c.id = $1 AND c.owner_id = $2 AND c.archived_at IS NULL AND c.completed_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM delegations d WHERE d.card_id = c.id OR d.parent_card_id = c.id)
          AND NOT EXISTS (SELECT 1 FROM comments m WHERE m.card_id = c.id) FOR UPDATE`,
      [row.repeat_next_id, actor.id],
    );
    if (n) {
      await db.query('UPDATE cards SET archived_at = now(), updated_at = now(), repeat_kind = NULL, repeat_n = NULL WHERE id = $1', [n.id]);
      await logEvent(db, n.id, actor.id, 'discarded', undefined, { board: true, repeatUndone: true });
      await db.query('UPDATE cards SET repeat_next_id = NULL, repeat_kind = $2, repeat_n = $3 WHERE id = $1', [cardId, n.repeat_kind, n.repeat_n]);
    }
  }
}

/* ---------- tarefas que se repetem (item 103) ---------- */

export const REPEAT_KINDS = ['uteis', 'semanal', 'mensal', 'dias'] as const;
export type RepeatKind = (typeof REPEAT_KINDS)[number];

function repeatOk(kind: RepeatKind, n: number | null | undefined): number | null {
  if (kind === 'uteis') return null;
  const v = Number(n);
  const [min, max] = kind === 'semanal' ? [1, 7] : kind === 'mensal' ? [1, 31] : [1, 365];
  if (!Number.isInteger(v) || v < min || v > max) throw badRequest('Repetição inválida.');
  return v;
}

async function setRepeat(db: Db, actor: Actor, row: any, rep: { kind: RepeatKind; n?: number | null } | null) {
  const kind = rep?.kind ?? null;
  const n = rep ? repeatOk(rep.kind, rep.n) : null;
  if (kind === (row.repeat_kind ?? null) && n === (row.repeat_n ?? null)) return;
  if (kind && row.d_id) throw conflict('Tarefa recebida por delegação não se repete: quem delegou decide.');
  await db.query('UPDATE cards SET repeat_kind = $2, repeat_n = $3, updated_at = now() WHERE id = $1', [row.id, kind, n]);
  await logEvent(db, row.id, actor.id, 'repeat_changed', { repeat: row.repeat_kind ? { kind: row.repeat_kind, n: row.repeat_n } : null }, { repeat: kind ? { kind, n } : null });
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86400_000);

/** Próximo prazo, sempre depois de hoje e depois do prazo atual (concluir atrasada não cria outra já atrasada). */
export function nextDue(kind: RepeatKind, n: number | null, due: string | null, today: string): string {
  const base = new Date(`${due && due > today ? due : today}T12:00:00Z`);
  if (kind === 'dias') {
    let d = new Date(`${due ?? today}T12:00:00Z`);
    do d = addDays(d, n!); while (iso(d) <= today);
    return iso(d);
  }
  let d = addDays(base, 1);
  if (kind === 'uteis') {
    while ([0, 6].includes(d.getUTCDay())) d = addDays(d, 1);
    return iso(d);
  }
  if (kind === 'semanal') {
    while (((d.getUTCDay() + 6) % 7) + 1 !== n) d = addDays(d, 1);
    return iso(d);
  }
  // mensal: o dia n deste mês (se ainda vier) ou do próximo; em mês curto, o último dia.
  for (let k = 0; k < 3; k++) {
    const y = base.getUTCFullYear();
    const m = base.getUTCMonth() + k;
    const last = new Date(Date.UTC(y, m + 1, 0, 12)).getUTCDate();
    const cand = new Date(Date.UTC(y, m, Math.min(n!, last), 12));
    if (iso(cand) > iso(base)) return iso(cand);
  }
  throw new Error('repetição mensal sem data');
}

async function createRepeat(db: Db, actor: Actor, row: any) {
  const today = (await one(db, `SELECT (now() AT TIME ZONE 'America/Sao_Paulo')::date::text AS d`))!.d as string;
  const due = nextDue(row.repeat_kind, row.repeat_n, row.due_date, today);
  // Fica na mesma fase, no topo da parte aberta (logo acima da que foi concluída).
  const listId = row.list_id;
  if (!listId) return null;
  const c = await one(
    db,
    `INSERT INTO cards (owner_id, list_id, position, title, description, created_by, due_date, due_time, color, is_private, repeat_kind, repeat_n)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id, code, num, title, due_date`,
    [row.owner_id, listId, row.position - 0.5, row.title, row.description, actor.id, due, hm(row.due_date, row.due_time), row.color, row.is_private, row.repeat_kind, row.repeat_n],
  );
  await db.query(
    `INSERT INTO checklist_items (card_id, text, done, position) SELECT $2, text, false, position FROM checklist_items WHERE card_id = $1`,
    [row.id, c.id],
  );
  await db.query('UPDATE cards SET repeat_kind = NULL, repeat_n = NULL, repeat_next_id = $2 WHERE id = $1', [row.id, c.id]);
  await logEvent(db, c.id, actor.id, 'created', undefined, { title: row.title, repeatFrom: { id: row.id, num: row.num } });
  await logEvent(db, row.id, actor.id, 'repeat_next', undefined, { id: c.id, num: c.num, dueDate: due });
  return { id: c.id, num: c.num, dueDate: due as string };
}

/* ---------- arquivar tarefa concluída (item 23) ---------- */

const CHILD_OPEN = `SELECT 1 FROM delegations WHERE parent_card_id = $1 AND status IN ('PENDING_ACCEPT','IN_PROGRESS','AWAITING_ACK','DECLINED')`;

/** Só tarefa própria: a recebida por delegação é arquivada por quem delegou, ao dar o ciente. */
function assertArchivable(row: any, role: string) {
  if (role !== 'owner') throw forbidden();
  if (row.d_id) throw conflict('Quem arquiva esta tarefa é quem a delegou, ao dar o ciente.');
}

export async function archiveCard(db: Db, actor: Actor, cardId: string, auto?: AutoClose) {
  const { row, role } = await loadCard(db, actor, cardId, { lock: true });
  assertArchivable(row, role);
  if (row.archived_at) throw conflict('A tarefa já está arquivada.');
  if (!row.completed_at) throw conflict('Conclua a tarefa antes de arquivá-la.');
  if (await one(db, CHILD_OPEN, [cardId])) throw conflict('Esta tarefa tem uma delegação em aberto. Dê o ciente ou cancele a delegação antes de arquivar.');
  await db.query('UPDATE cards SET archived_at = now(), updated_at = now() WHERE id = $1', [cardId]);
  await logEvent(db, cardId, actor.id, 'archived', undefined, auto);
}

export async function unarchiveCard(db: Db, actor: Actor, cardId: string) {
  const { row, role } = await loadCard(db, actor, cardId, { lock: true });
  assertArchivable(row, role);
  if (!row.archived_at) throw conflict('A tarefa não está arquivada.');
  // Item 50: a tarefa descartada volta para a caixa de entrada, com o mesmo número.
  if (isDiscarded(row)) {
    await db.query('UPDATE cards SET archived_at = NULL, updated_at = now() WHERE id = $1', [cardId]);
    await logEvent(db, cardId, actor.id, 'unarchived', undefined, { inbox: true });
    return;
  }
  // Volta para a mesma fase; se ela foi arquivada, para a primeira fase do mesmo quadro (ou do primeiro quadro).
  const target = await one<{ id: string }>(
    db,
    `SELECT l.id FROM lists l JOIN boards b ON b.id = l.board_id
      WHERE b.owner_id = $2 AND l.archived_at IS NULL AND b.archived_at IS NULL
      ORDER BY coalesce(l.id = $1, false) DESC, coalesce(l.board_id = (SELECT board_id FROM lists WHERE id = $1), false) DESC, b.position, l.position LIMIT 1`,
    [row.list_id, actor.id],
  );
  if (!target) throw conflict('Crie um quadro antes de desarquivar a tarefa.');
  // Na mesma fase, volta ao lugar onde estava (o "Desfazer" fica exato); em outra, entra no fim.
  const position = target.id === row.list_id
    ? row.position
    : await nextPosition(db, 'SELECT max(position) AS max FROM cards WHERE list_id = $1 AND archived_at IS NULL', [target.id]);
  await db.query('UPDATE cards SET archived_at = NULL, list_id = $2, position = $3, updated_at = now() WHERE id = $1', [cardId, target.id, position]);
  await logEvent(db, cardId, actor.id, 'unarchived');
}

/* ---------- descartar da caixa de entrada (item 50) ---------- */

/** Quantas tarefas dá para descartar (ou trazer de volta) de uma vez. */
export const MAX_DISCARD = 1000;

/**
 * Tira tarefas da caixa de entrada sem concluir: elas vão para Arquivadas como "descartadas" e podem voltar.
 * Só tarefa própria: a recebida por delegação se devolve (com justificativa), porque quem delegou espera por ela.
 * Tudo ou nada: se uma delas não puder ser descartada, nenhuma é.
 */
export async function discardFromInbox(db: Db, actor: Actor, ids: string[]) {
  const unique = [...new Set(ids)];
  for (const id of unique) {
    const { row, role } = await loadCard(db, actor, id, { lock: true });
    if (role !== 'owner') throw forbidden('Só quem tem a tarefa pode descartá-la.');
    if (row.list_id || row.archived_at) throw conflict(`A tarefa “${row.title}” não está na sua caixa de entrada.`);
    if (row.d_id) {
      throw conflict(row.transferred_from_id
        ? `A tarefa “${row.title}” foi delegada por ${row.d_delegator_name}: ela não pode ser descartada. Você pode transferi-la.`
        : `A tarefa “${row.title}” foi delegada por ${row.d_delegator_name}: use Devolver, com a justificativa.`);
    }
    if (await one(db, CHILD_OPEN, [id])) throw conflict(`A tarefa “${row.title}” tem uma delegação em aberto.`);
  }
  for (const id of unique) {
    await db.query('UPDATE cards SET archived_at = now(), updated_at = now() WHERE id = $1', [id]);
    await logEvent(db, id, actor.id, 'discarded');
  }
  return { discarded: unique.length, ids: unique };
}

/**
 * Item 82: descartar uma tarefa de dentro dela, no quadro (sem concluir). Ela vai para Arquivadas como "descartada",
 * guarda a fase e a posição e, ao ser desarquivada (ou no Desfazer), volta ao mesmo lugar com o mesmo número.
 * Só tarefa própria e aberta, sem delegação recebida nem repassada em aberto. Na caixa de entrada, vale o item 50.
 */
export async function discardCard(db: Db, actor: Actor, cardId: string) {
  const { row, role } = await loadCard(db, actor, cardId, { lock: true });
  if (role !== 'owner') throw forbidden('Só quem tem a tarefa pode descartá-la.');
  if (!row.list_id && !row.archived_at) return discardFromInbox(db, actor, [cardId]);
  if (row.archived_at) throw conflict('A tarefa já está arquivada.');
  if (row.d_id) {
    throw conflict(row.transferred_from_id
      ? `Esta tarefa veio de ${row.d_delegator_name}: ela não pode ser descartada. Você pode transferi-la.`
      : `Esta tarefa foi delegada por ${row.d_delegator_name}: use Devolver, com a justificativa.`);
  }
  if (row.completed_at) throw conflict('A tarefa está concluída: use Arquivar.');
  if (await one(db, CHILD_OPEN, [cardId])) throw conflict('Esta tarefa tem uma delegação em aberto. Cancele a delegação antes de descartar.');
  await db.query('UPDATE cards SET archived_at = now(), updated_at = now() WHERE id = $1', [cardId]);
  await logEvent(db, cardId, actor.id, 'discarded', undefined, { board: true });
  return { discarded: 1, ids: [cardId] };
}

/** "Desfazer" do descartar: as tarefas voltam para a caixa de entrada. */
export async function restoreDiscarded(db: Db, actor: Actor, ids: string[]) {
  const unique = [...new Set(ids)];
  for (const id of unique) {
    const { row, role } = await loadCard(db, actor, id, { lock: true });
    if (role !== 'owner') throw forbidden();
    if (!isDiscarded(row)) throw conflict(`A tarefa “${row.title}” não está descartada.`);
  }
  for (const id of unique) {
    await db.query('UPDATE cards SET archived_at = NULL, updated_at = now() WHERE id = $1', [id]);
    await logEvent(db, id, actor.id, 'unarchived', undefined, { inbox: true });
  }
  return { restored: unique.length };
}

/** Menu da fase: arquiva de uma vez as tarefas concluídas que a pessoa pode arquivar. */
export async function archiveDoneInList(db: Db, actor: Actor, listId: string) {
  await ownList(db, actor, listId);
  const rows = await many<{ id: string }>(
    db,
    `SELECT c.id FROM cards c
      WHERE c.list_id = $1 AND c.owner_id = $2 AND c.archived_at IS NULL AND c.completed_at IS NOT NULL${subWhere(actor)}
        AND NOT EXISTS (SELECT 1 FROM delegations d WHERE d.card_id = c.id)
        AND NOT EXISTS (SELECT 1 FROM delegations x WHERE x.parent_card_id = c.id AND x.status IN ('PENDING_ACCEPT','IN_PROGRESS','AWAITING_ACK','DECLINED'))
      FOR UPDATE`,
    [listId, actor.id],
  );
  for (const r of rows) {
    await db.query('UPDATE cards SET archived_at = now(), updated_at = now() WHERE id = $1', [r.id]);
    await logEvent(db, r.id, actor.id, 'archived');
  }
  return { archived: rows.length, ids: rows.map((r) => r.id) };
}

/* ---------- checklist (só quem tem a tarefa edita) ---------- */

async function ownerOpenCard(db: Db, actor: Actor, cardId: string) {
  const { row, role } = await loadCard(db, actor, cardId, { lock: true });
  if (role !== 'owner') throw forbidden('Só quem tem a tarefa edita o checklist.');
  if (row.archived_at) throw conflict('Tarefa arquivada.');
  return row;
}

export async function addChecklistItem(db: Db, actor: Actor, cardId: string, text: string) {
  await ownerOpenCard(db, actor, cardId);
  const t = text.trim();
  if (!t) throw badRequest('Escreva o item.');
  const position = await nextPosition(db, 'SELECT max(position) AS max FROM checklist_items WHERE card_id = $1', [cardId]);
  const item = await one(db, 'INSERT INTO checklist_items (card_id, text, position) VALUES ($1, $2, $3) RETURNING id, text, done, position', [cardId, t, position]);
  await logEvent(db, cardId, actor.id, 'checklist_added', undefined, { text: t });
  return item;
}

export async function updateChecklistItem(db: Db, actor: Actor, cardId: string, itemId: string, patch: { text?: string; done?: boolean }) {
  await ownerOpenCard(db, actor, cardId);
  const item = await one(db, 'SELECT * FROM checklist_items WHERE id = $1 AND card_id = $2', [itemId, cardId]);
  if (!item) throw notFound('Item não encontrado.');
  if (patch.text !== undefined && patch.text.trim() !== item.text) {
    if (!patch.text.trim()) throw badRequest('O item não pode ficar vazio.');
    await db.query('UPDATE checklist_items SET text = $2, updated_at = now() WHERE id = $1', [itemId, patch.text.trim()]);
    await logEvent(db, cardId, actor.id, 'checklist_edited', { text: item.text }, { text: patch.text.trim() });
  }
  if (patch.done !== undefined && patch.done !== item.done) {
    await db.query('UPDATE checklist_items SET done = $2, updated_at = now() WHERE id = $1', [itemId, patch.done]);
    await logEvent(db, cardId, actor.id, patch.done ? 'checklist_checked' : 'checklist_unchecked', undefined, { text: item.text });
  }
}

export async function deleteChecklistItem(db: Db, actor: Actor, cardId: string, itemId: string) {
  await ownerOpenCard(db, actor, cardId);
  const item = await one(db, 'DELETE FROM checklist_items WHERE id = $1 AND card_id = $2 RETURNING text', [itemId, cardId]);
  if (!item) throw notFound('Item não encontrado.');
  await logEvent(db, cardId, actor.id, 'checklist_removed', { text: item.text });
}

/* ---------- comentários (dono e delegador; não editáveis) ---------- */

export async function addComment(db: Db, actor: Actor, cardId: string, body: string) {
  const { row, role } = await loadCard(db, actor, cardId, { lock: true });
  if (role === 'auditor') throw forbidden('Só quem tem a tarefa ou quem a delegou pode comentar.');
  if (row.archived_at) throw conflict('Tarefa arquivada não recebe comentários.');
  const b = body.trim();
  if (!b) throw badRequest('Escreva o comentário.');
  const c = await one(db, 'INSERT INTO comments (card_id, author_id, body) VALUES ($1, $2, $3) RETURNING id, body, created_at', [cardId, actor.id, b]);
  await logEvent(db, cardId, actor.id, 'comment_added', undefined, { body: b, commentId: c.id });
  return c;
}

/* ---------- item 124: editar, excluir e concluir comentários ---------- */

/** Quem tem a tarefa ou quem a delegou, com a tarefa aberta (não arquivada); devolve o comentário travado. */
async function commentFor(db: Db, actor: Actor, cardId: string, commentId: string) {
  const { row, role } = await loadCard(db, actor, cardId, { lock: true });
  if (role === 'auditor') throw forbidden('Só quem tem a tarefa ou quem a delegou mexe nos comentários.');
  if (row.archived_at) throw conflict('Tarefa arquivada não muda mais.');
  const cm = await one(db, 'SELECT * FROM comments WHERE id = $1 AND card_id = $2 FOR UPDATE', [commentId, cardId]);
  if (!cm) throw notFound('Comentário não encontrado.');
  if (cm.deleted_at) throw conflict('Este comentário foi excluído.');
  return cm;
}

/** Editar e excluir: só o autor. O substituto mexe só no que ele mesmo escreveu, e a pessoa não mexe no que o substituto escreveu. */
function ownComment(actor: Actor, cm: any) {
  const via = actor.sub?.id ?? null;
  if (cm.author_id !== actor.id || (cm.via_user_id ?? null) !== via) throw forbidden('Só quem escreveu o comentário pode mudá-lo.');
}

export async function editComment(db: Db, actor: Actor, cardId: string, commentId: string, body: string) {
  const cm = await commentFor(db, actor, cardId, commentId);
  ownComment(actor, cm);
  if (cm.kind === 'returned') throw conflict('A justificativa da devolução são palavras de quem devolveu e não pode ser editada.');
  const b = body.trim();
  if (!b) throw badRequest('Escreva o comentário.');
  if (cm.kind === 'reopen' && b.length < 3) throw badRequest('Explique o motivo da reabertura.');
  if (b === cm.body) return { ok: true };
  await db.query('UPDATE comments SET body = $2, edited_at = now() WHERE id = $1', [commentId, b]);
  await logEvent(db, cardId, actor.id, 'comment_edited', { body: cm.body }, { body: b, commentId });
  return { ok: true };
}

export async function deleteComment(db: Db, actor: Actor, cardId: string, commentId: string) {
  const cm = await commentFor(db, actor, cardId, commentId);
  ownComment(actor, cm);
  if (cm.kind === 'reopen') throw conflict('O motivo da reabertura é obrigatório e não pode ser excluído. Você pode corrigir o texto.');
  if (cm.kind === 'returned') throw conflict('A justificativa da devolução não pode ser excluída.');
  // deleted_by/done_by: quem de fato agiu (na substituição, o substituto).
  await db.query('UPDATE comments SET deleted_at = now(), deleted_by = $2 WHERE id = $1', [commentId, actor.sub?.id ?? actor.id]);
  await logEvent(db, cardId, actor.id, 'comment_deleted', { body: cm.body }, { commentId });
  return { ok: true };
}

/** Concluir (ou reabrir) um comentário: qualquer um que pode comentar, em qualquer comentário. Não mexe na tarefa. */
export async function setCommentDone(db: Db, actor: Actor, cardId: string, commentId: string, done: boolean) {
  const cm = await commentFor(db, actor, cardId, commentId);
  if (!!cm.done_at === done) return { ok: true };
  if (done) await db.query('UPDATE comments SET done_at = now(), done_by = $2 WHERE id = $1', [commentId, actor.sub?.id ?? actor.id]);
  else await db.query('UPDATE comments SET done_at = NULL, done_by = NULL WHERE id = $1', [commentId]);
  await logEvent(db, cardId, actor.id, done ? 'comment_done' : 'comment_undone', undefined, { body: cm.body, commentId });
  return { ok: true };
}

export async function cardEvents(db: Db, cardId: string) {
  return many(
    db,
    `SELECT e.id, e.type, e.before, e.after, e.created_at, u.name AS actor_name, v.name AS via_name
       FROM card_events e LEFT JOIN users u ON u.id = e.actor_id LEFT JOIN users v ON v.id = e.via_user_id
      WHERE e.card_id = $1 ORDER BY e.created_at, e.id`,
    [cardId],
  );
}
