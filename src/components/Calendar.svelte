<script>
  import { addMonths, formatLongDate, monthGrid, monthLabel, parseDateStr, weekdayNames } from '../lib/dates.js';
  import { makeComparator, matchesFilters } from '../lib/query.js';
  import { ui } from '../lib/ui.svelte.js';
  import { vault } from '../lib/vault.svelte.js';
  import Icon from './Icon.svelte';
  import TodoItem from './TodoItem.svelte';

  const weekStart = $derived(vault.settings.weekStart ?? 1);
  const cells = $derived(monthGrid(ui.cal.year, ui.cal.month, weekStart));
  const dows = $derived(weekdayNames(weekStart, ui.desktop ? 'short' : 'narrow'));

  // Calendar honours the active filters except the due-date and type filters: the calendar *is* the date axis,
  // and every type (task, event, note, …) is shown for a date.
  const calFilters = $derived({ ...vault.view.filters, types: [], due: 'any', dueFrom: null, dueTo: null });
  const cmp = $derived(makeComparator(vault.view.sort));

  const byDay = $derived.by(() => {
    const first = cells[0].date;
    const last = cells[cells.length - 1].date;
    const map = new Map();
    for (const t of vault.todos) {
      if (!t.due || t.due < first || t.due > last) continue;
      if (!matchesFilters(t, calFilters, ui.today)) continue;
      if (!map.has(t.due)) map.set(t.due, []);
      map.get(t.due).push(t);
    }
    for (const list of map.values()) list.sort(cmp);
    return map;
  });

  const cellData = $derived(
    cells.map((c) => {
      const items = byDay.get(c.date) ?? [];
      return { ...c, items, open: items.filter((t) => !t.done) };
    }),
  );

  const dayTodos = $derived(byDay.get(ui.selectedDay) ?? []);

  // On desktop the selected day drives the list pane via a single-day range filter.
  const f = $derived(vault.view.filters);
  const filteredDay = $derived(f.due === 'range' && f.dueFrom && f.dueFrom === f.dueTo ? f.dueFrom : null);

  function go(n) {
    ui.cal = addMonths(ui.cal.year, ui.cal.month, n);
  }

  function goToday() {
    const d = parseDateStr(ui.today);
    ui.cal = { year: d.getFullYear(), month: d.getMonth() };
    select(ui.today);
  }

  function select(date) {
    ui.selectedDay = date;
    const d = parseDateStr(date);
    if (d.getMonth() !== ui.cal.month) ui.cal = { year: d.getFullYear(), month: d.getMonth() };
    if (!ui.desktop) {
      queueMicrotask(() => document.getElementById('day-h')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
    } else {
      if (filteredDay === date) vault.setFilters({ due: 'any', dueFrom: null, dueTo: null });
      else vault.setFilters({ due: 'range', dueFrom: date, dueTo: date, types: [], status: f.status === 'open' ? 'open' : f.status });
    }
  }

  // swipe left/right to change month (touch devices)
  let startX = 0;
  let startY = 0;
  function onPointerDown(e) {
    startX = e.clientX;
    startY = e.clientY;
  }
  function onPointerUp(e) {
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    if (e.pointerType !== 'mouse' && Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) go(dx < 0 ? 1 : -1);
  }

  function onGridKey(e) {
    const moves = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    if (!(e.key in moves)) return;
    e.preventDefault();
    const d = parseDateStr(ui.selectedDay);
    d.setDate(d.getDate() + moves[e.key]);
    const next = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    ui.selectedDay = next;
    if (d.getMonth() !== ui.cal.month) ui.cal = { year: d.getFullYear(), month: d.getMonth() };
    queueMicrotask(() => document.querySelector(`[data-date="${next}"]`)?.focus());
  }
</script>

<div class="cal-head">
  <h2 aria-live="polite">{monthLabel(ui.cal.year, ui.cal.month)}</h2>
  <button class="btn ghost" onclick={goToday}>Today</button>
  <button class="icon-btn" aria-label="Previous month" onclick={() => go(-1)}><Icon name="left" /></button>
  <button class="icon-btn" aria-label="Next month" onclick={() => go(1)}><Icon name="right" /></button>
</div>

<div class="cal-grid" role="grid" aria-label="Calendar" tabindex="-1" onpointerdown={onPointerDown} onpointerup={onPointerUp} onkeydown={onGridKey}>
  {#each dows as d, i (i)}<div class="cal-dow" role="columnheader">{d}</div>{/each}
  {#each cellData as c (c.date)}
    {@render cell(c, c.items, c.open)}
  {/each}
</div>

{#snippet cell(c, items, open)}
    <button
      class={['cal-cell', { out: !c.inMonth, today: c.date === ui.today, sel: ui.desktop ? c.date === filteredDay : c.date === ui.selectedDay }]}
      role="gridcell"
      tabindex={c.date === ui.selectedDay ? 0 : -1}
      data-date={c.date}
      aria-label="{formatLongDate(c.date)}{items.length ? `, ${open.length} open task${open.length === 1 ? '' : 's'}` : ''}"
      aria-selected={c.date === ui.selectedDay}
      onclick={() => select(c.date)}
    >
      <span class="num">{c.day}</span>
      {#if items.length}
        <span class="dots" aria-hidden="true">
          {#each open.slice(0, 4) as t (t.id)}<i style:--pc="var(--p{t.priority})"></i>{/each}
          {#if !open.length}<i style:opacity="0.35"></i>{/if}
        </span>
        <span class="cal-items" aria-hidden="true">
          {#each items.slice(0, 3) as t (t.id)}
            <span class={['cal-item', { done: t.done }]} style:--pc="var(--p{t.priority})">{t.title}</span>
          {/each}
          {#if items.length > 3}<span class="cal-more">+{items.length - 3} more</span>{/if}
        </span>
      {/if}
    </button>
{/snippet}

{#if ui.desktop}
  <p class="small muted" style:margin-top="0.75rem">
    Click a day to show its tasks in the list{filteredDay ? ' (click again to clear)' : ''}. Arrow keys move between days.
  </p>
{:else}
  <section class="day-panel" aria-labelledby="day-h">
    <h3 id="day-h" style:margin-bottom="0.4rem">{formatLongDate(ui.selectedDay)}</h3>
    {#if dayTodos.length}
      <ul class="todos">
        {#each dayTodos as todo (todo.id)}<TodoItem {todo} />{/each}
      </ul>
    {:else}
      <p class="muted small">Nothing on this day. Tap + to add an entry.</p>
    {/if}
  </section>
{/if}
