import { test, expect, entrar, outraPessoa, irPara, criarTarefa, abrirTarefa, dialogo, aviso, unico, api } from './apoio';

/**
 * Item 129: dar ciente conclui e arquiva junto a tarefa de origem, com Desfazer no aviso. Depois do ciente, o bloco da
 * tarefa diz “Feita por …” e o cartão perde a etiqueta “Para …”. A faxina em Configurações fecha as que ficaram abertas.
 */
test.describe('ciente encerra a tarefa de origem (item 129)', () => {
  test('ciente com Desfazer; bloco “Feita por”; faxina pela administração', async ({ page, browser }) => {
    const titulo = unico('Contratar fotógrafo');
    await entrar(page, 'paulo');
    await irPara(page, 'Tarefas');
    const origem = await criarTarefa(page, titulo);
    const lucasId = (await api(page, 'GET', '/me')).directReports.find((p: any) => /Lucas/.test(p.name)).id;
    const d = await api(page, 'POST', `/cards/${origem}/delegate`, { toUserId: lucasId });
    const lucas = await outraPessoa(browser, 'lucas');
    try {
      const boards = await api(lucas.page, 'GET', '/boards');
      const lista = (await api(lucas.page, 'GET', `/boards/${boards[0].id}`)).lists[0].id;
      await api(lucas.page, 'POST', `/cards/${d.cardId}/accept`, { listId: lista });
      await api(lucas.page, 'POST', `/cards/${d.cardId}/complete`);
    } finally {
      await lucas.fechar();
    }

    // Paulo dá o ciente em Tarefas delegadas: a tarefa dele é concluída e arquivada junto.
    await irPara(page, 'Tarefas delegadas');
    const precisa = page.locator('section[aria-labelledby="h-need"]');
    await precisa.locator('.row', { hasText: titulo }).getByRole('button', { name: 'Dar ciente' }).click();
    const toast = page.locator('.toast').filter({ hasText: /foi concluída e arquivada junto/ });
    await expect(toast).toBeVisible();
    await toast.getByRole('button', { name: 'Desfazer' }).click();
    await aviso(page, /voltou para o quadro, em andamento\. O ciente continua dado\./);

    // De volta ao quadro, sem a etiqueta “Para Lucas”; na tarefa, “Feita por Lucas · Ciente dado”.
    await irPara(page, 'Tarefas');
    const cartao = page.locator('article.kc', { hasText: titulo });
    await expect(cartao).toBeVisible();
    await expect(cartao.locator('.dtag')).toHaveCount(0);
    const dlg = await abrirTarefa(page, origem);
    const box = dlg.locator('.box', { hasText: 'Feita por' });
    await expect(box).toContainText('Feita por Lucas');
    await expect(box).toContainText('Ciente dado');
    await dlg.getByRole('button', { name: 'Fechar' }).click();

    // A administração vê a tarefa na faxina e fecha.
    const admin = await outraPessoa(browser, 'renata');
    try {
      await admin.page.getByRole('link', { name: 'Configurações' }).click();
      const bloco = admin.page.locator('section', { has: admin.page.getByRole('heading', { name: 'Tarefas abertas depois do ciente' }) });
      await expect(bloco.getByText(titulo)).toBeVisible();
      await bloco.getByRole('button', { name: /^Concluir e arquivar/ }).click();
      await dialogo(admin.page, 'Concluir e arquivar').getByRole('button', { name: 'Concluir e arquivar' }).click();
      await expect(bloco).toContainText(/concluídas? e arquivadas?\./);
    } finally {
      await admin.fechar();
    }
    await page.reload();
    await expect(page.locator('article.kc', { hasText: titulo })).toHaveCount(0);
  });
});
