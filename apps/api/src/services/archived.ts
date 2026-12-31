import { many, type Db } from '../lib/db.js';
import { subWhere, type Actor } from './actors.js';
import { parseCode, parseNum } from './cards.js';

/** Item 35: quantas tarefas a tela "Arquivadas" mostra por vez. */
export const ARCHIVED_PAGE = 50;

/**
 * Tarefas apagadas pelo "Desfazer" logo depois de criar várias (item 30): para quem usa, foram apagadas, não arquivadas.
 * Vale o último arquivamento: se a tarefa foi desarquivada depois (pela busca) e arquivada de novo, ela volta a contar.
 */
export const NOT_UNDONE = `(c.archived_at IS NULL OR coalesce((SELECT ue.after->>'undo' FROM card_events ue
  WHERE ue.card_id = c.id AND ue.type IN ('archived', 'discarded') ORDER BY ue.id DESC LIMIT 1), '') <> 'true')`;

/** Item 37: na lista, a tarefa delegada aparece com o número que ela tem no quadro de quem delegou. */
const NUM = `CASE WHEN d.id IS NULL THEN c.num ELSE coalesce(pc.num, c.num) END`;

/** Texto da pesquisa: número (12 ou #12), código antigo (ST-000123, NT-…) ou palavras do título e da descrição. */
export function textOrCode(q: string, params: unknown[], num = 'c.num'): string {
  const parts: string[] = [];
  const n = parseNum(q);
  if (n !== null) {
    params.push(n);
    parts.push(`${num} = $${params.length}`);
  }
  const seq = parseCode(q);
  if (seq !== null) {
    params.push(seq);
    parts.push(`c.seq = $${params.length}`);
  }
  params.push(q);
  const full = params.length;
  params.push(q.replace(/[%_\\]/g, (m) => '\\' + m));
  const like = params.length;
  parts.push(`c.search @@ websearch_to_tsquery('portuguese', $${full})`, `c.title ILIKE '%' || $${like} || '%'`, `c.description ILIKE '%' || $${like} || '%'`);
  return `(${parts.join(' OR ')})`;
}

/**
 * Tarefas arquivadas por quem pede: as próprias que ela arquivou (podem ser desarquivadas) e as que ela delegou
 * e em que deu o ciente (só consulta: o ciente não se desfaz). Tarefa recebida por delegação fica de fora:
 * quem a arquivou foi o superior.
 */
export async function listArchived(db: Db, actor: Actor, q: string, offset: number) {
  const params: unknown[] = [actor.id];
  const query = q.trim();
  const search = query ? ` AND ${textOrCode(query, params, NUM)}` : '';
  params.push(ARCHIVED_PAGE + 1, offset);
  const rows = await many(
    db,
    `SELECT c.id, c.code, ${NUM} AS num, c.color, c.title, c.due_date, c.completed_at, c.archived_at, c.created_at,
            CASE WHEN d.id IS NULL THEN 'own' ELSE 'delegated' END AS kind,
            (d.id IS NULL AND c.completed_at IS NULL AND (c.list_id IS NULL OR (SELECT de.type FROM card_events de
              WHERE de.card_id = c.id AND de.type IN ('archived', 'discarded') ORDER BY de.id DESC LIMIT 1) = 'discarded')) AS discarded,
            (d.id IS NULL AND EXISTS (SELECT 1 FROM delegations cd WHERE cd.parent_card_id = c.id AND cd.status = 'CANCELED'
              AND cd.cancel_prev_status = 'DECLINED' AND cd.canceled_at = c.archived_at)) AS canceled,
            (SELECT me.after FROM card_events me
              WHERE me.card_id = c.id AND me.type IN ('archived', 'discarded') ORDER BY me.id DESC LIMIT 1) AS last_archive,
            b.name AS board_name, (b.archived_at IS NOT NULL) AS board_archived, l.name AS list_name, o.name AS delegated_to
       FROM cards c
       LEFT JOIN delegations d ON d.card_id = c.id
       LEFT JOIN cards pc ON pc.id = d.parent_card_id
       LEFT JOIN lists l ON l.id = c.list_id AND d.id IS NULL
       LEFT JOIN boards b ON b.id = l.board_id
       JOIN users o ON o.id = c.owner_id
      WHERE c.archived_at IS NOT NULL
        AND ((c.owner_id = $1 AND d.id IS NULL AND ${NOT_UNDONE}) OR (d.delegator_id = $1 AND d.status = 'ACKED'))${subWhere(actor)}${search}
      ORDER BY c.archived_at DESC, c.seq DESC
      LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  return {
    items: rows.slice(0, ARCHIVED_PAGE).map((r) => ({
      id: r.id,
      code: r.code,
      num: r.num as number,
      title: r.title,
      dueDate: r.due_date,
      completedAt: r.completed_at,
      archivedAt: r.archived_at,
      createdAt: r.created_at,
      kind: r.kind as 'own' | 'delegated',
      boardName: r.board_name ?? null,
      /** Item 42: o quadro onde a tarefa estava foi arquivado. */
      boardArchived: !!r.board_archived,
      listName: r.list_name ?? null,
      /** Item 50: descartada sem concluir; ao desarquivar, volta para a caixa de entrada ou, se veio do quadro (item 82, boardName), para a fase. */
      discarded: !!r.discarded,
      /** Item 132: descartada ao ser mesclada em outra tarefa (número da que ficou). */
      mergedInto: r.discarded && r.last_archive?.mergedInto ? (r.last_archive.mergedInto as number) : null,
      mergedIntoTitle: r.discarded && r.last_archive?.mergedInto ? ((r.last_archive.mergedIntoTitle as string) ?? null) : null,
      /** Item 75: arquivada ao cancelar a delegação devolvida (não foi concluída). */
      canceled: !!r.canceled,
      delegatedTo: r.kind === 'delegated' ? (r.delegated_to as string) : null,
    })),
    hasMore: rows.length > ARCHIVED_PAGE,
  };
}
