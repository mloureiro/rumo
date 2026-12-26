import { Menu } from '@mantine/core';
import type { ReactNode } from 'react';

import { EntityGlyph } from '../components/IconGlyph.js';
import { CaretDown, Check, FolderSimple } from '../components/icons.js';
import { useCompactShell, usePhone } from '../components/layout-tier.js';
import '../components/confirm-and-pills.css';
import '../projects/project-menu.css';
import type { ProjectOption } from './new-task-data.js';

const FOLDER = <FolderSimple size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />;

export function ProjectPill(props: {
  readonly projects: readonly ProjectOption[];
  readonly value: string;
  readonly onChange: (projectId: string) => void;
}): ReactNode {
  const { projects, value, onChange } = props;
  const phone = usePhone();
  const compact = useCompactShell();
  const current = projects.find((project) => project.id === value);
  return (
    <Menu position="bottom-start" width={phone ? 'calc(100vw - 32px)' : 260}>
      <Menu.Target>
        <button
          type="button"
          className="rumo-project-pill rumo-new-task-pill"
          aria-label={`Project: ${current?.label ?? 'none'}`}
          data-compact={phone ? '' : undefined}
        >
          <span className="rumo-pill-name">Project</span>{' '}
          <EntityGlyph value={current?.icon ?? null} fallback={FOLDER} />
          <span className="rumo-project-pill-label">{current?.label ?? 'No project'}</span>
          <CaretDown size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
        </button>
      </Menu.Target>
      <Menu.Dropdown className="rumo-project-menu" data-compact={compact ? '' : undefined}>
        {projects.map((project) => (
          <Menu.Item
            key={project.id}
            className="rumo-project-item"
            leftSection={<EntityGlyph value={project.icon} fallback={FOLDER} />}
            rightSection={
              project.id === value ? (
                <Check size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
              ) : null
            }
            aria-current={project.id === value ? 'true' : undefined}
            data-current={project.id === value ? 'true' : undefined}
            onClick={() => onChange(project.id)}
          >
            {project.label}
          </Menu.Item>
        ))}
      </Menu.Dropdown>
    </Menu>
  );
}
