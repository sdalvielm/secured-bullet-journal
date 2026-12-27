// Filter / sort / group engine. Pure functions over plain todo objects.

import { addDays, monthEnd, monthStart } from './dates.js';
import { PRIORITY_LABELS } from './doc.js';

export const SORT_KEYS = {
  smart: 'Smart (due, then priority)',
  due: 'Due date',
  priority: 'Priority',
  created: 'Created',
  title: 'Title',
  context: 'Context',
};

export const GROUP_KEYS = { none: 'No grouping', due: 'Due date', priority: 'Priority', context: 'Context' };

export const DUE_FILTERS = {
  any: 'Any date',
  overdue: 'Overdue',
  today: 'Today',
  next7: 'Next 7 days',
  month: 'This month',
  nodate: 'No date',
  range: 'Date range',
};

// ---------- filtering ----------
export function matchesFilters(t, f, today) {
  if (t.deleted) return false;
  if (f.types?.length && !f.types.includes(t.type)) return false;
  if (f.status === 'open' && t.done) return false;
  if (f.status === 'done' && !t.done) return false;

  switch (f.due) {
    case 'overdue':
      if (!t.due || t.due >= today || t.done) return false;
      break;
    case 'today':
      if (t.due !== today) return false;
      break;
    case 'next7':
      if (!t.due || t.due < today || t.due > addDays(today, 6)) return false;
      break;
    case 'month':
      if (!t.due || t.due < monthStart(today) || t.due > monthEnd(today)) return false;
      break;
    case 'nodate':
      if (t.due) return false;
      break;
    case 'range':
      if (!t.due) return false;
      if (f.dueFrom && t.due < f.dueFrom) return false;
      if (f.dueTo && t.due > f.dueTo) return false;
      break;
  }

  if (f.priorities?.length && !f.priorities.includes(t.priority)) return false;
  if (f.contexts?.length && !f.contexts.includes(t.context ?? '')) return false;
  if (f.tags?.length) {
    const has = (tag) => t.tags.includes(tag);
    if (f.tagMode === 'all' ? !f.tags.every(has) : !f.tags.some(has)) return false;
  }
  const q = f.text?.trim().toLowerCase();
  if (q) {
    const hay = (t.title + '\n' + t.notes + '\n' + t.tags.join(' ') + '\n' + (t.context ?? '')).toLowerCase();
    for (const word of q.split(/\s+/)) if (!hay.includes(word)) return false;
  }
  return true;
}

export function activeFilterCount(f) {
  let n = 0;
  n += f.types?.length ? 1 : 0;
  if (f.status !== 'open') n++;
  if (f.due !== 'any') n++;
  n += f.priorities?.length ? 1 : 0;
  n += f.contexts?.length ? 1 : 0;
  n += f.tags?.length ? 1 : 0;
  if (f.text?.trim()) n++;
  return n;
}

// ---------- sorting ----------
const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

// Each comparator returns ascending order; `null`/empty values are always placed last.
function nullsLast(a, b, cmp) {
  const an = a === null || a === undefined || a === '';
  const bn = b === null || b === undefined || b === '';
  if (an && bn) return 0;
  if (an) return 1;
  if (bn) return -1;
  return cmp(a, b);
}
const str = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

const KEY_CMP = {
  due: (a, b, dir) => nullsLast(dueKey(a), dueKey(b), (x, y) => dir * str(x, y)),
  // priority "asc" means most important first – that is what people expect from "sort by priority"
  priority: (a, b, dir) => nullsLast(a.priority || null, b.priority || null, (x, y) => dir * (y - x)),
  created: (a, b, dir) => dir * str(a.createdAt ?? '', b.createdAt ?? ''),
  title: (a, b, dir) => dir * collator.compare(a.title, b.title),
  context: (a, b, dir) => nullsLast(a.context, b.context, (x, y) => dir * collator.compare(x, y)),
};
KEY_CMP.smart = (a, b, dir) => KEY_CMP.due(a, b, dir) || KEY_CMP.priority(a, b, 1);

function dueKey(t) {
  return t.due ? t.due + 'T' + (t.dueTime ?? '99:99') : null;
}

export function makeComparator(sort = {}) {
  const dir = sort.dir === 'desc' ? -1 : 1;
  const primary = KEY_CMP[sort.key] ?? KEY_CMP.smart;
  const secondary = sort.then && sort.then !== sort.key ? KEY_CMP[sort.then] : null;
  return (a, b) =>
    Number(a.type === 'note') - Number(b.type === 'note') || // notes go at the end
    Number(a.done) - Number(b.done) || // open tasks first
    primary(a, b, dir) ||
    (secondary ? secondary(a, b, 1) : 0) ||
    collator.compare(a.title, b.title) ||
    str(a.id, b.id);
}

export function sortTodos(todos, sort) {
  return [...todos].sort(makeComparator(sort));
}

// ---------- grouping ----------
const DUE_BUCKETS = ['Overdue', 'Today', 'Tomorrow', 'Next 7 days', 'Later', 'No date'];

function dueBucket(t, today) {
  if (!t.due) return 'No date';
  if (t.due < today) return t.done ? 'Earlier' : 'Overdue';
  if (t.due === today) return 'Today';
  if (t.due === addDays(today, 1)) return 'Tomorrow';
  if (t.due <= addDays(today, 7)) return 'Next 7 days';
  return 'Later';
}

/** @returns {{key: string, label: string, items: any[]}[]} groups in a sensible order */
export function groupTodos(sorted, group, today) {
  if (!group || group === 'none') return [{ key: 'all', label: '', items: sorted }];
  const map = new Map();
  const keyOf = {
    due: (t) => dueBucket(t, today),
    priority: (t) => String(t.priority),
    context: (t) => t.context ?? '',
  }[group];
  for (const t of sorted) {
    const k = keyOf(t);
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(t);
  }
  let keys = [...map.keys()];
  if (group === 'due') {
    const order = [...DUE_BUCKETS.slice(0, 5), 'Earlier', 'No date'];
    keys.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  } else if (group === 'priority') {
    keys.sort((a, b) => Number(b) - Number(a));
  } else {
    keys.sort((a, b) => nullsLast(a, b, (x, y) => collator.compare(x, y)));
  }
  const label = (k) =>
    group === 'priority' ? (k === '0' ? 'No priority' : `${PRIORITY_LABELS[Number(k)]} priority`) : group === 'context' ? (k ? '@' + k : 'No context') : k;
  return keys.map((k) => ({ key: k, label: label(k), items: map.get(k) }));
}

/** Full pipeline: filter → sort → group. */
export function runQuery(todos, view, today) {
  const f = view.filters;
  // Notes and events stay out of the general task list. Today's notes are the exception. They show up when a day is
  // selected, a type filter asks for them, or the user is searching.
  const showAllTypes = !!f.types?.length || !!f.text?.trim() || f.due === 'range' || f.due === 'today';
  const filtered = todos.filter((t) => matchesFilters(t, f, today) && (showAllTypes || t.type === 'task' || (t.type === 'note' && t.due === today)));
  const sorted = sortTodos(filtered, view.sort);
  return { count: sorted.length, groups: groupTodos(sorted, view.group, today) };
}

/** Distinct contexts / tags in use (for autocomplete + filter options), most used first. */
export function collectFacets(todos) {
  const ctx = new Map();
  const tags = new Map();
  for (const t of todos) {
    if (t.deleted) continue;
    if (t.context) ctx.set(t.context, (ctx.get(t.context) ?? 0) + 1);
    for (const tag of t.tags) tags.set(tag, (tags.get(tag) ?? 0) + 1);
  }
  const order = (m) => [...m.entries()].sort((a, b) => b[1] - a[1] || collator.compare(a[0], b[0])).map((e) => e[0]);
  return { contexts: order(ctx), tags: order(tags) };
}
