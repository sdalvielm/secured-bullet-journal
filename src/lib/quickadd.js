// Quick-add parser:  "Call plumber @home #house #urgent !high due:fri"
//   @context            one context (last one wins)
//   #tag                any number of tags
//   !high|!med|!low     priority (also !h/!m/!l, !3/!2/!1, !medium)
//   due:<when>          today | tod | tomorrow | tom | mon..sun (next occurrence, today counts)
//                       +3d | +2w | YYYY-MM-DD
//   at:HH:MM            optional time
//   - text | o text     leading "-" makes a note, leading "o" an event (default: task)
// Anything that isn't a valid token stays in the title.

import { addDays, isValidDateStr, parseDateStr } from './dates.js';
import { normalizeTag } from './doc.js';

const PRIORITIES = {
  high: 3, h: 3, 3: 3, hi: 3,
  medium: 2, med: 2, m: 2, 2: 2,
  low: 1, l: 1, 1: 1, lo: 1,
};
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const TAG_RE = /^[\p{L}\p{N}_\-/.]+$/u;

export function parseDueWord(word, today) {
  const w = word.toLowerCase();
  if (w === 'today' || w === 'tod') return today;
  if (w === 'tomorrow' || w === 'tom' || w === 'tmr') return addDays(today, 1);
  const rel = /^\+(\d{1,3})([dw])$/.exec(w);
  if (rel) return addDays(today, Number(rel[1]) * (rel[2] === 'w' ? 7 : 1));
  const wd = w.length >= 3 ? WEEKDAYS.findIndex((d) => d.startsWith(w)) : -1;
  if (wd >= 0) {
    const cur = parseDateStr(today).getDay();
    return addDays(today, (wd - cur + 7) % 7);
  }
  if (isValidDateStr(w)) return w;
  return null;
}

/**
 * @returns {{title: string, context: string|null, tags: string[], priority: number, due: string|null, dueTime: string|null, tokens: string[]}}
 */
export function parseQuickAdd(text, today) {
  const result = { type: null, title: '', context: null, tags: [], priority: 0, due: null, dueTime: null, tokens: [] };
  const words = [];
  const parts = String(text).split(/\s+/).filter(Boolean);
  // Bullet-journal prefix: "- note" → note, "o event" / "○ event" → event, "• task" → task
  const lead = { '-': 'note', '–': 'note', o: 'event', '○': 'event', '•': 'task' }[parts[0]];
  if (lead && parts.length > 1) {
    result.type = lead;
    result.tokens.push(parts.shift());
  }
  for (const raw of parts) {
    if (raw.length > 1 && raw[0] === '@' && TAG_RE.test(raw.slice(1))) {
      result.context = normalizeTag(raw.slice(1));
      result.tokens.push(raw);
      continue;
    }
    if (raw.length > 1 && raw[0] === '#' && TAG_RE.test(raw.slice(1))) {
      const tag = normalizeTag(raw.slice(1));
      if (!result.tags.includes(tag)) result.tags.push(tag);
      result.tokens.push(raw);
      continue;
    }
    if (raw[0] === '!' && PRIORITIES[raw.slice(1).toLowerCase()] !== undefined) {
      result.priority = PRIORITIES[raw.slice(1).toLowerCase()];
      result.tokens.push(raw);
      continue;
    }
    const due = /^due:(.+)$/i.exec(raw);
    if (due) {
      const d = parseDueWord(due[1], today);
      if (d) {
        result.due = d;
        result.tokens.push(raw);
        continue;
      }
    }
    const at = /^at:([01]?\d|2[0-3]):([0-5]\d)$/i.exec(raw);
    if (at) {
      result.dueTime = `${at[1].padStart(2, '0')}:${at[2]}`;
      result.tokens.push(raw);
      continue;
    }
    words.push(raw);
  }
  result.title = words.join(' ');
  if (result.dueTime && !result.due) result.due = today;
  return result;
}
