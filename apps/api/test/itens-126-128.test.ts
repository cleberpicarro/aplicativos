/**
 * Item 127: cartão não pode ser vermelho (vermelho com letra branca fica só para o destaque de atrasada);
 * cartão que já era vermelho aparece como laranja, sem mudar o banco.
 * Item 128: hora opcional do prazo.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { setup, api, newTask, delegateTask, acceptTask, day, type Ctx } from './helpers.js';
import { isLate } from '../src/services/cards.js';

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

describe('cor do cartão sem vermelho (item 127)', () => {
  it('vermelho é recusado para o cartão, mas continua valendo para quadro e fase', async () => {
    const t = await newTask(ctx, 'func', 'Cor vermelha');
    expect((await call('func', 'PATCH', `/api/cards/${t.id}`, { color: 'vermelho' })).status).toBe(422);
    expect((await call('func', 'PATCH', `/api/cards/${t.id}`, { color: 'laranja' })).status).toBe(200);
    expect((await card('func', t.id)).color).toBe('laranja');
    expect((await call('func', 'PATCH', `/api/lists/${t.listId}`, { color: 'vermelho' })).status).toBe(200);
  });

  it('cartão que já era vermelho aparece como laranja (o banco não muda) e pode trocar de cor', async () => {
    const t = await newTask(ctx, 'func', 'Vermelho antigo');
    await ctx.pool.query(`UPDATE cards SET color = 'vermelho' WHERE id = $1`, [t.id]);
    expect((await card('func', t.id)).color).toBe('laranja');
    expect((await ctx.pool.query('SELECT color FROM cards WHERE id = $1', [t.id])).rows[0].color).toBe('vermelho');
    const filter = encodeURIComponent(JSON.stringify({ all: [{ field: 'color', op: 'eq', value: 'laranja' }], any: [] }));
    const filtered = (await call('func', 'GET', `/api/table?filter=${filter}`)).body;
    expect(filtered.rows.map((r: any) => r.id)).toContain(t.id);
    expect((await call('func', 'PATCH', `/api/cards/${t.id}`, { color: 'azul' })).status).toBe(200);
    expect((await card('func', t.id)).color).toBe('azul');
  });
});

describe('hora do prazo (item 128)', () => {
  it('grava e mostra a hora, mudar a data mantém a hora, tirar a data tira a hora, e o log registra', async () => {
    const t = await newTask(ctx, 'func', 'Com hora', day(2));
    expect((await card('func', t.id)).dueTime).toBeNull();
    expect((await call('func', 'PATCH', `/api/cards/${t.id}`, { dueTime: '14:30' })).status).toBe(200);
    expect((await card('func', t.id)).dueTime).toBe('14:30');
    await call('func', 'PATCH', `/api/cards/${t.id}`, { dueDate: day(3) });
    let c = await card('func', t.id);
    expect([c.dueDate, c.dueTime]).toEqual([day(3), '14:30']);
    const ev = await ctx.pool.query(`SELECT before, after FROM card_events WHERE card_id = $1 AND type = 'due_changed' ORDER BY id`, [t.id]);
    expect(ev.rows.at(-2).after).toEqual({ dueDate: day(2), dueTime: '14:30' });
    expect(ev.rows.at(-2).before).toEqual({ dueDate: day(2), dueTime: null });
    await call('func', 'PATCH', `/api/cards/${t.id}`, { dueDate: null });
    c = await card('func', t.id);
    expect([c.dueDate, c.dueTime]).toEqual([null, null]);
    expect((await ctx.pool.query('SELECT due_time FROM cards WHERE id = $1', [t.id])).rows[0].due_time).toBeNull();
    // Voltar a data não traz a hora de volta.
    await call('func', 'PATCH', `/api/cards/${t.id}`, { dueDate: day(4) });
    expect((await card('func', t.id)).dueTime).toBeNull();
  });

  it('hora sem data e hora inválida são recusadas; tirar só a hora funciona', async () => {
    const t = await newTask(ctx, 'func', 'Sem data');
    expect((await call('func', 'PATCH', `/api/cards/${t.id}`, { dueTime: '09:00' })).status).toBe(422);
    await call('func', 'PATCH', `/api/cards/${t.id}`, { dueDate: day(1) });
    for (const bad of ['24:00', '9:00', '12:60', '12:00:00', 'meio-dia']) {
      expect((await call('func', 'PATCH', `/api/cards/${t.id}`, { dueTime: bad })).status).toBe(422);
    }
    await call('func', 'PATCH', `/api/cards/${t.id}`, { dueTime: '23:59' });
    await call('func', 'PATCH', `/api/cards/${t.id}`, { dueTime: null });
    const c = await card('func', t.id);
    expect([c.dueDate, c.dueTime]).toEqual([day(1), null]);
  });

  it('só quem tem a tarefa muda a hora', async () => {
    const t = await newTask(ctx, 'func', 'Hora alheia', day(1));
    expect((await call('gest', 'PATCH', `/api/cards/${t.id}`, { dueTime: '10:00' })).status).toBe(404);
    expect((await call('func2', 'PATCH', `/api/cards/${t.id}`, { dueTime: '10:00' })).status).toBeGreaterThanOrEqual(403);
    expect((await card('func', t.id)).dueTime).toBeNull();
  });

  it('ao delegar com a mesma data, a hora vai junto; com outra data sugerida, não; quem delegou é avisado da mudança de hora', async () => {
    const a = await newTask(ctx, 'gest', 'Delegar com hora', day(2));
    await call('gest', 'PATCH', `/api/cards/${a.id}`, { dueTime: '08:15' });
    const d1 = await delegateTask(ctx, 'gest', a.id, 'func');
    expect((await card('func', d1.cardId)).dueTime).toBe('08:15');
    await acceptTask(ctx, 'func', d1.cardId);
    await call('func', 'PATCH', `/api/cards/${d1.cardId}`, { dueTime: '17:00' });
    const n = await ctx.pool.query(`SELECT text FROM notifications WHERE user_id = $1 AND type = 'due_changed' ORDER BY created_at DESC LIMIT 1`, [ctx.users.gest.id]);
    expect(n.rows[0].text).toContain('17:00');
    expect(n.rows[0].text).toContain('08:15');

    const b = await newTask(ctx, 'gest', 'Delegar com outra data', day(2));
    await call('gest', 'PATCH', `/api/cards/${b.id}`, { dueTime: '08:15' });
    const d2 = await delegateTask(ctx, 'gest', b.id, 'func2', { suggestedDue: day(5) });
    const c2 = await card('func2', d2.cardId);
    expect([c2.dueDate, c2.dueTime]).toEqual([day(5), null]);
  });

  it('atrasada: dia que passou, ou hoje com hora que passou; sem hora, a de hoje não está atrasada', () => {
    const today = '2026-12-15';
    expect(isLate({ dueDate: '2026-12-14', dueTime: null }, today, '08:00')).toBe(true);
    expect(isLate({ dueDate: today, dueTime: null }, today, '23:59')).toBe(false);
    expect(isLate({ dueDate: today, dueTime: '14:00' }, today, '13:59')).toBe(false);
    expect(isLate({ dueDate: today, dueTime: '14:00' }, today, '14:00')).toBe(false);
    expect(isLate({ dueDate: today, dueTime: '14:00' }, today, '14:01')).toBe(true);
    expect(isLate({ dueDate: '2026-12-16', dueTime: '00:00' }, today, '23:59')).toBe(false);
    expect(isLate({ dueDate: null, dueTime: null }, today, '23:59')).toBe(false);
  });

  it('a próxima repetição leva a hora', async () => {
    const t = await newTask(ctx, 'func2', 'Repete com hora', day(0));
    await call('func2', 'PATCH', `/api/cards/${t.id}`, { dueTime: '07:30', repeat: { kind: 'dias', n: 2 } });
    expect((await call('func2', 'POST', `/api/cards/${t.id}/complete`)).status).toBe(200);
    const next = await ctx.pool.query(`SELECT to_char(due_time, 'HH24:MI') AS t FROM cards WHERE title = 'Repete com hora' AND id <> $1`, [t.id]);
    expect(next.rows[0].t).toBe('07:30');
  });
});
