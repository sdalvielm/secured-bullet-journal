import { describe, expect, it } from 'vitest';
import { addDays, formatDue, isValidDateStr, monthGrid } from '../../src/lib/dates.js';
import { parseQuickAdd } from '../../src/lib/quickadd.js';

const TODAY = '2026-12-27'; // Sunday

describe('quick add', () => {
  it('parses every token type', () => {
    const r = parseQuickAdd('Call plumber @Home #house #Urgent !high due:fri at:9:30', TODAY);
    expect(r).toMatchObject({
      title: 'Call plumber',
      context: 'home',
      tags: ['house', 'urgent'],
      priority: 3,
      due: '2027-01-01',
      dueTime: '09:30',
    });
  });

  it('relative and absolute dates', () => {
    expect(parseQuickAdd('x due:today', TODAY).due).toBe(TODAY);
    expect(parseQuickAdd('x due:tom', TODAY).due).toBe('2026-12-28');
    expect(parseQuickAdd('x due:+3d', TODAY).due).toBe('2026-12-30');
    expect(parseQuickAdd('x due:+2w', TODAY).due).toBe('2027-01-10');
    expect(parseQuickAdd('x due:sunday', TODAY).due).toBe(TODAY); // today counts
    expect(parseQuickAdd('x due:mon', TODAY).due).toBe('2026-12-28');
    expect(parseQuickAdd('x due:2027-03-05', TODAY).due).toBe('2027-03-05');
  });

  it('priority aliases', () => {
    expect(parseQuickAdd('a !med', TODAY).priority).toBe(2);
    expect(parseQuickAdd('a !1', TODAY).priority).toBe(1);
    expect(parseQuickAdd('a !L', TODAY).priority).toBe(1);
  });

  it('leaves non-tokens in the title', () => {
    const r = parseQuickAdd('Email bob@example.com about C# and !important due:someday 50% #', TODAY);
    expect(r.title).toBe('Email bob@example.com about C# and !important due:someday 50% #');
    expect(r).toMatchObject({ context: null, tags: [], priority: 0, due: null });
  });

  it('dedupes tags; last context wins; time alone implies today', () => {
    const r = parseQuickAdd('a #x #X @one @two at:14:00', TODAY);
    expect(r.tags).toEqual(['x']);
    expect(r.context).toBe('two');
    expect(r.due).toBe(TODAY);
  });
});

describe('dates', () => {
  it('validates dates strictly', () => {
    expect(isValidDateStr('2026-02-28')).toBe(true);
    expect(isValidDateStr('2026-02-31')).toBe(false);
    expect(isValidDateStr('26-1-1')).toBe(false);
  });
  it('adds days across month/year boundaries', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28');
  });
  it('month grid is 6 weeks starting on the configured weekday', () => {
    const g = monthGrid(2026, 11, 1); // December 2026, Monday start
    expect(g).toHaveLength(42);
    expect(g[0].date).toBe('2026-11-30'); // Monday
    expect(g.find((c) => c.inMonth).date).toBe('2026-12-01');
    expect(monthGrid(2026, 11, 0)[0].date).toBe('2026-11-29'); // Sunday start
  });
  it('formats relative due labels', () => {
    expect(formatDue(TODAY, TODAY)).toBe('Today');
    expect(formatDue('2026-12-28', TODAY)).toBe('Tomorrow');
    expect(formatDue('2026-12-26', TODAY)).toBe('Yesterday');
  });
});
