import { test, expect } from '@playwright/test';
import { entrar } from './apoio';

/** Item 132: tarefas parecidas (teste). Só o administrador da lista vê o bloco em Configurações. */
test.describe('tarefas parecidas (item 132)', () => {
  test('o administrador da lista vê o bloco; sem a chave, o botão fica desligado e avisa', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 800 });
    await entrar(page, 'renata');
    await page.getByRole('link', { name: 'Configurações' }).click();
    const bloco = page.locator('.settings-block', { hasText: 'Tarefas parecidas' });
    await expect(bloco).toBeVisible();
    await expect(bloco.getByText('teste · só você vê')).toBeVisible();
    await expect(bloco.getByText('Falta ligar')).toBeVisible();
    await expect(bloco.getByRole('button', { name: 'Procurar tarefas parecidas' })).toBeDisabled();
    await expect(bloco.getByText('Última busca: nunca.')).toBeVisible();
  });

  test('quem não está na lista não vê o bloco', async ({ page }) => {
    await entrar(page, 'marina');
    const r = await page.evaluate(() => fetch('/api/me').then((x) => x.json()));
    expect(r.similar).toBe(false);
    const s = await page.evaluate(() => fetch('/api/admin/similar').then((x) => x.status));
    expect(s).toBe(403);
  });
});
