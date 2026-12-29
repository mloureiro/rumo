import type { Priority } from '@rumo/contract';
import type { ReactNode } from 'react';

import { PriorityPill } from '../components/index.js';
import { RunsOn, type OfflineRule, type RunsOnValue } from '../components/runs-on/index.js';
import type { ProjectOption } from './new-task-data.js';
import { ProjectPill } from './ProjectPill.js';

export interface FirstRowPlace {
  readonly value: RunsOnValue;
  readonly projectLabel: string;
  readonly offlineRule: OfflineRule | undefined;
  readonly onChange: (value: RunsOnValue) => void;
  readonly onLeave: () => void;
}

export function FirstRow(props: {
  readonly priority: Priority;
  readonly onPriority: (priority: Priority) => void;
  readonly projects: readonly ProjectOption[];
  readonly projectId: string;
  readonly onProject: (projectId: string) => void;
  readonly place: FirstRowPlace | null;
}): ReactNode {
  const { place, projects, projectId } = props;
  return (
    <div className="rumo-first-row">
      <PriorityPill value={props.priority} onPick={props.onPriority} named />
      {projects.length > 0 ? (
        <ProjectPill projects={projects} value={projectId} onChange={props.onProject} />
      ) : null}
      {place === null ? null : <RunsOn {...place} projectId={projectId} named />}
    </div>
  );
}
