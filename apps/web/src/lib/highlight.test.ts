import { describe, it, expect } from 'vitest';
import { dueTone, isLateDue, nowHm } from './format';

const T = '2026-11-13';
const c = (dueDate: string | null, extra: object = {}) => ({ dueDate, completedAt: null, archivedAt: null, child: null, ...extra });

describe('item 94: qual destaque cada tarefa recebe', () => {
  it('atrasada, hoje, futura e sem prazo', () => {
    expect(dueTone(c('2026-11-12'), T)).toBe(' hl-late');
    expect(dueTone(c(T), T)).toBe(' hl-today');
    expect(dueTone(c('2026-11-14'), T)).toBe('');
    expect(dueTone(c(null), T)).toBe('');
  });
  it('concluída, arquivada ou aguardando o seu ciente não é pintada; devolvida e em andamento são', () => {
    expect(dueTone(c('2026-11-01', { completedAt: '2026-11-02T10:00:00Z' }), T)).toBe('');
    expect(dueTone(c('2026-11-01', { archivedAt: '2026-11-02T10:00:00Z' }), T)).toBe('');
    expect(dueTone(c('2026-11-01', { child: { status: 'AWAITING_ACK' } }), T)).toBe('');
    expect(dueTone(c('2026-11-01', { child: { status: 'DECLINED' } }), T)).toBe(' hl-late');
    expect(dueTone(c(T, { child: { status: 'IN_PROGRESS' } }), T)).toBe(' hl-today');
  });
});

describe('item 128: hora do prazo', () => {
  it('a de hoje com hora fica atrasada quando a hora passa', () => {
    expect(isLateDue({ dueDate: T, dueTime: '14:00' }, T, '13:59')).toBe(false);
    expect(isLateDue({ dueDate: T, dueTime: '14:00' }, T, '14:00')).toBe(false);
    expect(isLateDue({ dueDate: T, dueTime: '14:00' }, T, '14:01')).toBe(true);
    expect(isLateDue({ dueDate: T, dueTime: null }, T, '23:59')).toBe(false);
    expect(isLateDue({ dueDate: '2026-11-14', dueTime: '00:00' }, T, '23:59')).toBe(false);
  });
  it('hora de agora em Brasília, 24 h', () => {
    expect(nowHm(new Date('2026-11-13T17:05:00Z'))).toBe('14:05');
    expect(nowHm(new Date('2026-11-14T02:30:00Z'))).toBe('23:30');
  });
});
