import { Text } from '@mantine/core';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

import { Robot } from '../../components/icons.js';
import { Markdown } from '../../components/index.js';
import { agoText, parseTime } from '../../time/format.js';
import { CollapsedText } from '../task/CollapsedText.js';
import type { ThreadEntry } from '../task/task-model.js';

const spaced = (text: string): string => text.replace(/\s+/g, ' ').trim();

export function ListMessage(props: {
  readonly entry: ThreadEntry;
  readonly now: number;
  readonly asked: readonly string[];
}): ReactNode {
  const { entry, now, asked } = props;
  const article = useRef<HTMLElement>(null);
  const [repeats, setRepeats] = useState(false);
  const questions = JSON.stringify(asked.map(spaced));
  // Compared as rendered, so that Markdown marks do not make the same words differ.
  useLayoutEffect(() => {
    const said = spaced(article.current?.querySelector('.markdown')?.textContent ?? '');
    const all = JSON.parse(questions) as string[];
    setRepeats(said !== '' && [...all, all.join(' ')].includes(said));
  }, [questions, entry.body]);
  const created = parseTime(entry.note.createdAt);
  return (
    <article ref={article} className="rumo-list-message" aria-label="Agent note" hidden={repeats}>
      <div className="rumo-list-message-head">
        <Robot size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
        <span>
          <strong>Agent</strong> · Comment
          {created === null ? null : ` · ${agoText(created, now)}`}
        </span>
      </div>
      <div className="rumo-list-bubble">
        {entry.body === null ? (
          <Text size="sm" c="dimmed">
            This note could not be read.
          </Text>
        ) : asked.length === 0 ? (
          <Markdown>{entry.body}</Markdown>
        ) : (
          <CollapsedText text={entry.body} collapsible moreLabel="Show full message" reading />
        )}
      </div>
    </article>
  );
}
