import { Button, Group, Stack, Text, TextInput } from '@mantine/core';
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

import {
  BLANK_NAME_MESSAGE,
  describeConnection,
  reachesHttpFromHttps,
  checkConnection,
  useServers,
  type ServerEntry,
} from '../servers/index.js';
import { ArrowSquareOut, Check, PencilSimple, PlugsConnected, Trash } from '../components/icons.js';
import './servers-dialog.css';

const ICON_TRASH = <Trash size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />;

const FOCUSABLE = 'button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

const STOP_ESCAPE = { 'data-mantine-stop-propagation': 'true' } as const;

export interface RowNotice {
  readonly text: string;
  readonly retry?: () => void;
}

export function ServerRow(props: {
  readonly server: ServerEntry;
  readonly onOpen: () => void;
  readonly onNotice: (notice: RowNotice) => void;
}): ReactNode {
  const { server, onOpen, onNotice } = props;
  const { connectionOf, transportOf, transportContext, removeServer, renameServer, recheck } =
    useServers();
  const view = connectionOf(server.id);
  const connecting = view.state === 'checking';
  const row = useRef<HTMLDivElement>(null);
  const renameButton = useRef<HTMLButtonElement>(null);
  const renameField = useRef<HTMLInputElement>(null);
  const confirmButton = useRef<HTMLButtonElement>(null);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameProblem, setRenameProblem] = useState<string | null>(null);
  const [armed, setArmed] = useState(false);
  const [removing, setRemoving] = useState(false);

  useEffect(() => {
    if (armed) confirmButton.current?.focus();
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
    await renameServer(server.id, renaming);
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
    setRemoving(true);
    try {
      const removed = await removeServer(server.id);
      if (removed) onNotice({ text: `Removed ${server.name}.` });
    } catch {
      setArmed(false);
      onNotice({
        text: `Couldn't delete the stored data of ${server.name}.`,
        retry: () => void remove(),
      });
    } finally {
      setRemoving(false);
    }
  };

  return (
    <Group
      component="li"
      ref={row}
      wrap="wrap"
      justify="space-between"
      align="flex-start"
      gap="xs"
      style={{ listStyle: 'none' }}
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
      <Stack gap={2} style={{ minWidth: 0, flex: '1 1 100%' }}>
        {renaming === null ? (
          <Text fw={600} size="sm" truncate>
            {server.name}
          </Text>
        ) : (
          <Group gap="xs" wrap="nowrap" align="flex-start" onKeyDown={onRenameKey}>
            <TextInput
              ref={renameField}
              aria-label={`New name for ${server.name}`}
              value={renaming}
              error={renameProblem}
              onChange={(event) => setRenaming(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  void saveRename();
                }
              }}
              style={{ flex: '1 1 0', minWidth: 0 }}
              data-autofocus
              autoFocus
              {...STOP_ESCAPE}
            />
            <Button
              size="compact-sm"
              variant="subtle"
              color="var(--rumo-text)"
              onClick={cancelRename}
              {...STOP_ESCAPE}
            >
              Cancel
            </Button>
            <Button
              size="compact-sm"
              leftSection={<Check size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
              onClick={() => void saveRename()}
              {...STOP_ESCAPE}
            >
              Save
            </Button>
          </Group>
        )}
        <Text size="xs" c="dimmed" truncate title={server.url}>
          {server.url}
        </Text>
        {result === null ? null : (
          <Text size="xs" role="status">
            {result}
          </Text>
        )}
      </Stack>
      <div className="rumo-server-actions">
        {armed ? (
          <div className="rumo-server-end">
            <Button
              size="compact-sm"
              variant="subtle"
              color="var(--rumo-text)"
              aria-label={`Cancel remove ${server.name}`}
              onClick={() => setArmed(false)}
            >
              Cancel
            </Button>
            <Button
              ref={confirmButton}
              size="compact-sm"
              variant="subtle"
              color="var(--rumo-danger)"
              loading={removing}
              leftSection={ICON_TRASH}
              aria-label={`Remove ${server.name}`}
              onClick={() => void remove()}
            >
              Remove
            </Button>
          </div>
        ) : (
          <>
            <div className="rumo-server-end">
              <Button
                size="compact-sm"
                variant="subtle"
                color="var(--rumo-danger)"
                leftSection={ICON_TRASH}
                aria-label={`Remove ${server.name}`}
                onClick={() => setArmed(true)}
              >
                Remove
              </Button>
              <Button
                ref={renameButton}
                size="compact-sm"
                variant="default"
                leftSection={
                  <PencilSimple size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
                }
                aria-label={`Rename ${server.name}`}
                onClick={() => setRenaming(server.name)}
              >
                Rename
              </Button>
              <Button
                size="compact-sm"
                variant="default"
                disabled={testing}
                className="rumo-server-action"
                leftSection={
                  <PlugsConnected size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
                }
                aria-label={`Test ${server.name}`}
                onClick={() => void test()}
              >
                {testing ? 'Testing…' : 'Test'}
              </Button>
              <Button
                size="compact-sm"
                variant="default"
                disabled={connecting}
                className="rumo-server-action"
                leftSection={
                  <ArrowSquareOut size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
                }
                aria-label={`Open ${server.name}`}
                onClick={onOpen}
              >
                {connecting ? 'Connecting…' : 'Open'}
              </Button>
            </div>
          </>
        )}
      </div>
    </Group>
  );
}
