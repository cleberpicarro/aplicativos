import { z } from 'zod';
import { config } from '../config.js';
import { many, type Pool } from '../lib/db.js';
import { HttpError, badRequest } from '../lib/errors.js';
import { isoDate } from '../lib/dates.js';
import type { Actor } from './actors.js';
import { NOT_UNDONE } from './archived.js';
import { describeEvent } from './followers.js';

/**
 * Item 130: consultas do conector para gestores. Só leitura.
 * - consultar_tarefas: tarefas de qualquer pessoa (gestor) ou só as próprias (demais), com filtros e páginas de 50.
 * - historico_atividades: o que cada pessoa fez (criou, concluiu, reabriu, delegou, mudou fase ou prazo, comentou), com data e hora.
 * Gestor = CEO, diretor ou gestor (nível 0 a 2). Tarefa privada de outra pessoa nunca aparece (RN-08), nem as ações nela.
 */

export const PAGE_SIZE = 50;
const TZ = 'America/Sao_Paulo';

export const CONSULTA_TOOLS = [
  {
    name: 'consultar_tarefas',
    title: 'Consultar tarefas (gestores: de qualquer pessoa)',
    description:
      'Lista tarefas com responsável, quadro, fase, prazo, situação, data de criação, de conclusão e da última alteração, ' +
      `em páginas de ${PAGE_SIZE}. Gestores (CEO, diretores e gestores) consultam qualquer pessoa; as demais pessoas só as próprias tarefas. ` +
      'Só leitura. Tarefas privadas de outras pessoas não aparecem.',
    inputSchema: {
      type: 'object',
      properties: {
        responsavel: { type: 'string', maxLength: 120, description: 'Nome ou e-mail da pessoa (parte do nome serve). Sem isto: gestor vê todas as pessoas; os demais, só as próprias.' },
        situacao: { type: 'string', enum: ['abertas', 'atrasadas', 'concluidas', 'todas'], description: 'Padrão: abertas.' },
        de: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: 'Início do período, AAAA-MM-DD (opcional).' },
        ate: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: 'Fim do período, AAAA-MM-DD, incluído (opcional).' },
        periodo_por: {
          type: 'string',
          enum: ['criacao', 'conclusao', 'prazo', 'alteracao'],
          description: 'A qual data o período se aplica. Padrão: conclusao para concluídas, criacao para as demais.',
        },
        busca: { type: 'string', maxLength: 200, description: 'Texto que aparece no título (opcional).' },
        pagina: { type: 'integer', minimum: 1, description: 'Página (padrão 1).' },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'historico_atividades',
    title: 'Histórico de atividades por pessoa',
    description:
      'Mostra, com data e hora, o que a pessoa fez no período: tarefas criadas, concluídas, reabertas e delegadas, mudanças de fase e de prazo e comentários. ' +
      `Em páginas de ${PAGE_SIZE}, das mais recentes para as mais antigas. Gestores (CEO, diretores e gestores) consultam qualquer pessoa ou "todas"; ` +
      'as demais pessoas, só o próprio histórico. Só leitura. Ações em tarefas privadas de outras pessoas não aparecem.',
    inputSchema: {
      type: 'object',
      properties: {
        pessoa: { type: 'string', maxLength: 120, description: 'Nome ou e-mail (parte do nome serve), ou "todas" (só gestores). Padrão: a própria pessoa.' },
        de: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: 'Início, AAAA-MM-DD (padrão: 7 dias atrás).' },
        ate: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: 'Fim, AAAA-MM-DD, incluído (padrão: hoje).' },
        tipos: {
          type: 'array',
          items: { type: 'string', enum: ['criada', 'concluida', 'reaberta', 'delegada', 'fase', 'prazo', 'comentario'] },
          description: 'Só estes tipos (opcional; padrão: todos).',
        },
        pagina: { type: 'integer', minimum: 1, description: 'Página (padrão 1).' },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
];

/** CEO, diretores e gestores. Funcionários e administradores fora da hierarquia, não. */
export function isManager(actor: Actor) {
  return actor.level !== null && actor.level <= 2 && !actor.sub;
}

function norm(s: string) {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

function invalid(err: z.ZodError) {
  const issue = err.issues[0];
  return badRequest(`Dado inválido${issue?.path.length ? ` em ${issue.path.join('.')}` : ''}: ${issue?.message ?? ''}`.trim());
}

interface Person { id: string; name: string; active: boolean }

/** Acha uma pessoa da hierarquia pelo nome ou e-mail: exato primeiro; senão, a única que contém o texto. */
async function findPerson(pool: Pool, wanted: string): Promise<Person> {
  const people = await many<{ id: string; name: string; email: string; active: boolean }>(
    pool, `SELECT id, name, email, active FROM users WHERE level IS NOT NULL ORDER BY active DESC, name`, [],
  );
  const w = norm(wanted);
  const exact = people.filter((p) => norm(p.name) === w || norm(p.email) === w);
  if (exact.length === 1) return exact[0];
  const part = (exact.length ? exact : people).filter((p) => norm(p.name).includes(w) || norm(p.email).includes(w));
  if (part.length === 1) return part[0];
  if (!part.length) throw badRequest(`Ninguém encontrado com “${wanted}”.`);
  throw badRequest(`Mais de uma pessoa com “${wanted}”: ${part.slice(0, 15).map((p) => p.name).join(', ')}. Use o nome completo ou o e-mail.`);
}

/** Quem pode ser consultado: gestor escolhe; os demais só a si mesmos. `null` = todas as pessoas (só gestor). */
async function target(pool: Pool, actor: Actor, wanted: string | undefined, allowAll: boolean): Promise<Person | null> {
  const w = wanted?.trim();
  const self = { id: actor.id, name: actor.name, active: true };
  if (!isManager(actor)) {
    // Não gestor: só confere se o texto é ela mesma (nome, parte do nome ou e-mail), sem procurar na lista de pessoas.
    if (!w) return self;
    const me = await many<{ email: string }>(pool, 'SELECT email FROM users WHERE id = $1', [actor.id]);
    const n = norm(w);
    if (norm(actor.name).includes(n) || norm(me[0]?.email ?? '') === n) return self;
    throw new HttpError(403, 'Só gestores (CEO, diretores e gestores) consultam as tarefas e o histórico de outras pessoas. Você vê as suas.');
  }
  if (!w) return allowAll ? self : null;
  if (allowAll && ['todas', 'todos'].includes(norm(w))) return null;
  return findPerson(pool, w);
}

const pageInfo = (page: number, total: number, param = 'pagina') => {
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const from = total ? (page - 1) * PAGE_SIZE + 1 : 0;
  const to = Math.min(total, page * PAGE_SIZE);
  return `Página ${page} de ${pages} (${from}–${to} de ${total}).${page < pages ? ` Para ver mais, use ${param}: ${page + 1}.` : ''}`;
};

/* ---------- consultar_tarefas ---------- */

const tasksSchema = z.object({
  responsavel: z.string().max(120).optional(),
  situacao: z.enum(['abertas', 'atrasadas', 'concluidas', 'todas']).default('abertas'),
  de: isoDate.optional(),
  ate: isoDate.optional(),
  periodo_por: z.enum(['criacao', 'conclusao', 'prazo', 'alteracao']).optional(),
  busca: z.string().max(200).optional(),
  pagina: z.number().int().min(1).max(100000).default(1),
});

const LAST_CHANGE = `greatest(c.updated_at, coalesce((SELECT max(e.created_at) FROM card_events e WHERE e.card_id = c.id), c.updated_at))`;
const DATE_EXPR = {
  criacao: `(c.created_at AT TIME ZONE '${TZ}')::date`,
  conclusao: `(c.completed_at AT TIME ZONE '${TZ}')::date`,
  prazo: `c.due_date`,
  alteracao: `(${LAST_CHANGE} AT TIME ZONE '${TZ}')::date`,
} as const;
const fmt = (col: string) => `to_char(${col} AT TIME ZONE '${TZ}', 'DD/MM/YYYY HH24:MI')`;
const TODAY = `(now() AT TIME ZONE '${TZ}')::date`;

export async function tasksTool(pool: Pool, actor: Actor, args: unknown) {
  const parsed = tasksSchema.safeParse(args ?? {});
  if (!parsed.success) throw invalid(parsed.error);
  const { responsavel, situacao, de, ate, busca, pagina } = parsed.data;
  if (de && ate && de > ate) throw badRequest('O início do período (de) é depois do fim (ate).');
  const person = await target(pool, actor, responsavel, false);

  const where: string[] = [NOT_UNDONE];
  const params: unknown[] = [actor.id];
  const p = (v: unknown) => `$${params.push(v)}`;
  // Privada só aparece para a própria dona.
  where.push(`(NOT c.is_private OR c.owner_id = $1)`);
  where.push(`o.level IS NOT NULL`);
  if (person) where.push(`c.owner_id = ${p(person.id)}`);
  if (situacao === 'abertas') where.push('c.completed_at IS NULL AND c.archived_at IS NULL');
  if (situacao === 'atrasadas') where.push(`c.completed_at IS NULL AND c.archived_at IS NULL AND c.due_date < ${TODAY}`);
  if (situacao === 'concluidas') where.push('c.completed_at IS NOT NULL');
  // "todas" = abertas + concluídas; descartadas e arquivadas sem concluir ficam de fora.
  if (situacao === 'todas') where.push('(c.completed_at IS NOT NULL OR c.archived_at IS NULL)');
  const by = parsed.data.periodo_por ?? (situacao === 'concluidas' ? 'conclusao' : 'criacao');
  if (de) where.push(`${DATE_EXPR[by]} >= ${p(de)}::date`);
  if (ate) where.push(`${DATE_EXPR[by]} <= ${p(ate)}::date`);
  if (busca?.trim()) where.push(`c.title ILIKE ${p(`%${busca.trim().replace(/[\\%_]/g, (m) => `\\${m}`)}%`)}`);

  const order =
    situacao === 'concluidas' ? 'c.completed_at DESC, c.id'
      : situacao === 'todas' ? 'c.created_at DESC, c.id'
        : 'c.due_date ASC NULLS LAST, c.due_time ASC NULLS LAST, c.created_at, c.id';
  const rows = await many<any>(
    pool,
    `SELECT c.id, c.num, c.title, c.due_date, c.due_time, c.is_private, c.owner_id,
            o.name AS owner_name, o.active AS owner_active, b.name AS board_name, l.name AS list_name,
            c.completed_at IS NOT NULL AS done, c.archived_at IS NOT NULL AS archived,
            c.due_date < ${TODAY} AS late,
            ${fmt('c.created_at')} AS created, ${fmt('c.completed_at')} AS completed, ${fmt(LAST_CHANGE)} AS changed,
            dl.name AS delegator_name,
            count(*) OVER () AS total
       FROM cards c
       JOIN users o ON o.id = c.owner_id
       LEFT JOIN lists l ON l.id = c.list_id
       LEFT JOIN boards b ON b.id = l.board_id
       LEFT JOIN delegations d ON d.card_id = c.id AND d.status <> 'CANCELED'
       LEFT JOIN users dl ON dl.id = d.delegator_id
      WHERE ${where.join(' AND ')}
      ORDER BY ${order}
      LIMIT ${PAGE_SIZE} OFFSET ${(pagina - 1) * PAGE_SIZE}`,
    params,
  );
  const total = rows.length ? Number(rows[0].total) : 0;
  if (!rows.length) {
    if (pagina > 1) return `Não há página ${pagina}.`;
    return person ? `Nenhuma tarefa encontrada para ${person.name}.` : 'Nenhuma tarefa encontrada.';
  }
  const lines = rows.map((r) => {
    const place = r.board_name ? `${r.board_name} › ${r.list_name ?? '?'}` : 'Caixa de entrada';
    const status = r.done ? 'concluída' : r.archived ? 'arquivada' : r.late ? 'atrasada' : 'aberta';
    const parts = [
      `responsável: ${r.owner_name}${r.owner_active ? '' : ' (inativa)'}`,
      `quadro › fase: ${place}`,
      `prazo: ${r.due_date ? `${r.due_date.slice(8, 10)}/${r.due_date.slice(5, 7)}/${r.due_date.slice(0, 4)}${r.due_time ? ` ${String(r.due_time).slice(0, 5)}` : ''}` : 'sem prazo'}`,
      `situação: ${status}`,
      `criada: ${r.created}`,
      `concluída: ${r.completed ?? '—'}`,
      `última alteração: ${r.changed}`,
    ];
    if (r.delegator_name) parts.push(`delegada por ${r.delegator_name}`);
    if (r.is_private) parts.push('privada');
    const link = r.owner_id === actor.id ? ` ${config.appUrl}/#/tarefa/${r.id}` : '';
    return `- #${r.num} ${r.title} | ${parts.join(' | ')}${link}`;
  });
  const head = `${person ? `Tarefas de ${person.name}` : 'Tarefas de todas as pessoas'} (${situacao}${de || ate ? `, ${by} de ${de ?? '…'} até ${ate ?? '…'}` : ''}):`;
  return [head, ...lines, pageInfo(pagina, total)].join('\n');
}

/* ---------- historico_atividades ---------- */

const KINDS: Record<string, string[]> = {
  criada: ['created', 'captured', 'imported'],
  concluida: ['completed'],
  reaberta: ['reopened', 'completion_undone'],
  delegada: ['delegated', 'redelegated'],
  fase: ['moved', 'accepted'],
  prazo: ['due_changed'],
  comentario: ['comment_added'],
};

const historySchema = z.object({
  pessoa: z.string().max(120).optional(),
  de: isoDate.optional(),
  ate: isoDate.optional(),
  tipos: z.array(z.enum(['criada', 'concluida', 'reaberta', 'delegada', 'fase', 'prazo', 'comentario'])).max(7).optional(),
  pagina: z.number().int().min(1).max(100000).default(1),
});

const cut = (s: string) => (s.length > 220 ? `${s.slice(0, 220)}…` : s);

/**
 * Comentário e motivo de reabertura mostram o texto de hoje, nunca o de antes de editar ou excluir
 * (o texto antigo fica só no log da tarefa, que é de admin, CEO e diretores).
 */
function describeNow(r: { type: string; before: any; after: any; comment_body: string | null; comment_deleted: boolean | null }) {
  if (r.type === 'comment_added') {
    if (r.comment_body === null) return 'comentou';
    return r.comment_deleted ? 'comentou (comentário excluído depois)' : `comentou: “${cut(r.comment_body)}”`;
  }
  if (r.type === 'reopened') {
    if (r.comment_body === null) return 'reabriu a tarefa';
    return r.comment_deleted ? 'reabriu a tarefa (motivo excluído depois)' : `reabriu a tarefa: “${cut(r.comment_body)}”`;
  }
  return describeEvent(r);
}

export async function historyTool(pool: Pool, actor: Actor, args: unknown) {
  const parsed = historySchema.safeParse(args ?? {});
  if (!parsed.success) throw invalid(parsed.error);
  const { pessoa, tipos, pagina } = parsed.data;
  const person = await target(pool, actor, pessoa, true);
  const kinds = tipos?.length ? tipos : Object.keys(KINDS);
  const types = [...new Set(kinds.flatMap((k) => KINDS[k]))];

  const params: unknown[] = [actor.id, types];
  const p = (v: unknown) => `$${params.push(v)}`;
  const where = [
    'e.type = ANY($2::text[])',
    '(NOT c.is_private OR c.owner_id = $1)',
    NOT_UNDONE,
    // A captura também grava "created": conta uma vez só.
    `NOT (e.type = 'created' AND EXISTS (SELECT 1 FROM card_events x WHERE x.card_id = e.card_id AND x.type = 'captured'))`,
  ];
  if (person) where.push(`e.actor_id = ${p(person.id)}`);
  else where.push('e.actor_id IS NOT NULL');
  where.push(`(e.created_at AT TIME ZONE '${TZ}')::date >= coalesce(${p(parsed.data.de ?? null)}::date, ${TODAY} - 7)`);
  where.push(`(e.created_at AT TIME ZONE '${TZ}')::date <= coalesce(${p(parsed.data.ate ?? null)}::date, ${TODAY})`);

  const rows = await many<any>(
    pool,
    `SELECT e.type, e.before, e.after, ${fmt('e.created_at')} AS at, a.name AS actor_name,
            c.num, c.title, o.name AS owner_name, c.owner_id,
            cm.body AS comment_body, cm.deleted_at IS NOT NULL AS comment_deleted,
            count(*) OVER () AS total,
            to_char(coalesce(${p(parsed.data.de ?? null)}::date, ${TODAY} - 7), 'DD/MM/YYYY') AS d_from,
            to_char(coalesce(${p(parsed.data.ate ?? null)}::date, ${TODAY}), 'DD/MM/YYYY') AS d_to
       FROM card_events e
       JOIN cards c ON c.id = e.card_id
       JOIN users o ON o.id = c.owner_id
       LEFT JOIN users a ON a.id = e.actor_id
       -- Texto atual do comentário (item 124): pelo commentId; nos registros antigos e no motivo do "Reabrir",
       -- pelo comentário gravado na mesma transação (mesma tarefa, autor e horário).
       LEFT JOIN LATERAL (
         SELECT x.body, x.deleted_at FROM comments x
          WHERE e.type IN ('comment_added', 'reopened') AND x.card_id = e.card_id
            AND (x.id::text = e.after->>'commentId'
                 OR (e.after->>'commentId' IS NULL AND x.created_at = e.created_at AND x.author_id = e.actor_id))
          LIMIT 1
       ) cm ON true
      WHERE ${where.join(' AND ')}
      ORDER BY e.created_at DESC, e.id DESC
      LIMIT ${PAGE_SIZE} OFFSET ${(pagina - 1) * PAGE_SIZE}`,
    params,
  );
  const who = person ? person.name : 'todas as pessoas';
  if (!rows.length) return pagina > 1 ? `Não há página ${pagina}.` : `Nenhuma atividade de ${who} no período.`;
  const total = Number(rows[0].total);
  const lines = rows.map((r) => {
    const what = describeNow(r);
    const owner = r.owner_id === (person?.id ?? null) ? '' : ` (de ${r.owner_name})`;
    return `- ${r.at} — ${person ? '' : `${r.actor_name ?? 'Sistema'} — `}${what} — #${r.num} ${r.title}${owner}`;
  });
  return [`Atividades de ${who} de ${rows[0].d_from} a ${rows[0].d_to} (mais recentes primeiro):`, ...lines, pageInfo(pagina, total)].join('\n');
}
