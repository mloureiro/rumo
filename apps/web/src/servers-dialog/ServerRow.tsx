import { Button, Group, Stack, Text, TextInput } from '@mantine/core';
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

import { ArrowSquareOut, Check, PencilSimple, Plugs, Trash } from '../components/icons.js';
import {
  BLANK_NAME_MESSAGE,
  describeConnection,
  reachesHttpFromHttps,
  checkConnection,
  useServers,
  type ServerEntry,
} from '../servers/index.js';

const FOCUSABLE = 'button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

const ICON = 'var(--rumo-icon-md)';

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
      <Stack gap={2} style={{ minWidth: 0, flex: '1 1 12rem' }}>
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
              data-autofocus
              autoFocus
              {...STOP_ESCAPE}
            />
          </Group>
        )}
        <Text size="xs" c="dimmed" truncate title={server.url}>
          {server.url}
        </Text>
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
      </Stack>
      <Group gap="xs" wrap="wrap">
        {renaming !== null ? (
          <>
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
              variant="default"
              leftSection={<Check size={ICON} weight="bold" aria-hidden="true" />}
              onClick={() => void saveRename()}
              {...STOP_ESCAPE}
            >
              Save
            </Button>
          </>
        ) : armed ? (
          <>
            <Button
              ref={cancelRemoveButton}
              size="compact-sm"
              variant="subtle"
              color="var(--rumo-text)"
              aria-label={`Cancel remove ${server.name}`}
              onClick={cancelRemove}
            >
              Cancel
            </Button>
            <Button
              size="compact-sm"
              variant="subtle"
              color="var(--rumo-danger)"
              loading={removing}
              leftSection={<Trash size={ICON} weight="bold" aria-hidden="true" />}
              aria-label={`Confirm remove ${server.name}`}
              onClick={() => void remove()}
            >
              Remove
            </Button>
          </>
        ) : (
          <>
            <Button
              ref={removeButton}
              size="compact-sm"
              variant="subtle"
              color="var(--rumo-danger)"
              leftSection={<Trash size={ICON} weight="bold" aria-hidden="true" />}
              aria-label={`Remove ${server.name}`}
              onClick={startRemove}
            >
              Remove
            </Button>
            <Button
              ref={renameButton}
              size="compact-sm"
              variant="default"
              aria-label={`Rename ${server.name}`}
              onClick={startRename}
            >
              <PencilSimple size={ICON} weight="bold" aria-hidden="true" />
            </Button>
            <Button
              size="compact-sm"
              variant="default"
              disabled={testing}
              leftSection={<Plugs size={ICON} weight="bold" aria-hidden="true" />}
              aria-label={`Test ${server.name}`}
              onClick={() => void test()}
            >
              {testing ? 'Testing…' : 'Test'}
            </Button>
            <Button
              size="compact-sm"
              variant="default"
              disabled={connecting}
              leftSection={<ArrowSquareOut size={ICON} weight="bold" aria-hidden="true" />}
              aria-label={`Open ${server.name}`}
              onClick={onOpen}
            >
              {connecting ? 'Connecting…' : 'Open'}
            </Button>
          </>
        )}
      </Group>
    </Group>
  );
}
