<script>
  import { ui } from '../lib/ui.svelte.js';

  const d = $derived(ui.confirmDialog);

  function close() {
    ui.confirmDialog = null;
  }
  function accept() {
    const fn = d?.onConfirm;
    close();
    fn?.();
  }
  function focusCancel(node) {
    node.focus();
  }
</script>

{#if d}
  <div class="backdrop confirm-backdrop" role="presentation" onclick={close}></div>
  <div class="confirm" role="alertdialog" aria-modal="true" aria-labelledby="confirm-h" aria-describedby="confirm-m">
    <h2 id="confirm-h">{d.title}</h2>
    <p id="confirm-m">{d.message}</p>
    <div class="confirm-actions">
      <button class="btn" onclick={close} use:focusCancel>Cancel</button>
      <button class="btn danger" onclick={accept}>{d.confirmLabel}</button>
    </div>
  </div>
{/if}
