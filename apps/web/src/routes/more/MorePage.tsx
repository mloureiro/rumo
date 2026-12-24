import { SegmentedControl, UnstyledButton } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import type { ReactNode } from 'react';
import { Link, Navigate } from 'react-router';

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
import {
  CaretRight,
  GearSix,
  HardDrives,
  LockSimple,
  Palette,
  SignOut,
  UserCircle,
} from '../../components/icons.js';
import { useLock } from '../../keys/index.js';
import { useServers } from '../../servers/index.js';
import { ServersDialog } from '../../servers-dialog/index.js';
import './more.css';

const PAGE_TITLE = 'Account';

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

function ServersRow(): ReactNode {
  const { blocked } = useAccount();
  const { servers } = useServers();
  const [opened, dialog] = useDisclosure(false);
  const label = `Servers, ${servers.length}`;
  const content = (
    <>
      <HardDrives size={icon} weight="bold" aria-hidden="true" />
      Servers
      <span className="rumo-account-page-end">{servers.length}</span>
    </>
  );
  return (
    <li>
      {blocked ? (
        <UnstyledButton className="rumo-account-page-row" aria-label={label} onClick={dialog.open}>
          {content}
        </UnstyledButton>
      ) : (
        <Link className="rumo-account-page-row" aria-label={label} to={SERVERS_PATH}>
          {content}
        </Link>
      )}
      <ServersDialog opened={opened} onClose={dialog.close} />
    </li>
  );
}

function AccountPage(): ReactNode {
  usePageTitle(PAGE_TITLE);
  const { signedInTo, unlocked } = useAccount();
  const scheme = useColourSchemeChoice();
  return (
    <div className="rumo-account-page">
      <h1 className="rumo-account-page-title">{PAGE_TITLE}</h1>
      <ul className="rumo-account-page-rows">
        {signedInTo === null ? null : (
          <li className="rumo-account-page-row">
            <UserCircle size={icon} weight="bold" aria-hidden="true" />
            <span className="rumo-account-page-signed">
              Signed in to <strong>{signedInTo.name}</strong>
            </span>
          </li>
        )}
        <li>
          <Link className="rumo-account-page-row" to={SETTINGS_PATH}>
            <GearSix size={icon} weight="bold" aria-hidden="true" />
            Settings
            <CaretRight
              className="rumo-account-page-end"
              size="var(--rumo-icon-md)"
              weight="bold"
              aria-hidden="true"
            />
          </Link>
        </li>
        <ServersRow />
        <li className="rumo-account-page-scheme">
          <span className="rumo-account-page-scheme-label">
            <Palette size={icon} weight="bold" aria-hidden="true" />
            Colour scheme
          </span>
          <SegmentedControl
            className="rumo-account-page-choices"
            aria-label="Colour scheme"
            fullWidth
            data={[...COLOUR_SCHEME_CHOICES]}
            value={scheme.value}
            onChange={scheme.set}
          />
        </li>
        {unlocked ? <LockRow /> : null}
        {signedInTo === null ? null : <SignOutRow />}
      </ul>
    </div>
  );
}

export function MorePage(): ReactNode {
  return useCompactShell() ? <AccountPage /> : <Navigate to={SETTINGS_PATH} replace />;
}
