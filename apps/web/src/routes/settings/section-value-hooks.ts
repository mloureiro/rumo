import { createElement, Fragment, type ReactNode } from 'react';

import { currentBridge } from '../../bridge/index.js';
import {
  COLOUR_SCHEME_CHOICES,
  useColourSchemeChoice,
} from '../../components/colour-scheme-choice.js';
import { useNotificationPermission } from '../../components/index.js';
import { useMachinePresence } from '../../components/machines/index.js';
import { useKeys } from '../../keys/index.js';
import {
  NOTIFICATIONS_SETTING,
  settingAt,
  useSettings,
  type DocumentName,
} from '../../pages/index.js';
import { useProjects } from '../../projects/index.js';
import { useRunDefaults } from '../../run-defaults/index.js';
import { serverStateWord, useServers } from '../../servers/index.js';
import { THEME_SETTING, resolveTheme, usePendingTheme } from '../../theme/index.js';
import { DEFAULT_THEME, THEMES } from '../../theme/tokens.js';
import { useDevices } from './device-data.js';
import { parseLinkDrafts } from './link-rules-model.js';
import { usePasskeys } from './passkey-data.js';
import {
  accountValue,
  countValue,
  devicesValue,
  notificationsValue,
  projectsValue,
  serversValue,
  taskDefaultsValue,
  themeValue,
} from './section-values.js';
import { ServerStates } from './ServerStates.js';
import { useSharedAgents } from './shared-agents-data.js';
import { parseTitleDrafts } from './title-rules-model.js';
import { useRulesLoad } from './use-rules-document.js';

export function useAccountValue(): string | null {
  const data = usePasskeys();
  const keys = useKeys().state;
  if (keys.status !== 'unlocked') return null;
  return accountValue(keys.keys.owner, data?.loaded === true ? data.passkeys.length : undefined);
}

export function useEncryptionValue(): ReactNode {
  const { state } = useKeys();
  if (state.status !== 'unlocked') return null;
  return createElement(
    Fragment,
    null,
    'Unlocked · key ',
    createElement('code', { className: 'rumo-mono' }, state.keys.keyId),
  );
}

export function useDevicesValue(): string | null {
  return devicesValue(useDevices().query.data?.devices);
}

export function useNotificationsValue(): string | null {
  const data = useSettings({ inlineError: true });
  const [permission] = useNotificationPermission();
  const enabled =
    data?.settings === undefined
      ? undefined
      : settingAt(data.settings, NOTIFICATIONS_SETTING) === true;
  return notificationsValue(enabled, permission, currentBridge() !== null);
}

export function useThemeValue(): string | null {
  const data = useSettings({ inlineError: true });
  const pending = usePendingTheme();
  const scheme = useColourSchemeChoice().value;
  const account =
    data?.settings === undefined ? null : resolveTheme(settingAt(data.settings, THEME_SETTING));
  const id = data !== null && !data.offered ? DEFAULT_THEME : (pending ?? account);
  return themeValue(
    THEMES.find((theme) => theme.id === id)?.name ?? null,
    COLOUR_SCHEME_CHOICES.find((choice) => choice.value === scheme)?.label ?? '',
  );
}

export function useProjectsValue(): string | null {
  return projectsValue(useProjects()?.projects);
}

function useRuleCount(
  name: DocumentName,
  feature: string,
  parse: (text: string | null) => readonly unknown[],
): string | null {
  const text = useRulesLoad(name, feature).loaded?.text;
  if (text === undefined) return null;
  try {
    return countValue(parse(text).length, 'rule', 'rules');
  } catch {
    return null;
  }
}

export const useLinksValue = (): string | null =>
  useRuleCount('links', 'link-rules', parseLinkDrafts);

export const useTitlesValue = (): string | null =>
  useRuleCount('titles', 'title-rules', parseTitleDrafts);

export function useAgentsValue(): string | null {
  const agents = useSharedAgents().query.data;
  return countValue(
    agents === 'unreadable' ? undefined : agents?.length,
    'shared agent',
    'shared agents',
  );
}

export function useTaskDefaultsValue(): string | null {
  return taskDefaultsValue(useRunDefaults()?.defaults?.account);
}

export function useMachinesValue(): string | null {
  return countValue(useMachinePresence().machines?.length, 'machine', 'machines');
}

export function useServersValue(): ReactNode {
  const { servers, connectionOf, ready } = useServers();
  const states = serversValue(
    ready
      ? servers.map(({ id, name }) => {
          const view = connectionOf(id);
          return { id, name, view, word: serverStateWord(view) };
        })
      : undefined,
  );
  return states === null ? null : createElement(ServerStates, { servers: states });
}
