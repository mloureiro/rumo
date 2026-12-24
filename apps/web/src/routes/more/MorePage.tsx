import { SegmentedControl, UnstyledButton } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import type { ReactNode } from 'react';
import { Link, Navigate } from 'react-router';

import {
  COLOUR_SCHEME_CHOICES,
  FormFailure,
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
    <div className="rumo-more-failure rumo-failure-start">
      <FormFailure reason={props.sentence} />
    </div>
  );
}

function LockRow(): ReactNode {
  const { busy, failure, lock } = useLock();
  return (
    <li>
      <UnstyledButton className="rumo-more-row" aria-disabled={busy || undefined} onClick={lock}>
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
        className="rumo-more-row"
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

function AccountPage(): ReactNode {
  usePageTitle(PAGE_TITLE);
  const { signedInTo, unlocked } = useAccount();
  const { servers } = useServers();
  const scheme = useColourSchemeChoice();
  const [serversOpened, serversDialog] = useDisclosure(false);
  return (
    <div className="rumo-more">
      <h1 className="rumo-more-title">{PAGE_TITLE}</h1>
      <ul className="rumo-more-rows">
        {signedInTo === null ? null : (
          <li className="rumo-more-row">
            <UserCircle size={icon} weight="bold" aria-hidden="true" />
            <span className="rumo-more-signed">
              Signed in to <strong>{signedInTo.name}</strong>
            </span>
          </li>
        )}
        <li>
          <Link className="rumo-more-row" to={SETTINGS_PATH}>
            <GearSix size={icon} weight="bold" aria-hidden="true" />
            Settings
            <CaretRight
              className="rumo-more-end"
              size="var(--rumo-icon-md)"
              weight="bold"
              aria-hidden="true"
            />
          </Link>
        </li>
        <li>
          <UnstyledButton
            className="rumo-more-row"
            aria-label={`Servers, ${servers.length}`}
            onClick={serversDialog.open}
          >
            <HardDrives size={icon} weight="bold" aria-hidden="true" />
            Servers
            <span className="rumo-more-end">{servers.length}</span>
          </UnstyledButton>
        </li>
        <li className="rumo-more-scheme">
          <span className="rumo-more-scheme-label">
            <Palette size={icon} weight="bold" aria-hidden="true" />
            Colour scheme
          </span>
          <SegmentedControl
            className="rumo-more-choices"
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
      <ServersDialog opened={serversOpened} onClose={serversDialog.close} />
    </div>
  );
}

export function MorePage(): ReactNode {
  return useCompactShell() ? <AccountPage /> : <Navigate to={SETTINGS_PATH} replace />;
}
