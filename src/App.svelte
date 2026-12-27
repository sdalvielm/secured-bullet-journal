<script>
  import Shell from './components/Shell.svelte';
  import Unlock from './components/Unlock.svelte';
  import UpdateBanner from './components/UpdateBanner.svelte';
  import { ui } from './lib/ui.svelte.js';
  import { vault } from './lib/vault.svelte.js';

  // Reset transient UI when locking so nothing decrypted lingers on screen.
  $effect(() => {
    if (vault.phase === 'locked') {
      ui.editor = null;
      ui.settingsOpen = false;
      ui.filterPanelOpen = false;
      ui.toast = null;
    }
  });
</script>

{#if vault.phase === 'unlocked'}
  <Shell />
{:else}
  <Unlock />
{/if}
<UpdateBanner />
