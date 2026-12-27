// Transient UI state (never persisted, never synced).

import { todayStr } from './dates.js';

function mq(query) {
  const state = $state({ matches: false });
  if (typeof window !== 'undefined' && window.matchMedia) {
    const m = window.matchMedia(query);
    state.matches = m.matches;
    m.addEventListener('change', (e) => (state.matches = e.matches));
  }
  return state;
}

const desktopMq = mq('(min-width: 1024px)');
const now = new Date();

class Ui {
  tab = $state('list'); // phone/tablet: list | calendar | settings
  editor = $state(null); // { id } for existing, { defaults } for new
  filterPanelOpen = $state(false);
  settingsOpen = $state(false); // desktop modal
  selectedDay = $state(todayStr());
  cal = $state({ year: now.getFullYear(), month: now.getMonth() });
  toast = $state(null); // { text, actionLabel?, action? }
  online = $state(typeof navigator === 'undefined' ? true : navigator.onLine);
  today = $state(todayStr());

  get desktop() {
    return desktopMq.matches;
  }

  openNew(defaults = {}) {
    this.editor = { id: null, defaults };
  }

  openEdit(id) {
    this.editor = { id, defaults: {} };
  }

  closeEditor() {
    this.editor = null;
  }

  // { title, message, confirmLabel, onConfirm } while a confirmation dialog is open
  confirmDialog = $state(null);

  askConfirm({ title, message, confirmLabel = 'Delete', onConfirm }) {
    this.confirmDialog = { title, message, confirmLabel, onConfirm };
  }

  #toastTimer = null;
  showToast(text, actionLabel, action, ms = 3000) {
    clearTimeout(this.#toastTimer);
    this.toast = { text, actionLabel, action };
    this.#toastTimer = setTimeout(() => (this.toast = null), ms);
  }
}

export const ui = new Ui();

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => (ui.online = true));
  window.addEventListener('offline', () => (ui.online = false));
  // keep "today" correct if the app stays open past midnight
  setInterval(() => {
    const t = todayStr();
    if (t !== ui.today) ui.today = t;
  }, 60_000);
}
