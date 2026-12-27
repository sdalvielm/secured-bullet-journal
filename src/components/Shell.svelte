<script>
  import { ui } from '../lib/ui.svelte.js';
  import { vault } from '../lib/vault.svelte.js';
  import Calendar from './Calendar.svelte';
  import ConfirmDialog from './ConfirmDialog.svelte';
  import Icon from './Icon.svelte';
  import Settings from './Settings.svelte';
  import SyncStatus from './SyncStatus.svelte';
  import TodoEditor from './TodoEditor.svelte';
  import TodoList from './TodoList.svelte';
  import Toast from './Toast.svelte';

  const tabs = [
    { id: 'list', label: 'Tasks', icon: 'list' },
    { id: 'calendar', label: 'Calendar', icon: 'calendar' },
    { id: 'settings', label: 'Settings', icon: 'settings' },
  ];

  function newTask() {
    const f = vault.view.filters;
    // desktop: a single-day range filter (calendar day clicked) pre-fills that date
    const singleDay = f.due === 'range' && f.dueFrom && f.dueFrom === f.dueTo ? f.dueFrom : null;
    const defaults = ui.tab === 'calendar' && !ui.desktop ? { due: ui.selectedDay } : singleDay ? { due: singleDay } : {};
    ui.openNew(defaults);
  }

  function onKey(e) {
    const t = e.target;
    const typing = t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
    if (e.key === 'Escape') {
      if (ui.confirmDialog) ui.confirmDialog = null;
      else if (ui.editor) ui.closeEditor();
      else if (ui.settingsOpen) ui.settingsOpen = false;
      else if (ui.filterPanelOpen) ui.filterPanelOpen = false;
      return;
    }
    if (typing || e.ctrlKey || e.metaKey || e.altKey || ui.editor || ui.confirmDialog) return;
    if (e.key === 'n') {
      e.preventDefault();
      newTask();
    } else if (e.key === '/') {
      e.preventDefault();
      ui.tab = 'list';
      queueMicrotask(() => document.getElementById('search')?.focus());
    }
  }
</script>

<svelte:window onkeydown={onKey} />

<header class="topbar">
  <span class="brand-logo" aria-hidden="true"><Icon name="shield" size={18} /></span>
  <span class="title" title={vault.name}>{vault.name}</span>
  <span class="spacer"></span>
  <SyncStatus />
  {#if ui.desktop}
    <button class="btn ghost" onclick={() => ui.openNew()} title="New entry (N)"><Icon name="plus" size={18} />New</button>
    <button class="icon-btn" aria-label="Settings" onclick={() => (ui.settingsOpen = true)}><Icon name="settings" /></button>
  {/if}
  <button class="icon-btn" aria-label="Lock" title="Lock" onclick={() => vault.lock()} data-testid="lock"><Icon name="lock" /></button>
</header>

{#if ui.desktop}
  <main class="main desktop">
    <section class="pane" aria-label="Calendar"><Calendar /></section>
    <section class="pane" aria-label="Tasks"><TodoList /></section>
  </main>
  {#if ui.settingsOpen}
    <div class="backdrop" role="presentation" onclick={() => (ui.settingsOpen = false)}></div>
    <div class="sheet modal" role="dialog" aria-modal="true" aria-labelledby="settings-h">
      <div class="sheet-head">
        <h2 id="settings-h">Settings</h2>
        <button class="icon-btn" aria-label="Close" onclick={() => (ui.settingsOpen = false)}><Icon name="x" /></button>
      </div>
      <div class="sheet-body"><Settings /></div>
    </div>
  {/if}
{:else}
  <main class="main">
    {#if ui.tab === 'list'}
      <TodoList />
    {:else if ui.tab === 'calendar'}
      <Calendar />
    {:else}
      <Settings />
    {/if}
  </main>
  {#if ui.tab === 'list' || ui.tab === 'calendar'}
    <button class="fab" aria-label="New entry" onclick={newTask} data-testid="fab"><Icon name="plus" size={26} /></button>
  {/if}
  <nav class="tabs" aria-label="Sections">
    {#each tabs as t (t.id)}
      <button aria-current={ui.tab === t.id ? 'page' : undefined} onclick={() => (ui.tab = t.id)}>
        <Icon name={t.icon} size={22} />
        {t.label}
      </button>
    {/each}
  </nav>
{/if}

{#if ui.editor}
  <TodoEditor />
{/if}
<ConfirmDialog />
<Toast />
