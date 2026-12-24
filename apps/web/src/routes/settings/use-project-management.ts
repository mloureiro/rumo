import { useEffect, useRef, useState, type RefObject } from 'react';

import { failureSentence } from '../../components/index.js';
import { useSaveMarks, type SaveMarks } from '../../components/save-marks.js';
import {
  DEFAULT_PROJECT_LABEL,
  type ProjectEntry,
  type ProjectsData,
} from '../../projects/index.js';
import type { DeleteRequest } from './ProjectDeleteDialog.js';

export const NEW_PROJECT_FOCUS = 'new-project';
const CHECK_LEAD = 'The project could not be checked.';

export interface ProjectControlProps {
  readonly checking: boolean;
  readonly archiving: boolean;
  readonly onIcon: (icon: string | null) => void;
  readonly onRename: () => void;
  readonly onArchive: () => void;
  readonly onUnarchive: () => void;
  readonly onDelete: () => void;
}

export interface ProjectManagement {
  readonly marks: SaveMarks;
  readonly renaming: string | null;
  readonly deleting: DeleteRequest | null;
  readonly defaultLabel: string;
  controlsOf(project: ProjectEntry): ProjectControlProps;
  rename(project: ProjectEntry, name: string): void;
  cancelRename(project: ProjectEntry): void;
  remove(then: Parameters<ProjectsData['actions']['remove']>[1]): Promise<void>;
  closeDelete(): void;
}

const attempt = (run: () => Promise<void>) => async (): Promise<boolean> => {
  try {
    await run();
    return true;
  } catch {
    return false;
  }
};

export function useProjectManagement(input: {
  readonly data: ProjectsData;
  readonly scope: RefObject<HTMLElement | null>;
  readonly initialFocus?: string | null;
  readonly focusNew?: () => void;
  readonly onRemoved?: (focus: string) => void;
}): ProjectManagement {
  const { data, scope, focusNew, onRemoved } = input;
  const { projects, actions } = data;
  const marks = useSaveMarks();
  const [renaming, setRenaming] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<DeleteRequest | null>(null);
  const [checking, setChecking] = useState<string | null>(null);
  const [focus, setFocus] = useState<string | null>(input.initialFocus ?? null);
  const inFlight = useRef(new Set<string>());
  const removed = useRef(false);

  useEffect(() => {
    if (focus === null) return;
    if (focus === NEW_PROJECT_FOCUS) {
      focusNew?.();
      setFocus(null);
      return;
    }
    const holder =
      scope.current?.querySelector<HTMLElement>(`[data-focus="${focus}"]`) ??
      scope.current?.querySelector<HTMLElement>(`[data-more="${focus.split(':')[1]}"]`);
    const target = holder?.matches('button') ? holder : holder?.querySelector('button');
    if (target === null || target === undefined) return;
    target.focus();
    if (document.activeElement === target) setFocus(null);
  });

  const askDelete = async (project: ProjectEntry): Promise<void> => {
    setChecking(project.id);
    await marks.apply(`check:${project.id}`, async () => {
      try {
        setDeleting({ project, hasTasks: await actions.inUse(project.id) });
        return null;
      } catch (cause) {
        setFocus(`delete:${project.id}`);
        return { failed: failureSentence(CHECK_LEAD, cause) };
      }
    });
    setChecking(null);
  };

  const rename = async (project: ProjectEntry, name: string): Promise<void> => {
    const outcome: { saved: boolean } = { saved: false };
    await marks.apply(`name:${project.id}`, async () => {
      outcome.saved = await attempt(() => actions.rename(project.id, name))();
      return outcome.saved;
    });
    if (outcome.saved) {
      setRenaming(null);
      setFocus(`rename:${project.id}`);
    }
  };

  const apply = (key: string, run: () => Promise<void>, saved: string, failed: string): void => {
    if (inFlight.current.has(key)) return;
    inFlight.current.add(key);
    void marks
      .apply(key, async () => {
        const ok = await attempt(run)();
        setFocus(ok ? saved : failed);
        return ok;
      })
      .finally(() => inFlight.current.delete(key));
  };

  const focusAfterDelete = (project: ProjectEntry): string => {
    const list = (projects ?? []).filter((entry) => entry.archived === project.archived);
    const at = list.findIndex((candidate) => candidate.id === project.id);
    const neighbour = list[at + 1] ?? list[at - 1];
    if (neighbour === undefined) return NEW_PROJECT_FOCUS;
    return `${project.archived ? 'delete' : 'glyph'}:${neighbour.id}`;
  };

  return {
    marks,
    renaming,
    deleting,
    defaultLabel: projects?.find((project) => project.isDefault)?.label ?? DEFAULT_PROJECT_LABEL,
    controlsOf: (project) => ({
      checking: checking === project.id,
      archiving: marks.saving === `archive:${project.id}`,
      onIcon: (icon) =>
        apply(
          `icon:${project.id}`,
          () => actions.setIcon(project.id, icon),
          `glyph:${project.id}`,
          `glyph:${project.id}`,
        ),
      onRename: () => setRenaming(project.id),
      onArchive: () =>
        apply(
          `archive:${project.id}`,
          () => actions.archive(project.id),
          `unarchive:${project.id}`,
          `archive:${project.id}`,
        ),
      onUnarchive: () =>
        apply(
          `archive:${project.id}`,
          () => actions.unarchive(project.id),
          `archive:${project.id}`,
          `unarchive:${project.id}`,
        ),
      onDelete: () => void askDelete(project),
    }),
    rename: (project, name) => void rename(project, name),
    cancelRename: (project) => {
      marks.clear(`name:${project.id}`);
      setRenaming(null);
      setFocus(`rename:${project.id}`);
    },
    remove: async (then) => {
      if (deleting === null) return;
      const { project } = deleting;
      await actions.remove(project.id, then);
      removed.current = true;
      const next = focusAfterDelete(project);
      if (onRemoved === undefined) setFocus(next);
      else onRemoved(next);
    },
    closeDelete: () => {
      if (!removed.current && deleting !== null) setFocus(`delete:${deleting.project.id}`);
      removed.current = false;
      setDeleting(null);
    },
  };
}
