/**
 * Item 132: tarefas parecidas (teste, só para quem está em TAREFAS_PARECIDAS_EMAILS).
 *
 * Como acha, gastando pouco: (1) aqui mesmo, sem custo e sem mandar nada para fora, os textos das tarefas abertas
 * da pessoa são comparados entre si (pedaços de 3 letras do título e palavras em comum); (2) só os pares mais
 * parecidos vão para o Claude Haiku, que diz se são mesmo a mesma tarefa e escreve o motivo.
 *
 * Mesclar nunca apaga (regra do item 82): a tarefa que sai vai para Arquivadas como descartada ("Mesclada em #X"),
 * a que fica recebe a descrição dela num comentário e os itens do checklist; o Desfazer volta tudo.
 */
import Anthropic from '@anthropic-ai/sdk';
import { config } from '../config.js';
import { many, one, type Db, type Pool } from '../lib/db.js';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import type { Actor } from './actors.js';
import { loadCard, isDiscarded } from './cards.js';
import { logEvent } from './events.js';
import { unarchiveCard } from './tasks.js';

export const SIMILAR_MODEL = 'claude-haiku-5-5';
/** Preço do Claude Haiku 5.5 (pedidos de até 100 mil palavras-código), em dólares por milhão. */
const PRICE_IN = 0.1;
const PRICE_OUT = 0.5;
/** Quantos pares, no máximo, vão para o Claude numa busca, e quantos em cada pedido. */
export const MAX_CANDIDATES = 300;
const BATCH = 20;
/** Corte da comparação local: abaixo disso, o par nem vai para o Claude. */
const MIN_SCORE = 0.34;

/** Só administrador que está na lista; nunca durante a substituição. */
export function canUse(actor: Actor): boolean {
  return actor.isAdmin && !actor.sub && config.similar.emails.includes(actor.email.toLowerCase());
}
function need(actor: Actor) {
  if (!canUse(actor)) throw forbidden();
}

/* ---------- comparação local ---------- */

const STOP = new Set(
  'a o as os e de da do das dos para pra pro com sem em no na nos nas num numa um uma uns umas por pelo pela pelos pelas que se ao aos à às ou mais ver fazer'
    .split(' ')
    .map((w) => fold(w)),
);
function fold(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}
export function words(s: string): string[] {
  return fold(s)
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter((w) => w.length > 1 && !STOP.has(w));
}
function trigrams(ws: string[]): Set<string> {
  const out = new Set<string>();
  for (const w of ws) {
    const p = ` ${w} `;
    for (let i = 0; i + 3 <= p.length; i++) out.add(p.slice(i, i + 3));
  }
  return out;
}
function dice(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let n = 0;
  for (const x of a) if (b.has(x)) n++;
  return (2 * n) / (a.size + b.size);
}
function overlap(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let n = 0;
  for (const x of a) if (b.has(x)) n++;
  return n / Math.min(a.size, b.size);
}

export interface OpenCard { id: string; num: number; title: string; description: string; where: string }

/** Pares mais parecidos, do mais para o menos parecido. Só compara tarefas que têm alguma palavra em comum. */
export function candidates(cards: OpenCard[], ignored: Set<string>, limit = MAX_CANDIDATES): { a: OpenCard; b: OpenCard; score: number }[] {
  const prep = cards.map((c) => {
    const tw = words(c.title);
    return { c, tri: trigrams(tw), tw: new Set(tw), all: new Set([...tw, ...words(c.description.slice(0, 400))]) };
  });
  // Palavras muito comuns na lista da pessoa (em mais de 1/5 das tarefas) não servem para juntar pares.
  const index = new Map<string, number[]>();
  prep.forEach((p, i) => { for (const w of p.all) (index.get(w) ?? index.set(w, []).get(w)!).push(i); });
  const common = Math.max(8, Math.ceil(prep.length / 5));
  const seen = new Set<string>();
  const out: { a: OpenCard; b: OpenCard; score: number }[] = [];
  for (const [, list] of index) {
    if (list.length < 2 || list.length > common) continue;
    for (let x = 0; x < list.length; x++) {
      for (let y = x + 1; y < list.length; y++) {
        const i = list[x], j = list[y];
        const key = i < j ? `${i}:${j}` : `${j}:${i}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const A = prep[i], B = prep[j];
        if (ignored.has(pairKey(A.c.id, B.c.id))) continue;
        const score = 0.55 * dice(A.tri, B.tri) + 0.25 * overlap(A.tw, B.tw) + 0.2 * overlap(A.all, B.all);
        if (score >= MIN_SCORE) out.push({ a: A.c, b: B.c, score });
      }
    }
  }
  out.sort((p, q) => q.score - p.score || p.a.num - q.a.num || p.b.num - q.b.num);
  return out.slice(0, limit);
}

export function pairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

/* ---------- o Claude confirma ---------- */

export interface JudgePair { i: number; a: OpenCard; b: OpenCard }
export interface Verdict { i: number; same: boolean; why: string }
export interface JudgeResult { verdicts: Verdict[]; inputTokens: number; outputTokens: number }

const SYSTEM = `Você ajuda uma pessoa a limpar a própria lista de tarefas, achando tarefas duplicadas.
Para cada par, responda se as duas são a MESMA tarefa: fazer uma resolve a outra (mesmo assunto E mesma entrega, mesmo que escritas de outro jeito).
Tarefas do mesmo assunto com entregas diferentes NÃO são a mesma (por exemplo "pedir orçamento" e "pagar a fatura" do mesmo fornecedor; ou a reunião de março e a de abril).
Na dúvida, responda que não.
Em "motivo", escreva em português simples, até 15 palavras, por que são ou não são a mesma (ex.: "as duas tratam da renovação do contrato de internet").`;

const SCHEMA = {
  type: 'object',
  properties: {
    pares: {
      type: 'array',
      items: {
        type: 'object',
        properties: { i: { type: 'integer' }, mesma: { type: 'boolean' }, motivo: { type: 'string' } },
        required: ['i', 'mesma', 'motivo'],
        additionalProperties: false,
      },
    },
  },
  required: ['pares'],
  additionalProperties: false,
} as const;

const side = (c: OpenCard) => ({ titulo: c.title, descricao: c.description.slice(0, 300), onde: c.where });

async function claudeJudge(pairs: JudgePair[]): Promise<JudgeResult> {
  const client = new Anthropic({ apiKey: config.similar.apiKey! });
  const body = JSON.stringify(pairs.map((p) => ({ i: p.i, a: side(p.a), b: side(p.b) })));
  const r = await client.messages.create({
    model: SIMILAR_MODEL,
    max_tokens: 8000,
    system: SYSTEM,
    output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA as any } },
    messages: [{ role: 'user', content: `Pares de tarefas (JSON):\n${body}` }],
  } as any);
  const usage = { inputTokens: r.usage?.input_tokens ?? 0, outputTokens: r.usage?.output_tokens ?? 0 };
  // Recusa, saída fora do formato ou cortada: o lote é ignorado (cobra só o que foi gasto).
  if (r.stop_reason !== 'end_turn') return { verdicts: [], ...usage };
  const text = r.content.find((b: any) => b.type === 'text') as { text: string } | undefined;
  let parsed: any;
  try {
    parsed = JSON.parse(text?.text ?? '');
  } catch {
    return { verdicts: [], ...usage };
  }
  const verdicts = Array.isArray(parsed?.pares)
    ? parsed.pares
      .filter((x: any) => Number.isInteger(x?.i) && typeof x?.mesma === 'boolean')
      .map((x: any) => ({ i: x.i, same: x.mesma, why: String(x.motivo ?? '').slice(0, 200) }))
    : [];
  return { verdicts, ...usage };
}

/** Os testes trocam o juiz por um falso (sem chamar o Claude). */
export const hooks = { judge: claudeJudge };

export function costUsd(inputTokens: number, outputTokens: number): number {
  return (inputTokens * PRICE_IN + outputTokens * PRICE_OUT) / 1e6;
}

/* ---------- busca ---------- */

/** Tarefas que podem entrar na busca e ser mescladas: próprias, abertas, sem delegação recebida nem repassada em aberto. */
const OPEN_MINE = `
  SELECT c.id, c.num, c.title, coalesce(c.description, '') AS description, c.due_date, c.created_at, c.list_id,
         b.name AS board_name, l.name AS list_name,
         (SELECT count(*)::int FROM comments cm WHERE cm.card_id = c.id AND cm.deleted_at IS NULL) AS comments,
         (SELECT count(*)::int FROM checklist_items ci WHERE ci.card_id = c.id) AS items,
         (SELECT count(*)::int FROM checklist_items ci WHERE ci.card_id = c.id AND ci.done) AS items_done
    FROM cards c
    LEFT JOIN lists l ON l.id = c.list_id
    LEFT JOIN boards b ON b.id = l.board_id
   WHERE c.owner_id = $1 AND c.archived_at IS NULL AND c.completed_at IS NULL
     AND (c.list_id IS NULL OR (l.archived_at IS NULL AND b.archived_at IS NULL))
     AND NOT EXISTS (SELECT 1 FROM delegations d WHERE d.card_id = c.id)
     AND NOT EXISTS (SELECT 1 FROM delegations x WHERE x.parent_card_id = c.id AND x.status IN ('PENDING_ACCEPT','IN_PROGRESS','AWAITING_ACK','DECLINED'))`;

const where = (r: any) => (r.list_id ? `${r.board_name} › ${r.list_name}` : 'Caixa de entrada');

async function ignoredSet(db: Db, userId: string): Promise<Set<string>> {
  const rows = await many(db, 'SELECT card_a, card_b FROM similar_ignored WHERE user_id = $1', [userId]);
  return new Set(rows.map((r) => pairKey(r.card_a, r.card_b)));
}

/** Gasto do mês corrente (Brasília), somando as buscas de todos. */
async function monthCost(db: Db): Promise<number> {
  const r = await one(
    db,
    `SELECT coalesce(sum(cost_usd), 0)::float AS usd FROM similar_runs
      WHERE created_at >= (date_trunc('month', now() AT TIME ZONE 'America/Sao_Paulo') AT TIME ZONE 'America/Sao_Paulo')`,
  );
  return Number(r?.usd ?? 0);
}

/** Uma busca por vez em todo o sistema (trava no banco), para o teto do mês valer mesmo com duas buscas juntas. */
const RUN_LOCK = 132132;

export async function run(pool: Pool, actor: Actor) {
  need(actor);
  if (!config.similar.apiKey) throw conflict('Falta ligar a chave da Anthropic (ANTHROPIC_API_KEY) no Render.');
  const lock = await pool.connect();
  let locked = false;
  try {
    locked = !!(await lock.query('SELECT pg_try_advisory_lock($1) AS ok', [RUN_LOCK])).rows[0]?.ok;
    if (!locked) throw conflict('Já tem uma busca rodando. Aguarde um pouco e tente de novo.');
    const cap = config.similar.monthlyCapUsd;
    let spent = await monthCost(pool);
    if (spent >= cap) throw conflict(`O teto de US$ ${cap.toFixed(2)} deste mês já foi usado. A busca volta no mês que vem.`);
    const rows = await many(pool, `${OPEN_MINE} ORDER BY c.num`, [actor.id]);
    const cards: OpenCard[] = rows.map((r) => ({ id: r.id, num: r.num, title: r.title, description: r.description, where: where(r) }));
    const cand = candidates(cards, await ignoredSet(pool, actor.id));
    const found: { a: string; b: string; why: string }[] = [];
    let inTok = 0, outTok = 0, judged = 0;
    let stopped: string | null = null;
    for (let k = 0; k < cand.length; k += BATCH) {
      if (spent + costUsd(inTok, outTok) >= cap) { stopped = 'teto'; break; }
      const batch = cand.slice(k, k + BATCH).map((p, n) => ({ i: n, a: p.a, b: p.b }));
      let res: JudgeResult;
      try {
        res = await hooks.judge(batch);
      } catch (e) {
        stopped = 'erro';
        if (!judged) throw conflict(`O Claude não respondeu: ${(e as Error).message}`);
        break;
      }
      inTok += res.inputTokens;
      outTok += res.outputTokens;
      judged += batch.length;
      const seen = new Set<number>();
      for (const v of res.verdicts) {
        const p = batch.find((x) => x.i === v.i);
        if (!p || !v.same || seen.has(v.i)) continue;
        seen.add(v.i);
        found.push({ a: p.a.id, b: p.b.id, why: v.why });
      }
    }
    const cost = costUsd(inTok, outTok);
    spent += cost;
    await pool.query(
      `INSERT INTO similar_runs (user_id, compared, candidates, judged, pairs, input_tokens, output_tokens, cost_usd, stopped)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [actor.id, cards.length, cand.length, judged, JSON.stringify(found), inTok, outTok, cost, stopped],
    );
    return state(pool, actor);
  } finally {
    if (locked) await lock.query('SELECT pg_advisory_unlock($1)', [RUN_LOCK]).catch(() => undefined);
    lock.release();
  }
}

/** Situação do bloco: a última busca, com os pares que ainda dá para mesclar (as tarefas podem ter mudado depois). */
export async function state(db: Db, actor: Actor) {
  need(actor);
  const last = await one(db, 'SELECT * FROM similar_runs WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1', [actor.id]);
  const base = { configured: !!config.similar.apiKey, capUsd: config.similar.monthlyCapUsd, monthUsd: await monthCost(db), model: SIMILAR_MODEL };
  if (!last) return { ...base, lastRun: null };
  const pairs = (last.pairs ?? []) as { a: string; b: string; why: string }[];
  const ids = [...new Set(pairs.flatMap((p) => [p.a, p.b]))];
  const rows = ids.length ? await many(db, `${OPEN_MINE} AND c.id = ANY($2::uuid[])`, [actor.id, ids]) : [];
  const byId = new Map(rows.map((r) => [r.id as string, r]));
  const ignored = await ignoredSet(db, actor.id);
  const card = (r: any) => ({
    id: r.id as string,
    num: r.num as number,
    title: r.title as string,
    where: where(r),
    dueDate: r.due_date as string | null,
    createdAt: r.created_at as string,
    comments: r.comments as number,
    checklist: { done: r.items_done as number, total: r.items as number },
  });
  return {
    ...base,
    lastRun: {
      at: last.created_at as string,
      compared: last.compared as number,
      candidates: last.candidates as number,
      found: pairs.length,
      costUsd: Number(last.cost_usd),
      stopped: last.stopped as string | null,
      pairs: pairs
        .filter((p) => byId.has(p.a) && byId.has(p.b) && !ignored.has(pairKey(p.a, p.b)))
        .map((p) => ({ a: card(byId.get(p.a)), b: card(byId.get(p.b)), why: p.why })),
    },
  };
}

export async function ignore(db: Db, actor: Actor, a: string, b: string) {
  need(actor);
  if (a === b) throw badRequest('Escolha duas tarefas diferentes.');
  for (const id of [a, b]) {
    const { role } = await loadCard(db, actor, id);
    if (role !== 'owner') throw notFound('Tarefa não encontrada.');
  }
  const [x, y] = a < b ? [a, b] : [b, a];
  await db.query('INSERT INTO similar_ignored (user_id, card_a, card_b) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [actor.id, x, y]);
  return { ignored: true };
}

/* ---------- mesclar e desfazer ---------- */

const CHILD_OPEN = `SELECT 1 FROM delegations WHERE parent_card_id = $1 AND status IN ('PENDING_ACCEPT','IN_PROGRESS','AWAITING_ACK','DECLINED')`;

async function mergeable(db: Db, actor: Actor, id: string) {
  const { row, role } = await loadCard(db, actor, id, { lock: true });
  if (role !== 'owner') throw notFound('Tarefa não encontrada.');
  const name = `#${row.num} “${row.title}”`;
  if (row.archived_at) throw conflict(`A tarefa ${name} já está arquivada.`);
  if (row.completed_at) throw conflict(`A tarefa ${name} está concluída.`);
  if (row.d_id) throw conflict(`A tarefa ${name} veio por delegação: ela não pode ser mesclada.`);
  if (await one(db, CHILD_OPEN, [id])) throw conflict(`A tarefa ${name} tem uma delegação em aberto.`);
  return row;
}

export async function merge(db: Db, actor: Actor, keepId: string, mergeId: string) {
  need(actor);
  if (keepId === mergeId) throw badRequest('Escolha duas tarefas diferentes.');
  // Trava na mesma ordem sempre (evita duas mesclas cruzadas se travarem).
  const [first, second] = keepId < mergeId ? [keepId, mergeId] : [mergeId, keepId];
  const rows = { [first]: await mergeable(db, actor, first), [second]: await mergeable(db, actor, second) };
  const keep = rows[keepId], gone = rows[mergeId];

  // A descrição da que sai vira um comentário na que fica (com o prazo, se era diferente).
  const gl = gone.list_id ? await one(db, 'SELECT l.name AS list, b.name AS board FROM lists l JOIN boards b ON b.id = l.board_id WHERE l.id = $1', [gone.list_id]) : null;
  const goneWhere = gl ? `${gl.board} › ${gl.list}` : 'Caixa de entrada';
  const parts = [`Mesclada com a #${gone.num} “${gone.title}” (${goneWhere}), que foi para Arquivadas.`];
  if (gone.due_date && String(gone.due_date) !== String(keep.due_date ?? '')) parts.push(`Prazo da #${gone.num}: ${String(gone.due_date).split('-').reverse().join('/')}.`);
  if ((gone.description ?? '').trim()) parts.push(`Descrição da #${gone.num}:\n${gone.description.trim()}`);
  const comment = await one(db, 'INSERT INTO comments (card_id, author_id, body) VALUES ($1, $2, $3) RETURNING id', [keepId, actor.id, parts.join('\n\n')]);

  // Itens do checklist da que sai entram no fim do checklist da que fica (marcados como estavam).
  const items = await many(
    db,
    `INSERT INTO checklist_items (card_id, text, done, position)
     SELECT $2, ci.text, ci.done, coalesce((SELECT max(position) FROM checklist_items WHERE card_id = $2), 0) + row_number() OVER (ORDER BY ci.position, ci.id)
       FROM checklist_items ci WHERE ci.card_id = $1
     RETURNING id`,
    [mergeId, keepId],
  );

  await db.query('UPDATE cards SET archived_at = now(), updated_at = now() WHERE id = $1', [mergeId]);
  await logEvent(db, mergeId, actor.id, 'discarded', undefined, { board: !!gone.list_id, mergedInto: keep.num, mergedIntoTitle: keep.title, keepId });
  await logEvent(db, keepId, actor.id, 'merged', undefined, {
    fromNum: gone.num, fromTitle: gone.title, fromId: mergeId, commentId: comment!.id, itemIds: items.map((i) => i.id),
  });
  return { keepId, mergeId, keepNum: keep.num, mergeNum: gone.num };
}

/** Desfaz a mescla: a tarefa que saiu volta para o mesmo lugar, e o comentário e os itens copiados saem da que ficou. */
export async function undoMerge(db: Db, actor: Actor, mergeId: string) {
  need(actor);
  const { row, role } = await loadCard(db, actor, mergeId, { lock: true });
  if (role !== 'owner') throw notFound('Tarefa não encontrada.');
  const ev = await one(db, `SELECT after FROM card_events WHERE card_id = $1 AND type IN ('discarded', 'archived', 'unarchived') ORDER BY id DESC LIMIT 1`, [mergeId]);
  if (!row.archived_at || !ev?.after?.mergedInto || row.completed_at) throw conflict('Esta tarefa não está mesclada.');
  const keepId = ev.after.keepId as string;
  const mergedEv = await one(db, `SELECT after FROM card_events WHERE card_id = $1 AND type = 'merged' AND after->>'fromId' = $2 ORDER BY id DESC LIMIT 1`, [keepId, mergeId]);
  await unarchiveCard(db, actor, mergeId);
  if (mergedEv) {
    const k = await loadCard(db, actor, keepId, { lock: true });
    if (k.role === 'owner') {
      await db.query('UPDATE comments SET deleted_at = now(), deleted_by = $2 WHERE id = $1 AND deleted_at IS NULL', [mergedEv.after.commentId, actor.id]);
      const ids = (mergedEv.after.itemIds ?? []) as string[];
      if (ids.length) await db.query('DELETE FROM checklist_items WHERE card_id = $1 AND id = ANY($2::uuid[])', [keepId, ids]);
      await logEvent(db, keepId, actor.id, 'merge_undone', undefined, { fromNum: row.num, fromTitle: row.title });
    }
  }
  return { restored: mergeId, discarded: isDiscarded(row) };
}
