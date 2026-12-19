import { Button, NativeSelect, TextInput } from '@mantine/core';
import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router';

import { Plus } from '../../components/icons.js';
import { useFailure } from '../../components/index.js';
import type { PresentMachine } from '../../components/machines/index.js';
import type { AddOutcome } from './project-detail-data.js';
import { MACHINES_BASE } from './settings-sections.js';

export const FOLDER_HELP = 'The full path on that machine.';
export const FOLDER_ERROR = 'Use the full path, starting with /.';
export const NO_MACHINE = 'Connect a machine first.';
export const FORM_ERRORS: Readonly<Record<Exclude<AddOutcome, 'added'>, string>> = {
  'not-found': 'That machine or project no longer exists.',
  conflict:
    'The directory could not be requested: the project is archived or too many requests are waiting.',
  failed: 'The directory could not be requested. Try again.',
};

const ABSOLUTE = /^(\/|[A-Za-z]:[\\/])/;

export const isFullPath = (path: string): boolean => ABSOLUTE.test(path.trim());

export const optionLabel = (present: PresentMachine): string =>
  present.online === false && present.lastSeenAt !== null
    ? `${present.machine.name} (offline)`
    : present.machine.name;

export function AddDirectoryForm(props: {
  readonly machines: readonly PresentMachine[];
  readonly onAdd: (machine: string, path: string) => Promise<AddOutcome>;
}): ReactNode {
  const { machines, onAdd } = props;
  const [picked, setPicked] = useState('');
  const [path, setPath] = useState('');
  const { failure, report, clear } = useFailure();
  const error = failure?.sentence ?? null;
  const [busy, setBusy] = useState(false);
  const folder = useRef<HTMLInputElement>(null);
  const problemId = useId();

  if (machines.length === 0) {
    return (
      <p className="rumo-settings-note">
        <Link to={MACHINES_BASE}>{NO_MACHINE}</Link>
      </p>
    );
  }

  const machine = machines.length === 1 ? (machines[0]?.machine.name ?? '') : picked;
  const trimmed = path.trim();
  const invalid = trimmed !== '' && !isFullPath(trimmed);
  const ready = machine !== '' && trimmed !== '' && !invalid && !busy;

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (!ready) return;
    setBusy(true);
    clear();
    void onAdd(machine, trimmed).then((outcome) => {
      setBusy(false);
      if (outcome === 'added') {
        setPath('');
        folder.current?.focus();
        return;
      }
      report(FORM_ERRORS[outcome]);
    });
  };

  return (
    <form className="rumo-dir-form" onSubmit={submit} aria-label="Add directory">
      <div className="rumo-dir-form-fields">
        <NativeSelect
          label="Machine"
          value={machine}
          onChange={(event) => {
            setPicked(event.currentTarget.value);
            clear();
          }}
          data={[
            ...(machines.length === 1 ? [] : [{ value: '', label: 'Choose a machine' }]),
            ...machines.map((present) => ({
              value: present.machine.name,
              label: optionLabel(present),
            })),
          ]}
        />
        <TextInput
          ref={folder}
          label="Folder"
          description={FOLDER_HELP}
          placeholder="/code/app"
          classNames={{ input: 'rumo-dir-form-path' }}
          value={path}
          error={invalid}
          aria-describedby={invalid ? problemId : undefined}
          onChange={(event) => {
            setPath(event.currentTarget.value);
            clear();
          }}
        />
        {invalid ? (
          <p id={problemId} className="rumo-settings-error rumo-dir-form-problem">
            {FOLDER_ERROR}
          </p>
        ) : null}
        <div className="rumo-dir-form-actions">
          <Button
            type="submit"
            variant="default"
            color="var(--rumo-accent-text)"
            disabled={!ready}
            loading={busy}
            leftSection={<Plus size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
          >
            Add directory
          </Button>
        </div>
      </div>
      {error === null ? null : (
        <p className="rumo-settings-error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
