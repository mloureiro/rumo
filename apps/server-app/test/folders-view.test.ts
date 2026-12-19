import { describe, expect, it } from 'vitest';
import {
  HEADS,
  NOT_CONNECTED_TEXT,
  folderName,
  foldersScreen as render,
  outcomeEffects,
} from '../frontend/folders-view.js';

interface Row {
  name: string;
  path: string;
  repository: string;
  mark: { label: string; tone: string } | null;
  inUse: boolean;
  removing: boolean;
}

const foldersScreen = (model: Record<string, unknown>) =>
  render(model as never) as unknown as Record<string, unknown> & { rows: Row[] };

const rumo = { id: 'a', path: '/Users/x/workspace/rumo', repo: 'x/rumo' };
const notes = { id: 'b', path: '/Users/x/notes/', repo: null };

const view = (over: Record<string, unknown> = {}) => ({
  connected: true,
  folders: [rumo, notes],
  readFailure: null,
  outcome: null,
  ...over,
});

describe('[server-app-107] Folders window screen', () => {
  it('lists each folder with its name, path, repository line and no mark or in-use line', () => {
    const screen = foldersScreen({ view: view() });

    expect(screen.list).toBe('rows');
    expect(screen.banner).toBeNull();
    expect(screen.rows.map((row) => [row.name, row.path, row.repository])).toEqual([
      ['rumo', '/Users/x/workspace/rumo', 'Repository x/rumo'],
      ['notes', '/Users/x/notes/', 'No repository'],
    ]);
    expect(screen.rows.every((row) => row.mark === null && !row.inUse && !row.removing)).toBe(true);
    expect(screen).toMatchObject({ addDisabled: false, removeDisabled: false });
    expect(screen.status).toEqual({ phase: 'none' });
  });

  it.each([
    ['empty list', { view: view({ folders: [] }) }, { list: 'empty', addDisabled: false }],
    [
      'first read',
      { view: null, busy: { kind: 'reading' } },
      { list: 'loading', addDisabled: true, banner: null },
    ],
    [
      'read again after a failure',
      {
        view: view({ folders: null, readFailure: 'no config' }),
        busy: { kind: 'reading' },
      },
      { list: 'loading', addDisabled: true },
    ],
    [
      'read failed',
      { view: view({ folders: null, readFailure: 'no config' }) },
      {
        list: 'read-failed',
        readFailure: { head: HEADS.read, reason: 'no config' },
        retryDisabled: false,
      },
    ],
    [
      'not connected, list readable',
      { view: view({ connected: false }) },
      { list: 'rows', banner: NOT_CONNECTED_TEXT, addDisabled: true, removeDisabled: true },
    ],
    [
      'not connected, list unreadable',
      { view: view({ connected: false, folders: null, readFailure: 'x' }) },
      { list: 'read-failed', banner: NOT_CONNECTED_TEXT, addDisabled: true },
    ],
    [
      'picker open',
      { view: view(), busy: { kind: 'picking' } },
      {
        addBusy: true,
        addDisabled: true,
        removeDisabled: true,
        status: { phase: 'none' },
      },
    ],
    [
      'removing',
      { view: view(), busy: { kind: 'removing', path: '/Users/x/notes' } },
      {
        addDisabled: true,
        removeDisabled: true,
        status: { phase: 'busy', text: 'Removing /Users/x/notes…' },
      },
    ],
    [
      'add failed',
      { view: view(), failure: { head: HEADS.add, reason: 'limit reached' } },
      { status: { phase: 'failed', head: HEADS.add, reason: 'limit reached' } },
    ],
  ])('%s', (_name, model, expected) => {
    expect(foldersScreen(model)).toMatchObject(expected);
  });

  it('marks only the row of the added path, tolerating a trailing slash', () => {
    const screen = foldersScreen({
      view: view(),
      mark: { path: '/Users/x/notes', kind: 'added' },
    });

    expect(screen.rows.map((row) => row.mark?.label ?? null)).toEqual([null, 'Added']);
  });

  it('labels an already listed pick with its own mark', () => {
    const screen = foldersScreen({
      view: view(),
      mark: { path: '/Users/x/workspace/rumo', kind: 'already-listed' },
    });

    expect(screen.rows[0]?.mark).toMatchObject({ label: 'Already listed', tone: 'muted' });
  });

  it('shows the in-use line only under the refused row and the spinner only on the removing one', () => {
    const refused = foldersScreen({ view: view(), inUse: '/Users/x/workspace/rumo' });
    const removing = foldersScreen({
      view: view(),
      busy: { kind: 'removing', path: '/Users/x/workspace/rumo' },
    });

    expect(refused.rows.map((row) => row.inUse)).toEqual([true, false]);
    expect(removing.rows.map((row) => row.removing)).toEqual([true, false]);
  });
});

describe('[server-app-107] Folders window outcomes', () => {
  it.each([
    [
      'added',
      { kind: 'added', path: '/a' },
      { mark: { path: '/a', kind: 'added' }, announcement: 'Added /a.' },
    ],
    [
      'already-listed',
      { kind: 'already-listed', path: '/a' },
      { mark: { path: '/a', kind: 'already-listed' }, announcement: '/a is already listed.' },
    ],
    ['removed', { kind: 'removed', path: '/a' }, { announcement: 'Removed /a.' }],
    ['in-use', { kind: 'in-use', path: '/a' }, { inUse: '/a' }],
    [
      'add-failed',
      { kind: 'add-failed', path: '/a', reason: 'why' },
      { failure: { head: HEADS.add, reason: 'why' } },
    ],
    [
      'remove-failed',
      { kind: 'remove-failed', path: '/a', reason: 'why' },
      { failure: { head: HEADS.remove, reason: 'why' } },
    ],
    ['cancelled', { kind: 'cancelled', path: '' }, {}],
    ['no outcome', null, {}],
  ])('%s', (_name, outcome, expected) => {
    expect(outcomeEffects(outcome)).toEqual(expected);
  });

  it('names a folder by its last path segment', () => {
    expect([folderName('/a/b/'), folderName('/a/b'), folderName('/')]).toEqual(['b', 'b', '/']);
  });
});
