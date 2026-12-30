import { Button, Text, TextInput } from '@mantine/core';
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

import { LastAnswer } from '../components/ConnectionBanners.js';
import { Check, CircleNotch, HardDrives, Trash } from '../components/icons.js';
import { usePhone } from '../components/layout-tier.js';
import { useKeys } from '../keys/index.js';
import {
  BLANK_NAME_MESSAGE,
  describeConnection,
  isNotAnswering,
  reachesHttpFromHttps,
  checkConnection,
  serverStateWord,
  shownAddress,
  useServers,
  type ConnectionView,
  type ServerEntry,
} from '../servers/index.js';

const FOCUSABLE = 'button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

const ICON = 'var(--rumo-icon-md)';

const RENAME_FAILED = 'The name could not be saved.';

const STOP_ESCAPE = { 'data-mantine-stop-propagation': 'true' } as const;

export interface RowNotice {
  readonly tone: 'ok' | 'danger';
  readonly text: string;
  readonly retry?: () => void;
  readonly takeFocus?: boolean;
}

export const signInWord = (view: ConnectionView, name: string | null): string | null => {
  if (isNotAnswering(view) || view.state !== 'up') return null;
  if (view.server.session === 'valid') return name === null ? 'Signed in' : `Signed in as ${name}`;
  return view.server.requestSignature ? 'Paired, no sign-in' : 'No sign-in needed';
};

export function ServerRow(props: {
  readonly server: ServerEntry;
  readonly onOpen: () => void;
  readonly onNotice: (notice: RowNotice) => void;
  readonly onRemoved: (notice: RowNotice) => void;
}): ReactNode {
  const { server, onOpen, onNotice, onRemoved } = props;
  const {
    active,
    connectionOf,
    lastAnswerAt,
    transportOf,
    transportContext,
    removeServer,
    renameServer,
    recheck,
  } = useServers();
  const view = connectionOf(server.id);
  const connecting = view.state === 'checking';
  const phone = usePhone();
  const stateWord = serverStateWord(view);
  const { state: keys } = useKeys();
  const signIn = signInWord(
    view,
    active?.id === server.id && keys.status === 'unlocked' ? keys.keys.owner : null,
  );
  const answeredAt = isNotAnswering(view) ? lastAnswerAt(server.id) : null;
  const row = useRef<HTMLLIElement>(null);
  const renameButton = useRef<HTMLButtonElement>(null);
  const renameField = useRef<HTMLInputElement>(null);
  const removeButton = useRef<HTMLButtonElement>(null);
  const cancelRemoveButton = useRef<HTMLButtonElement>(null);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameProblem, setRenameProblem] = useState<string | null>(null);
  const [armed, setArmed] = useState(false);
  const [removing, setRemoving] = useState(false);

  useEffect(() => {
    if (armed) cancelRemoveButton.current?.focus();
  }, [armed]);

  useEffect(() => {
    if (!armed) return undefined;
    const outside = (event: Event): void => {
      if (!row.current?.contains(event.target as Node)) setArmed(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [armed]);

  const test = async (): Promise<void> => {
    const transport = transportOf(server.id);
    if (transport === null) return;
    setTesting(true);
    setResult(null);
    const state = await checkConnection({ transport, hasBoundKey: async () => true });
    setTesting(false);
    setResult(
      describeConnection(state, {
        blockedLoopback: reachesHttpFromHttps(transportContext.pageOrigin, server.url),
      }),
    );
    recheck(server.id);
  };

  const startRename = (): void => {
    setArmed(false);
    setRenaming(server.name);
  };

  const startRemove = (): void => {
    setRenaming(null);
    setRenameProblem(null);
    setArmed(true);
  };

  const cancelRemove = (): void => {
    setArmed(false);
    setTimeout(() => removeButton.current?.focus(), 0);
  };

  const cancelRename = (): void => {
    setRenaming(null);
    setRenameProblem(null);
    setTimeout(() => renameButton.current?.focus(), 0);
  };

  const saveRename = async (): Promise<void> => {
    if (renaming === null) return;
    if (renaming.trim() === '') {
      setRenameProblem(BLANK_NAME_MESSAGE);
      renameField.current?.focus();
      return;
    }
    try {
      await renameServer(server.id, renaming);
    } catch {
      setRenameProblem(RENAME_FAILED);
      renameField.current?.focus();
      return;
    }
    setRenaming(null);
    setRenameProblem(null);
    setTimeout(() => renameButton.current?.focus(), 0);
  };

  const onRenameKey = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    cancelRename();
  };

  const remove = async (): Promise<void> => {
    const hadFocus = row.current?.contains(document.activeElement) === true;
    setRemoving(true);
    try {
      const removed = await removeServer(server.id);
      if (removed) {
        onRemoved({ tone: 'ok', text: `Removed ${server.name}.`, takeFocus: hadFocus });
      }
    } catch {
      setArmed(false);
      onNotice({
        tone: 'danger',
        text: `Couldn't delete the stored data of ${server.name}.`,
        retry: () => void remove(),
      });
    } finally {
      setRemoving(false);
    }
  };

  return (
    <li
      ref={row}
      className="rumo-servers-row"
      onBlur={(event) => {
        const next = event.relatedTarget as Node | null;
        if (
          armed &&
          next instanceof Element &&
          !row.current?.contains(next) &&
          next.matches(FOCUSABLE)
        )
          setArmed(false);
      }}
    >
      <HardDrives
        className="rumo-servers-glyph"
        size="var(--rumo-icon-lg)"
        weight="bold"
        aria-hidden="true"
      />
      <div className="rumo-servers-entry">
        {renaming === null ? (
          <div className="rumo-servers-head">
            <strong className="rumo-servers-name">{server.name}</strong>
            {active?.id === server.id ? <span className="rumo-servers-tag">Current</span> : null}
            {stateWord === null ? null : (
              <span
                className="rumo-servers-health"
                data-tone={
                  view.state === 'checking'
                    ? undefined
                    : view.state === 'up' && !isNotAnswering(view)
                      ? 'ok'
                      : 'silent'
                }
              >
                {stateWord}
              </span>
            )}
          </div>
        ) : (
          <div onKeyDown={onRenameKey}>
            <TextInput
              ref={renameField}
              aria-label={`New name for ${server.name}`}
              value={renaming}
              error={renameProblem}
              onChange={(event) => {
                setRenaming(event.currentTarget.value);
                setRenameProblem(null);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  void saveRename();
                }
              }}
              data-autofocus
              autoFocus
              {...STOP_ESCAPE}
            />
          </div>
        )}
        <Text size="xs" c="dimmed" ff="var(--rumo-font-mono)" truncate title={server.url}>
          {shownAddress(server.url)}
        </Text>
        {signIn === null && !connecting ? null : (
          <Text size="xs" c="dimmed" aria-hidden={signIn === null || undefined}>
            {signIn ?? '\u00a0'}
          </Text>
        )}
        {answeredAt === null ? null : (
          <Text size="xs" c="dimmed">
            <LastAnswer at={answeredAt} />
          </Text>
        )}
        {armed ? (
          <Text size="xs">
            {`Remove ${server.name}? Its keys, drafts and cache on this device are deleted.`}
          </Text>
        ) : null}
        {result === null ? null : (
          <Text size="xs" role="status">
            {result}
          </Text>
        )}
      </div>
      <div className="rumo-servers-actions">
        {renaming !== null ? (
          <div className="rumo-servers-group">
            <Button
              size="xs"
              variant="subtle"
              color="var(--rumo-text)"
              onClick={cancelRename}
              {...STOP_ESCAPE}
            >
              Cancel
            </Button>
            <Button
              size="xs"
              variant="default"
              leftSection={<Check size={ICON} weight="bold" aria-hidden="true" />}
              onClick={() => void saveRename()}
              {...STOP_ESCAPE}
            >
              Save
            </Button>
          </div>
        ) : armed ? (
          <div className="rumo-servers-group">
            <Button
              ref={cancelRemoveButton}
              size="xs"
              variant="subtle"
              color="var(--rumo-text)"
              aria-label={`Cancel remove ${server.name}`}
              onClick={cancelRemove}
            >
              Cancel
            </Button>
            <Button
              size="xs"
              variant="subtle"
              color="var(--rumo-danger)"
              loading={removing}
              leftSection={<Trash size={ICON} weight="bold" aria-hidden="true" />}
              aria-label={`Confirm remove ${server.name}`}
              onClick={() => void remove()}
            >
              Remove
            </Button>
          </div>
        ) : (
          <>
            <Button
              ref={removeButton}
              size="xs"
              variant="subtle"
              color="var(--rumo-danger)"
              aria-label={`Remove ${server.name}`}
              onClick={startRemove}
            >
              Remove
            </Button>
            <div className="rumo-servers-group">
              <Button
                ref={renameButton}
                size="xs"
                variant="subtle"
                color="var(--rumo-text)"
                aria-label={`Rename ${server.name}`}
                onClick={startRename}
              >
                Rename
              </Button>
              <Button
                size="xs"
                variant="default"
                aria-disabled={testing || undefined}
                {...(testing ? { 'data-disabled': true } : {})}
                aria-label={
                  phone && testing ? `Test ${server.name}, testing` : `Test ${server.name}`
                }
                onClick={() => {
                  if (!testing) void test();
                }}
              >
                <span className="rumo-servers-reserve" data-reserve="Testing…">
                  <span className="rumo-servers-word">
                    {phone && testing ? (
                      <CircleNotch size={ICON} weight="bold" aria-hidden="true" />
                    ) : null}
                    {testing && !phone ? 'Testing…' : 'Test'}
                  </span>
                </span>
              </Button>
              <Button
                size="xs"
                variant="default"
                disabled={connecting}
                aria-label={
                  phone && connecting ? `Open ${server.name}, connecting` : `Open ${server.name}`
                }
                onClick={onOpen}
              >
                <span className="rumo-servers-reserve" data-reserve="Connecting…">
                  <span className="rumo-servers-word">
                    {phone && connecting ? (
                      <CircleNotch size={ICON} weight="bold" aria-hidden="true" />
                    ) : null}
                    {connecting && !phone ? 'Connecting…' : 'Open'}
                  </span>
                </span>
              </Button>
            </div>
          </>
        )}
      </div>
    </li>
  );
}
