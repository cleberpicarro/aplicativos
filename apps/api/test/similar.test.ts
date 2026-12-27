/**
 * Item 132: tarefas parecidas (teste, só para quem está em TAREFAS_PARECIDAS_EMAILS). O Claude é trocado por um juiz falso.
 * Mesclar nunca apaga: a que sai vai para Arquivadas como "Mesclada em #X" e o Desfazer volta tudo.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { setup, api, newTask, delegateTask, type Ctx } from './helpers.js';
import { config } from '../src/config.js';
import * as similar from '../src/services/similar.js';

let ctx: Ctx;
let call: ReturnType<typeof api>;
const realJudge = similar.hooks.judge;
let judged: similar.JudgePair[][] = [];

beforeAll(async () => {
  ctx = await setup();
  call = api(ctx);
  // Quem testa é o CEO que também é administrador (como o Cleber). gest está na lista, mas não é administrador.
  await ctx.pool.query('UPDATE users SET is_admin = true WHERE id = $1', [ctx.users.ceo.id]);
  config.similar.emails = ['ceo@teste.com', 'gest@teste.com'];
  config.similar.apiKey = 'chave-de-teste';
  config.similar.monthlyCapUsd = 1;
});
afterAll(async () => {
  await ctx.pool.query('UPDATE users SET is_admin = false WHERE id = $1', [ctx.users.ceo.id]);
  similar.hooks.judge = realJudge;
  config.similar.emails = [];
  config.similar.apiKey = null;
  await ctx.app.close();
  await ctx.pool.end();
});
beforeEach(() => {
  judged = [];
  // Juiz falso: "mesma" quando os dois títulos têm a palavra "internet" ou os dois têm "Alfa".
  similar.hooks.judge = async (pairs) => {
    judged.push(pairs);
    const same = (a: string, b: string, w: string) => a.toLowerCase().includes(w) && b.toLowerCase().includes(w);
    return {
      verdicts: pairs.map((p) => ({ i: p.i, same: same(p.a.title, p.b.title, 'internet') || same(p.a.title, p.b.title, 'alfa'), why: 'as duas tratam do mesmo assunto' })),
      inputTokens: 1000 * pairs.length,
      outputTokens: 50 * pairs.length,
    };
  };
});

describe('comparação local (sem custo)', () => {
  it('acha títulos parecidos escritos de outro jeito e deixa de fora os diferentes', () => {
    const c = (id: string, num: number, title: string, description = '') => ({ id, num, title, description, where: 'Q › F' });
    const pairs = similar.candidates([
      c('1', 1, 'Renovar contrato do link de internet'),
      c('2', 2, 'Ver renovação da internet (contrato vence em jan)'),
      c('3', 3, 'Comprar café para a copa'),
      c('4', 4, 'Pagar fornecedor de limpeza'),
    ], new Set());
    expect(pairs.map((p) => [p.a.num, p.b.num])).toEqual([[1, 2]]);
  });
});

describe('tarefas parecidas (item 132)', () => {
  it('só administrador que está na lista vê e usa; o /api/me diz a quem mostrar o bloco', async () => {
    expect((await call('ceo', 'GET', '/api/me')).body.similar).toBe(true);
    expect((await call('dir', 'GET', '/api/me')).body.similar).toBe(false);
    expect((await call('gest', 'GET', '/api/me')).body.similar).toBe(false); // na lista, mas não é administrador
    for (const who of ['admin', 'dir', 'gest', 'func']) {
      expect((await call(who, 'GET', '/api/admin/similar')).status, who).toBe(403);
      expect((await call(who, 'POST', '/api/admin/similar/run')).status, who).toBe(403);
    }
    // administrador fora da lista também não
    config.similar.emails = ['outro@teste.com'];
    try {
      expect((await call('ceo', 'GET', '/api/admin/similar')).status).toBe(403);
      expect((await call('ceo', 'GET', '/api/me')).body.similar).toBe(false);
    } finally {
      config.similar.emails = ['ceo@teste.com', 'gest@teste.com'];
    }
  });

  it('sem a chave da Anthropic, avisa e não busca', async () => {
    config.similar.apiKey = null;
    try {
      expect((await call('ceo', 'GET', '/api/admin/similar')).body.configured).toBe(false);
      const r = await call('ceo', 'POST', '/api/admin/similar/run');
      expect(r.status).toBe(409);
      expect(r.body.error).toContain('ANTHROPIC_API_KEY');
    } finally {
      config.similar.apiKey = 'chave-de-teste';
    }
  });

  it('busca só nas tarefas abertas da própria pessoa, mostra os pares confirmados e grava o custo', async () => {
    const a = await newTask(ctx, 'ceo', 'Renovar contrato do link de internet');
    const b = await newTask(ctx, 'ceo', 'Ver renovação da internet (contrato vence em jan)');
    await newTask(ctx, 'ceo', 'Renovar contrato do aluguel da sala');
    // de outra pessoa: nunca entra
    await newTask(ctx, 'dir', 'Renovar contrato do link de internet da filial');
    // concluída: fica de fora
    const done = await newTask(ctx, 'ceo', 'Renovação contrato internet antiga');
    await call('ceo', 'POST', `/api/cards/${done.id}/complete`);
    const r = await call('ceo', 'POST', '/api/admin/similar/run');
    expect(r.status).toBe(200);
    const sent = judged.flat();
    expect(sent.length).toBeGreaterThan(0);
    for (const p of sent) {
      expect(p.a.title).not.toContain('filial');
      expect(p.b.title).not.toContain('filial');
      expect([p.a.id, p.b.id]).not.toContain(done.id);
    }
    const run = r.body.lastRun;
    expect(run.compared).toBe(3);
    expect(run.pairs).toHaveLength(1);
    expect([run.pairs[0].a.id, run.pairs[0].b.id].sort()).toEqual([a.id, b.id].sort());
    expect(run.pairs[0].why).toContain('mesmo assunto');
    expect(run.costUsd).toBeGreaterThan(0);
    expect(r.body.monthUsd).toBeCloseTo(run.costUsd, 6);
  });

  it('Ignorar tira o par desta lista e das próximas buscas', async () => {
    const s = (await call('ceo', 'GET', '/api/admin/similar')).body;
    const p = s.lastRun.pairs[0];
    expect((await call('ceo', 'POST', '/api/admin/similar/ignore', { a: p.a.id, b: p.b.id })).status).toBe(200);
    expect((await call('ceo', 'GET', '/api/admin/similar')).body.lastRun.pairs).toHaveLength(0);
    await call('ceo', 'POST', '/api/admin/similar/run');
    for (const q of judged.flat()) expect([q.a.id, q.b.id].sort()).not.toEqual([p.a.id, p.b.id].sort());
    // não dá para ignorar tarefa de outra pessoa
    const other = await newTask(ctx, 'dir', 'Tarefa do diretor');
    expect((await call('ceo', 'POST', '/api/admin/similar/ignore', { a: p.a.id, b: other.id })).status).toBe(404);
  });

  it('Mesclar: a que fica ganha comentário e checklist; a outra vai para Arquivadas como mesclada, sem apagar; Desfazer volta tudo', async () => {
    const keep = await newTask(ctx, 'ceo', 'Enviar proposta para a Construtora Alfa');
    await call('ceo', 'POST', `/api/cards/${keep.id}/checklist`, { text: 'Revisar preços' });
    const gone = await newTask(ctx, 'ceo', 'Proposta Alfa - mandar versão final', '2027-01-05');
    await call('ceo', 'PATCH', `/api/cards/${gone.id}`, { description: 'Usar o modelo novo.' });
    await call('ceo', 'POST', `/api/cards/${gone.id}/checklist`, { text: 'Pedir assinatura' });
    const before = (await ctx.pool.query('SELECT count(*)::int AS n FROM cards')).rows[0].n;

    const r = await call('ceo', 'POST', '/api/admin/similar/merge', { keepId: keep.id, mergeId: gone.id });
    expect(r.status).toBe(200);
    expect((await ctx.pool.query('SELECT count(*)::int AS n FROM cards')).rows[0].n).toBe(before); // nada apagado
    const k = (await call('ceo', 'GET', `/api/cards/${keep.id}`)).body;
    expect(k.card.archivedAt).toBeNull();
    expect(k.comments.map((c: any) => c.body).join('\n')).toContain('Usar o modelo novo.');
    expect(k.comments.map((c: any) => c.body).join('\n')).toContain('05/01/2027');
    expect(k.checklistItems.map((i: any) => i.text)).toEqual(['Revisar preços', 'Pedir assinatura']);
    const g = (await call('ceo', 'GET', `/api/cards/${gone.id}`)).body;
    expect(g.card.archivedAt).not.toBeNull();
    expect(g.card.completedAt).toBeNull();
    expect(g.checklistItems.map((i: any) => i.text)).toEqual(['Pedir assinatura']); // o original continua na que saiu
    const arch = (await call('ceo', 'GET', '/api/archived?q=Alfa')).body.items;
    expect(arch).toHaveLength(1);
    expect(arch[0].mergedInto).toBe(keep.num);
    const logKeep = (await call('ceo', 'GET', `/api/cards/${keep.id}/events`)).body;
    expect(logKeep.some((e: any) => e.type === 'merged' && e.after.fromNum === gone.num)).toBe(true);
    const logGone = (await call('ceo', 'GET', `/api/cards/${gone.id}/events`)).body;
    expect(logGone.some((e: any) => e.type === 'discarded' && e.after.mergedInto === keep.num)).toBe(true);

    // Desfazer
    const u = await call('ceo', 'POST', '/api/admin/similar/undo-merge', { mergeId: gone.id });
    expect(u.status).toBe(200);
    const g2 = (await call('ceo', 'GET', `/api/cards/${gone.id}`)).body;
    expect(g2.card.archivedAt).toBeNull();
    expect(g2.card.listId).toBe(gone.listId);
    const k2 = (await call('ceo', 'GET', `/api/cards/${keep.id}`)).body;
    expect(k2.checklistItems.map((i: any) => i.text)).toEqual(['Revisar preços']);
    expect(k2.comments.filter((c: any) => !c.deletedAt).map((c: any) => c.body).join('\n')).not.toContain('Usar o modelo novo.');
    expect((await call('ceo', 'POST', '/api/admin/similar/undo-merge', { mergeId: gone.id })).status).toBe(409);
  });

  it('mesclar da caixa de entrada: o Desfazer devolve para a caixa', async () => {
    const keep = await newTask(ctx, 'ceo', 'Pagar boleto da luz');
    const cap = (await call('ceo', 'POST', '/api/capture', { title: 'Quitar conta de luz', url: 'https://exemplo.com/luz' })).body;
    const inbox = { id: (cap.card?.id ?? cap.id) as string };
    expect((await call('ceo', 'GET', `/api/cards/${inbox.id}`)).body.card.listId ?? null).toBeNull();
    expect((await call('ceo', 'POST', '/api/admin/similar/merge', { keepId: keep.id, mergeId: inbox.id })).status).toBe(200);
    expect((await call('ceo', 'POST', '/api/admin/similar/undo-merge', { mergeId: inbox.id })).status).toBe(200);
    const g = (await call('ceo', 'GET', `/api/cards/${inbox.id}`)).body.card;
    expect(g.archivedAt).toBeNull();
    expect(g.listId ?? null).toBeNull();
  });

  it('não mescla tarefa de outra pessoa, com delegação aberta, concluída ou a mesma duas vezes', async () => {
    const mine = await newTask(ctx, 'gest', 'Minha do gestor');
    const other = await newTask(ctx, 'gest2', 'Do outro gestor');
    expect((await call('gest', 'POST', '/api/admin/similar/merge', { keepId: mine.id, mergeId: other.id })).status).toBe(403); // gest não é admin
    const a = await newTask(ctx, 'ceo', 'Tarefa A do CEO');
    const dirCard = await newTask(ctx, 'dir', 'Tarefa do diretor');
    expect((await call('ceo', 'POST', '/api/admin/similar/merge', { keepId: a.id, mergeId: dirCard.id })).status).toBe(404);
    expect((await call('ceo', 'POST', '/api/admin/similar/merge', { keepId: a.id, mergeId: a.id })).status).toBe(422);
    const done = await newTask(ctx, 'ceo', 'Concluída do CEO');
    await call('ceo', 'POST', `/api/cards/${done.id}/complete`);
    expect((await call('ceo', 'POST', '/api/admin/similar/merge', { keepId: a.id, mergeId: done.id })).status).toBe(409);
    // delegação aberta
    const p = await newTask(ctx, 'ceo', 'Delegada do CEO');
    await delegateTask(ctx, 'ceo', p.id, 'dir');
    const q = await newTask(ctx, 'ceo', 'Outra do CEO');
    const r = await call('ceo', 'POST', '/api/admin/similar/merge', { keepId: q.id, mergeId: p.id });
    expect(r.status).toBe(409);
    expect(r.body.error).toContain('delegação em aberto');
  });

  it('para no teto do mês e não passa dele', async () => {
    await ctx.pool.query(`INSERT INTO similar_runs (user_id, cost_usd) VALUES ($1, 1)`, [ctx.users.ceo.id]);
    judged = [];
    const r = await call('ceo', 'POST', '/api/admin/similar/run');
    expect(r.status).toBe(409);
    expect(r.body.error).toContain('teto');
    expect(judged).toHaveLength(0);
  });
});
