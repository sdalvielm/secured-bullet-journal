// Document shape and defaults. The whole document is encrypted as one unit.
//
// { schema: 1,
//   seq: number,                      // = server revision this content was uploaded as (rollback detection)
//   todos: { [id]: Todo },
//   prefs: { [key]: { v: any, hlc } } // per-key last-write-wins
// }

export const SCHEMA = 1;

export const PRIORITY = Object.freeze({ NONE: 0, LOW: 1, MEDIUM: 2, HIGH: 3 });
export const PRIORITY_LABELS = ['None', 'Low', 'Medium', 'High'];

// Bullet-journal entry types. Only tasks can be completed; notes and events are just logged.
export const ENTRY_TYPES = ['task', 'note', 'event'];
export const TYPE_LABELS = { task: 'Task', note: 'Note', event: 'Event' };
export const TYPE_BULLETS = { task: '•', note: '–', event: '○' };

export function defaultFilters() {
  return {
    types: [], // [] = all types, otherwise any of ENTRY_TYPES
    status: 'open', // open | done | all
    due: 'any', // any | overdue | today | next7 | month | nodate | range
    dueFrom: null,
    dueTo: null,
    priorities: [],
    contexts: [],
    tags: [],
    tagMode: 'any', // any | all
    text: '',
  };
}

export function defaultView() {
  return {
    filters: defaultFilters(),
    sort: { key: 'smart', dir: 'asc', then: 'priority' },
    group: 'none', // none | due | priority | context
  };
}

export function defaultSettings() {
  return { autoLockMin: 15, weekStart: 1 };
}

export const PREF_DEFAULTS = {
  view: defaultView,
  savedViews: () => [],
  settings: defaultSettings,
};

export function emptyDoc() {
  return { schema: SCHEMA, seq: 0, todos: {}, prefs: {} };
}

export function getPref(doc, key) {
  const entry = doc?.prefs?.[key];
  if (entry && entry.v !== undefined) return entry.v;
  return PREF_DEFAULTS[key]?.();
}

/** Bring an older / partial document up to the current shape. */
export function normalizeDoc(doc) {
  const d = doc && typeof doc === 'object' ? doc : emptyDoc();
  d.schema = SCHEMA;
  d.seq = Number.isFinite(d.seq) ? d.seq : 0;
  d.todos = d.todos && typeof d.todos === 'object' ? d.todos : {};
  d.prefs = d.prefs && typeof d.prefs === 'object' ? d.prefs : {};
  for (const t of Object.values(d.todos)) normalizeTodo(t);
  return d;
}

export function normalizeTag(s) {
  return String(s ?? '')
    .trim()
    .replace(/^[#@]+/, '')
    .replace(/\s+/g, '-')
    .toLowerCase();
}

export function normalizeTodo(t) {
  t.title = String(t.title ?? '');
  t.type = ENTRY_TYPES.includes(t.type) ? t.type : 'task'; // older items have no type
  t.notes = String(t.notes ?? '');
  t.priority = [0, 1, 2, 3].includes(t.priority) ? t.priority : 0;
  t.context = t.context ? normalizeTag(t.context) || null : null;
  t.tags = Array.isArray(t.tags) ? [...new Set(t.tags.map(normalizeTag).filter(Boolean))] : [];
  t.due = /^\d{4}-\d{2}-\d{2}$/.test(t.due ?? '') ? t.due : null;
  t.dueTime = /^\d{2}:\d{2}$/.test(t.dueTime ?? '') ? t.dueTime : null;
  t.done = t.type === 'task' && !!t.done;
  t.doneAt = t.done ? (t.doneAt ?? null) : null;
  t.deleted = !!t.deleted;
  return t;
}

export function newId() {
  return globalThis.crypto.randomUUID();
}
