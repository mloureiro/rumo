import {
  EMPTY,
  HEADS,
  IN_USE_TEXT,
  foldersScreen,
  outcomeEffects,
  samePath,
} from './folders-view.js';

const invoke = window.__TAURI_INTERNALS__.invoke;
const byId = (id) => document.getElementById(id);
const banner = byId('banner');
const reading = byId('reading');
const readFailed = byId('read-failed');
const list = byId('list');
const status = byId('status');
const add = byId('add');
const close = byId('close');
const retry = byId('retry');
const live = byId('live');

let view = null;
let busy = null;
let failure = null;
let mark = null;
let inUse = null;
let markTimer;
let epoch = 0;

const savedMs = () => {
  const value = parseFloat(
    window.getComputedStyle(document.documentElement).getPropertyValue('--rumo-duration-saved'),
  );
  return Number.isFinite(value) ? value : 3000;
};

const element = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

const icon = (className) => {
  const node = element('i', className);
  node.setAttribute('aria-hidden', 'true');
  return node;
};

function markOf(shown) {
  const node = element('span', `mark ${shown.tone}`);
  node.append(icon(shown.icon), shown.label);
  return node;
}

function rowOf(row, disabled) {
  const item = element('div', 'step');
  item.setAttribute('role', 'listitem');
  item.dataset.path = row.path;
  const name = element('span', 'name', row.name);
  if (row.mark) name.append(markOf(row.mark));
  const remove = element('button', 'danger remove');
  remove.type = 'button';
  remove.disabled = disabled;
  remove.setAttribute('aria-busy', String(row.removing));
  remove.append(icon(row.removing ? 'ph ph-circle-notch spin' : 'ph-bold ph-trash'), 'Remove');
  const act = element('div', 'act');
  act.append(remove);
  const desc = element('div', 'desc');
  desc.append(element('div', 'path', row.path), element('div', 'help', row.repository));
  item.append(icon('ph ph-folder-simple muted'), name, act, desc);
  if (row.inUse) {
    const message = element('p', 'message warn');
    message.setAttribute('role', 'alert');
    message.append(icon('ph-fill ph-warning-circle'), element('span', '', IN_USE_TEXT));
    item.append(message);
  }
  return item;
}

function emptyRow() {
  const item = element('div', 'step');
  item.setAttribute('role', 'listitem');
  const desc = element('div', 'desc', EMPTY.description);
  item.append(icon('ph ph-folder-simple-plus muted'), element('span', 'name', EMPTY.name), desc);
  return item;
}

function setRegion(node, on) {
  if (on) {
    node.tabIndex = 0;
    node.setAttribute('role', 'region');
    node.setAttribute('aria-label', 'Failure reason');
  } else {
    node.removeAttribute('tabindex');
    node.removeAttribute('role');
    node.removeAttribute('aria-label');
  }
}

function renderList(screen) {
  const focused = document.activeElement?.closest?.('[data-path]')?.dataset.path;
  list.replaceChildren(
    ...(screen.list === 'empty'
      ? [emptyRow()]
      : screen.rows.map((row) => rowOf(row, screen.removeDisabled))),
  );
  list.hidden = !['rows', 'empty'].includes(screen.list);
  if (focused === undefined || document.activeElement !== document.body) return;
  const again = [...list.querySelectorAll('[data-path]')].find(
    (row) => row.dataset.path === focused,
  );
  const button = again?.querySelector('button');
  if (button && !button.disabled) button.focus();
}

function renderStatus(shown) {
  status.hidden = shown.phase === 'none';
  status.className = `status fit ${shown.phase === 'none' ? '' : shown.phase}`.trim();
  const failed = shown.phase === 'failed';
  byId('status-icon').className = failed ? 'ph-fill ph-warning danger' : 'ph ph-circle-notch spin';
  byId('status-head').textContent = failed ? shown.head : '';
  const text = byId('status-text');
  text.textContent = failed ? (shown.reason ?? '') : (shown.text ?? '');
  text.className = failed ? 'reason' : '';
  setRegion(text, failed && text.scrollHeight > text.clientHeight);
}

function render() {
  const screen = foldersScreen({ view, busy, failure, mark, inUse });
  banner.hidden = screen.banner === null;
  byId('banner-text').textContent = screen.banner ?? '';
  reading.hidden = screen.list !== 'loading';
  readFailed.hidden = screen.readFailure === null;
  if (screen.readFailure) {
    byId('read-head').textContent = screen.readFailure.head;
    const reason = byId('read-reason');
    reason.textContent = screen.readFailure.reason;
    setRegion(reason, reason.scrollHeight > reason.clientHeight);
  }
  retry.disabled = screen.retryDisabled;
  renderList(screen);
  renderStatus(screen.status);
  add.disabled = screen.addDisabled;
  add.setAttribute('aria-busy', String(screen.addBusy));
  add.querySelector('i').className = screen.addBusy
    ? 'ph ph-circle-notch spin'
    : 'ph-bold ph-folder-simple-plus';
  return screen;
}

const changing = () => busy !== null && busy.kind !== 'reading';

const rowFor = (path) =>
  [...list.querySelectorAll('[data-path]')].find((row) => samePath(row.dataset.path, path));

function focusDefault() {
  (add.disabled ? close : add).focus();
}

function focusFailure() {
  status.scrollIntoView({ block: 'end' });
  byId('status-head').focus({ preventScroll: true });
}

function focusAfter(action, outcome, neighbours) {
  const kind = outcome?.kind;
  if (kind === 'add-failed' || kind === 'remove-failed') return focusFailure();
  if (action === 'picking') return focusDefault();
  if (kind === 'removed') {
    const rows = [...list.querySelectorAll('[data-path]')];
    const target = rows.find((row) =>
      neighbours.after.some((path) => samePath(path, row.dataset.path)),
    );
    const prior = rows.find((row) =>
      neighbours.before.some((path) => samePath(path, row.dataset.path)),
    );
    const next = (target ?? prior)?.querySelector('button');
    return next ? next.focus() : focusDefault();
  }
  const button = outcome ? rowFor(outcome.path)?.querySelector('button') : null;
  return button && !button.disabled ? button.focus() : focusDefault();
}

function revealMarked(outcome) {
  if (outcome?.kind === 'added' || outcome?.kind === 'already-listed') {
    rowFor(outcome.path)?.scrollIntoView({ block: 'nearest' });
  }
}

function applyEffects(effects) {
  failure = effects.failure ?? null;
  mark = effects.mark ?? null;
  inUse = effects.inUse ?? null;
  window.clearTimeout(markTimer);
  if (mark) {
    markTimer = window.setTimeout(() => {
      mark = null;
      render();
    }, savedMs());
  }
  if (effects.announcement) live.textContent = effects.announcement;
}

function around(path) {
  const paths = (view?.folders ?? []).map((folder) => folder.path);
  const index = paths.findIndex((candidate) => samePath(candidate, path));
  return { before: paths.slice(0, index).reverse(), after: paths.slice(index + 1) };
}

async function settle(call, failedHead, path) {
  try {
    view = await call();
    return view.outcome;
  } catch (error) {
    const kind = failedHead === HEADS.add ? 'add-failed' : 'remove-failed';
    return { kind, path: path ?? '', reason: String(error) };
  }
}

async function act(kind, call, failedHead, path) {
  const neighbours = path === undefined ? { before: [], after: [] } : around(path);
  epoch += 1;
  busy = path === undefined ? { kind } : { kind, path };
  failure = null;
  mark = null;
  inUse = null;
  window.clearTimeout(markTimer);
  live.textContent = '';
  render();
  const outcome = await settle(call, failedHead, path);
  busy = null;
  applyEffects(outcomeEffects(outcome));
  render();
  revealMarked(outcome);
  focusAfter(kind, outcome, neighbours);
}

async function load(visible) {
  if (busy !== null) return;
  epoch += 1;
  const mine = epoch;
  if (visible) {
    busy = { kind: 'reading' };
    render();
  }
  try {
    const next = await invoke('folders_state');
    if (mine !== epoch) return;
    view = next;
  } catch (error) {
    if (mine !== epoch) return;
    view = { connected: true, folders: null, readFailure: String(error), outcome: null };
  }
  busy = null;
  render();
}

add.addEventListener('click', () => act('picking', () => invoke('folders_add'), HEADS.add));

list.addEventListener('click', (event) => {
  const button = event.target.closest?.('button.remove');
  if (!button || button.disabled) return;
  const { path } = button.closest('[data-path]').dataset;
  void act('removing', () => invoke('folders_remove', { path }), HEADS.remove, path);
});

retry.addEventListener('click', async () => {
  await load(true);
  focusDefault();
});

close.addEventListener('click', () => invoke('close_self'));

document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || event.isComposing || changing()) return;
  void invoke('close_self');
});

window.addEventListener('focus', () => void load(false));

render();
load(true).then(focusDefault);
