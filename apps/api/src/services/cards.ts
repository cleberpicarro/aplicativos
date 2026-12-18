import { priorityOf } from './phase.js';
import { one, many, type Db } from '../lib/db.js';
import { notFound } from '../lib/errors.js';
import { canSeeLog, subSees, type Actor } from './actors.js';
import { listFollowers } from './followers.js';

/**
 * Item 128: atrasada = prazo de um dia que já passou, ou de hoje com hora que já passou (`now` = 'HH:MM' em Brasília).
 * Sem hora, a tarefa de hoje só fica atrasada amanhã, como sempre.
 */
export const isLate = (c: { dueDate: string | null; dueTime?: string | null }, today: string, now: string) =>
  !!c.dueDate && (c.dueDate < today || (c.dueDate === today && !!c.dueTime && c.dueTime < now));

/** Item 127: cartão que ficou vermelho antes da mudança aparece e viaja como laranja (o banco guarda o que estava). */
export const cardColor = (c: string | null | undefined): string | null => (c === 'vermelho' ? 'laranja' : c ?? null);

export type ViewerRole = 'owner' | 'delegator' | 'auditor';

/** Linha completa do cartão: delegação recebida, delegação para baixo (filho) e contagem do checklist. */
export const CARD_SELECT = `
  SELECT c.*, l.board_id, bo.name AS board_name, o.name AS owner_name,
    d.id AS d_id, d.status AS d_status, d.reopened AS d_reopened, d.delegator_id AS d_delegator_id,
    du.name AS d_delegator_name, d.suggested_due AS d_suggested_due, d.decline_reason AS d_decline_reason, d.no_pass AS d_no_pass,
    d.nudged_at AS d_nudged_at, d.nudge_count AS d_nudge_count, d.nudge_message AS d_nudge_message,
    tf.name AS transferred_from_name,
    pc.code AS parent_code, pc.num AS parent_num,
    ch.id AS child_delegation_id, ch.card_id AS child_card_id, ch.status AS child_status, ch.reopened AS child_reopened, ch.no_pass AS child_no_pass, ch.nudged_at AS child_nudged_at, ch.nudge_count AS child_nudge_count,
    chc.code AS child_code, chc.num AS child_num, cho.name AS child_owner_name,
    (SELECT count(*) FROM checklist_items i WHERE i.card_id = c.id)::int AS cl_total,
    (SELECT count(*) FROM checklist_items i WHERE i.card_id = c.id AND i.done)::int AS cl_done
  FROM cards c
  JOIN users o ON o.id = c.owner_id
  LEFT JOIN lists l ON l.id = c.list_id
  LEFT JOIN boards bo ON bo.id = l.board_id
  LEFT JOIN delegations d ON d.card_id = c.id
  LEFT JOIN users du ON du.id = d.delegator_id
  LEFT JOIN users tf ON tf.id = c.transferred_from_id
  LEFT JOIN cards pc ON pc.id = d.parent_card_id
  LEFT JOIN LATERAL (
    SELECT * FROM delegations x WHERE x.parent_card_id = c.id AND x.status <> 'CANCELED'
    ORDER BY x.created_at DESC LIMIT 1
  ) ch ON true
  LEFT JOIN cards chc ON chc.id = ch.card_id
  LEFT JOIN users cho ON cho.id = chc.owner_id
`;

export interface CardDto {
  id: string;
  /** Código único antigo (ST-000123), só por dentro: links e códigos antigos. */
  code: string;
  /** Item 37: número da tarefa no quadro (ou na caixa de entrada) onde ela está; aparece como #12. */
  num: number;
  /** Item 38: cor do cartão, escolhida por quem é dono dele. */
  color: string | null;
  title: string;
  description: string;
  dueDate: string | null;
  /** Item 128: hora opcional do prazo ('HH:MM'). */
  dueTime: string | null;
  isPrivate: boolean;
  completedAt: string | null;
  archivedAt: string | null;
  ownerId: string;
  ownerName: string;
  boardId: string | null;
  boardName: string | null;
  listId: string | null;
  position: number;
  inInbox: boolean;
  /** Item 50: descartada da caixa de entrada (arquivada sem concluir, fora de um quadro). */
  discarded: boolean;
  transferredFrom: { id: string; name: string } | null;
  delegation: null | {
    id: string;
    status: string;
    reopened: boolean;
    delegatorId: string;
    delegatorName: string;
    suggestedDue: string | null;
    declineReason: string | null;
    parentCode: string | null;
    parentNum: number | null;
    /** Item 41: o delegador pediu que a própria pessoa faça a tarefa (não pode delegar nem transferir para subordinado). */
    noPass: boolean;
    /** Item 90: última cobrança de quem delegou (null = nunca cobrada) e quantas vezes. */
    nudgedAt: string | null;
    nudgeCount: number;
    nudgeMessage: string | null;
  };
  child: null | { delegationId: string; cardId: string; code: string; num: number; ownerName: string; status: string; reopened: boolean; noPass: boolean; nudgedAt: string | null; nudgeCount: number };
  checklist: { done: number; total: number };
  /** Item 103: repetição (null = não se repete). */
  repeat: { kind: 'uteis' | 'semanal' | 'mensal' | 'dias'; n: number | null } | null;
  source: string | null;
  createdAt: string;
}

/** Item 50: tarefa descartada da caixa de entrada: arquivada sem concluir e sem fase (só tarefa própria, nunca delegada). */
export function isDiscarded(r: any): boolean {
  return !!r.archived_at && r.list_id === null && !r.completed_at && !r.d_id;
}

export function toCardDto(r: any): CardDto {
  return {
    id: r.id,
    code: r.code,
    num: r.num,
    color: cardColor(r.color),
    title: r.title,
    description: r.description,
    dueDate: r.due_date,
    dueTime: r.due_date && r.due_time ? String(r.due_time).slice(0, 5) : null,
    isPrivate: r.is_private,
    completedAt: r.completed_at,
    archivedAt: r.archived_at,
    ownerId: r.owner_id,
    ownerName: r.owner_name,
    boardId: r.board_id ?? null,
    boardName: r.board_name ?? null,
    listId: r.list_id,
    position: r.position,
    inInbox: r.list_id === null && !r.archived_at && (!r.d_id || r.d_status === 'PENDING_ACCEPT'),
    discarded: isDiscarded(r),
    transferredFrom: r.transferred_from_id ? { id: r.transferred_from_id, name: r.transferred_from_name } : null,
    delegation: r.d_id
      ? {
          id: r.d_id,
          status: r.d_status,
          reopened: r.d_reopened,
          delegatorId: r.d_delegator_id,
          delegatorName: r.d_delegator_name,
          suggestedDue: r.d_suggested_due,
          declineReason: r.d_decline_reason,
          parentCode: r.parent_code,
          parentNum: r.parent_num ?? null,
          noPass: !!r.d_no_pass,
          nudgedAt: r.d_nudged_at ?? null,
          nudgeCount: r.d_nudge_count ?? 0,
          nudgeMessage: r.d_nudge_message ?? null,
        }
      : null,
    child: r.child_delegation_id
      ? {
          delegationId: r.child_delegation_id,
          cardId: r.child_card_id,
          code: r.child_code,
          num: r.child_num,
          ownerName: r.child_owner_name,
          status: r.child_status,
          reopened: r.child_reopened,
          noPass: !!r.child_no_pass,
          nudgedAt: r.child_nudged_at ?? null,
          nudgeCount: r.child_nudge_count ?? 0,
        }
      : null,
    checklist: { done: r.cl_done, total: r.cl_total },
    repeat: r.repeat_kind ? { kind: r.repeat_kind, n: r.repeat_n ?? null } : null,
    source: r.source ?? null,
    createdAt: r.created_at,
  };
}

export async function selectCards(db: Db, where: string, params: unknown[], orderBy = 'c.position'): Promise<CardDto[]> {
  const rows = await many(db, `${CARD_SELECT} WHERE ${where} ORDER BY ${orderBy}`, params);
  return rows.map(toCardDto);
}

/** Uma delegação recebida que foi devolvida ou cancelada deixa de ser visível para quem a recebeu. */
function ownerLostAccess(r: any): boolean {
  return r.d_status === 'DECLINED' || r.d_status === 'CANCELED';
}

export async function roleFor(db: Db, actor: Actor, r: any): Promise<ViewerRole | null> {
  if (r.owner_id === actor.id && !ownerLostAccess(r) && subSees(actor, r)) return 'owner';
  if (r.d_delegator_id === actor.id) return 'delegator';
  // Item 72: o substituto nunca usa o acesso de auditoria da pessoa (log, tarefas da diretoria).
  if (actor.sub) return null;
  if (await canSeeLog(db, actor, { owner_id: r.owner_id, is_private: r.is_private, delegator_id: r.d_delegator_id })) return 'auditor';
  return null;
}

/** Carrega o cartão e o papel de quem está vendo. 404 quando não existe ou não é visível (não revela existência). */
export async function loadCard(db: Db, actor: Actor, cardId: string, opts: { lock?: boolean } = {}) {
  if (opts.lock) await db.query('SELECT 1 FROM cards WHERE id = $1 FOR UPDATE', [cardId]);
  const r = await one(db, `${CARD_SELECT} WHERE c.id = $1`, [cardId]);
  if (!r) throw notFound('Tarefa não encontrada.');
  const role = await roleFor(db, actor, r);
  if (!role) throw notFound('Tarefa não encontrada.');
  return { row: r, role, dto: toCardDto(r) };
}

/** Código antigo, único no sistema: ST-000123 ou NT-000123 (também st123). Devolve o número interno (seq). */
export function parseCode(input: string): number | null {
  const m = /^\s*[ns]t\s*-?\s*0*(\d{1,15})\s*$/i.exec(input);
  return m ? Number(m[1]) : null;
}

/** Item 37: número da tarefa no quadro, digitado como 12 ou #12. */
export function parseNum(input: string): number | null {
  const m = /^\s*#?\s*0*(\d{1,9})\s*$/.exec(input);
  if (!m) return null;
  const n = Number(m[1]);
  return n > 0 && n < 2 ** 31 ? n : null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Abre a tarefa pelo link: o identificador da tarefa (links novos) ou o código antigo ST-/NT- (links de e-mails antigos). */
export async function cardIdByCode(db: Db, code: string): Promise<string | null> {
  if (UUID.test(code.trim())) {
    const r = await one(db, 'SELECT id FROM cards WHERE id = $1', [code.trim()]);
    return r?.id ?? null;
  }
  const seq = parseCode(code) ?? (/^\s*\d{1,15}\s*$/.test(code) ? Number(code) : null);
  if (seq === null) return null;
  const r = await one(db, 'SELECT id FROM cards WHERE seq = $1', [seq]);
  return r?.id ?? null;
}

export async function cardDetail(db: Db, actor: Actor, cardId: string) {
  const { row, role, dto } = await loadCard(db, actor, cardId);
  const checklist = await many(db, `SELECT id, text, done, position FROM checklist_items WHERE card_id = $1 ORDER BY position`, [cardId]);
  const comments = await many(
    db,
    `SELECT cm.id, cm.body, cm.created_at, cm.kind, cm.via_user_id, cm.edited_at, cm.deleted_at, cm.done_at,
            u.id AS author_id, u.name AS author_name, v.name AS via_name, xd.name AS deleted_by_name, xo.name AS done_by_name
       FROM comments cm JOIN users u ON u.id = cm.author_id LEFT JOIN users v ON v.id = cm.via_user_id
       LEFT JOIN users xd ON xd.id = cm.deleted_by LEFT JOIN users xo ON xo.id = cm.done_by
      WHERE cm.card_id = $1 ORDER BY cm.created_at`,
    [cardId],
  );
  const logVisible = await canSeeLog(db, actor, { owner_id: row.owner_id, is_private: row.is_private, delegator_id: row.d_delegator_id });
  let board = null;
  if (role === 'owner' && row.board_id) {
    const b = await one(db, 'SELECT id, name FROM boards WHERE id = $1', [row.board_id]);
    const lists = await many(db, 'SELECT id, name FROM lists WHERE board_id = $1 AND archived_at IS NULL ORDER BY position', [row.board_id]);
    board = { ...b, lists };
  }
  // Item 79: quem criou a tarefa de origem (subindo pelas delegações) e quando ela foi delegada por último.
  const origin = await one(
    db,
    `WITH RECURSIVE up(id, depth) AS (
       SELECT $1::uuid, 0
       UNION ALL
       SELECT d.parent_card_id, up.depth + 1 FROM up JOIN delegations d ON d.card_id = up.id
        WHERE d.parent_card_id IS NOT NULL AND up.depth < 50
     )
     SELECT u.id AS creator_id, u.name AS creator_name, c.created_at FROM up JOIN cards c ON c.id = up.id JOIN users u ON u.id = c.created_by
      ORDER BY up.depth DESC LIMIT 1`,
    [cardId],
  );
  const lastDelegation = row.d_id
    ? await one(db, `SELECT created_at FROM card_events WHERE card_id = $1 AND type IN ('delegated', 'redelegated') ORDER BY created_at DESC, id DESC LIMIT 1`, [cardId])
    : null;
  return {
    card: dto,
    role,
    canSeeLog: logVisible,
    origin: {
      creatorId: origin.creator_id as string,
      creatorName: origin.creator_name as string,
      createdAt: origin.created_at as string,
      delegatedAt: row.d_id ? ((lastDelegation?.created_at ?? row.created_at) as string) : null,
    },
    followers: await listFollowers(db, cardId),
    board,
    // Item 85: a posição da tarefa na fase é a prioridade dela.
    priority: role === 'owner' ? await priorityOf(db, actor, row) : null,
    checklistItems: checklist,
    comments: comments.map((c) => {
      // Item 124: o texto do comentário excluído não vai para a tela (fica no banco e no log, que só a auditoria vê).
      const deleted = !!c.deleted_at;
      const mine = c.author_id === actor.id && (c.via_user_id ?? null) === (actor.sub?.id ?? null);
      const open = role !== 'auditor' && !row.archived_at && !deleted;
      return {
        id: c.id,
        body: deleted ? '' : c.body,
        createdAt: c.created_at,
        authorId: c.author_id,
        authorName: c.author_name,
        viaName: c.via_name ?? null,
        kind: c.kind as 'note' | 'reopen' | 'returned',
        editedAt: deleted ? null : c.edited_at ?? null,
        deletedAt: c.deleted_at ?? null,
        deletedByName: deleted ? c.deleted_by_name ?? null : null,
        doneAt: deleted ? null : c.done_at ?? null,
        doneByName: deleted ? null : c.done_by_name ?? null,
        canEdit: open && mine && c.kind !== 'returned',
        canDelete: open && mine && c.kind === 'note',
        canDone: open,
      };
    }),
  };
}

export async function nextPosition(db: Db, sql: string, params: unknown[]): Promise<number> {
  const r = await one<{ max: number | null }>(db, sql, params);
  return (r?.max ?? 0) + 1;
}

/** Número atual da tarefa (muda quando ela chega a outro quadro ou caixa de entrada). */
export async function numOf(db: Db, cardId: string): Promise<number> {
  const r = await one<{ num: number }>(db, 'SELECT num FROM cards WHERE id = $1', [cardId]);
  return r!.num;
}

export function cardRef(r: { id: string; num: number; title: string }) {
  return { id: r.id, num: r.num, title: r.title };
}
