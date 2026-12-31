import { test as base, expect, type Browser, type Page } from '@playwright/test';

export const SENHA = 'nerus2026';
/** Equipe de exemplo (SEED_DEMO): Helena (CEO) > Carlos (diretor) > Marina e Paulo (gestores) > João, Beatriz (da Marina) e Lucas (do Paulo). Renata é a administradora. */
export const EQUIPE = {
  renata: 'renata@nerus.com.br',
  helena: 'helena@nerus.com.br',
  carlos: 'carlos@nerus.com.br',
  marina: 'marina@nerus.com.br',
  paulo: 'paulo@nerus.com.br',
  joao: 'joao@nerus.com.br',
  beatriz: 'beatriz@nerus.com.br',
  lucas: 'lucas@nerus.com.br',
} as const;
export type Pessoa = keyof typeof EQUIPE;

/** Título único por execução, para os roteiros não se atrapalharem. */
export const unico = (t: string) => `${t} ${Date.now().toString(36).slice(-5)}${Math.floor(Math.random() * 100)}`;

/** Todo roteiro falha se a página tiver erro de JavaScript ou se o servidor responder 500. */
export const test = base.extend<{ vigiar: void }>({
  vigiar: [async ({ page }, use) => {
    const erros: string[] = [];
    page.on('pageerror', (e) => erros.push(`erro na página: ${e.message}`));
    page.on('response', (r) => { if (r.status() >= 500) erros.push(`servidor respondeu ${r.status()} em ${r.url()}`); });
    await use();
    expect(erros, 'erros durante o roteiro').toEqual([]);
  }, { auto: true }],
});
export { expect };

export async function entrar(page: Page, quem: Pessoa) {
  // Item 135: o balão de Novidade do chat cobriria botões do topo nos outros roteiros (o chat.spec testa ele à parte).
  await page.addInitScript(() => { try { localStorage.setItem('synctasks.chatIntro', '1'); } catch { /* */ } });
  await page.goto('/');
  await page.getByLabel('E-mail').fill(EQUIPE[quem]);
  await page.getByLabel('Senha', { exact: true }).fill(SENHA);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.locator('.topbar h1')).toBeVisible();
}

/** Abre uma janela separada (outra pessoa logada ao mesmo tempo). */
export async function outraPessoa(browser: Browser, quem: Pessoa, opts: Parameters<Browser['newContext']>[0] = {}) {
  const ctx = await browser.newContext({ locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', ...opts });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => { throw new Error(`erro na página de ${quem}: ${e.message}`); });
  await entrar(page, quem);
  return { page, fechar: () => ctx.close() };
}

/** Item 68: no celular o menu fica atrás do botão ☰; no computador ele já está à vista e isto não faz nada. */
export async function abrirMenu(page: Page) {
  const botao = page.getByRole('button', { name: /^Abrir menu/ });
  if (await botao.isVisible() && !(await page.getByRole('button', { name: 'Fechar menu' }).isVisible())) {
    await botao.click();
    await expect(page.getByRole('button', { name: 'Fechar menu' })).toBeVisible();
  }
}

export async function irPara(page: Page, menu: string) {
  await abrirMenu(page);
  const link = page.getByRole('navigation', { name: 'Principal' }).getByRole('link', { name: new RegExp(`^${menu}(\\s*\\d+)?$`) });
  await link.click();
  await expect(page.locator('.topbar h1')).toHaveText(menu);
}

/** Cria uma tarefa na fase indicada do quadro aberto e devolve o identificador dela (usado nos links). */
export async function criarTarefa(page: Page, titulo: string, fase = 'A fazer') {
  const col = page.getByRole('region', { name: fase, exact: true });
  await col.getByRole('button', { name: 'Adicionar tarefa' }).click();
  await col.getByLabel('Título da nova tarefa').fill(titulo);
  await col.getByRole('button', { name: 'Adicionar', exact: true }).click();
  // Item 54: o cartão aparece na hora como “criando…”; o identificador chega quando o servidor termina.
  const card = col.locator('article.kc[data-id]', { hasText: titulo });
  await expect(card).toBeVisible();
  await col.getByRole('button', { name: 'Cancelar' }).click();
  return (await card.getAttribute('data-id'))!;
}

/** Abre a tarefa pelo link (identificador ou código antigo ST-). O título da janela traz o número no quadro: “Tarefa #12”. */
export async function abrirTarefa(page: Page, id: string) {
  await page.goto(`/#/tarefa/${id}`);
  const dlg = page.getByRole('dialog', { name: /^Tarefa #\d+$/ });
  await expect(dlg).toBeVisible();
  return dlg;
}

/** Atalhos pela API (mesma sessão da página) para montar o cenário sem repetir telas já testadas em outros roteiros. */
export async function api(page: Page, method: 'GET' | 'POST' | 'PATCH', url: string, data?: unknown) {
  const r = await page.request.fetch(`/api${url}`, { method, data, headers: { 'X-SyncTasks': '1' } });
  expect(r.status(), `${method} ${url}`).toBeLessThan(400);
  return r.json();
}

/** Número da tarefa no quadro de quem a tem, como aparece na tela (#12). */
export async function numeroDe(page: Page, id: string) {
  return `#${(await api(page, 'GET', `/cards/${id}`)).card.num}`;
}

export function dialogo(page: Page, titulo: string) {
  return page.getByRole('dialog', { name: titulo });
}

export async function aviso(page: Page, texto: string | RegExp) {
  await expect(page.locator('.toast').filter({ hasText: texto })).toBeVisible();
}
