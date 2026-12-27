<script>
  import { defaultView, ENTRY_TYPES, PRIORITY_LABELS, TYPE_BULLETS, TYPE_LABELS } from '../lib/doc.js';
  import { DUE_FILTERS, GROUP_KEYS, SORT_KEYS } from '../lib/query.js';
  import { vault } from '../lib/vault.svelte.js';
  import Icon from './Icon.svelte';

  const f = $derived(vault.view.filters);
  const sort = $derived(vault.view.sort);
  let viewName = $state('');
  let naming = $state(false);

  function toggle(key, value) {
    const cur = f[key];
    vault.setFilters({ [key]: cur.includes(value) ? cur.filter((v) => v !== value) : [...cur, value] });
  }

  function setSort(patch) {
    vault.setView({ sort: { ...sort, ...patch } });
  }

  function save(e) {
    e.preventDefault();
    if (!viewName.trim()) return;
    vault.saveView(viewName);
    viewName = '';
    naming = false;
  }
</script>

<div class="filter-panel" data-testid="filter-panel">
  <div class="group">
    <span class="label"><Icon name="list" size={14} />Type</span>
    <div class="chips">
      {#each ENTRY_TYPES as ty (ty)}
        {@const on = (f.types ?? []).includes(ty)}
        <button type="button" class={["chip chip-btn", { on }]} aria-pressed={on} onclick={() => vault.setFilters({ types: on ? f.types.filter((x) => x !== ty) : [...(f.types ?? []), ty] })}>
          <span aria-hidden="true">{TYPE_BULLETS[ty]}</span>{TYPE_LABELS[ty]}
        </button>
      {/each}
    </div>
  </div>

  <div class="group">
    <span class="label" id="fc-status"><Icon name="check" size={14} />Status</span>
    <div class="seg" role="radiogroup" aria-labelledby="fc-status">
      {#each [['open', 'Open'], ['done', 'Done'], ['all', 'All']] as [v, l] (v)}
        <button type="button" role="radio" aria-checked={f.status === v} onclick={() => vault.setFilters({ status: v })}>{l}</button>
      {/each}
    </div>
  </div>

  <div class="group">
    <label class="label" for="fc-due"><Icon name="calendar" size={14} />Due</label>
    <select id="fc-due" class="select" value={f.due} onchange={(e) => vault.setFilters({ due: e.currentTarget.value })}>
      {#each Object.entries(DUE_FILTERS) as [v, l] (v)}<option value={v}>{l}</option>{/each}
    </select>
    {#if f.due === 'range'}
      <div class="grid-2">
        <label class="field"><span>From</span><input class="input" type="date" value={f.dueFrom ?? ''} onchange={(e) => vault.setFilters({ dueFrom: e.currentTarget.value || null })} /></label>
        <label class="field"><span>To</span><input class="input" type="date" value={f.dueTo ?? ''} onchange={(e) => vault.setFilters({ dueTo: e.currentTarget.value || null })} /></label>
      </div>
    {/if}
  </div>

  <div class="group">
    <span class="label"><Icon name="flag" size={14} />Priority</span>
    <div class="chips">
      {#each [3, 2, 1, 0] as p (p)}
        <button type="button" class={["chip chip-btn prio prio-" + p, { on: f.priorities.includes(p) }]} aria-pressed={f.priorities.includes(p)} onclick={() => toggle('priorities', p)}>
          <Icon name="flag" size={12} />{PRIORITY_LABELS[p]}
        </button>
      {/each}
    </div>
  </div>

  {#if vault.facets.contexts.length}
    <div class="group">
      <span class="label"><Icon name="at" size={14} />Context</span>
      <div class="chips">
        {#each vault.facets.contexts as c (c)}
          <button type="button" class={["chip chip-btn ctx", { on: f.contexts.includes(c) }]} aria-pressed={f.contexts.includes(c)} onclick={() => toggle('contexts', c)}>@{c}</button>
        {/each}
      </div>
    </div>
  {/if}

  {#if vault.facets.tags.length}
    <div class="group">
      <div class="row">
        <span class="label"><Icon name="tag" size={14} />Tags</span>
        <span class="spacer"></span>
        {#if f.tags.length > 1}
          <div class="seg" role="radiogroup" aria-label="Tag match">
            <button type="button" role="radio" aria-checked={f.tagMode === 'any'} onclick={() => vault.setFilters({ tagMode: 'any' })}>Any</button>
            <button type="button" role="radio" aria-checked={f.tagMode === 'all'} onclick={() => vault.setFilters({ tagMode: 'all' })}>All</button>
          </div>
        {/if}
      </div>
      <div class="chips">
        {#each vault.facets.tags as t (t)}
          <button type="button" class={["chip chip-btn", { on: f.tags.includes(t) }]} aria-pressed={f.tags.includes(t)} onclick={() => toggle('tags', t)}>#{t}</button>
        {/each}
      </div>
    </div>
  {/if}

  <div class="group">
    <span class="label"><Icon name="sort" size={14} />Sort &amp; group</span>
    <div class="grid-2">
      <label class="field">
        <span>Sort by</span>
        <select class="select" value={sort.key} onchange={(e) => setSort({ key: e.currentTarget.value })} data-testid="sort-key">
          {#each Object.entries(SORT_KEYS) as [v, l] (v)}<option value={v}>{l}</option>{/each}
        </select>
      </label>
      <label class="field">
        <span>Order</span>
        <select class="select" value={sort.dir} onchange={(e) => setSort({ dir: e.currentTarget.value })}>
          <option value="asc">{sort.key === 'priority' ? 'High → low' : sort.key === 'title' || sort.key === 'context' ? 'A → Z' : 'Earliest first'}</option>
          <option value="desc">{sort.key === 'priority' ? 'Low → high' : sort.key === 'title' || sort.key === 'context' ? 'Z → A' : 'Latest first'}</option>
        </select>
      </label>
      <label class="field">
        <span>Then by</span>
        <select class="select" value={sort.then ?? ''} onchange={(e) => setSort({ then: e.currentTarget.value || null })}>
          <option value="">—</option>
          {#each Object.entries(SORT_KEYS).filter(([k]) => k !== 'smart' && k !== sort.key) as [v, l] (v)}<option value={v}>{l}</option>{/each}
        </select>
      </label>
      <label class="field">
        <span>Group by</span>
        <select class="select" value={vault.view.group} onchange={(e) => vault.setView({ group: e.currentTarget.value })} data-testid="group-key">
          {#each Object.entries(GROUP_KEYS) as [v, l] (v)}<option value={v}>{l}</option>{/each}
        </select>
      </label>
    </div>
  </div>

  <div class="row wrap panel-foot">
    <button type="button" class="btn" onclick={() => vault.setPref('view', defaultView())}>Reset</button>
    <span class="spacer"></span>
    {#if naming}
      <form class="row" onsubmit={save}>
        <input class="input" bind:value={viewName} placeholder="View name" aria-label="View name" maxlength="40" />
        <button class="btn primary" disabled={!viewName.trim()}>Save</button>
      </form>
    {:else}
      <button type="button" class="btn" onclick={() => (naming = true)}><Icon name="save" size={16} />Save as view</button>
    {/if}
  </div>
</div>
