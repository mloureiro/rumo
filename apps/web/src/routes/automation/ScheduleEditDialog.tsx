import type { Priority } from '@rumo/contract';
import {
  Button,
  Group,
  Input,
  Modal,
  NumberInput,
  Stack,
  Textarea,
  TextInput,
} from '@mantine/core';
import { useState, type FormEvent, type ReactNode } from 'react';

import { Check } from '../../components/icons.js';
import { FormFailure, failureSentence, useFailure, usePhone } from '../../components/index.js';
import {
  placeBlock,
  RunsOn,
  useRunsOnData,
  type RunsOnValue,
} from '../../components/runs-on/index.js';
import { useDraft } from '../../drafts/index.js';
import { usePage } from '../../pages/index.js';
import { AutoDoneSwitch, PrioritySegments } from '../../new-task/index.js';
import { useProjects } from '../../projects/index.js';
import { placeOf, type ScheduleEdit, type ScheduleView } from './schedule-model.js';

const DIALOG = { content: 'rumo-auto-dialog', title: 'rumo-auto-dialog-title' };
const UNREADABLE_HINT = 'The schedule may have been saved: close this and check its row.';
const MS_PER_MINUTE = 60_000;

function EditForm(props: {
  readonly view: ScheduleView;
  readonly onClose: () => void;
  readonly onSave: (view: ScheduleView, edit: ScheduleEdit) => Promise<unknown>;
}): ReactNode {
  const { view, onClose, onSave } = props;
  const { wire } = view;
  const page = usePage();
  const phone = usePhone();
  const projectLabel =
    useProjects()?.projects?.find((project) => project.id === wire.projectId)?.label ??
    'This project';
  const [place, setPlace] = useState<RunsOnValue>(placeOf(wire));
  const prompt = view.prompt ?? '';
  const [titleDraft, setTitleDraft] = useDraft(`schedule:${wire.id}:title`, view.title);
  const [promptDraft, setPromptDraft] = useDraft(`schedule:${wire.id}:prompt`, prompt);
  const [title, setTitle] = useState(titleDraft === '' ? view.title : titleDraft);
  const [text, setText] = useState(promptDraft === '' ? prompt : promptDraft);
  const [priority, setPriority] = useState<Priority>(wire.priority);
  const [autoDone, setAutoDone] = useState(wire.autoDone);
  const [minutes, setMinutes] = useState<number | null>(
    wire.everyMs === null ? null : Math.max(1, Math.round(wire.everyMs / MS_PER_MINUTE)),
  );
  const { failure, report, clear } = useFailure();
  const [titleError, setTitleError] = useState<string | null>(null);
  const [promptError, setPromptError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const runsOn = useRunsOnData(wire.projectId);
  const blocked = placeBlock(runsOn, place) !== null;

  const changeTitle = (next: string): void => {
    setTitle(next);
    setTitleError(null);
    setTitleDraft(next === view.title ? '' : next);
  };
  const changePrompt = (next: string): void => {
    setText(next);
    setPromptError(null);
    setPromptDraft(next === prompt ? '' : next);
  };

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    clear();
    const missingTitle = title.trim() === '';
    const missingPrompt = text.trim() === '';
    setTitleError(missingTitle ? 'Give the schedule a title.' : null);
    setPromptError(missingPrompt ? 'Write the prompt.' : null);
    if (missingTitle || missingPrompt) return;
    setBusy(true);
    onSave(view, {
      title: title.trim(),
      prompt: text,
      priority,
      autoDone,
      everyMinutes: minutes,
      place,
    })
      .then(() => {
        setTitleDraft('');
        setPromptDraft('');
        onClose();
      })
      .catch((cause: unknown) =>
        report(
          failureSentence('The schedule could not be saved.', cause, {
            unreadable: UNREADABLE_HINT,
          }),
        ),
      )
      .finally(() => setBusy(false));
  };

  return (
    <form onSubmit={submit}>
      <Stack>
        <TextInput
          label="Title"
          value={title}
          error={titleError}
          onChange={(event) => changeTitle(event.currentTarget.value)}
          data-autofocus
        />
        <Textarea
          label="Prompt"
          autosize
          minRows={4}
          value={text}
          error={promptError}
          onChange={(event) => changePrompt(event.currentTarget.value)}
        />
        <Input.Wrapper label="Priority">
          <PrioritySegments value={priority} onChange={setPriority} />
        </Input.Wrapper>
        {minutes === null ? null : (
          <NumberInput
            label="Repeat every (minutes)"
            min={1}
            allowDecimal={false}
            hideControls={phone}
            value={minutes}
            onChange={(value) => setMinutes(typeof value === 'number' ? value : null)}
          />
        )}
        {page?.features.includes('directories') === true ? (
          <Input.Wrapper label="Runs on">
            <RunsOn
              value={place}
              projectId={wire.projectId}
              projectLabel={projectLabel}
              onChange={setPlace}
              onLeave={onClose}
              keepUnlisted={{ path: null }}
            />
          </Input.Wrapper>
        ) : null}
        <AutoDoneSwitch checked={autoDone} onChange={setAutoDone} />
        <FormFailure reason={failure?.sentence ?? null} />
        <Group justify="flex-end">
          <Button variant="subtle" color="var(--rumo-text)" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            loading={busy}
            disabled={blocked}
            leftSection={<Check size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
          >
            Save schedule
          </Button>
        </Group>
      </Stack>
    </form>
  );
}

export function ScheduleEditDialog(props: {
  readonly view: ScheduleView | null;
  readonly onClose: () => void;
  readonly onSave: (view: ScheduleView, edit: ScheduleEdit) => Promise<unknown>;
}): ReactNode {
  const { view, onClose, onSave } = props;
  return (
    <Modal
      opened={view !== null}
      onClose={onClose}
      title="Edit schedule"
      centered
      size="lg"
      classNames={DIALOG}
    >
      {view === null ? null : (
        <EditForm key={view.wire.id} view={view} onClose={onClose} onSave={onSave} />
      )}
    </Modal>
  );
}
