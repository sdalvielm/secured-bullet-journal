<script>
  // Service-worker registration with "prompt" updates: a new version is only activated
  // when the user taps "Update" – never silently in the middle of a session.
  import { onMount } from 'svelte';
  import { ui } from '../lib/ui.svelte.js';
  import { vault } from '../lib/vault.svelte.js';

  let needRefresh = $state(false);
  let updateSW = null;

  onMount(async () => {
    if (!('serviceWorker' in navigator) || import.meta.env.DEV) return;
    const { registerSW } = await import('virtual:pwa-register');
    updateSW = registerSW({
      immediate: true,
      onNeedRefresh() {
        needRefresh = true;
      },
      onOfflineReady() {
        ui.showToast('Ready to work offline');
      },
      onRegisteredSW(_url, reg) {
        // check for updates hourly while the app is open
        if (reg) setInterval(() => reg.update().catch(() => {}), 60 * 60 * 1000);
      },
    });
  });

  async function update() {
    await vault.flush();
    await updateSW?.(true);
  }
</script>

{#if needRefresh}
  <div class="banner" role="status">
    <span>Update available</span>
    <button class="btn" onclick={update}>Update</button>
    <button class="btn ghost" onclick={() => (needRefresh = false)}>Later</button>
  </div>
{/if}
