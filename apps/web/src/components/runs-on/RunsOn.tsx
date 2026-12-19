import { Combobox, useCombobox } from '@mantine/core';
import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { Link } from 'react-router';

import { projectPageHref } from '../../projects/index.js';
import { SETUP_HREF } from '../../setup/setup-href.js';
import { agoText } from '../../time/format.js';
import {
  CaretDown,
  Check,
  Desktop,
  FolderSimple,
  Info,
  Plugs,
  Shuffle,
  Warning,
  WifiSlash,
} from '../icons.js';
import { usePhone } from '../layout-tier.js';
import { useRunsOnData } from './runs-on-data.js';
import {
  consequenceOf,
  directoryOf,
  placeBlock,
  resolveRunsOn,
  splitPath,
  typeaheadMatch,
  type Consequence,
  type RunsOnGroup,
  type RunsOnValue,
} from './runs-on-model.js';
import './runs-on.css';

const ANY_VALUE = 'any';
const DIRECTORY_PREFIX = 'dir:';
const TYPEAHEAD_RESET_MS = 800;

const ICON = 'var(--rumo-icon-md)';

export const ANY_MACHINE = 'Any machine';
export const ANY_DESCRIPTION = 'The first free machine with a folder in this project takes it.';
export const NO_MACHINE_LINE = 'No machine is connected yet.';
export const ADD_MACHINE = 'Add a machine';
export const MACHINES_FAILED_LINE =
  'Machines could not be loaded, so the task can only run on any machine.';
export const LOADING_DIRECTORIES = 'Loading directories…';
export const DIRECTORIES_FAILED = 'Its directories could not be loaded.';
export const SETTINGS_LINK = 'Add a directory in Settings › Projects';
export const ADD_DIRECTORY = 'Add a directory';
export const ANY_UNTAKEABLE_LINE =
  'No machine can pick a folder for Any machine yet. Pick a directory for this task.';

const lastSeen = (lastSeenAt: number | null, now: number): string =>
  lastSeenAt === null ? 'never' : agoText(lastSeenAt, now);

function Line(props: {
  readonly id: string;
  readonly consequence: Consequence;
  readonly now: number;
  readonly prose: boolean;
  readonly projectId: string;
  readonly projectLabel: string;
  readonly onLeave: (() => void) | undefined;
}): ReactNode {
  const { id, consequence, now, prose } = props;
  switch (consequence.kind) {
    case 'pinned':
      return (
        <p id={id} className="rumo-runs-on-line" data-tone="info">
          <Info size={ICON} weight="bold" aria-hidden="true" />
          <span>
            Only <strong>{consequence.machine}</strong> runs it, in{' '}
            <strong className="rumo-runs-on-path" data-prose={prose ? '' : undefined}>
              {consequence.path}
            </strong>
            .
          </span>
        </p>
      );
    case 'pinned-offline':
      return (
        <p id={id} className="rumo-runs-on-line" data-tone="warning">
          <Warning size={ICON} weight="bold" aria-hidden="true" />
          <span>
            {consequence.machine} is offline, last seen {lastSeen(consequence.lastSeenAt, now)}. The
            task waits until it is back. Choose Any machine to run it elsewhere.
          </span>
        </p>
      );
    case 'no-machine':
      return (
        <p id={id} className="rumo-runs-on-line" data-tone="info">
          <Plugs size={ICON} weight="bold" aria-hidden="true" />
          <span>
            {NO_MACHINE_LINE}{' '}
            <Link to={SETUP_HREF} className="rumo-runs-on-link" onClick={props.onLeave}>
              {ADD_MACHINE}
            </Link>
          </span>
        </p>
      );
    case 'machines-failed':
      return (
        <p id={id} className="rumo-runs-on-line" data-tone="info">
          <Info size={ICON} weight="bold" aria-hidden="true" />
          <span>{MACHINES_FAILED_LINE}</span>
        </p>
      );
    case 'any':
      return (
        <p id={id} className="rumo-runs-on-line" data-tone="info">
          <Info size={ICON} weight="bold" aria-hidden="true" />
          <span>The first free machine with a folder in this project takes it.</span>
        </p>
      );
    case 'no-directory':
      return (
        <p id={id} className="rumo-runs-on-line" data-tone="info">
          <FolderSimple size={ICON} weight="bold" aria-hidden="true" />
          <span>
            {props.projectLabel} has no directory yet.{' '}
            <Link
              to={projectPageHref(props.projectId)}
              className="rumo-runs-on-link"
              onClick={props.onLeave}
            >
              {ADD_DIRECTORY}
            </Link>{' '}
            to run its tasks.
          </span>
        </p>
      );
    case 'any-untakeable':
      return (
        <p id={id} className="rumo-runs-on-line" data-tone="warning">
          <Warning size={ICON} weight="bold" aria-hidden="true" />
          <span>{ANY_UNTAKEABLE_LINE}</span>
        </p>
      );
  }
}

function GroupHeader(props: { readonly group: RunsOnGroup; readonly now: number }): ReactNode {
  const { group, now } = props;
  return (
    <span className="rumo-runs-on-group">
      <Desktop size={ICON} weight="bold" aria-hidden="true" />
      <span>{group.machine}</span>
      {group.online === true ? (
        <span className="rumo-runs-on-group-state" data-state="online">
          <span className="rumo-runs-on-dot" aria-hidden="true" />
          online
        </span>
      ) : null}
      {group.online === false ? (
        <span className="rumo-runs-on-group-state" data-state="offline">
          <WifiSlash size={ICON} weight="bold" aria-hidden="true" />
          offline, last seen {lastSeen(group.lastSeenAt, now)}
        </span>
      ) : null}
    </span>
  );
}

export function RunsOn(props: {
  readonly value: RunsOnValue;
  readonly projectId: string;
  readonly projectLabel: string;
  readonly onChange: (value: RunsOnValue) => void;
  readonly keepUnlisted?: { readonly path: string | null };
  readonly onLeave?: () => void;
}): ReactNode {
  const { value, projectId, projectLabel, onChange, keepUnlisted, onLeave } = props;
  const data = useRunsOnData(projectId);
  const phone = usePhone();
  const listId = useId();
  const lineId = useId();
  const typed = useRef({ text: '', at: 0 });
  const combobox = useCombobox({
    onDropdownOpen: () => combobox.updateSelectedOptionIndex('active'),
    onDropdownClose: () => combobox.resetSelectedOption(),
  });

  useEffect(() => {
    if (
      keepUnlisted === undefined &&
      data.loaded &&
      resolveRunsOn(value, data.groups, true) === null &&
      value !== null
    ) {
      onChange(null);
    }
  }, [keepUnlisted, data.loaded, data.groups, value, onChange]);

  if (data.state === 'unsupported') return null;

  const found = directoryOf(data.groups, value);
  const unlisted = keepUnlisted !== undefined && value !== null && found === null ? value : null;
  const unlistedPath =
    unlisted === null ? undefined : (keepUnlisted?.path ?? `a directory outside ${projectLabel}`);
  const block = placeBlock(data, found === null && unlisted === null ? null : value);
  const consequence = consequenceOf(data.state, value, data.groups, unlistedPath, block);
  const offline = consequence.kind === 'pinned-offline';
  const interactive = data.state === 'ready';
  const readyGroups = data.groups.filter((group) => group.listing.status === 'ready');
  const paths = readyGroups.flatMap((group) =>
    group.listing.status === 'ready' ? group.listing.directories.map((entry) => entry.path) : [],
  );
  const unpinnable = interactive && data.groups.length === 0;

  const summary =
    found !== null
      ? `${found.group.machine} ${found.directory.path}`
      : unlisted !== null
        ? `${unlisted.machine} ${unlistedPath}`
        : ANY_MACHINE;
  const outside = unlisted !== null && keepUnlisted?.path == null;
  const pillMachine = found?.group.machine ?? unlisted?.machine ?? null;
  const pillPath = found?.directory.path ?? unlistedPath ?? null;
  const pillBody =
    pillMachine === null || pillPath === null ? (
      <>
        <Shuffle size={ICON} weight="bold" aria-hidden="true" />
        <span className="rumo-runs-on-machine">{ANY_MACHINE}</span>
      </>
    ) : (
      <>
        {offline ? (
          <WifiSlash size={ICON} weight="bold" data-offline="" aria-hidden="true" />
        ) : (
          <Desktop size={ICON} weight="bold" aria-hidden="true" />
        )}
        <span className="rumo-runs-on-machine">{pillMachine}</span>
        <span className="rumo-runs-on-sep" aria-hidden="true">
          ·
        </span>
        <span className="rumo-runs-on-path" title={pillPath} data-prose={outside ? '' : undefined}>
          {outside ? (
            pillPath
          ) : (
            <>
              <span className="rumo-runs-on-path-head">{splitPath(pillPath).head}</span>
              <span className="rumo-runs-on-path-tail">{splitPath(pillPath).tail}</span>
            </>
          )}
        </span>
      </>
    );

  const choose = (option: string): void => {
    combobox.closeDropdown();
    if (option === ANY_VALUE) {
      onChange(null);
      return;
    }
    const id = option.slice(DIRECTORY_PREFIX.length);
    const group = data.groups.find(
      (candidate) =>
        candidate.listing.status === 'ready' &&
        candidate.listing.directories.some((entry) => entry.id === id),
    );
    if (group !== undefined) onChange({ machine: group.machine, directoryId: id });
  };

  const typeahead = (event: KeyboardEvent<HTMLButtonElement>): void => {
    if (!combobox.dropdownOpened || event.key.length !== 1 || event.ctrlKey || event.metaKey)
      return;
    const entry = typed.current;
    const at = Date.now();
    if (entry.text === '' && event.key === ' ') return;
    entry.text = at - entry.at > TYPEAHEAD_RESET_MS ? event.key : `${entry.text}${event.key}`;
    entry.at = at;
    const index = typeaheadMatch(paths, entry.text);
    if (index === null) return;
    event.preventDefault();
    combobox.selectOption(index + 1);
  };

  return (
    <div className="rumo-runs-on" data-phone={phone ? '' : undefined}>
      {data.state === 'no-machine' ? (
        <div className="rumo-runs-on-pill" data-inert="" aria-describedby={lineId}>
          <Shuffle size={ICON} weight="bold" aria-hidden="true" />
          <span className="rumo-runs-on-machine">{ANY_MACHINE}</span>
        </div>
      ) : (
        <Combobox
          store={combobox}
          width={phone ? 'calc(100vw - 32px)' : 340}
          position="bottom-start"
          onOptionSubmit={choose}
        >
          <Combobox.Target withAriaAttributes={false}>
            <button
              type="button"
              className="rumo-runs-on-pill"
              role="combobox"
              aria-label={`Runs on: ${summary}`}
              aria-haspopup="listbox"
              aria-expanded={combobox.dropdownOpened}
              aria-controls={listId}
              aria-describedby={lineId}
              data-mantine-stop-propagation={combobox.dropdownOpened ? 'true' : undefined}
              disabled={!interactive}
              onClick={() => combobox.toggleDropdown()}
              onKeyDown={typeahead}
            >
              {pillBody}
              <CaretDown size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
            </button>
          </Combobox.Target>
          <Combobox.Dropdown className="rumo-runs-on-menu" data-phone={phone ? '' : undefined}>
            <Combobox.Options id={listId} aria-label="Runs on">
              <Combobox.Option
                value={ANY_VALUE}
                active={value === null}
                aria-selected={value === null}
                className="rumo-runs-on-option"
                data-any=""
              >
                <Shuffle size={ICON} weight="bold" aria-hidden="true" />
                <span className="rumo-runs-on-option-text">
                  <span>{ANY_MACHINE}</span>
                  <span className="rumo-runs-on-description">{ANY_DESCRIPTION}</span>
                </span>
                {value === null ? <Check size={ICON} weight="bold" aria-hidden="true" /> : null}
              </Combobox.Option>
              {data.groups.map((group) => (
                <Combobox.Group
                  key={group.machine}
                  label={<GroupHeader group={group} now={data.now} />}
                  classNames={{ groupLabel: 'rumo-runs-on-group-label' }}
                >
                  {group.listing.status === 'loading' ? (
                    <p className="rumo-runs-on-row-note" role="presentation">
                      {LOADING_DIRECTORIES}
                    </p>
                  ) : null}
                  {group.listing.status === 'failed' ? (
                    <p className="rumo-runs-on-row-note" role="presentation">
                      {DIRECTORIES_FAILED}
                    </p>
                  ) : null}
                  {group.listing.status === 'ready'
                    ? group.listing.directories.map((entry) => {
                        const selected =
                          value?.machine === group.machine && value.directoryId === entry.id;
                        return (
                          <Combobox.Option
                            key={entry.id}
                            value={`${DIRECTORY_PREFIX}${entry.id}`}
                            active={selected}
                            aria-selected={selected}
                            className="rumo-runs-on-option"
                          >
                            <span className="rumo-runs-on-path">{entry.path}</span>
                            {selected ? (
                              <Check size={ICON} weight="bold" aria-hidden="true" />
                            ) : null}
                          </Combobox.Option>
                        );
                      })
                    : null}
                </Combobox.Group>
              ))}
            </Combobox.Options>
            {unpinnable ? (
              <>
                <div className="rumo-runs-on-rule" />
                <p className="rumo-runs-on-note">
                  {projectLabel} has no directory on any machine, so it cannot be pinned to one.{' '}
                  <Link
                    to={projectPageHref(projectId)}
                    className="rumo-runs-on-link"
                    onClick={onLeave}
                  >
                    {SETTINGS_LINK}
                  </Link>
                </p>
              </>
            ) : null}
          </Combobox.Dropdown>
        </Combobox>
      )}
      <Line
        id={lineId}
        consequence={consequence}
        now={data.now}
        prose={outside}
        projectId={projectId}
        projectLabel={projectLabel}
        onLeave={onLeave}
      />
    </div>
  );
}
