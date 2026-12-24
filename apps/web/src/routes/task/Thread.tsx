import { Box, Button, Group, Stack, Text } from '@mantine/core';
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

import { Markdown } from '../../components/index.js';
import { agoText, parseTime } from '../../time/format.js';
import type { PolishRewrite, PolishState } from './action-model.js';
import { alignNewest, isAtEnd, keepNewestAligned, scrollerOf } from './scroll-newest.js';
import { ThreadEvent } from './ThreadEvent.js';
import { describeValue, type RelatedTask, type ThreadEntry } from './task-model.js';

export interface PolishSupport {
  stateOf(entry: ThreadEntry): PolishState;
  apply(entry: ThreadEntry, rewrite: PolishRewrite): void;
}

const AUTHOR_LABELS = { user: 'You', agent: 'Agent', system: 'System', server: 'Server' } as const;
const KIND_LABELS = {
  comment: null,
  question: 'Question',
  answer: 'Answer',
  event: null,
  polish: 'Polish suggestion',
} as const;

const parseJson = (source: string): unknown => {
  try {
    return JSON.parse(source) as unknown;
  } catch {
    return source;
  }
};

function Questions(props: { readonly source: string }): ReactNode {
  const parsed = parseJson(props.source);
  const list = Array.isArray(parsed) ? parsed : [parsed];
  return (
    <Stack gap={4}>
      {list.map((entry, index) => {
        const body =
          entry !== null && typeof entry === 'object' ? (entry as Record<string, unknown>) : {};
        const question = typeof body.question === 'string' ? body.question : describeValue(entry);
        const options = Array.isArray(body.options) ? body.options : [];
        return (
          <Box key={index}>
            <Text size="sm" fw={600}>
              {typeof body.header === 'string' ? `${body.header}: ` : ''}
              {question}
            </Text>
            {options.length > 0 ? (
              <Box component="ul" m={0} pl="lg">
                {options.map((option: unknown, at) => {
                  const choice =
                    option !== null && typeof option === 'object'
                      ? (option as Record<string, unknown>)
                      : { label: option };
                  return (
                    <li key={at}>
                      <Text size="sm" span>
                        {describeValue(choice.label)}
                        {typeof choice.description === 'string' ? ` — ${choice.description}` : ''}
                      </Text>
                    </li>
                  );
                })}
              </Box>
            ) : null}
          </Box>
        );
      })}
    </Stack>
  );
}

function answersText(source: string): string {
  const parsed = parseJson(source);
  if (!Array.isArray(parsed)) return describeValue(parsed);
  return parsed
    .map((entry: unknown, index) => {
      const body =
        entry !== null && typeof entry === 'object' ? (entry as Record<string, unknown>) : null;
      if (body === null || !Array.isArray(body.picks)) return describeValue(entry);
      const given = [
        body.picks.map(describeValue).join(', '),
        typeof body.other === 'string' ? body.other : '',
      ]
        .filter((part) => part !== '')
        .join('; ');
      return `${index + 1}. ${given === '' ? '(none)' : given}`;
    })
    .join('\n');
}

function deliveryLabel(entry: ThreadEntry): string | null {
  const { note } = entry;
  if (note.author !== 'user') return null;
  if (note.queued === true) return 'Queued';
  if (note.pending === true) return 'Sending';
  if (note.deliveredAt !== undefined) return 'Delivered';
  return null;
}

function PolishBody(props: {
  readonly entry: ThreadEntry;
  readonly polish: PolishSupport;
}): ReactNode {
  const { entry, polish } = props;
  const state = polish.stateOf(entry);
  if (!state.usable) {
    return (
      <Stack gap={4}>
        <Markdown>{entry.body ?? ''}</Markdown>
        <Text size="xs" c="dimmed">
          {state.reason}
        </Text>
      </Stack>
    );
  }
  return (
    <Stack gap="xs">
      <Text size="sm" fw={600}>
        {state.rewrite.title}
      </Text>
      <Markdown>{state.rewrite.prompt}</Markdown>
      <Group>
        <Button size="xs" variant="default" onClick={() => polish.apply(entry, state.rewrite)}>
          Apply polished prompt
        </Button>
      </Group>
    </Stack>
  );
}

function NoteView(props: {
  readonly entry: ThreadEntry;
  readonly now: number;
  readonly polish: PolishSupport | null;
  readonly card: ReactNode;
}): ReactNode {
  const { entry, now, polish, card } = props;
  const { note } = entry;
  const kind = KIND_LABELS[note.kind];
  const delivery = deliveryLabel(entry);
  const created = parseTime(note.createdAt);
  return (
    <article
      className="rumo-task-note-entry"
      aria-label={`${AUTHOR_LABELS[note.author]} note`}
      data-author={note.author}
      data-kind={note.kind}
    >
      <div className="rumo-task-entry-head">
        <span className="rumo-task-entry-author">{note.by ?? AUTHOR_LABELS[note.author]}</span>
        {kind === null ? null : <span className="rumo-task-badge">{kind}</span>}
        {delivery === null ? null : <span className="rumo-task-badge">{delivery}</span>}
        {created === null ? null : (
          <span className="rumo-task-entry-time">{agoText(created, now)}</span>
        )}
      </div>
      {card ?? (
        <>
          {entry.body === null ? (
            <Text size="sm" c="dimmed">
              This note could not be read.
            </Text>
          ) : note.kind === 'polish' && polish !== null ? (
            <PolishBody entry={entry} polish={polish} />
          ) : (
            <Markdown>{entry.body}</Markdown>
          )}
          {entry.questions === null ? null : <Questions source={entry.questions} />}
        </>
      )}
      {entry.answers === null ? null : (
        <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
          {answersText(entry.answers)}
        </Text>
      )}
    </article>
  );
}

const PROMPT_LINES_HINT = 'Show full prompt';

function PromptEntry(props: {
  readonly author: string;
  readonly text: string;
  readonly at: number | null;
  readonly now: number;
  readonly collapsible: boolean;
}): ReactNode {
  const { author, text, at, now, collapsible } = props;
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  const body = useRef<HTMLDivElement>(null);
  const [cut, setCut] = useState(false);
  const collapsed = collapsible && !open;
  useLayoutEffect(() => {
    const element = body.current;
    if (!collapsed || element === null) return undefined;
    const measure = (): void => setCut(element.scrollHeight > element.clientHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [collapsed, text]);
  return (
    <article className="rumo-task-note-entry" aria-label="Prompt" data-kind="prompt">
      <div className="rumo-task-entry-head">
        <span className="rumo-task-entry-author">{author}</span>
        <span className="rumo-task-entry-time">
          Prompt{at === null ? '' : `, ${agoText(at, now)}`}
        </span>
      </div>
      <div
        ref={body}
        id={bodyId}
        className="rumo-task-prompt-body"
        data-collapsed={collapsed ? '' : undefined}
        data-cut={collapsed && cut ? '' : undefined}
      >
        <Markdown>{text}</Markdown>
      </div>
      {collapsible && (cut || open) ? (
        <button
          type="button"
          className="rumo-task-text-action"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setOpen((current) => !current)}
        >
          {open ? 'Show less' : PROMPT_LINES_HINT}
        </button>
      ) : null}
    </article>
  );
}

export function Thread(props: {
  readonly shown: boolean;
  readonly wantedCard: string | null;
  readonly onCardReached: () => void;
  readonly entries: readonly ThreadEntry[];
  readonly followUps: readonly RelatedTask[];
  readonly now: number;
  readonly prompt: {
    readonly author: string;
    readonly text: string;
    readonly at: number | null;
  } | null;
  readonly polish?: PolishSupport | null;
  readonly openQuestion?: { readonly noteId: string; readonly card: ReactNode } | null;
  readonly owner: string;
  readonly notices?: ReactNode;
}): ReactNode {
  const { shown, entries, followUps, now, prompt, polish = null } = props;
  const { wantedCard, onCardReached } = props;
  const { openQuestion = null } = props;
  const end = useRef<HTMLDivElement>(null);
  const seen = useRef(0);
  const atEnd = useRef(true);
  useEffect(() => {
    const remember = (event: Event): void => {
      const target = end.current;
      if (target === null || target.closest('[hidden]') !== null) return;
      const scroller = scrollerOf(target);
      const source = event.target instanceof Element ? event.target : document.documentElement;
      if (source === scroller) atEnd.current = isAtEnd(scroller);
    };
    const options = { capture: true, passive: true };
    document.addEventListener('scroll', remember, options);
    return () => document.removeEventListener('scroll', remember, options);
  }, []);
  useEffect(() => {
    const target = end.current;
    const box = target?.closest('.rumo-task-main')?.querySelector('[data-pinned-panel]');
    if (!shown || target === null || box === null || box === undefined) return undefined;
    const observer = new ResizeObserver(() => {
      if (atEnd.current) alignNewest(target);
    });
    observer.observe(box);
    return () => observer.disconnect();
  }, [shown]);
  // Runs before the newest entry is aligned, so that a wanted card keeps its place.
  useEffect(() => {
    if (!shown || wantedCard === null) return;
    const card = document.getElementById(wantedCard);
    if (card !== null) {
      card.scrollIntoView({ block: 'nearest' });
      card.querySelector<HTMLElement>('input, textarea')?.focus({ preventScroll: true });
      atEnd.current = isAtEnd(scrollerOf(card));
    }
    onCardReached();
  }, [shown, wantedCard, onCardReached]);
  useEffect(() => {
    const target = end.current;
    if (!shown || target === null) return undefined;
    const before = seen.current;
    seen.current = entries.length;
    if (entries.length <= before || !atEnd.current) return undefined;
    alignNewest(target);
    return before === 0 ? keepNewestAligned(target) : undefined;
  }, [shown, entries.length]);
  return (
    <Box component="section" aria-label="Thread">
      <Stack gap="xs">
        {props.notices}
        {prompt === null ? null : (
          <PromptEntry
            author={prompt.author}
            text={prompt.text}
            at={prompt.at}
            now={now}
            collapsible={entries.length > 0}
          />
        )}
        {entries.length === 0 ? (
          <Text size="sm" c="dimmed">
            No notes yet.
          </Text>
        ) : null}
        {entries.map((entry) =>
          entry.note.kind === 'event' ? (
            <ThreadEvent
              key={entry.note.id}
              entry={entry}
              authorLabel={AUTHOR_LABELS[entry.note.author]}
              followUps={followUps}
              owner={props.owner}
              now={now}
            />
          ) : (
            <NoteView
              key={entry.note.id}
              entry={entry}
              now={now}
              polish={polish}
              card={entry.note.id === openQuestion?.noteId ? openQuestion.card : null}
            />
          ),
        )}
        <div ref={end} />
      </Stack>
    </Box>
  );
}
