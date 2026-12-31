import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { get, patch, post } from '../lib/api';
import { ErrorText, useMe } from '../components/ui';
import { LATE_TONES, TODAY_TONES, cardNo, plural, toneOf } from '../lib/format';
import { ConfirmDialog, useAction } from '../components/dialogs';
import { SimilarBlock } from './SimilarBlock';

/**
 * Item 96: configurações que valem para todos, com item próprio no menu (antes era um botão em Pessoas, item 94).
 * Configurações gerais futuras entram aqui, cada uma no seu bloco.
 */
interface AppSettings { lateOn: boolean; lateColor: string; todayOn: boolean; todayColor: string }

export function SettingsPage() {
  const me = useMe().data!;
  if (!me.user.isAdmin) return <div className="page"><div className="empty">Somente a administração acessa esta tela.</div></div>;
  return (
    <div className="page settings-page">
      <p className="hint" style={{ marginTop: 0 }}>Valem para todas as pessoas, em qualquer computador e no celular.</p>
      {me.similar && <SimilarBlock />}
      <ChatSettings />
      <HighlightSettings />
      <AckedOpenBlock />
      <HealthBlock />
    </div>
  );
}

function HighlightSettings() {
  const q = useQuery({ queryKey: ['admin-settings'], queryFn: () => get<AppSettings>('/admin/settings') });
  const [draft, setDraft] = useState<AppSettings | null>(null);
  const s = draft ?? q.data ?? null;
  const set = (p: Partial<AppSettings>) => s && setDraft({ ...s, ...p });
  const { run, busy, error } = useAction();
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!s) return;
    if ((await run(() => patch('/admin/settings', s), 'Configurações salvas. Valem para todos.')) !== undefined) setDraft(null);
  };
  const part = (key: 'late' | 'today', label: string, tones: typeof LATE_TONES | typeof TODAY_TONES, example: string) => {
    if (!s) return null;
    const on = key === 'late' ? s.lateOn : s.todayOn;
    const color = key === 'late' ? s.lateColor : s.todayColor;
    const tone = toneOf(tones, color);
    return (
      <fieldset className="hl-part">
        <label className="check"><input type="checkbox" checked={on} onChange={(e) => set(key === 'late' ? { lateOn: e.target.checked } : { todayOn: e.target.checked })} /><b>{label}</b></label>
        <div className="swatches hl-swatches" role="radiogroup" aria-label={key === 'late' ? 'Cor das atrasadas' : 'Cor das que vencem hoje'}>
          {tones.map((t) => (
            <button key={t.id} type="button" role="radio" aria-checked={color === t.id} className="sw-opt" disabled={!on}
              onClick={() => set(key === 'late' ? { lateColor: t.id } : { todayColor: t.id })}>
              <span className="swatch big" style={{ background: t.bg }} aria-hidden="true" />{t.label}
            </button>
          ))}
        </div>
        {on && tone && <div className="hl-sample" style={{ background: tone.bg, color: tone.ink }}>Exemplo: {example}</div>}
      </fieldset>
    );
  };
  return (
    <section className="settings-block" aria-labelledby="st-hl">
      <h2 id="st-hl">Destaque de prazos</h2>
      <form onSubmit={save} className="hl-form">
        <p className="hint" style={{ margin: 0 }}>Pinta os cartões do Quadro e as linhas da Tabela, de Tarefas delegadas e da Caixa de entrada.</p>
        {q.isLoading && <p className="loading">Carregando…</p>}
        <ErrorText error={q.error ?? error} />
        {part('late', 'Destacar tarefas atrasadas', LATE_TONES, 'Atualizar planilha · 12 nov')}
        {part('today', 'Destacar tarefas que vencem hoje', TODAY_TONES, 'Mapear processos · hoje')}
        {s && <p className="hint" style={{ margin: 0 }}>As letras ficam em negrito, brancas ou pretas, conforme a cor, para ler bem. Tarefa concluída ou aguardando o seu ciente não é pintada.</p>}
        <div className="settings-actions">
          {draft && <button type="button" className="b" onClick={() => setDraft(null)}>Desfazer mudanças</button>}
          <button className="b pri" type="submit" disabled={busy || !s || !draft}>Salvar</button>
        </div>
      </form>
    </section>
  );
}

interface Health {
  errors: number;
  errorSamples: { detail: string; count: number; last: string }[];
  failedMail: number;
  failedSamples: { id: string; to: string; subject: string; error: string | null; at: string }[];
  stuckMail: number;
  syncIssues: number;
  syncSamples: { kind: 'estado' | 'neta'; text: string }[];
}

const when = (iso: string) => new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

/** Item 100: problemas dos últimos 7 dias. O mesmo resumo vai por e-mail aos administradores, uma vez por dia, se houver. */
function HealthBlock() {
  const q = useQuery({ queryKey: ['admin-health'], queryFn: () => get<Health>('/admin/health') });
  const { run, busy, error } = useAction();
  const h = q.data;
  const ok = h && !h.errors && !h.failedMail && !h.stuckMail && !h.syncIssues;
  const retry = () => run(() => post<{ queued: number }>('/admin/health/retry-mail'), 'E-mails de volta na fila. O app tenta enviar de novo agora.').then(() => q.refetch());
  return (
    <section className="settings-block" aria-labelledby="st-health">
      <h2 id="st-health">Problemas nos últimos 7 dias</h2>
      <p className="hint" style={{ margin: 0 }}>Se algo der errado (e-mail que não saiu, erro no servidor ou delegação fora de sincronia), a administração recebe um e-mail por dia, a partir das 8h, com o resumo.</p>
      {q.isLoading && <p className="loading">Carregando…</p>}
      <ErrorText error={q.error ?? error} />
      {ok && <p className="health-ok">Nenhum problema. Tudo funcionando.</p>}
      {h && h.failedMail > 0 && (
        <div className="health-part">
          <b>{h.failedMail === 1 ? '1 e-mail não foi enviado' : `${h.failedMail} e-mails não foram enviados`}</b>
          <ul className="health-list">
            {h.failedSamples.map((m) => (
              <li key={m.id}><span>{when(m.at)}</span> para {m.to}: “{m.subject}”{m.error && <em> ({m.error.slice(0, 160)})</em>}</li>
            ))}
          </ul>
          <p className="hint" style={{ margin: 0 }}>Uma causa comum é o limite diário de envios da conta de e-mail. Quando passar, tente de novo.</p>
          <div className="settings-actions"><button className="b" onClick={retry} disabled={busy}>Tentar de novo</button></div>
        </div>
      )}
      {h && h.stuckMail > 0 && <div className="health-part"><b>{h.stuckMail} e-mail(s) na fila há mais de 1 hora</b></div>}
      {h && h.syncIssues > 0 && (
        <div className="health-part">
          <b>{h.syncIssues === 1 ? '1 delegação fora de sincronia' : `${h.syncIssues} delegações fora de sincronia`}</b>
          <ul className="health-list">
            {h.syncSamples.map((x, i) => <li key={i}>{x.text}</li>)}
          </ul>
          <p className="hint" style={{ margin: 0 }}>A conferência roda sobre os dados de agora. Isso não deveria acontecer: avise quem cuida do SyncTasks.</p>
        </div>
      )}
      {h && h.errors > 0 && (
        <div className="health-part">
          <b>{h.errors === 1 ? '1 erro inesperado no servidor' : `${h.errors} erros inesperados no servidor`}</b>
          <ul className="health-list">
            {h.errorSamples.map((e) => (
              <li key={e.detail}><span>{when(e.last)}</span> {e.detail}{e.count > 1 && <em> ({e.count} vezes)</em>}</li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

interface AckedOpen { id: string; num: number; title: string; owner: string; childNum: number; childOwner: string; ackedAt: string | null }

/**
 * Item 129: faxina única. Antes, dar ciente arquivava só a tarefa delegada e a de origem ficava aberta, mostrando
 * "Delegada para … · Arquivada". A lista mostra essas tarefas; confirmar conclui e arquiva todas. Sem nenhuma, o bloco some.
 */
function AckedOpenBlock() {
  const q = useQuery({ queryKey: ['admin-acked-open'], queryFn: () => get<AckedOpen[]>('/admin/acked-open') });
  const [confirm, setConfirm] = useState(false);
  const [done, setDone] = useState<number | null>(null);
  const list = q.data ?? [];
  if (done === null && !list.length) return null;
  return (
    <section className="settings-block" aria-labelledby="st-acked">
      <h2 id="st-acked">Tarefas abertas depois do ciente</h2>
      {done !== null ? (
        <p className="health-ok">{plural(done, '1 tarefa concluída e arquivada.', `${done} tarefas concluídas e arquivadas.`)} Cada uma tem o registro no log e pode ser desarquivada em Arquivadas.</p>
      ) : (
        <>
          <p className="hint" style={{ margin: 0 }}>
            Antes, dar ciente arquivava só a tarefa delegada, e a de quem delegou ficava aberta no quadro, como se ainda estivesse delegada.
            Agora o ciente conclui as duas. Estas ficaram de antes. Ninguém recebe aviso; o log de cada uma registra a faxina.
          </p>
          <ul className="health-list">
            {list.map((c) => (
              <li key={c.id}>{c.owner}: {cardNo(c.num)} “{c.title}”. Delegada {cardNo(c.childNum)} de {c.childOwner}{c.ackedAt && <>, ciente em {new Date(c.ackedAt).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })}</>}.</li>
            ))}
          </ul>
          <div className="settings-actions">
            <button className="b pri" onClick={() => setConfirm(true)}>{plural(list.length, 'Concluir e arquivar esta tarefa', `Concluir e arquivar as ${list.length} tarefas`)}</button>
          </div>
        </>
      )}
      {confirm && (
        <ConfirmDialog
          title="Concluir e arquivar"
          text={`${plural(list.length, 'A tarefa da lista vai', `As ${list.length} tarefas da lista vão`)} para Arquivadas como concluídas. Se precisar, cada uma volta pelo Desarquivar.`}
          confirm="Concluir e arquivar"
          onConfirm={async () => { const r = await post<{ closed: number }>('/admin/acked-open/close', { ids: list.map((c) => c.id) }); setDone(r.closed); await q.refetch(); return r; }}
          onClose={() => setConfirm(false)}
        />
      )}
    </section>
  );
}

interface ChatAdmin { configured: boolean; all: boolean; listed: number; monthUsd: number; capUsd: number; dailyPerPerson: number; monthQuestions: number; monthPeople: number; model: string }

/** Item 134: liberar o chat “Fale com o SyncTasks” para todos e ver quanto ele gastou no mês. */
function ChatSettings() {
  const q = useQuery({ queryKey: ['admin-chat'], queryFn: () => get<ChatAdmin>('/admin/chat') });
  const qc = useQueryClient();
  const { run, busy, error } = useAction();
  const c = q.data;
  const set = (all: boolean) => run(async () => {
    await patch('/admin/chat', { all });
    await q.refetch();
    await qc.invalidateQueries({ queryKey: ['me'] });
  }, all ? 'Chat liberado para todas as pessoas.' : 'Chat de volta só para quem está na lista.');
  const usd = (n: number) => `US$ ${n.toFixed(2).replace('.', ',')}`;
  return (
    <section className="settings-block" aria-labelledby="st-chat">
      <h2 id="st-chat">Fale com o SyncTasks (chat)</h2>
      <p className="hint" style={{ margin: 0 }}>
        O chat responde dúvidas sobre o app e sobre as tarefas que cada pessoa já pode ver (gestores também consultam a equipe; privadas de outros, nunca). Ele só lê e mostra onde clicar: não muda nada. A conversa não fica guardada.
      </p>
      {q.isLoading && <p className="loading">Carregando…</p>}
      {c && (
        <>
          {!c.configured && <p className="chat-warn" style={{ margin: 0 }}>Falta ligar: a chave do Claude (ANTHROPIC_API_KEY) não está no servidor.</p>}
          <label className="check">
            <input type="checkbox" checked={c.all} disabled={busy} onChange={(e) => set(e.target.checked)} />
            <span><b>Liberar para todas as pessoas</b><small>{c.all ? 'Todos veem o botão no topo.' : `Desligado: só ${c.listed === 1 ? 'a pessoa que está na lista do servidor (CHAT_EMAILS) vê' : `as ${c.listed} pessoas que estão na lista do servidor (CHAT_EMAILS) veem`} o botão.`}</small></span>
          </label>
          <p style={{ margin: 0 }}>
            Este mês: <b>{c.monthQuestions}</b> {c.monthQuestions === 1 ? 'pergunta' : 'perguntas'} de {c.monthPeople} {c.monthPeople === 1 ? 'pessoa' : 'pessoas'}, gasto de <b>{usd(c.monthUsd)}</b> de um teto de {usd(c.capUsd)}. Cada pessoa pode fazer até {c.dailyPerPerson} perguntas por dia.
          </p>
        </>
      )}
      <ErrorText error={q.error ?? error} />
    </section>
  );
}
