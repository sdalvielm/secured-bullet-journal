import { describe, expect, it } from 'vitest';
import { compareHlc, createClock, formatHlc, hlcTime, parseHlc } from '../../src/lib/hlc.js';
import { maxHlc, mergeDocs, purgeTombstones, sameContent } from '../../src/lib/merge.js';

describe('HLC', () => {
  it('ticks monotonically even when the wall clock stalls or goes backwards', () => {
    let wall = 1000;
    const c = createClock('a', () => wall);
    const t1 = c.tick();
    const t2 = c.tick();
    wall = 500; // clock moved backwards
    const t3 = c.tick();
    expect(compareHlc(t1, t2)).toBe(-1);
    expect(compareHlc(t2, t3)).toBe(-1);
    expect(parseHlc(t3)).toEqual({ ms: 1000, counter: 2, deviceId: 'a' });
  });

  it('receive() moves past remote timestamps from a device with a fast clock', () => {
    const slow = createClock('slow', () => 1000);
    const remote = formatHlc(5000, 3, 'fast');
    slow.receive(remote);
    expect(compareHlc(slow.tick(), remote)).toBe(1);
  });

  it('orders by wall time, then counter, then deviceId', () => {
    expect(compareHlc(formatHlc(2, 0, 'a'), formatHlc(1, 9, 'z'))).toBe(1);
    expect(compareHlc(formatHlc(1, 2, 'a'), formatHlc(1, 1, 'z'))).toBe(1);
    expect(compareHlc(formatHlc(1, 1, 'b'), formatHlc(1, 1, 'a'))).toBe(1);
    expect(compareHlc(null, formatHlc(1, 1, 'a'))).toBe(-1);
    expect(hlcTime(formatHlc(1234, 0, 'a'))).toBe(1234);
  });
});

const T = (title, ms, extra = {}) => ({ id: title, title, hlc: formatHlc(ms, 0, 'd'), ...extra });

describe('mergeDocs', () => {
  it('keeps edits to different todos from both sides', () => {
    const base = { a: T('a', 1), b: T('b', 1) };
    const local = { seq: 2, todos: { ...base, a: T('a', 5, { done: true }), c: T('c', 6) }, prefs: {} };
    const remote = { seq: 3, todos: { ...base, b: T('b', 4, { priority: 3 }), d: T('d', 7) }, prefs: {} };
    const m = mergeDocs(local, remote);
    expect(Object.keys(m.todos).sort()).toEqual(['a', 'b', 'c', 'd']);
    expect(m.todos.a.done).toBe(true);
    expect(m.todos.b.priority).toBe(3);
    expect(m.seq).toBe(3);
  });

  it('same todo edited on both sides: newest HLC wins', () => {
    const local = { todos: { a: T('a', 5, { title: 'local' }) } };
    const remote = { todos: { a: T('a', 9, { title: 'remote' }) } };
    expect(mergeDocs(local, remote).todos.a.title).toBe('remote');
    expect(mergeDocs(remote, local).todos.a.title).toBe('remote');
  });

  it('a newer delete beats an older edit, and a newer edit beats an older delete', () => {
    const edit = { todos: { a: T('a', 5, { title: 'edited' }) } };
    const del = { todos: { a: T('a', 6, { deleted: true }) } };
    expect(mergeDocs(edit, del).todos.a.deleted).toBe(true);
    const laterEdit = { todos: { a: T('a', 7, { title: 'revived' }) } };
    expect(mergeDocs(del, laterEdit).todos.a.deleted).toBe(false);
  });

  it('merges prefs per key', () => {
    const local = { todos: {}, prefs: { view: { v: 'L', hlc: formatHlc(5, 0, 'a') }, settings: { v: 'Ls', hlc: formatHlc(1, 0, 'a') } } };
    const remote = { todos: {}, prefs: { view: { v: 'R', hlc: formatHlc(3, 0, 'b') }, settings: { v: 'Rs', hlc: formatHlc(4, 0, 'b') } } };
    const m = mergeDocs(local, remote);
    expect(m.prefs.view.v).toBe('L');
    expect(m.prefs.settings.v).toBe('Rs');
  });

  it('is commutative in content and does not mutate inputs', () => {
    const a = { todos: { x: T('x', 1), y: T('y', 5) } };
    const b = { todos: { x: T('x', 3), z: T('z', 2) } };
    const snapshot = JSON.stringify([a, b]);
    expect(sameContent(mergeDocs(a, b), mergeDocs(b, a))).toBe(true);
    expect(JSON.stringify([a, b])).toBe(snapshot);
  });

  it('maxHlc and tombstone purge', () => {
    const now = Date.UTC(2026, 0, 1);
    const doc = {
      todos: {
        old: T('old', now - 200 * 86_400_000, { deleted: true }),
        recent: T('recent', now - 10 * 86_400_000, { deleted: true }),
        live: T('live', now - 400 * 86_400_000),
      },
      prefs: { view: { v: 1, hlc: formatHlc(now, 0, 'p') } },
    };
    expect(maxHlc(doc)).toBe(formatHlc(now, 0, 'p'));
    expect(purgeTombstones(doc, now)).toBe(1);
    expect(Object.keys(doc.todos).sort()).toEqual(['live', 'recent']);
  });
});
