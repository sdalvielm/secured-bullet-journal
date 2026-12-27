<script>
  import { formatDue } from '../lib/dates.js';
  import { PRIORITY_LABELS, TYPE_BULLETS, TYPE_LABELS } from '../lib/doc.js';
  import { ui } from '../lib/ui.svelte.js';
  import { vault } from '../lib/vault.svelte.js';
  import Icon from './Icon.svelte';

  let { todo } = $props();

  const dueCls = $derived(!todo.due || todo.done ? '' : todo.due < ui.today ? 'overdue' : todo.due === ui.today ? 'today' : '');

  function toggleFilter(key, value) {
    const cur = vault.view.filters[key];
    vault.setFilters({ [key]: cur.includes(value) ? cur.filter((v) => v !== value) : [...cur, value] });
  }
</script>

<li class={["todo p" + todo.priority, "type-" + todo.type, { done: todo.done }]} data-testid="todo">
  {#if todo.type === 'task'}
    <button
      class="check"
      role="checkbox"
      aria-checked={todo.done}
      aria-label="{todo.done ? 'Mark not done' : 'Mark done'}: {todo.title}"
      onclick={() => vault.toggle(todo.id)}
    >
      <span><Icon name="check" size={14} /></span>
    </button>
  {:else}
    <span class="bullet" role="img" aria-label={TYPE_LABELS[todo.type]}>{TYPE_BULLETS[todo.type]}</span>
  {/if}
  <div class="todo-main">
    <button class="todo-open" onclick={() => ui.openEdit(todo.id)} aria-label="Edit {todo.title}">
      <span class="todo-title">{todo.title}</span>
      {#if todo.notes}<span class="todo-notes">{todo.notes}</span>{/if}
    </button>
    {#if todo.priority || todo.context || todo.tags.length || todo.due || (todo.done && todo.doneAt)}
      <div class="todo-meta">
        {#if todo.done && todo.doneAt}
          <span class="due" title="Completed {new Date(todo.doneAt).toLocaleString()}"><Icon name="check" size={13} />Done {new Date(todo.doneAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</span>
        {/if}
        {#if todo.due}
          <span class="due {dueCls}"><Icon name="calendar" size={13} />{formatDue(todo.due, ui.today)}{todo.dueTime ? ' · ' + todo.dueTime : ''}</span>
        {/if}
        {#if todo.priority}
          <span class="prio prio-{todo.priority}"><Icon name="flag" size={12} />{PRIORITY_LABELS[todo.priority]}</span>
        {/if}
        {#if todo.context}
          <button class="chip ctx" title="Filter by @{todo.context}" onclick={() => toggleFilter('contexts', todo.context)}>@{todo.context}</button>
        {/if}
        {#each todo.tags as tag (tag)}
          <button class="chip" title="Filter by #{tag}" onclick={() => toggleFilter('tags', tag)}>#{tag}</button>
        {/each}
      </div>
    {/if}
  </div>
</li>
