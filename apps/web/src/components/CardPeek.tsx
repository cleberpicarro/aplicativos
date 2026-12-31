import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { Card } from '../lib/api';
import { STATUS, daysBetween, delegationKey, fullDate, isLateDue, statusOf } from '../lib/format';
import { Icon } from './Icons';
import { Linked } from './Linked';

/* Item 61: parar o mouse 0,5 s sobre o cartão abre um balão com a tarefa completa (título, descrição,
   com quem está, prazo e checklist). Só no computador; mostra só o que o quadro já tem, sem esperar o servidor.
   Itens 70 e 71: o balão fica aberto enquanto o mouse vai do cartão até ele, e tem links clicáveis e um botão de copiar.
   Item 126: o balão fica aberto, sem limite de tempo, enquanto o mouse estiver no cartão, no balão ou na faixa entre os dois
   (com a altura do cartão). Saindo de tudo, fecha logo. */

const DELAY = 500;
const WIDTH = 320;
const GAP = 8;
/** Item 126: folga depois que o mouse sai da área do cartão + balão (para não piscar num tremido de mão). */
const GRACE = 150;
/** Folga em pixels em volta da área (bordas e o espaço de 8 px entre o cartão e o balão). */
const SLACK = 4;

type Box = { left: number; right: number; top: number; bottom: number };
const within = (r: Box, x: number, y: number) => x >= r.left - SLACK && x <= r.right + SLACK && y >= r.top - SLACK && y <= r.bottom + SLACK;

/** Item 126: o mouse está no cartão, no balão ou na faixa entre os dois (da altura do cartão)? */
export function inPeekZone(card: Box, peek: Box, x: number, y: number): boolean {
  const bridge = { left: Math.min(card.right, peek.right), right: Math.max(card.left, peek.left), top: card.top, bottom: card.bottom };
  return within(card, x, y) || within(peek, x, y) || within(bridge, x, y);
}

/** Enquanto um cartão é arrastado, nenhum balão abre (vale para todos os cartões). */
let dragActive = false;
export const setDragActive = (on: boolean) => { dragActive = on; };
// Balão que parava de aparecer até apertar F5: se o navegador perde o fim do arrasto (dragend), a marca ficava
// ligada para sempre. Durante um arrasto o navegador não manda movimentos do mouse; então, qualquer movimento,
// clique ou soltura depois dele quer dizer que o arrasto acabou.
if (typeof window !== 'undefined') {
  const reset = () => { dragActive = false; };
  for (const ev of ['mousemove', 'mousedown', 'mouseup', 'drop', 'dragend', 'blur']) window.addEventListener(ev, reset, { capture: true, passive: true });
}

const canHover = () => typeof window !== 'undefined' && !!window.matchMedia?.('(hover: hover) and (pointer: fine)').matches;

export function usePeek(ref: RefObject<HTMLElement>, disabled: boolean) {
  const [rect, setRect] = useState<DOMRect | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const timer = useRef<number>();
  const leave = useRef<number>();
  const unwatch = useRef<(() => void) | null>(null);
  const stopWatch = () => { unwatch.current?.(); unwatch.current = null; window.clearTimeout(leave.current); };
  const close = () => { window.clearTimeout(timer.current); stopWatch(); setRect(null); };
  const arm = () => {
    window.clearTimeout(timer.current);
    if (disabled || dragActive || !canHover()) return;
    timer.current = window.setTimeout(() => { if (!dragActive && ref.current) setRect(ref.current.getBoundingClientRect()); }, DELAY);
  };
  // Item 126: saiu do cartão (e do balão) com o balão aberto: segue o mouse; fora da área toda, fecha.
  const watch = (x: number, y: number) => {
    stopWatch();
    const inside = (px: number, py: number) => {
      const c = ref.current?.getBoundingClientRect();
      const b = box.current?.getBoundingClientRect();
      return !!c && !!b && inPeekZone(c, b, px, py);
    };
    const check = (px: number, py: number) => {
      window.clearTimeout(leave.current);
      if (!inside(px, py)) leave.current = window.setTimeout(close, GRACE);
    };
    const move = (e: MouseEvent) => check(e.clientX, e.clientY);
    // Mouse saiu da janela: fecha.
    const out = (e: MouseEvent) => { if (!e.relatedTarget) { window.clearTimeout(leave.current); leave.current = window.setTimeout(close, GRACE); } };
    document.addEventListener('mousemove', move, true);
    document.addEventListener('mouseout', out, true);
    unwatch.current = () => { document.removeEventListener('mousemove', move, true); document.removeEventListener('mouseout', out, true); };
    check(x, y);
  };
  useEffect(() => {
    if (!rect) return;
    // Rolar a fase ou a página, ou apertar uma tecla, fecha o balão.
    // Ctrl+C (ou Cmd+C) num texto selecionado no balão não fecha.
    const key = (e: KeyboardEvent) => { if (!e.ctrlKey && !e.metaKey) close(); };
    window.addEventListener('scroll', close, true);
    window.addEventListener('keydown', key, true);
    return () => { window.removeEventListener('scroll', close, true); window.removeEventListener('keydown', key, true); };
  }, [rect]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { window.clearTimeout(timer.current); stopWatch(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return {
    rect,
    box,
    close,
    handlers: {
      // O balão é filho do cartão no React: entrar nele conta como continuar no cartão.
      onMouseEnter: () => { stopWatch(); if (!rect) arm(); },
      // “Mouse parado”: cada movimento recomeça a contagem até o balão abrir.
      onMouseMove: () => { if (!rect) arm(); },
      onMouseLeave: (e: { clientX: number; clientY: number }) => {
        window.clearTimeout(timer.current);
        if (rect) watch(e.clientX, e.clientY);
      },
      onMouseDown: close,
    },
  };
}

function dueText(date: string, time: string | null, today: string, done: boolean) {
  const n = daysBetween(today, date);
  const at = time ? ` às ${time}` : '';
  if (done || n > 1) return `Prazo: ${fullDate(date)}${at}${!done && n > 1 ? ` (em ${n} dias)` : ''}`;
  if (n === 1) return `Prazo: amanhã${at} (${fullDate(date)})`;
  if (n === 0) return isLateDue({ dueDate: date, dueTime: time }, today) ? `Prazo: hoje${at}, atrasada` : `Prazo: hoje${at}`;
  return `Prazo: ${fullDate(date)}${at}, atrasada há ${-n} ${n === -1 ? 'dia' : 'dias'}`;
}

export function CardPeek({ card, rect, today, box }: { card: Card; rect: DOMRect; today: string; box: RefObject<HTMLDivElement> }) {
  const desc = useRef<HTMLParagraphElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const [cut, setCut] = useState(false);
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef<number>();
  useEffect(() => () => window.clearTimeout(copiedTimer.current), []);
  // Item 71: copia a descrição, ou o título se a tarefa não tiver descrição.
  const copy = async () => {
    const text = card.description.trim() ? card.description : card.title;
    if (!(await copyText(text))) return;
    setCopied(true);
    window.clearTimeout(copiedTimer.current);
    copiedTimer.current = window.setTimeout(() => setCopied(false), 2000);
  };
  useLayoutEffect(() => {
    const h = box.current?.offsetHeight ?? 0;
    let left = rect.right + GAP;
    if (left + WIDTH > window.innerWidth - GAP) left = rect.left - GAP - WIDTH;
    left = Math.max(GAP, left);
    const top = Math.max(GAP, Math.min(rect.top, window.innerHeight - h - GAP));
    setPos({ top, left });
    if (desc.current) setCut(desc.current.scrollHeight > desc.current.clientHeight + 1);
  }, [rect]);

  const d = card.delegation;
  const child = card.child && card.child.status !== 'CANCELED' ? card.child : null;
  const done = !!card.completedAt;
  const lines: { text: string; late?: boolean }[] = [];
  if (d) lines.push({ text: `Delegada por ${d.delegatorName} · ${STATUS[statusOf(card)].label}` });
  if (child) lines.push({ text: `Delegada para ${child.ownerName} · ${STATUS[delegationKey(child.status, child.reopened)].label}` });
  if (card.transferredFrom) lines.push({ text: `Transferida por ${card.transferredFrom.name}` });
  if (done && !d) lines.push({ text: 'Concluída' });
  if (card.dueDate) lines.push({ text: dueText(card.dueDate, card.dueTime, today, done), late: !done && isLateDue(card, today) });
  if (card.checklist.total > 0) lines.push({ text: `Checklist: ${card.checklist.done} de ${card.checklist.total} feitos` });
  if (card.isPrivate) lines.push({ text: 'Privada: nenhum superior vê' });

  return createPortal(
    // Clicar no balão (num link, no copiar ou para selecionar texto) não fecha o balão nem começa a arrastar o cartão.
    <div ref={box} className="peek" role="tooltip" onMouseDown={(e) => e.stopPropagation()}
      style={pos ? { top: pos.top, left: pos.left, width: WIDTH } : { top: -9999, left: -9999, width: WIDTH }}>
      <div className="peek-h">
        <b className="peek-t"><Linked text={card.title} /></b>
        <button type="button" className={`peek-copy${copied ? ' on' : ''}`} onClick={copy}
          aria-label={card.description.trim() ? 'Copiar a descrição' : 'Copiar o título'}>
          <Icon name={copied ? 'check' : 'copy'} />{copied && <span>Copiado</span>}
        </button>
      </div>
      {card.description.trim() && <p ref={desc} className="peek-d"><Linked text={card.description} /></p>}
      {cut && <p className="peek-more">Abra a tarefa para ver o resto.</p>}
      {lines.length > 0 && (
        <ul className="peek-l">
          {lines.map((l) => <li key={l.text} className={l.late ? 'late' : undefined}>{l.text}</li>)}
        </ul>
      )}
    </div>,
    document.body,
  );
}

/** Copia para a área de transferência; sem a API do navegador (página sem https), usa o jeito antigo. */
export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const t = document.createElement('textarea');
    t.value = text;
    t.style.cssText = 'position:fixed;top:-1000px;opacity:0';
    document.body.appendChild(t);
    t.select();
    const ok = document.execCommand('copy');
    t.remove();
    return ok;
  }
}

/* Item 60: a linha de marcas do cartão tem altura de uma linha só. As marcas opcionais (data-opt: checklist,
   privada, “não pode ser redelegada”) saem da direita para a esquerda até caber, e viram um “+N” discreto. */
export function useFitMeta(ref: RefObject<HTMLElement>, deps: unknown[]) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      const opts = [...el.querySelectorAll<HTMLElement>('[data-opt]')];
      const more = el.querySelector<HTMLElement>('.more');
      if (!more) return;
      // Mede com as etiquetas De/Para no tamanho cheio: elas só encolhem (com “…”) se nem as marcas importantes couberem.
      el.classList.add('measuring');
      el.classList.remove('tight');
      opts.forEach((o) => { o.style.display = ''; });
      more.style.display = 'none';
      const hidden: string[] = [];
      for (let i = opts.length - 1; i >= 0 && el.scrollWidth > el.clientWidth + 1; i--) {
        opts[i].style.display = 'none';
        hidden.unshift(opts[i].dataset.opt!);
        more.textContent = `+${hidden.length}`;
        more.style.display = '';
      }
      if (hidden.length) more.dataset.tip = hidden.join(' · ');
      if (el.scrollWidth > el.clientWidth + 1) el.classList.add('tight');
      el.classList.remove('measuring');
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
}
