<script>
  import { normalizeTag } from '../lib/doc.js';
  import Icon from './Icon.svelte';

  let { tags = $bindable([]), suggestions = [], id = 'tags' } = $props();
  let text = $state('');

  const options = $derived(suggestions.filter((s) => !tags.includes(s)).slice(0, 50));

  function commit() {
    const parts = text.split(/[,\s]+/).map(normalizeTag).filter(Boolean);
    if (parts.length) tags = [...new Set([...tags, ...parts])];
    text = '';
  }

  function onKey(e) {
    if (e.key === 'Enter' || e.key === ',') {
      if (text.trim()) {
        e.preventDefault();
        commit();
      }
    } else if (e.key === 'Backspace' && !text && tags.length) {
      tags = tags.slice(0, -1);
    }
  }

  function onInput(e) {
    // Picking a datalist suggestion fires an input event of type insertReplacementText (or none).
    const picked = !e.inputType || e.inputType === 'insertReplacementText';
    if (/[,\s]$/.test(text) || (picked && text)) commit();
  }
</script>

<div class="field">
  <label class="label" for={id}>Tags</label>
  {#if tags.length}
    <div class="chips">
      {#each tags as t (t)}
        <button type="button" class="chip on" aria-label="Remove tag {t}" onclick={() => (tags = tags.filter((x) => x !== t))}>
          #{t}<span class="x"><Icon name="x" size={12} /></span>
        </button>
      {/each}
    </div>
  {/if}
  <input
    {id}
    class="input"
    bind:value={text}
    onkeydown={onKey}
    oninput={onInput}
    onblur={commit}
    list="{id}-list"
    placeholder="Add tag, press Enter"
    autocomplete="off"
    autocapitalize="none"
    enterkeyhint="enter"
  />
  <datalist id="{id}-list">
    {#each options as s (s)}<option value={s}></option>{/each}
  </datalist>
</div>
