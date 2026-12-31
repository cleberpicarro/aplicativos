import type { Page, Route } from '@playwright/test';
import { test, expect, entrar, EQUIPE, SENHA } from './apoio';

/**
 * Item 134: chat "Fale com o SyncTasks". A resposta do Claude é trocada por uma falsa (page.route), porque os
 * roteiros não têm a chave. As regras de quem vê o quê ficam em apps/api/test/chat.test.ts.
 */

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

/** Liga o chat falso: GET diz que está ligado; POST responde com `reply` e guarda o que foi enviado. */
async function chatFalso(page: Page, reply: (body: any) => { status?: number; json: unknown }) {
  const sent: any[] = [];
  await page.route('**/api/chat', async (route: Route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { enabled: true, configured: true, used: 0, limit: 30 } });
    const body = route.request().postDataJSON();
    sent.push(body);
    const r = reply(body);
    await route.fulfill({ status: r.status ?? 200, json: r.json });
  });
  return sent;
}

test.describe('Fale com o SyncTasks (item 134)', () => {
  test('pergunta, resposta com botões, mostrar onde clicar, Nova conversa e fechar', async ({ page }) => {
    const sent = await chatFalso(page, () => ({ json: {
      text: 'Para criar um quadro:\n- Clique em **+ Quadro**, à direita das abas.\n- Dê um nome e clique em Criar.',
      actions: [{ kind: 'show', path: '/quadros', target: 'novo-quadro', label: 'Mostrar o botão + Quadro' }],
      used: 1, limit: 30,
    } }));
    await entrar(page, 'marina');
    await page.getByRole('button', { name: 'Fale com o SyncTasks' }).click();
    const chat = page.getByRole('complementary', { name: 'Fale com o SyncTasks' });
    await expect(chat.getByText('Pergunte sobre o SyncTasks')).toBeVisible();
    await chat.getByLabel('Sua pergunta').fill('Como crio um quadro?');
    await chat.getByLabel('Sua pergunta').press('Enter');
    await expect(chat.getByText('Dê um nome e clique em Criar.')).toBeVisible();
    await expect(chat.locator('.chat-msg.assistant b', { hasText: '+ Quadro' })).toBeVisible();
    await expect(chat.getByText('1 de 30 hoje')).toBeVisible();
    expect(sent[0].messages).toEqual([{ role: 'user', text: 'Como crio um quadro?' }]);

    await page.getByRole('link', { name: 'Caixa de entrada' }).click();
    await chat.getByRole('button', { name: 'Mostrar o botão + Quadro' }).click();
    await expect(page.locator('.topbar h1')).toHaveText('Tarefas');
    await expect(page.locator('[data-guia="novo-quadro"]')).toHaveClass(/guia-pisca/);
    await expect(chat).toBeVisible(); // no computador o chat continua aberto ao lado

    // A conversa continua: a segunda pergunta leva a primeira junto.
    await chat.getByLabel('Sua pergunta').fill('E para arquivar?');
    await chat.getByRole('button', { name: 'Enviar' }).click();
    await expect.poll(() => sent.length).toBe(2);
    expect(sent[1].messages.map((m: any) => m.role)).toEqual(['user', 'assistant', 'user']);

    // Fechar e abrir de novo mantém a conversa; só Nova conversa limpa.
    await chat.getByLabel('Sua pergunta').press('Escape');
    await expect(chat).toBeHidden();
    await page.getByRole('button', { name: 'Fale com o SyncTasks' }).click();
    await expect(chat.getByText('E para arquivar?')).toBeVisible();
    await chat.getByRole('button', { name: 'Nova conversa' }).click();
    await expect(chat.getByText('Pergunte sobre o SyncTasks')).toBeVisible();
    await chat.getByLabel('Sua pergunta').press('Escape');
    await expect(chat).toBeHidden();
  });

  test('print anexado vai junto; erro mostra o aviso e Tentar de novo', async ({ page }) => {
    let fail = true;
    const sent = await chatFalso(page, () => (fail
      ? { status: 409, json: { error: 'Você já fez as 30 perguntas de hoje. Amanhã o chat volta a responder.' } }
      : { json: { text: 'É a tela de Tarefas.', actions: [], used: 2, limit: 30 } }));
    await entrar(page, 'marina');
    await page.getByRole('button', { name: 'Fale com o SyncTasks' }).click();
    const chat = page.getByRole('complementary', { name: 'Fale com o SyncTasks' });
    await chat.locator('input[type=file]').setInputFiles({ name: 'print.png', mimeType: 'image/png', buffer: PNG });
    await expect(chat.getByAltText('Print anexado')).toBeVisible();
    await chat.getByRole('button', { name: 'Enviar' }).click();
    await expect(chat.getByText('Você já fez as 30 perguntas de hoje.')).toBeVisible();
    expect(sent[0].messages[0].image.type).toBe('image/jpeg');
    expect(sent[0].messages[0].image.data.length).toBeGreaterThan(10);
    fail = false;
    await chat.getByRole('button', { name: 'Tentar de novo' }).click();
    await expect(chat.getByText('É a tela de Tarefas.')).toBeVisible();
    await expect(chat.getByText('Você já fez as 30 perguntas de hoje.')).toBeHidden();
  });

  test('item 135: botão azul com texto e balão de Novidade só até clicar em Entendi', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 860 });
    // Sem o entrar() de sempre, que já marca o balão como visto.
    await page.goto('/');
    await page.getByLabel('E-mail').fill(EQUIPE.marina);
    await page.getByLabel('Senha', { exact: true }).fill(SENHA);
    await page.getByRole('button', { name: 'Entrar' }).click();
    const botao = page.getByRole('button', { name: 'Fale com o SyncTasks' });
    await expect(botao).toContainText('Pergunte ao SyncTasks');
    const balao = page.getByRole('dialog', { name: 'Novidade: Fale com o SyncTasks' });
    await expect(balao).toBeVisible();
    await balao.getByRole('button', { name: 'Entendi' }).click();
    await expect(balao).toHaveCount(0);
    await page.reload();
    await expect(page.locator('.topbar h1')).toBeVisible();
    await expect(botao).toBeVisible();
    await expect(balao).toHaveCount(0);
  });

  test('quem não está liberado não vê o botão', async ({ page }) => {
    await entrar(page, 'joao');
    await expect(page.locator('.topbar h1')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Fale com o SyncTasks' })).toHaveCount(0);
  });

  test('no celular, o chat ocupa a tela e sai da frente ao mostrar onde clicar @celular', async ({ page }) => {
    await chatFalso(page, () => ({ json: {
      text: 'Abra Tarefas delegadas no menu.',
      actions: [{ kind: 'show', path: null, target: 'menu-delegadas', label: 'Mostrar no menu' }],
      used: 1, limit: 30,
    } }));
    await entrar(page, 'marina');
    await page.getByRole('button', { name: 'Fale com o SyncTasks' }).click();
    const chat = page.getByRole('complementary', { name: 'Fale com o SyncTasks' });
    const box = await chat.boundingBox();
    const vw = page.viewportSize()!.width;
    if (vw <= 820) expect(Math.round(box!.width)).toBe(vw);
    await chat.getByLabel('Sua pergunta').fill('Onde vejo o que deleguei?');
    await chat.getByRole('button', { name: 'Enviar' }).click();
    await chat.getByRole('button', { name: 'Mostrar no menu' }).click();
    if (vw <= 820) {
      await expect(chat).toBeHidden();
      await expect(page.locator('[data-guia="menu"]')).toHaveClass(/guia-pisca/);
      await page.getByRole('button', { name: 'Fale com o SyncTasks' }).click();
      await expect(chat.getByText('Onde vejo o que deleguei?')).toBeVisible();
    } else {
      await expect(page.locator('[data-guia="menu-delegadas"]')).toHaveClass(/guia-pisca/);
    }
  });
});
