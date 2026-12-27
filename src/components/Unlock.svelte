<script>
  import { onMount } from 'svelte';
  import { getRecentVaults } from '../lib/localdb.js';
  import { ui } from '../lib/ui.svelte.js';
  import { UserError, vault } from '../lib/vault.svelte.js';
  import Icon from './Icon.svelte';

  let mode = $state('open'); // open | create
  let name = $state('');
  let password = $state('');
  let confirm = $state('');
  let remember = $state(true);
  let showPw = $state(false);
  let busy = $state(false);
  let error = $state('');
  let recent = $state([]);
  let pwInput;

  onMount(async () => {
    recent = await getRecentVaults().catch(() => []);
    if (recent.length) {
      name = recent[0];
      pwInput?.focus();
    }
  });

  // Rough strength estimate: length + character variety (no dictionary – keep bundle small).
  const strength = $derived.by(() => {
    const p = password;
    if (!p) return 0;
    let pool = 0;
    if (/[a-z]/.test(p)) pool += 26;
    if (/[A-Z]/.test(p)) pool += 26;
    if (/\d/.test(p)) pool += 10;
    if (/[^a-zA-Z0-9]/.test(p)) pool += 33;
    const bits = p.length * Math.log2(Math.max(pool, 1));
    return Math.min(100, Math.round((bits / 90) * 100));
  });
  const strengthLabel = $derived(strength < 35 ? 'Weak' : strength < 60 ? 'Fair' : strength < 85 ? 'Good' : 'Strong');
  const strengthColor = $derived(strength < 35 ? 'var(--danger)' : strength < 60 ? 'var(--warn)' : 'var(--ok)');

  async function submit(e) {
    e.preventDefault();
    error = '';
    if (!name.trim()) return (error = 'Enter a vault name.');
    if (!password) return (error = 'Enter your password.');
    if (mode === 'create') {
      if (password.length < 10) return (error = 'Use at least 10 characters. A passphrase of several words works well.');
      if (password !== confirm) return (error = "Passwords don't match.");
    }
    busy = true;
    try {
      if (mode === 'create') await vault.create(name, password, { remember });
      else await vault.unlock(name, password, { remember });
      password = confirm = '';
    } catch (err) {
      console.error(err);
      error = err instanceof UserError ? err.message : err?.name === 'DecryptError' ? 'Wrong password.' : 'Something went wrong: ' + (err?.message ?? err);
    } finally {
      busy = false;
    }
  }

  function setMode(m) {
    mode = m;
    error = '';
    confirm = '';
  }
</script>

<main class="unlock">
  <div class="unlock-card">
    <div class="brand">
      <span class="brand-logo"><Icon name="shield" size={20} /></span>
      Secure Todo
    </div>
    <h1>{mode === 'open' ? 'Unlock your vault' : 'Create a vault'}</h1>

    <div class="seg" role="radiogroup" aria-label="Mode">
      <button type="button" role="radio" aria-checked={mode === 'open'} onclick={() => setMode('open')}>Open</button>
      <button type="button" role="radio" aria-checked={mode === 'create'} onclick={() => setMode('create')}>Create new</button>
    </div>

    <form onsubmit={submit} novalidate>
      <label class="field">
        <span>Vault name</span>
        <input
          class="input"
          name="username"
          autocomplete="username"
          autocapitalize="none"
          spellcheck="false"
          enterkeyhint="next"
          bind:value={name}
          placeholder="e.g. alex-personal"
          required
        />
      </label>
      {#if recent.length && mode === 'open'}
        <div class="chips" aria-label="Recent vaults on this device">
          {#each recent as r (r)}
            <button type="button" class={["chip", { on: r === name }]} onclick={() => { name = r; pwInput?.focus(); }}>{r}</button>
          {/each}
        </div>
      {/if}

      <div class="field">
        <label class="label" for="unlock-pw">Password</label>
        <div class="pw-wrap">
          <input
            id="unlock-pw"
            class="input"
            bind:this={pwInput}
            type={showPw ? 'text' : 'password'}
            name="password"
            autocomplete={mode === 'create' ? 'new-password' : 'current-password'}
            enterkeyhint={mode === 'create' ? 'next' : 'go'}
            bind:value={password}
            required
          />
          <button type="button" class="icon-btn" aria-label={showPw ? 'Hide password' : 'Show password'} onclick={() => (showPw = !showPw)}>
            <Icon name={showPw ? 'eyeOff' : 'eye'} />
          </button>
        </div>
      </div>

      {#if mode === 'create'}
        <div class="meter" aria-hidden="true"><i style:width="{strength}%" style:background={strengthColor}></i></div>
        <div class="small muted">Strength: {password ? strengthLabel : '–'}. There is <strong>no password recovery</strong>: if you forget it, the data cannot be decrypted by anyone.</div>
        <label class="field">
          <span>Confirm password</span>
          <input class="input" type={showPw ? 'text' : 'password'} autocomplete="new-password" enterkeyhint="go" bind:value={confirm} required />
        </label>
      {/if}

      <label class="row small">
        <input type="checkbox" bind:checked={remember} />
        Remember vault name on this device
      </label>

      {#if error}<p class="error" role="alert">{error}</p>{/if}

      <button class="btn primary block" disabled={busy}>
        {#if busy}Deriving key…{:else}<Icon name="lock" size={18} />{mode === 'open' ? 'Unlock' : 'Create & unlock'}{/if}
      </button>
    </form>

    {#if !ui.online}
      <p class="alert small"><Icon name="cloudOff" size={18} />You're offline. Vaults already on this device can still be unlocked.</p>
    {/if}

    <details class="how">
      <summary>How is my data protected?</summary>
      <p>
        Your password never leaves this device. It is stretched with PBKDF2 (600,000 rounds) into an AES-256 key, and every
        change is encrypted in the browser before it is stored or uploaded. The server only ever sees ciphertext and a hash
        of the vault name. Data is kept encrypted on this device too, so the app works offline.
      </p>
    </details>
  </div>
</main>
