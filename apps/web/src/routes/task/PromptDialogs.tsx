import { Button, Modal, Text, TextInput, Textarea } from '@mantine/core';
import { useId, useState, type ReactNode } from 'react';

import {
  FormFailure,
  Markdown,
  SilentReason,
  useFailure,
  useSilentReason,
} from '../../components/index.js';
import { DialogBody, DialogFoot, useDialogFrame } from '../../components/DialogFrame.js';
import { Check, GitFork } from '../../components/icons.js';
import { useDraft, useDraftStore } from '../../drafts/index.js';
import { useCreateTask, type SentCreate } from '../../new-task/use-create-task.js';
import type { PolishRewrite } from './action-model.js';

const WIDTH = 620;

const glyph = (Icon: typeof Check): ReactNode => (
  <Icon size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
);

interface PromptValue {
  readonly title: string;
  readonly text: string;
}

interface PromptSubmit {
  readonly busy: boolean;
  readonly failure: string | null;
  edit(blank: boolean): void;
  send(value: PromptValue, clearDraft: () => void): void;
}

function PromptForm(props: {
  readonly draftKey: string;
  readonly initial: PromptValue;
  readonly titleLabel: string;
  readonly textLabel: string;
  readonly submitLabel: string;
  readonly submitIcon: ReactNode;
  readonly textFirst?: boolean;
  readonly submit: PromptSubmit;
  readonly onCancel: () => void;
}): ReactNode {
  const [titleDraft, setTitleDraft] = useDraft(`${props.draftKey}:title`, props.initial.title);
  const [textDraft, setTextDraft] = useDraft(`${props.draftKey}:text`, props.initial.text);
  const [title, setTitle] = useState(titleDraft === '' ? props.initial.title : titleDraft);
  const [text, setText] = useState(textDraft === '' ? props.initial.text : textDraft);
  const { submit } = props;
  const silent = useSilentReason(props.submitLabel);
  const silentId = useId();
  const ready = title.trim() !== '' && text.trim() !== '';
  const changeTitle = (next: string): void => {
    setTitle(next);
    submit.edit(next === props.initial.title && textDraft === '');
    setTitleDraft(next === props.initial.title ? '' : next);
  };
  const changeText = (next: string): void => {
    setText(next);
    submit.edit(next === props.initial.text && titleDraft === '');
    setTextDraft(next === props.initial.text ? '' : next);
  };
  const titleField = (
    <TextInput
      key="title"
      label={props.titleLabel}
      value={title}
      onChange={(event) => changeTitle(event.currentTarget.value)}
    />
  );
  const textField = (
    <Textarea
      key="text"
      label={props.textLabel}
      autosize
      minRows={5}
      maxRows={16}
      value={text}
      onChange={(event) => changeText(event.currentTarget.value)}
      data-autofocus={props.textFirst === true ? true : undefined}
    />
  );
  return (
    <form
      className="rumo-dialog-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (!ready || submit.busy || silent !== null) return;
        submit.send({ title: title.trim(), text }, () => {
          setTitleDraft('');
          setTextDraft('');
        });
      }}
    >
      <DialogBody>
        {props.textFirst === true ? [textField, titleField] : [titleField, textField]}
      </DialogBody>
      <DialogFoot
        notes={
          <>
            <FormFailure reason={submit.failure} />
            <SilentReason id={silentId} reason={silent} />
          </>
        }
      >
        <Button variant="subtle" color="var(--rumo-text)" onClick={props.onCancel}>
          Cancel
        </Button>
        <Button
          type="submit"
          disabled={!ready || silent !== null}
          aria-describedby={silent === null ? undefined : silentId}
          aria-disabled={submit.busy || undefined}
          leftSection={props.submitIcon}
        >
          {props.submitLabel}
        </Button>
      </DialogFoot>
    </form>
  );
}

type Fork = (forkId: string, value: PromptValue) => Promise<SentCreate>;

function ForkForm(props: {
  readonly taskId: string;
  readonly onFork: Fork;
  readonly onDone: () => void;
}): ReactNode {
  const name = `fork:${props.taskId}`;
  const parts = [`${name}:title`, `${name}:text`];
  const drafts = useDraftStore();
  const fork = useCreateTask({
    noun: 'fork',
    draftName: name,
    draftParts: parts,
    draftBase: '',
    clearDraft: () => parts.forEach((part) => drafts?.clear(part)),
    onDone: props.onDone,
  });
  return (
    <PromptForm
      draftKey={name}
      initial={{ title: '', text: '' }}
      titleLabel="Title"
      textLabel="Instructions"
      submitLabel="Fork"
      submitIcon={glyph(GitFork)}
      onCancel={props.onDone}
      textFirst
      submit={{
        busy: fork.submitting,
        failure: fork.failure,
        edit: (blank) => {
          fork.clearFailure();
          if (blank) fork.emptyDraft();
          else fork.editDraft();
        },
        send: (value) => void fork.submit((forkId) => props.onFork(forkId, value)),
      }}
    />
  );
}

export function ForkDialog(props: {
  readonly taskId: string;
  readonly opened: boolean;
  readonly onClose: () => void;
  readonly onFork: Fork;
}): ReactNode {
  const frame = useDialogFrame(WIDTH);
  return (
    <Modal opened={props.opened} onClose={props.onClose} title="Fork" {...frame}>
      <ForkForm taskId={props.taskId} onFork={props.onFork} onDone={props.onClose} />
    </Modal>
  );
}

function EditPromptForm(props: {
  readonly taskId: string;
  readonly initial: PromptValue;
  readonly onSave: (value: PromptValue) => Promise<string | null>;
  readonly onDone: () => void;
}): ReactNode {
  const [busy, setBusy] = useState(false);
  const { failure, report, clear } = useFailure();
  return (
    <PromptForm
      draftKey={`edit:${props.taskId}`}
      initial={props.initial}
      titleLabel="Title"
      textLabel="Prompt"
      submitLabel="Save"
      submitIcon={glyph(Check)}
      onCancel={props.onDone}
      submit={{
        busy,
        failure: failure?.sentence ?? null,
        edit: clear,
        send: (value, clearDraft) => {
          setBusy(true);
          clear();
          void props.onSave(value).then((reason) => {
            setBusy(false);
            if (reason !== null) {
              report(reason);
              return;
            }
            clearDraft();
            props.onDone();
          });
        },
      }}
    />
  );
}

export function EditPromptDialog(props: {
  readonly taskId: string;
  readonly opened: boolean;
  readonly initial: PromptValue;
  readonly onClose: () => void;
  readonly onSave: (value: PromptValue) => Promise<string | null>;
}): ReactNode {
  const frame = useDialogFrame(WIDTH);
  return (
    <Modal opened={props.opened} onClose={props.onClose} title="Edit prompt" {...frame}>
      <EditPromptForm
        taskId={props.taskId}
        initial={props.initial}
        onSave={props.onSave}
        onDone={props.onClose}
      />
    </Modal>
  );
}

export function PolishDialog(props: {
  readonly rewrite: PolishRewrite | null;
  readonly parentTitle: string;
  readonly onClose: () => void;
  readonly onApply: (rewrite: PolishRewrite) => Promise<string | null>;
}): ReactNode {
  const { rewrite } = props;
  const frame = useDialogFrame(WIDTH);
  const [busy, setBusy] = useState(false);
  const { failure, report, clear } = useFailure();
  const silent = useSilentReason('Apply prompt');
  const silentId = useId();
  const close = (): void => {
    clear();
    props.onClose();
  };
  return (
    <Modal opened={rewrite !== null} onClose={close} title="Apply the polished prompt?" {...frame}>
      {rewrite === null ? null : (
        <>
          <DialogBody>
            <p>
              This replaces the title and prompt of {props.parentTitle}. The old text stays in its
              thread as a note.
            </p>
            <Text fw={600}>{rewrite.title}</Text>
            <Markdown>{rewrite.prompt}</Markdown>
          </DialogBody>
          <DialogFoot
            notes={
              <>
                <FormFailure reason={failure?.sentence ?? null} />
                <SilentReason id={silentId} reason={silent} />
              </>
            }
          >
            <Button variant="subtle" color="var(--rumo-text)" onClick={close}>
              Cancel
            </Button>
            <Button
              aria-disabled={busy || undefined}
              disabled={silent !== null}
              aria-describedby={silent === null ? undefined : silentId}
              leftSection={glyph(Check)}
              onClick={() => {
                if (busy) return;
                setBusy(true);
                clear();
                void props.onApply(rewrite).then((reason) => {
                  setBusy(false);
                  if (reason === null) close();
                  else report(reason);
                });
              }}
            >
              Apply prompt
            </Button>
          </DialogFoot>
        </>
      )}
    </Modal>
  );
}
