const invoke = window.__TAURI_INTERNALS__.invoke;
const byId = (id) => document.getElementById(id);
const COPIED_MS = 2000;
const COPY_FAILED = 'Could not copy. Select the text and press ⌘C.';
const EXPIRED_HELP = 'Choose Pair a device… in the menu-bar menu for a new code.';

let expiresAt = 0;

function showCode(shown) {
  byId('code').textContent = shown.code;
  const until = new Date(shown.expiresAt).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });
  byId('note').textContent =
    `Enter it on the device within ${shown.validForSeconds / 60} minutes (until ${until}). It works once.`;
  byId('shown').hidden = false;
  expiresAt = Date.parse(shown.expiresAt);
  if (Number.isNaN(expiresAt)) return;
  const left = expiresAt - Date.now();
  if (left <= 0) showExpired();
  else setTimeout(showExpired, left);
}

function showFailure(shown) {
  byId('failed').hidden = false;
  byId('failed-help').hidden = false;
  byId('reason').textContent = shown.message;
}

function showExpired() {
  byId('shown').hidden = true;
  byId('failed').hidden = false;
  byId('reason').hidden = true;
  byId('failed-head').textContent = 'The code expired';
  byId('failed-help').hidden = false;
  byId('failed-help').textContent = EXPIRED_HELP;
}

window.addEventListener('focus', () => {
  if (expiresAt > 0 && !byId('shown').hidden && Date.now() >= expiresAt) showExpired();
});

document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || event.isComposing) return;
  void invoke('close_self');
});

byId('copy-code').addEventListener('click', async () => {
  const button = byId('copy-code');
  try {
    await navigator.clipboard.writeText(byId('code').textContent);
  } catch {
    byId('copy-failed').hidden = false;
    byId('copy-reason').textContent = COPY_FAILED;
    return;
  }
  byId('copy-failed').hidden = true;
  button.classList.add('copied');
  button.querySelector('i').className = 'ph ph-check';
  button.querySelector('span').textContent = 'Copied';
  setTimeout(() => {
    button.classList.remove('copied');
    button.querySelector('i').className = 'ph ph-copy';
    button.querySelector('span').textContent = 'Copy';
  }, COPIED_MS);
});

byId('close').addEventListener('click', () => invoke('close_self'));

invoke('pair_state')
  .then((shown) => {
    if (shown.type === 'pair-code') showCode(shown);
    else showFailure(shown);
  })
  .catch((error) => showFailure({ message: String(error) }));
