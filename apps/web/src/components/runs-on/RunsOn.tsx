import { Combobox, useCombobox } from '@mantine/core';
import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { Link } from 'react-router';

import { projectPageHref } from '../../projects/index.js';
import { SETUP_HREF } from '../../setup/setup-href.js';
import { agoText } from '../../time/format.js';
import { stoppedSentence, stoppedWaitsSentence } from '../machines/worker-stop.js';
import {
  CaretDown,
  Check,
  Desktop,
  Info,
  LockSimple,
  Shuffle,
  Warning,
  WifiSlash,
} from '../icons.js';
import { usePhone } from '../layout-tier.js';
import { homePath } from './home-path.js';
import { UNREADABLE_DIRECTORY, useRunsOnData } from './runs-on-data.js';
import {
  consequenceOf,
  directoryOf,
  placeBlock,
  resolveRunsOn,
  splitPath,
  typeaheadMatch,
  type Consequence,
  type OfflineConsequence,
  type RunsOnGroup,
  type RunsOnValue,
} from './runs-on-model.js';
import './runs-on.css';

const ANY_VALUE = 'any';
const DIRECTORY_PREFIX = 'dir:';
const TYPEAHEAD_RESET_MS = 800;
const CALM_KINDS: readonly (Consequence | OfflineConsequence)['kind'][] = [
  'any',
  'pinned',
  'pinned-offline',
];

const ICON = 'var(--rumo-icon-md)';

export const ANY_MACHINE = 'Any machine';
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

export const NONE_CONNECTED_LINE = 'No machine is connected. The task waits in Todo until one is.';
const NO_DIRECTORY = 'no directory';

const lastSeen = (lastSeenAt: number | null, now: number): string =>
  lastSeenAt === null ? 'never' : agoText(lastSeenAt, now);

export type OfflineRule = 'blocks' | 'waits';

function Line(props: {
  readonly id: string;
  readonly consequence: Consequence | OfflineConsequence;
  readonly offlineRule: OfflineRule | undefined;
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
          <Desktop size={ICON} weight="bold" aria-hidden="true" />
          <span>
            Only <strong>{consequence.machine}</strong> runs it, in{' '}
            <strong className="rumo-runs-on-path" data-prose={prose ? '' : undefined}>
              {homePath(consequence.path)}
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
            {consequence.stopped === undefined
              ? `${consequence.machine} is offline, last seen ${lastSeen(consequence.lastSeenAt, now)}. The task waits until it is back.`
              : stoppedWaitsSentence(consequence.machine, consequence.stopped)}{' '}
            Choose Any machine to run it elsewhere.
          </span>
        </p>
      );
    case 'pinned-refused':
      return (
        <p id={id} className="rumo-runs-on-line" data-tone="warning">
          <Warning size={ICON} weight="bold" aria-hidden="true" />
          <span>{consequence.sentence}</span>
        </p>
      );
    case 'any-refused':
      return (
        <p id={id} className="rumo-runs-on-line" data-tone="danger">
          <Warning size={ICON} weight="bold" aria-hidden="true" />
          <span>{consequence.sentence}</span>
        </p>
      );
    case 'no-machine':
      return (
        <p id={id} className="rumo-runs-on-line" data-tone="danger">
          <Warning size={ICON} weight="bold" aria-hidden="true" />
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
          <Shuffle size={ICON} weight="bold" aria-hidden="true" />
          <span>The first free machine with a folder in this project takes it.</span>
        </p>
      );
    case 'no-directory':
      return (
        <p id={id} className="rumo-runs-on-line" data-tone="danger">
          <Warning size={ICON} weight="bold" aria-hidden="true" />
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
    case 'none-connected':
      return (
        <p id={id} className="rumo-runs-on-line" data-tone="warning">
          <WifiSlash size={ICON} weight="bold" aria-hidden="true" />
          <span>{NONE_CONNECTED_LINE}</span>
        </p>
      );
    case 'holder-offline':
      return (
        <p
          id={id}
          className="rumo-runs-on-line"
          data-tone={props.offlineRule === 'blocks' ? 'danger' : 'warning'}
        >
          <Warning size={ICON} weight="bold" aria-hidden="true" />
          <span>
            No connected machine has a folder for {props.projectLabel}.{' '}
            {consequence.stopped === undefined
              ? `${consequence.machine} has one and is offline, last seen ${lastSeen(consequence.lastSeenAt, now)}.`
              : `${consequence.machine} has one. ${stoppedSentence(consequence.machine, consequence.stopped)}`}{' '}
            <Link
              to={projectPageHref(props.projectId)}
              className="rumo-runs-on-link"
              onClick={props.onLeave}
            >
              {ADD_DIRECTORY}
            </Link>
          </span>
        </p>
      );
    case 'any-untakeable':
      return (
        <p id={id} className="rumo-runs-on-line" data-tone="danger">
          <Warning size={ICON} weight="bold" aria-hidden="true" />
          <span>{ANY_UNTAKEABLE_LINE}</span>
        </p>
      );
  }
}

function OptionText(props: {
  readonly group: RunsOnGroup;
  readonly path: string;
  readonly state: string | null;
}): ReactNode {
  const { group, path, state } = props;
  return (
    <span className="rumo-runs-on-option-text">
      <span className="rumo-runs-on-option-name">
        <strong>{group.machine}</strong>
        <span className="rumo-runs-on-sep"> · </span>
        {path === UNREADABLE_DIRECTORY ? (
          <em className="rumo-runs-on-unreadable">
            <LockSimple size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
            {path}
          </em>
        ) : (
          <span title={path}>{homePath(path)}</span>
        )}
      </span>
      {state === null ? null : <span className="rumo-runs-on-description">{state}</span>}
      {group.refused === undefined ? null : (
        <span className="rumo-runs-on-refused">{group.refused}</span>
      )}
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
  readonly problemsOnly?: boolean;
  readonly named?: boolean;
  readonly offlineRule?: OfflineRule | undefined;
}): ReactNode {
  const { value: stored, projectId, projectLabel, onChange, keepUnlisted, onLeave } = props;
  const data = useRunsOnData(projectId);
  const value =
    keepUnlisted === undefined && stored !== null && data.refusals.has(stored.machine)
      ? null
      : stored;
  const phone = usePhone();
  const listId = useId();
  const lineId = useId();
  const typed = useRef({ text: '', at: 0 });
  const directories = data.groups.flatMap((group) =>
    group.listing.status === 'ready'
      ? group.listing.directories.map((entry) => ({
          ...entry,
          machine: group.machine,
          refused: group.refused,
        }))
      : [],
  );
  const isPinned = (machine: string, directoryId: string): boolean =>
    value?.machine === machine && value.directoryId === directoryId;
  const currentOptionIndex = (): number => {
    if (value === null) return 0;
    const at = directories.findIndex((entry) => isPinned(entry.machine, entry.id));
    return at === -1 ? -1 : at + 1;
  };
  const combobox = useCombobox({
    onDropdownOpen: () => combobox.updateSelectedOptionIndex(currentOptionIndex()),
    onDropdownClose: () => combobox.resetSelectedOption(),
  });

  useEffect(() => {
    if (
      keepUnlisted === undefined &&
      data.loaded &&
      resolveRunsOn(stored, data.groups, true) === null &&
      stored !== null
    ) {
      onChange(null);
    }
  }, [keepUnlisted, data.loaded, data.groups, stored, onChange]);

  if (data.state === 'unsupported') return null;

  const found = directoryOf(data.groups, value);
  const unlisted = keepUnlisted !== undefined && value !== null && found === null ? value : null;
  const unlistedPath =
    unlisted === null ? undefined : (keepUnlisted?.path ?? `a directory outside ${projectLabel}`);
  const block = placeBlock(data, found === null && unlisted === null ? null : value);
  const placed = consequenceOf(
    data.state,
    value,
    data.groups,
    unlisted === null || unlistedPath === undefined
      ? undefined
      : { path: unlistedPath, refused: data.refusals.get(unlisted.machine) },
    block,
  );
  const consequence =
    placed.kind === 'any' && props.offlineRule !== undefined ? (data.offline ?? placed) : placed;
  const offline =
    consequence.kind === 'pinned-offline' ||
    (consequence.kind === 'pinned-refused' && found?.group.online === false);
  const interactive = data.state === 'ready';
  const lineShown = !(props.problemsOnly === true && CALM_KINDS.includes(consequence.kind));
  const unpinnable = interactive && data.groups.length === 0;

  const withoutPlace = props.named === true && unpinnable;
  const blocked =
    block !== null || (consequence.kind === 'holder-offline' && props.offlineRule === 'blocks');

  const summary =
    found !== null
      ? `${found.group.machine} ${homePath(found.directory.path)}`
      : unlisted !== null
        ? `${unlisted.machine} ${homePath(unlistedPath ?? '')}`
        : withoutPlace
          ? NO_DIRECTORY
          : ANY_MACHINE;
  const outside = unlisted !== null && keepUnlisted?.path == null;
  const pillMachine = found?.group.machine ?? unlisted?.machine ?? null;
  const pillPath = found?.directory.path ?? unlistedPath ?? null;
  const pillName = props.named === true ? <span className="rumo-pill-name">Runs on</span> : null;
  const pillBody = withoutPlace ? (
    <span className="rumo-runs-on-machine">—</span>
  ) : pillMachine === null || pillPath === null ? (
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
            <span className="rumo-runs-on-path-head">{splitPath(homePath(pillPath)).head}</span>
            <span className="rumo-runs-on-path-tail">{splitPath(homePath(pillPath)).tail}</span>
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
    const choosable = directories.filter((directory) => directory.refused === undefined);
    const position = typeaheadMatch(
      choosable.map((directory) => directory.path),
      entry.text,
    );
    const match = position === null ? undefined : choosable[position];
    if (match === undefined) return;
    event.preventDefault();
    combobox.selectOption(directories.indexOf(match) + 1);
  };

  return (
    <div className="rumo-runs-on" data-phone={phone ? '' : undefined}>
      {data.state === 'no-machine' ? (
        <div className="rumo-runs-on-pill" data-inert="" aria-describedby={lineId}>
          {pillName}
          <Shuffle size={ICON} weight="bold" aria-hidden="true" />
          <span className="rumo-runs-on-machine">{ANY_MACHINE}</span>
        </div>
      ) : (
        <Combobox
          store={combobox}
          width={phone ? 'calc(100vw - 32px)' : 420}
          position="bottom-start"
          onOptionSubmit={choose}
        >
          <Combobox.Target withAriaAttributes={false}>
            <button
              type="button"
              className="rumo-runs-on-pill"
              role="combobox"
              data-blocked={blocked ? '' : undefined}
              aria-label={`Runs on: ${summary}`}
              aria-haspopup="listbox"
              aria-expanded={combobox.dropdownOpened}
              aria-controls={listId}
              aria-describedby={lineShown ? lineId : undefined}
              data-mantine-stop-propagation={combobox.dropdownOpened ? 'true' : undefined}
              disabled={!interactive}
              onClick={() => combobox.toggleDropdown()}
              onKeyDown={typeahead}
            >
              {pillName}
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
                <strong className="rumo-runs-on-option-text">{ANY_MACHINE}</strong>
                {value === null ? <Check size={ICON} weight="bold" aria-hidden="true" /> : null}
              </Combobox.Option>
              {data.groups.map((group) => {
                const away =
                  group.online === false
                    ? `Offline · last seen ${lastSeen(group.lastSeenAt, data.now)}`
                    : null;
                const state =
                  group.stopped === undefined
                    ? away
                    : stoppedSentence(group.machine, group.stopped);
                const spoken = [state, group.refused].filter((part) => part != null).join('. ');
                return (
                  <Combobox.Group
                    key={group.machine}
                    label={group.machine}
                    classNames={{ groupLabel: 'rumo-runs-on-hidden-label' }}
                  >
                    {group.listing.status === 'ready' ? (
                      group.listing.directories.map((entry) => {
                        const selected = isPinned(group.machine, entry.id);
                        const Glyph = group.online === false ? WifiSlash : Desktop;
                        return (
                          <Combobox.Option
                            key={entry.id}
                            value={`${DIRECTORY_PREFIX}${entry.id}`}
                            active={selected}
                            aria-selected={selected}
                            aria-label={homePath(entry.path)}
                            aria-description={spoken === '' ? undefined : spoken}
                            className="rumo-runs-on-option"
                            disabled={group.refused !== undefined}
                          >
                            <Glyph size={ICON} weight="bold" aria-hidden="true" />
                            <OptionText group={group} path={entry.path} state={state} />
                            {selected ? (
                              <Check size={ICON} weight="bold" aria-hidden="true" />
                            ) : null}
                          </Combobox.Option>
                        );
                      })
                    ) : (
                      <p className="rumo-runs-on-row-note" role="presentation">
                        <strong>{group.machine}</strong>{' '}
                        <span>
                          {group.listing.status === 'loading'
                            ? LOADING_DIRECTORIES
                            : DIRECTORIES_FAILED}
                        </span>
                      </p>
                    )}
                  </Combobox.Group>
                );
              })}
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
      {lineShown ? (
        <Line
          id={lineId}
          consequence={consequence}
          offlineRule={props.offlineRule}
          now={data.now}
          prose={outside}
          projectId={projectId}
          projectLabel={projectLabel}
          onLeave={onLeave}
        />
      ) : null}
    </div>
  );
}
