import { test, expect, entrar, criarTarefa, abrirTarefa, aviso, unico } from './apoio';

/* Itens 126 a 128: copiar o título direto do cartão, menu ⋯ para trocar a cor (sem vermelho) e hora opcional no prazo. */
test.describe('cartão: copiar, cor e hora', () => {
  test('copiar o título aparece só com o mouse sobre a tarefa ou o balão e copia o título', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await entrar(page, 'joao');
    const titulo = unico('Copiar meu título');
    await criarTarefa(page, titulo);
    const card = page.locator('article.kc', { hasText: titulo });
    await page.mouse.move(5, 5);
    await expect(card.locator('.kc-copy')).toHaveCount(0);
    await card.hover();
    const copiar = card.getByRole('button', { name: `Copiar o título de ${titulo}` });
    await expect(copiar).toBeVisible();
    // O balão abre e continua aberto com o mouse na faixa entre o cartão e o balão, e no balão.
    await expect(page.locator('.peek')).toBeVisible();
    const cb = (await card.boundingBox())!;
    const pb = (await page.locator('.peek').boundingBox())!;
    await page.mouse.move(cb.x + cb.width + 3, cb.y + cb.height / 2, { steps: 3 });
    await page.waitForTimeout(400);
    await expect(page.locator('.peek')).toBeVisible();
    await page.mouse.move(pb.x + pb.width / 2, pb.y + pb.height - 4, { steps: 4 });
    await page.waitForTimeout(400);
    await expect(page.locator('.peek')).toBeVisible();
    await expect(copiar).toBeVisible();
    // Saindo de tudo, o balão e o copiar somem.
    await page.mouse.move(pb.x + pb.width / 2, pb.y + pb.height + 80, { steps: 4 });
    await expect(page.locator('.peek')).toHaveCount(0);
    await expect(card.locator('.kc-copy')).toHaveCount(0);
    await card.hover();
    await copiar.click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(titulo);
  });

  test('menu ⋯ troca a cor do cartão e não oferece vermelho', async ({ page }) => {
    await entrar(page, 'joao');
    const titulo = unico('Cor pelo menu');
    await criarTarefa(page, titulo);
    const card = page.locator('article.kc', { hasText: titulo });
    await card.hover();
    await card.getByRole('button', { name: `Mais ações de ${titulo}` }).click();
    const pop = page.getByRole('dialog', { name: `Cor do cartão ${titulo}` });
    await expect(pop.getByRole('radio')).toHaveText(['Sem cor', 'Azul', 'Verde', 'Amarelo', 'Laranja', 'Roxo', 'Rosa', 'Cinza']);
    await pop.getByRole('radio', { name: 'Azul' }).click();
    await aviso(page, 'Cor do cartão alterada.');
    await expect(card).toHaveClass(/painted bc-azul/);
    await expect(pop).toHaveCount(0);
  });

  test('hora opcional no prazo: aparece no cartão e a tarefa de hoje atrasa quando a hora passa @celular', async ({ page }) => {
    await entrar(page, 'joao');
    const titulo = unico('Com hora');
    const id = await criarTarefa(page, titulo);
    const dlg = await abrirTarefa(page, id);
    await expect(dlg.getByLabel('Hora (opcional)')).toHaveCount(0);
    const hoje = await page.evaluate(() => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date()));
    await dlg.getByLabel('Prazo', { exact: true }).fill(hoje);
    await aviso(page, 'Prazo atualizado.');
    const hora = dlg.getByLabel('Hora (opcional)');
    await hora.fill('00:00');
    await hora.press('Enter');
    await aviso(page, 'Hora do prazo atualizada.');
    await page.goto('/#/');
    const card = page.locator('article.kc', { hasText: titulo });
    await expect(card.locator('.due')).toHaveText('hoje 00:00');
    await expect(card.locator('.due')).toHaveClass(/late/);
    // Tirar a hora: volta a "hoje", sem atraso.
    const dlg2 = await abrirTarefa(page, id);
    await dlg2.getByRole('button', { name: 'Remover hora' }).click();
    await aviso(page, 'Hora do prazo removida.');
    await page.goto('/#/');
    await expect(card.locator('.due')).toHaveText('hoje');
    await expect(card.locator('.due')).not.toHaveClass(/late/);
  });
});
