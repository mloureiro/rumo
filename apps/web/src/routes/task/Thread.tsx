import { Box, Stack, Text } from '@mantine/core';
import { useEffect, useRef, type ReactNode } from 'react';

import { Check, Clock, LockSimple, Stop } from '../../components/icons.js';
import { Markdown } from '../../components/index.js';
import { parseTime } from '../../time/format.js';
import { CollapsedText } from './CollapsedText.js';
import { CopyMarkdown } from './CopyMarkdown.js';
import { PolishCard, type PolishSupport } from './PolishCard.js';
import { showQuestionCard } from './question-card.js';
import { QUESTION_HINT } from './QuestionCards.js';
import { alignNewest, alignStart, isAtEnd, keepAligned, scrollerOf } from './scroll-newest.js';
import { ThreadEvent } from './ThreadEvent.js';
import {
  UNREADABLE_PROMPT,
  describeValue,
  type RelatedTask,
  type ThreadEntry,
} from './task-model.js';
import { momentText } from './task-top-model.js';
import { WhoLine } from './WhoLine.js';

const AUTHOR_LABELS = { user: 'You', agent: 'Agent', system: 'System', server: 'Server' } as const;
const KIND_LABELS = {
  comment: 'Comment',
  question: 'Question',
  answer: 'Answer',
  event: 'Event',
  polish: 'Polish',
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

function Delivery(props: { readonly entry: ThreadEntry; readonly now: number }): ReactNode {
  const { note } = props.entry;
  const mark = (Glyph: typeof Clock, text: string): ReactNode => (
    <span className="rumo-task-delivery">
      <span aria-hidden="true">·</span>
      <Glyph size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
      {text}
    </span>
  );
  if (note.author !== 'user') return null;
  if (note.queued === true) return mark(Clock, 'Queued');
  if (note.pending === true) return mark(Clock, 'Sending…');
  const delivered = parseTime(note.deliveredAt ?? null);
  return delivered === null ? null : mark(Check, `Delivered ${momentText(delivered, props.now)}`);
}

function NoteView(props: {
  readonly entry: ThreadEntry;
  readonly now: number;
  readonly owner: string;
  readonly stops: boolean;
  readonly open: OpenQuestionCard | null;
}): ReactNode {
  const { entry, now, owner, stops, open } = props;
  const { note } = entry;
  const by = note.by ?? undefined;
  const other = note.author === 'user' && by !== undefined && by !== owner ? by : null;
  return (
    <article
      className="rumo-task-message"
      aria-label={`${AUTHOR_LABELS[note.author]} note`}
      data-author={note.author}
      data-kind={note.kind}
      data-open={open === null ? undefined : ''}
    >
      {open?.bare === true ? null : (
        <WhoLine
          author={other ?? AUTHOR_LABELS[note.author]}
          by={by}
          robot={note.author === 'agent'}
          kind={KIND_LABELS[note.kind]}
          createdAt={note.createdAt}
          now={now}
          before={
            stops ? (
              <span className="rumo-task-tag">
                <Stop size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
                Stop &amp; send
              </span>
            ) : null
          }
          after={
            open === null ? (
              <Delivery entry={entry} now={now} />
            ) : (
              <span className="rumo-task-question-hint">· {QUESTION_HINT}</span>
            )
          }
        />
      )}
      {open === null || open.lead === null ? null : (
        <p className="rumo-task-question-lead">{open.lead}</p>
      )}
      {open?.card ?? (
        <div className="rumo-task-said">
          <div className="rumo-task-bubble">
            {entry.body === null ? (
              <p className="rumo-task-quiet">This note could not be read.</p>
            ) : (
              <Markdown>{entry.body}</Markdown>
            )}
            {entry.questions === null ? null : <Questions source={entry.questions} />}
            {entry.answers === null ? null : (
              <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
                {answersText(entry.answers)}
              </Text>
            )}
          </div>
          {entry.body === null || entry.body === '' ? null : (
            <div className="rumo-task-actions">
              <CopyMarkdown
                text={entry.body}
                what={note.author === 'user' ? 'your note' : 'agent note'}
              />
            </div>
          )}
        </div>
      )}
    </article>
  );
}

const PROMPT_LINES_HINT = 'Show full prompt';

function PromptEntry(props: {
  readonly text: string | null;
  readonly collapsible: boolean;
}): ReactNode {
  const { text, collapsible } = props;
  return (
    <article className="rumo-task-prompt" aria-label="Prompt" data-kind="prompt">
      <span className="rumo-overline" data-size="md">
        Prompt
      </span>
      {text === null ? (
        <p>
          <LockSimple size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />{' '}
          <span className="rumo-task-unreadable">{UNREADABLE_PROMPT}</span>
        </p>
      ) : (
        <CollapsedText
          text={text}
          collapsible={collapsible}
          moreLabel={PROMPT_LINES_HINT}
          actions={text === '' ? undefined : <CopyMarkdown text={text} what="prompt" />}
        />
      )}
    </article>
  );
}

export interface OpenQuestionCard {
  readonly noteId: string;
  readonly card: ReactNode;
  readonly bare: boolean;
  readonly lead: string | null;
}

const isEvent = ({ note }: ThreadEntry): boolean =>
  note.kind === 'event' || note.author === 'server' || note.author === 'system';

export function Thread(props: {
  readonly shown: boolean;
  readonly wantedCard: string | null;
  readonly onCardReached: () => void;
  readonly entries: readonly ThreadEntry[];
  readonly followUps: readonly RelatedTask[];
  readonly now: number;
  readonly prompt: string | null;
  readonly stopNoteId: string | null;
  readonly polish?: PolishSupport | null;
  readonly openQuestion?: OpenQuestionCard | null;
  readonly owner: string;
  readonly notices?: ReactNode;
}): ReactNode {
  const { shown, entries, followUps, now, prompt, polish = null } = props;
  const { wantedCard, onCardReached } = props;
  const { openQuestion = null } = props;
  const end = useRef<HTMLDivElement>(null);
  const seen = useRef(0);
  const atEnd = useRef(true);
  const onQuestion = useRef(false);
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
      if (atEnd.current && !onQuestion.current) alignNewest(target);
    });
    observer.observe(box);
    return () => observer.disconnect();
  }, [shown]);
  // Runs before the newest entry is aligned, so that a wanted card keeps its place.
  useEffect(() => {
    if (!shown || wantedCard === null) return;
    const card = showQuestionCard(wantedCard);
    if (card !== null) atEnd.current = isAtEnd(scrollerOf(card));
    onCardReached();
  }, [shown, wantedCard, onCardReached]);
  useEffect(() => {
    const target = end.current;
    if (!shown || target === null) return undefined;
    const before = seen.current;
    seen.current = entries.length;
    if (entries.length <= before || !atEnd.current) return undefined;
    const question =
      before === 0
        ? (target.parentElement?.querySelector<HTMLElement>('.rumo-task-message[data-open]') ??
          null)
        : null;
    if (question !== null) {
      onQuestion.current = true;
      alignStart(question);
      return keepAligned(question, alignStart, () => {
        onQuestion.current = false;
      });
    }
    alignNewest(target);
    return before === 0 ? keepAligned(target, alignNewest) : undefined;
  }, [shown, entries.length]);
  return (
    <Box component="section" aria-label="Thread">
      <div className="rumo-task-thread">
        {props.notices}
        <PromptEntry text={prompt} collapsible={entries.length > 0} />
        {entries.length === 0 ? <p className="rumo-task-quiet">No notes yet.</p> : null}
        {entries.map((entry) =>
          isEvent(entry) ? (
            <ThreadEvent
              key={entry.note.id}
              entry={entry}
              authorLabel={AUTHOR_LABELS[entry.note.author]}
              followUps={followUps}
              owner={props.owner}
              now={now}
            />
          ) : entry.note.kind === 'polish' && polish !== null && entry.body !== null ? (
            <PolishCard key={entry.note.id} entry={entry} polish={polish} now={now} />
          ) : (
            <NoteView
              key={entry.note.id}
              entry={entry}
              now={now}
              owner={props.owner}
              stops={entry.note.id === props.stopNoteId}
              open={entry.note.id === openQuestion?.noteId ? openQuestion : null}
            />
          ),
        )}
        <div ref={end} />
      </div>
    </Box>
  );
}
