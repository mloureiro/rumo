export const REQUIRED_TOTAL = 1;

const LOCAL_LEAD = (port) => ({
  before: 'The board is running on this Mac at ',
  address: `http://127.0.0.1:${port}`,
  after: '. Connect a worker so tasks can run. Everything else is optional.',
});
const REMOTE_LEAD = (url) => ({
  before: 'The board is reachable at ',
  address: url,
  after: ". Every browser signs in with a passkey, this Mac's too.",
});

const action = (id, label, icon, rank) => ({ id, label, icon, rank });

const WORKER_HELP =
  'Restart or check it from Worker in the menu-bar menu. If the token was refused, reissue it from Settings, Machines on the board and connect again.';

export const withFullStop = (text) => {
  const trimmed = text.trimEnd();
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
};

function workerRow(status) {
  const failure =
    typeof status.workerFailure === 'string' && status.workerFailure !== ''
      ? status.workerFailure
      : null;
  const done = status.workerConnected && failure === null;
  const failed = failure !== null;
  const describe = () => {
    if (failed) return withFullStop(failure);
    if (done) return 'A worker is connected.';
    return 'A worker runs the tasks on this Mac. Open the board and follow its set-up guide: it gives the machine token and data key to paste in Connect worker.';
  };
  const stateOf = () => {
    if (failed) return { state: 'failed', word: 'Failed' };
    return done ? { state: 'done', word: 'Done' } : { state: 'todo', word: 'To do' };
  };
  const tokenFromBoardFirst = !done && !failed;
  const openBoard = (rank) => action('open-board', 'Open board', 'arrow-square-out', rank);
  const connect = (rank) => action('connect-worker', 'Connect worker…', 'plugs-connected', rank);
  return {
    id: 'worker',
    name: 'Connect a worker',
    ...stateOf(),
    description: describe(),
    help: failed ? WORKER_HELP : null,
    actions: tokenFromBoardFirst
      ? [connect('secondary'), openBoard('primary')]
      : [openBoard('secondary'), connect(done ? 'secondary' : 'primary')],
    detail: null,
  };
}

function remoteRow(status, ui) {
  const open = ui.remoteOpen === true;
  const confirm = action(
    'remote-confirm',
    status.remote ? 'Save address' : 'Turn on remote access',
    status.remote ? 'check' : 'power',
    'primary',
  );
  const hide = {
    ...action('remote-toggle', 'Hide', 'caret-up', 'quiet'),
    alt: status.remote ? 'Change address' : 'Set up remote access',
  };
  const turnOff = action('remote-off', 'Turn off', 'power', 'danger');
  const description = (() => {
    if (status.remote) return `On at ${status.publicUrl}`;
    if (open)
      return "Reach the board through a tunnel. Every browser then signs in with a passkey, this Mac's too.";
    return 'The board answers on this Mac only. Nobody needs to sign in.';
  })();
  const actions = (() => {
    if (status.remote && open) return [turnOff, hide];
    if (status.remote)
      return [
        turnOff,
        { ...action('remote-toggle', 'Change address', 'pencil-simple', 'secondary'), alt: 'Hide' },
      ];
    if (open) return [hide];
    return [
      { ...action('remote-toggle', 'Set up remote access', 'globe', 'secondary'), alt: 'Hide' },
    ];
  })();
  return {
    id: 'remote',
    name: 'Remote access',
    state: status.remote ? 'done' : 'off',
    word: status.remote ? 'On' : 'Off',
    description,
    actions,
    detail: open ? { kind: 'remote', confirm } : null,
  };
}

function passkeyRow(status, ui) {
  const base = { id: 'passkey', name: 'First passkey', detail: null, actions: [] };
  if (status.remote && status.firstPasskeyAdded) {
    return {
      ...base,
      state: 'done',
      word: 'Done',
      description: 'Added. Add more from the board: Settings, Account, Passkeys.',
    };
  }
  if (status.remote && ui.token) {
    const opened = ui.token.browserFailure
      ? `The browser did not open: ${ui.token.browserFailure}. Use the address below.`
      : 'A browser opened the sign-up page. Sign up with this name and token, then create the passkey.';
    return {
      ...base,
      state: 'todo',
      word: 'To do',
      description: opened,
      detail: {
        kind: 'token',
        userName: ui.token.userName,
        token: ui.token.token,
        signUpUrl: ui.token.signUpUrl,
        actions: [
          action('passkey-new', 'Create a new token', 'arrow-clockwise', 'quiet'),
          action('passkey-done', 'I added my passkey', 'check', 'primary'),
        ],
      },
    };
  }
  if (status.remote && status.firstPasskeyOpen) {
    return {
      ...base,
      state: 'todo',
      word: 'To do',
      description:
        'A sign-up token is open. Create a new token to see it again, or confirm once you have added the passkey.',
      actionsBelow: true,
      actions: [
        action('passkey-new', 'Create a new token', 'arrow-clockwise', 'quiet'),
        action('passkey-done', 'I added my passkey', 'check', 'primary'),
      ],
    };
  }
  if (status.remote) {
    return {
      ...base,
      state: 'todo',
      word: 'To do',
      description: 'Opens the sign-up page in your browser and gives you a one-time token.',
      actions: [action('passkey-create', 'Create my first passkey', 'fingerprint', 'primary')],
    };
  }
  return {
    ...base,
    state: 'unavailable',
    word: 'Not available yet',
    description: 'Needs remote access.',
  };
}

function phoneRow(status) {
  const base = { id: 'phone', name: 'Phone', detail: null };
  if (status.remote && status.firstPasskeyAdded) {
    return {
      ...base,
      state: 'todo',
      word: 'To do',
      description: `On the phone, add ${status.publicUrl}, choose Sign in with your browser, and approve the code it shows from a signed-in browser.`,
      actions: [{ ...action('copy-phone', 'Copy', 'copy', 'secondary'), copies: status.publicUrl }],
    };
  }
  return {
    ...base,
    state: 'unavailable',
    word: 'Not available yet',
    description: status.remote ? 'Needs your first passkey.' : 'Needs remote access and a passkey.',
    actions: [],
  };
}

const demoteAction = (item) => (item.rank === 'primary' ? { ...item, rank: 'secondary' } : item);

function demote(row) {
  const { detail } = row;
  const detailDemoted = (() => {
    if (detail?.kind === 'remote') return { ...detail, confirm: demoteAction(detail.confirm) };
    if (detail?.kind === 'token') return { ...detail, actions: detail.actions.map(demoteAction) };
    return detail;
  })();
  return { ...row, actions: row.actions.map(demoteAction), detail: detailDemoted };
}

function activeStep(worker, remote, passkey) {
  if (worker.state === 'todo' || worker.state === 'failed') return 'worker';
  if (remote.detail !== null) return 'remote';
  if (passkey.state === 'todo') return 'passkey';
  return null;
}

export function describeSetup(status, ui = {}) {
  const worker = workerRow(status);
  const remote = remoteRow(status, ui);
  const passkey = passkeyRow(status, ui);
  const phone = phoneRow(status);
  const active = activeStep(worker, remote, passkey);
  const [workerFinal, ...optionalRows] = [worker, remote, passkey, phone].map((row) => ({
    ...(row.id === active ? row : demote(row)),
    active: row.id === active,
  }));
  const done = worker.state === 'done' ? 1 : 0;
  return {
    lead: status.remote ? REMOTE_LEAD(status.publicUrl) : LOCAL_LEAD(status.port),
    required: { done, total: REQUIRED_TOTAL, label: `${done} of ${REQUIRED_TOTAL} done` },
    requiredRows: [workerFinal],
    optionalRows,
    active,
  };
}
