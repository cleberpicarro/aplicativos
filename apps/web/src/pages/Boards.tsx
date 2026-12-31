import { Fragment, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject, type DragEvent, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { get, patch, post, type Board, type Card } from '../lib/api';
import { go, useRoute } from '../lib/router';
import { repeatLabel, cardNo, dueTone, firstName } from '../lib/format';
import { CardStatusIcon, Dialog, Due, Menu, TipIcon, ErrorText, useMe, useMinuteTick, useToast } from '../components/ui';
import { useQueryClient } from '@tanstack/react-query';
import { Icon } from '../components/Icons';
import { ConfirmDialog, NameDialog, useAction } from '../components/dialogs';
import { ExportTasksDialog, ImportFileDialog } from '../components/ImportExport';
import { asSingle, MAX_BATCH, MAX_TITLE, splitLines } from '../lib/lines';
import { FilterBar, useTaskFilter } from '../components/TaskFilter';
import { addPendingCard, changeCard, isPending } from '../lib/optimistic';
import { NEW_TASK_EVENT, takeNewTaskRequest } from '../lib/shortcuts';
import { CardPeek, copyText, setDragActive, useFitMeta, usePeek } from '../components/CardPeek';
import { createPortal } from 'react-dom';
import { PhaseView } from './Phase';

const STORE_KEY = 'synctasks.board';
const ZOOM_KEY = 'synctasks.zoom';

/** Item 34: zoom do quadro, de 70% a 130%, guardado neste computador. */
export const ZOOM_MIN = 70;
export const ZOOM_MAX = 130;
const ZOOM_STEP = 10;

function rememberedZoom(): number {
  try {
    const z = Number(localStorage.getItem(ZOOM_KEY));
    return z >= ZOOM_MIN && z <= ZOOM_MAX ? z : 100;
  } catch { return 100; }
}

/** Último quadro aberto neste computador (também usado pela busca: “12” abre a tarefa 12 dele). */
export function rememberedBoard(): string | null {
  try { return localStorage.getItem(STORE_KEY) ?? localStorage.getItem('nerus.board'); } catch { return null; }
}

/** Cores de fundo do quadro (item 12). Os tons de cada uma, nos dois temas, estão em styles.css (.bc-*). */
export const BOARD_COLORS: { id: string; label: string }[] = [
  { id: 'azul', label: 'Azul' }, { id: 'verde', label: 'Verde' }, { id: 'amarelo', label: 'Amarelo' }, { id: 'laranja', label: 'Laranja' },
  { id: 'vermelho', label: 'Vermelho' }, { id: 'roxo', label: 'Roxo' }, { id: 'rosa', label: 'Rosa' }, { id: 'cinza', label: 'Cinza' },
];
/** Item 127: cores do cartão. Sem vermelho: vermelho com letra branca fica só para o destaque de atrasada. */
export const CARD_COLORS = BOARD_COLORS.filter((c) => c.id !== 'vermelho');

/** Item 24: fundo da área de trabalho. Os tons de cada cor, nos dois temas, estão em styles.css (.ws-*). */
export const WORKSPACE_COLORS: { id: string; label: string }[] = [
  { id: 'cinza-azulado', label: 'Cinza-azulado' }, { id: 'azul', label: 'Azul' }, { id: 'verde-agua', label: 'Verde-água' },
  { id: 'verde', label: 'Verde' }, { id: 'areia', label: 'Areia' }, { id: 'lilas', label: 'Lilás' }, { id: 'rosa', label: 'Rosa' },
];

type BoardTab = { id: string; name: string; color: string | null; position: number };

/** `top`: espaço na barra do topo para os botões do filtro (item 59); sem ele, ficam na linha acima das fases. */
export function BoardsPage({ top, wide = true }: { top?: HTMLElement | null; wide?: boolean } = {}) {
  const me = useMe().data!;
  const route = useRoute();
  const acting = !!me.substitution.acting;
  const boards = useQuery({ queryKey: ['boards'], queryFn: () => get<BoardTab[]>('/boards') });
  const [selected, setSelected] = useState<string | null>(rememberedBoard);
  const [dialog, setDialog] = useState<null | 'newBoard' | 'renameBoard' | 'newList' | 'import' | 'export' | 'color' | 'workspace' | 'archiveBoard'>(null);
  const toast = useToast();
  const { run, error } = useAction();
  const qc = useQueryClient();
  const [dragTab, setDragTab] = useState<string | null>(null);
  const [tabDrop, setTabDrop] = useState<{ id: string; after: boolean } | null>(null);
  const [zoom, setZoomState] = useState(rememberedZoom);
  const setZoom = (z: number) => {
    const next = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z));
    setZoomState(next);
    try { localStorage.setItem(ZOOM_KEY, String(next)); } catch { /* sem armazenamento: só não lembra */ }
  };
  const boardId = boards.data?.some((b) => b.id === selected) ? selected! : boards.data?.[0]?.id;
  // O quadro se atualiza sozinho a cada 30 segundos enquanto está na tela: o que foi mudado em outro
  // aparelho (cor, número, conclusão, tarefa delegada que chegou) aparece sem precisar recarregar a página.
  const board = useQuery({ queryKey: ['board', boardId], queryFn: () => get<Board>(`/boards/${boardId}`), enabled: !!boardId, refetchInterval: 30_000 });
  // Item 47: o mesmo filtro da tabela, no quadro aberto. O servidor diz quais tarefas do quadro atendem a ele.
  const filter = useTaskFilter();
  const match = useQuery({
    queryKey: ['board-match', boardId, filter.param],
    queryFn: () => get<{ ids: string[]; ignored: boolean }>(`/boards/${boardId}/match?filter=${filter.param}`),
    enabled: !!boardId && filter.active,
    refetchInterval: 30_000,
    placeholderData: (prev) => prev,
  });
  const matchIds = filter.active && match.data ? new Set(match.data.ids) : null;
  useHiddenNotice(board, match, matchIds);

  const select = (id: string) => {
    setSelected(id);
    try { localStorage.setItem(STORE_KEY, id); } catch { /* sem armazenamento: só não lembra */ }
  };

  /** Item 26: grava a nova ordem; a aba já aparece no lugar novo antes da resposta do servidor. */
  const placeBoard = (id: string, beforeId: string | null) => {
    const list = (boards.data ?? []).filter((b) => b.id !== id);
    const idx = beforeId ? list.findIndex((b) => b.id === beforeId) : -1;
    const position = idx === -1
      ? (list[list.length - 1]?.position ?? 0) + 1
      : idx === 0 ? list[0].position - 1 : (list[idx - 1].position + list[idx].position) / 2;
    const current = boards.data?.find((b) => b.id === id);
    if (!current) return;
    const order = [...list.slice(0, idx === -1 ? list.length : idx), { ...current, position }, ...(idx === -1 ? [] : list.slice(idx))];
    const before = boards.data!.map((b) => b.id).join();
    if (order.map((b) => b.id).join() === before) return;
    qc.setQueryData(['boards'], order);
    run(() => patch(`/boards/${id}`, { position }));
  };
  const moveBoard = (dir: -1 | 1) => {
    const list = boards.data ?? [];
    const i = list.findIndex((b) => b.id === boardId);
    if (dir === -1 && i > 0) placeBoard(list[i].id, list[i - 1].id);
    if (dir === 1 && i < list.length - 1) placeBoard(list[i].id, list[i + 2]?.id ?? null);
  };
  const dropTab = () => {
    const id = dragTab;
    const target = tabDrop;
    setDragTab(null);
    setTabDrop(null);
    if (!id || !target) return;
    const list = boards.data ?? [];
    const i = list.findIndex((b) => b.id === target.id);
    placeBoard(id, target.after ? list[i + 1]?.id ?? null : target.id);
  };
  const boardIndex = boards.data?.findIndex((b) => b.id === boardId) ?? -1;

  // Item 85: fase expandida (só no computador). Fica no endereço (?fase=…), então F5 e fechar uma tarefa voltam a ela.
  const phaseParam = route.params.get('fase');
  const phaseId = wide && phaseParam && board.data?.lists.some((l) => l.id === phaseParam) ? phaseParam : null;
  const setPhase = (id: string | null) => {
    const p = new URLSearchParams(route.params);
    if (id) p.set('fase', id); else p.delete('fase');
    const qs = p.toString();
    go(qs ? `/quadros?${qs}` : '/quadros');
  };

  if (!me.user.inHierarchy) {
    return <div className="page"><div className="empty">Administradores fora da hierarquia não têm quadros.</div></div>;
  }

  return (
    <div className="page wide">
      <div className="tabs" role="tablist" aria-label="Quadros">
        {boards.data?.map((b) => (
          <button key={b.id} role="tab" aria-selected={b.id === boardId} onClick={() => select(b.id)}
            className={`tab${dragTab === b.id ? ' dragging' : ''}${tabDrop?.id === b.id && dragTab !== b.id ? (tabDrop.after ? ' drop-after' : ' drop-before') : ''}`}
            draggable={(boards.data?.length ?? 0) > 1} title={(boards.data?.length ?? 0) > 1 ? 'Arraste para mudar a ordem dos quadros' : undefined}
            onDragStart={(e) => { setDragTab(b.id); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', b.id); }}
            onDragEnd={() => { setDragTab(null); setTabDrop(null); }}
            onDragOver={(e) => {
              if (!dragTab) return;
              e.preventDefault();
              const r = e.currentTarget.getBoundingClientRect();
              const after = e.clientX > r.left + r.width / 2;
              if (tabDrop?.id !== b.id || tabDrop.after !== after) setTabDrop({ id: b.id, after });
            }}
            onDrop={(e) => { e.preventDefault(); dropTab(); }}>
            {b.color && <span className={`swatch bc-${b.color}`} aria-hidden="true" />}{b.name}
          </button>
        ))}
        <span className="tabs-side">
          {board.data && (
            <span className="zoom" role="group" aria-label="Zoom do quadro">
              <button className="b ghost sm quiet" aria-label="Diminuir o zoom" title="Diminuir o zoom"
                disabled={zoom <= ZOOM_MIN} onClick={() => setZoom(zoom - ZOOM_STEP)}>−</button>
              <button className="b ghost sm quiet zoom-val" aria-label={`Zoom em ${zoom}%; clique para voltar a 100%`} title="Voltar a 100%"
                onClick={() => setZoom(100)}>{zoom}%</button>
              <button className="b ghost sm quiet" aria-label="Aumentar o zoom" title="Aumentar o zoom"
                disabled={zoom >= ZOOM_MAX} onClick={() => setZoom(zoom + ZOOM_STEP)}>+</button>
            </span>
          )}
          {board.data && wide && <span className="board-tip"><TipIcon name="help" tip={BOARD_TIP} /></span>}
          <button className="b ghost sm quiet" data-guia="novo-quadro" onClick={() => setDialog('newBoard')}><Icon name="plus" />Quadro</button>
          {boards.data && (
            <Menu label="Opções do quadro" guia="opcoes-do-quadro" items={[
              ...(board.data ? [
                { label: 'Renomear quadro', onClick: () => setDialog('renameBoard') },
                { label: 'Cor do quadro', onClick: () => setDialog('color') },
                { label: 'Nova fase', onClick: () => setDialog('newList') },
                { label: 'Mover quadro para a esquerda', onClick: () => moveBoard(-1), disabled: boardIndex <= 0 },
                { label: 'Mover quadro para a direita', onClick: () => moveBoard(1), disabled: boardIndex === (boards.data?.length ?? 0) - 1 },
                // Item 72: fundo, importar e exportar são da própria pessoa; o substituto não os vê.
                ...(acting ? [] : [{ label: 'Fundo da área de trabalho', onClick: () => setDialog('workspace') }]),
              ] : []),
              // Itens 31 e 62: importar e exportar ficam juntos no fim do menu.
              ...(acting ? [] : [{ label: 'Importar arquivo JSON', onClick: () => setDialog('import'), separator: !!board.data }]),
              ...(boards.data.length && !acting ? [{ label: 'Exportar tarefas (JSON)', onClick: () => setDialog('export') }] : []),
              // Item 42: arquivar quadro vazio, separado no fim.
              ...(board.data ? [{ label: 'Arquivar quadro', danger: true, separator: true, onClick: () => {
                const n = board.data!.cards.length;
                if (n) toast(`Este quadro ainda tem ${n === 1 ? '1 tarefa' : `${n} tarefas`}: arquive as concluídas ou mova as abertas para outro quadro.`, 'error');
                else if ((boards.data?.length ?? 0) < 2) toast('Este é o seu único quadro. Crie outro quadro antes de arquivar este.', 'error');
                else setDialog('archiveBoard');
              } }] : []),
            ]} />
          )}
        </span>
      </div>
      <ErrorText error={error} />

      {boards.data && boards.data.length === 0 && (
        <div className="empty"><b>Você ainda não tem quadros.</b>Crie o primeiro e escolha as fases que fizerem sentido para você.</div>
      )}
      {board.data && <FilterBar f={filter} onBoard top={top} />}
      {board.data && matchIds && (
        <div className="filter-band" role="status">
          <Icon name="filter" />
          <span>Filtro ligado: mostrando <b>{board.data.cards.filter((c) => matchIds.has(c.id)).length}</b> de {board.data.cards.length} {board.data.cards.length === 1 ? 'tarefa' : 'tarefas'} deste quadro.</span>
          {match.data?.ignored && <span className="hint">As condições “Quadro” e “Arquivada” não valem dentro do quadro e foram ignoradas.</span>}
          <button className="b sm" onClick={filter.clear}>Limpar filtro</button>
        </div>
      )}
      {board.isLoading && <p className="loading">Carregando o quadro…</p>}
      {board.data && phaseId && (
        <PhaseView key={phaseId} board={board.data} listId={phaseId} today={me.today} match={matchIds} onBack={() => setPhase(null)} />
      )}
      {board.data && !phaseId && (
        <Kanban board={board.data} today={me.today} zoom={zoom} match={matchIds} wide={wide} onExpand={setPhase} onNewList={() => setDialog('newList')} />
      )}

      {dialog === 'newBoard' && (
        <NameDialog title="Novo quadro" label="Nome do quadro" confirm="Criar" saveOnOutside onClose={() => setDialog(null)}
          onSave={async (name) => { const b = await post<{ id: string }>('/boards', { name }); select(b.id); return b; }} />
      )}
      {dialog === 'import' && (
        <ImportFileDialog onClose={() => setDialog(null)}
          onImported={(id, n) => { select(id); setDialog(null); toast(n === 1 ? 'Quadro importado.' : `${n} quadros importados.`); }} />
      )}
      {dialog === 'export' && <ExportTasksDialog onClose={() => setDialog(null)} />}
      {dialog === 'renameBoard' && board.data && (
        <NameDialog title="Renomear quadro" label="Nome do quadro" confirm="Salvar" initial={board.data.name} onClose={() => setDialog(null)}
          onSave={(name) => patch(`/boards/${board.data!.id}`, { name })} />
      )}
      {dialog === 'newList' && board.data && (
        <NameDialog title="Nova fase" label="Nome da fase" confirm="Criar" saveOnOutside onClose={() => setDialog(null)}
          onSave={(name) => post(`/boards/${board.data!.id}/lists`, { name })} />
      )}
      {dialog === 'color' && board.data && <ColorDialog board={board.data} onClose={() => setDialog(null)} />}
      {dialog === 'archiveBoard' && board.data && (
        <ConfirmDialog title="Arquivar quadro" danger confirm="Arquivar quadro" onClose={() => setDialog(null)}
          text={`Arquivar o quadro “${board.data.name}”? Ele sai das abas, com as fases. As tarefas arquivadas dele continuam em Arquivadas, e o quadro pode ser desarquivado por lá.`}
          onConfirm={async () => {
            const id = board.data!.id;
            const name = board.data!.name;
            const r = await post(`/boards/${id}/archive`);
            toast(`Quadro “${name}” arquivado.`, 'ok', {
              label: 'Desfazer',
              onClick: () => post(`/boards/${id}/unarchive`, { back: 'same' }).then(() => { select(id); return qc.invalidateQueries(); }, (e) => toast((e as Error).message, 'error')),
            });
            return r;
          }} />
      )}
      {dialog === 'workspace' && <WorkspaceDialog current={me.prefs.workspaceBg} onClose={() => setDialog(null)} />}
    </div>
  );
}

function ColorDialog({ board, onClose }: { board: Board; onClose: () => void }) {
  const { run, error } = useAction();
  const pick = async (color: string | null) => {
    if ((await run(() => patch(`/boards/${board.id}`, { color }))) !== undefined) onClose();
  };
  return (
    <Dialog title="Cor do quadro" onClose={onClose}>
      <p className="hint" style={{ margin: 0 }}>A cor fica no quadro “{board.name}” e aparece em qualquer computador.</p>
      <div className="swatches" role="radiogroup" aria-label="Cor do quadro">
        <button role="radio" aria-checked={!board.color} className="sw-opt" onClick={() => pick(null)}>
          <span className="swatch big none" aria-hidden="true" />Padrão
        </button>
        {BOARD_COLORS.map((c) => (
          <button key={c.id} role="radio" aria-checked={board.color === c.id} className="sw-opt" onClick={() => pick(c.id)}>
            <span className={`swatch big bc-${c.id}`} aria-hidden="true" />{c.label}
          </button>
        ))}
      </div>
      <ErrorText error={error} />
    </Dialog>
  );
}

function WorkspaceDialog({ current, onClose }: { current: string | null; onClose: () => void }) {
  const { run, error } = useAction();
  const pick = async (workspaceBg: string | null) => {
    if ((await run(() => patch('/me/prefs', { workspaceBg }))) !== undefined) onClose();
  };
  return (
    <Dialog title="Fundo da área de trabalho" onClose={onClose}>
      <p className="hint" style={{ margin: 0 }}>Vale para todas as telas e fica guardado na sua conta (aparece em qualquer computador). No tema escuro, cada cor tem uma versão escura.</p>
      <div className="swatches" role="radiogroup" aria-label="Fundo da área de trabalho">
        <button role="radio" aria-checked={!current} className="sw-opt" onClick={() => pick(null)}>
          <span className="swatch big none" aria-hidden="true" />Padrão (branco)
        </button>
        {WORKSPACE_COLORS.map((c) => (
          <button key={c.id} role="radio" aria-checked={current === c.id} className="sw-opt" onClick={() => pick(c.id)}>
            <span className={`swatch big ws-${c.id}`} style={{ background: 'var(--ws)' }} aria-hidden="true" />{c.label}
          </button>
        ))}
      </div>
      <ErrorText error={error} />
    </Dialog>
  );
}

const SORTS: { by: 'title' | 'created' | 'due'; label: string; done: string }[] = [
  { by: 'title', label: 'Ordenar por nome (A–Z)', done: 'por nome' },
  { by: 'created', label: 'Ordenar por data de criação', done: 'por data de criação' },
  { by: 'due', label: 'Ordenar por prazo', done: 'por prazo' },
];

type DropAt = { listId: string; beforeId: string | null } | null;

/**
 * Item 47: avisa quando uma tarefa some do quadro por causa do filtro ligado: ao ser concluída num filtro de abertas,
 * ou ao ser criada sem atender ao filtro. Só compara quando a resposta do filtro é mais nova que a do quadro.
 */
function useHiddenNotice(board: { data?: Board; dataUpdatedAt: number }, match: { data?: { ids: string[] }; dataUpdatedAt: number; isFetching: boolean }, matchIds: Set<string> | null) {
  const toast = useToast();
  const last = useRef<{ boardId: string; ids: Set<string>; visible: Set<string> } | null>(null);
  useEffect(() => {
    const b = board.data;
    if (!b || !matchIds) { last.current = null; return; }
    if (match.isFetching || match.dataUpdatedAt < board.dataUpdatedAt) return;
    const ids = new Set(b.cards.map((c) => c.id));
    const visible = new Set(b.cards.filter((c) => matchIds.has(c.id)).map((c) => c.id));
    const prev = last.current;
    last.current = { boardId: b.id, ids, visible };
    if (!prev || prev.boardId !== b.id) return;
    const gone = b.cards.filter((c) => !visible.has(c.id) && (prev.visible.has(c.id) || !prev.ids.has(c.id)));
    if (gone.length === 1) toast(`A tarefa “${gone[0].title}” não aparece agora: ela não atende ao filtro ligado.`);
    else if (gone.length > 1) toast(`${gone.length} tarefas não aparecem agora: elas não atendem ao filtro ligado.`);
  }, [board.data, board.dataUpdatedAt, match.data, match.dataUpdatedAt, match.isFetching, matchIds, toast]);
}

function Kanban({ board, today, zoom, match, wide, onExpand, onNewList }: {
  board: Board; today: string; zoom: number; match: Set<string> | null; wide: boolean; onExpand: (listId: string) => void; onNewList: () => void;
}) {
  const { run, error } = useAction();
  const qc = useQueryClient();
  const toast = useToast();
  // Item 128: a tarefa de hoje com hora fica atrasada quando a hora passa; redesenha o quadro a cada minuto.
  useMinuteTick();
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropAt, setDropAt] = useState<DropAt>(null);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [archiving, setArchiving] = useState<{ id: string; name: string } | null>(null);
  const [limiting, setLimiting] = useState<{ id: string; name: string; limit: number | null } | null>(null);
  const [coloring, setColoring] = useState<{ id: string; name: string; color: string | null } | null>(null);
  /** Item 85: recolher ou abrir a fase; já aparece assim na tela e fica gravado na conta. */
  const setCollapsed = (id: string, collapsed: boolean) => {
    qc.setQueryData<Board>(['board', board.id], (old) => old && { ...old, lists: old.lists.map((l) => (l.id === id ? { ...l, collapsed } : l)) });
    run(() => patch(`/lists/${id}`, { collapsed }));
  };
  // Item 78: a fase se arrasta pelo cabeçalho; a linha azul vertical mostra onde ela vai entrar.
  const [dragList, setDragList] = useState<string | null>(null);
  const [listDrop, setListDrop] = useState<{ id: string; after: boolean } | null>(null);

  const allOf = (listId: string) => board.cards.filter((c) => c.listId === listId);
  // Com filtro ligado, os cartões que não atendem a ele ficam escondidos; as fases continuam todas no lugar.
  const cardsOf = (listId: string) => allOf(listId).filter((c) => !match || match.has(c.id)).sort((a, b) => a.position - b.position);

  /** Item 10: decide se a tarefa entra antes ou depois do cartão, pela metade em que o mouse está. */
  const overCard = (e: DragEvent, listId: string, cardId: string) => {
    if (!dragId) return;
    e.preventDefault();
    e.stopPropagation();
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const list = cardsOf(listId);
    const i = list.findIndex((c) => c.id === cardId);
    const beforeId = e.clientY < rect.top + rect.height / 2 ? cardId : list[i + 1]?.id ?? null;
    if (dropAt?.listId !== listId || dropAt.beforeId !== beforeId) setDropAt({ listId, beforeId });
  };

  const drop = (e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (dragList) { dropList(); return; }
    const id = dragId ?? e.dataTransfer.getData('text/plain');
    const target = dropAt;
    setDragId(null);
    setDropAt(null);
    if (!id || !target) return;
    const list = cardsOf(target.listId).filter((c) => c.id !== id);
    const idx = target.beforeId ? list.findIndex((c) => c.id === target.beforeId) : -1;
    const position = idx === -1
      ? (list[list.length - 1]?.position ?? 0) + 1
      : idx === 0 ? list[0].position - 1 : (list[idx - 1].position + list[idx].position) / 2;
    const current = board.cards.find((c) => c.id === id);
    const unchanged = current && current.listId === target.listId &&
      cardsOf(target.listId).findIndex((c) => c.id === id) === (idx === -1 ? cardsOf(target.listId).length - 1 : idx);
    if (unchanged) return;
    // Item 54: o cartão já fica onde foi solto; se o servidor recusar, volta para o lugar de antes.
    run(() => post(`/cards/${id}/move`, { listId: target.listId, position }), undefined,
      { optimistic: () => changeCard(qc, id, { listId: target.listId, position }), scope: 'card' });
  };

  /** Item 78: grava a nova ordem da fase; ela já aparece no lugar novo antes da resposta do servidor. */
  const placeList = (id: string, beforeId: string | null) => {
    const list = board.lists.filter((l) => l.id !== id);
    const idx = beforeId ? list.findIndex((l) => l.id === beforeId) : -1;
    const position = idx === -1
      ? (list[list.length - 1]?.position ?? 0) + 1
      : idx === 0 ? list[0].position - 1 : (list[idx - 1].position + list[idx].position) / 2;
    const current = board.lists.find((l) => l.id === id);
    if (!current) return;
    const order = [...list.slice(0, idx === -1 ? list.length : idx), { ...current, position }, ...(idx === -1 ? [] : list.slice(idx))];
    if (order.map((l) => l.id).join() === board.lists.map((l) => l.id).join()) return;
    qc.setQueryData<Board>(['board', board.id], (old) => old && { ...old, lists: order });
    run(() => patch(`/lists/${id}`, { position }));
  };
  const moveList = (index: number, dir: -1 | 1) => {
    const lists = board.lists;
    if (dir === -1 && index > 0) placeList(lists[index].id, lists[index - 1].id);
    if (dir === 1 && index < lists.length - 1) placeList(lists[index].id, lists[index + 2]?.id ?? null);
  };
  const dropList = () => {
    const id = dragList;
    const target = listDrop;
    setDragList(null);
    setListDrop(null);
    if (!id || !target) return;
    const i = board.lists.findIndex((l) => l.id === target.id);
    placeList(id, target.after ? board.lists[i + 1]?.id ?? null : target.id);
  };

  /** Item 23: arquiva as concluídas da fase, com “Desfazer” no aviso. */
  const archiveDone = async (listId: string, name: string) => {
    const r = await run(() => post<{ archived: number; ids: string[] }>(`/lists/${listId}/archive-done`));
    if (!r) return;
    if (!r.archived) { toast('Nenhuma tarefa concluída para arquivar nesta fase.'); return; }
    toast(`${r.archived === 1 ? '1 tarefa concluída arquivada' : `${r.archived} tarefas concluídas arquivadas`} em “${name}”.`, 'ok', {
      label: 'Desfazer',
      onClick: () => run(async () => { for (const id of r.ids) await post(`/cards/${id}/unarchive`); }, r.archived === 1 ? 'Tarefa de volta ao quadro.' : 'Tarefas de volta ao quadro.'),
    });
  };

  const line = <div className="drop-line" aria-hidden="true" />;
  const area = useFitHeight(wide);

  return (
    <div ref={area} className={`board-area${board.color ? ` colored bc-${board.color}` : ''}${wide ? ' fit' : ''}`}>
      <ErrorText error={error} />
      <div className="kanban" style={{ '--zoom': zoom / 100 } as CSSProperties}>
        {board.lists.map((l, i) => {
          const cards = cardsOf(l.id);
          const all = allOf(l.id);
          const here = dropAt?.listId === l.id;
          const listMark = listDrop?.id === l.id && dragList !== l.id ? (listDrop.after ? ' drop-after' : ' drop-before') : '';
          const over = l.cardLimit !== null && all.length > l.cardLimit;
          const countTip = [match ? 'Tarefas que atendem ao filtro, do total da fase' : '', over ? `Acima do limite de ${l.cardLimit} tarefas` : l.cardLimit !== null ? `Limite: ${l.cardLimit} tarefas` : ''].filter(Boolean).join('. ') || undefined;
          // Item 85: fase recolhida vira uma faixa estreita com o nome e o contador (só no computador).
          if (wide && l.collapsed) {
            return (
              <section key={l.id} className={`col folded${listMark}`} aria-label={`${l.name} (recolhida)`} data-color={l.color ?? undefined}
                onDragOver={(e) => {
                  if (!dragList) return;
                  e.preventDefault();
                  const r = e.currentTarget.getBoundingClientRect();
                  const after = e.clientX > r.left + r.width / 2;
                  if (listDrop?.id !== l.id || listDrop.after !== after) setListDrop({ id: l.id, after });
                }}
                onDrop={(e) => { if (dragList) { e.preventDefault(); dropList(); } }}>
                <button className={`fold-open${l.color ? ` phase-tone bc-${l.color}` : ''}`} onClick={() => setCollapsed(l.id, false)} title={`Abrir a fase “${l.name}”`} aria-label={`Abrir a fase ${l.name}`}>
                  <Icon name="chevR" />
                  <span className={`n${over ? ' over' : ''}`} title={countTip}>{match ? `${cards.length} de ${all.length}` : all.length}</span>
                  <span className="fold-name">{l.name}</span>
                </button>
              </section>
            );
          }
          return (
            <section key={l.id} className={`col${here ? ' over' : ''}${dragList === l.id ? ' dragging' : ''}${listMark}`} aria-label={l.name} data-color={l.color ?? undefined}
              onDragOver={(e) => {
                if (dragList) {
                  e.preventDefault();
                  const r = e.currentTarget.getBoundingClientRect();
                  const after = e.clientX > r.left + r.width / 2;
                  if (listDrop?.id !== l.id || listDrop.after !== after) setListDrop({ id: l.id, after });
                  return;
                }
                if (!dragId) return;
                e.preventDefault();
                // No vão entre dois cartões, mantém a linha onde está; abaixo do último, vai para o fim.
                if (here && cards.length && (e.target as HTMLElement).closest('.col-list')) {
                  const last = (e.currentTarget.querySelector('.col-list .kc:last-of-type') as HTMLElement | null)?.getBoundingClientRect();
                  if (!last || e.clientY < last.bottom) return;
                }
                if (!here || dropAt?.beforeId !== null) setDropAt({ listId: l.id, beforeId: null });
              }}
              onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node) && here) setDropAt(null); }}
              onDrop={drop}>
              {/* Item 87: a cor da fase pinta a faixa do topo (nome, contador e menu); o resto da fase continua claro. */}
              <div className={`col-h${l.color ? ` phase-tone bc-${l.color}` : ''}`} draggable={board.lists.length > 1} title={board.lists.length > 1 ? 'Arraste para mudar a ordem das fases' : undefined}
                onDragStart={(e) => { if (e.target !== e.currentTarget) return; setDragList(l.id); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', l.id); }}
                onDragEnd={() => { setDragList(null); setListDrop(null); }}>
                <b title={wide ? `${l.name} (clique duas vezes para expandir)` : l.name} onDoubleClick={wide ? () => onExpand(l.id) : undefined}>{l.name}</b>
                <span className={`n${over ? ' over' : ''}`} title={countTip}>{match ? `${cards.length} de ${all.length}` : cards.length}</span>
                {wide && (
                  <button className="b ghost icon sm col-x" onClick={() => onExpand(l.id)} aria-label={`Expandir a fase ${l.name}`} title="Expandir a fase (lista em tela cheia)">
                    <Icon name="expand" />
                  </button>
                )}
                <Menu label={`Opções da fase ${l.name}`} items={[
                  ...(wide ? [
                    { label: 'Expandir fase', onClick: () => onExpand(l.id) },
                    { label: 'Recolher fase', onClick: () => setCollapsed(l.id, true) },
                  ] : []),
                  ...SORTS.map((s, k) => ({ label: s.label, separator: wide && k === 0, onClick: () => run(() => post(`/lists/${l.id}/sort`, { by: s.by }), `Fase “${l.name}” ordenada ${s.done}.`), disabled: all.length < 2 })),
                  { label: 'Arquivar as concluídas', onClick: () => archiveDone(l.id, l.name), disabled: !all.some(archivable) },
                  { label: 'Renomear fase', onClick: () => setRenaming({ id: l.id, name: l.name }) },
                  { label: 'Cor da fase…', onClick: () => setColoring({ id: l.id, name: l.name, color: l.color }) },
                  { label: l.cardLimit !== null ? `Limite de tarefas (${l.cardLimit})…` : 'Limite de tarefas…', onClick: () => setLimiting({ id: l.id, name: l.name, limit: l.cardLimit }) },
                  { label: 'Mover fase para a esquerda', onClick: () => moveList(i, -1), disabled: i === 0 },
                  { label: 'Mover fase para a direita', onClick: () => moveList(i, 1), disabled: i === board.lists.length - 1 },
                  { label: all.length ? 'Arquivar fase (mova as tarefas antes)' : 'Arquivar fase', onClick: () => all.length ? toast('Mova as tarefas desta fase antes de arquivá-la.', 'error') : setArchiving({ id: l.id, name: l.name }), danger: true },
                ]} />
              </div>
              <div className="col-list">
                {cards.map((c) => (
                  <Fragment key={c.id}>
                    {here && dropAt?.beforeId === c.id && line}
                    <Tile card={c} today={today} dragging={dragId === c.id}
                      onDragStart={(e) => { setDragId(c.id); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', c.id); }}
                      onDragEnd={() => { setDragId(null); setDropAt(null); }}
                      onDragOver={(e) => overCard(e, l.id, c.id)}
                      onDrop={drop} />
                  </Fragment>
                ))}
                {here && dropAt?.beforeId === null && line}
              </div>
              <AddCard listId={l.id} first={i === 0} />
            </section>
          );
        })}
        <div className="add-col">
          <button className="add-card" style={{ margin: 0 }} onClick={onNewList}><Icon name="plus" />Nova fase</button>
        </div>
      </div>
      {/* Item 86: no computador a dica virou o ícone ? ao lado do zoom, para o quadro ganhar a altura toda. */}
      {!wide && <p className="hint">Arraste as tarefas para mudar a ordem ou a fase, o nome da fase para mudar a ordem das fases e as abas para mudar a ordem dos quadros; a linha azul mostra onde vai entrar. No celular, abra a tarefa e use “Mover para”.</p>}

      {renaming && (
        <NameDialog title="Renomear fase" label="Nome da fase" confirm="Salvar" initial={renaming.name} onClose={() => setRenaming(null)}
          onSave={(name) => patch(`/lists/${renaming.id}`, { name })} />
      )}
      {limiting && <LimitDialog list={limiting} onClose={() => setLimiting(null)} />}
      {coloring && <ListColorDialog list={coloring} onClose={() => setColoring(null)} />}
      {archiving && (
        <ConfirmDialog title="Arquivar fase" confirm="Arquivar" danger text={`Arquivar a fase “${archiving.name}”? Ela está vazia e deixa de aparecer no quadro.`}
          onConfirm={() => post(`/lists/${archiving.id}/archive`)} onClose={() => setArchiving(null)} />
      )}
    </div>
  );
}

/** Dica do quadro (item 86: no computador fica num ícone ?, no celular continua embaixo do quadro). */
const BOARD_TIP = 'Arraste as tarefas para mudar a ordem ou a fase, o nome da fase para mudar a ordem das fases e as abas para mudar a ordem dos quadros; a linha azul mostra onde vai entrar. Para ir para os lados: barra no rodapé do quadro ou Shift + rodinha do mouse.';

/**
 * Item 86: no computador, o quadro ocupa exatamente a altura que sobra na janela, para a barra de rolagem
 * lateral ficar sempre no rodapé da tela. Antes a altura vinha de uma folga fixa (100dvh - 11rem) e, quando a
 * parte de cima ocupava mais que isso, a barra caía abaixo da janela. Grava a altura em --fit (px).
 */
function useFitHeight(on: boolean) {
  const ref = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!on) { el.style.removeProperty('--fit'); return; }
    let last = '';
    const measure = () => {
      const cs = getComputedStyle(el);
      const top = el.getBoundingClientRect().top + window.scrollY;
      const pad = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
      const v = `${Math.max(240, Math.floor(window.innerHeight - top - pad - FIT_GAP))}px`;
      if (v !== last) { last = v; el.style.setProperty('--fit', v); }
    };
    measure();
    window.addEventListener('resize', measure);
    // O que fica acima do quadro (filtro ligado, aviso de erro, abas que quebram linha) muda a altura que sobra.
    const ro = new ResizeObserver(measure);
    const main = el.closest('main');
    if (main) ro.observe(main);
    ro.observe(document.documentElement);
    return () => { window.removeEventListener('resize', measure); ro.disconnect(); };
  });
  return ref;
}
/** Espaço livre entre o quadro e o pé da janela, em px. */
const FIT_GAP = 12;

/** Item 87: cor da fase. Pinta só a faixa do topo, com os tons firmes das tarefas (texto sempre legível). */
function ListColorDialog({ list, onClose }: { list: { id: string; name: string; color: string | null }; onClose: () => void }) {
  const { run, error } = useAction();
  const pick = async (color: string | null) => {
    const label = BOARD_COLORS.find((c) => c.id === color)?.label.toLowerCase();
    if ((await run(() => patch(`/lists/${list.id}`, { color }), color ? `Fase “${list.name}” agora é ${label}.` : `A fase “${list.name}” ficou sem cor.`)) !== undefined) onClose();
  };
  return (
    <Dialog title="Cor da fase" onClose={onClose}>
      <p className="hint" style={{ margin: 0 }}>A cor pinta a faixa do topo da fase “{list.name}” e aparece em qualquer computador.</p>
      <div className="swatches" role="radiogroup" aria-label="Cor da fase">
        <button role="radio" aria-checked={!list.color} className="sw-opt" onClick={() => pick(null)}>
          <span className="swatch big none" aria-hidden="true" />Sem cor
        </button>
        {BOARD_COLORS.map((c) => (
          <button key={c.id} role="radio" aria-checked={list.color === c.id} className="sw-opt" onClick={() => pick(c.id)}>
            <span className={`swatch big phase-tone bc-${c.id}`} aria-hidden="true" />{c.label}
          </button>
        ))}
      </div>
      <ErrorText error={error} />
    </Dialog>
  );
}

/** Item 85: limite de tarefas da fase. Acima dele, o contador fica laranja (é só um alerta; nada é bloqueado). */
function LimitDialog({ list, onClose }: { list: { id: string; name: string; limit: number | null }; onClose: () => void }) {
  const { run, busy, error } = useAction();
  const [v, setV] = useState(list.limit ? String(list.limit) : '');
  const saveIt = async (cardLimit: number | null) => {
    if ((await run(() => patch(`/lists/${list.id}`, { cardLimit }), cardLimit ? `Limite da fase “${list.name}”: ${cardLimit} tarefas.` : `A fase “${list.name}” ficou sem limite.`)) !== undefined) onClose();
  };
  const n = Math.round(Number(v));
  const ok = v.trim() !== '' && Number.isFinite(n) && n >= 1 && n <= 9999;
  return (
    <Dialog title="Limite de tarefas" onClose={onClose} footer={<>
      {list.limit !== null && <button className="b" disabled={busy} onClick={() => saveIt(null)}>Tirar o limite</button>}
      <span className="grow" />
      <button className="b" onClick={onClose}>Cancelar</button>
      <button className="b pri" form="dlg" disabled={busy || !ok}>Salvar</button>
    </>}>
      <form id="dlg" onSubmit={(e: FormEvent) => { e.preventDefault(); if (ok) saveIt(n); }}>
        <p className="hint" style={{ marginTop: 0 }}>Quando a fase “{list.name}” passar deste número de tarefas, o contador dela fica laranja, como alerta de acúmulo. Nada é bloqueado.</p>
        <label className="field">
          <span className="label">No máximo</span>
          <input className="input" type="number" min={1} max={9999} value={v} autoFocus onChange={(e) => setV(e.target.value)} />
        </label>
      </form>
      <ErrorText error={error} />
    </Dialog>
  );
}

function Tile({ card, today, dragging, onDragStart, onDragEnd, onDragOver, onDrop }: {
  card: Card; today: string; dragging: boolean;
  onDragStart: (e: DragEvent) => void; onDragEnd: () => void; onDragOver: (e: DragEvent) => void; onDrop: (e: DragEvent) => void;
}) {
  const { run } = useAction();
  const qc = useQueryClient();
  const d = card.delegation;
  const done = !!card.completedAt;
  const pending = isPending(card);
  const canToggle = !pending && (!d || d.status === 'IN_PROGRESS' || d.status === 'AWAITING_ACK');
  const toggle = () =>
    run(() => post(`/cards/${card.id}/${done ? 'uncomplete' : 'complete'}`),
      done ? 'Conclusão desfeita.' : d ? `Concluída. ${firstName(d.delegatorName)} foi avisado(a) para dar o ciente.` : card.repeat ? 'Tarefa concluída. A próxima repetição já está no quadro.' : 'Tarefa concluída.',
      { optimistic: () => changeCard(qc, card.id, { completedAt: done ? null : new Date().toISOString() }), scope: 'card' });
  const showStatus = d && (d.status === 'AWAITING_ACK' || d.reopened);
  const toast = useToast();
  const archive = async () => {
    if ((await run(() => post(`/cards/${card.id}/archive`), undefined, { optimistic: () => changeCard(qc, card.id, null), scope: 'card' })) === undefined) return;
    toast('Tarefa arquivada.', 'ok', { label: 'Desfazer', onClick: () => run(() => post(`/cards/${card.id}/unarchive`), 'Tarefa de volta ao quadro.') });
  };
  const self = useRef<HTMLElement>(null);
  const meta = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState<DOMRect | null>(null);
  const menuBtn = useRef<HTMLButtonElement>(null);
  const peek = usePeek(self, pending || dragging || !!menu);
  // Item 126: o copiar fica no fim do título e aparece só com o mouse sobre a tarefa ou sobre o balão.
  const [hot, setHot] = useState(false);
  const showCopy = !pending && !dragging && (hot || !!peek.rect);
  const [copyAt, setCopyAt] = useState<{ left: number; top: number } | null>(null);
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef<number>();
  useEffect(() => () => window.clearTimeout(copiedTimer.current), []);
  useLayoutEffect(() => {
    if (showCopy && titleRef.current && self.current) setCopyAt(endOfTitle(titleRef.current, self.current));
  }, [showCopy, card.title]);
  const copyTitle = async () => {
    if (!(await copyText(card.title))) return;
    setCopied(true);
    window.clearTimeout(copiedTimer.current);
    copiedTimer.current = window.setTimeout(() => setCopied(false), 2000);
  };
  useFitMeta(meta, [card]);
  const child = card.child && card.child.status !== 'CANCELED' ? card.child : null;
  return (
    <article ref={self} data-id={pending ? undefined : card.id} aria-busy={pending || undefined}
      className={`kc${done ? ' done' : ''}${dragging ? ' dragging' : ''}${pending ? ' pending' : ''}${card.color ? ` painted bc-${card.color}` : ''}${dueTone(card, today)}`} draggable={!pending}
      onDragStart={(e) => { peek.close(); setHot(false); setDragActive(true); onDragStart(e); }} onDragEnd={() => { setHot(false); setDragActive(false); onDragEnd(); }}
      onDragOver={onDragOver} onDrop={onDrop} {...peek.handlers}
      onMouseEnter={() => { setHot(true); peek.handlers.onMouseEnter(); }}
      onMouseLeave={(e) => { setHot(false); peek.handlers.onMouseLeave(e); }}
      onFocus={() => setHot(true)} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setHot(false); }}>
      <button className={`ck${done ? ' on' : ''}`} onClick={toggle} disabled={!canToggle} aria-label={done ? `Desfazer conclusão de ${card.title}` : `Concluir ${card.title}`}>
        {done && <Icon name="check" />}
      </button>
      {/* Item 61: o título inteiro aparece no balão (CardPeek), por isso o cartão não usa mais a dica comum do navegador. */}
      <button ref={titleRef} className="t" onClick={() => go(`/tarefa/${card.id}`)} disabled={pending}>{card.title}</button>
      {showCopy && copyAt && (
        <button type="button" className={`kc-copy${copied ? ' on' : ''}`} style={copyAt} onMouseDown={(e) => e.stopPropagation()}
          onClick={copyTitle} aria-label={`Copiar o título de ${card.title}`} title={copied ? 'Copiado' : 'Copiar o título'} draggable={false}>
          <Icon name={copied ? 'check' : 'copy'} />
        </button>
      )}
      {/* Item 127: menu ⋯ no canto do cartão, para trocar a cor sem abrir a tarefa. */}
      {!pending && (
        <button ref={menuBtn} type="button" className={`kc-menu${menu ? ' open' : ''}`} aria-label={`Mais ações de ${card.title}`} aria-haspopup="true" aria-expanded={!!menu}
          onMouseDown={(e) => e.stopPropagation()} draggable={false}
          onClick={(e) => { peek.close(); setMenu(menu ? null : e.currentTarget.getBoundingClientRect()); }}>
          <Icon name="dots" />
        </button>
      )}
      {menu && <CardMenu card={card} at={menu} anchor={menuBtn} onClose={() => setMenu(null)} />}
      {/* Item 60: uma linha só. Primeiro o que importa (número, prazo, De/Para, situação); as opcionais (data-opt) saem se não couberem. */}
      <div className="meta" ref={meta}>
        <span className="code">{pending ? 'criando…' : cardNo(card.num)}</span>
        <Due date={card.dueDate} time={card.dueTime} done={done} today={today} />
        {/* Opção A do ícone de delegada: etiqueta com o nome (roxa = recebida de alguém; verde-azulada = você delegou). */}
        {/* U10 da revisão geral: recebida e delegada de novo mostra só o “Para”, que é o que você acompanha; o “De” fica no balão. */}
        {d && !child && <span className="dtag from" title={`Delegada por ${d.delegatorName}`}><Icon name="into" /><span className="nm">De {firstName(d.delegatorName)}</span></span>}
        {/* Item 120: devolvida não está mais com a pessoa; a etiqueta mostra isso (laranja), em vez de “Para …”. */}
        {child && child.status === 'DECLINED' && <span className="dtag back" title={`Devolvida por ${child.ownerName}: precisa da sua ação (Redelegar, Retomar ou Cancelar)`}><Icon name="undo" /><span className="nm">Devolvida por {firstName(child.ownerName)}</span></span>}
        {/* Item 129: com ciente dado, a tarefa não está mais com a pessoa; a etiqueta "Para" sai. */}
        {child && !['DECLINED', 'ACKED'].includes(child.status) && <span className="dtag to" title={`Delegada para ${child.ownerName}`}><Icon name="out" /><span className="nm">Para {firstName(child.ownerName)}</span></span>}
        {showStatus && <CardStatusIcon card={card} />}
        {card.checklist.total > 0 && <span className="cl" data-opt={`Checklist ${card.checklist.done}/${card.checklist.total}`} title="Checklist"><Icon name="checks" />{card.checklist.done}/{card.checklist.total}</span>}
        {card.repeat && <span className="opt" data-opt="Repete"><TipIcon name="repeat" tip={`Repete: ${repeatLabel(card.repeat).toLowerCase()}`} /></span>}
        {card.isPrivate && <span className="opt" data-opt="Privada"><TipIcon name="lock" tip="Privada: nenhum superior vê" /></span>}
        {d?.noPass && <span className="opt" data-opt="Não pode ser redelegada"><TipIcon name="self" tip={`Não pode ser redelegada: ${firstName(d.delegatorName)} pediu que você mesmo faça`} /></span>}
        {child?.noPass && child.status !== 'ACKED' && <span className="opt" data-opt="Não pode ser redelegada"><TipIcon name="self" tip={`Não pode ser redelegada por ${firstName(child.ownerName)}`} /></span>}
        <span className="more" style={{ display: 'none' }} tabIndex={0} />
        {archivable(card) && (
          <button className="arch" onClick={archive} aria-label={`Arquivar ${card.title}`} data-tip="Arquivar">
            <Icon name="archive" />
          </button>
        )}
      </div>
      {peek.rect && <CardPeek card={card} rect={peek.rect} today={today} box={peek.box} />}
    </article>
  );
}

/**
 * Item 126: onde fica o fim do título (última linha visível), em relação ao cartão. Se o título for cortado em 2 linhas,
 * fica no fim da 2ª linha. Na 1ª linha, não encosta no ⋯ do canto.
 */
const COPY_W = 20;
const MENU_W = 26;
function endOfTitle(t: HTMLElement, kc: HTMLElement): { left: number; top: number } {
  const k = kc.getBoundingClientRect();
  const tb = t.getBoundingClientRect();
  // O quadro pode ter zoom (CSS zoom): as medidas da tela vêm ampliadas; a posição dentro do cartão, não.
  const z = kc.offsetWidth ? k.width / kc.offsetWidth : 1;
  const range = document.createRange();
  range.selectNodeContents(t);
  const rects = [...range.getClientRects()].filter((r) => r.width > 0 && r.bottom <= tb.bottom + 1);
  range.detach?.();
  const last = rects[rects.length - 1];
  const lineH = last ? last.height : tb.height;
  const top = ((last ? last.top : tb.top) - k.top + lineH / 2) / z - COPY_W / 2 - 2;
  const firstLine = !last || last.top - tb.top < lineH / 2;
  const max = kc.offsetWidth - COPY_W - (firstLine ? MENU_W + 4 : 4) - 2;
  const left = Math.min(max, ((last ? last.right : tb.left) - k.left) / z + 3) - 2; // -2: a borda do cartão
  return { left: Math.max(0, left), top: Math.max(0, top) };
}

/** Item 127: menu do ⋯ do cartão. Por enquanto só a cor (vermelho fica de fora: é do destaque de atrasada). */
function CardMenu({ card, at, anchor, onClose }: { card: Card; at: DOMRect; anchor: RefObject<HTMLElement>; onClose: () => void }) {
  const { run } = useAction();
  const qc = useQueryClient();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Clicar no próprio ⋯ fecha pelo clique dele (senão fecharia aqui e abriria de novo).
    const out = (e: MouseEvent) => { const t = e.target as Node; if (!box.current?.contains(t) && !anchor.current?.contains(t)) onClose(); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    document.addEventListener('mousedown', out, true);
    document.addEventListener('keydown', esc, true);
    window.addEventListener('scroll', onClose, true);
    return () => { document.removeEventListener('mousedown', out, true); document.removeEventListener('keydown', esc, true); window.removeEventListener('scroll', onClose, true); };
  }, [onClose, anchor]);
  const pick = async (c: string | null) => {
    onClose();
    if (c !== card.color) await run(() => patch(`/cards/${card.id}`, { color: c }), c ? 'Cor do cartão alterada.' : 'Cartão sem cor.', { optimistic: () => changeCard(qc, card.id, { color: c }), scope: 'card' });
  };
  const W = 248;
  const left = Math.max(8, Math.min(at.right - W, window.innerWidth - W - 8));
  const top = at.bottom + 4;
  return createPortal(
    <div ref={box} className="kc-pop" role="dialog" aria-label={`Cor do cartão ${card.title}`} style={{ left, top, width: W }}
      onMouseDown={(e) => e.stopPropagation()}>
      <div className="h">Cor do cartão</div>
      <div className="kc-sw" role="radiogroup" aria-label="Cor do cartão">
        <button role="radio" aria-checked={!card.color} className="sw-opt" onClick={() => pick(null)}><span className="swatch big none" aria-hidden="true" />Sem cor</button>
        {CARD_COLORS.map((c) => (
          <button key={c.id} role="radio" aria-checked={card.color === c.id} className="sw-opt" onClick={() => pick(c.id)}>
            <span className={`swatch big card-tone bc-${c.id}`} aria-hidden="true" />{c.label}
          </button>
        ))}
      </div>
      <p className="hint">Vermelho com letra branca fica só para tarefa atrasada.</p>
    </div>,
    document.body,
  );
}

/** Item 23: só a tarefa própria concluída e sem delegação para baixo em aberto. A recebida por delegação é arquivada pelo ciente. */
function archivable(c: Card) {
  return !!c.completedAt && !c.delegation && !(c.child && ['PENDING_ACCEPT', 'IN_PROGRESS', 'AWAITING_ACK', 'DECLINED'].includes(c.child.status));
}

function AddCard({ listId, first }: { listId: string; first?: boolean }) {
  const [open, setOpen] = useState(false);
  const qc = useQueryClient();
  // Item 56: a tecla N abre a criação de tarefa na primeira fase do quadro.
  useEffect(() => {
    if (!first) return;
    const onNew = () => { takeNewTaskRequest(); setOpen(true); };
    window.addEventListener(NEW_TASK_EVENT, onNew);
    if (takeNewTaskRequest()) setOpen(true);
    return () => window.removeEventListener(NEW_TASK_EVENT, onNew);
  }, [first]);
  const [text, setText] = useState('');
  const [asking, setAsking] = useState<string[] | null>(null);
  const { run, busy, error, setError } = useAction();
  const toast = useToast();
  useEffect(() => { if (!open) { setText(''); setAsking(null); } }, [open]);
  // Item 67: o campo cresce com o texto e volta a uma linha quando o app o esvazia (depois de criar em lote).
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = 'auto';
    if (text) el.style.height = `${el.scrollHeight + 2}px`;
  }, [text, open]);

  // Item 83: depois de criar pela pergunta das várias linhas (lote ou “Criar 1 tarefa”), o campo sempre fecha.
  // O Enter de uma tarefa só (em submit) continua deixando o campo aberto para a próxima (item 54).
  const done = () => setOpen(false);
  const tooLong = (titles: string[]) => {
    const long = titles.find((t) => t.length > MAX_TITLE);
    if (long) setError(new Error(`Cada título pode ter até ${MAX_TITLE} caracteres. Encurte: “${long.slice(0, 40)}…”`));
    return !!long;
  };
  const createOne = async () => {
    const { title, description } = asSingle(text);
    if (tooLong([title])) { setAsking(null); return; }
    if (await run(() => post('/cards', { listId, title, description }))) done();
  };
  const createMany = async (titles: string[]) => {
    if (tooLong(titles)) { setAsking(null); return; }
    const r = await run(() => post<{ cards: { id: string }[] }>('/cards/batch', { listId, titles }));
    if (!r) return;
    done();
    const ids = r.cards.map((c) => c.id);
    toast(`${ids.length} tarefas criadas.`, 'ok', {
      label: 'Desfazer',
      onClick: () => run(() => post('/cards/undo-create', { ids }), 'Criação desfeita.'),
    });
  };
  const submit = (e?: FormEvent, close = false) => {
    e?.preventDefault();
    const lines = splitLines(text);
    if (!lines.length) { setOpen(false); return; }
    if (lines.length === 1) {
      if (tooLong(lines)) return;
      // Item 54: o cartão aparece na hora (como “criando…”) e o campo já fica livre para a próxima tarefa.
      const title = lines[0];
      setText('');
      if (close) setOpen(false);
      // Se o servidor recusar, o campo volta aberto com o título, para não perder o que foi digitado.
      void run(() => post('/cards', { listId, title }), undefined, { optimistic: () => addPendingCard(qc, listId, title), scope: 'card' })
        .then((r) => { if (!r) { setOpen(true); setText(title); } });
      return;
    }
    setAsking(lines);
  };
  // Item 77: clicar fora do campo cria a tarefa digitada e fecha o campo; vazio, só fecha.
  // Esc e “Cancelar” continuam descartando. Cliques numa janela (a pergunta das várias linhas) ou no aviso
  // flutuante (o Desfazer do lote) não contam.
  const form = useRef<HTMLFormElement>(null);
  const outside = useRef(submit);
  outside.current = submit;
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Element;
      if (form.current?.contains(target) || target.closest?.('.scrim, .toast')) return;
      outside.current(undefined, true);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  if (!open) return <button className="add-card" data-guia="adicionar-tarefa" onClick={() => setOpen(true)}><Icon name="plus" />Adicionar tarefa</button>;
  return (
    <form ref={form} className="add-form" onSubmit={submit}>
      <textarea ref={field} className="input add-text" autoFocus rows={1} value={text} placeholder="Título da tarefa" aria-label="Título da nova tarefa"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setOpen(false);
          else if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); }
        }} />
      <div style={{ display: 'flex', gap: 6 }}>
        <button className="b pri sm" type="submit" disabled={busy}>Adicionar</button>
        <button className="b ghost sm" type="button" onClick={() => setOpen(false)}>Cancelar</button>
      </div>
      <ErrorText error={error} />
      {asking && <ManyLinesDialog titles={asking} busy={busy} onOne={createOne} onMany={() => createMany(asking)} onClose={() => setAsking(null)} />}
    </form>
  );
}

/** Item 30: o texto tem várias linhas. Pergunta se vira uma tarefa só ou uma por linha. */
function ManyLinesDialog({ titles, busy, onOne, onMany, onClose }: { titles: string[]; busy: boolean; onOne: () => void; onMany: () => void; onClose: () => void }) {
  const n = titles.length;
  const over = n > MAX_BATCH;
  const many = useRef<HTMLButtonElement>(null);
  const one = useRef<HTMLButtonElement>(null);
  // Enter confirma a opção principal (o Dialog foca o primeiro botão; este efeito roda depois do dele).
  useEffect(() => { (over ? one : many).current?.focus(); }, [over]);
  return (
    <Dialog title={`O texto tem ${n} linhas`} onClose={onClose}
      footer={<>
        <button type="button" className="b" onClick={onClose}>Cancelar</button>
        <button ref={one} type="button" className="b" onClick={onOne} disabled={busy}>Criar 1 tarefa</button>
        <button ref={many} type="button" className="b pri" onClick={onMany} disabled={busy || over}>Criar {n} tarefas</button>
      </>}>
      <p style={{ marginTop: 0 }}>Quer criar <b>uma tarefa por linha</b> ou <b>uma tarefa só</b>, com a primeira linha como título e o resto na descrição?</p>
      {over && <p className="err">Dá para criar até {MAX_BATCH} tarefas de uma vez. Divida o texto ou crie uma tarefa só.</p>}
      <ol className="lines-preview" aria-label="Tarefas que serão criadas">
        {titles.map((t, i) => <li key={i}>{t}</li>)}
      </ol>
    </Dialog>
  );
}
