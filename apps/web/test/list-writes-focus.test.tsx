import { useLayoutEffect, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createToastHub, ToastProvider } from '../src/components/toasts.js';
import type { ListGroupCards } from '../src/routes/list/list-groups.js';
import { useListWrites, type Leaving } from '../src/routes/list/use-list-writes.js';
import type { BoardCard } from '../src/tasks/card-model.js';

const card = { task: { id: 't1' }, title: 'Parked' } as unknown as BoardCard;
const leaving: Leaving = { uid: 't1', group: 'backlog', index: 0, action: 'move' };
const holding: readonly ListGroupCards[] = [{ key: 'backlog', cards: [card] }];
const emptied: readonly ListGroupCards[] = [{ key: 'backlog', cards: [] }];

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe('focus after a row leaves List', () => {
  it('[web-477] reaches Undo when the write settles just after the row has left', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', false);
    let answer = (): void => undefined;
    let start = (): void => undefined;
    let drop = (): void => undefined;

    function Page(): ReactNode {
      const [groups, setGroups] = useState(holding);
      const { notice, run, leave, announce } = useListWrites(groups);
      start = () => {
        leave(leaving);
        void run('t1', async () => {
          await new Promise<void>((resolve) => {
            answer = resolve;
          });
          announce(card, leaving, { text: 'moved.', href: null, undo: async () => null });
          return null;
        });
      };
      drop = () => setGroups(emptied);
      useLayoutEffect(() => {
        if (groups === emptied) answer();
      }, [groups]);
      return (
        <>
          <h2 tabIndex={-1} data-heading="backlog">
            Backlog
          </h2>
          {notice === null ? null : <button data-list-undo="">Undo</button>}
        </>
      );
    }

    const host = document.body.appendChild(document.createElement('div'));
    const root = createRoot(host);
    root.render(
      <ToastProvider hub={createToastHub()}>
        <Page />
      </ToastProvider>,
    );
    await vi.waitFor(() => expect(host.querySelector('h2')).not.toBeNull());
    start();
    drop();

    await vi.waitFor(() => expect(document.activeElement?.textContent).toBe('Undo'));
    root.unmount();
  });
});
