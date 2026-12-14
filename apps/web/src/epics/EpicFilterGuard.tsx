import { useEffect, type ReactNode } from 'react';

import { useProjectFilter } from '../projects/project-filter.js';
import { choiceStands, useEpicFilter } from './epic-filter.js';
import { useEpics } from './use-epics.js';

export function EpicFilterGuard(): ReactNode {
  const data = useEpics();
  const { projectId } = useProjectFilter();
  const { stored, choose } = useEpicFilter();
  const epics = data?.epics;
  useEffect(() => {
    if (stored === null || epics === undefined) return;
    if (!choiceStands(stored, epics, projectId)) choose(null);
  }, [stored, epics, projectId, choose]);
  return null;
}
