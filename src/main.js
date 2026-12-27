import { mount } from 'svelte';
import App from './App.svelte';
import './styles/global.css';

if (!globalThis.crypto?.subtle) {
  document.body.textContent =
    'This app needs a secure context (HTTPS) and a modern browser with WebCrypto support.';
} else {
  mount(App, { target: document.getElementById('app') });
}
