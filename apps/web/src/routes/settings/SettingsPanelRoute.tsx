import type { ComponentType, ReactNode } from 'react';

import { AccountPanel } from './AccountPanel.js';
import { AgentsPanel } from './AgentsPanel.js';
import { DevicesPanel } from './DevicesPanel.js';
import { EncryptionPanel } from './EncryptionPanel.js';
import { LinksPanel } from './LinksPanel.js';
import { MachinesPanel } from './MachinesPanel.js';
import { NotificationsPanel } from './NotificationsPanel.js';
import { ProjectsPanel } from './ProjectsPanel.js';
import { ServersPage } from './ServersPage.js';
import { SettingsPageFrame } from './SettingsPageFrame.js';
import type { SettingsSection } from './settings-sections.js';
import { TaskDefaultsPanel } from './TaskDefaultsPanel.js';
import { ThemePanel } from './ThemePanel.js';
import { TitlesPanel } from './TitlesPanel.js';
import { UpdatesPanel } from './UpdatesPanel.js';

const PANELS: Readonly<Record<string, ComponentType>> = {
  account: AccountPanel,
  encryption: EncryptionPanel,
  devices: DevicesPanel,
  notifications: NotificationsPanel,
  theme: ThemePanel,
  projects: ProjectsPanel,
  links: LinksPanel,
  titles: TitlesPanel,
  agents: AgentsPanel,
  defaults: TaskDefaultsPanel,
  machines: MachinesPanel,
  servers: ServersPage,
  updates: UpdatesPanel,
};

export function SettingsPanelRoute(props: { readonly section: SettingsSection }): ReactNode {
  const Panel = PANELS[props.section.path];
  if (Panel === undefined) return null;
  return (
    <SettingsPageFrame section={props.section}>
      <Panel />
    </SettingsPageFrame>
  );
}
