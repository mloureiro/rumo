const invoke = window.__TAURI_INTERNALS__.invoke;
const byId = (id) => document.getElementById(id);
const COPIED_MS = 2000;

function showCode(shown) {
  byId('code').textContent = shown.code;
  const until = new Date(shown.expiresAt).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });
  byId('note').textContent =
    `Enter it on the device within ${shown.validForSeconds / 60} minutes (until ${until}). It works once.`;
  byId('shown').hidden = false;
}

function showFailure(shown) {
  byId('reason').textContent = shown.message;
  byId('failed').hidden = false;
  byId('failed-help').hidden = false;
}

byId('copy-code').addEventListener('click', async () => {
  const button = byId('copy-code');
  try {
    await navigator.clipboard.writeText(byId('code').textContent);
  } catch (error) {
    byId('copy-reason').textContent = error?.message || String(error);
    byId('copy-failed').hidden = false;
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
