import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ApiError, api, get } from '../lib/api';
import { go } from '../lib/router';
import { splitLinks } from '../lib/links';
import { Icon } from './Icons';
import { useToast } from './ui';

/**
 * Item 134: chat "Fale com o SyncTasks". Coluna à direita no computador e tela cheia no celular.
 * Pergunta por texto, voz (Falar) ou print (Anexar ou Ctrl+V). A conversa fica só nesta aba:
 * some ao recarregar a página ou em Nova conversa. O chat só lê e orienta; os botões embaixo da resposta
 * levam a uma tela, abrem uma tarefa ou fazem piscar o botão certo.
 */

type Action = { kind: 'go'; path: string; label: string } | { kind: 'show'; path: string | null; target: string; label: string };
interface Img { type: 'image/png' | 'image/jpeg'; data: string; url: string }
interface Msg { role: 'user' | 'assistant'; text: string; image?: Img; actions?: Action[]; error?: boolean }
interface State { enabled: boolean; configured?: boolean; used?: number; limit?: number }

/** Tempo máximo esperando a resposta. Depois disso o chat desiste e volta a aceitar perguntas (nada de "Pensando…" preso). */
const WAIT_MS = 60_000;
const MAX_SIDE = 1600;

/** Reduz o print (no máximo 1600 px no lado maior) e manda em JPEG, para a pergunta ser leve e barata. */
async function shrink(file: Blob): Promise<Img> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((ok, bad) => {
      const i = new Image();
      i.onload = () => ok(i);
      i.onerror = () => bad(new Error('Não consegui abrir esta imagem.'));
      i.src = url;
    });
    const k = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * k));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * k));
    const g = canvas.getContext('2d')!;
    g.fillStyle = '#fff';
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.drawImage(img, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
    return { type: 'image/jpeg', data: dataUrl.split(',')[1], url: dataUrl };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Texto da resposta: linhas, listas com "- ", **negrito** e links clicáveis. */
function Rich({ text }: { text: string }) {
  const inline = (s: string, key: string): ReactNode[] =>
    s.split(/(\*\*[^*]+\*\*)/g).map((part, i) => {
      if (/^\*\*[^*]+\*\*$/.test(part)) return <b key={`${key}b${i}`}>{part.slice(2, -2)}</b>;
      return splitLinks(part).map((p, j) => (p.href ? <a key={`${key}l${i}.${j}`} href={p.href} target="_blank" rel="noopener noreferrer">{p.text}</a> : <Fragment key={`${key}t${i}.${j}`}>{p.text}</Fragment>));
    });
  const blocks: ReactNode[] = [];
  let list: string[] = [];
  const flush = () => {
    if (list.length) blocks.push(<ul key={`u${blocks.length}`}>{list.map((l, i) => <li key={i}>{inline(l, `li${blocks.length}.${i}`)}</li>)}</ul>);
    list = [];
  };
  text.split('\n').forEach((line, i) => {
    const m = /^\s*(?:[-•*]|\d+[.)])\s+(.*)$/.exec(line);
    if (m) { list.push(m[1]); return; }
    flush();
    if (line.trim()) blocks.push(<p key={`p${i}`}>{inline(line.replace(/^#+\s*/, ''), `p${i}`)}</p>);
  });
  flush();
  return <>{blocks}</>;
}

/** Faz piscar o botão marcado com data-guia. No celular, botões do menu ficam atrás do ☰: pisca o ☰. */
function pulse(target: string): boolean {
  // Visível e por cima (não escondido atrás do chat ou de outra janela).
  const visible = (el: Element) => {
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return false;
    const x = Math.min(Math.max(r.left + r.width / 2, 0), window.innerWidth - 1);
    const y = Math.min(Math.max(r.top + r.height / 2, 0), window.innerHeight - 1);
    const top = document.elementFromPoint(x, y);
    return !top || el.contains(top) || top.contains(el) || !top.closest('#chat');
  };
  let el = [...document.querySelectorAll(`[data-guia="${target}"]`)].find(visible) as HTMLElement | undefined;
  let note = '';
  if (!el && (target.startsWith('menu-') || target === 'ajuda' || target === 'meus-dados')) {
    el = document.querySelector<HTMLElement>('[data-guia="menu"]') ?? undefined;
    note = 'Abra o menu ☰';
  }
  if (!el || !visible(el)) return false;
  el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  el.classList.remove('guia-pisca');
  void el.offsetWidth;
  el.classList.add('guia-pisca');
  if (note) el.setAttribute('data-guia-nota', note);
  window.setTimeout(() => { el!.classList.remove('guia-pisca'); el!.removeAttribute('data-guia-nota'); }, 4500);
  return true;
}

function useSpeech(onText: (t: string, final: boolean) => void) {
  const Rec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
  const [on, setOn] = useState(false);
  const rec = useRef<any>(null);
  const toast = useToast();
  useEffect(() => () => rec.current?.abort?.(), []);
  if (!Rec) return null;
  const toggle = () => {
    if (rec.current) { rec.current.stop(); return; }
    const r = new Rec();
    r.lang = 'pt-BR';
    r.interimResults = true;
    r.continuous = false;
    r.onresult = (e: any) => {
      let t = '';
      let final = false;
      for (let i = e.resultIndex; i < e.results.length; i++) { t += e.results[i][0].transcript; final = final || e.results[i].isFinal; }
      onText(t, final);
    };
    r.onerror = (e: any) => {
      if (e.error === 'no-speech') toast('Não ouvi nada. Tente de novo.', 'error');
      else if (e.error === 'not-allowed' || e.error === 'service-not-allowed') toast('O navegador não deixou usar o microfone. Libere o microfone para este site e tente de novo.', 'error');
      else if (e.error !== 'aborted') toast('Não consegui ouvir agora. Tente de novo ou escreva a pergunta.', 'error');
    };
    r.onend = () => { if (rec.current === r) rec.current = null; setOn(false); };
    rec.current = r;
    setOn(true);
    try { r.start(); } catch { rec.current = null; setOn(false); }
  };
  return { on, toggle };
}

/**
 * Item 135: botão azul com texto, ao lado do título. Quando a barra do topo não tem espaço para o texto
 * (notebook, Tabela com muitos botões), fica só a bolinha azul, sem quebrar a barra em duas linhas.
 */
export function ChatButton({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  /** Largura do botão em cada jeito, medida quando ele aparece assim (o curto começa estimado). */
  const widths = useRef<Record<'full' | 'short' | 'small', number>>({ full: 0, short: 0, small: 0 });
  const [mode, setMode] = useState<'full' | 'short' | 'small'>('full');
  useLayoutEffect(() => {
    const btn = ref.current;
    const bar = btn?.closest<HTMLElement>('.topbar');
    if (!btn || !bar) return;
    const fit = () => {
      const now = btn.classList.contains('small') ? 'small' : btn.classList.contains('short') ? 'short' : 'full';
      widths.current[now] = btn.offsetWidth;
      const w = widths.current;
      if (!w.full) return;
      const h1 = bar.querySelector('h1');
      const tools = bar.querySelector<HTMLElement>('.tools');
      const rest = (h1?.scrollWidth ?? 0) + (tools?.offsetWidth ?? 0) + 16 + 12 + 8; // espaços entre os grupos + folga
      const room = bar.clientWidth - rest;
      setMode(w.full <= room ? 'full' : (w.short || w.full * 0.55) <= room ? 'short' : 'small');
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(bar);
    ro.observe(btn);
    const tools = bar.querySelector('.tools');
    if (tools) ro.observe(tools);
    return () => ro.disconnect();
  }, []);
  return (
    <button ref={ref} className={`chat-btn${mode === 'full' ? '' : ` ${mode}`}${open ? ' on' : ''}`} aria-label="Pergunte ao SyncTasks (Fale com o SyncTasks)" onClick={onToggle}
      aria-expanded={open} aria-controls="chat" title="Fale com o SyncTasks: tire dúvidas sobre o app e as suas tarefas" data-guia="chat">
      <Icon name="comment" /><span className="chat-btn-txt">{mode === 'short' ? 'Pergunte' : 'Pergunte ao SyncTasks'}</span>
    </button>
  );
}

const INTRO_KEY = 'synctasks.chatIntro';
function introSeen() {
  try { return localStorage.getItem(INTRO_KEY) === '1'; } catch { return true; }
}

/** Item 135: balão "Novidade" apontando para o botão, só até a pessoa clicar em Entendi ou abrir o chat (vale por navegador). */
export function ChatIntro({ open }: { open: boolean }) {
  const [seen, setSeen] = useState(introSeen);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const done = () => {
    try { localStorage.setItem(INTRO_KEY, '1'); } catch { /* sem armazenamento: some só nesta visita */ }
    setSeen(true);
  };
  useEffect(() => { if (open && !seen) done(); }, [open, seen]);
  useEffect(() => {
    if (seen) return;
    const place = () => {
      const b = document.querySelector<HTMLElement>('.chat-btn');
      const r = b?.getBoundingClientRect();
      setPos(r && r.width ? { top: r.bottom + 10, left: Math.max(8, r.left - 8) } : null);
    };
    place();
    const t = setTimeout(place, 300);
    window.addEventListener('resize', place);
    return () => { clearTimeout(t); window.removeEventListener('resize', place); };
  }, [seen]);
  if (seen || open || !pos) return null;
  return (
    <div className="chat-intro" role="dialog" aria-label="Novidade: Fale com o SyncTasks" style={{ top: pos.top, left: pos.left }}>
      <b>Novidade: Fale com o SyncTasks</b>
      <p>Tire dúvidas de como usar o app, pergunte o que vence hoje ou cole um print. Ele mostra onde clicar.</p>
      <div className="chat-intro-row"><button className="b" onClick={done}>Entendi</button></div>
    </div>
  );
}

/** Com o chat fechado, ele só fica escondido: a conversa continua até Nova conversa ou recarregar a página. */
export function ChatPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const toast = useToast();
  const st = useQuery({ queryKey: ['chat'], queryFn: () => get<State>('/chat') });
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState('');
  const [img, setImg] = useState<Img | null>(null);
  const [busy, setBusy] = useState(false);
  const [used, setUsed] = useState<number | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const abort = useRef<AbortController | null>(null);
  const spoken = useRef('');
  /** Muda a cada Nova conversa: resposta de uma conversa antiga não volta para a tela. */
  const gen = useRef(0);
  const aside = useRef<HTMLElement>(null);

  const speech = useSpeech((t, final) => {
    setText(`${spoken.current}${spoken.current && t ? ' ' : ''}${t}`);
    if (final) spoken.current = `${spoken.current}${spoken.current ? ' ' : ''}${t}`;
  });

  useEffect(() => { if (open) box.current?.focus(); }, [open]);
  useEffect(() => { list.current?.scrollTo({ top: list.current.scrollHeight }); }, [msgs, busy]);
  useEffect(() => () => abort.current?.abort(), []);
  // Colar um print (Ctrl+V) dentro do chat. Texto copiado (do Excel, por exemplo, que leva imagem junto) cola como texto.
  useEffect(() => {
    if (!open) return;
    const onPaste = (e: ClipboardEvent) => {
      if (!aside.current?.contains(e.target as Node)) return;
      if (e.clipboardData?.types.includes('text/plain')) return;
      const item = [...(e.clipboardData?.items ?? [])].find((i) => i.type.startsWith('image/'));
      const f = item?.getAsFile();
      if (!f) return;
      e.preventDefault();
      attach(f);
    };
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const attach = async (f: Blob) => {
    if (!f.type.startsWith('image/')) { toast('Anexe uma imagem (print da tela).', 'error'); return; }
    try { setImg(await shrink(f)); } catch (e) { toast((e as Error).message, 'error'); }
  };

  const send = async (history: Msg[]) => {
    setBusy(true);
    const mine = gen.current;
    const ctrl = new AbortController();
    abort.current = ctrl;
    const timer = window.setTimeout(() => ctrl.abort(), WAIT_MS);
    try {
      // Só as últimas 20 mensagens, textos cortados e só o print da última pergunta (o servidor usa só esse).
      const recent = history.filter((m) => !m.error).slice(-20);
      const body = { messages: recent.map((m, i) => ({
        role: m.role, text: m.text.slice(0, 8000),
        ...(m.image && i === recent.length - 1 ? { image: { type: m.image.type, data: m.image.data } } : m.image ? { hadImage: true } : {}),
      })) };
      const r = await api<{ text: string; actions: Action[]; used: number; limit: number }>('POST', '/chat', body, ctrl.signal);
      if (gen.current !== mine) return;
      setUsed(r.used);
      setMsgs([...history, { role: 'assistant', text: r.text, actions: r.actions }]);
    } catch (e) {
      if (gen.current !== mine) return;
      const msg = ctrl.signal.aborted ? 'Não consegui responder a tempo. Tente de novo.'
        : e instanceof ApiError ? e.message : 'Não consegui falar com o SyncTasks. Confira a internet e tente de novo.';
      setMsgs([...history, { role: 'assistant', text: msg, error: true }]);
    } finally {
      window.clearTimeout(timer);
      if (abort.current === ctrl) abort.current = null;
      if (gen.current === mine) { setBusy(false); box.current?.focus(); }
    }
  };

  const submit = () => {
    if (busy || (!text.trim() && !img)) return;
    const history = [...msgs.filter((m) => !m.error), { role: 'user' as const, text: text.trim(), image: img ?? undefined }];
    setMsgs(history);
    setText('');
    spoken.current = '';
    setImg(null);
    send(history);
  };
  const retry = () => {
    const history = msgs.filter((m) => !m.error);
    if (history.length && history[history.length - 1].role === 'user' && !busy) { setMsgs(history); send(history); }
  };
  const fresh = () => { gen.current++; abort.current?.abort(); setBusy(false); setMsgs([]); setText(''); setImg(null); spoken.current = ''; box.current?.focus(); };

  const act = (a: Action) => {
    // Só no computador largo o chat fica ao lado sem cobrir a tela; nos demais, ele sai da frente (a conversa continua).
    if (window.innerWidth <= 1100) onClose();
    if (a.path) go(a.path);
    if (a.kind !== 'show') return;
    // Espera a tela abrir (até 3 s) e faz o botão piscar.
    let tries = 0;
    const tick = () => {
      if (pulse(a.target)) return;
      if (++tries < 15) window.setTimeout(tick, 200);
      else toast('Não achei esse botão nesta tela.', 'error');
    };
    window.setTimeout(tick, a.path ? 250 : 0);
  };

  const s = st.data;
  const limit = s?.limit ?? 0;
  const count = used ?? s?.used ?? 0;
  return (
    // As teclas digitadas no chat não chegam aos atalhos do app nem à janela aberta (Ctrl+Enter não confirma nada lá).
    <aside id="chat" ref={aside} className="chat" hidden={!open} aria-label="Fale com o SyncTasks"
      onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') onClose(); }}>
      <div className="chat-top">
        <b>Fale com o SyncTasks</b>
        <button className="b sm" onClick={fresh} disabled={!msgs.length && !text && !img}>Nova conversa</button>
        <button className="b ghost icon" onClick={onClose} aria-label="Fechar o chat" title="Fechar o chat"><Icon name="x" /></button>
      </div>
      <div className="chat-list" ref={list} aria-live="polite">
        {!msgs.length && (
          <div className="chat-hello">
            <p>Oi! Pergunte sobre o SyncTasks ou sobre as suas tarefas. Por exemplo:</p>
            <ul>
              {['O que vence hoje?', 'Como delego uma tarefa?', 'O que está esperando o meu ciente?'].map((q) => (
                <li key={q}><button className="link" onClick={() => { setText(q); box.current?.focus(); }}>{q}</button></li>
              ))}
            </ul>
            <p className="hint">Também dá para falar (botão Falar) ou mandar um print da tela. Eu só leio e explico: quem faz é você, pelos botões do app. A conversa não fica guardada.</p>
          </div>
        )}
        {msgs.map((m, i) => (
          <div key={i} className={`chat-msg ${m.role}${m.error ? ' error' : ''}`}>
            {m.image && <img src={m.image.url} alt="Print enviado" />}
            {m.role === 'assistant' ? <Rich text={m.text} /> : m.text && <p>{m.text}</p>}
            {!!m.actions?.length && (
              <div className="chat-acts">
                {m.actions.map((a, j) => <button key={j} className="b sm" onClick={() => act(a)}><Icon name={a.kind === 'show' ? 'eye' : 'move'} />{a.label}</button>)}
              </div>
            )}
            {m.error && i === msgs.length - 1 && <div className="chat-acts"><button className="b sm" onClick={retry} disabled={busy}><Icon name="refresh" />Tentar de novo</button></div>}
          </div>
        ))}
        {busy && <div className="chat-msg assistant wait" role="status">Pensando…</div>}
      </div>
      {s && s.enabled && s.configured === false && <p className="chat-warn">O chat ainda não está ligado: falta a chave do Claude no servidor. Avise a administração.</p>}
      <form className="chat-form" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        {img && (
          <div className="chat-img">
            <img src={img.url} alt="Print anexado" />
            <button type="button" className="b ghost icon sm" aria-label="Tirar o print" title="Tirar o print" onClick={() => setImg(null)}><Icon name="x" /></button>
          </div>
        )}
        <textarea ref={box} className="input" rows={3} value={text} maxLength={4000} aria-label="Sua pergunta"
          placeholder={speech?.on ? 'Pode falar…' : 'Escreva sua pergunta'}
          onChange={(e) => { setText(e.target.value); spoken.current = e.target.value; }}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); } }} />
        <div className="chat-tools">
          <input ref={file} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) attach(f); e.target.value = ''; }} />
          <button type="button" className="b sm" onClick={() => file.current?.click()} title="Anexar um print da tela (ou cole com Ctrl+V)"><Icon name="image" />Anexar print</button>
          {speech && (
            <button type="button" className={`b sm${speech.on ? ' rec' : ''}`} aria-pressed={speech.on} onClick={() => { spoken.current = text; speech.toggle(); }} title="Fale a pergunta em vez de escrever">
              <Icon name="mic" />{speech.on ? 'Parar' : 'Falar'}
            </button>
          )}
          <span className="grow" />
          {!!limit && <small className="hint" title="Perguntas que você fez hoje">{count} de {limit} hoje</small>}
          <button type="submit" className="b pri sm" disabled={busy || (!text.trim() && !img)}><Icon name="send" />Enviar</button>
        </div>
      </form>
    </aside>
  );
}
