/**
 * Item 129: dar ciente na tarefa delegada conclui junto a tarefa de origem de quem deu o ciente (e arquiva, se for própria;
 * se ela veio de cima, só conclui e vai para o ciente de quem delegou). O aviso traz Desfazer (desarquivar + desfazer conclusão).
 * Faxina única em Configurações para as tarefas que ficaram abertas depois do ciente, antes deste item.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { setup, api, newTask, delegateTask, acceptTask, type Ctx } from './helpers.js';

let ctx: Ctx;
let call: ReturnType<typeof api>;

beforeAll(async () => {
  ctx = await setup();
  call = api(ctx);
});
afterAll(async () => {
  await ctx.app.close();
  await ctx.pool.end();
});

const card = async (who: string, id: string) => (await call(who, 'GET', `/api/cards/${id}`)).body.card;

/** gest delega para func, func aceita e conclui. */
async function done(title: string) {
  const t = await newTask(ctx, 'gest', title);
  const d = await delegateTask(ctx, 'gest', t.id, 'func');
  await acceptTask(ctx, 'func', d.cardId);
  expect((await call('func', 'POST', `/api/cards/${d.cardId}/complete`)).status).toBe(200);
  return { t, d };
}

describe('ciente conclui a tarefa de origem (item 129)', () => {
  it('a própria é concluída e arquivada junto; o log marca; o aviso conta o checklist aberto; o Desfazer devolve ao quadro', async () => {
    const { t, d } = await done('Origem própria');
    await call('gest', 'POST', `/api/cards/${t.id}/checklist`, { text: 'Item que ficou' });
    const r = await call('gest', 'POST', `/api/delegations/${d.delegationId}/ack`);
    expect(r.status).toBe(200);
    expect(r.body.parent).toMatchObject({ id: t.id, archived: true, open: 1 });
    const p = await card('gest', t.id);
    expect(p.completedAt).not.toBeNull();
    expect(p.archivedAt).not.toBeNull();
    const log = (await call('ceo', 'GET', `/api/cards/${t.id}/events`)).body;
    expect(log.find((e: any) => e.type === 'completed').after).toMatchObject({ auto: 'ack' });
    expect(log.find((e: any) => e.type === 'archived').after).toMatchObject({ auto: 'ack' });
    // Desfazer do aviso
    expect((await call('gest', 'POST', `/api/cards/${t.id}/unarchive`)).status).toBe(200);
    expect((await call('gest', 'POST', `/api/cards/${t.id}/uncomplete`)).status).toBe(200);
    const back = await card('gest', t.id);
    expect(back).toMatchObject({ completedAt: null, archivedAt: null, listId: t.listId });
    // o ciente continua dado
    expect(back.child.status).toBe('ACKED');
  });

  it('tarefa que se repete: concluir junto cria a próxima repetição', async () => {
    const t = await newTask(ctx, 'gest', 'Origem semanal');
    await call('gest', 'PATCH', `/api/cards/${t.id}`, { repeat: { kind: 'semanal', n: 1 } });
    const d = await delegateTask(ctx, 'gest', t.id, 'func');
    await acceptTask(ctx, 'func', d.cardId);
    await call('func', 'POST', `/api/cards/${d.cardId}/complete`);
    expect((await call('gest', 'POST', `/api/delegations/${d.delegationId}/ack`)).status).toBe(200);
    const p = await card('gest', t.id);
    expect(p.archivedAt).not.toBeNull();
    const boards = (await call('gest', 'GET', '/api/boards')).body;
    const board = (await call('gest', 'GET', `/api/boards/${boards[0].id}`)).body;
    expect(board.cards.filter((c: any) => c.title === 'Origem semanal' && !c.completedAt)).toHaveLength(1);
  });

  it('origem própria já concluída é só arquivada; o ciente não se repete', async () => {
    const { t, d } = await done('Origem já concluída');
    expect((await call('gest', 'POST', `/api/cards/${t.id}/complete`)).status).toBe(200);
    const r = await call('gest', 'POST', `/api/delegations/${d.delegationId}/ack`);
    expect(r.body.parent).toMatchObject({ id: t.id, archived: true });
    const log = (await call('ceo', 'GET', `/api/cards/${t.id}/events`)).body;
    expect(log.filter((e: any) => e.type === 'completed')).toHaveLength(1);
    expect((await call('gest', 'POST', `/api/delegations/${d.delegationId}/ack`)).status).toBe(409);
  });

  it('origem que é de outra pessoa (o delegador mudou) não é mexida', async () => {
    const { t, d } = await done('Origem de outro');
    // RN-39: troca de superior passa o acompanhamento a outra pessoa; aqui, simulado direto no banco.
    await ctx.pool.query('UPDATE delegations SET delegator_id = $2 WHERE id = $1', [d.delegationId, ctx.users.gest2.id]);
    const r = await call('gest2', 'POST', `/api/delegations/${d.delegationId}/ack`);
    expect(r.status).toBe(200);
    expect(r.body.parent).toBeNull();
    expect((await card('gest', t.id)).archivedAt).toBeNull();
  });
});

/** Situação de antes do item 129: ciente dado (delegada arquivada) e a tarefa de origem aberta, sem nada no log dela. */
async function oldAck(title: string) {
  const x = await done(title);
  await ctx.pool.query(`UPDATE delegations SET status = 'ACKED', acked_at = now() WHERE id = $1`, [x.d.delegationId]);
  await ctx.pool.query('UPDATE cards SET archived_at = now() WHERE id = $1', [x.d.cardId]);
  return x;
}

describe('faxina das antigas (item 129)', () => {
  it('lista só as antigas, fecha só as escolhidas, sem e-mail aos seguidores, com o log em nome da administração', async () => {
    const a = await oldAck('Antiga A');
    const b = await oldAck('Antiga B');
    // seguidor em dia: não recebe e-mail por causa da faxina
    await ctx.pool.query(
      `INSERT INTO card_followers (card_id, email, added_by, last_event_id) SELECT $1, 'fulano@nerus.com.br', $2, max(id) FROM card_events WHERE card_id = $1`,
      [a.t.id, ctx.users.gest.id],
    );
    // delegação ainda em aberto: não entra
    const open = await newTask(ctx, 'gest', 'Ainda delegada');
    await delegateTask(ctx, 'gest', open.id, 'func');
    // ciente já com o item 129 e Desfazer (a pessoa quis continuar): não entra
    const kept = await done('Mantida pelo Desfazer');
    await call('gest', 'POST', `/api/delegations/${kept.d.delegationId}/ack`);
    await call('gest', 'POST', `/api/cards/${kept.t.id}/unarchive`);
    await call('gest', 'POST', `/api/cards/${kept.t.id}/uncomplete`);

    const list = (await call('admin', 'GET', '/api/admin/acked-open')).body;
    const titles = list.map((x: any) => x.title);
    expect(titles).toEqual(expect.arrayContaining(['Antiga A', 'Antiga B']));
    expect(titles).not.toContain('Ainda delegada');
    expect(titles).not.toContain('Mantida pelo Desfazer');
    expect(list.find((x: any) => x.title === 'Antiga A')).toMatchObject({ owner: 'Gest Teste', childOwner: 'Func Teste' });

    // só os ids enviados (e que ainda estão na situação) são fechados
    const r = await call('admin', 'POST', '/api/admin/acked-open/close', { ids: [a.t.id, open.id, kept.t.id] });
    expect(r.body).toEqual({ closed: 1 });
    const pa = await card('gest', a.t.id);
    expect(pa.completedAt).not.toBeNull();
    expect(pa.archivedAt).not.toBeNull();
    expect((await card('gest', b.t.id)).archivedAt).toBeNull();
    expect((await card('gest', open.id)).archivedAt).toBeNull();
    expect((await card('gest', kept.t.id)).archivedAt).toBeNull();
    const log = (await call('ceo', 'GET', `/api/cards/${a.t.id}/events`)).body;
    const ev = log.filter((e: any) => e.after?.auto === 'cleanup');
    expect(ev.map((e: any) => e.type).sort()).toEqual(['archived', 'completed']);
    expect(ev.every((e: any) => e.actor_name === 'Admin Teste')).toBe(true);
    const f = (await ctx.pool.query(
      `SELECT f.last_event_id = (SELECT max(id) FROM card_events WHERE card_id = $1) AS ok FROM card_followers f WHERE f.card_id = $1`, [a.t.id],
    )).rows[0];
    expect(f.ok).toBe(true);
    // a dona desarquiva pela tela Arquivadas, se precisar
    expect((await call('gest', 'POST', `/api/cards/${a.t.id}/unarchive`)).status).toBe(200);
  });
});
