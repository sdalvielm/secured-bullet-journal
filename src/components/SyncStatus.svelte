<script>
  import { ui } from '../lib/ui.svelte.js';
  import { vault } from '../lib/vault.svelte.js';
  import Icon from './Icon.svelte';

  const info = $derived.by(() => {
    const s = vault.sync;
    if (s.phase === 'auth') return { cls: 'bad', icon: 'alert', text: 'Password rejected' };
    if (s.phase === 'rollback') return { cls: 'bad', icon: 'alert', text: 'Server copy is older' };
    if (vault.savingLocal) return { cls: '', icon: 'save', text: 'Saving…' };
    if (s.phase === 'error') return { cls: 'bad', icon: 'alert', text: s.dirty ? 'Saved locally · sync error' : 'Sync error' };
    if (!ui.online || s.phase === 'offline') return { cls: 'warn', icon: 'cloudOff', text: s.dirty ? 'Saved locally · offline' : 'Offline' };
    if (s.phase === 'syncing') return { cls: '', icon: 'refresh', text: 'Syncing…' };
    if (s.dirty) return { cls: '', icon: 'cloud', text: 'Pending sync' };
    return { cls: 'ok', icon: 'cloud', text: 'Synced' };
  });

  const title = $derived(
    (vault.sync.message ? vault.sync.message + '\n' : '') +
      (vault.sync.lastSyncAt ? 'Last synced ' + new Date(vault.sync.lastSyncAt).toLocaleString() : 'Not synced yet') +
      '\nClick to sync now',
  );
</script>

<button class="sync {info.cls}" {title} aria-label="Sync status: {info.text}. Sync now" onclick={() => vault.syncNow()} data-testid="sync-status">
  <Icon name={info.icon} size={16} />
  <span class="lbl">{info.text}</span>
</button>
