import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { get, post } from '../lib/api';
import { Dialog, ErrorText, useToast } from '../components/ui';
import { useAction } from '../components/dialogs';
import { cardNo, plural, shortDate } from '../lib/format';
import { go } from '../lib/router';

/**
 * Item 132: tarefas parecidas (teste, só para quem está na lista). Procura, nas tarefas abertas da própria pessoa,
 * pares que parecem a mesma tarefa: o servidor compara os textos e o Claude Haiku confirma. Nada muda sozinho:
 * em cada par a pessoa escolhe qual fica e clica em Mesclar ou Ignorar. Nenhum selo aparece nos cartões.
 */
interface SimCard { id: string; num: number; title: string; where: string; dueDate: string | null; createdAt: string; comments: number; checklist: { done: number; total: number } }
interface SimPair { a: SimCard; b: SimCard; why: string }
interface SimState {
  configured: boolean;
  capUsd: number;
  monthUsd: number;
  model: string;
  lastRun: null | { at: string; compared: number; candidates: number; found: number; costUsd: number; stopped: string | null; pairs: SimPair[] };
}

const usd = (n: number) => `US$ ${n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: n > 0 && n < 0.01 ? 4 : 2 })}`;
const when = (iso: string) => new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const pairId = (p: SimPair) => `${p.a.id}|${p.b.id}`;
/** O número da tarefa se repete entre quadros: no “Fica” vai junto o começo do título. */
const label = (c: SimCard) => `${cardNo(c.num)} “${c.title.length > 32 ? `${c.title.slice(0, 32)}…` : c.title}”`;

export function SimilarBlock() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['admin-similar'], queryFn: () => get<SimState>('/admin/similar') });
  const [searching, setSearching] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [keep, setKeep] = useState<Record<string, 'a' | 'b'>>({});
  const [merging, setMerging] = useState<{ keep: SimCard; gone: SimCard } | null>(null);
  const s = q.data;

  const search = async () => {
    setSearching(true);
    setErr(null);
    try {
      qc.setQueryData(['admin-similar'], await post<SimState>('/admin/similar/run'));
    } catch (e) {
      setErr(e);
    } finally {
      setSearching(false);
    }
  };
  const ignore = async (p: SimPair) => {
    try {
      await post('/admin/similar/ignore', { a: p.a.id, b: p.b.id });
      await q.refetch();
      toast('Par ignorado. Ele não aparece mais nas próximas buscas.');
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };

  const run = s?.lastRun;
  return (
    <section className="settings-block similar" aria-labelledby="st-similar">
      <h2 id="st-similar">Tarefas parecidas <span className="tag sched">teste · só você vê</span></h2>
      <p className="hint" style={{ margin: 0 }}>
        Procura, em todos os seus quadros e na sua caixa de entrada, tarefas abertas que parecem ser a mesma coisa. Nada muda sozinho: em cada par
        você escolhe qual fica e clica em <b>Mesclar</b> ou <b>Ignorar</b>. Tarefas com delegação (enviada ou recebida) ficam de fora.
      </p>
      {q.isLoading && <p className="loading">Carregando…</p>}
      <ErrorText error={q.error} />
      {s && !s.configured && <p className="hint" style={{ margin: 0 }}><b>Falta ligar:</b> a chave da Anthropic (ANTHROPIC_API_KEY) no Render.</p>}
      {s && (
        <p className="hint" style={{ margin: 0 }}>
          {run
            ? <>Última busca: {when(run.at)}. {plural(run.compared, '1 tarefa aberta comparada', `${run.compared} tarefas abertas comparadas`)}, <b>{plural(run.found, '1 par parecido', `${run.found} pares parecidos`)}</b>. Custo: {usd(run.costUsd)}.{run.stopped === 'teto' && ' A busca parou no teto do mês.'}{run.stopped === 'erro' && ' O Claude parou de responder no meio; parte dos pares não foi conferida.'}</>
            : 'Última busca: nunca.'}
          {' '}No mês: {usd(s.monthUsd)} de {usd(s.capUsd)}.
        </p>
      )}
      <ErrorText error={err} />
      {run && run.pairs.length > 0 && (
        <ul className="sim-list">
          {run.pairs.map((p) => {
            const k = keep[pairId(p)] ?? 'a';
            return (
              <li key={pairId(p)} className="sim-pair">
                <div className="sim-cards">
                  <SimCardBox c={p.a} />
                  <SimCardBox c={p.b} />
                </div>
                {p.why && <p className="hint" style={{ margin: 0 }}><b>Por que parecem iguais:</b> {p.why}</p>}
                <div className="sim-actions">
                  <div className="sim-keep" role="radiogroup" aria-label="Qual tarefa fica">
                    <span className="hint" style={{ margin: 0 }}>Fica:</span>
                    <label className="check"><input type="radio" name={`fica-${pairId(p)}`} checked={k === 'a'} onChange={() => setKeep({ ...keep, [pairId(p)]: 'a' })} /> {label(p.a)}</label>
                    <label className="check"><input type="radio" name={`fica-${pairId(p)}`} checked={k === 'b'} onChange={() => setKeep({ ...keep, [pairId(p)]: 'b' })} /> {label(p.b)}</label>
                  </div>
                  <div className="sim-btns">
                    <button className="b" onClick={() => ignore(p)}>Ignorar</button>
                    <button className="b pri" onClick={() => setMerging(k === 'a' ? { keep: p.a, gone: p.b } : { keep: p.b, gone: p.a })}>Mesclar…</button>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {run && run.pairs.length === 0 && <p className="health-ok">Nenhum par parecido para revisar.</p>}
      <div className="settings-actions">
        <button className={`b${run ? '' : ' pri'}`} onClick={search} disabled={searching || !s?.configured}>
          {searching ? 'Procurando… (pode levar até 1 minuto)' : run ? 'Procurar de novo' : 'Procurar tarefas parecidas'}
        </button>
      </div>
      {merging && <MergeDialog keep={merging.keep} gone={merging.gone} onClose={() => setMerging(null)} onDone={() => q.refetch()} />}
    </section>
  );
}

function SimCardBox({ c }: { c: SimCard }) {
  const extra = [
    `criada ${shortDate(c.createdAt.slice(0, 10))}`,
    c.comments ? plural(c.comments, '1 comentário', `${c.comments} comentários`) : '',
    c.checklist.total ? `checklist ${c.checklist.done}/${c.checklist.total}` : '',
  ].filter(Boolean).join(' · ');
  return (
    <div className="sim-card">
      <div><span className="code">{cardNo(c.num)}</span> <button className="cell-link" onClick={() => go(`/tarefa/${c.id}`)} title="Abrir a tarefa">{c.title}</button></div>
      <div className="hint" style={{ margin: 0 }}>{c.where}{c.dueDate && ` · prazo ${shortDate(c.dueDate)}`}</div>
      <div className="hint" style={{ margin: 0 }}>{extra}</div>
    </div>
  );
}

function MergeDialog({ keep, gone, onClose, onDone }: { keep: SimCard; gone: SimCard; onClose: () => void; onDone: () => unknown }) {
  const { run, busy, error } = useAction();
  const toast = useToast();
  const submit = async () => {
    const r = await run(() => post('/admin/similar/merge', { keepId: keep.id, mergeId: gone.id }));
    if (r === undefined) return;
    onClose();
    await onDone();
    toast(`Mesclada: a ${cardNo(gone.num)} foi para Arquivadas.`, 'ok', {
      label: 'Desfazer',
      onClick: () => post('/admin/similar/undo-merge', { mergeId: gone.id }).then(
        async () => { await onDone(); toast(`A ${cardNo(gone.num)} voltou para o lugar dela.`); },
        (e) => toast((e as Error).message, 'error'),
      ),
    });
  };
  return (
    <Dialog
      title="Mesclar tarefas parecidas"
      onClose={onClose}
      footer={<><button type="button" className="b" onClick={onClose}>Cancelar</button><button type="button" className="b pri" disabled={busy} onClick={submit}>{busy ? 'Aguarde…' : 'Mesclar'}</button></>}
    >
      <div className="box"><span className="code">{cardNo(keep.num)}</span> <b style={{ fontWeight: 500 }}>{keep.title}</b> <span className="tag on">fica</span><div className="hint" style={{ margin: 0 }}>{keep.where}</div></div>
      <div className="box" style={{ marginTop: 6 }}><span className="code">{cardNo(gone.num)}</span> <b style={{ fontWeight: 500 }}>{gone.title}</b> <span className="tag disc">vai para Arquivadas</span><div className="hint" style={{ margin: 0 }}>{gone.where}</div></div>
      <p className="hint" style={{ marginBottom: 4 }}>O que acontece:</p>
      <ul className="hint sim-explain">
        <li>A <b>{cardNo(keep.num)}</b> continua onde está, com o mesmo número, título e prazo.</li>
        <li>Ela ganha um comentário com a descrição da {cardNo(gone.num)}{gone.checklist.total ? `, e os ${gone.checklist.total} itens do checklist da ${cardNo(gone.num)} entram no checklist dela` : ''}.</li>
        <li>A <b>{cardNo(gone.num)}</b> não é apagada: vai para Arquivadas como “Mesclada em {cardNo(keep.num)}”, com o log e os comentários dela.</li>
        <li>As duas registram a mescla no log. Dá para <b>Desfazer</b> logo depois, ou desarquivar a {cardNo(gone.num)} quando quiser.</li>
      </ul>
      <ErrorText error={error} />
    </Dialog>
  );
}
