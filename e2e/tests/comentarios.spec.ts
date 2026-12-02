/** Item 124: editar, excluir e concluir comentários. */
import { test, expect, entrar, outraPessoa, irPara, criarTarefa, abrirTarefa, dialogo, unico, api } from './apoio';
import type { Page } from '@playwright/test';

const print = async (page: Page, nome: string) => {
  if (process.env.PRINTS) await page.screenshot({ path: `${process.env.PRINTS}/${nome}${test.info().project.name === 'celular' ? '-celular' : ''}.png` });
};

test('quem escreveu edita e exclui; quem tem a tarefa e quem delegou concluem @celular', async ({ page, browser }) => {
  const titulo = unico('Revisar orçamento');
  await entrar(page, 'marina');
  await irPara(page, 'Tarefas');
  const origem = await criarTarefa(page, titulo);
  const me = await api(page, 'GET', '/me');
  const joaoId = me.directReports.find((r: { name: string }) => r.name.startsWith('João')).id;
  const filho = (await api(page, 'POST', `/cards/${origem}/delegate`, { toUserId: joaoId })).cardId as string;
  await api(page, 'POST', `/cards/${filho}/comments`, { body: 'Inclua as contratações do 2º semestre.' });

  const joao = await outraPessoa(browser, 'joao');
  const dlg = await abrirTarefa(joao.page, filho);
  await dlg.getByLabel('Novo comentário').fill('Combinado, a partir de jullho.');
  await dlg.getByRole('button', { name: 'Comentar' }).click();
  const meu = dlg.locator('.cmt', { hasText: 'jullho' });
  const dela = dlg.locator('.cmt', { hasText: 'contratações' });
  await expect(meu).toBeVisible();

  // O comentário da Marina: João só pode concluir.
  await dela.hover();
  await expect(dela.getByRole('button', { name: 'Concluir comentário' })).toBeVisible();
  await expect(dela.getByRole('button', { name: 'Editar comentário' })).toHaveCount(0);
  await expect(dela.getByRole('button', { name: 'Excluir comentário' })).toHaveCount(0);

  // Editar o próprio.
  await meu.hover();
  await print(joao.page, 'build-1-botoes');
  await meu.getByRole('button', { name: 'Editar comentário' }).click();
  const caixa = dlg.getByLabel('Texto do comentário');
  await caixa.fill('Combinado, a partir de julho.');
  await print(joao.page, 'build-2-editando');
  await dlg.getByRole('button', { name: 'Salvar', exact: true }).click();
  const editado = dlg.locator('.cmt', { hasText: 'a partir de julho.' });
  await expect(editado).toContainText('editado');

  // Concluir o da Marina: fica recolhido.
  await dela.hover();
  await dela.getByRole('button', { name: 'Concluir comentário' }).click();
  const barra = dlg.getByRole('button', { name: /1 comentário concluído/ });
  await expect(barra).toBeVisible();
  await expect(dlg.locator('.cmt', { hasText: 'contratações' })).toHaveCount(0);
  await barra.click();
  await expect(dlg.locator('.cmt.done', { hasText: 'contratações' })).toContainText('Concluído por João');
  await print(joao.page, 'build-3-concluido');

  // Excluir o próprio, com confirmação.
  await editado.hover();
  await editado.getByRole('button', { name: 'Excluir comentário' }).click();
  const conf = dialogo(joao.page, 'Excluir comentário');
  await expect(conf).toContainText('O texto continua guardado no log');
  await conf.getByRole('button', { name: 'Excluir', exact: true }).click();
  await expect(dlg.locator('.cmt.gone')).toContainText('Comentário excluído por João');
  await expect(dlg).not.toContainText('a partir de julho');
  await print(joao.page, 'build-4-excluido');
  await joao.fechar();

  // Marina (quem delegou) vê igual e pode reabrir o comentário concluído.
  const d2 = await abrirTarefa(page, filho);
  await expect(d2.locator('.cmt.gone')).toContainText('Comentário excluído por João');
  await d2.getByRole('button', { name: /1 comentário concluído/ }).click();
  const conc = d2.locator('.cmt.done', { hasText: 'contratações' });
  await conc.hover();
  await conc.getByRole('button', { name: 'Reabrir comentário' }).click();
  await expect(d2.getByRole('button', { name: /comentário concluído/ })).toHaveCount(0);
  await expect(d2.locator('.cmt', { hasText: 'contratações' })).not.toHaveClass(/done/);
});
