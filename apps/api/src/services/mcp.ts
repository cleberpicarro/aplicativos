import { z } from 'zod';
import { config } from '../config.js';
import { many, one, tx, type Db, type Pool } from '../lib/db.js';
import { HttpError, badRequest } from '../lib/errors.js';
import { isoDate } from '../lib/dates.js';
import type { Actor } from './actors.js';
import * as tasks from './tasks.js';
import { inbox } from './delegation.js';
import { tableRows, type Condition } from './table.js';
import { logEvent } from './events.js';
import { CONSULTA_TOOLS, tasksTool, historyTool } from './mcpConsulta.js';

/**
 * Item 65: conector MCP (Model Context Protocol). O assistente de IA (Claude ou outro compatível)
 * chama estas ferramentas em nome da pessoa que clicou em "Permitir", com as mesmas regras do app:
 * só os quadros dela, e tarefas criadas por ela.
 */

const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
export const MAX_TOOL_TASKS = 20;
const LIST_LIMIT = 50;

const INSTRUCTIONS =
  'SyncTasks é o app de tarefas da Nerus. Use listar_quadros para saber os quadros e fases da pessoa; ' +
  'criar_tarefas para criar tarefas (sem quadro, vão para a caixa de entrada); ver_tarefas para consultar as tarefas dela; ' +
  'editar_tarefa para mudar título, descrição ou prazo de uma tarefa dela (pelo número, como #12, ou pelo link). ' +
  'consultar_tarefas e historico_atividades são só leitura: gestores (CEO, diretores e gestores) consultam as tarefas e o histórico de qualquer pessoa, ' +
  'com filtros e páginas de 50; as demais pessoas, só os próprios. ' +
  'Datas no formato AAAA-MM-DD, no fuso de Brasília. Antes de criar ou editar, confirme com a pessoa o que vai mudar.';

const TOOLS = [
  {
    name: 'listar_quadros',
    title: 'Listar quadros e fases',
    description: 'Lista os quadros da pessoa no SyncTasks, com as fases de cada um, na ordem do app.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'criar_tarefas',
    title: 'Criar tarefas',
    description:
      `Cria de 1 a ${MAX_TOOL_TASKS} tarefas no SyncTasks da pessoa, todas ou nenhuma. ` +
      'Sem "quadro", a tarefa vai para a caixa de entrada, para a pessoa organizar depois. ' +
      'Com "quadro" e sem "fase", vai para a primeira fase do quadro. Quadro e fase são achados pelo nome (sem diferenciar maiúsculas e acentos).',
    inputSchema: {
      type: 'object',
      properties: {
        tarefas: {
          type: 'array',
          minItems: 1,
          maxItems: MAX_TOOL_TASKS,
          items: {
            type: 'object',
            properties: {
              titulo: { type: 'string', maxLength: 200, description: 'Título curto da tarefa.' },
              descricao: { type: 'string', maxLength: 20000, description: 'Detalhes (opcional).' },
              prazo: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: 'Prazo AAAA-MM-DD (opcional).' },
              quadro: { type: 'string', description: 'Nome do quadro (opcional).' },
              fase: { type: 'string', description: 'Nome da fase dentro do quadro (opcional).' },
            },
            required: ['titulo'],
            additionalProperties: false,
          },
        },
      },
      required: ['tarefas'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  {
    name: 'ver_tarefas',
    title: 'Ver minhas tarefas',
    description: `Mostra até ${LIST_LIMIT} tarefas abertas da pessoa (as privadas também, porque são dela), ordenadas pelo prazo.`,
    inputSchema: {
      type: 'object',
      properties: {
        situacao: {
          type: 'string',
          enum: ['abertas', 'atrasadas', 'hoje', 'proximos_7_dias', 'caixa_de_entrada'],
          description: 'Qual recorte (padrão: abertas).',
        },
        busca: { type: 'string', maxLength: 200, description: 'Texto que aparece no título (opcional).' },
        quadro: { type: 'string', description: 'Só deste quadro (opcional).' },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'editar_tarefa',
    title: 'Editar tarefa',
    description:
      'Muda o título, a descrição e/ou o prazo de uma tarefa aberta da pessoa (não arquivada). ' +
      'A tarefa é indicada pelo número (como "#12" ou "12", o mesmo que ver_tarefas mostra) ou pelo link. ' +
      'O número se repete entre quadros: se houver mais de uma tarefa com ele, informe também "quadro" ("Caixa de entrada" para a caixa). ' +
      'Para tirar o prazo, mande prazo vazio (""). Quem delegou a tarefa é avisado da mudança de prazo, como no app.',
    inputSchema: {
      type: 'object',
      properties: {
        tarefa: { type: 'string', maxLength: 300, description: 'Número da tarefa (ex.: "#12") ou o link dela.' },
        quadro: { type: 'string', description: 'Nome do quadro, para quando o número se repete (opcional).' },
        titulo: { type: 'string', maxLength: 200, description: 'Novo título (opcional).' },
        descricao: { type: 'string', maxLength: 20000, description: 'Nova descrição, substitui a atual (opcional).' },
        prazo: { type: 'string', pattern: '^(\\d{4}-\\d{2}-\\d{2})?$', description: 'Novo prazo AAAA-MM-DD, ou "" para tirar o prazo (opcional).' },
        hora: { type: 'string', pattern: '^(\\d{2}:\\d{2})?$', description: 'Hora do prazo HH:MM (24 h, Brasília), ou "" para tirar só a hora (opcional; precisa de prazo).' },
      },
      required: ['tarefa'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  },
];

/** Para achar quadro e fase pelo nome: sem maiúsculas, sem acentos e sem espaços sobrando. */
export function norm(s: string) {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/** Nome exato primeiro; senão, o único que contém o texto. */
function findByName<T extends { name: string }>(items: T[], wanted: string): T | undefined {
  const w = norm(wanted);
  const exact = items.filter((i) => norm(i.name) === w);
  if (exact.length) return exact[0];
  const part = items.filter((i) => norm(i.name).includes(w));
  return part.length === 1 ? part[0] : undefined;
}

interface Board { id: string; name: string; lists: { id: string; name: string }[] }

async function boardsOf(db: Db, actor: Actor): Promise<Board[]> {
  const rows = await many(
    db,
    `SELECT b.id, b.name, l.id AS list_id, l.name AS list_name FROM boards b
       LEFT JOIN lists l ON l.board_id = b.id AND l.archived_at IS NULL
      WHERE b.owner_id = $1 AND b.archived_at IS NULL ORDER BY b.position, l.position`,
    [actor.id],
  );
  const out: Board[] = [];
  for (const r of rows) {
    let b = out.find((x) => x.id === r.id);
    if (!b) out.push((b = { id: r.id, name: r.name, lists: [] }));
    if (r.list_id) b.lists.push({ id: r.list_id, name: r.list_name });
  }
  return out;
}

const names = (items: { name: string }[]) => items.map((i) => `“${i.name}”`).join(', ');

function brDate(iso: string) {
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}
const link = (id: string) => `${config.appUrl}/#/tarefa/${id}`;

function needHierarchy(actor: Actor) {
  if (actor.level === null) throw new HttpError(403, 'Administradores fora da hierarquia não têm quadros nem tarefas.');
}

export async function listBoardsTool(pool: Pool, actor: Actor) {
  needHierarchy(actor);
  const boards = await boardsOf(pool, actor);
  if (!boards.length) return 'A pessoa ainda não tem quadros. Tarefas sem quadro vão para a caixa de entrada.';
  return [
    `Quadros de ${actor.name}:`,
    ...boards.map((b) => `- ${b.name}: ${b.lists.length ? b.lists.map((l) => l.name).join(', ') : '(sem fases)'}`),
    'Sem quadro informado, a tarefa vai para a caixa de entrada.',
  ].join('\n');
}

const createSchema = z.object({
  tarefas: z
    .array(
      z.object({
        titulo: z.string().trim().min(1, 'Toda tarefa precisa de título.').max(200),
        descricao: z.string().max(20000).optional(),
        prazo: isoDate.optional(),
        quadro: z.string().max(80).optional(),
        fase: z.string().max(60).optional(),
      }),
    )
    .min(1)
    .max(MAX_TOOL_TASKS),
});

async function createTool(pool: Pool, actor: Actor, args: unknown) {
  needHierarchy(actor);
  const parsed = createSchema.safeParse(args);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw badRequest(`Dado inválido${issue?.path.length ? ` em ${issue.path.join('.')}` : ''}: ${issue?.message ?? ''}`.trim());
  }
  return tx(pool, async (db) => {
    const boards = await boardsOf(db, actor);
    const lines: string[] = [];
    for (const t of parsed.data.tarefas) {
      let where = 'Caixa de entrada';
      let card: { id: string; num: number };
      const description = (t.descricao ?? '').trim();
      if (t.quadro?.trim()) {
        const b = findByName(boards, t.quadro);
        if (!b) throw badRequest(`Quadro “${t.quadro}” não encontrado. Quadros da pessoa: ${names(boards) || 'nenhum'}.`);
        const l = t.fase?.trim() ? findByName(b.lists, t.fase) : b.lists[0];
        if (!l) throw badRequest(t.fase?.trim() ? `Fase “${t.fase}” não encontrada no quadro “${b.name}”. Fases: ${names(b.lists)}.` : `O quadro “${b.name}” não tem fases.`);
        card = await tasks.createCard(db, actor, l.id, t.titulo, description);
        where = `${b.name} › ${l.name}`;
      } else {
        // Como a captura da web: sem quadro, a tarefa espera na caixa de entrada.
        card = (await one(
          db,
          `INSERT INTO cards (owner_id, list_id, title, description, source, created_by) VALUES ($1, NULL, $2, $3, 'assistente', $1) RETURNING id, num`,
          [actor.id, t.titulo, description],
        ))!;
        await logEvent(db, card.id, actor.id, 'created', undefined, description ? { title: t.titulo, description, via: 'assistente' } : { title: t.titulo, via: 'assistente' });
      }
      await db.query(`UPDATE cards SET source = 'assistente' WHERE id = $1`, [card.id]);
      if (t.prazo) await tasks.updateCard(db, actor, card.id, { dueDate: t.prazo });
      lines.push(`- #${card.num} ${t.titulo} (${where}${t.prazo ? `, prazo ${brDate(t.prazo)}` : ''}) ${link(card.id)}`);
    }
    const n = lines.length;
    return [`${n === 1 ? 'Criada 1 tarefa' : `Criadas ${n} tarefas`} no SyncTasks de ${actor.name}:`, ...lines].join('\n');
  });
}

const listSchema = z.object({
  situacao: z.enum(['abertas', 'atrasadas', 'hoje', 'proximos_7_dias', 'caixa_de_entrada']).default('abertas'),
  busca: z.string().max(200).optional(),
  quadro: z.string().max(80).optional(),
});

export async function listTool(pool: Pool, actor: Actor, args: unknown) {
  needHierarchy(actor);
  const parsed = listSchema.safeParse(args ?? {});
  if (!parsed.success) throw badRequest('Situação inválida. Use abertas, atrasadas, hoje, proximos_7_dias ou caixa_de_entrada.');
  const { situacao, busca, quadro } = parsed.data;
  let cards;
  if (situacao === 'caixa_de_entrada') {
    cards = (await inbox(pool, actor)).filter((c) => !busca?.trim() || norm(c.title).includes(norm(busca)));
  } else {
    const all: Condition[] = [{ field: 'status', op: 'eq', value: 'open' }];
    if (situacao === 'atrasadas') all.push({ field: 'due', op: 'before', value: 'today' });
    if (situacao === 'hoje') all.push({ field: 'due', op: 'eq', value: 'today' });
    if (situacao === 'proximos_7_dias') all.push({ field: 'due', op: 'next_days', value: 7 });
    if (busca?.trim()) all.push({ field: 'title', op: 'contains', value: busca.trim() });
    if (quadro?.trim()) {
      const boards = await boardsOf(pool, actor);
      const b = findByName(boards, quadro);
      if (!b) throw badRequest(`Quadro “${quadro}” não encontrado. Quadros da pessoa: ${names(boards) || 'nenhum'}.`);
      all.push({ field: 'board', op: 'eq', value: b.id });
    }
    cards = (await tableRows(pool, actor, { all, any: [] }, 'due', 'asc', 0, LIST_LIMIT + 1)).rows;
  }
  if (!cards.length) return 'Nenhuma tarefa encontrada.';
  const lines = cards.slice(0, LIST_LIMIT).map((c) => {
    const parts = [c.boardName ? `${c.boardName}${'listName' in c && c.listName ? ` › ${c.listName}` : ''}` : 'Caixa de entrada'];
    if (c.dueDate) parts.push(`prazo ${brDate(c.dueDate)}${c.dueTime ? ` ${c.dueTime}` : ''}`);
    if (c.delegation) parts.push(`delegada por ${c.delegation.delegatorName}`);
    if (c.child) parts.push(c.child.status === 'DECLINED' ? `devolvida por ${c.child.ownerName}, aguardando sua decisão` : `delegada para ${c.child.ownerName}`);
    if (c.isPrivate) parts.push('privada');
    return `- #${c.num} ${c.title} (${parts.join(', ')}) ${link(c.id)}`;
  });
  const more = cards.length > LIST_LIMIT ? `\nHá mais tarefas; mostrando as ${LIST_LIMIT} primeiras.` : '';
  return `${lines.join('\n')}${more}`;
}

const editSchema = z.object({
  tarefa: z.string().trim().min(1, 'Informe o número ou o link da tarefa.').max(300),
  quadro: z.string().max(80).optional(),
  titulo: z.string().trim().min(1, 'O título não pode ficar vazio.').max(200).optional(),
  descricao: z.string().max(20000).optional(),
  prazo: z.union([isoDate, z.literal('')]).optional(),
  hora: z.union([z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM, de 00:00 a 23:59.'), z.literal('')]).optional(),
});

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const INBOX = 'Caixa de entrada';

/** Só tarefas da própria pessoa, não arquivadas: pelo link (id) ou pelo número, com o quadro para desempatar. */
export async function findOwnCard(db: Db, actor: Actor, ref: string, quadro?: string) {
  const base = `SELECT c.id, c.num, c.title, c.due_date, to_char(c.due_time, 'HH24:MI') AS due_time, b.name AS board_name FROM cards c
       LEFT JOIN lists l ON l.id = c.list_id LEFT JOIN boards b ON b.id = l.board_id
      WHERE c.owner_id = $1 AND c.archived_at IS NULL`;
  const byId = ref.match(UUID);
  if (byId) {
    const row = await one(db, `${base} AND c.id = $2`, [actor.id, byId[0].toLowerCase()]);
    if (!row) throw badRequest('Tarefa não encontrada entre as tarefas abertas da pessoa.');
    return row;
  }
  const n = ref.match(/^#?\s*(\d{1,9})$/);
  if (!n) throw badRequest('Informe a tarefa pelo número (como "#12") ou pelo link.');
  let rows = await many(db, `${base} AND c.num = $2 ORDER BY c.created_at`, [actor.id, Number(n[1])]);
  if (quadro?.trim()) {
    const w = norm(quadro);
    const where = (r: any) => norm(r.board_name ?? INBOX);
    const exact = rows.filter((r) => where(r) === w);
    rows = exact.length ? exact : rows.filter((r) => where(r).includes(w));
  }
  if (!rows.length) throw badRequest(`Nenhuma tarefa aberta #${n[1]}${quadro?.trim() ? ` no quadro “${quadro}”` : ''}.`);
  if (rows.length > 1) {
    throw badRequest(`Há mais de uma tarefa #${n[1]}: ${rows.map((r) => `“${r.title}” (${r.board_name ?? INBOX})`).join(', ')}. Informe o quadro.`);
  }
  return rows[0];
}

async function editTool(pool: Pool, actor: Actor, args: unknown) {
  needHierarchy(actor);
  const parsed = editSchema.safeParse(args);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw badRequest(`Dado inválido${issue?.path.length ? ` em ${issue.path.join('.')}` : ''}: ${issue?.message ?? ''}`.trim());
  }
  const { tarefa, quadro, titulo, descricao, prazo, hora } = parsed.data;
  if (titulo === undefined && descricao === undefined && prazo === undefined && hora === undefined) throw badRequest('Nada para mudar: informe título, descrição, prazo ou hora.');
  return tx(pool, async (db) => {
    const card = await findOwnCard(db, actor, tarefa, quadro);
    const before: string | null = card.due_date ?? null;
    const beforeTime: string | null = before ? card.due_time ?? null : null;
    const dueDate = prazo === undefined ? undefined : prazo === '' ? null : prazo;
    const dueTime = hora === undefined ? undefined : hora === '' ? null : hora;
    await tasks.updateCard(db, actor, card.id, { title: titulo, description: descricao, dueDate, dueTime });
    const afterDate = dueDate === undefined ? before : dueDate;
    const afterTime = afterDate ? (dueTime === undefined ? beforeTime : dueTime) : null;
    const show = (d: string | null, t: string | null) => (d ? `${brDate(d)}${t ? ` ${t}` : ''}` : 'sem prazo');
    const changes: string[] = [];
    if (titulo !== undefined && titulo !== card.title) changes.push(`título “${card.title}” → “${titulo}”`);
    if (descricao !== undefined) changes.push('descrição atualizada');
    if (afterDate !== before || afterTime !== beforeTime) changes.push(`prazo ${show(before, beforeTime)} → ${show(afterDate, afterTime)}`);
    const head = `#${card.num} ${titulo ?? card.title} (${card.board_name ?? INBOX})`;
    return changes.length ? `Tarefa ${head} atualizada: ${changes.join('; ')}. ${link(card.id)}` : `Tarefa ${head} já estava assim; nada mudou. ${link(card.id)}`;
  });
}

type Rpc = { jsonrpc?: string; id?: string | number | null; method?: string; params?: any };

const ok = (id: Rpc['id'], result: unknown) => ({ jsonrpc: '2.0', id, result });
const fail = (id: Rpc['id'], code: number, message: string) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

/** Uma mensagem JSON-RPC. Notificação (sem id) não tem resposta: devolve null. */
export async function handleRpc(pool: Pool, actor: Actor, msg: Rpc) {
  if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return fail(msg?.id, -32600, 'Requisição inválida.');
  const isNotification = msg.id === undefined;
  if (isNotification) return null;
  switch (msg.method) {
    case 'initialize': {
      const asked = msg.params?.protocolVersion;
      return ok(msg.id, {
        protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'synctasks', title: 'SyncTasks', version: '1.0.0' },
        instructions: INSTRUCTIONS,
      });
    }
    case 'ping':
      return ok(msg.id, {});
    case 'tools/list':
      return ok(msg.id, { tools: [...TOOLS, ...CONSULTA_TOOLS] });
    case 'tools/call': {
      const name = msg.params?.name;
      const args = msg.params?.arguments ?? {};
      try {
        let text: string;
        if (name === 'listar_quadros') text = await listBoardsTool(pool, actor);
        else if (name === 'criar_tarefas') text = await createTool(pool, actor, args);
        else if (name === 'ver_tarefas') text = await listTool(pool, actor, args);
        else if (name === 'editar_tarefa') text = await editTool(pool, actor, args);
        else if (name === 'consultar_tarefas') { needHierarchy(actor); text = await tasksTool(pool, actor, args); }
        else if (name === 'historico_atividades') { needHierarchy(actor); text = await historyTool(pool, actor, args); }
        else return fail(msg.id, -32602, `Ferramenta desconhecida: ${String(name)}.`);
        return ok(msg.id, { content: [{ type: 'text', text }] });
      } catch (err) {
        // Erro de regra (quadro não encontrado, sem permissão…) volta para o assistente explicar à pessoa.
        if (err instanceof HttpError) return ok(msg.id, { content: [{ type: 'text', text: err.message }], isError: true });
        throw err;
      }
    }
    default:
      return fail(msg.id, -32601, `Método não suportado: ${msg.method}.`);
  }
}
