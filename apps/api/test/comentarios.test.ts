/**
 * Item 124: editar, excluir e concluir comentários (opção A).
 * Editar e excluir: só o autor, com a tarefa aberta; nada some do banco e o texto de antes vai para o log.
 * Concluir/reabrir: quem pode comentar (detentor e delegador), em qualquer comentário.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { setup, api, newTask, delegateTask, acceptTask, type Ctx } from './helpers.js';
import { runFollowerMail } from '../src/services/followers.js';
import { tx } from '../src/lib/db.js';

let ctx: Ctx;
let call: ReturnType<typeof api>;

beforeEach(async () => {
  ctx = await setup();
  call = api(ctx);
});
afterEach(async () => {
  await ctx.app.close();
  await ctx.pool.end();
});

const url = (card: string, cm: string, extra = '') => `/api/cards/${card}/comments/${cm}${extra}`;
const comments = async (who: string, card: string) => (await call(who, 'GET', `/api/cards/${card}`)).body.comments as any[];
const events = async (card: string) => (await call('admin', 'GET', `/api/cards/${card}/events`)).body as any[];

async function delegated() {
  const t = await newTask(ctx, 'gest', 'Orçamento');
  const d = await delegateTask(ctx, 'gest', t.id, 'func');
  await acceptTask(ctx, 'func', d.cardId);
  const mine = (await call('func', 'POST', `/api/cards/${d.cardId}/comments`, { body: 'Combinado, jullho' })).body.id as string;
  const boss = (await call('gest', 'POST', `/api/cards/${d.cardId}/comments`, { body: 'Inclua as contratações' })).body.id as string;
  return { ...d, parent: t.id, mine, boss };
}

describe('editar comentário (item 124)', () => {
  it('o autor edita; aparece “editado”; o log guarda antes e depois', async () => {
    const d = await delegated();
    expect((await call('func', 'PATCH', url(d.cardId, d.mine), { body: '  Combinado, julho ' })).status).toBe(200);
    const c = (await comments('gest', d.cardId)).find((x) => x.id === d.mine);
    expect(c.body).toBe('Combinado, julho');
    expect(c.editedAt).toBeTruthy();
    expect(c.canEdit).toBe(false); // para o delegador, o comentário não é dele
    expect((await comments('func', d.cardId)).find((x) => x.id === d.mine).canEdit).toBe(true);
    const ev = (await events(d.cardId)).find((e) => e.type === 'comment_edited');
    expect(ev.before).toEqual({ body: 'Combinado, jullho' });
    expect(ev.after).toMatchObject({ body: 'Combinado, julho' });
    // mesmo texto: nada muda e nada vai para o log
    expect((await call('func', 'PATCH', url(d.cardId, d.mine), { body: 'Combinado, julho' })).status).toBe(200);
    expect((await events(d.cardId)).filter((e) => e.type === 'comment_edited')).toHaveLength(1);
    expect((await call('func', 'PATCH', url(d.cardId, d.mine), { body: '   ' })).status).toBe(422);
  });

  it('ninguém edita o comentário de outra pessoa: nem o delegador, nem a auditoria, nem quem não vê a tarefa', async () => {
    const d = await delegated();
    expect((await call('gest', 'PATCH', url(d.cardId, d.mine), { body: 'x' })).status).toBe(403);
    expect((await call('func', 'PATCH', url(d.cardId, d.boss), { body: 'x' })).status).toBe(403);
    for (const who of ['admin', 'ceo', 'dir']) expect((await call(who, 'PATCH', url(d.cardId, d.mine), { body: 'x' })).status, who).toBe(403);
    expect((await call('func2', 'PATCH', url(d.cardId, d.mine), { body: 'x' })).status).toBe(404);
    expect((await comments('func', d.cardId)).find((x) => x.id === d.mine).body).toBe('Combinado, jullho');
  });

  it('tarefa arquivada não muda; quem transferiu a tarefa perde o acesso aos próprios comentários', async () => {
    const t = await newTask(ctx, 'gest', 'Vai para o colega');
    const cm = (await call('gest', 'POST', `/api/cards/${t.id}/comments`, { body: 'Nota' })).body.id;
    await call('gest', 'POST', `/api/cards/${t.id}/transfer`, { toUserId: ctx.users.gest2.id });
    expect((await call('gest', 'PATCH', url(t.id, cm), { body: 'x' })).status).toBeGreaterThanOrEqual(403);
    const d = await delegated();
    await call('func', 'POST', `/api/cards/${d.cardId}/complete`);
    await call('gest', 'POST', `/api/delegations/${d.delegationId}/ack`);
    expect((await call('func', 'PATCH', url(d.cardId, d.mine), { body: 'x' })).status).toBe(409);
    expect((await call('func', 'DELETE', url(d.cardId, d.mine))).status).toBe(409);
    expect((await call('gest', 'POST', url(d.cardId, d.mine, '/done'), { done: true })).status).toBe(409);
  });
});

describe('excluir comentário (item 124)', () => {
  it('o autor exclui; fica “Comentário excluído”, sem o texto; o texto continua no banco e no log', async () => {
    const d = await delegated();
    expect((await call('gest', 'DELETE', url(d.cardId, d.mine))).status).toBe(403);
    expect((await call('dir', 'DELETE', url(d.cardId, d.mine))).status).toBe(403);
    expect((await call('func', 'DELETE', url(d.cardId, d.mine))).status).toBe(200);
    const c = (await comments('gest', d.cardId)).find((x) => x.id === d.mine);
    expect(c.body).toBe('');
    expect(c.deletedAt).toBeTruthy();
    expect(c.deletedByName).toBe('Func Teste');
    expect(c.canDone).toBe(false);
    const row = (await ctx.pool.query('SELECT body, deleted_by FROM comments WHERE id = $1', [d.mine])).rows[0];
    expect(row).toEqual({ body: 'Combinado, jullho', deleted_by: ctx.users.func.id });
    expect((await events(d.cardId)).find((e) => e.type === 'comment_deleted').before).toEqual({ body: 'Combinado, jullho' });
    // excluído não se edita, não se conclui e não volta
    expect((await call('func', 'PATCH', url(d.cardId, d.mine), { body: 'de volta' })).status).toBe(409);
    expect((await call('func', 'DELETE', url(d.cardId, d.mine))).status).toBe(409);
    expect((await call('gest', 'POST', url(d.cardId, d.mine, '/done'), { done: true })).status).toBe(409);
    await expect(ctx.pool.query('UPDATE comments SET deleted_at = NULL WHERE id = $1', [d.mine])).rejects.toThrow(/não volta/);
    await expect(ctx.pool.query('UPDATE comments SET author_id = $2 WHERE id = $1', [d.mine, ctx.users.gest.id])).rejects.toThrow(/não podem ser alterados/);
    // exportar tarefas deixa o excluído de fora
    const exp = (await call('func', 'GET', '/api/export')).body;
    expect(JSON.stringify(exp)).not.toContain('jullho');
  });

  it('motivo do Reabrir: corrige, mas não exclui; justificativa da devolução: nem edita nem exclui', async () => {
    const d = await delegated();
    await call('func', 'POST', `/api/cards/${d.cardId}/complete`);
    await call('gest', 'POST', `/api/delegations/${d.delegationId}/reopen`, { comment: 'Falta a lnha de viagens' });
    const reopen = (await comments('gest', d.cardId)).find((x) => x.kind === 'reopen');
    expect(reopen).toMatchObject({ canEdit: true, canDelete: false });
    expect((await call('gest', 'DELETE', url(d.cardId, reopen.id))).status).toBe(409);
    expect((await call('gest', 'PATCH', url(d.cardId, reopen.id), { body: 'x' })).status).toBe(422);
    expect((await call('gest', 'PATCH', url(d.cardId, reopen.id), { body: 'Falta a linha de viagens' })).status).toBe(200);

    const t = await newTask(ctx, 'gest', 'Volta para mim');
    const d2 = await delegateTask(ctx, 'gest', t.id, 'func');
    await call('func', 'POST', `/api/cards/${d2.cardId}/decline`, { reason: 'Não é comigo' });
    await call('gest', 'POST', `/api/delegations/${d2.delegationId}/resume`);
    const ret = (await comments('gest', t.id)).find((x) => x.kind === 'returned');
    expect(ret).toMatchObject({ canEdit: false, canDelete: false, canDone: true });
    expect((await call('gest', 'PATCH', url(t.id, ret.id), { body: 'outra coisa' })).status).toBe(409);
    expect((await call('gest', 'DELETE', url(t.id, ret.id))).status).toBe(409);
  });
});

describe('concluir comentário (item 124)', () => {
  it('detentor e delegador concluem e reabrem qualquer comentário; a tarefa não muda; vai para o log', async () => {
    const d = await delegated();
    expect((await call('func', 'POST', url(d.cardId, d.boss, '/done'), { done: true })).status).toBe(200);
    let c = (await comments('gest', d.cardId)).find((x) => x.id === d.boss);
    expect(c.doneAt).toBeTruthy();
    expect(c.doneByName).toBe('Func Teste');
    expect((await call('gest', 'GET', `/api/cards/${d.cardId}`)).body.card.completedAt).toBeNull();
    expect((await call('gest', 'POST', url(d.cardId, d.boss, '/done'), { done: false })).status).toBe(200);
    c = (await comments('func', d.cardId)).find((x) => x.id === d.boss);
    expect(c.doneAt).toBeNull();
    expect((await call('gest', 'POST', url(d.cardId, d.mine, '/done'), { done: true })).status).toBe(200);
    for (const who of ['admin', 'ceo', 'dir']) expect((await call(who, 'POST', url(d.cardId, d.mine, '/done'), { done: false })).status, who).toBe(403);
    expect((await call('func2', 'POST', url(d.cardId, d.mine, '/done'), { done: false })).status).toBe(404);
    const types = (await events(d.cardId)).map((e) => e.type);
    expect(types.filter((t) => t.startsWith('comment_'))).toEqual(['comment_added', 'comment_added', 'comment_done', 'comment_undone', 'comment_done']);
    // concluído continua editável pelo autor
    expect((await call('func', 'PATCH', url(d.cardId, d.mine), { body: 'Combinado, julho' })).status).toBe(200);
  });
});

describe('substituto e comentários (item 124 com o item 72)', () => {
  it('o substituto mexe só no que ele mesmo escreveu, e a pessoa não mexe no que o substituto escreveu', async () => {
    const t = await newTask(ctx, 'gest', 'Comum do gestor');
    expect((await call('gest', 'POST', '/api/substitution', { substituteId: ctx.users.gest2.id, shareCommon: true })).status).toBe(200);
    const como = async (method: 'POST' | 'PATCH' | 'DELETE', u: string, payload?: unknown) =>
      (await ctx.app.inject({ method, url: u, headers: { cookie: ctx.users.gest2.cookie, 'x-synctasks': '1', 'x-synctasks-como': ctx.users.gest.id }, payload: payload as any })).statusCode;
    const own = (await call('gest', 'POST', `/api/cards/${t.id}/comments`, { body: 'Escrito pelo gestor' })).body.id;
    const r = await ctx.app.inject({ method: 'POST', url: `/api/cards/${t.id}/comments`, headers: { cookie: ctx.users.gest2.cookie, 'x-synctasks': '1', 'x-synctasks-como': ctx.users.gest.id }, payload: { body: 'Escrito pelo substituto' } });
    const viaSub = r.json().id;
    expect(await como('PATCH', url(t.id, own), { body: 'x' })).toBe(403);
    expect(await como('PATCH', url(t.id, viaSub), { body: 'Corrigido pelo substituto' })).toBe(200);
    expect(await como('POST', url(t.id, own, '/done'), { done: true })).toBe(200);
    expect((await call('gest', 'PATCH', url(t.id, viaSub), { body: 'x' })).status).toBe(403);
    expect((await call('gest', 'DELETE', url(t.id, viaSub))).status).toBe(403);
    expect(await como('DELETE', url(t.id, viaSub))).toBe(200);
  });
});

describe('seguidores e comentários (item 124 com o item 81)', () => {
  it('o e-mail mostra o texto de agora: editado já corrigido, excluído sem texto nenhum', async () => {
    const t = await newTask(ctx, 'gest', 'Com seguidor');
    const to = 'ana.souza@nerus.com.br';
    expect((await call('gest', 'POST', `/api/cards/${t.id}/followers`, { email: to })).status).toBe(200);
    const a = (await call('gest', 'POST', `/api/cards/${t.id}/comments`, { body: 'senha123 por engano' })).body.id;
    const b = (await call('gest', 'POST', `/api/cards/${t.id}/comments`, { body: 'Reunião às 10h' })).body.id;
    await call('gest', 'DELETE', url(t.id, a));
    await call('gest', 'PATCH', url(t.id, b), { body: 'Reunião às 11h' });
    await call('gest', 'POST', url(t.id, b, '/done'), { done: true });
    await tx(ctx.pool, (db) => runFollowerMail(db, new Date(Date.now() + 10 * 60_000)));
    const rows = (await ctx.pool.query('SELECT subject, body FROM email_outbox WHERE to_email = $1', [to])).rows;
    expect(rows).toHaveLength(1);
    const all = rows[0].subject + rows[0].body;
    expect(all).not.toContain('senha123');
    expect(all).not.toContain('10h');
    expect(all).toContain('comentou (comentário excluído depois)');
    expect(all).toContain('excluiu um comentário');
    expect(all).toContain('editou um comentário: “Reunião às 11h”');
    expect(all).toContain('marcou um comentário como concluído: “Reunião às 11h”');
    // na tela da auditoria o log continua completo
    expect(JSON.stringify(await events(t.id))).toContain('senha123');
  });

  it('o substituto aparece como quem excluiu ou concluiu', async () => {
    const t = await newTask(ctx, 'gest', 'Comum do gestor');
    await call('gest', 'POST', '/api/substitution', { substituteId: ctx.users.gest2.id, shareCommon: true });
    const h = { cookie: ctx.users.gest2.cookie, 'x-synctasks': '1', 'x-synctasks-como': ctx.users.gest.id };
    const cm = (await call('gest', 'POST', `/api/cards/${t.id}/comments`, { body: 'Nota' })).body.id;
    await ctx.app.inject({ method: 'POST', url: url(t.id, cm, '/done'), headers: h, payload: { done: true } });
    const c = (await comments('gest', t.id)).find((x) => x.id === cm);
    expect(c.doneByName).toBe('Gest2 Teste');
  });
});
