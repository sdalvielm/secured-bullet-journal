import { describe, expect, it } from 'vitest';
import { defaultFilters, normalizeTodo } from '../../src/lib/doc.js';
import { activeFilterCount, collectFacets, groupTodos, matchesFilters, runQuery, sortTodos } from '../../src/lib/query.js';

const TODAY = '2026-12-27'; // a Sunday
let n = 0;
const todo = (title, extra = {}) =>
  normalizeTodo({ id: 'id' + String(++n).padStart(3, '0'), title, createdAt: `2026-01-${String(n).padStart(2, '0')}`, ...extra });

const list = [
  todo('Pay rent', { due: '2026-12-26', priority: 3, context: 'home', tags: ['bills'] }),
  todo('Call mum', { due: TODAY, priority: 1, context: 'phone', tags: ['family'] }),
  todo('Write report', { due: '2026-12-30', priority: 2, context: 'work', tags: ['q1', 'writing'] }),
  todo('Plan trip', { due: '2027-02-10', context: 'home', tags: ['travel', 'family'] }),
  todo('Read book', { tags: ['leisure'] }),
  todo('Old done', { due: '2026-12-01', done: true, priority: 3, context: 'work' }),
  todo('Deleted', { deleted: true }),
];

const titles = (arr) => arr.map((t) => t.title);
const filt = (patch) => titles(list.filter((t) => matchesFilters(t, { ...defaultFilters(), ...patch }, TODAY)));

describe('filters', () => {
  it('status', () => {
    expect(filt({})).toHaveLength(5);
    expect(filt({ status: 'done' })).toEqual(['Old done']);
    expect(filt({ status: 'all' })).toHaveLength(6); // never deleted
  });

  it('due buckets', () => {
    expect(filt({ due: 'overdue' })).toEqual(['Pay rent']);
    expect(filt({ due: 'overdue', status: 'all' })).toEqual(['Pay rent']); // done tasks are never overdue
    expect(filt({ due: 'today' })).toEqual(['Call mum']);
    expect(filt({ due: 'next7' })).toEqual(['Call mum', 'Write report']);
    expect(filt({ due: 'month' })).toEqual(['Pay rent', 'Call mum', 'Write report']);
    expect(filt({ due: 'nodate' })).toEqual(['Read book']);
    expect(filt({ due: 'range', dueFrom: '2026-12-27', dueTo: '2026-12-27' })).toEqual(['Call mum']);
  });

  it('priority, context, tags any/all, text', () => {
    expect(filt({ priorities: [3, 2] })).toEqual(['Pay rent', 'Write report']);
    expect(filt({ contexts: ['home'] })).toEqual(['Pay rent', 'Plan trip']);
    expect(filt({ tags: ['family', 'bills'] })).toEqual(['Pay rent', 'Call mum', 'Plan trip']);
    expect(filt({ tags: ['travel', 'family'], tagMode: 'all' })).toEqual(['Plan trip']);
    expect(filt({ text: 'REPORT' })).toEqual(['Write report']);
    expect(filt({ text: 'leisure' })).toEqual(['Read book']); // tags are searchable
    expect(filt({ text: 'call mum' })).toEqual(['Call mum']);
  });

  it('combines filters with AND', () => {
    expect(filt({ contexts: ['home'], tags: ['family'] })).toEqual(['Plan trip']);
    expect(activeFilterCount({ ...defaultFilters(), contexts: ['home'], tags: ['x'], text: 'a' })).toBe(3);
    expect(activeFilterCount(defaultFilters())).toBe(0);
  });
});

describe('sorting', () => {
  const open = list.filter((t) => !t.deleted);
  it('smart: open first, due asc (no date last), then priority', () => {
    expect(titles(sortTodos(open, { key: 'smart' }))).toEqual([
      'Pay rent', 'Call mum', 'Write report', 'Plan trip', 'Read book', 'Old done',
    ]);
  });
  it('due desc keeps undated last', () => {
    expect(titles(sortTodos(open, { key: 'due', dir: 'desc' })).slice(0, 5)).toEqual([
      'Plan trip', 'Write report', 'Call mum', 'Pay rent', 'Read book',
    ]);
  });
  it('priority: high first by default, none last', () => {
    expect(titles(sortTodos(open, { key: 'priority' })).slice(0, 5)).toEqual([
      'Pay rent', 'Write report', 'Call mum', 'Plan trip', 'Read book',
    ]);
    expect(titles(sortTodos(open, { key: 'priority', dir: 'desc' })).slice(0, 3)).toEqual(['Call mum', 'Write report', 'Pay rent']);
  });
  it('title, created, context with secondary key', () => {
    expect(titles(sortTodos(open, { key: 'title' })).slice(0, 2)).toEqual(['Call mum', 'Pay rent']);
    expect(titles(sortTodos(open, { key: 'created', dir: 'desc' }))[0]).toBe('Read book');
    expect(titles(sortTodos(open, { key: 'context', then: 'due' })).slice(0, 4)).toEqual([
      'Pay rent', 'Plan trip', 'Call mum', 'Write report',
    ]);
  });
  it('is stable / deterministic for equal keys', () => {
    const same = [todo('B'), todo('A'), todo('A')];
    const r1 = sortTodos(same, { key: 'priority' }).map((t) => t.id);
    const r2 = sortTodos([...same].reverse(), { key: 'priority' }).map((t) => t.id);
    expect(r1).toEqual(r2);
  });
});

describe('grouping & facets', () => {
  it('groups by due bucket in a fixed order', () => {
    const { groups } = runQuery(list, { filters: { ...defaultFilters(), status: 'all' }, sort: { key: 'smart' }, group: 'due' }, TODAY);
    expect(groups.map((g) => g.label)).toEqual(['Overdue', 'Today', 'Next 7 days', 'Later', 'Earlier', 'No date']);
  });
  it('groups by priority and context', () => {
    const open = list.filter((t) => !t.deleted && !t.done);
    expect(groupTodos(open, 'priority', TODAY).map((g) => g.label)).toEqual([
      'High priority', 'Medium priority', 'Low priority', 'No priority',
    ]);
    expect(groupTodos(open, 'context', TODAY).map((g) => g.label)).toEqual(['@home', '@phone', '@work', 'No context']);
  });
  it('collects contexts and tags by frequency', () => {
    const f = collectFacets(list);
    expect(f.contexts.slice(0, 2)).toEqual(['home', 'work']);
    expect(f.tags[0]).toBe('family');
    expect(f.tags).not.toContain(undefined);
  });
});
