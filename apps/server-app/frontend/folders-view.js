export const HEADS = {
  add: 'The folder could not be added',
  remove: 'The folder could not be removed',
  read: 'The folders could not be read',
};

export const IN_USE_TEXT =
  'Not removed: open tasks or schedules on the board use this folder. Move them to another folder there, or finish them, then remove it again.';

export const NOT_CONNECTED_TEXT =
  'The worker on this Mac is not connected, so its folders cannot change. Connect it from the menu-bar menu: Connect worker…';

export const EMPTY = {
  name: 'No folders yet',
  description: 'The worker takes no task until it has one. Add folder… lets you pick one.',
};

const MARKS = {
  added: { label: 'Added', icon: 'ph-fill ph-check-circle', tone: 'done' },
  'already-listed': { label: 'Already listed', icon: 'ph-bold ph-info', tone: 'muted' },
};

const trimmed = (path) => (path.length > 1 ? path.replace(/\/+$/, '') : path);

export const samePath = (left, right) => trimmed(left) === trimmed(right);

export function folderName(path) {
  const clean = trimmed(path);
  return clean.slice(clean.lastIndexOf('/') + 1) || clean;
}

export function outcomeEffects(outcome) {
  if (outcome === null) return {};
  const { kind, path, reason } = outcome;
  switch (kind) {
    case 'added':
      return { mark: { path, kind }, announcement: `Added ${path}.` };
    case 'already-listed':
      return { mark: { path, kind }, announcement: `${path} is already listed.` };
    case 'removed':
      return { announcement: `Removed ${path}.` };
    case 'in-use':
      return { inUse: path };
    case 'add-failed':
      return { failure: { head: HEADS.add, reason } };
    case 'remove-failed':
      return { failure: { head: HEADS.remove, reason } };
    default:
      return {};
  }
}

function rowOf(folder, { mark, inUse, busy }) {
  return {
    path: folder.path,
    name: folderName(folder.path),
    repository: folder.repo ? `Repository ${folder.repo}` : 'No repository',
    mark: mark && samePath(mark.path, folder.path) ? MARKS[mark.kind] : null,
    inUse: typeof inUse === 'string' && samePath(inUse, folder.path),
    removing: busy?.kind === 'removing' && samePath(busy.path, folder.path),
  };
}

function listState(view, busy) {
  if (view === null) return 'loading';
  if (view.folders === null) return busy?.kind === 'reading' ? 'loading' : 'read-failed';
  return view.folders.length === 0 ? 'empty' : 'rows';
}

function statusOf(busy, failure) {
  if (busy?.kind === 'removing') return { phase: 'busy', text: `Removing ${busy.path}…` };
  if (!busy && failure) return { phase: 'failed', ...failure };
  return { phase: 'none' };
}

export function foldersScreen({ view, busy, failure, mark, inUse }) {
  const list = listState(view, busy);
  const connected = view?.connected === true;
  const idle = !busy;
  return {
    banner: view !== null && !connected ? NOT_CONNECTED_TEXT : null,
    list,
    rows: list === 'rows' ? view.folders.map((folder) => rowOf(folder, { mark, inUse, busy })) : [],
    readFailure:
      list === 'read-failed' ? { head: HEADS.read, reason: view.readFailure ?? '' } : null,
    status: statusOf(busy, failure),
    addDisabled: !connected || !idle || list === 'loading',
    addBusy: busy?.kind === 'picking',
    removeDisabled: !connected || !idle,
    retryDisabled: !idle,
  };
}
