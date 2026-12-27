<script>
  import { formatDue } from '../lib/dates.js';
  import { ENTRY_TYPES, PRIORITY_LABELS, TYPE_BULLETS, TYPE_LABELS } from '../lib/doc.js';
  import { parseQuickAdd } from '../lib/quickadd.js';
  import { ui } from '../lib/ui.svelte.js';
  import { vault } from '../lib/vault.svelte.js';
  import Icon from './Icon.svelte';

  /** defaultDue: used when the text has no due: token (e.g. a selected calendar day) */
  let { defaultDue = null, placeholder = 'Add an entry…  @context #tag !high due:fri' } = $props();

  let text = $state('');
  let kind = $state('task'); // chosen with the buttons; a "- " / "o " prefix in the text overrides it
  const parsed = $derived(parseQuickAdd(text, ui.today));
  const type = $derived(parsed.type ?? kind);
  const hasTokens = $derived(parsed.tokens.length > 0);

  function add(e) {
    e.preventDefault();
    const p = parsed;
    if (!p.title.trim()) return;
    vault.add({
      type,
      title: p.title,
      context: p.context,
      tags: p.tags,
      priority: p.priority,
      due: p.due ?? defaultDue,
      dueTime: p.dueTime,
    });
    text = '';
  }
</script>

<form class="quickadd" onsubmit={add}>
  <div class="seg kind" role="radiogroup" aria-label="Entry type">
    {#each ENTRY_TYPES as ty (ty)}
      <button type="button" role="radio" aria-checked={type === ty} onclick={() => (kind = ty)}>
        <span aria-hidden="true">{TYPE_BULLETS[ty]}</span> {TYPE_LABELS[ty]}
      </button>
    {/each}
  </div>
  <div class="row">
    <label class="visually-hidden" for="quickadd-{defaultDue ?? 'main'}">Quick add entry</label>
    <input
      id="quickadd-{defaultDue ?? 'main'}"
      class="input"
      bind:value={text}
      {placeholder}
      autocomplete="off"
      enterkeyhint="done"
      data-testid="quickadd"
    />
    <button class="btn primary" aria-label="Add {TYPE_LABELS[type].toLowerCase()}" disabled={!parsed.title.trim()}><Icon name="plus" size={18} /></button>
  </div>
  {#if hasTokens || (defaultDue && text)}
    <div class="chips" aria-live="polite">
      {#if parsed.priority}<span class="chip prio prio-{parsed.priority}"><Icon name="flag" size={12} />{PRIORITY_LABELS[parsed.priority]}</span>{/if}
      {#if parsed.context}<span class="chip ctx">@{parsed.context}</span>{/if}
      {#each parsed.tags as t (t)}<span class="chip">#{t}</span>{/each}
      {#if parsed.due || defaultDue}
        <span class="chip"><Icon name="calendar" size={12} />{formatDue(parsed.due ?? defaultDue, ui.today)}{parsed.dueTime ? ' ' + parsed.dueTime : ''}</span>
      {/if}
    </div>
  {/if}
</form>
