import {
  SegmentedControl,
  UnstyledButton,
  VisuallyHidden,
  type MantineColorScheme,
} from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import type { Icon } from '@phosphor-icons/react';
import { useId, type ReactNode } from 'react';
import { Link, Navigate, useNavigate } from 'react-router';

import {
  COLOUR_SCHEME_CHOICES,
  FormFailure,
  SERVERS_PATH,
  SETTINGS_PATH,
  useAccount,
  useColourSchemeChoice,
  useCompactShell,
  usePageTitle,
  useSignOut,
} from '../../components/index.js';
import { LastAnswer } from '../../components/ConnectionBanners.js';
import {
  Archive,
  CaretRight,
  Check,
  Clock,
  DeviceMobile,
  GearSix,
  HardDrives,
  LockSimple,
  Moon,
  SignOut,
  SlidersHorizontal,
  Sun,
  User,
} from '../../components/icons.js';
import { NavCount } from '../../components/NavCount.js';
import { useKeys, useLock } from '../../keys/index.js';
import { serverRow, serverRows, useScopeServers, type ServerRow } from '../../scope/index.js';
import {
  isNotAnswering,
  serverStateWord,
  shownAddress,
  useServers,
  type ServerEntry,
} from '../../servers/index.js';
import { ServersDialog } from '../../servers-dialog/index.js';
import './more.css';

const PAGE_TITLE = 'Account';
const MANAGE_SERVERS = 'Manage servers';

const icon = 'var(--rumo-icon-lg)';

function Failure(props: { readonly sentence: string | undefined }): ReactNode {
  return props.sentence === undefined ? null : (
    <div className="rumo-account-page-failure rumo-failure-start">
      <FormFailure reason={props.sentence} />
    </div>
  );
}

function LockRow(): ReactNode {
  const { busy, failure, lock } = useLock();
  return (
    <li>
      <UnstyledButton
        className="rumo-account-page-row"
        aria-disabled={busy || undefined}
        onClick={lock}
      >
        <LockSimple size={icon} weight="bold" aria-hidden="true" />
        Lock
      </UnstyledButton>
      <Failure sentence={failure?.sentence} />
    </li>
  );
}

function SignOutRow(): ReactNode {
  const { busy, failure, signOut } = useSignOut();
  return (
    <li>
      <UnstyledButton
        className="rumo-account-page-row"
        data-tone="danger"
        aria-disabled={busy || undefined}
        onClick={signOut}
      >
        <SignOut size={icon} weight="bold" aria-hidden="true" />
        Sign out
      </UnstyledButton>
      <Failure sentence={failure?.sentence} />
    </li>
  );
}

function SignedIn(props: { readonly server: ServerEntry }): ReactNode {
  const { state } = useKeys();
  const owner = state.status === 'unlocked' ? state.keys.owner : null;
  const address = shownAddress(props.server.url);
  return (
    <div className="rumo-account-page-who">
      <span className="rumo-account-page-avatar" aria-hidden="true">
        <User size={icon} weight="bold" />
      </span>
      <div className="rumo-account-page-signed">
        <p>
          Signed in to <strong>{props.server.name}</strong>
        </p>
        <p className="rumo-account-page-address">
          {owner === null ? address : `${owner} · ${address}`}
        </p>
      </div>
    </div>
  );
}

function PageRow(props: {
  readonly to: string;
  readonly glyph: Icon;
  readonly children: string;
}): ReactNode {
  const Glyph = props.glyph;
  return (
    <li>
      <Link className="rumo-account-page-row" to={props.to}>
        <Glyph size={icon} weight="bold" aria-hidden="true" />
        {props.children}
        <CaretRight
          className="rumo-account-page-end"
          size="var(--rumo-icon-sm)"
          weight="bold"
          aria-hidden="true"
        />
      </Link>
    </li>
  );
}

function ServerState(props: { readonly serverId: string }): ReactNode {
  const { connectionOf, lastAnswerAt } = useServers();
  const view = connectionOf(props.serverId);
  const word = serverStateWord(view);
  const at = lastAnswerAt(props.serverId);
  if (word === null) return null;
  if (view.state === 'up') return <span className="rumo-account-page-online">{word}</span>;
  return (
    <span className="rumo-account-page-trouble">
      <span className="rumo-account-page-warning">
        <Clock size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
        {word}
      </span>
      {isNotAnswering(view) && at !== null ? <LastAnswer at={at} /> : null}
    </span>
  );
}

function ServerItem(props: { readonly row: ServerRow }): ReactNode {
  const { row } = props;
  const { select } = useServers();
  const navigate = useNavigate();
  const Glyph = row.current ? Check : HardDrives;
  return (
    <li>
      <UnstyledButton
        className="rumo-account-page-row"
        aria-current={row.current ? 'true' : undefined}
        onClick={() => {
          select(row.id);
          void navigate('/');
        }}
      >
        <Glyph size={icon} weight="bold" aria-hidden="true" />
        <span className="rumo-account-page-name">{row.label}</span>
        {row.id === null ? null : <ServerState serverId={row.id} />}
        <span className="rumo-account-page-count">
          <NavCount kind="needs-me" count={row.counts.needsMe} />
        </span>
      </UnstyledButton>
    </li>
  );
}

function ManageServersRow(): ReactNode {
  const { blocked } = useAccount();
  const [opened, dialog] = useDisclosure(false);
  if (!blocked) {
    return (
      <PageRow to={SERVERS_PATH} glyph={SlidersHorizontal}>
        {MANAGE_SERVERS}
      </PageRow>
    );
  }
  return (
    <li>
      <UnstyledButton className="rumo-account-page-row" onClick={dialog.open}>
        <SlidersHorizontal size={icon} weight="bold" aria-hidden="true" />
        {MANAGE_SERVERS}
      </UnstyledButton>
      <ServersDialog opened={opened} onClose={dialog.close} />
    </li>
  );
}

function Section(props: { readonly title: string; readonly children: ReactNode }): ReactNode {
  const id = useId();
  return (
    <section className="rumo-account-page-section" aria-labelledby={id}>
      <h2 className="rumo-overline" data-size="lg" id={id}>
        {props.title}
      </h2>
      {props.children}
    </section>
  );
}

function Servers(): ReactNode {
  const { selection } = useServers();
  const { servers, feeds } = useScopeServers();
  const [only, ...others] = servers;
  const rows =
    only !== undefined && others.length === 0
      ? [serverRow(only, only.id)]
      : serverRows(servers, selection);
  return (
    <Section title="Servers">
      {feeds}
      <ul className="rumo-account-page-rows">
        {rows.map((row) => (
          <ServerItem key={row.id ?? 'all'} row={row} />
        ))}
        <ManageServersRow />
      </ul>
    </Section>
  );
}

const SCHEME_ICONS: Readonly<Record<MantineColorScheme, Icon>> = {
  light: Sun,
  dark: Moon,
  auto: DeviceMobile,
};

function ColourScheme(): ReactNode {
  const scheme = useColourSchemeChoice();
  return (
    <Section title="Colour scheme">
      <SegmentedControl
        className="rumo-account-page-choices"
        aria-label="Colour scheme"
        data={COLOUR_SCHEME_CHOICES.map(({ value, label }) => {
          const Glyph = SCHEME_ICONS[value];
          return {
            value,
            label: (
              <>
                <Glyph size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
                {label}
              </>
            ),
          };
        })}
        value={scheme.value}
        onChange={scheme.set}
      />
    </Section>
  );
}

function AccountPage(): ReactNode {
  usePageTitle(PAGE_TITLE);
  const { signedInTo, unlocked } = useAccount();
  return (
    <div className="rumo-account-page">
      <VisuallyHidden component="h1" tabIndex={-1} data-heading="page">
        {PAGE_TITLE}
      </VisuallyHidden>
      {signedInTo === null ? null : <SignedIn server={signedInTo} />}
      <ul className="rumo-account-page-rows">
        <PageRow to="/list?status=closed" glyph={Archive}>
          Closed
        </PageRow>
        <PageRow to={SETTINGS_PATH} glyph={GearSix}>
          Settings
        </PageRow>
      </ul>
      <Servers />
      <ColourScheme />
      {unlocked || signedInTo !== null ? (
        <Section title="Account">
          <ul className="rumo-account-page-rows">
            {unlocked ? <LockRow /> : null}
            {signedInTo === null ? null : <SignOutRow />}
          </ul>
        </Section>
      ) : null}
    </div>
  );
}

export function MorePage(): ReactNode {
  return useCompactShell() ? <AccountPage /> : <Navigate to={SETTINGS_PATH} replace />;
}
