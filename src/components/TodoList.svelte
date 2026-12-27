<script>
  import { formatDue } from '../lib/dates.js';
  import { defaultFilters, PRIORITY_LABELS, TYPE_LABELS } from '../lib/doc.js';
  import { activeFilterCount, DUE_FILTERS, runQuery } from '../lib/query.js';
  import { ui } from '../lib/ui.svelte.js';
  import { vault } from '../lib/vault.svelte.js';
  import FilterControls from './FilterControls.svelte';
  import Icon from './Icon.svelte';
  import TodoItem from './TodoItem.svelte';

  const CHUNK = 300;
  let limit = $state(CHUNK);
  let collapsed = $state({});
  let searchTimer;

  const f = $derived(vault.view.filters);
  const result = $derived(runQuery(vault.todos, vault.view, ui.today));
  const nActive = $derived(activeFilterCount(f));

  // single-day range (set by clicking a calendar day on desktop) → shown in the filter chip
  const singleDay = $derived(f.due === 'range' && f.dueFrom && f.dueFrom === f.dueTo ? f.dueFrom : null);

  // chunked rendering for very long lists
  const visibleGroups = $derived.by(() => {
    let left = limit;
    return result.groups.map((g) => {
      const items = left > 0 ? g.items.slice(0, left) : [];
      left -= items.length;
      return { ...g, shown: items };
    });
  });

  const activeChips = $derived.by(() => {
    const chips = [];
    const d = defaultFilters();
    for (const ty of f.types ?? []) chips.push({ label: TYPE_LABELS[ty] + 's', clear: { types: f.types.filter((x) => x !== ty) } });
    if (f.status !== d.status) chips.push({ label: f.status === 'done' ? 'Done' : 'Open + done', clear: { status: d.status } });
    if (f.due !== 'any') {
      const label =
        f.due === 'range'
          ? singleDay
            ? formatDue(singleDay, ui.today)
            : `${f.dueFrom ? formatDue(f.dueFrom, ui.today) : '…'} – ${f.dueTo ? formatDue(f.dueTo, ui.today) : '…'}`
          : DUE_FILTERS[f.due];
      chips.push({ label: 'Due: ' + label, clear: { due: 'any', dueFrom: null, dueTo: null } });
    }
    for (const p of f.priorities) chips.push({ label: PRIORITY_LABELS[p] + ' priority', clear: { priorities: f.priorities.filter((x) => x !== p) } });
    for (const c of f.contexts) chips.push({ label: '@' + c, clear: { contexts: f.contexts.filter((x) => x !== c) } });
    for (const t of f.tags) chips.push({ label: '#' + t, clear: { tags: f.tags.filter((x) => x !== t) } });
    return chips;
  });

  function onSearch(e) {
    const v = e.currentTarget.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => vault.setFilters({ text: v }), 200);
  }

  function askDeleteView(sv) {
    ui.askConfirm({
      title: 'Delete saved view?',
      message: `"${sv.name}" will be permanently removed. Your tasks are not affected.`,
      confirmLabel: 'Delete',
      onConfirm: () => vault.deleteSavedView(sv.id),
    });
  }

  const activeViewId = $derived(
    vault.savedViews.find((sv) => JSON.stringify({ f: sv.filters, s: sv.sort, g: sv.group }) === JSON.stringify({ f, s: vault.view.sort, g: vault.view.group }))?.id,
  );
</script>

<div class="list-head">
  {#if vault.savedViews.length}
    <div class="views" role="tablist" aria-label="Saved views">
      {#each vault.savedViews as sv (sv.id)}
        <span class={["chip chip-btn", { on: sv.id === activeViewId }]}>
          <button class="todo-open" role="tab" aria-selected={sv.id === activeViewId} onclick={() => vault.applySavedView(sv.id)}>{sv.name}</button>
          <button class="x" aria-label="Delete view {sv.name}" onclick={() => askDeleteView(sv)}><Icon name="x" size={12} /></button>
        </span>
      {/each}
    </div>
  {/if}

  <div class="filterbar">
    <div class="search">
      <Icon name="search" size={18} />
      <label class="visually-hidden" for="search">Search tasks</label>
      <input id="search" class="input" type="search" placeholder="Search" value={f.text} oninput={onSearch} enterkeyhint="search" />
    </div>
    <button class="btn" aria-expanded={ui.filterPanelOpen} onclick={() => (ui.filterPanelOpen = !ui.filterPanelOpen)} data-testid="filter-toggle">
      <Icon name="filter" size={18} />{ui.desktop ? 'Filter & sort' : 'Filter'}
      {#if nActive}<span class="badge">{nActive}</span>{/if}
    </button>
  </div>

  {#if ui.filterPanelOpen && ui.desktop}
    <FilterControls />
  {/if}

  {#if activeChips.length}
    <div class="chips" aria-label="Active filters">
      {#each activeChips as c (c.label)}
        <button class="chip on" onclick={() => vault.setFilters(c.clear)} aria-label="Remove filter {c.label}">{c.label}<span class="x"><Icon name="x" size={12} /></span></button>
      {/each}
      <button class="chip clear-all" onclick={() => vault.setFilters(defaultFilters())}>Clear all</button>
    </div>
  {/if}
</div>

{#if result.count === 0}
  <div class="empty">
    <Icon name={vault.todos.length ? 'search' : 'check'} size={36} />
    {#if vault.todos.length}
      <p>No tasks match these filters.</p>
      <button class="btn" onclick={() => vault.setFilters(defaultFilters())}>Clear filters</button>
    {:else}
      <p>No tasks yet. Add one above – try <code>Pay rent @home !high due:fri</code></p>
    {/if}
  </div>
{:else}
  <p class="visually-hidden" aria-live="polite">{result.count} tasks</p>
  {#each visibleGroups as g (g.key)}
    {#if g.label}
      <button class={["group-h", { overdue: g.label === "Overdue" }]} aria-expanded={!collapsed[g.key]} onclick={() => (collapsed[g.key] = !collapsed[g.key])}>
        <Icon name={collapsed[g.key] ? 'right' : 'down'} size={14} />
        {g.label} <span class="muted">({g.items.length})</span>
      </button>
    {/if}
    {#if !collapsed[g.key] && g.shown.length}
      <ul class="todos">
        {#each g.shown as todo (todo.id)}
          <TodoItem {todo} />
        {/each}
      </ul>
    {/if}
  {/each}
  {#if result.count > limit}
    <button class="btn block" style:margin-top="1rem" onclick={() => (limit += CHUNK)}>Show more ({result.count - limit} remaining)</button>
  {/if}
{/if}

{#if ui.filterPanelOpen && !ui.desktop}
  <div class="backdrop" role="presentation" onclick={() => (ui.filterPanelOpen = false)}></div>
  <div class="sheet bottom" role="dialog" aria-modal="true" aria-labelledby="filter-h">
    <div class="sheet-head">
      <h2 id="filter-h">Filter & sort</h2>
      <button class="icon-btn" aria-label="Close" onclick={() => (ui.filterPanelOpen = false)}><Icon name="x" /></button>
    </div>
    <div class="sheet-body"><FilterControls /></div>
    <div class="sheet-foot">
      <button class="btn primary block" onclick={() => (ui.filterPanelOpen = false)}>Show {result.count} tasks</button>
    </div>
  </div>
{/if}
