<script>
  import { ui } from '../lib/ui.svelte.js';
</script>

{#if ui.toast}
  <div class="toast" role="status" aria-live="polite">
    <span>{ui.toast.text}</span>
    {#if ui.toast.action}
      <button class="btn" onclick={() => { ui.toast.action(); ui.toast = null; }}>{ui.toast.actionLabel}</button>
    {/if}
  </div>
{/if}
