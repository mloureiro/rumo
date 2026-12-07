import { connectPhase } from './connect-view.js';

const invoke = window.__TAURI_INTERNALS__.invoke;
const byId = (id) => document.getElementById(id);
const inputs = [
  { field: 'token', input: byId('token'), count: byId('token-count') },
  { field: 'data-key', input: byId('data-key'), count: byId('data-key-count') },
];
const status = byId('status');
const statusIcon = byId('status-icon');
const statusHead = byId('status-head');
const statusText = byId('status-text');
const connect = byId('connect');
const connectIcon = connect.querySelector('i');
const close = byId('close');
let polling;
let shownPhase = 'empty';

const STATUS_ICONS = {
  empty: '',
  connecting: 'ph ph-circle-notch spin',
  failed: 'ph-fill ph-warning danger',
  connected: '',
};

function setRegion(on) {
  if (on) {
    statusText.tabIndex = 0;
    statusText.setAttribute('role', 'region');
    statusText.setAttribute('aria-label', 'Failure reason');
  } else {
    statusText.removeAttribute('tabindex');
    statusText.removeAttribute('role');
    statusText.removeAttribute('aria-label');
  }
}

function renderStatus(shown) {
  status.className = ['failed', 'connecting'].includes(shown.phase)
    ? `status ${shown.phase}`
    : 'status';
  statusIcon.className = STATUS_ICONS[shown.phase];
  statusHead.textContent = shown.headline ?? '';
  statusText.textContent = (() => {
    if (shown.phase === 'connecting') return 'Connecting…';
    return shown.reason ?? '';
  })();
  const failed = shown.phase === 'failed';
  statusText.className = failed ? 'reason' : '';
  setRegion(failed && statusText.scrollHeight > statusText.clientHeight);
  connectIcon.className =
    shown.phase === 'connecting' ? 'ph ph-circle-notch spin' : 'ph-bold ph-plugs-connected';
  if (failed && shownPhase !== 'failed') {
    status.scrollIntoView({ block: 'end' });
    statusHead.focus({ preventScroll: true });
  }
}

function renderConnected(shown) {
  const connected = shown.phase === 'connected';
  byId('entry').hidden = connected;
  byId('done').hidden = !connected;
  byId('done-title').textContent = connected ? `Connected as ${shown.machine}` : '';
  connect.hidden = connected;
  close.classList.toggle('primary', connected);
}

function render(view) {
  view.fields.forEach((field, index) => {
    const { input, count } = inputs[index];
    count.textContent = (() => {
      if (field.count === 0) return '';
      return field.count === 1 ? '1 character' : `${field.count} characters`;
    })();
    if (field.count === 0) input.value = '';
    input.disabled = !view.can_close;
  });
  const shown = connectPhase(view);
  const previous = shownPhase;
  renderStatus(shown);
  renderConnected(shown);
  shownPhase = shown.phase;
  connect.disabled = !view.connect_enabled;
  connect.setAttribute('aria-busy', String(shown.phase === 'connecting'));
  close.disabled = !view.can_close;
  if (shown.phase === 'connected' && previous !== 'connected') close.focus();
  if (view.can_close && polling !== undefined) {
    clearInterval(polling);
    polling = undefined;
  }
}

for (const { field, input } of inputs) {
  input.addEventListener('input', async () =>
    render(await invoke('enrol_set', { field, value: input.value })),
  );
}

byId('form').addEventListener('submit', async (event) => {
  event.preventDefault();
  render(await invoke('enrol_connect'));
  polling ??= setInterval(async () => render(await invoke('enrol_state')), 250);
});

close.addEventListener('click', () => invoke('close_self'));

document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || event.isComposing || close.disabled) return;
  void invoke('close_self');
});

byId('token').focus();
invoke('enrol_state').then(render);
