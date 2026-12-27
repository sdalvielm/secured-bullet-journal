<script>
  import { onMount } from 'svelte';
  import { ENTRY_TYPES, normalizeTag, PRIORITY_LABELS, TYPE_BULLETS, TYPE_LABELS } from '../lib/doc.js';
  import { todayStr } from '../lib/dates.js';
  import { ui } from '../lib/ui.svelte.js';
  import { vault } from '../lib/vault.svelte.js';
  import Icon from './Icon.svelte';
  import TagInput from './TagInput.svelte';

  const editingId = ui.editor?.id ?? null;
  const existing = editingId ? $state.snapshot(vault.doc.todos[editingId]) : null;
  const d = ui.editor?.defaults ?? {};

  let type = $state(existing?.type ?? d.type ?? 'task');
  let title = $state(existing?.title ?? d.title ?? '');
  let notes = $state(existing?.notes ?? '');
  let priority = $state(existing?.priority ?? d.priority ?? 0);
  let context = $state(existing?.context ?? d.context ?? '');
  let tags = $state(existing?.tags ?? d.tags ?? []);
  // New notes default to today's date (their creation date); the user can still change or clear it.
  const initialAuto = !existing && !d.due && (d.type ?? 'task') !== 'task' ? todayStr() : '';
  let due = $state(existing?.due ?? d.due ?? initialAuto);
  let autoDue = initialAuto; // date we filled in ourselves (not chosen by the user)
  let dueTime = $state(existing?.dueTime ?? '');
  let done = $state(existing?.done ?? false);
  let titleEl;

  // The task may be deleted on another device while the editor is open.
  const gone = $derived(editingId && (!vault.doc.todos[editingId] || vault.doc.todos[editingId].deleted));

  onMount(() => {
    if (!editingId) titleEl?.focus();
  });

  function setType(ty) {
    type = ty;
    if (editingId) return;
    if (ty === 'task') {
      // Drop the date we auto-filled for a note/event, but keep one the user chose.
      if (autoDue && due === autoDue) {
        due = '';
        dueTime = '';
      }
      autoDue = '';
    } else if (!due) {
      due = autoDue = todayStr();
    }
  }

  function save(e) {
    e?.preventDefault();
    if (!title.trim()) return titleEl?.focus();
    const isTask = type === 'task';
    const fields = {
      type,
      title: title.trim(),
      notes,
      priority: isTask ? priority : 0,
      context: normalizeTag(context) || null,
      tags,
      due: due || null,
      dueTime: due && dueTime ? dueTime : null,
    };
    if (editingId && !gone) vault.update(editingId, { ...fields, done: isTask && done });
    else vault.add(fields);
    ui.closeEditor();
  }

  function toggleDone() {
    done = !done;
    save();
  }

  function remove() {
    const t = title;
    vault.remove(editingId);
    ui.closeEditor();
    ui.showToast(`Deleted "${t.length > 30 ? t.slice(0, 30) + '…' : t}"`, 'Undo', () => vault.undoDelete());
  }
</script>

<div class="backdrop" role="presentation" onclick={ui.closeEditor.bind(ui)}></div>
<div class="sheet" role="dialog" aria-modal="true" aria-labelledby="editor-h" data-testid="editor">
<form class="sheet-form" onsubmit={save}>
  <div class="sheet-head">
    <h2 id="editor-h">{editingId ? 'Edit' : 'New'} {TYPE_LABELS[type].toLowerCase()}</h2>
    <button type="button" class="icon-btn" aria-label="Close" onclick={() => ui.closeEditor()}><Icon name="x" /></button>
  </div>

  <div class="sheet-body">
    {#if gone}<p class="alert">This task was deleted on another device. Saving will create it again.</p>{/if}

    <div class="field">
      <span class="label" id="type-l">Type</span>
      <div class="seg" role="radiogroup" aria-labelledby="type-l">
        {#each ENTRY_TYPES as ty (ty)}
          <button type="button" role="radio" aria-checked={type === ty} onclick={() => setType(ty)}>
            <span aria-hidden="true">{TYPE_BULLETS[ty]}</span> {TYPE_LABELS[ty]}
          </button>
        {/each}
      </div>
    </div>

    <label class="field">
      <span>{type === 'task' ? 'Title' : 'Entry'}</span>
      <input class="input" bind:this={titleEl} bind:value={title} required maxlength="500" enterkeyhint="done" data-testid="editor-title" />
    </label>

    {#if type === 'task'}
    <div class="field">
      <span class="label" id="prio-l">Priority</span>
      <div class="seg" role="radiogroup" aria-labelledby="prio-l">
        {#each [0, 1, 2, 3] as p (p)}
          <button type="button" role="radio" class="prio prio-{p}" aria-checked={priority === p} onclick={() => (priority = p)}>
            {#if p}<Icon name="flag" size={13} />{/if}{PRIORITY_LABELS[p]}
          </button>
        {/each}
      </div>
    </div>
    {/if}

    <div class="grid-2">
      <label class="field">
        <span>{type === 'task' ? 'Due date' : 'Date'}</span>
        <input class="input" type="date" bind:value={due} data-testid="editor-due" />
      </label>
      <label class="field">
        <span>Time (optional)</span>
        <input class="input" type="time" bind:value={dueTime} disabled={!due} />
      </label>
    </div>
    {#if due}
      <div class="chips">
        <button type="button" class="chip" onclick={() => { due = ''; dueTime = ''; }}>Clear date</button>
      </div>
    {/if}

    <label class="field">
      <span>Context</span>
      <input
        class="input"
        bind:value={context}
        list="ctx-list"
        placeholder="e.g. home, work, phone"
        autocomplete="off"
        autocapitalize="none"
        data-testid="editor-context"
      />
      <datalist id="ctx-list">
        {#each vault.facets.contexts as c (c)}<option value={c}></option>{/each}
      </datalist>
    </label>

    <TagInput bind:tags suggestions={vault.facets.tags} />

    <label class="field">
      <span>Notes</span>
      <textarea class="textarea" bind:value={notes} rows="4" maxlength="20000"></textarea>
    </label>

    {#if editingId}
      <p class="small muted">Created {new Date(existing.createdAt).toLocaleString()}</p>
      {#if existing.done && existing.doneAt}
        <p class="small muted">Completed {new Date(existing.doneAt).toLocaleString()}</p>
      {/if}
    {/if}
  </div>

  <div class="sheet-foot">
    {#if editingId && !gone}
      <button type="button" class="btn danger" onclick={remove}><Icon name="trash" size={18} />Delete</button>
    {/if}
    {#if editingId && !gone && type === 'task'}
      <button type="button" class="btn success" onclick={toggleDone} data-testid="editor-complete">
        <Icon name="check" size={18} />{done ? 'Reopen' : 'Completed'}
      </button>
    {/if}
    <button class="btn primary"><Icon name="save" size={18} />Save</button>
  </div>
</form>
</div>
