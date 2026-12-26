import { Kbd, Modal } from '@mantine/core';
import type { ReactNode } from 'react';

import { currentBridge } from '../bridge/index.js';
import { isApplePlatform, submitKeys } from './platform.js';
import './shortcuts.css';

interface Shortcut {
  readonly name: string;
  readonly keys: readonly string[];
}

const web = (): readonly Shortcut[] => [
  { name: 'New task', keys: ['C'] },
  { name: 'Send', keys: submitKeys() },
  { name: 'Pick an answer', keys: ['1–9'] },
  { name: 'Accept the suggested reply', keys: ['Tab'] },
  { name: 'Skills', keys: ['/'] },
  { name: 'Move a task in the List', keys: ['Space', '↑↓'] },
  { name: 'Move a task on the Board', keys: ['Space', '↑↓', '←→'] },
];

const desktopApp = (): readonly Shortcut[] => {
  const command = isApplePlatform() ? '⌘' : 'Ctrl';
  return [
    { name: 'Close the tab', keys: [command, 'W'] },
    { name: 'Go to a tab', keys: [command, '1–9'] },
    { name: 'Next tab', keys: ['Ctrl', 'Tab'] },
    { name: 'Split the window', keys: [command, '\\'] },
  ];
};

function ShortcutList(props: { readonly shortcuts: readonly Shortcut[] }): ReactNode {
  return (
    <dl className="rumo-shortcuts">
      {props.shortcuts.map((shortcut) => (
        <div key={shortcut.name} className="rumo-shortcut">
          <dt>{shortcut.name}</dt>
          <dd>
            {shortcut.keys.map((key) => (
              <Kbd key={key}>{key}</Kbd>
            ))}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function ShortcutsPanel(props: {
  readonly opened: boolean;
  readonly onClose: () => void;
}): ReactNode {
  return (
    <Modal opened={props.opened} onClose={props.onClose} title="Keyboard shortcuts">
      <ShortcutList shortcuts={web()} />
      {currentBridge()?.kind === 'client-app' ? (
        <>
          <h3 className="rumo-shortcuts-title">Desktop app</h3>
          <ShortcutList shortcuts={desktopApp()} />
        </>
      ) : null}
    </Modal>
  );
}
