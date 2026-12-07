import { describeSetup, withFullStop } from './setup-view.js';

const invoke = window.__TAURI_INTERNALS__.invoke;
const byId = (id) => document.getElementById(id);
const COPIED_MS = 2000;
const URL_HELP =
  'Use the full address, starting with https://, for example https://board.tail1234.ts.net.';
const COPY_FAILED = 'Could not copy. Select the text and press ⌘C.';
const POLL_SECONDS = 3;
const isHttpsAddress = (text) => /^https:\/\//i.test(text.trim());
const TONES = { todo: 'todo', done: 'done', off: 'muted', unavailable: 'muted', failed: 'danger' };
const STATE_ICONS = {
  todo: ['ph', 'circle'],
  done: ['ph-fill', 'check-circle'],
  off: ['ph', 'circle'],
  unavailable: ['ph', 'circle-dashed'],
  failed: ['ph-fill', 'x-circle'],
};

let status;
let lastSnapshot = '';
let pendingFocus = null;
const ui = {
  remoteOpen: false,
  token: null,
  urlDraft: '',
  urlError: '',
  copied: '',
  busy: null,
  messages: {},
  banner: '',
  pollError: '',
};

function h(tag, className, ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children.filter((child) => child !== null && child !== undefined));
  return node;
}

function icon(weight, name, extra) {
  const node = h('i', `${weight} ph-${name}${extra ? ` ${extra}` : ''}`);
  node.setAttribute('aria-hidden', 'true');
  return node;
}

function button(item, rowId) {
  const busy = ui.busy;
  const pressed = busy !== null && busy.id === item.id;
  const node = h('button', item.rank === 'secondary' ? '' : item.rank);
  node.type = 'button';
  node.dataset.key = item.id;
  node.dataset.row = rowId;
  if (item.copies !== undefined) {
    node.dataset.copy = item.copies;
    node.classList.add('copy');
  }
  node.disabled = busy !== null && busy.row === rowId;
  if (pressed) node.setAttribute('aria-busy', 'true');
  const copied = ui.copied === item.id;
  const glyph = (() => {
    if (pressed) return icon('ph', 'circle-notch', 'spin');
    if (copied) return icon('ph', 'check');
    if (item.id.startsWith('copy-')) return icon('ph', 'copy');
    return item.icon ? icon('ph-bold', item.icon) : null;
  })();
  if (copied) node.classList.add('copied');
  const shown = [glyph, copied ? 'Copied' : item.label].filter((part) => part !== null);
  if (item.alt === undefined) {
    node.append(...shown);
    return node;
  }
  const reserved = h('span', 'swap-alt', icon('ph-bold', item.icon), item.alt);
  reserved.setAttribute('aria-hidden', 'true');
  node.append(h('span', 'swap', h('span', 'swap-shown', ...shown), reserved));
  return node;
}

function copyButton(key, text, row) {
  return button({ id: `copy-${key}`, label: 'Copy', rank: 'secondary', copies: text }, row);
}

function commandBlock(key, text, help) {
  return [
    h('div', 'cmd', h('code', '', text), copyButton(key, text, 'remote')),
    h('p', 'help', help),
  ];
}

function secretRow(title, key, value, help) {
  return h(
    'div',
    'sub',
    h('span', 'sub-title', title),
    h('div', 'pair-row', h('span', 'secret', value), copyButton(key, value, 'passkey')),
    help ? h('p', 'help', help) : null,
  );
}

function remoteDetail(detail) {
  const field = h('input');
  field.id = 'public-url';
  field.type = 'url';
  field.placeholder = 'https://board.example.net';
  field.autocomplete = 'off';
  field.autocapitalize = 'off';
  field.spellcheck = false;
  field.value = ui.urlDraft;
  if (ui.urlError) {
    field.classList.add('invalid');
    field.setAttribute('aria-invalid', 'true');
    field.setAttribute('aria-describedby', 'url-error');
  }
  const label = h('label', 'sub-title', '2. Enter the https address the tunnel printed');
  label.htmlFor = 'public-url';
  const error = ui.urlError
    ? h('p', 'message danger', icon('ph-fill', 'warning'), h('span', '', ui.urlError))
    : null;
  if (error) error.id = 'url-error';
  return h(
    'div',
    'detail',
    h(
      'div',
      'sub',
      h('span', 'sub-title', `1. Start a tunnel to port ${status.port}`),
      ...commandBlock(
        'tailscale',
        `tailscale funnel --bg ${status.port}`,
        'Tailscale Funnel prints an address ending in .ts.net.',
      ),
      ...commandBlock(
        'cloudflared',
        `cloudflared tunnel --url http://127.0.0.1:${status.port}`,
        'Cloudflare prints a trycloudflare.com address that changes on every start. A named tunnel keeps one address.',
      ),
    ),
    h('div', 'sub', label, field, error),
    h('div', 'row-actions', button(detail.confirm, 'remote')),
  );
}

function tokenDetail(detail) {
  return h(
    'div',
    'detail',
    secretRow('Name to sign up with', 'name', detail.userName),
    secretRow('One-time token', 'token', detail.token, 'Shown only here. It works once.'),
    h(
      'p',
      'help',
      'No browser opened? Go to ',
      h('span', 'mono', detail.signUpUrl),
      ' ',
      copyButton('url', detail.signUpUrl, 'passkey'),
    ),
    h('div', 'row-actions', ...detail.actions.map((item) => button(item, 'passkey'))),
  );
}

function stepRow(row) {
  const [weight, name] = STATE_ICONS[row.state];
  const tone = TONES[row.state];
  const message = ui.messages[row.id];
  const heading = h('div', 'name', row.name, h('span', `state ${tone}`, row.word));
  heading.tabIndex = -1;
  const actions = row.actions.map((item) => button(item, row.id));
  const below = row.actionsBelow === true && actions.length > 0;
  const node = h(
    'div',
    'step',
    icon(weight, name, tone),
    heading,
    actions.length > 0 && !below ? h('div', 'act', ...actions) : null,
    h('p', 'desc', row.description),
    row.help ? h('p', 'help', row.help) : null,
    below ? h('div', 'row-actions', ...actions) : null,
    message ? h('p', 'message danger', icon('ph-fill', 'warning'), h('span', '', message)) : null,
    row.detail?.kind === 'remote' ? remoteDetail(row.detail) : null,
    row.detail?.kind === 'token' ? tokenDetail(row.detail) : null,
  );
  node.dataset.row = row.id;
  return node;
}

function bannerNode() {
  const body =
    ui.banner === ''
      ? h(
          'div',
          '',
          h('strong', '', 'Could not read the server state.'),
          ` ${withFullStop(ui.pollError)} Trying again every ${POLL_SECONDS} seconds.`,
        )
      : h(
          'div',
          '',
          h('strong', '', 'Remote access is saved, but the server did not restart.'),
          ` ${ui.banner} Choose Maintenance, then Restart server, in the menu-bar menu, then come back here.`,
        );
  return h('div', 'banner', icon('ph-fill', 'warning'), body);
}

function focusTarget(key, rowId) {
  const same = document.querySelector(`button[data-key="${key}"]:not(:disabled)`);
  if (same) return same;
  const rowNode = document.querySelector(`.step[data-row="${rowId}"]`);
  return (
    rowNode?.querySelector('.detail button[data-copy]:not(:disabled)') ??
    rowNode?.querySelector(
      '.act button:not(.danger):not(:disabled), .row-actions button:not(.danger):not(:disabled)',
    ) ??
    rowNode?.querySelector('.name') ??
    null
  );
}

function renderBanner() {
  const banner = byId('banner');
  const shown = ui.banner !== '' || ui.pollError !== '';
  banner.hidden = !shown;
  banner.replaceChildren(...(shown ? bannerNode().childNodes : []));
}

function render() {
  renderBanner();
  if (status === undefined) return;
  for (const node of [byId('lead'), ...document.querySelectorAll('.group')]) node.hidden = false;
  const model = describeSetup(status, ui);
  const snapshot = JSON.stringify({ model, ui, port: status.port });
  if (snapshot === lastSnapshot) return;
  lastSnapshot = snapshot;
  const active = document.activeElement;
  const typing =
    active?.id === 'public-url'
      ? {
          start: active.selectionStart,
          end: active.selectionEnd,
          direction: active.selectionDirection,
        }
      : null;
  const focused = (() => {
    if (active?.dataset?.key !== undefined)
      return { key: active.dataset.key, row: active.dataset.row };
    return active === document.body || typing !== null ? pendingFocus : null;
  })();
  byId('lead').replaceChildren(
    model.lead.before,
    h('span', 'mono', model.lead.address),
    model.lead.after,
  );
  byId('required-count').textContent = model.required.label;
  byId('required').replaceChildren(...model.requiredRows.map(stepRow));
  byId('optional').replaceChildren(...model.optionalRows.map(stepRow));
  const field = byId('public-url');
  if (typing !== null && field !== null) {
    field.focus();
    field.setSelectionRange(typing.start, typing.end, typing.direction);
  } else if (focused !== null && ui.busy === null) {
    focusTarget(focused.key, focused.row)?.focus();
  }
}

function sentence(text) {
  const reason = String(text);
  return reason.charAt(0).toUpperCase() + reason.slice(1);
}

function announce(text) {
  const live = byId('live');
  if (live.textContent !== text) live.textContent = text;
}

function takeView(view) {
  status = view.status;
  const restart = view.restart;
  if (restart !== undefined)
    ui.banner = restart.ok === false ? withFullStop(sentence(restart.message)) : '';
}

async function run(command, args, row, id, after) {
  ui.messages = { ...ui.messages, [row]: '' };
  ui.urlError = '';
  ui.banner = '';
  ui.busy = { row, id };
  pendingFocus = document.activeElement?.dataset?.key === id ? { key: id, row } : null;
  announce('');
  render();
  try {
    const view = await invoke(command, args);
    ui.busy = null;
    if (view !== undefined && view !== null) takeView(view);
    if (after) after(view);
  } catch (error) {
    ui.busy = null;
    const text = sentence(error);
    if (id === 'remote-confirm') ui.urlError = text;
    else ui.messages = { ...ui.messages, [row]: text };
    announce(text);
  }
  render();
  pendingFocus = null;
}

const ACTIONS = {
  'open-board': () => run('setup_open_board', {}, 'worker', 'open-board'),
  'connect-worker': () => run('setup_connect_worker', {}, 'worker', 'connect-worker'),
  'remote-toggle': () => {
    ui.remoteOpen = !ui.remoteOpen;
    if (ui.urlError) announce('');
    ui.urlError = '';
    ui.urlDraft = ui.remoteOpen && status.remote ? status.publicUrl : '';
    render();
  },
  'remote-confirm': () => {
    if (!isHttpsAddress(ui.urlDraft)) {
      ui.urlError = URL_HELP;
      announce(URL_HELP);
      render();
      return;
    }
    return run(
      'setup_remote',
      { publicUrl: ui.urlDraft.trim() },
      'remote',
      'remote-confirm',
      () => {
        ui.remoteOpen = false;
        ui.urlDraft = '';
      },
    );
  },
  'remote-off': () =>
    run('setup_remote', { publicUrl: null }, 'remote', 'remote-off', () => {
      ui.remoteOpen = false;
      ui.urlDraft = '';
      ui.token = null;
    }),
  'passkey-create': () => createToken('passkey-create'),
  'passkey-new': () => createToken('passkey-new'),
  'passkey-done': () =>
    run('setup_first_passkey_done', {}, 'passkey', 'passkey-done', () => {
      ui.token = null;
    }),
};

function createToken(id) {
  return run('setup_first_passkey', {}, 'passkey', id, (view) => {
    ui.token = {
      userName: view.userName,
      token: view.token,
      signUpUrl: view.signUpUrl,
      browserFailure: view.browserFailure ?? null,
    };
  });
}

async function copy(node) {
  const key = node.dataset.key;
  try {
    await navigator.clipboard.writeText(node.dataset.copy);
  } catch {
    ui.messages = { ...ui.messages, [node.dataset.row]: COPY_FAILED };
    announce(COPY_FAILED);
    render();
    return;
  }
  ui.copied = key;
  render();
  setTimeout(() => {
    if (ui.copied === key) ui.copied = '';
    render();
  }, COPIED_MS);
}

document.addEventListener('click', (event) => {
  const node = event.target.closest('button[data-key]');
  if (node === null || node.disabled) return;
  if (node.dataset.copy !== undefined) void copy(node);
  else void ACTIONS[node.dataset.key]?.();
});

document.addEventListener('input', (event) => {
  if (event.target.id !== 'public-url') return;
  ui.urlDraft = event.target.value;
  if (ui.urlError) {
    ui.urlError = '';
    announce('');
    render();
  }
});

document.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' || event.isComposing || event.target.id !== 'public-url') return;
  event.preventDefault();
  const confirm = document.querySelector('button[data-key="remote-confirm"]:not(:disabled)');
  if (!confirm) return;
  if (isHttpsAddress(ui.urlDraft)) confirm.focus();
  confirm.click();
});

document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || event.isComposing || ui.busy?.row === 'remote') return;
  if (!ui.remoteOpen) {
    void invoke('close_self');
    return;
  }
  pendingFocus = { key: 'remote-toggle', row: 'remote' };
  ACTIONS['remote-toggle']();
  pendingFocus = null;
});

byId('close').addEventListener('click', () => invoke('close_self'));

const refresh = () =>
  invoke('setup_state')
    .then((view) => {
      ui.pollError = '';
      takeView(view);
      render();
    })
    .catch((error) => {
      ui.pollError = sentence(error);
      render();
    });
refresh();
setInterval(() => {
  if (document.activeElement?.id !== 'public-url') refresh();
}, POLL_SECONDS * 1000);
