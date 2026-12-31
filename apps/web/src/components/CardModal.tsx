import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { WEEKDAYS, repeatLabel } from '../lib/format';
import { del, get, patch, post, type CardDetail, type Follower, type Repeat } from '../lib/api';
import { TIPS, cardNo, dateTime, dayOf, delegationKey, firstName, fullDate, nudgeLine, relative, statusOf } from '../lib/format';
import { Avatar, Dialog, ErrorText, StatusPill, useMe, useToast, useWide } from './ui';
import { Icon } from './Icons';
import { AcceptDialog, ConfirmDialog, DeclineDialog, DelegateDialog, NudgeDialog, RedelegateDialog, ReopenDialog, TransferDialog, useAck, useAction, useCancelDelegation, useDiscard, useDiscardCard, useResume } from './dialogs';
import { go } from '../lib/router';
import { CARD_COLORS } from '../pages/Boards';
import { cardFromBoards, changeCard, changeChecklistItem, changeChecklistText } from '../lib/optimistic';
import { isCtrlEnter, isTyping } from '../lib/shortcuts';
import { Linked } from './Linked';

type Sub = null | 'delegate' | 'transfer' | 'decline' | 'reopen' | 'redelegate' | 'accept' | 'cancel' | 'cancelChild' | 'nudge' | 'nudgeChild';

export function CardModal({ code, onClose }: { code: string; onClose: () => void }) {
  const me = useMe().data!;
  // Item 72: na substituição, a tarefa é da pessoa substituída, e não de quem está usando o app.
  const you = me.substitution.acting ? me.substitution.acting.name : 'você';
  const qc = useQueryClient();
  // Item 55: a janela abre na hora com o que o quadro já sabe da tarefa; checklist, comentários e o resto chegam em seguida.
  const q = useQuery({
    queryKey: ['card', code],
    queryFn: () => get<CardDetail>(`/cards/by-code/${code}`),
    retry: false,
    placeholderData: () => {
      const card = cardFromBoards(qc, code);
      return card ? { card, role: 'owner' as const, canSeeLog: false, board: null, checklistItems: [], comments: [] } : undefined;
    },
  });
  const [tab, setTab] = useState<'details' | 'log'>('details');
  const [sub, setSub] = useState<Sub>(null);
  const { run, busy, error } = useAction();
  const { ack, busy: acking } = useAck();
  const toast = useToast();
  const cancelDelegation = useCancelDelegation();
  const resume = useResume();
  const discard = useDiscard();
  const discardCard = useDiscardCard();
  const keys = useRef<{ c?: () => void; d?: () => void }>({});
  // Item 56: C conclui e D delega a tarefa aberta (quando não há outra janela por cima e ninguém está escrevendo).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e) || sub) return;
      const k = e.key.toLowerCase();
      const act = k === 'c' ? keys.current.c : k === 'd' ? keys.current.d : undefined;
      if (act) { e.preventDefault(); act(); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [sub]);

  const wide = useWide();
  if (q.isLoading) return <Dialog title="Carregando…" onClose={onClose} wide><p className="loading">Carregando a tarefa…</p></Dialog>;
  if (q.error || !q.data) {
    return (
      <Dialog title="Tarefa não encontrada" onClose={onClose}>
        <p style={{ margin: 0 }}>Esta tarefa não existe ou você não pode vê-la.</p>
      </Dialog>
    );
  }
  const { card, role, board, checklistItems, comments, canSeeLog, origin, followers, priority } = q.data;
  const d = card.delegation;
  const owner = role === 'owner';
  const archived = !!card.archivedAt;
  const status = statusOf(card);
  // U1 da revisão geral: no celular, Concluir e o prazo ficam logo abaixo do título (antes, no fim da janela).
  const reports = me.directReports.length > 0;
  const childOpen = card.child && !['ACKED', 'CANCELED'].includes(card.child.status);
  const loadingRest = q.isPlaceholderData;

  const toggleDone = () =>
    run(
      () => post(`/cards/${card.id}/${card.completedAt ? 'uncomplete' : 'complete'}`),
      card.completedAt ? 'Conclusão desfeita.' : d ? `Concluída. ${firstName(d.delegatorName)} foi avisado(a) para dar o ciente.` : card.repeat ? 'Tarefa concluída. A próxima repetição já está no quadro.' : 'Tarefa concluída.',
      { optimistic: () => changeCard(qc, card.id, { completedAt: card.completedAt ? null : new Date().toISOString() }), scope: 'card' },
    );
  const canToggle = owner && !archived && !card.inInbox && (!d || d.status === 'IN_PROGRESS' || d.status === 'AWAITING_ACK');
  const canDelegate = owner && !archived && reports && !d?.noPass && (card.inInbox || (!childOpen && !card.completedAt));
  keys.current = { c: canToggle && !busy ? toggleDone : undefined, d: canDelegate ? () => setSub('delegate') : undefined };

  const ownerActions = owner && !archived && (
    <>
      {card.inInbox ? (
        <>
          <button className="b pri" title={TIPS.accept} onClick={() => setSub('accept')}>Aceitar e organizar</button>
          {reports && !d?.noPass && <button className="b" data-guia="tarefa-delegar" title={TIPS.delegateInbox} onClick={() => setSub('delegate')}><Icon name="out" />Delegar</button>}
          {!d && (
            <button className="b" title={TIPS.discard} onClick={async () => { if (await discard([card.id])) onClose(); }}>
              <Icon name="archive" />Descartar
            </button>
          )}
          {d && !card.transferredFrom && <button className="b" title={TIPS.decline} onClick={() => setSub('decline')}>Devolver</button>}
        </>
      ) : (
        <>
          {wide && (
            <button data-guia="tarefa-concluir" className={`b ${card.completedAt ? '' : 'pri'}`} title={card.completedAt ? TIPS.uncomplete : TIPS.complete} onClick={toggleDone} disabled={busy}>
              <Icon name="check" />{card.completedAt ? 'Desfazer conclusão' : 'Concluir'}
            </button>
          )}
          {reports && !childOpen && !card.completedAt && !d?.noPass && (
            <button className="b" data-guia="tarefa-delegar" title={TIPS.delegate} onClick={() => setSub('delegate')}><Icon name="out" />Delegar</button>
          )}
          {!card.completedAt && <button className="b" data-guia="tarefa-transferir" title={TIPS.transfer} onClick={() => setSub('transfer')}><Icon name="move" />Transferir</button>}
          {!card.completedAt && !d && !childOpen && (
            <button className="b" title={TIPS.discardCard} onClick={async () => { if (await discardCard(card.id)) onClose(); }}>
              <Icon name="archive" />Descartar
            </button>
          )}
          {d && d.status === 'IN_PROGRESS' && !card.transferredFrom && (
            <button className="b" title={TIPS.decline} onClick={() => setSub('decline')}><Icon name="undo" />Devolver</button>
          )}
          {card.completedAt && !d && !childOpen && (
            <button className="b" title="Tira a tarefa do quadro. Ela continua na busca e pode ser desarquivada." disabled={busy}
              onClick={async () => {
                if ((await run(() => post(`/cards/${card.id}/archive`))) === undefined) return;
                onClose();
                toast('Tarefa arquivada.', 'ok', { label: 'Desfazer', onClick: () => run(() => post(`/cards/${card.id}/unarchive`), 'Tarefa de volta ao quadro.') });
              }}>
              <Icon name="archive" />Arquivar
            </button>
          )}
        </>
      )}
    </>
  );

  const delegatorActions = role === 'delegator' && d && !archived && (
    <>
      {d.status === 'AWAITING_ACK' && (
        <>
          <button className="b pri" title={TIPS.ack} disabled={busy || acking} onClick={() => ack(d.id)}>Dar ciente</button>
          <button className="b" title={TIPS.reopen} onClick={() => setSub('reopen')}>Reabrir</button>
        </>
      )}
      {/* Itens 90 e 93: na delegação em aberto, cobrar ou retomar a tarefa. */}
      {['PENDING_ACCEPT', 'IN_PROGRESS'].includes(d.status) && (
        <>
          <button className="b pri" title={TIPS.nudge} onClick={() => setSub('nudge')}><Icon name="bell" />Cobrar</button>
          {d.nudgedAt && <span className="hint">{nudgeLine(d.nudgedAt, d.nudgeCount)}.</span>}
          <button className="b" title={TIPS.resumeOpen} disabled={busy} onClick={async () => { if (await resume(d.id)) onClose(); }}><Icon name="undo" />Retomar</button>
        </>
      )}
      {d.status === 'DECLINED' && (
        <>
          <button className="b pri" title={TIPS.redelegate} onClick={() => setSub('redelegate')}>Redelegar</button>
          <button className="b" title={TIPS.resume} disabled={busy} onClick={async () => { if (await resume(d.id)) onClose(); }}><Icon name="undo" />Retomar</button>
        </>
      )}
      {['PENDING_ACCEPT', 'IN_PROGRESS', 'DECLINED'].includes(d.status) && (
        <button className="b danger" title={d.status === 'DECLINED' ? TIPS.cancelDeclined : TIPS.cancelOpen} onClick={() => setSub('cancel')}>Cancelar delegação</button>
      )}
    </>
  );

  return (
    <>
      <Dialog
        wide
        onClose={onClose}
        label={`Tarefa ${cardNo(card.num)}`}
        title={
          <span className="meta-line" style={{ color: 'inherit' }}>
            <span className="code" title={card.boardName ? `Número da tarefa no quadro “${card.boardName}”` : 'Número da tarefa na caixa de entrada'}>{cardNo(card.num)}</span>
            <StatusPill status={status} />
            {card.isPrivate && <span className="pill"><Icon name="lock" />Privada</span>}
            {owner && !archived && <CardColor id={card.id} color={card.color} />}
          </span>
        }
      >
        {owner && !archived ? <TitleEditor id={card.id} title={card.title} /> : <div style={{ fontSize: '1.1rem', fontWeight: 600 }}><Linked text={card.title} /></div>}

        {canSeeLog && (
          <div className="subtabs" role="tablist">
            <button role="tab" aria-selected={tab === 'details'} onClick={() => setTab('details')}>Detalhes</button>
            <button role="tab" aria-selected={tab === 'log'} onClick={() => setTab('log')}>Log</button>
          </div>
        )}

        {tab === 'log' && canSeeLog ? (
          <EventLog cardId={card.id} />
        ) : (
          <div className="card-grid">
            <div style={{ display: 'grid', gap: 16, alignContent: 'start', minWidth: 0 }}>
              <div className="meta-line">
                <span>Com <b style={{ fontWeight: 500, color: 'var(--fg)' }}>{owner ? you : card.ownerName}</b></span>
                {/* Item 79: quem criou a tarefa (a de origem, se ela veio por delegação) e quem delegou por último. */}
                {origin && <span>· Criada por {origin.creatorId === me.user.id ? you : origin.creatorName} em {dayOf(origin.createdAt)}</span>}
                {d && <span>· Delegada por {d.delegatorId === me.user.id ? you : d.delegatorName}{origin?.delegatedAt && ` em ${dayOf(origin.delegatedAt)}`}</span>}
                {card.transferredFrom && <span>· Transferida por {card.transferredFrom.name}</span>}
                {card.source === 'web' && <span>· Capturada da web</span>}
                {card.source === 'email' && <span>· Capturada do e-mail</span>}
                {card.source === 'trello' && <span>· Importada do Trello</span>}
                {card.source === 'arquivo' && <span>· Importada de arquivo do SyncTasks</span>}
                {card.source === 'assistente' && <span>· Criada pelo assistente (Claude)</span>}
                {d?.parentNum != null && <span>· Desdobramento da tarefa <span className="code">{cardNo(d.parentNum)}</span> de {d.delegatorId === me.user.id ? you : firstName(d.delegatorName)}</span>}
              </div>
              {!wide && owner && !archived && !card.inInbox && (
                <div className="mobile-quick">
                  <button data-guia="tarefa-concluir" className={`b ${card.completedAt ? '' : 'pri'}`} title={card.completedAt ? TIPS.uncomplete : TIPS.complete} onClick={toggleDone} disabled={busy || !canToggle}>
                    <Icon name="check" />{card.completedAt ? 'Desfazer conclusão' : 'Concluir'}
                  </button>
                  <DueEditor id={card.id} value={card.dueDate} time={card.dueTime} />
                </div>
              )}

              {owner && d?.noPass && !archived && (
                <div className="box attn"><Icon name="self" /> {d.delegatorId === me.user.id ? 'Você' : firstName(d.delegatorName)} pediu que você mesmo faça esta tarefa: ela não pode ser redelegada (nem delegada, nem transferida para um subordinado).</div>
              )}
              {d?.status === 'DECLINED' && (
                <div className="box attn"><b style={{ fontWeight: 500 }}>Justificativa da devolução:</b> “{d.declineReason}”</div>
              )}
              {/* Item 90: quem recebeu vê que a tarefa foi cobrada (e o recado). */}
              {owner && d?.nudgedAt && ['PENDING_ACCEPT', 'IN_PROGRESS'].includes(d.status) && !card.completedAt && (
                <div className="box attn nudge-box">
                  <Icon name="bell" />
                  <span>
                    <b style={{ fontWeight: 500 }}>{firstName(d.delegatorName)} cobrou esta tarefa.</b> {nudgeLine(d.nudgedAt, d.nudgeCount)}.
                    {d.nudgeMessage && <> “{d.nudgeMessage}”</>}
                  </span>
                </div>
              )}
              {card.child && (
                <div className="box">
                  <div className="meta-line" style={{ color: 'inherit' }}>
                    <Icon name="out" />
                    {/* Item 129: depois do ciente, a delegada não está mais com a pessoa: "Feita por". */}
                    <span>{card.child.status === 'ACKED' ? 'Feita por' : 'Delegada para'} <b style={{ fontWeight: 500 }}>{card.child.ownerName}</b></span>
                    <span className="code" title={`Número no quadro de ${firstName(card.child.ownerName)}`}>{cardNo(card.child.num)}</span>
                    <StatusPill status={delegationKey(card.child.status, card.child.reopened)} />
                  </div>
                  {owner && <button className="link" style={{ marginTop: 6 }} onClick={() => go(`/tarefa/${card.child!.cardId}`)}>Abrir a tarefa delegada</button>}
                  {owner && !archived && !['ACKED', 'CANCELED'].includes(card.child.status) && (
                    <NoPassToggle delegationId={card.child.delegationId} value={card.child.noPass} who={card.child.ownerName} />
                  )}
                  {/* U7 da revisão geral: os botões da delegação ficam lado a lado, numa linha só. */}
                  {owner && !archived && card.child.nudgedAt && ['PENDING_ACCEPT', 'IN_PROGRESS'].includes(card.child.status) && (
                    <p className="hint" style={{ margin: '6px 0 0' }}>{nudgeLine(card.child.nudgedAt, card.child.nudgeCount)}.</p>
                  )}
                  {owner && !archived && ['PENDING_ACCEPT', 'IN_PROGRESS', 'DECLINED'].includes(card.child.status) && (
                    <div className="child-acts">
                      {/* Itens 90 e 93: cobrar ou retomar a delegação em aberto daqui mesmo. Item 75: devolvida também se retoma. */}
                      {card.child.status !== 'DECLINED' && <button className="b sm" title={TIPS.nudge} onClick={() => setSub('nudgeChild')}><Icon name="bell" />Cobrar</button>}
                      <button className="b sm" title={card.child.status === 'DECLINED' ? TIPS.resume : TIPS.resumeOpen} onClick={() => resume(card.child!.delegationId)}><Icon name="undo" />Retomar</button>
                      {/* Item 48: cancelar a delegação daqui mesmo, da tarefa original (com Desfazer no aviso). */}
                      <button className="b sm danger" title={card.child.status === 'DECLINED' ? TIPS.cancelDeclined : TIPS.cancelOpen} onClick={() => setSub('cancelChild')}>Cancelar delegação</button>
                    </div>
                  )}
                </div>
              )}

              <Description id={card.id} text={card.description} editable={owner && !archived} />
              {loadingRest ? <p className="loading">Carregando checklist e comentários…</p> : (
                <>
                  <Checklist cardId={card.id} items={checklistItems} editable={owner && !archived} />
                  <Comments cardId={card.id} comments={comments} canPost={!archived && role !== 'auditor'} />
                </>
              )}
            </div>

            <aside className="card-side">
              {(wide || !owner || archived || card.inInbox) && <div className="field">
                <span className="label">Prazo</span>
                {owner && !archived ? <DueEditor id={card.id} value={card.dueDate} time={card.dueTime} /> : <span>{card.dueDate ? `${fullDate(card.dueDate)}${card.dueTime ? ` às ${card.dueTime}` : ''}` : 'Sem prazo'}</span>}
                {d?.suggestedDue && d.suggestedDue !== card.dueDate && <span className="hint">Sugerido: {fullDate(d.suggestedDue)}</span>}
                {owner && d && <span className="hint">Ao mudar, {firstName(d.delegatorName)} é avisado(a).</span>}
              </div>}
              {/* Item 103: repetir. Só tarefa própria (a recebida por delegação, quem delegou decide). */}
              {owner && !archived && !d && <RepeatField id={card.id} value={card.repeat} />}
              {(!owner || archived) && card.repeat && <div className="field"><span className="label">Repetir</span><span>{repeatLabel(card.repeat)}</span></div>}
              {/* Item 85: a prioridade é a posição na fase; digitar outra posição muda o quadro e fica no log. */}
              {owner && !archived && priority && <PriorityField cardId={card.id} p={priority} />}
              {owner && board && !archived && card.listId && <MoveTo cardId={card.id} boardId={board.id} listId={card.listId} />}
              {/* RN-08 e item 43: tarefa que tem ou teve delegação (menos a cancelada) não pode ser privada. */}
              {/* Item 72: só a própria pessoa decide o que é privado; o substituto não vê essa opção. */}
              {owner && !d && !card.child && !archived && !me.substitution.acting && (
                <label className="check">
                  <input type="checkbox" checked={card.isPrivate}
                    onChange={(e) => { const isPrivate = e.target.checked; run(() => patch(`/cards/${card.id}`, { isPrivate }), isPrivate ? 'Tarefa privada: nenhum superior vê.' : 'Tarefa visível.', { optimistic: () => changeCard(qc, card.id, { isPrivate }), scope: 'card' }); }} />
                  Privada
                </label>
              )}
              {/* Item 81: seguidores recebem o log da tarefa por e-mail. Privada não tem; o substituto não mexe. */}
              {followers && !card.isPrivate && (followers.length > 0 || (role !== 'auditor' && !archived && !me.substitution.acting)) && (
                <Followers cardId={card.id} list={followers} editable={role !== 'auditor' && !archived && !me.substitution.acting} />
              )}
              {role === 'delegator' && d && !archived && !['ACKED', 'CANCELED'].includes(d.status) && (
                <NoPassToggle delegationId={d.id} value={d.noPass} who={card.ownerName} />
              )}
              {(ownerActions || delegatorActions) && <div style={{ display: 'grid', gap: 6 }}>{ownerActions}{delegatorActions}</div>}
              {role === 'auditor' && <p className="hint">Você está vendo esta tarefa pelo acesso de auditoria.</p>}
              {archived && <p className="hint">{card.delegation?.status === 'CANCELED' ? 'Delegação cancelada.' : card.discarded ? 'Tarefa descartada da caixa de entrada.' : 'Tarefa arquivada.'}</p>}
              {archived && owner && !d && (
                <button className="b" disabled={busy} onClick={() => run(() => post(`/cards/${card.id}/unarchive`), card.discarded ? 'Tarefa desarquivada: de volta à caixa de entrada.' : 'Tarefa desarquivada: de volta ao quadro.')}>
                  <Icon name="undo" />Desarquivar
                </button>
              )}
              <ErrorText error={error} />
            </aside>
          </div>
        )}
      </Dialog>

      {sub === 'delegate' && <DelegateDialog card={card} fromInbox={card.inInbox} onClose={() => setSub(null)} />}
      {sub === 'transfer' && <TransferDialog card={card} onClose={() => { setSub(null); onClose(); }} />}
      {sub === 'decline' && <DeclineDialog card={card} onClose={() => { setSub(null); onClose(); }} />}
      {sub === 'reopen' && <ReopenDialog card={card} onClose={() => setSub(null)} />}
      {sub === 'redelegate' && <RedelegateDialog card={card} onClose={() => setSub(null)} />}
      {sub === 'accept' && <AcceptDialog card={card} onClose={() => setSub(null)} />}
      {sub === 'cancel' && (
        <ConfirmDialog title="Cancelar delegação" danger confirm="Cancelar delegação"
          text={d!.status === 'DECLINED'
            ? `Cancelar “${card.title}”? A delegação é encerrada e a sua tarefa continua no seu quadro, sem delegação, para você decidir o que fazer com ela.`
            : `Cancelar a delegação de “${card.title}”? ${firstName(card.ownerName)} é avisado(a) e a tarefa sai do quadro dessa pessoa. A sua tarefa continua no seu quadro, sem delegação, para você decidir o que fazer com ela.`}
          onConfirm={() => cancelDelegation(d!.id, card.ownerName, d!.status === 'DECLINED')}
          onClose={() => setSub(null)} />
      )}
      {sub === 'cancelChild' && card.child && (
        <ConfirmDialog title="Cancelar delegação" danger confirm="Cancelar delegação"
          text={card.child.status === 'DECLINED'
            ? `Cancelar a delegação de “${card.title}”, que ${firstName(card.child.ownerName)} devolveu? Esta tarefa continua no seu quadro, sem delegação, para você decidir o que fazer com ela.`
            : `Cancelar a delegação de “${card.title}”? ${firstName(card.child.ownerName)} é avisado(a) e a tarefa sai do quadro dessa pessoa. Esta tarefa continua no seu quadro, sem delegação, para você decidir o que fazer com ela.`}
          onConfirm={() => cancelDelegation(card.child!.delegationId, card.child!.ownerName, card.child!.status === 'DECLINED')}
          onClose={() => setSub(null)} />
      )}
      {sub === 'nudge' && d && (
        <NudgeDialog delegationId={d.id} num={d.parentNum ?? card.num} title={card.title} ownerName={card.ownerName}
          nudgedAt={d.nudgedAt} nudgeCount={d.nudgeCount} onClose={() => setSub(null)} />
      )}
      {sub === 'nudgeChild' && card.child && (
        <NudgeDialog delegationId={card.child.delegationId} num={card.num} title={card.title} ownerName={card.child.ownerName}
          nudgedAt={card.child.nudgedAt} nudgeCount={card.child.nudgeCount} onClose={() => setSub(null)} />
      )}
    </>
  );
}

function TitleEditor({ id, title }: { id: string; title: string }) {
  const [v, setV] = useState(title);
  const { run } = useAction();
  const qc = useQueryClient();
  useEffect(() => setV(title), [title]);
  const save = () => {
    const t = v.trim();
    if (t && t !== title) run(() => patch(`/cards/${id}`, { title: t }), undefined, { optimistic: () => changeCard(qc, id, { title: t }), scope: 'card' });
    else setV(title);
  };
  return (
    <input className="title-input" aria-label="Título" value={v} maxLength={200} onChange={(e) => setV(e.target.value)} onBlur={save}
      onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
  );
}

/* Item 70 (opção A): a descrição aparece como texto, com os links clicáveis; clicar fora de um link (ou em Editar) abre a caixa. */
function Description({ id, text, editable }: { id: string; text: string; editable: boolean }) {
  const [v, setV] = useState(text);
  const [editing, setEditing] = useState(false);
  const { run } = useAction();
  const qc = useQueryClient();
  useEffect(() => setV(text), [text]);
  if (!editable) return text ? <div><span className="label">Descrição</span><p className="desc-view ro"><Linked text={text} /></p></div> : null;
  if (!editing) {
    return (
      <div className="field">
        <div className="desc-head">
          <span className="label">Descrição</span>
          {text.trim() && <button type="button" className="link" onClick={() => setEditing(true)}>Editar</button>}
        </div>
        {/* Clicar num link abre o link; clicar no resto do texto (sem estar selecionando) abre a edição. */}
        <div className={`desc-view${text.trim() ? '' : ' empty'}`} data-testid="descricao"
          onClick={(e) => { if (!(e.target as HTMLElement).closest('a') && !window.getSelection()?.toString()) setEditing(true); }}>
          {text.trim() ? <Linked text={text} /> : <button type="button" className="desc-add" onClick={() => setEditing(true)}>Adicionar descrição: detalhes, contexto, links…</button>}
        </div>
      </div>
    );
  }
  return (
    <div className="field">
      <label htmlFor="c-desc">Descrição</label>
      <textarea id="c-desc" className="textarea" value={v} autoFocus onChange={(e) => setV(e.target.value)} placeholder="Detalhes, contexto, links… (Ctrl+Enter salva)"
        onFocus={(e) => { const n = e.currentTarget.value.length; e.currentTarget.setSelectionRange(n, n); }}
        onKeyDown={(e) => { if (isCtrlEnter(e)) { e.preventDefault(); e.currentTarget.blur(); } }}
        onBlur={() => { setEditing(false); if (v !== text) run(() => patch(`/cards/${id}`, { description: v }), 'Descrição salva.', { optimistic: () => changeCard(qc, id, { description: v }), scope: 'card' }); }} />
    </div>
  );
}

function DueEditor({ id, value, time }: { id: string; value: string | null; time: string | null }) {
  const { run } = useAction();
  const qc = useQueryClient();
  const set = (dueDate: string | null, msg: string) =>
    run(() => patch(`/cards/${id}`, { dueDate }), msg, { optimistic: () => changeCard(qc, id, dueDate ? { dueDate } : { dueDate, dueTime: null }), scope: 'card' });
  // Item 128: hora opcional. Grava ao sair do campo (ou Enter), para não gravar a hora pela metade enquanto se digita.
  const [hour, setHour] = useState(time ?? '');
  useEffect(() => setHour(time ?? ''), [time]);
  const setTime = (dueTime: string | null) => {
    if (dueTime === time) return;
    run(() => patch(`/cards/${id}`, { dueTime }), dueTime ? 'Hora do prazo atualizada.' : 'Hora do prazo removida.',
      { optimistic: () => changeCard(qc, id, { dueTime }), scope: 'card' });
  };
  const commit = () => { if (hour === '' || /^\d{2}:\d{2}$/.test(hour)) setTime(hour || null); };
  return (
    <div className="due-edit">
      <div style={{ display: 'flex', gap: 4 }}>
        <input type="date" data-guia="tarefa-prazo" className="input" aria-label="Prazo" value={value ?? ''}
          onChange={(e) => set(e.target.value || null, 'Prazo atualizado.')} />
        {value && <button className="b ghost icon" aria-label="Remover prazo" onClick={() => set(null, 'Prazo removido.')}><Icon name="x" /></button>}
      </div>
      {value && (
        <div className="due-hour">
          <input type="time" className="input" aria-label="Hora (opcional)" value={hour}
            onChange={(e) => setHour(e.target.value)} onBlur={commit}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } }} />
          {time ? <button className="b ghost icon" aria-label="Remover hora" onClick={() => { setHour(''); setTime(null); }}><Icon name="x" /></button>
            : <span className="hint">Hora (opcional)</span>}
        </div>
      )}
    </div>
  );
}

/** Item 103: ao concluir, o app cria a próxima com o próximo prazo. */
function RepeatField({ id, value }: { id: string; value: Repeat | null }) {
  const { run } = useAction();
  const qc = useQueryClient();
  const set = (repeat: Repeat | null) =>
    run(() => patch(`/cards/${id}`, { repeat }), repeat ? `Vai se repetir: ${repeatLabel(repeat).toLowerCase()}. Ao concluir, nasce a próxima.` : 'A tarefa não se repete mais.',
      { optimistic: () => changeCard(qc, id, { repeat }), scope: 'card' });
  const kind = value?.kind ?? '';
  const today = new Date();
  const dflt = (k: Repeat['kind']): Repeat =>
    k === 'uteis' ? { kind: k, n: null } : k === 'semanal' ? { kind: k, n: ((today.getDay() + 6) % 7) + 1 } : k === 'mensal' ? { kind: k, n: today.getDate() } : { kind: k, n: 7 };
  return (
    <div className="field">
      <label className="label" htmlFor={`rep-${id}`}>Repetir</label>
      <select id={`rep-${id}`} className="input" value={kind} onChange={(e) => set(e.target.value ? dflt(e.target.value as Repeat['kind']) : null)}>
        <option value="">Não se repete</option>
        <option value="uteis">Todo dia útil</option>
        <option value="semanal">Toda semana</option>
        <option value="mensal">Todo mês</option>
        <option value="dias">A cada N dias</option>
      </select>
      {value?.kind === 'semanal' && (
        <select className="input" aria-label="Dia da semana" value={value.n ?? 1} onChange={(e) => set({ kind: 'semanal', n: Number(e.target.value) })}>
          {WEEKDAYS.map((w, i) => <option key={w} value={i + 1}>{w[0].toUpperCase() + w.slice(1)}</option>)}
        </select>
      )}
      {value?.kind === 'mensal' && (
        <select className="input" aria-label="Dia do mês" value={value.n ?? 1} onChange={(e) => set({ kind: 'mensal', n: Number(e.target.value) })}>
          {Array.from({ length: 31 }, (_, i) => <option key={i} value={i + 1}>Dia {i + 1}{i + 1 > 28 ? ' (ou o último)' : ''}</option>)}
        </select>
      )}
      {value?.kind === 'dias' && (
        <div className="rep-n">
          <span>A cada</span>
          <input type="number" className="input" aria-label="Quantos dias" min={1} max={365} defaultValue={value.n ?? 7} key={value.n}
            onBlur={(e) => { const n = Math.round(Number(e.target.value)); if (n >= 1 && n <= 365 && n !== value.n) set({ kind: 'dias', n }); }}
            onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
          <span>dias</span>
        </div>
      )}
      {value && <span className="hint">Ao concluir, nasce a próxima com o próximo prazo.</span>}
    </div>
  );
}

function Checklist({ cardId, items, editable }: { cardId: string; items: CardDetail['checklistItems']; editable: boolean }) {
  const { run, error } = useAction();
  const qc = useQueryClient();
  const [text, setText] = useState('');
  if (!editable && !items.length) return null;
  const done = items.filter((i) => i.done).length;
  const add = async (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    if (await run(() => post(`/cards/${cardId}/checklist`, { text }))) setText('');
  };
  return (
    <div className="field">
      <span className="label" style={{ display: 'flex', justifyContent: 'space-between' }}>
        <span>Checklist</span>{items.length > 0 && <span className="cl">{done}/{items.length}</span>}
      </span>
      {items.length > 0 && <div className="progress" aria-hidden="true"><i style={{ width: `${(done / items.length) * 100}%` }} /></div>}
      <div className="checklist">
        {items.map((i) => (
          <div key={i.id} className={`it${i.done ? ' done' : ''}`}>
            <input type="checkbox" checked={i.done} disabled={!editable} aria-label={i.text}
              onChange={(e) => { const done = e.target.checked; run(() => patch(`/cards/${cardId}/checklist/${i.id}`, { done }), undefined, { optimistic: () => changeChecklistItem(qc, cardId, i.id, done), scope: 'card' }); }} />
            <ChecklistText cardId={cardId} id={i.id} text={i.text} editable={editable} />
            {editable && <button className="b ghost icon sm x" aria-label={`Remover “${i.text}”`} onClick={() => run(() => del(`/cards/${cardId}/checklist/${i.id}`))}><Icon name="x" /></button>}
          </div>
        ))}
      </div>
      {editable && (
        <form onSubmit={add} style={{ display: 'flex', gap: 6 }}>
          <input className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder="Adicionar item" aria-label="Novo item do checklist" maxLength={300} />
          <button className="b" type="submit">Adicionar</button>
        </form>
      )}
      <ErrorText error={error} />
    </div>
  );
}

/** Item 89: clicar no texto do item abre a edição; Enter ou clicar fora salva, Esc cancela. Vazio não salva. */
function ChecklistText({ cardId, id, text, editable }: { cardId: string; id: string; text: string; editable: boolean }) {
  const { run } = useAction();
  const qc = useQueryClient();
  const [draft, setDraft] = useState<string | null>(null);
  const ref = useRef<HTMLTextAreaElement>(null);
  const cancelled = useRef(false);
  const fit = () => { const t = ref.current; if (t) { t.style.height = 'auto'; t.style.height = `${t.scrollHeight}px`; } };
  useEffect(() => {
    if (draft === null) return;
    fit();
    const t = ref.current;
    if (t && document.activeElement !== t) { t.focus(); t.select(); }
  }, [draft]);
  if (!editable) return <span>{text}</span>;
  if (draft === null) {
    return (
      <span className="edit-text" role="button" tabIndex={0} title="Clique para editar" aria-label={`Editar “${text}”`}
        onClick={() => { cancelled.current = false; setDraft(text); }}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); cancelled.current = false; setDraft(text); } }}>{text}</span>
    );
  }
  const save = () => {
    if (cancelled.current) return;
    const next = draft.replace(/\s+/g, ' ').trim();
    setDraft(null);
    if (!next || next === text) return;
    run(() => patch(`/cards/${cardId}/checklist/${id}`, { text: next }), undefined, { optimistic: () => changeChecklistText(qc, cardId, id, next), scope: 'card' });
  };
  return (
    <textarea ref={ref} className="input cl-edit" rows={1} value={draft} maxLength={300} aria-label="Editar item do checklist"
      onChange={(e) => { setDraft(e.target.value); fit(); }}
      onBlur={save}
      onKeyDown={(e) => {
        if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); }
        else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancelled.current = true; setDraft(null); }
      }} />
  );
}

function Comments({ cardId, comments, canPost }: { cardId: string; comments: CardDetail['comments']; canPost: boolean }) {
  const { run, busy, error } = useAction();
  const [body, setBody] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [removing, setRemoving] = useState<CardDetail['comments'][number] | null>(null);
  const [showDone, setShowDone] = useState(false);
  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (!body.trim()) return;
    if (await run(() => post(`/cards/${cardId}/comments`, { body }))) setBody('');
  };
  // Item 124: comentários concluídos ficam recolhidos numa linha (clicar mostra).
  const done = comments.filter((c) => c.doneAt);
  const visible = showDone ? comments : comments.filter((c) => !c.doneAt);
  return (
    <div className="field">
      <span className="label">Comentários</span>
      {comments.length === 0 && <p className="hint">Nenhum comentário.</p>}
      {done.length > 0 && (
        <button type="button" className="linkish cmt-donebar" aria-expanded={showDone} onClick={() => setShowDone(!showDone)}>
          {showDone ? '▾' : '▸'} {done.length === 1 ? '1 comentário concluído' : `${done.length} comentários concluídos`} ({showDone ? 'esconder' : 'mostrar'})
        </button>
      )}
      <div className="comments">
        {visible.map((c) => (
          <div key={c.id} className={`cmt${c.doneAt ? ' done' : ''}${c.deletedAt ? ' gone' : ''}`} data-id={c.id}>
            <Avatar name={c.authorName} />
            <div>
              <div className="who2">
                <b>{c.authorName}</b>{c.viaName && <span className="hint"> (escrito por {c.viaName}, substituto)</span>} · <time title={dateTime(c.createdAt)}>{relative(c.createdAt)}</time>
                {c.editedAt && <span className="cmt-ed" title={`Editado em ${dateTime(c.editedAt)}`}> · editado</span>}
                {c.doneAt && <span className="cmt-ok" title={dateTime(c.doneAt)}><Icon name="check" />Concluído{c.doneByName ? ` por ${firstName(c.doneByName)}` : ''} · {relative(c.doneAt)}</span>}
              </div>
              {c.deletedAt ? (
                <p className="cmt-gone">Comentário excluído{c.deletedByName ? ` por ${firstName(c.deletedByName)}` : ''} · <time title={dateTime(c.deletedAt)}>{relative(c.deletedAt)}</time></p>
              ) : editing === c.id ? (
                <CommentEdit cardId={cardId} comment={c} onDone={() => setEditing(null)} />
              ) : (
                <p><Linked text={c.body} /></p>
              )}
              {!c.deletedAt && editing !== c.id && (c.canDone || c.canEdit || c.canDelete) && (
                <div className="cmt-acts">
                  {c.canDone && (
                    <button type="button" disabled={busy} aria-label={c.doneAt ? 'Reabrir comentário' : 'Concluir comentário'} onClick={() => run(() => post(`/cards/${cardId}/comments/${c.id}/done`, { done: !c.doneAt }))}>
                      {c.doneAt ? 'Reabrir' : <><Icon name="check" />Concluir</>}
                    </button>
                  )}
                  {c.canEdit && <button type="button" aria-label="Editar comentário" onClick={() => setEditing(c.id)}>Editar</button>}
                  {c.canDelete && <button type="button" aria-label="Excluir comentário" onClick={() => setRemoving(c)}>Excluir</button>}
                </div>
              )}
            </div>
          </div>
        ))}
      </div>
      {canPost && (
        <form onSubmit={send} style={{ display: 'grid', gap: 6 }}>
          <textarea className="textarea" style={{ minHeight: '3.2rem' }} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Escreva um comentário (Ctrl+Enter envia)" aria-label="Novo comentário"
            onKeyDown={(e) => { if (isCtrlEnter(e)) { e.preventDefault(); e.currentTarget.form?.requestSubmit(); } }} />
          <div><button className="b" type="submit" disabled={busy || !body.trim()}><Icon name="comment" />Comentar</button></div>
        </form>
      )}
      <ErrorText error={error} />
      {removing && (
        <ConfirmDialog title="Excluir comentário" danger confirm="Excluir"
          text="Excluir este comentário? Ele some da tarefa e fica “Comentário excluído”. O texto continua guardado no log da tarefa."
          onConfirm={() => del(`/cards/${cardId}/comments/${removing.id}`)}
          onClose={() => setRemoving(null)} />
      )}
    </div>
  );
}

/** Item 124: editar o próprio comentário no lugar. Ctrl+Enter ou Salvar grava; Esc ou Cancelar desiste. */
function CommentEdit({ cardId, comment, onDone }: { cardId: string; comment: CardDetail['comments'][number]; onDone: () => void }) {
  const { run, busy, error } = useAction();
  const [text, setText] = useState(comment.body);
  const save = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!text.trim()) return;
    if (text.trim() === comment.body) return onDone();
    if (await run(() => patch(`/cards/${cardId}/comments/${comment.id}`, { body: text }))) onDone();
  };
  return (
    <form onSubmit={save} className="cmt-edit">
      <textarea className="textarea" autoFocus value={text} onChange={(e) => setText(e.target.value)} aria-label="Texto do comentário"
        onFocus={(e) => e.currentTarget.setSelectionRange(e.currentTarget.value.length, e.currentTarget.value.length)}
        onKeyDown={(e) => {
          if (isCtrlEnter(e)) { e.preventDefault(); void save(); }
          else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onDone(); }
        }} />
      <div className="cmt-edit-row">
        <button className="b" type="submit" disabled={busy || !text.trim()}>Salvar</button>
        <button className="b ghost" type="button" onClick={onDone}>Cancelar</button>
        <span className="hint">Ctrl+Enter salva · Esc cancela</span>
      </div>
      <ErrorText error={error} />
    </form>
  );
}

/** Item 41: só quem delegou liga ou desliga a marca; cada mudança vai para o log. */
function NoPassToggle({ delegationId, value, who }: { delegationId: string; value: boolean; who: string }) {
  const { run, busy, error } = useAction();
  return (
    <div style={{ marginTop: 6 }}>
      <label className="check" data-tip={`Se marcada, ${firstName(who)} precisa fazer a tarefa: não pode delegá-la nem transferi-la para um subordinado.`}>
        <input type="checkbox" checked={value} disabled={busy}
          onChange={(e) => run(() => post(`/delegations/${delegationId}/no-pass`, { noPass: e.target.checked }),
            e.target.checked ? `${firstName(who)} foi avisado(a): a tarefa não pode ser redelegada.` : `${firstName(who)} foi avisado(a): a tarefa pode ser redelegada.`)} />
        Não pode ser redelegada
      </label>
      <ErrorText error={error} />
    </div>
  );
}

/* ---------- cor do cartão (item 38) ---------- */
function CardColor({ id, color }: { id: string; color: string | null }) {
  const [open, setOpen] = useState(false);
  const { run, error } = useAction();
  const qc = useQueryClient();
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc, true);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc, true); };
  }, [open]);
  const pick = async (c: string | null) => {
    setOpen(false);
    if (c !== color) await run(() => patch(`/cards/${id}`, { color: c }), c ? 'Cor do cartão alterada.' : 'Cartão sem cor.', { optimistic: () => changeCard(qc, id, { color: c }), scope: 'card' });
  };
  return (
    <span className="cc-wrap" ref={ref}>
      <button className="b sm ghost" aria-expanded={open} aria-haspopup="true" onClick={() => setOpen(!open)} data-tip="Cor deste cartão no quadro (só você vê)">
        {color ? <span className={`swatch card-tone bc-${color}`} aria-hidden="true" /> : <Icon name="drop" />}Cor
      </button>
      {open && (
        <div className="cc-pop swatches" role="radiogroup" aria-label="Cor do cartão">
          <button role="radio" aria-checked={!color} className="sw-opt" onClick={() => pick(null)}>
            <span className="swatch big none" aria-hidden="true" />Sem cor
          </button>
          {CARD_COLORS.map((c) => (
            <button key={c.id} role="radio" aria-checked={color === c.id} className="sw-opt" onClick={() => pick(c.id)}>
              <span className={`swatch big card-tone bc-${c.id}`} aria-hidden="true" />{c.label}
            </button>
          ))}
        </div>
      )}
      <ErrorText error={error} />
    </span>
  );
}

/** Item 81: e-mails @nerus.com.br que acompanham a tarefa; cada novidade do log vai para eles por e-mail. */
function Followers({ cardId, list, editable }: { cardId: string; list: Follower[]; editable: boolean }) {
  const [email, setEmail] = useState('');
  const { run, busy, error, setError } = useAction();
  const add = async (e: FormEvent) => {
    e.preventDefault();
    const v = email.trim().toLowerCase();
    if (!v) return;
    if (!/^[^\s@]+@nerus\.com\.br$/.test(v)) { setError(new Error('Só e-mails @nerus.com.br podem seguir a tarefa.')); return; }
    if (await run(() => post(`/cards/${cardId}/followers`, { email: v }), `${v} passa a seguir a tarefa.`)) setEmail('');
  };
  return (
    <div className="field">
      <span className="label" title="Recebem por e-mail cada novidade da tarefa, com o log completo">Seguidores</span>
      {list.length > 0 && (
        <div className="followers" style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
          {list.map((f) => (
            <span key={f.email} className="chip" title={`Incluído por ${f.addedByName}`}>
              {f.email}
              {editable && (
                <button type="button" aria-label={`Tirar ${f.email}`} disabled={busy}
                  onClick={() => run(() => post(`/cards/${cardId}/followers/remove`, { email: f.email }), `${f.email} deixou de seguir a tarefa.`)}>
                  <Icon name="x" />
                </button>
              )}
            </span>
          ))}
        </div>
      )}
      {editable && (
        <form onSubmit={add} style={{ display: 'flex', gap: 4 }}>
          <input className="input" type="email" aria-label="E-mail do seguidor" placeholder="nome@nerus.com.br" value={email} maxLength={200} style={{ flex: 1, minWidth: 0 }}
            onChange={(e) => { setEmail(e.target.value); setError(null); }} />
          <button className="b sm" type="submit" disabled={busy || !email.trim()} style={{ width: 'auto' }}>Incluir</button>
        </form>
      )}
      {editable && <span className="hint">Recebem por e-mail cada novidade da tarefa, com o log completo.</span>}
      <ErrorText error={error} />
    </div>
  );
}

/* ---------- log ---------- */
interface Ev { id: number; type: string; before: any; after: any; created_at: string; actor_name: string | null; via_name: string | null }

const df = (v: string | null | undefined) => (v ? fullDate(v) : 'sem prazo');
const cut = (s: string) => (s.length > 220 ? `${s.slice(0, 220)}…` : s);

function describe(e: Ev): { text: string; change?: string } {
  const a = e.after ?? {}, b = e.before ?? {};
  switch (e.type) {
    case 'created': return a.repeatFrom ? { text: 'criou a tarefa pela repetição', change: `Repete a #${a.repeatFrom.num}` } : { text: 'criou a tarefa' };
    case 'repeat_changed': return { text: a.repeat ? 'passou a repetir a tarefa' : 'tirou a repetição', change: a.repeat ? repeatLabel(a.repeat) : undefined };
    case 'repeat_next': return { text: 'concluiu; a próxima repetição foi criada', change: `#${a.num}, prazo ${df(a.dueDate)}` };
    case 'imported': return { text: `importou a tarefa do ${a.source}`, change: `Quadro “${a.board}” · lista “${a.list}”` };
    case 'title_changed': return { text: 'alterou o título', change: `“${b.title}” → “${a.title}”` };
    case 'description_changed': return { text: 'alterou a descrição', change: `“${cut(b.description || '')}” → “${cut(a.description || '')}”` };
    case 'due_changed': return { text: 'alterou o prazo', change: `${df(b.dueDate)}${b.dueTime ? ` ${b.dueTime}` : ''} → ${df(a.dueDate)}${a.dueTime ? ` ${a.dueTime}` : ''}` };
    case 'privacy_changed': return { text: a.isPrivate ? 'tornou a tarefa privada' : a.reason === 'delegated' ? 'tornou a tarefa visível (tarefa delegada não pode ser privada)' : 'tornou a tarefa visível' };
    case 'no_pass_changed': return { text: a.noPass ? 'marcou que a tarefa não pode ser redelegada' : 'liberou redelegar a tarefa' };
    case 'moved': return a.board ? { text: `moveu para outro quadro`, change: `“${b.board} · ${b.list}”${b.num ? ` (#${b.num})` : ''} → “${a.board} · ${a.list}”${a.num ? ` (#${a.num})` : ''}` } : { text: `moveu de “${b.list}” para “${a.list}”` };
    case 'captured': return { text: a.email ? 'capturou do e-mail' : 'capturou da web', change: a.url ?? undefined };
    case 'accepted': return { text: `aceitou e colocou em “${a.board} · ${a.list}”${a.num ? ` (#${a.num})` : ''}` };
    case 'checklist_added': return { text: 'adicionou item ao checklist', change: `“${a.text}”` };
    case 'checklist_edited': return { text: 'editou item do checklist', change: `“${b.text}” → “${a.text}”` };
    case 'checklist_checked': return { text: 'marcou item do checklist', change: `“${a.text}”` };
    case 'checklist_unchecked': return { text: 'desmarcou item do checklist', change: `“${a.text}”` };
    case 'checklist_removed': return { text: 'removeu item do checklist', change: `“${b.text}”` };
    case 'comment_added': return { text: 'comentou', change: `“${cut(a.body)}”` };
    case 'comment_edited': return { text: 'editou um comentário', change: `“${cut(b.body)}” → “${cut(a.body)}”` };
    case 'comment_deleted': return { text: 'excluiu um comentário', change: `“${cut(b.body)}”` };
    case 'comment_done': return { text: 'marcou um comentário como concluído', change: `“${cut(a.body)}”` };
    case 'comment_undone': return { text: 'reabriu um comentário', change: `“${cut(a.body)}”` };
    case 'delegated': return { text: `delegou para ${a.to}`, change: `Prazo sugerido: ${df(a.suggestedDue)}${a.parentNum ? ` · origem #${a.parentNum}` : a.parentCode ? ` · origem ${a.parentCode}` : ''}${a.noPass ? ' · não pode ser redelegada' : ''}` };
    case 'delegated_down': return { text: `delegou para baixo: ${a.to}`, change: a.childNum ? `#${a.childNum}` : a.childCode };
    case 'declined': return { text: 'devolveu a tarefa', change: `“${a.reason}”` };
    // Item 129: conclusão e arquivamento automáticos, ao dar ciente na delegada ou na faxina da administração.
    case 'completed': return a?.auto ? { text: a.auto === 'ack' ? 'deu ciente na tarefa delegada: esta foi concluída junto' : 'concluiu a tarefa na faxina das que ficaram abertas depois do ciente', change: a.childNum ? `delegada #${a.childNum}` : undefined } : { text: 'concluiu a tarefa' };
    case 'completion_undone': return { text: 'desfez a conclusão' };
    case 'archived': return a?.auto ? { text: a.auto === 'ack' ? 'arquivou a tarefa junto com o ciente' : 'arquivou a tarefa na faxina das que ficaram abertas depois do ciente' } : { text: a.undo ? 'desfez a criação (tarefa arquivada)' : 'arquivou a tarefa' };
    case 'unarchived': return { text: a.inbox ? 'desarquivou a tarefa (de volta à caixa de entrada)' : 'desarquivou a tarefa' };
    case 'priority_changed': return { text: 'mudou a prioridade na fase', change: `${b.rank}º → ${a.rank}º` };
    case 'discarded': return a.mergedInto ? { text: `mesclou esta tarefa na #${a.mergedInto}`, change: `“${cut(a.mergedIntoTitle)}”` } : { text: a.board ? 'descartou a tarefa, sem concluir' : 'descartou a tarefa da caixa de entrada' };
    // Item 132: tarefas parecidas.
    case 'merged': return { text: `mesclou nesta tarefa a #${a.fromNum}`, change: `“${cut(a.fromTitle)}”${a.itemIds?.length ? ` · ${a.itemIds.length} item(ns) do checklist` : ''}` };
    case 'merge_undone': return { text: `desfez a mescla da #${a.fromNum}`, change: `“${cut(a.fromTitle)}”` };
    case 'acked': return { text: 'deu ciente: tarefa arquivada' };
    case 'reopened': return { text: 'reabriu a tarefa', change: `“${a.reason}”` };
    case 'canceled': return { text: a?.cascade ? 'cancelou a tarefa de origem: esta delegação foi cancelada junto' : 'cancelou a delegação' };
    case 'child_canceled': return { text: a.archived ? 'cancelou a delegação devolvida e arquivou a tarefa' : 'cancelou a delegação para baixo', change: a.childNum ? `#${a.childNum}` : a.childCode };
    case 'resumed': return { text: a.open ? 'retomou a tarefa (delegação encerrada)' : 'retomou a tarefa devolvida (delegação encerrada)' };
    case 'child_resumed': return { text: a.open ? 'retomou a tarefa delegada' : a.inbox ? 'retomou a tarefa devolvida: voltou para a caixa de entrada' : 'retomou a tarefa devolvida', change: a.childNum ? `#${a.childNum}` : undefined };
    case 'nudged': return { text: `cobrou ${a.to}${a.count > 1 ? ` (${a.count}ª vez)` : ''}`, change: a.message ? `“${cut(a.message)}”` : undefined };
    case 'cancel_undone': return { text: a?.cascade ? 'desfez o cancelamento da tarefa de origem: esta delegação voltou junto' : 'desfez o cancelamento da delegação' };
    case 'child_cancel_undone': return { text: 'desfez o cancelamento da delegação para baixo', change: a.childNum ? `#${a.childNum}` : undefined };
    case 'redelegated': return { text: `redelegou para ${a.to}`, change: `Prazo sugerido: ${df(a.suggestedDue)}${a.noPass ? ' · não pode ser redelegada' : ''}` };
    case 'transferred': return { text: `transferiu de ${b.owner} para ${a.owner}`, change: a.reason === 'deactivated' ? `${b.owner} foi desativado(a); a tarefa foi para a caixa de entrada de ${a.owner}` : undefined };
    case 'follower_added': return { text: 'incluiu um seguidor', change: a.email };
    case 'follower_removed': return a.self ? { text: 'deixou de seguir a tarefa (pelo link do e-mail)', change: b.email } : { text: 'tirou um seguidor', change: b.email };
    case 'management_transferred': return { text: 'transferência de gestão', change: `Acompanhamento passou de ${b.delegator ?? '—'} para ${a.delegator}` };
    default: return { text: e.type };
  }
}

function EventLog({ cardId }: { cardId: string }) {
  const q = useQuery({ queryKey: ['events', cardId], queryFn: () => get<Ev[]>(`/cards/${cardId}/events`) });
  if (q.isLoading) return <p className="loading">Carregando o log…</p>;
  if (q.error) return <ErrorText error={q.error} />;
  return (
    <div>
      <p className="hint" style={{ marginBottom: 8 }}>Registro completo e imutável. Visível para administração, CEO e diretoria.</p>
      <ol className="log">
        {q.data!.map((e) => {
          const d = describe(e);
          return (
            <li key={e.id}>
              <time>{dateTime(e.created_at)}</time>
              <span><b style={{ fontWeight: 500 }}>{e.actor_name ?? 'Sistema'}</b>{e.via_name && <> (por {e.via_name}, substituto)</>} {d.text}{d.change && <span className="chg">{d.change}</span>}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** Item 85: prioridade = posição da tarefa na fase (1º é o topo). */
function PriorityField({ cardId, p }: { cardId: string; p: { listName: string; rank: number; total: number } }) {
  const [v, setV] = useState(String(p.rank));
  const { run, busy } = useAction();
  useEffect(() => setV(String(p.rank)), [p.rank]);
  const n = Math.round(Number(v));
  const valid = v.trim() !== '' && Number.isFinite(n) && n >= 1;
  const saveIt = (rank: number) => {
    const r = Math.min(rank, p.total);
    if (r === p.rank) { setV(String(p.rank)); return; }
    run(() => post(`/cards/${cardId}/priority`, { rank: r }), `Prioridade: ${r}ª de ${p.total} em “${p.listName}”.`);
  };
  return (
    <div className="field">
      <span className="label">Prioridade em “{p.listName}”</span>
      <div className="prio-field">
        <input className="input" type="number" min={1} max={p.total} value={v} aria-label="Prioridade (1 é a mais importante)" disabled={busy || p.total < 2}
          onChange={(e) => setV(e.target.value)} onBlur={() => (valid ? saveIt(n) : setV(String(p.rank)))}
          onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
        <span>de {p.total}</span>
      </div>
      <span className="hint">1 é a primeira da fase. Digite outra posição e tecle Enter.</span>
    </div>
  );
}

/** Itens 16 e 10: mover para qualquer quadro e fase da pessoa, ou para o topo/fim da fase atual. */
function MoveTo({ cardId, boardId, listId }: { cardId: string; boardId: string; listId: string }) {
  const { run, busy } = useAction();
  const qc = useQueryClient();
  const boards = useQuery({ queryKey: ['boards'], queryFn: () => get<{ id: string; name: string }[]>('/boards') });
  const [targetBoard, setTargetBoard] = useState(boardId);
  const lists = useQuery({ queryKey: ['board', targetBoard], queryFn: () => get<{ lists: { id: string; name: string }[] }>(`/boards/${targetBoard}`) });
  const [targetList, setTargetList] = useState(listId);
  useEffect(() => { setTargetBoard(boardId); setTargetList(listId); }, [boardId, listId]);
  const options = lists.data?.lists ?? [];
  const chosenList = options.some((l) => l.id === targetList) ? targetList : options[0]?.id ?? '';
  const changed = targetBoard !== boardId || chosenList !== listId;
  const boardName = boards.data?.find((b) => b.id === targetBoard)?.name;
  const listName = options.find((l) => l.id === chosenList)?.name;
  return (
    <div className="field">
      <span className="label">Mover para</span>
      <select className="select input" aria-label="Quadro" value={targetBoard} onChange={(e) => setTargetBoard(e.target.value)}>
        {boards.data?.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
      </select>
      <select className="select input" aria-label="Fase" value={chosenList} onChange={(e) => setTargetList(e.target.value)}>
        {options.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
      </select>
      {changed ? (
        <button className="b" disabled={busy || !chosenList}
          onClick={() => run(() => post(`/cards/${cardId}/move`, { listId: chosenList }), `Tarefa movida para ${targetBoard !== boardId ? `“${boardName}” · ` : ''}“${listName}”.`,
            // Item 54: no mesmo quadro, o cartão já muda de fase na tela (vai para o fim dela, como no servidor).
            targetBoard === boardId ? { optimistic: () => changeCard(qc, cardId, { listId: chosenList, position: Number.MAX_SAFE_INTEGER }) } : undefined)}>
          <Icon name="move" />Mover
        </button>
      ) : (
        <div style={{ display: 'flex', gap: 4 }}>
          <button className="b sm" style={{ flex: 1 }} disabled={busy} onClick={() => run(() => post(`/cards/${cardId}/move`, { listId, place: 'top' }), 'Tarefa no topo da fase.', { optimistic: () => changeCard(qc, cardId, { position: -Number.MAX_SAFE_INTEGER }), scope: 'card' })}>Para o topo</button>
          <button className="b sm" style={{ flex: 1 }} disabled={busy} onClick={() => run(() => post(`/cards/${cardId}/move`, { listId, place: 'end' }), 'Tarefa no fim da fase.', { optimistic: () => changeCard(qc, cardId, { position: Number.MAX_SAFE_INTEGER }), scope: 'card' })}>Para o fim</button>
        </div>
      )}
    </div>
  );
}
