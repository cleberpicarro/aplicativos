/**
 * Item 134: chat "Fale com o SyncTasks". O Claude é trocado por um falso, que segue um roteiro de respostas.
 * O que importa aqui: quem usa, que as ferramentas respeitam as regras do app (privadas de outros nunca;
 * gestores consultam outras pessoas, os demais só a si), que o chat só lê, limites e custo.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { setup, api, newTask, delegateTask, acceptTask, type Ctx } from './helpers.js';
import { config } from '../src/config.js';
import * as chat from '../src/services/chat.js';

let ctx: Ctx;
let call: ReturnType<typeof api>;

type Step = { tool: string; input: Record<string, unknown> } | { text: string } | { fail: number };
let script: Step[] = [];
let sent: any[] = [];
/** Resultados das ferramentas que voltaram ao "Claude", na ordem. */
let results: { content: string; is_error?: boolean }[] = [];

function fake() {
  return async (params: any) => {
    sent.push(JSON.parse(JSON.stringify(params)));
    const last = params.messages[params.messages.length - 1];
    if (Array.isArray(last.content)) for (const b of last.content) if (b.type === 'tool_result') results.push({ content: b.content, is_error: b.is_error });
    const step = script.shift() ?? { text: 'Pronto.' };
    const usage = { input_tokens: 1000, cache_creation_input_tokens: 0, cache_read_input_tokens: 10000, output_tokens: 200 };
    if ('fail' in step) throw Object.assign(new Error('falhou'), { status: step.fail });
    if ('tool' in step) {
      return { id: 'm', type: 'message', role: 'assistant', model: chat.CHAT_MODEL, stop_reason: 'tool_use', usage,
        content: [{ type: 'tool_use', id: `t${sent.length}`, name: step.tool, input: step.input }] } as any;
    }
    return { id: 'm', type: 'message', role: 'assistant', model: chat.CHAT_MODEL, stop_reason: 'end_turn', usage, content: [{ type: 'text', text: step.text }] } as any;
  };
}

const ask = (who: string, text: string, extra: object = {}) => call(who, 'POST', '/api/chat', { messages: [{ role: 'user', text, ...extra }] });

beforeAll(async () => {
  ctx = await setup();
  call = api(ctx);
  config.chat.emails = ['gest@teste.com', 'func@teste.com', 'dir@teste.com'];
  config.chat.apiKey = 'chave-de-teste';
  chat.hooks.create = fake;
});
afterAll(async () => {
  chat.hooks.create = null;
  config.chat.emails = [];
  config.chat.apiKey = null;
  await ctx.app.close();
  await ctx.pool.end();
});
beforeEach(async () => {
  script = [];
  sent = [];
  results = [];
  config.chat.dailyPerPerson = 30;
  config.chat.monthlyCapUsd = 10;
  await ctx.pool.query('DELETE FROM chat_usage');
  await ctx.pool.query('UPDATE app_settings SET chat_all = false');
});

describe('quem usa o chat (item 134)', () => {
  it('começa só para quem está na lista; a administração libera para todos em Configurações', async () => {
    expect((await call('gest', 'GET', '/api/me')).body.chat).toBe(true);
    expect((await call('func2', 'GET', '/api/me')).body.chat).toBe(false);
    expect((await call('func2', 'GET', '/api/chat')).body).toEqual({ enabled: false });
    expect((await ask('func2', 'oi')).status).toBe(403);
    // Só administrador mexe na chave
    expect((await call('gest', 'PATCH', '/api/admin/chat', { all: true })).status).toBe(403);
    const on = await call('admin', 'PATCH', '/api/admin/chat', { all: true });
    expect(on.status).toBe(200);
    expect(on.body.all).toBe(true);
    expect((await call('func2', 'GET', '/api/me')).body.chat).toBe(true);
    expect((await ask('func2', 'oi')).status).toBe(200);
    expect((await call('admin', 'GET', '/api/admin/chat')).body).toMatchObject({ all: true, configured: true, capUsd: 10, dailyPerPerson: 30, monthQuestions: 1 });
  });

  it('fica desligado durante a substituição', async () => {
    const s = await call('func2', 'POST', '/api/substitution', { substituteId: ctx.users.gest.id, shareCommon: true });
    expect(s.status).toBe(200);
    try {
      const como = (method: 'GET' | 'POST', url: string, payload?: unknown) =>
        ctx.app.inject({ method, url, payload: payload as any, headers: { cookie: ctx.users.gest.cookie, 'x-synctasks': '1', 'x-synctasks-como': ctx.users.func2.id } });
      expect((await como('POST', '/api/chat', { messages: [{ role: 'user', text: 'oi' }] })).statusCode).toBe(403);
      expect((await como('GET', '/api/chat')).statusCode).toBe(403);
      expect((await como('GET', '/api/me')).json().chat).toBe(false);
    } finally {
      await call('func2', 'POST', '/api/substitution/end', {});
    }
  });

  it('sem a chave do Claude, avisa e não gasta pergunta', async () => {
    chat.hooks.create = null;
    config.chat.apiKey = null;
    try {
      const r = await ask('gest', 'oi');
      expect(r.status).toBe(409);
      expect(r.body.error).toMatch(/ANTHROPIC_API_KEY/);
      expect((await call('gest', 'GET', '/api/chat')).body).toMatchObject({ enabled: true, configured: false, used: 0 });
    } finally {
      chat.hooks.create = fake;
      config.chat.apiKey = 'chave-de-teste';
    }
  });
});

describe('o que o chat vê (as regras do app)', () => {
  let priv: string;
  let funcOwn: string;
  beforeAll(async () => {
    await newTask(ctx, 'gest', 'Relatório de vendas do gestor');
    const p = await newTask(ctx, 'func', 'Consulta médica do funcionário');
    await call('func', 'PATCH', `/api/cards/${p.id}`, { isPrivate: true });
    priv = p.id;
    funcOwn = (await newTask(ctx, 'func', 'Planilha de estoque do funcionário')).id;
    const parent = await newTask(ctx, 'gest', 'Orçamento 2027');
    const d = await delegateTask(ctx, 'gest', parent.id, 'func');
    await acceptTask(ctx, 'func', d.cardId);
  });

  it('ver_tarefas mostra só as tarefas da própria pessoa', async () => {
    script = [{ tool: 'ver_tarefas', input: {} }, { text: 'Você tem estas tarefas.' }];
    const r = await ask('gest', 'quais são minhas tarefas?');
    expect(r.status).toBe(200);
    expect(r.body.text).toBe('Você tem estas tarefas.');
    expect(results[0].content).toContain('Relatório de vendas do gestor');
    expect(results[0].content).not.toContain('Planilha de estoque');
  });

  it('o chat recebe o guia da Ajuda, com a resposta guardada em cache', async () => {
    script = [{ text: 'ok' }];
    await ask('gest', 'como delego?');
    const sys = sent[0].system[0];
    expect(sys.cache_control).toEqual({ type: 'ephemeral' });
    expect(sys.text).toContain('Delegar uma tarefa');
    expect(sent[0].model).toBe('claude-haiku-5-5');
    expect(chat.guide()).not.toMatch(/[{}]/);
  });

  it('gestor consulta outra pessoa (opção B), mas nunca a privada dela', async () => {
    script = [{ tool: 'consultar_tarefas', input: { responsavel: 'Func Teste' } }, { text: 'ok' }];
    expect((await ask('gest', 'o que o Func tem aberto?')).status).toBe(200);
    expect(results[0].content).toContain('Planilha de estoque do funcionário');
    expect(results[0].content).not.toContain('Consulta médica');
    // abrir a privada pelo id: recusado como no app
    script = [{ tool: 'ver_tarefa', input: { tarefa: priv } }, { text: 'Não achei.' }];
    expect((await ask('gest', 'abre essa')).status).toBe(200);
    expect(results[1].is_error).toBe(true);
    expect(results[1].content).not.toContain('Consulta médica');
  });

  it('quem não é gestor só consulta a si mesmo', async () => {
    script = [{ tool: 'consultar_tarefas', input: { responsavel: 'Gest Teste' } }, { text: 'ok' }];
    await ask('func', 'o que meu gestor tem?');
    expect(results[0].content).not.toContain('Relatório de vendas do gestor');
    // a própria privada aparece para o próprio dono
    script = [{ tool: 'ver_tarefa', input: { tarefa: priv } }, { text: 'ok' }];
    await ask('func', 'abre minha consulta');
    expect(results[1].content).toContain('Consulta médica do funcionário');
  });

  it('minhas_delegacoes resume o que a pessoa delegou e só conta as próprias dos subordinados', async () => {
    script = [{ tool: 'minhas_delegacoes', input: {} }, { text: 'ok' }];
    await ask('gest', 'como está minha equipe?');
    expect(results[0].content).toContain('Func Teste');
    expect(results[0].content).not.toContain('Planilha de estoque');
    expect(results[0].content).not.toContain('Consulta médica');
  });

  it('indicar_na_tela só põe botões; não mexe em nada e só aceita tarefa que veio das ferramentas', async () => {
    const before = (await ctx.pool.query('SELECT md5(string_agg(c::text, \'|\' ORDER BY c.id)) AS h FROM cards c')).rows[0].h;
    script = [
      { tool: 'indicar_na_tela', input: { tarefa: funcOwn, destacar: 'tarefa-delegar', rotulo: 'Mostrar Delegar' } },
      { tool: 'ver_tarefas', input: {} },
      { tool: 'indicar_na_tela', input: { tela: 'tarefas_delegadas', rotulo: 'Ir para Tarefas delegadas' } },
      { tool: 'indicar_na_tela', input: { destacar: 'novo-quadro', tela: 'tarefas', rotulo: 'Mostrar + Quadro' } },
      { text: 'Veja os botões.' },
    ];
    const r = await ask('func', 'como delego?');
    expect(results[0].is_error).toBeFalsy();
    expect(results[0].content).toMatch(/não apareceu/);
    expect(r.body.actions).toEqual([
      { kind: 'go', path: '/delegadas', label: 'Ir para Tarefas delegadas' },
      { kind: 'show', path: '/quadros', target: 'novo-quadro', label: 'Mostrar + Quadro' },
    ]);
    const after = (await ctx.pool.query('SELECT md5(string_agg(c::text, \'|\' ORDER BY c.id)) AS h FROM cards c')).rows[0].h;
    expect(after).toBe(before);
  });
});

describe('limites, custo e erros', () => {
  it('limite de perguntas por pessoa por dia', async () => {
    config.chat.dailyPerPerson = 2;
    expect((await ask('gest', 'um')).body.used).toBe(1);
    expect((await ask('gest', 'dois')).body).toMatchObject({ used: 2, limit: 2 });
    const r = await ask('gest', 'três');
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/2 perguntas de hoje/);
    expect((await ask('func', 'outra pessoa')).status).toBe(200);
  });

  it('guarda só a contagem e o custo (nunca o texto da conversa)', async () => {
    script = [{ tool: 'ver_tarefas', input: {} }, { text: 'ok' }];
    await ask('gest', 'pergunta secreta');
    const rows = (await ctx.pool.query('SELECT * FROM chat_usage')).rows;
    expect(rows).toHaveLength(1);
    expect(Object.keys(rows[0]).sort()).toEqual(['cost_usd', 'day', 'input_tokens', 'output_tokens', 'questions', 'user_id']);
    // 2 voltas: 2 × (1000 × 0,10 + 10000 × 0,01 + 200 × 0,50) / 1 milhão = US$ 0,0006
    expect(Number(rows[0].cost_usd)).toBeCloseTo(0.0006, 5);
    expect(JSON.stringify(rows)).not.toContain('secreta');
  });

  it('teto de gasto do mês', async () => {
    config.chat.monthlyCapUsd = 0.0001;
    await ctx.pool.query(`INSERT INTO chat_usage (user_id, day, questions, cost_usd) VALUES ($1, (now() AT TIME ZONE 'America/Sao_Paulo')::date, 0, 0.001)`, [ctx.users.dir.id]);
    const r = await ask('gest', 'oi');
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/limite de gasto/);
    expect((await call('gest', 'GET', '/api/chat')).body.used).toBe(0);
  });

  it('se o Claude falha, avisa e a pergunta não conta', async () => {
    script = [{ fail: 529 }];
    const r = await ask('gest', 'oi');
    expect(r.status).toBe(503);
    expect(r.body.error).toMatch(/não respondeu/);
    expect((await call('gest', 'GET', '/api/chat')).body.used).toBe(0);
    script = [{ fail: 401 }];
    expect((await ask('gest', 'oi')).body.error).toMatch(/chave do Claude não foi aceita/);
  });

  it('só o print da última pergunta vai para o Claude; a conversa precisa terminar com a pessoa', async () => {
    const img = { type: 'image/png', data: 'iVBORw0KGgo=' };
    script = [{ text: 'ok' }];
    const r = await call('gest', 'POST', '/api/chat', { messages: [
      { role: 'user', text: 'veja este', image: img },
      { role: 'assistant', text: 'vi' },
      { role: 'user', text: 'e este?', image: img },
    ] });
    expect(r.status).toBe(200);
    const images = sent[0].messages.flatMap((m: any) => (Array.isArray(m.content) ? m.content : [])).filter((b: any) => b.type === 'image');
    expect(images).toHaveLength(1);
    expect(sent[0].messages[2].content.some((b: any) => b.type === 'image')).toBe(true);
    // Conversa longa e resposta longa não travam: o servidor usa só as últimas 20 e corta os textos.
    script = [{ text: 'ok' }];
    const long = Array.from({ length: 45 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', text: i % 2 ? 'x'.repeat(12000) : `pergunta ${i}`, ...(i === 2 ? { hadImage: true } : {}) }));
    const r2 = await call('gest', 'POST', '/api/chat', { messages: long });
    expect(r2.status).toBe(200);
    expect(sent[1].messages.length).toBeLessThanOrEqual(20);
    expect(sent[1].messages.every((m: any) => JSON.stringify(m.content).length < 9000)).toBe(true);
    const bad = await call('gest', 'POST', '/api/chat', { messages: [{ role: 'user', text: 'oi' }, { role: 'assistant', text: 'olá' }] });
    expect(bad.status).toBe(422);
    const wrongType = await call('gest', 'POST', '/api/chat', { messages: [{ role: 'user', text: 'oi', image: { type: 'text/html', data: 'aGk=' } }] });
    expect(wrongType.status).toBe(422);
  });
});
