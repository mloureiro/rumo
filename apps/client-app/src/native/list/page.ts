import { listen } from '@tauri-apps/api/event';
import {
  BLANK_NAME_MESSAGE,
  addressProblemMessage,
  serverNamespace,
  type ServerAddressProblem,
} from '@rumo/web';

import { h, icon } from '../shared/dom.js';
import {
  type AddDraft,
  command,
  type OpenFailure,
  type ServerEntry,
  type StoreFailure,
  type Unreachable,
  type WindowError,
} from '../shared/invoke.js';
import { elapsedText } from './elapsed.js';

export const DELETION_RETRY_DELAYS_MS: readonly number[] = [200, 500, 1000, 2000, 4000];
const ELAPSED_REFRESH_MS = 60_000;
const LOCAL_ADDRESS = 'http://127.0.0.1:4785';

export interface ListOptions {
  readonly destroyNamespace?: (serverId: string) => Promise<void>;
  readonly retryDelaysMs?: readonly number[];
}

interface Purge {
  readonly purge: string;
}

type RowControl = 'open' | 'rename' | 'remove';

type FocusRequest = { readonly row: string; readonly control: RowControl } | 'add-name';

interface AlertOptions {
  readonly retry?: () => void;
  readonly tone?: 'warning';
}

const OPENING = 'Opening…';
const SAVING = 'Saving…';
const ROW_CONTROLS: readonly RowControl[] = ['open', 'rename', 'remove'];

const NAMESPACE_DATABASE = /^rumo:([0-9a-f-]{36})$/;
const NAMESPACE_KEY = /^ab:([0-9a-f-]{36}):/;
const ADDRESS_ERROR = /^address (\w+)$/;
const BLANK_NAME_ERROR = 'the name is blank';
type NativeAddressProblem = Exclude<ServerAddressProblem, 'ipv6-loopback'>;
const ADDRESS_PROBLEMS: Readonly<Record<NativeAddressProblem, true>> = {
  invalid: true,
  insecure: true,
  credentials: true,
  'pinning-disabled': true,
  declined: true,
};

const isAddressProblem = (code: string | undefined): code is NativeAddressProblem =>
  code !== undefined && Object.hasOwn(ADDRESS_PROBLEMS, code);

const messageOf = (failure: unknown): string =>
  failure instanceof Error ? failure.message : String(failure);

function addFormProblem(failure: unknown): string {
  const text = messageOf(failure);
  const code = ADDRESS_ERROR.exec(text)?.[1];
  if (isAddressProblem(code)) return addressProblemMessage(code, true);
  return text === BLANK_NAME_ERROR ? BLANK_NAME_MESSAGE : text;
}

function label(text: string, reserve: string): HTMLElement {
  return h('span', { class: 'label', 'data-reserve': reserve }, text);
}

function button(
  label: string | HTMLElement,
  glyph: string | undefined,
  ...classes: string[]
): HTMLButtonElement {
  const element = h('button', { type: 'button', class: ['btn', 'btn-sm', ...classes].join(' ') });
  if (glyph !== undefined) element.append(icon(glyph));
  element.append(label);
  return element;
}

function busyContent(button: HTMLButtonElement, text: string): void {
  button.replaceChildren(icon('circle-notch', { spin: true }), label(text, text));
  button.setAttribute('aria-busy', 'true');
}

function field(label: string, id: string, input: HTMLInputElement): HTMLElement {
  input.id = id;
  return h('div', { class: 'field' }, h('label', { for: id }, label), input);
}

function flagField(input: HTMLInputElement, problemId: string | undefined): void {
  if (problemId === undefined) {
    input.removeAttribute('aria-invalid');
    input.removeAttribute('aria-describedby');
    return;
  }
  input.setAttribute('aria-invalid', 'true');
  input.setAttribute('aria-describedby', problemId);
}

export async function mountList(root: HTMLElement, options: ListOptions = {}): Promise<void> {
  const destroyNamespace =
    options.destroyNamespace ?? ((serverId: string) => serverNamespace(serverId).destroy());
  const retryDelays = options.retryDelaysMs ?? DELETION_RETRY_DELAYS_MS;

  let servers: ServerEntry[] = [];
  let unreachable = new Map<string, number>();
  const opening = new Set<string>();

  const alerts = h('div', { role: 'alert', class: 'alerts' });
  const rows = h('ul', { 'aria-label': 'Servers', class: 'servers' });
  const count = h('span', { class: 'count' });
  const all = h('button', { type: 'button', class: 'btn btn-sm' }, icon('squares-four'));
  all.append('All servers');
  const empty = h(
    'div',
    { class: 'empty' },
    icon('hard-drives'),
    h('h2', {}, 'No servers yet'),
    h(
      'p',
      {},
      'Add the address of a Rumo server below. If Rumo Server runs on this Mac, its address is ',
      h('code', {}, LOCAL_ADDRESS),
      '.',
    ),
  );

  function showError(text: string, { retry, tone }: AlertOptions = {}): void {
    const dismiss = h('button', { type: 'button', class: 'btn btn-sm btn-quiet' }, 'Dismiss');
    const actions = h('span', { class: 'actions' }, dismiss);
    const line = h(
      'div',
      { class: tone === 'warning' ? 'alert warning' : 'alert' },
      icon('warning-circle', { weight: 'fill' }),
      h('span', { class: 'message' }, text),
      actions,
    );
    dismiss.addEventListener('click', () => line.remove());
    if (retry) {
      const again = button('Retry', 'arrow-clockwise');
      again.addEventListener('click', () => {
        line.remove();
        retry();
      });
      actions.append(again);
    }
    alerts.append(line);
  }

  async function guarded(job: () => Promise<unknown>): Promise<void> {
    try {
      await job();
    } catch (failure) {
      showError(messageOf(failure));
    }
  }

  async function destroyWithRetry(serverId: string): Promise<boolean> {
    for (const delay of [0, ...retryDelays]) {
      if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
      try {
        await destroyNamespace(serverId);
        return true;
      } catch {
        continue;
      }
    }
    return false;
  }

  async function purgeNamespace(entry: ServerEntry): Promise<void> {
    if (await destroyWithRetry(entry.id)) return;
    showError(`Couldn't delete the stored data of ${entry.name}.`, {
      retry: () => {
        void purgeNamespace(entry);
      },
    });
  }

  async function sweepUnlisted(listed: ReadonlySet<string>): Promise<void> {
    const found = new Set<string>();
    for (const database of await indexedDB.databases()) {
      const id = NAMESPACE_DATABASE.exec(database.name ?? '')?.[1];
      if (id !== undefined) found.add(id);
    }
    for (let index = 0; index < localStorage.length; index += 1) {
      const id = NAMESPACE_KEY.exec(localStorage.key(index) ?? '')?.[1];
      if (id !== undefined) found.add(id);
    }
    for (const id of found) {
      if (!listed.has(id)) await destroyNamespace(id).catch(() => undefined);
    }
  }

  function syncUnreachable(item: Element): void {
    const entry = item.querySelector('.entry');
    const at = unreachable.get(item.getAttribute('data-id') ?? '');
    entry?.querySelector('.state')?.remove();
    if (entry === null || at === undefined) return;
    const since = Math.max(0, Date.now() / 1000 - at);
    const text = `Could not be reached, ${elapsedText(since)}`;
    entry.append(
      h('span', { class: 'state', title: text }, icon('wifi-slash'), h('span', {}, text)),
    );
  }

  const syncAllUnreachable = (): void => {
    for (const item of rows.children) syncUnreachable(item);
  };

  async function loadUnreachable(): Promise<void> {
    const records = await command<Unreachable[] | undefined>('list_unreachable').catch(
      () => undefined,
    );
    unreachable = new Map((records ?? []).map((record) => [record.serverId, record.at]));
  }

  async function refreshUnreachable(): Promise<void> {
    await loadUnreachable();
    syncAllUnreachable();
  }

  function renameForm(entry: ServerEntry, done: () => void): HTMLFormElement {
    const name = h('input', { name: 'name', 'aria-label': 'Name', value: entry.name });
    const problemId = `rename-problem-${entry.id}`;
    const cancel = h('button', { type: 'button', class: 'btn btn-sm btn-quiet' }, 'Cancel');
    const save = h('button', { type: 'submit', class: 'btn btn-sm' }, icon('check'));
    save.append(label('Save', SAVING));
    cancel.addEventListener('click', done);
    const column = h('div', { class: 'field' }, name);
    const form = h('form', { class: 'inline' }, column, cancel, save);
    form.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') done();
    });
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      if (save.hasAttribute('aria-busy')) return;
      column.querySelector('.error-text')?.remove();
      flagField(name, undefined);
      if (name.value.trim() === '') {
        flagField(name, problemId);
        column.append(
          h(
            'span',
            { class: 'error-text', id: problemId, role: 'alert' },
            icon('warning-circle'),
            BLANK_NAME_MESSAGE,
          ),
        );
        return;
      }
      name.disabled = true;
      cancel.disabled = true;
      save.disabled = true;
      busyContent(save, SAVING);
      void guarded(async () => {
        try {
          await command('rename_server', { serverId: entry.id, name: name.value });
        } finally {
          await refresh({ row: entry.id, control: 'rename' });
        }
      });
    });
    return form;
  }

  function setOpening(serverId: string, active: boolean): void {
    if (active) opening.add(serverId);
    else opening.delete(serverId);
    for (const item of rows.children) {
      if (item.getAttribute('data-id') === serverId) paintOpening(item, active);
    }
  }

  function paintOpening(item: Element, active: boolean): void {
    for (const control of item.querySelectorAll<HTMLButtonElement>('.actions button')) {
      control.disabled = active;
    }
    const open = item.querySelector<HTMLButtonElement>('.open');
    if (open === null) return;
    if (active) {
      busyContent(open, OPENING);
      return;
    }
    open.removeAttribute('aria-busy');
    open.replaceChildren(icon('arrow-square-out'), label('Open', OPENING));
  }

  async function openServer(serverId: string): Promise<void> {
    if (opening.has(serverId)) return;
    setOpening(serverId, true);
    try {
      await command('open_server', { serverId });
    } catch (failure) {
      showError(messageOf(failure), {
        retry: () => {
          void openServer(serverId);
        },
      });
    } finally {
      setOpening(serverId, false);
      await refreshUnreachable();
    }
  }

  function row(entry: ServerEntry): HTMLElement {
    const open = button(label('Open', OPENING), 'arrow-square-out', 'open');
    const rename = button('Rename', 'pencil-simple', 'rename');
    const remove = button('Remove', 'trash', 'btn-danger', 'remove');
    const item = h('li', { 'data-id': entry.id });
    const summary = h(
      'span',
      { class: 'entry' },
      h('strong', { title: entry.name }, entry.name),
      h('small', { title: entry.url }, entry.url),
    );
    const actions = h('span', { class: 'actions' }, remove, rename, open);
    const view = [h('span', { class: 'tile' }, icon('hard-drives')), summary, actions];
    item.append(...view);
    open.addEventListener('click', () => {
      void openServer(entry.id);
    });
    rename.addEventListener('click', () => {
      const form = renameForm(entry, () => {
        item.replaceChildren(...view);
        rename.focus();
      });
      item.replaceChildren(h('span', { class: 'tile' }, icon('hard-drives')), form);
      form.querySelector('input')?.focus();
    });
    remove.addEventListener('click', () => {
      const index = servers.findIndex((listed) => listed.id === entry.id);
      void guarded(async () => {
        let outcome: Purge | null | undefined;
        try {
          outcome = await command<Purge | null>('list_remove_server', { serverId: entry.id });
        } finally {
          const listed = await refresh();
          focus(afterRemove(entry.id, index, listed));
        }
        if (outcome) await purgeNamespace(entry);
      });
    });
    syncUnreachable(item);
    if (opening.has(entry.id)) paintOpening(item, true);
    return item;
  }

  function focusedRowControl(): FocusRequest | undefined {
    const active = document.activeElement;
    const item = active?.closest('li[data-id]');
    const id = item?.getAttribute('data-id');
    const control = ROW_CONTROLS.find((role) => active?.classList.contains(role));
    return id === null || id === undefined || control === undefined
      ? undefined
      : { row: id, control };
  }

  function focus(request: FocusRequest): void {
    if (request === 'add-name') {
      form.querySelector('input')?.focus();
      return;
    }
    rows.querySelector<HTMLElement>(`li[data-id="${request.row}"] .${request.control}`)?.focus();
  }

  function afterRemove(id: string, index: number, listed: readonly ServerEntry[]): FocusRequest {
    if (listed.some((entry) => entry.id === id)) return { row: id, control: 'remove' };
    const next = listed[index] ?? listed[index - 1];
    return next === undefined ? 'add-name' : { row: next.id, control: 'open' };
  }

  async function refresh(request?: FocusRequest): Promise<ServerEntry[]> {
    servers = await command<ServerEntry[]>('list_servers');
    await loadUnreachable();
    const kept = focusedRowControl();
    rows.replaceChildren(...servers.map(row));
    const target = request ?? kept;
    if (target !== undefined) focus(target);
    count.textContent = String(servers.length);
    count.hidden = servers.length === 0;
    all.hidden = servers.length === 0;
    empty.hidden = servers.length > 0;
    return servers;
  }

  const addProblem = h('p', { role: 'alert', class: 'error-text problem', id: 'add-problem' });

  function addForm(): { form: HTMLFormElement; restore: () => Promise<void> } {
    const name = h('input', { name: 'name' });
    const address = h('input', { name: 'address', placeholder: 'https://board.example.org' });
    const submit = h('button', { type: 'submit', class: 'btn btn-primary' }, icon('plus'));
    submit.append('Add server');
    const form = h(
      'form',
      { class: 'add', 'aria-labelledby': 'add-title' },
      h('h2', { id: 'add-title' }, 'Add a server'),
      h(
        'div',
        { class: 'add-row' },
        h('div', { class: 'name' }, field('Name', 'add-name', name)),
        h('div', { class: 'address' }, field('Address', 'add-address', address)),
        submit,
      ),
      addProblem,
    );
    const show = (text: string, target: HTMLInputElement): void => {
      const wrapper = target.closest('.name, .address');
      if (window.matchMedia('(width < 480px)').matches && wrapper !== null)
        wrapper.append(addProblem);
      else form.append(addProblem);
      addProblem.replaceChildren(icon('warning-circle'), text);
      flagField(target, addProblem.id);
      target.focus();
      addProblem.scrollIntoView({ block: 'nearest' });
    };
    const saveDraft = (): void => {
      void command('list_save_add_draft', { name: name.value, address: address.value }).catch(
        () => undefined,
      );
    };
    form.addEventListener('input', saveDraft);
    const restore = async (): Promise<void> => {
      const draft = await command<AddDraft | undefined>('list_add_draft').catch(() => undefined);
      if (draft === undefined || name.value !== '' || address.value !== '') return;
      name.value = draft.name;
      address.value = draft.address;
    };
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      addProblem.replaceChildren();
      flagField(name, undefined);
      flagField(address, undefined);
      if (name.value.trim() === '') {
        show(BLANK_NAME_MESSAGE, name);
        return;
      }
      void (async () => {
        try {
          const added = await command<ServerEntry | undefined>('list_add_server', {
            name: name.value,
            address: address.value,
          });
          form.reset();
          saveDraft();
          await refresh(added === undefined ? undefined : { row: added.id, control: 'open' });
        } catch (failure) {
          show(addFormProblem(failure), address);
        }
      })();
    });
    return { form, restore };
  }

  async function showQueuedFailures(): Promise<void> {
    const failures = await command<OpenFailure[]>('take_open_failures').catch(() => []);
    for (const failure of failures) {
      const serverId = failure.serverId ?? undefined;
      const known = serverId !== undefined && servers.some((entry) => entry.id === serverId);
      showError(
        failure.text,
        known
          ? {
              retry: () => {
                void openServer(serverId);
              },
            }
          : {},
      );
    }
    if (failures.length > 0) await refreshUnreachable();
  }

  all.addEventListener('click', () => {
    void guarded(() => command('open_all_servers'));
  });
  all.hidden = true;
  count.hidden = true;
  const { form, restore } = addForm();
  root.append(
    h('header', { class: 'head' }, h('h1', {}, 'Servers'), count, all),
    alerts,
    h('div', { class: 'list-area' }, rows, empty),
    form,
  );
  window.setInterval(syncAllUnreachable, ELAPSED_REFRESH_MS);

  await listen<StoreFailure>('store-deletion-failed', ({ payload }) => {
    showError(payload.message, {
      retry: () => {
        void guarded(() => command('retry_store_deletion', { serverId: payload.serverId }));
      },
    });
  });
  await listen<WindowError>('window-error', ({ payload }) => {
    showError(payload.message, { tone: 'warning' });
  });
  await listen('open-failures-queued', () => {
    void showQueuedFailures();
  });
  await listen('servers-changed', () => {
    void guarded(refresh);
  });
  await restore();
  await guarded(async () => {
    const listed = await refresh();
    if (listed.length === 0) form.querySelector('input')?.focus();
    if (!(await command<boolean>('list_is_complete').catch(() => false))) return;
    await sweepUnlisted(new Set(listed.map((entry) => entry.id))).catch(() => undefined);
  });
  await showQueuedFailures();
}
