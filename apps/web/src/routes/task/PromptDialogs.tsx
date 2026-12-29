import { Button, Modal, Stack, Text, TextInput, Textarea } from '@mantine/core';
import { useId, useState, type ReactNode } from 'react';

import {
  FormFailure,
  Markdown,
  SilentReason,
  useFailure,
  useSilentReason,
} from '../../components/index.js';
import { Check, GitFork } from '../../components/icons.js';
import { useDraft } from '../../drafts/index.js';
import type { PolishRewrite } from './action-model.js';

const glyph = (Icon: typeof Check): ReactNode => (
  <Icon size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
);

interface PromptValue {
  readonly title: string;
  readonly text: string;
}

function PromptForm(props: {
  readonly draftKey: string;
  readonly initial: PromptValue;
  readonly titleLabel: string;
  readonly textLabel: string;
  readonly submitLabel: string;
  readonly submitIcon: ReactNode;
  readonly textFirst?: boolean;
  readonly onSubmit: (value: PromptValue) => Promise<string | null>;
  readonly onDone: () => void;
}): ReactNode {
  const [titleDraft, setTitleDraft] = useDraft(`${props.draftKey}:title`, props.initial.title);
  const [textDraft, setTextDraft] = useDraft(`${props.draftKey}:text`, props.initial.text);
  const [title, setTitle] = useState(titleDraft === '' ? props.initial.title : titleDraft);
  const [text, setText] = useState(textDraft === '' ? props.initial.text : textDraft);
  const [busy, setBusy] = useState(false);
  const { failure, report, clear } = useFailure();
  const silent = useSilentReason(props.submitLabel);
  const silentId = useId();
  const ready = title.trim() !== '' && text.trim() !== '';
  const changeTitle = (next: string): void => {
    setTitle(next);
    clear();
    setTitleDraft(next === props.initial.title ? '' : next);
  };
  const changeText = (next: string): void => {
    setText(next);
    clear();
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
      onSubmit={(event) => {
        event.preventDefault();
        if (!ready || busy || silent !== null) return;
        setBusy(true);
        clear();
        void props.onSubmit({ title: title.trim(), text }).then((reason) => {
          setBusy(false);
          if (reason !== null) {
            report(reason);
            return;
          }
          setTitleDraft('');
          setTextDraft('');
          props.onDone();
        });
      }}
    >
      <Stack>
        {props.textFirst === true ? [textField, titleField] : [titleField, textField]}
        <div className="rumo-failure-foot">
          <FormFailure reason={failure?.sentence ?? null} />
          <SilentReason id={silentId} reason={silent} />
          <div className="rumo-failure-actions">
            <Button
              type="submit"
              disabled={!ready || silent !== null}
              aria-describedby={silent === null ? undefined : silentId}
              aria-disabled={busy || undefined}
              leftSection={props.submitIcon}
            >
              {props.submitLabel}
            </Button>
          </div>
        </div>
      </Stack>
    </form>
  );
}

export function ForkDialog(props: {
  readonly taskId: string;
  readonly opened: boolean;
  readonly onClose: () => void;
  readonly onFork: (value: PromptValue) => Promise<string | null>;
}): ReactNode {
  return (
    <Modal opened={props.opened} onClose={props.onClose} title="Fork" centered size="lg">
      <PromptForm
        draftKey={`fork:${props.taskId}`}
        initial={{ title: '', text: '' }}
        titleLabel="Title"
        textLabel="Instructions"
        submitLabel="Fork"
        submitIcon={glyph(GitFork)}
        textFirst
        onSubmit={props.onFork}
        onDone={props.onClose}
      />
    </Modal>
  );
}

export function EditPromptDialog(props: {
  readonly taskId: string;
  readonly opened: boolean;
  readonly initial: PromptValue;
  readonly onClose: () => void;
  readonly onSave: (value: PromptValue) => Promise<string | null>;
}): ReactNode {
  return (
    <Modal opened={props.opened} onClose={props.onClose} title="Edit prompt" centered size="lg">
      <PromptForm
        draftKey={`edit:${props.taskId}`}
        initial={props.initial}
        titleLabel="Title"
        textLabel="Prompt"
        submitLabel="Save"
        submitIcon={glyph(Check)}
        onSubmit={props.onSave}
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
  const [busy, setBusy] = useState(false);
  const { failure, report, clear } = useFailure();
  const silent = useSilentReason('Apply prompt');
  const silentId = useId();
  const close = (): void => {
    clear();
    props.onClose();
  };
  return (
    <Modal
      opened={rewrite !== null}
      onClose={close}
      title="Apply the polished prompt?"
      centered
      size="lg"
    >
      {rewrite === null ? null : (
        <Stack>
          <Text size="sm">
            This replaces the title and prompt of {props.parentTitle}. The old text stays in its
            thread as a note.
          </Text>
          <Text fw={600}>{rewrite.title}</Text>
          <Markdown>{rewrite.prompt}</Markdown>
          <div className="rumo-failure-foot">
            <FormFailure reason={failure?.sentence ?? null} />
            <SilentReason id={silentId} reason={silent} />
            <div className="rumo-failure-actions">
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
            </div>
          </div>
        </Stack>
      )}
    </Modal>
  );
}
