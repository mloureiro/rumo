import { useEpicFilter } from './epic-filter.js';
import { useEpics } from './use-epics.js';

export function useClosedEpicId(): string | null {
  const { epicId } = useEpicFilter();
  const epic = useEpics()?.epics?.find((candidate) => candidate.id === epicId);
  return epic?.closed === true ? epic.id : null;
}
