import {
  answerClientTaskRoute,
  applyPolishClientTaskRoute,
  configureClientTaskRoute,
  dismissQuestionClientTaskRoute,
  doneClientTaskRoute,
  editClientTaskRoute,
  forkClientTaskRoute,
  getClientLinksRoute,
  getClientTaskRoute,
  listClientDirectoriesRoute,
  moveClientTaskRoute,
  removePrClientTaskRoute,
  replyClientTaskRoute,
  rerunClientTaskRoute,
  sendClientTaskRoute,
  setClosedClientTaskRoute,
  setNotBeforeClientTaskRoute,
  setPriorityClientTaskRoute,
  setProjectClientTaskRoute,
  setWaitsForClientTaskRoute,
  startAnywayClientTaskRoute,
  stopClientTaskRoute,
  stopWatchClientTaskRoute,
  takeBackClientTaskRoute,
  wakeNowClientTaskRoute,
  type AnyRoute,
  type Effort,
  type Priority,
  type RouteRequest,
} from '@rumo/contract';
import { bindings, seal, type Keys } from '@rumo/sealing';
import { notifyManager, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useRef, useState } from 'react';

import { INLINE_ERROR } from '../../app/query-client.js';
import { callRoute, CREATE_TIMEOUT_MS } from '../../auth/api.js';
import {
  failureKindOf,
  failureSentence,
  loadFailed,
  messageFailureSentence,
  NOTHING_CHANGED,
  parseLinkRules,
  useFailure,
  useLoadError,
  WHEN_RUNNING,
  type LinkRule,
  type OwnReasons,
} from '../../components/index.js';
import { OUTCOME_UNKNOWN, type FailureKind } from '../../components/request-failure.js';
import { useKeys } from '../../keys/index.js';
import { ApiError } from '../../session/index.js';
import { featuresOf, useServers } from '../../servers/index.js';
import { ServerUnavailable, type ServerClient } from '../../transport/client.js';
import { withDeadline } from '../../transport/deadline.js';
import type { SentCreate } from '../../new-task/use-create-task.js';
import {
  POLL_MS,
  boardKey,
  taskKey,
  livePoll,
  referencePoll,
  withEpic,
  withFollowUpStart,
  withWaitsFor,
} from '../../tasks/task-list.js';
import { useStreamState } from '../../tasks/use-event-stream.js';
import type { ProjectEntry } from '../../projects/fetch-projects.js';
import { useProjectEntries } from '../../projects/use-projects.js';
import { useEpics, type EpicActions, type EpicEntry } from '../../epics/index.js';
import {
  attempt,
  attemptTaskField,
  sealIcon,
  sealLabels,
  sealPromptAsUser,
  type Blocker,
  type InputShape,
} from '../../tasks/card-model.js';
import { useMachineCatalogs } from '../../components/machines/index.js';
import { lanesByMachineOf, skillsOf, type Lane, type Skill } from '../../tasks/catalog-model.js';
import { sealAnswers, sealNote } from './compose.js';
import type { Answer, Question } from './question-model.js';
import { formatAnswers } from './question-model.js';
import { decryptTask, unmetOf, type TaskView } from './task-model.js';
import { START_LEAD } from '../list/list-actions.js';

export interface DirectoryOption {
  readonly id: string;
  readonly path: string;
}

export interface ProjectOption {
  readonly id: string;
  readonly name: string;
  readonly icon: string | null;
  readonly archived: boolean;
}

export interface FollowUpProposal {
  readonly id: string;
  readonly title: string;
  readonly text: string;
  readonly shape: InputShape;
  readonly blockers: readonly Blocker[];
}

export interface TaskData {
  readonly serverId: string;
  readonly keys: Keys;
  readonly features: readonly string[];
  readonly view: TaskView | undefined;
  readonly notFound: boolean;
  readonly failure: string | null;
  readonly projects: readonly ProjectOption[];
  readonly epics: readonly EpicEntry[] | undefined;
  readonly epicsFailed: boolean;
  readonly epicsFetching: boolean;
  readonly directories: readonly DirectoryOption[];
  readonly skills: readonly Skill[];
  readonly lanesByMachine: ReadonlyMap<string, readonly Lane[]>;
  readonly linkRules: readonly LinkRule[];
}

export type WaitsOutcome = 'saved' | 'refused' | 'failed';

export interface ActionFailure {
  readonly sentence: string;
  readonly retriable: boolean;
  readonly unsure: boolean;
}

export interface TaskActions {
  readonly failure: ActionFailure | null;
  readonly busy: boolean;
  offerRetry(again: () => void): void;
  retry(): void;
  dismissFailure(): void;
  rename(title: string): Promise<string | null>;
  setPriority(priority: Priority): Promise<boolean>;
  configure(change: {
    model?: string | null;
    effort?: Effort | null;
    lane?: string | null;
    autoDone?: boolean;
    startsFollowUps?: boolean;
    place?: { machine: string; directoryId: string } | null;
  }): Promise<boolean>;
  setProject(projectId: string): Promise<boolean>;
  setEpic(epicId: string | null): Promise<boolean>;
  createEpic(id: string, name: string, icon: string | null): Promise<void>;
  setWaitsFor(waitsFor: readonly string[]): Promise<WaitsOutcome>;
  setLabels(labels: readonly string[]): Promise<boolean>;
  setIcon(icon: string | null): Promise<boolean>;
  removePr(prId: string): Promise<string | null>;
  stopWatch(watchId: string): Promise<string | null>;
  reply(text: string, resume: boolean, noteId?: string): Promise<boolean>;
  send(text: string, noteId?: string): Promise<boolean>;
  stop(text?: string, noteId?: string): Promise<boolean>;
  takeBack(): Promise<boolean>;
  done(): Promise<boolean>;
  rerun(): Promise<boolean>;
  setClosed(closed: boolean): Promise<boolean>;
  move(status: 'backlog' | 'todo', startText?: string): Promise<boolean>;
  startAnyway(startText?: string): Promise<boolean>;
  openFollowUp(followUpId: string): Promise<FollowUpProposal | string>;
  startFollowUp(proposal: FollowUpProposal, text: string, anyway: boolean): Promise<string | null>;
  wakeNow(): Promise<boolean>;
  runNow(): Promise<boolean>;
  answer(
    noteId: string,
    questions: readonly Question[],
    answers: readonly Answer[],
    note: string,
  ): Promise<boolean>;
  dismiss(noteId: string): Promise<boolean>;
  fork(forkId: string, input: { title: string; text: string }): Promise<SentCreate>;
  editPrompt(input: { title: string; text: string }): Promise<string | null>;
  applyPolish(input: { polishId: string; title: string; text: string }): Promise<string | null>;
}

export async function attemptCommand(
  actions: TaskActions,
  call: () => Promise<boolean>,
): Promise<void> {
  if (actions.busy) return;
  const done = await call();
  if (!done) actions.offerRetry(() => void attemptCommand(actions, call));
}

const unlessRunning =
  (lead: string) =>
  (error: unknown): string =>
    failureSentence(lead, error, WHEN_RUNNING);
const UNANSWERED: readonly FailureKind[] = ['connection', 'unavailable'];
const LOAD_FAILED = 'Could not load the task.';
const LOAD_UNREADABLE: OwnReasons = { unreadable: LOAD_FAILED };
const TITLE_FROM_SCHEDULE: OwnReasons = {
  conflict: 'A scheduled task takes its title from its schedule.',
};

const NO_SKILLS: readonly Skill[] = [];
const NO_LANES: ReadonlyMap<string, readonly Lane[]> = new Map();
const NO_RULES: readonly LinkRule[] = [];
const NO_PROJECTS: readonly ProjectOption[] = [];

const projectOptionsOf = (entries: readonly ProjectEntry[]) =>
  entries.map(({ id, label, icon, archived }) => ({ id, name: label, icon, archived }));

const previousText = (title: string, prompt: string): string =>
  `Previous title: ${title}\n\nPrevious prompt:\n\n${prompt}`;

export function useTaskData(id: string): TaskData | null {
  const { active, clientOf, connectionOf } = useServers();
  const { state } = useKeys();
  const serverId = active?.id ?? null;
  const keys = state.status === 'unlocked' ? state.keys : null;
  const clientRef = useRef<ServerClient | null>(null);
  clientRef.current = serverId === null ? null : clientOf(serverId);
  const hasClient = clientRef.current !== null;
  const scope = serverId ?? '';
  const keyId = keys?.keyId ?? '';
  const features = serverId === null ? [] : featuresOf(connectionOf(serverId));
  const enabled = keys !== null && hasClient;

  const stream = useStreamState(scope, keys === null || !hasClient ? null : clientRef.current);

  const detail = useQuery<TaskView>({
    queryKey: taskKey(scope, keyId, id),
    enabled,
    refetchInterval: (query) => {
      const { error } = query.state;
      if (!(error instanceof ApiError && error.code === 'not-found'))
        return livePoll(stream)(query);
      return stream === 'open' ? false : POLL_MS;
    },
    refetchOnWindowFocus: true,
    retry: (count, error) =>
      !(error instanceof ApiError && error.code === 'not-found') && count < 2,
    queryFn: async ({ signal }): Promise<TaskView> => {
      const client = clientRef.current;
      if (client === null || keys === null) throw new ServerUnavailable();
      return decryptTask(
        keys,
        await callRoute(
          client,
          getClientTaskRoute,
          {
            id,
            ...withEpic(features),
            ...withWaitsFor(features),
            ...withFollowUpStart(features),
          },
          { signal },
        ),
      );
    },
  });

  const epics = useEpics();

  const projects = useProjectEntries(projectOptionsOf);

  const directories = useQuery({
    queryKey: [...boardKey(scope, keyId), 'directories'],
    enabled: enabled && features.includes('directories'),
    refetchInterval: referencePoll,
    queryFn: async ({ signal }): Promise<DirectoryOption[]> => {
      const client = clientRef.current;
      if (client === null || keys === null) return [];
      const answer = await callRoute(client, listClientDirectoriesRoute, {}, { signal });
      const options: DirectoryOption[] = [];
      for (const directory of answer.directories) {
        const path = await attempt(keys, bindings.directoryPath(directory.id), directory.path);
        options.push({ id: directory.id, path: path ?? 'Unreadable directory' });
      }
      return options;
    },
  });

  const machine = detail.data?.task.machine ?? null;
  const catalogs = useMachineCatalogs();

  const links = useQuery({
    queryKey: [...boardKey(scope, keyId), 'links'],
    enabled: enabled && features.includes('link-rules'),
    refetchInterval: referencePoll,
    queryFn: async ({ signal }): Promise<readonly LinkRule[]> => {
      const client = clientRef.current;
      if (client === null || keys === null) return [];
      const { document } = await callRoute(client, getClientLinksRoute, {}, { signal });
      if (document === null) return [];
      const text = await attempt(keys, bindings.links(document.version), document.document);
      return text === null ? [] : parseLinkRules(text);
    },
  });

  const directoryPath = (() => {
    const task = detail.data?.task;
    if (task === undefined) return null;
    const known = directories.data?.find((directory) => directory.id === task.directoryId)?.path;
    return known ?? detail.data?.legacyDirectory ?? null;
  })();
  const catalogText = machine === null ? undefined : (catalogs.data?.get(machine) ?? undefined);
  const skills = useMemo(
    () => (catalogText === undefined ? NO_SKILLS : skillsOf(catalogText, directoryPath)),
    [catalogText, directoryPath],
  );
  const lanesByMachine = useMemo(() => {
    if (catalogs.data === undefined) return NO_LANES;
    return lanesByMachineOf(catalogs.data);
  }, [catalogs.data]);

  const error = useLoadError(detail, JSON.stringify(taskKey(scope, keyId, id)));
  if (serverId === null || keys === null) return null;
  const missing = error instanceof ApiError && error.code === 'not-found';
  return {
    serverId,
    keys,
    features,
    view: detail.data,
    notFound: missing,
    failure:
      !loadFailed(detail) || missing
        ? null
        : error === null
          ? LOAD_FAILED
          : failureSentence(LOAD_FAILED, error, LOAD_UNREADABLE),
    projects: projects.data ?? NO_PROJECTS,
    epics: epics?.epics,
    epicsFailed: epics?.failed === true,
    epicsFetching: epics?.fetching === true,
    directories: directories.data ?? [],
    skills,
    lanesByMachine,
    linkRules: links.data ?? NO_RULES,
  };
}

export function useTaskActions(data: TaskData, id: string): TaskActions {
  const { clientOf } = useServers();
  const queryClient = useQueryClient();
  const clientFor = (): ServerClient => {
    const client = clientOf(data.serverId);
    if (client === null) throw new ServerUnavailable();
    return client;
  };
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: taskKey(data.serverId, data.keys.keyId, id) });
  const run = useMutation({
    mutationFn: (call: (client: ServerClient) => Promise<unknown>) => call(clientFor()),
    onSettled: refresh,
    meta: INLINE_ERROR,
  });
  const setting = useMutation({
    mutationFn: (call: (client: ServerClient) => Promise<unknown>) => call(clientFor()),
    onSettled: refresh,
    meta: INLINE_ERROR,
  });
  const panel = useMutation({
    mutationFn: (call: (client: ServerClient) => Promise<unknown>) => call(clientFor()),
    onSettled: refresh,
    meta: INLINE_ERROR,
  });
  const send = (
    lead: string,
    call: (client: ServerClient) => Promise<unknown>,
    own?: OwnReasons,
  ): Promise<string | null> =>
    run.mutateAsync(call).then(
      () => null,
      (error: unknown) => failureSentence(lead, error, own),
    );
  const forking = useMutation({
    mutationFn: (request: RouteRequest<typeof forkClientTaskRoute>) =>
      withDeadline(CREATE_TIMEOUT_MS, undefined, (signal) =>
        callRoute(clientFor(), forkClientTaskRoute, request, { signal }),
      ),
    meta: INLINE_ERROR,
    // A try whose answer was lost may still have made the fork. Success reloads from the client.
    onError: () =>
      void queryClient.invalidateQueries({
        queryKey: boardKey(data.serverId, data.keys.keyId),
      }),
  });
  const panelFailure = useFailure<Pick<ActionFailure, 'retriable' | 'unsure'>>();
  const [again, setAgain] = useState<(() => void) | null>(null);
  const command = (
    call: (client: ServerClient) => Promise<unknown>,
    describe = (error: unknown): string => failureSentence(NOTHING_CHANGED, error),
    carriesMessage = false,
  ): Promise<boolean> => {
    panelFailure.clear();
    setAgain(null);
    // Queued behind the refetched task's own notice to the screen, so it settles after that render.
    const shown = () => new Promise<void>((resolve) => notifyManager.schedule(resolve));
    return panel
      .mutateAsync(call)
      .finally(shown)
      .then(
        () => true,
        (error: unknown) => {
          const kind = failureKindOf(error);
          panelFailure.report(describe(error), {
            retriable: !UNANSWERED.includes(kind),
            unsure: carriesMessage && OUTCOME_UNKNOWN.includes(kind),
          });
          return false;
        },
      );
  };
  const repeatable = data.features.includes('message-note-id');
  const noted = (noteId: string | undefined) =>
    repeatable && noteId !== undefined ? { noteId } : {};
  const message = <R extends AnyRoute>(
    route: R,
    request: () => Promise<RouteRequest<R>>,
  ): Promise<boolean> =>
    command(
      async (client) => {
        const body = await request();
        return withDeadline(CREATE_TIMEOUT_MS, undefined, (signal) =>
          callRoute(client, route, body, { signal }),
        );
      },
      (error) => messageFailureSentence(error, repeatable),
      true,
    );
  const apply = (call: (client: ServerClient) => Promise<unknown>): Promise<boolean> =>
    setting.mutateAsync(call).then(
      () => true,
      () => false,
    );
  const { keys, view } = data;
  const taskOf = () => {
    if (view === undefined) throw new Error('The task is not loaded.');
    return view;
  };
  const epics = useEpics();
  const writeEpic = (call: (actions: EpicActions) => Promise<void>): Promise<boolean> =>
    epics === null
      ? Promise.resolve(false)
      : call(epics.actions).then(
          () => true,
          () => false,
        );

  return {
    failure:
      panelFailure.failure === null
        ? null
        : {
            sentence: panelFailure.failure.sentence,
            retriable: panelFailure.failure.key.retriable && again !== null,
            unsure: panelFailure.failure.key.unsure,
          },
    busy: panel.isPending,
    offerRetry: (retry) => {
      setAgain(() => retry);
    },
    retry: () => again?.(),
    dismissFailure: panelFailure.clear,
    rename: async (title) =>
      send(
        'The title could not be saved.',
        async (client) =>
          callRoute(client, configureClientTaskRoute, {
            id,
            title: await seal(data.keys, bindings.title({ task: id }), title),
          }),
        TITLE_FROM_SCHEDULE,
      ),
    setPriority: (priority) =>
      apply((client) => callRoute(client, setPriorityClientTaskRoute, { id, priority })),
    configure: (change) =>
      apply((client) => callRoute(client, configureClientTaskRoute, { id, ...change })),
    setProject: (projectId) =>
      apply((client) =>
        callRoute(client, setProjectClientTaskRoute, { id, projectId, directoryId: null }),
      ),
    setEpic: (epicId) => writeEpic((actions) => actions.setTaskEpic(id, epicId)),
    createEpic: async (epicId, name, icon) => {
      if (epics === null) throw new ServerUnavailable();
      await epics.actions.create({ id: epicId, taskId: id, name, icon });
    },
    setWaitsFor: (waitsFor) =>
      setting
        .mutateAsync((client) =>
          callRoute(client, setWaitsForClientTaskRoute, { id, waitsFor: [...waitsFor] }),
        )
        .then(
          (): WaitsOutcome => 'saved',
          (error: unknown): WaitsOutcome =>
            error instanceof ApiError && error.code === 'conflict' ? 'refused' : 'failed',
        ),
    setLabels: (labels) =>
      apply(async (client) =>
        callRoute(client, configureClientTaskRoute, {
          id,
          labels: labels.length === 0 ? null : await sealLabels(keys, id, labels),
        }),
      ),
    setIcon: (icon) =>
      apply(async (client) =>
        callRoute(client, configureClientTaskRoute, {
          id,
          icon: icon === null || icon === '' ? null : await sealIcon(keys, id, icon),
        }),
      ),
    removePr: (prId) =>
      send('The pull request could not be removed.', (client) =>
        callRoute(client, removePrClientTaskRoute, { id, prId }),
      ),
    stopWatch: (watchId) =>
      send('The watch could not be stopped.', (client) =>
        callRoute(client, stopWatchClientTaskRoute, { id, watchId }),
      ),
    reply: (text, resume, noteId) =>
      message(replyClientTaskRoute, async () => ({
        id,
        message: await sealNote(keys, id, 'comment', text),
        resume,
        ...noted(noteId),
      })),
    send: (text, noteId) =>
      message(sendClientTaskRoute, async () => ({
        id,
        message: await sealNote(keys, id, 'comment', text),
        ...noted(noteId),
      })),
    stop: (text, noteId) =>
      text === undefined
        ? command((client) => callRoute(client, stopClientTaskRoute, { id }))
        : message(stopClientTaskRoute, async () => ({
            id,
            message: await sealNote(keys, id, 'comment', text),
            ...noted(noteId),
          })),
    takeBack: () => command((client) => callRoute(client, takeBackClientTaskRoute, { id })),
    done: () =>
      command(
        (client) => callRoute(client, doneClientTaskRoute, { id }),
        unlessRunning(NOTHING_CHANGED),
      ),
    rerun: () =>
      command(
        (client) => callRoute(client, rerunClientTaskRoute, { id }),
        unlessRunning(NOTHING_CHANGED),
      ),
    setClosed: (closed) =>
      command(
        (client) => callRoute(client, setClosedClientTaskRoute, { id, closed }),
        unlessRunning(NOTHING_CHANGED),
      ),
    move: (status, startText) =>
      command(async (client) => {
        const shape = taskOf().promptShape;
        const startInput =
          startText === undefined || shape === null
            ? undefined
            : await sealPromptAsUser(keys, id, shape, startText);
        return callRoute(client, moveClientTaskRoute, {
          id,
          status,
          ...(startInput === undefined ? {} : { startInput }),
        });
      }, unlessRunning('The task could not be moved.')),
    startAnyway: (startText) =>
      command(
        async (client) => {
          const shape = taskOf().promptShape;
          const startInput =
            startText === undefined || shape === null
              ? undefined
              : await sealPromptAsUser(keys, id, shape, startText);
          return callRoute(client, startAnywayClientTaskRoute, {
            id,
            ...(startInput === undefined ? {} : { startInput }),
          });
        },
        (error) => failureSentence('The task could not be started.', error),
      ),
    openFollowUp: async (followUpId) => {
      try {
        const followUp = await decryptTask(
          keys,
          await callRoute(clientFor(), getClientTaskRoute, {
            id: followUpId,
            ...withWaitsFor(data.features),
          }),
        );
        if (followUp.prompt === null || followUp.promptShape === null) {
          return 'The prompt could not be opened.';
        }
        return {
          id: followUpId,
          title: followUp.title,
          text: followUp.prompt,
          shape: followUp.promptShape,
          blockers: unmetOf(followUp),
        };
      } catch (error) {
        return failureSentence(START_LEAD, error);
      }
    },
    startFollowUp: (proposal, text, anyway) =>
      send(START_LEAD, async (client) => {
        const startInput = await sealPromptAsUser(keys, proposal.id, proposal.shape, text);
        return anyway
          ? callRoute(client, startAnywayClientTaskRoute, { id: proposal.id, startInput })
          : callRoute(client, moveClientTaskRoute, {
              id: proposal.id,
              status: 'todo',
              startInput,
            });
      }),
    wakeNow: () => command((client) => callRoute(client, wakeNowClientTaskRoute, { id })),
    runNow: () =>
      command((client) => callRoute(client, setNotBeforeClientTaskRoute, { id, notBefore: null })),
    answer: (noteId, questions, answers, note) =>
      command(async (client) => {
        const message =
          formatAnswers(questions, answers) + (note.trim() === '' ? '' : `\n\n${note.trim()}`);
        return callRoute(client, answerClientTaskRoute, {
          id,
          questionNoteId: noteId,
          answers: await sealAnswers(keys, id, JSON.stringify(answers)),
          message: await sealNote(keys, id, 'answer', message),
        });
      }),
    dismiss: (noteId) =>
      command((client) =>
        callRoute(client, dismissQuestionClientTaskRoute, { id, questionNoteId: noteId }),
      ),
    fork: async (forkId, { title, text }) => {
      const parent = taskOf();
      const shape = parent.promptShape;
      if (shape === null) throw new Error('The prompt of this task cannot be read.');
      const forkShape = { forkOf: id, agent: shape.agent, directoryId: parent.task.directoryId };
      const request = {
        id: forkId,
        parentId: id,
        title: await seal(keys, bindings.title({ task: forkId }), title),
        input: await sealPromptAsUser(keys, forkId, forkShape, text),
        directoryId: parent.task.directoryId,
        ...(shape.agent === null
          ? {}
          : { agent: await seal(keys, bindings.agent({ task: forkId }), shape.agent) }),
      };
      return { sent: request, answer: await forking.mutateAsync(request) };
    },
    editPrompt: ({ title, text }) =>
      send('The prompt could not be saved.', async (client) => {
        const current = taskOf();
        const shape = current.promptShape;
        if (shape === null || current.prompt === null) {
          throw new Error('The prompt of this task cannot be read.');
        }
        return callRoute(client, editClientTaskRoute, {
          id,
          title: await seal(keys, bindings.title({ task: id }), title),
          input: await sealPromptAsUser(
            keys,
            id,
            { ...shape, directoryId: current.task.directoryId },
            text,
          ),
          previous: await sealNote(keys, id, 'event', previousText(current.title, current.prompt)),
        });
      }),
    applyPolish: ({ polishId, title, text }) =>
      send('The prompt could not be applied.', async (client) => {
        const current = taskOf();
        const parent = current.parentTask;
        const old = current.parentPrompt;
        if (parent === null || old === null) throw new Error('The parent task cannot be read.');
        const oldTitle = await attemptTaskField(keys, 'title', parent, parent.title);
        return callRoute(client, applyPolishClientTaskRoute, {
          id: parent.id,
          polishId,
          title: await seal(keys, bindings.title({ task: parent.id }), title),
          input: await sealPromptAsUser(
            keys,
            parent.id,
            { ...old.shape, directoryId: parent.directoryId },
            text,
          ),
          previous: await sealNote(
            keys,
            parent.id,
            'event',
            previousText(oldTitle ?? '', old.text),
          ),
        });
      }),
  };
}
