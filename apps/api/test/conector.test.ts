/**
 * Item 65: conector para assistentes de IA (OAuth + MCP).
 * O assistente se cadastra, a pessoa clica em "Permitir", o assistente troca o código pela chave
 * e usa as ferramentas sempre em nome dela, com as regras do app.
 */
import { createHash, randomBytes } from 'node:crypto';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { setup, api, newTask, delegateTask, day, type Ctx } from './helpers.js';

let ctx: Ctx;
let call: ReturnType<typeof api>;
const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';

beforeAll(async () => {
  ctx = await setup();
  call = api(ctx);
});
afterAll(async () => {
  await ctx.app.close();
  await ctx.pool.end();
});

async function register(redirect = REDIRECT) {
  const r = await ctx.app.inject({ method: 'POST', url: '/oauth/register', payload: { client_name: 'Claude', redirect_uris: [redirect] } });
  expect(r.statusCode).toBe(201);
  return r.json().client_id as string;
}

function pkce() {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
}

function form(body: Record<string, string>) {
  return ctx.app.inject({
    method: 'POST',
    url: '/oauth/token',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    payload: new URLSearchParams(body).toString(),
  });
}

/** O caminho inteiro: cadastro, Permitir e troca do código. */
async function connect(who: string) {
  const clientId = await register();
  const { verifier, challenge } = pkce();
  const params = { response_type: 'code', client_id: clientId, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256', state: 'xyz' };
  const d = await call(who, 'POST', '/api/oauth/decide', { ...params, allow: true });
  expect(d.status).toBe(200);
  const back = new URL(d.body.redirect);
  expect(back.origin + back.pathname).toBe(REDIRECT);
  expect(back.searchParams.get('state')).toBe('xyz');
  const t = await form({ grant_type: 'authorization_code', code: back.searchParams.get('code')!, redirect_uri: REDIRECT, client_id: clientId, code_verifier: verifier });
  expect(t.statusCode).toBe(200);
  return { ...t.json(), clientId } as { clientId: string; access_token: string; refresh_token: string; expires_in: number };
}

async function rpc(token: string, method: string, params?: unknown, id: number | null = 1) {
  const r = await ctx.app.inject({
    method: 'POST',
    url: '/mcp',
    headers: { authorization: `Bearer ${token}`, accept: 'application/json, text/event-stream' },
    payload: { jsonrpc: '2.0', ...(id === null ? {} : { id }), method, ...(params ? { params } : {}) },
  });
  return { status: r.statusCode, body: r.body ? r.json() : null, headers: r.headers };
}
const tool = async (token: string, name: string, args: unknown = {}) => (await rpc(token, 'tools/call', { name, arguments: args })).body.result;

describe('conector para assistentes (item 65)', () => {
  it('publica os endereços de descoberta do OAuth e pede a chave no /mcp', async () => {
    const pr = await ctx.app.inject({ method: 'GET', url: '/.well-known/oauth-protected-resource/mcp' });
    expect(pr.json().resource).toMatch(/\/mcp$/);
    const as = (await ctx.app.inject({ method: 'GET', url: '/.well-known/oauth-authorization-server' })).json();
    expect(as.code_challenge_methods_supported).toEqual(['S256']);
    expect(as.registration_endpoint).toMatch(/\/oauth\/register$/);
    const anon = await rpc('', 'tools/list');
    expect(anon.status).toBe(401);
    expect(anon.headers['www-authenticate']).toContain('resource_metadata=');
    const fake = await rpc('sta_inventada', 'tools/list');
    expect(fake.status).toBe(401);
  });

  it('o cadastro só aceita endereço de volta https ou do próprio computador', async () => {
    for (const bad of ['http://site-qualquer.com/cb', 'javascript:alert(1)', 'https://x.com/cb#frag']) {
      const r = await ctx.app.inject({ method: 'POST', url: '/oauth/register', payload: { redirect_uris: [bad] } });
      expect(r.statusCode, bad).toBe(400);
    }
    await register('http://localhost:33418/callback');
  });

  it('/oauth/authorize leva à tela Permitir do app com os mesmos parâmetros', async () => {
    const r = await ctx.app.inject({ method: 'GET', url: '/oauth/authorize?client_id=abc&state=1' });
    expect(r.statusCode).toBe(302);
    expect(r.headers.location).toBe('/#/conectar?client_id=abc&state=1');
  });

  it('a tela Permitir mostra quem pede e recusa cliente ou endereço de volta que não conferem', async () => {
    const clientId = await register();
    const ok = await call('gest', 'GET', `/api/oauth/request?client_id=${clientId}&redirect_uri=${encodeURIComponent(REDIRECT)}&response_type=code&code_challenge=x&code_challenge_method=S256`);
    expect(ok.body).toEqual({ name: 'Claude', host: 'claude.ai', problem: null });
    const wrong = await call('gest', 'GET', `/api/oauth/request?client_id=${clientId}&redirect_uri=${encodeURIComponent('https://outro.com/cb')}`);
    expect(wrong.status).toBe(403);
    const unknown = await call('gest', 'GET', `/api/oauth/request?client_id=nao-existe&redirect_uri=${encodeURIComponent(REDIRECT)}`);
    expect(unknown.status).toBe(404);
    const anon = await ctx.app.inject({ method: 'GET', url: `/api/oauth/request?client_id=${clientId}&redirect_uri=${encodeURIComponent(REDIRECT)}` });
    expect(anon.statusCode).toBe(401);
  });

  it('"Agora não" volta ao assistente com access_denied e não cria código', async () => {
    const clientId = await register();
    const { challenge } = pkce();
    const d = await call('gest', 'POST', '/api/oauth/decide', { response_type: 'code', client_id: clientId, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256', state: 's', allow: false });
    const back = new URL(d.body.redirect);
    expect(back.searchParams.get('error')).toBe('access_denied');
    expect(back.searchParams.get('code')).toBeNull();
  });

  it('o código vale uma vez só e exige o PKCE certo', async () => {
    const clientId = await register();
    const { verifier, challenge } = pkce();
    const d = await call('gest', 'POST', '/api/oauth/decide', { response_type: 'code', client_id: clientId, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256', allow: true });
    const code = new URL(d.body.redirect).searchParams.get('code')!;
    const wrong = await form({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT, client_id: clientId, code_verifier: 'errado' });
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json().error).toBe('invalid_grant');
    const first = await form({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT, client_id: clientId, code_verifier: verifier });
    expect(first.statusCode).toBe(200);
    const again = await form({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT, client_id: clientId, code_verifier: verifier });
    expect(again.statusCode).toBe(400);
  });

  it('administrador fora da hierarquia não conecta (não tem quadros)', async () => {
    const clientId = await register();
    const { challenge } = pkce();
    const d = await call('admin', 'POST', '/api/oauth/decide', { response_type: 'code', client_id: clientId, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256', allow: true });
    expect(d.status).toBe(403);
  });

  it('o assistente lista quadros, cria tarefas na caixa de entrada e no quadro, e vê as tarefas', async () => {
    const { access_token: t } = await connect('func');
    const init = await rpc(t, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'teste', version: '1' } });
    expect(init.body.result.protocolVersion).toBe('2025-06-18');
    expect(init.body.result.capabilities.tools).toBeTruthy();
    expect((await rpc(t, 'notifications/initialized', undefined, null)).status).toBe(202);
    const names = (await rpc(t, 'tools/list')).body.result.tools.map((x: any) => x.name);
    expect(names).toEqual(['listar_quadros', 'criar_tarefas', 'ver_tarefas', 'editar_tarefa', 'consultar_tarefas', 'historico_atividades']);

    const boards = (await call('func', 'GET', '/api/boards')).body;
    const boardName = boards[0].name as string;
    const listed = await tool(t, 'listar_quadros');
    expect(listed.content[0].text).toContain(boardName);

    const created = await tool(t, 'criar_tarefas', {
      tarefas: [
        { titulo: 'Ligar para o Marcelo', prazo: day(2) },
        { titulo: 'Mandar proposta', descricao: 'Para a Alfa', quadro: boardName.toUpperCase(), fase: 'fazendo' },
      ],
    });
    expect(created.isError).toBeFalsy();
    expect(created.content[0].text).toContain('Criadas 2 tarefas');

    const inbox = (await call('func', 'GET', '/api/inbox')).body;
    const fromInbox = inbox.find((c: any) => c.title === 'Ligar para o Marcelo');
    expect(fromInbox.source).toBe('assistente');
    expect(fromInbox.dueDate).toBe(day(2));
    const board = (await call('func', 'GET', `/api/boards/${boards[0].id}`)).body;
    const inBoard = board.cards.find((c: any) => c.title === 'Mandar proposta');
    expect(inBoard.listId).toBe(board.lists.find((l: any) => l.name === 'Fazendo').id);
    expect(inBoard.description).toBe('Para a Alfa');
    expect(inBoard.source).toBe('assistente');
    const r = await ctx.pool.query(`SELECT created_by FROM cards WHERE id = $1`, [inBoard.id]);
    expect(r.rows[0].created_by).toBe(ctx.users.func.id);

    const open = (await tool(t, 'ver_tarefas', { situacao: 'abertas' })).content[0].text;
    expect(open).toContain('Mandar proposta');
    const box = (await tool(t, 'ver_tarefas', { situacao: 'caixa_de_entrada' })).content[0].text;
    expect(box).toContain('Ligar para o Marcelo');
    expect(box).not.toContain('Mandar proposta');
  });

  it('quadro inexistente ou título vazio: nada é criado e o assistente recebe a explicação', async () => {
    const { access_token: t } = await connect('func2');
    const before = (await ctx.pool.query('SELECT count(*)::int AS n FROM cards')).rows[0].n;
    const bad = await tool(t, 'criar_tarefas', { tarefas: [{ titulo: 'Ok' }, { titulo: 'Outra', quadro: 'Quadro que não existe' }] });
    expect(bad.isError).toBe(true);
    expect(bad.content[0].text).toContain('não encontrado');
    const empty = await tool(t, 'criar_tarefas', { tarefas: [{ titulo: '  ' }] });
    expect(empty.isError).toBe(true);
    const badDate = await tool(t, 'criar_tarefas', { tarefas: [{ titulo: 'X', prazo: '2026-02-30' }] });
    expect(badDate.isError).toBe(true);
    expect((await ctx.pool.query('SELECT count(*)::int AS n FROM cards')).rows[0].n).toBe(before);
    expect((await rpc(t, 'tools/call', { name: 'apagar_tudo', arguments: {} })).body.error.code).toBe(-32602);
    expect((await rpc(t, 'resources/list')).body.error.code).toBe(-32601);
  });

  it('o assistente edita título, descrição e prazo de uma tarefa da pessoa pelo número ou pelo link', async () => {
    const { access_token: t } = await connect('func');
    const boards = (await call('func', 'GET', '/api/boards')).body;
    const boardName = boards[0].name as string;
    const created = (await tool(t, 'criar_tarefas', { tarefas: [{ titulo: 'Reunião das datas', quadro: boardName, prazo: day(1) }] })).content[0].text as string;
    const num = Number(created.match(/#(\d+) Reunião das datas/)![1]);
    const id = created.match(/tarefa\/([0-9a-f-]{36})/)![1];

    const r1 = await tool(t, 'editar_tarefa', { tarefa: `#${num}`, quadro: boardName, prazo: day(5) });
    expect(r1.isError).toBeFalsy();
    expect(r1.content[0].text).toContain('prazo');
    let card = (await call('func', 'GET', `/api/cards/${id}`)).body.card;
    expect(card.dueDate).toBe(day(5));
    const ev = await ctx.pool.query(`SELECT after FROM card_events WHERE card_id = $1 AND type = 'due_changed' ORDER BY id DESC LIMIT 1`, [id]);
    expect(ev.rows[0].after.dueDate).toBe(day(5));
    // Item 128: hora do prazo pelo assistente; aparece no ver_tarefas.
    const rh = await tool(t, 'editar_tarefa', { tarefa: id, hora: '15:00' });
    expect(rh.isError).toBeFalsy();
    expect(rh.content[0].text).toContain(`→ ${day(5).slice(8, 10)}/${day(5).slice(5, 7)}/${day(5).slice(0, 4)} 15:00`);
    expect((await call('func', 'GET', `/api/cards/${id}`)).body.card.dueTime).toBe('15:00');
    expect((await tool(t, 'editar_tarefa', { tarefa: id, hora: '25:00' })).isError).toBe(true);

    const r2 = await tool(t, 'editar_tarefa', { tarefa: `http://x/#/tarefa/${id}`, titulo: 'Reunião sobre as datas', descricao: 'Com a equipe', prazo: '' });
    expect(r2.isError).toBeFalsy();
    card = (await call('func', 'GET', `/api/cards/${id}`)).body.card;
    expect(card.title).toBe('Reunião sobre as datas');
    expect(card.description).toBe('Com a equipe');
    expect(card.dueDate).toBeNull();

    expect((await tool(t, 'editar_tarefa', { tarefa: `#${num}` })).isError).toBe(true);
    expect((await tool(t, 'editar_tarefa', { tarefa: '#999999', prazo: day(1) })).isError).toBe(true);
    expect((await tool(t, 'editar_tarefa', { tarefa: id, prazo: '2026-02-30' })).isError).toBe(true);
    expect((await tool(t, 'editar_tarefa', { tarefa: id, titulo: '   ' })).isError).toBe(true);
  });

  it('o assistente não edita tarefa de outra pessoa', async () => {
    const other = await newTask(ctx, 'gest', 'Tarefa do gestor');
    const { access_token: t } = await connect('func');
    const r = await tool(t, 'editar_tarefa', { tarefa: other.id, prazo: day(3) });
    expect(r.isError).toBe(true);
    const card = (await call('gest', 'GET', `/api/cards/${other.id}`)).body.card;
    expect(card.dueDate).not.toBe(day(3));
  });

  it('o assistente só vê as tarefas da própria pessoa', async () => {
    const own = await newTask(ctx, 'gest', 'Segredo do gestor para o assistente');
    await delegateTask(ctx, 'gest', own.id, 'func');
    const { access_token: t } = await connect('gest2');
    const text = (await tool(t, 'ver_tarefas', {})).content[0].text;
    expect(text).not.toContain('Segredo do gestor');
    const { access_token: tf } = await connect('func');
    // O funcionário vê a cópia que recebeu na caixa de entrada, mas nunca a tarefa do gestor.
    const box = (await tool(tf, 'ver_tarefas', { situacao: 'caixa_de_entrada' })).content[0].text;
    expect(box).toContain('Segredo do gestor');
    expect(box).toContain('delegada por Gest Teste');
  });

  it('renovar troca as duas chaves; Desligar em Meus dados corta na hora; só a dona desliga', async () => {
    const c = await connect('gest3');
    const ren = await form({ grant_type: 'refresh_token', refresh_token: c.refresh_token, client_id: c.clientId });
    expect(ren.statusCode).toBe(200);
    const fresh = ren.json();
    expect(fresh.access_token).not.toBe(c.access_token);
    expect((await rpc(c.access_token, 'ping')).status).toBe(401);
    expect((await form({ grant_type: 'refresh_token', refresh_token: c.refresh_token })).statusCode).toBe(400);
    expect((await rpc(fresh.access_token, 'ping')).body.result).toEqual({});

    const list = (await call('gest3', 'GET', '/api/me/assistants')).body;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ name: 'Claude', host: 'claude.ai' });
    expect((await call('gest2', 'GET', '/api/me/assistants')).body.some((g: any) => g.id === list[0].id)).toBe(false);
    expect((await call('gest2', 'DELETE', `/api/me/assistants/${list[0].id}`)).status).toBe(404);
    expect((await rpc(fresh.access_token, 'ping')).status).toBe(200);

    expect((await call('gest3', 'DELETE', `/api/me/assistants/${list[0].id}`)).status).toBe(200);
    expect((await rpc(fresh.access_token, 'ping')).status).toBe(401);
    expect((await form({ grant_type: 'refresh_token', refresh_token: fresh.refresh_token })).statusCode).toBe(400);
    expect((await call('gest3', 'GET', '/api/me/assistants')).body).toHaveLength(0);
  });

  it('pessoa desativada perde o acesso do assistente', async () => {
    const c = await connect('func3');
    expect((await rpc(c.access_token, 'ping')).status).toBe(200);
    await ctx.pool.query('UPDATE users SET active = false WHERE id = $1', [ctx.users.func3.id]);
    expect((await rpc(c.access_token, 'ping')).status).toBe(401);
    expect((await form({ grant_type: 'refresh_token', refresh_token: c.refresh_token })).statusCode).toBe(400);
    await ctx.pool.query('UPDATE users SET active = true WHERE id = $1', [ctx.users.func3.id]);
  });
});

describe('consultas de gestor pelo conector (item 130)', () => {
  const text = async (token: string, name: string, args: unknown = {}) => {
    const r = await tool(token, name, args);
    return { err: !!r.isError, text: r.content[0].text as string };
  };

  it('gestor vê as tarefas de outra pessoa com todos os campos; privadas dela ficam de fora', async () => {
    const t1 = await newTask(ctx, 'func2', 'G130 aberta da func2', day(3));
    const t2 = await newTask(ctx, 'func2', 'G130 privada da func2');
    await call('func2', 'PATCH', `/api/cards/${t2.id}`, { isPrivate: true });
    const t3 = await newTask(ctx, 'func2', 'G130 atrasada da func2', day(-2));
    const t4 = await newTask(ctx, 'func2', 'G130 concluída da func2');
    expect((await call('func2', 'POST', `/api/cards/${t4.id}/complete`)).status).toBe(200);

    const { access_token: g } = await connect('gest');
    const open = await text(g, 'consultar_tarefas', { responsavel: 'Func2 Teste', busca: 'G130' });
    expect(open.err).toBe(false);
    expect(open.text).toContain('Tarefas de Func2 Teste');
    expect(open.text).toContain('G130 aberta da func2');
    expect(open.text).toContain('G130 atrasada da func2');
    expect(open.text).not.toContain('privada');
    expect(open.text).not.toContain('G130 concluída');
    const line = open.text.split('\n').find((l) => l.includes('G130 aberta'))!;
    for (const f of ['responsável: Func2 Teste', 'quadro › fase:', 'prazo:', 'situação: aberta', 'criada:', 'concluída: —', 'última alteração:']) expect(line).toContain(f);
    expect(line).not.toContain('/#/tarefa/'); // link só nas próprias
    expect(line).toMatch(/criada: \d{2}\/\d{2}\/\d{4} \d{2}:\d{2}/);

    const late = await text(g, 'consultar_tarefas', { responsavel: 'func2@teste.com', situacao: 'atrasadas', busca: 'G130' });
    expect(late.text).toContain('G130 atrasada');
    expect(late.text).toContain('situação: atrasada');
    expect(late.text).not.toContain('G130 aberta');

    const done = await text(g, 'consultar_tarefas', { responsavel: 'func2', situacao: 'concluidas', de: day(0), ate: day(0), busca: 'G130' });
    expect(done.text).toContain('G130 concluída');
    expect(done.text).toMatch(/situação: concluída \| criada: [^|]+ \| concluída: \d{2}\/\d{2}\/\d{4} \d{2}:\d{2}/);
    const doneYesterday = await text(g, 'consultar_tarefas', { responsavel: 'func2', situacao: 'concluidas', ate: day(-1), busca: 'G130' });
    expect(doneYesterday.text).not.toContain('G130 concluída');

    // A dona vê a própria privada.
    const { access_token: f2 } = await connect('func2');
    const own = await text(f2, 'consultar_tarefas', { busca: 'G130' });
    expect(own.text).toContain('G130 privada da func2');
    expect(own.text).toContain(`/#/tarefa/${t1.id}`);
    void t3;
  });

  it('quem não é gestor só consulta as próprias tarefas e o próprio histórico', async () => {
    await newTask(ctx, 'func', 'G130 da func');
    const { access_token: f } = await connect('func');
    const other = await text(f, 'consultar_tarefas', { responsavel: 'Gest Teste' });
    expect(other.err).toBe(true);
    expect(other.text).toContain('Só gestores');
    const own = await text(f, 'consultar_tarefas', { busca: 'G130' });
    expect(own.text).toContain('Tarefas de Func Teste');
    expect(own.text).toContain('G130 da func');
    expect(own.text).not.toContain('func2');
    const self = await text(f, 'consultar_tarefas', { responsavel: 'Func Teste', busca: 'G130' });
    expect(self.err).toBe(false);
    expect((await text(f, 'historico_atividades', { pessoa: 'Gest Teste' })).err).toBe(true);
    expect((await text(f, 'historico_atividades', { pessoa: 'todas' })).err).toBe(true);
    expect((await text(f, 'historico_atividades', {})).text).toContain('Atividades de Func Teste');
    // Texto que não é ela mesma não lista nomes de ninguém.
    const amb = await text(f, 'consultar_tarefas', { responsavel: 'Teste' });
    expect(amb.text).not.toContain('Mais de uma pessoa');
    const first = await text(f, 'consultar_tarefas', { responsavel: 'Func', busca: 'G130' });
    expect(first.err).toBe(false);
  });

  it('gestor sem responsável vê todas as pessoas, em páginas de 50', async () => {
    const { access_token: f3 } = await connect('func3');
    for (let k = 0; k < 3; k++) {
      const tarefas = Array.from({ length: k < 2 ? 20 : 15 }, (_, i) => ({ titulo: `PAG130 ${k * 20 + i + 1}` }));
      expect((await tool(f3, 'criar_tarefas', { tarefas })).isError).toBeFalsy();
    }
    const { access_token: c } = await connect('ceo');
    const p1 = await text(c, 'consultar_tarefas', { busca: 'PAG130' });
    expect(p1.text).toContain('Tarefas de todas as pessoas');
    expect(p1.text.split('\n').filter((l) => l.startsWith('- #')).length).toBe(50);
    expect(p1.text).toContain('Página 1 de 2 (1–50 de 55). Para ver mais, use pagina: 2.');
    const p2 = await text(c, 'consultar_tarefas', { busca: 'PAG130', pagina: 2 });
    expect(p2.text.split('\n').filter((l) => l.startsWith('- #')).length).toBe(5);
    expect(p2.text).toContain('Página 2 de 2 (51–55 de 55).');
    expect((await text(c, 'consultar_tarefas', { busca: 'PAG130', pagina: 3 })).text).toContain('Não há página 3');
    const amb = await text(c, 'consultar_tarefas', { responsavel: 'Teste' });
    expect(amb.err).toBe(true);
    expect(amb.text).toContain('Mais de uma pessoa');
  });

  it('histórico por pessoa e período: criada, fase, prazo, comentário, concluída, reaberta e delegada, com data e hora', async () => {
    const t = await newTask(ctx, 'gest2', 'H130 tarefa do gest2');
    await call('gest2', 'POST', `/api/cards/${t.id}/move`, { listId: t.lists[1].id });
    await call('gest2', 'PATCH', `/api/cards/${t.id}`, { dueDate: day(4) });
    await call('gest2', 'POST', `/api/cards/${t.id}/comments`, { body: 'Comentário H130' });
    await call('gest2', 'POST', `/api/cards/${t.id}/complete`);
    await call('gest2', 'POST', `/api/cards/${t.id}/uncomplete`);
    const d = await newTask(ctx, 'gest2', 'H130 para delegar');
    expect((await call('gest2', 'POST', `/api/cards/${d.id}/delegate`, { toUserId: ctx.users.func3.id })).status).toBe(200);
    const priv = await newTask(ctx, 'gest2', 'H130 privada');
    await call('gest2', 'PATCH', `/api/cards/${priv.id}`, { isPrivate: true });

    const { access_token: dir } = await connect('dir');
    const h = await text(dir, 'historico_atividades', { pessoa: 'Gest2 Teste', de: day(0), ate: day(0) });
    expect(h.err).toBe(false);
    expect(h.text).toContain('Atividades de Gest2 Teste');
    for (const s of ['criou a tarefa — #', 'moveu de', 'alterou o prazo', 'comentou: “Comentário H130”', 'concluiu a tarefa', 'desfez a conclusão', 'delegou para Func3 Teste']) expect(h.text).toContain(s);
    expect(h.text).not.toContain('H130 privada');
    expect(h.text).toMatch(/^- \d{2}\/\d{2}\/\d{4} \d{2}:\d{2} — /m);

    const only = await text(dir, 'historico_atividades', { pessoa: 'Gest2 Teste', tipos: ['prazo'] });
    expect(only.text).toContain('alterou o prazo');
    expect(only.text).not.toContain('comentou');
    const before = await text(dir, 'historico_atividades', { pessoa: 'Gest2 Teste', de: day(-30), ate: day(-1) });
    expect(before.text).toContain('Nenhuma atividade');
    const all = await text(dir, 'historico_atividades', { pessoa: 'todas', tipos: ['comentario'] });
    expect(all.text).toContain('Gest2 Teste — comentou');

    // Comentário editado ou excluído: o histórico mostra o texto de hoje, nunca o de antes (item 124).
    const c1 = (await call('gest2', 'POST', `/api/cards/${t.id}/comments`, { body: 'H130 texto antigo' })).body;
    const c1id = c1.id ?? c1.comment?.id ?? (await ctx.pool.query(`SELECT id FROM comments WHERE body = 'H130 texto antigo'`)).rows[0].id;
    expect((await call('gest2', 'PATCH', `/api/cards/${t.id}/comments/${c1id}`, { body: 'H130 texto novo' })).status).toBe(200);
    const c2 = (await ctx.pool.query(`SELECT id FROM comments WHERE body = 'Comentário H130'`)).rows[0].id;
    expect((await call('gest2', 'DELETE', `/api/cards/${t.id}/comments/${c2}`)).status).toBe(200);
    // Recado da delegação (gravado sem commentId), excluído depois.
    const d2 = await newTask(ctx, 'gest2', 'H130 delegada com recado');
    const del2 = (await call('gest2', 'POST', `/api/cards/${d2.id}/delegate`, { toUserId: ctx.users.func3.id, note: 'H130 recado secreto' })).body;
    const note = (await ctx.pool.query(`SELECT id FROM comments WHERE body = 'H130 recado secreto'`)).rows[0].id;
    expect((await call('gest2', 'DELETE', `/api/cards/${del2.cardId}/comments/${note}`)).status).toBe(200);
    const h2 = (await text(dir, 'historico_atividades', { pessoa: 'Gest2 Teste', tipos: ['comentario'] })).text;
    expect(h2).toContain('comentou: “H130 texto novo”');
    expect(h2).not.toContain('H130 texto antigo');
    expect(h2).not.toContain('Comentário H130');
    expect(h2).not.toContain('H130 recado secreto');
    expect(h2.match(/comentário excluído depois/g)?.length).toBe(2);

    // Só leitura: nada mudou nas tarefas consultadas.
    const card = (await call('gest2', 'GET', `/api/cards/${t.id}`)).body.card;
    expect(card.title).toBe('H130 tarefa do gest2');
  });
});
