<script>
  import { onMount } from 'svelte';
  import { ui } from '../lib/ui.svelte.js';
  import { UserError, vault } from '../lib/vault.svelte.js';
  import Icon from './Icon.svelte';

  let curPw = $state('');
  let newPw = $state('');
  let newPw2 = $state('');
  let pwMsg = $state('');
  let pwBusy = $state(false);
  let persisted = $state(null);
  let importInput;
  let confirmDelete = $state('');

  const isIos = typeof navigator !== 'undefined' && /iphone|ipad|ipod/i.test(navigator.userAgent);
  const standalone = typeof window !== 'undefined' && window.matchMedia?.('(display-mode: standalone)').matches;

  onMount(async () => {
    persisted = (await navigator.storage?.persisted?.()) ?? null;
  });

  async function changePassword(e) {
    e.preventDefault();
    pwMsg = '';
    if (newPw.length < 10) return (pwMsg = 'New password must be at least 10 characters.');
    if (newPw !== newPw2) return (pwMsg = "New passwords don't match.");
    pwBusy = true;
    try {
      await vault.changePassword(curPw, newPw);
      curPw = newPw = newPw2 = '';
      ui.showToast('Password changed. Other devices will ask for the new password.');
    } catch (err) {
      pwMsg = err instanceof UserError ? err.message : 'Failed: ' + err.message;
    } finally {
      pwBusy = false;
    }
  }

  function exportJson() {
    const blob = new Blob([JSON.stringify(vault.exportData(), null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `todos-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  async function importJson(e) {
    const file = e.currentTarget.files?.[0];
    e.currentTarget.value = '';
    if (!file) return;
    try {
      const n = vault.importData(JSON.parse(await file.text()));
      ui.showToast(`Imported ${n} task${n === 1 ? '' : 's'}`);
    } catch {
      ui.showToast('That file is not a valid export.');
    }
  }

  async function del(remote) {
    try {
      await vault.deleteVault({ remote });
    } catch (err) {
      ui.showToast(err instanceof UserError ? err.message : 'Delete failed: ' + err.message);
    }
  }

  const syncText = $derived(
    {
      idle: 'Idle',
      syncing: 'Syncing…',
      synced: 'Up to date',
      offline: 'Offline',
      auth: 'Password rejected by server',
      rollback: 'Server returned older data',
      error: 'Error',
    }[vault.sync.phase] ?? vault.sync.phase,
  );
</script>

<div class="settings">
  <section class="card">
    <h3>Sync</h3>
    <dl class="kv">
      <dt>Status</dt>
      <dd>{syncText}{vault.sync.dirty ? ' · local changes pending' : ''}</dd>
      <dt>Last sync</dt>
      <dd>{vault.sync.lastSyncAt ? new Date(vault.sync.lastSyncAt).toLocaleString() : 'Never'}</dd>
      <dt>Tasks</dt>
      <dd>{vault.todos.length}</dd>
    </dl>
    {#if vault.sync.message}<p class="alert bad">{vault.sync.message}</p>{/if}
    {#if vault.sync.phase === 'auth'}
      <p class="small">Lock and unlock again with the new password. Local changes that were not uploaded are kept as an encrypted backup on this device.</p>
    {/if}
    <div class="row wrap">
      <button class="btn" onclick={() => vault.syncNow()}><Icon name="refresh" size={18} />Sync now</button>
      {#if vault.sync.phase === 'rollback'}
        <button class="btn danger" onclick={() => vault.forcePush()}>Overwrite server with this device's copy</button>
      {/if}
    </div>
  </section>

  <section class="card">
    <h3>Security</h3>
    <label class="field">
      <span>Auto-lock after inactivity</span>
      <select class="select" value={String(vault.settings.autoLockMin)} onchange={(e) => vault.setSettings({ autoLockMin: Number(e.currentTarget.value) })}>
        {#each [1, 5, 15, 30, 60, 240] as m (m)}<option value={String(m)}>{m < 60 ? `${m} min` : `${m / 60} h`}</option>{/each}
        <option value="0">Never</option>
      </select>
    </label>
    <button class="btn" onclick={() => vault.lock()}><Icon name="lock" size={18} />Lock now</button>

    <form class="settings" onsubmit={changePassword}>
      <strong>Change password</strong>
      <input type="text" name="username" autocomplete="username" value={vault.name} hidden readonly />
      <label class="field"><span>Current password</span><input class="input" type="password" autocomplete="current-password" bind:value={curPw} required /></label>
      <label class="field"><span>New password</span><input class="input" type="password" autocomplete="new-password" bind:value={newPw} required /></label>
      <label class="field"><span>Repeat new password</span><input class="input" type="password" autocomplete="new-password" bind:value={newPw2} required /></label>
      {#if pwMsg}<p class="error" role="alert">{pwMsg}</p>{/if}
      <button class="btn primary" disabled={pwBusy || !curPw || !newPw}>{pwBusy ? 'Re-encrypting…' : 'Change password'}</button>
    </form>
  </section>

  <section class="card">
    <h3>Calendar</h3>
    <label class="field">
      <span>Week starts on</span>
      <select class="select" value={String(vault.settings.weekStart ?? 1)} onchange={(e) => vault.setSettings({ weekStart: Number(e.currentTarget.value) })}>
        <option value="1">Monday</option>
        <option value="0">Sunday</option>
        <option value="6">Saturday</option>
      </select>
    </label>
  </section>

  <section class="card">
    <h3>Backup</h3>
    <p class="small muted">The export is a <strong>decrypted</strong> JSON file. Store it somewhere safe.</p>
    <div class="row wrap">
      <button class="btn" onclick={exportJson}><Icon name="download" size={18} />Export JSON</button>
      <button class="btn" onclick={() => importInput.click()}><Icon name="upload" size={18} />Import JSON</button>
      <input type="file" accept="application/json,.json" bind:this={importInput} onchange={importJson} hidden />
    </div>
  </section>

  <section class="card">
    <h3>This device</h3>
    <dl class="kv">
      <dt>Storage</dt>
      <dd>{persisted === null ? 'Unknown' : persisted ? 'Persistent (won’t be evicted)' : 'Best-effort (browser may evict when low on space)'}</dd>
      <dt>Version</dt>
      <dd>{__APP_VERSION__} · built {new Date(__BUILD_TIME__).toLocaleString()}</dd>
    </dl>
    {#if isIos && !standalone}
      <p class="alert small">On iPhone/iPad, tap <strong>Share → Add to Home Screen</strong>. Safari may delete offline data of sites that aren’t installed after 7 days without a visit.</p>
    {/if}
  </section>

  <section class="card">
    <h3>Danger zone</h3>
    <button class="btn" onclick={() => del(false)}>Remove from this device</button>
    <p class="small muted">Deletes the local encrypted copy only. Unsynced changes are lost.</p>
    <label class="field">
      <span>Type the vault name to delete it everywhere</span>
      <input class="input" bind:value={confirmDelete} autocomplete="off" />
    </label>
    <button class="btn danger" disabled={confirmDelete.trim().toLowerCase() !== vault.name.toLowerCase()} onclick={() => del(true)}>
      <Icon name="trash" size={18} />Delete vault from server
    </button>
  </section>
</div>
