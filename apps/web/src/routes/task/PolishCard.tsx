import { Button } from '@mantine/core';
import { Fragment, type ReactNode } from 'react';
import { Link } from 'react-router';

import { Check, Sparkle } from '../../components/icons.js';
import { EntityGlyph } from '../../components/IconGlyph.js';
import { Markdown, StatusBadge } from '../../components/index.js';
import { parsePolish, type PolishRewrite, type PolishState } from './action-model.js';
import type { RelatedTask, ThreadEntry } from './task-model.js';
import { WhoLine } from './WhoLine.js';

export interface PolishSupport {
  readonly parent: RelatedTask | null;
  readonly parentPrompt: string | null;
  stateOf(entry: ThreadEntry): PolishState;
  apply(entry: ThreadEntry, rewrite: PolishRewrite): void;
}

function Diff(props: {
  readonly rewrite: PolishRewrite;
  readonly oldTitle: string | null;
  readonly oldPrompt: string | null;
}): ReactNode {
  const { rewrite, oldTitle, oldPrompt } = props;
  const rows = [
    { name: 'Title', old: oldTitle, next: <p>{rewrite.title}</p> },
    { name: 'Prompt', old: oldPrompt, next: <Markdown>{rewrite.prompt}</Markdown> },
  ];
  return (
    <dl className="rumo-task-polish-diff">
      {rows.map(({ name, old, next }) => (
        <Fragment key={name}>
          <dt>{name}</dt>
          <dd>
            {old === null ? null : <del>{old}</del>}
            {next}
          </dd>
        </Fragment>
      ))}
    </dl>
  );
}

export function PolishCard(props: {
  readonly entry: ThreadEntry;
  readonly polish: PolishSupport;
  readonly now: number;
}): ReactNode {
  const { entry, polish, now } = props;
  const { parent } = polish;
  const state = polish.stateOf(entry);
  const rewrite = parsePolish(entry.body);
  const ofParent = parent !== null && rewrite?.target === parent.id;
  return (
    <article
      className="rumo-task-polish"
      aria-label="Agent note"
      data-author={entry.note.author}
      data-kind="polish"
    >
      <div className="rumo-task-polish-head">
        <span className="rumo-overline">
          <Sparkle size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
          Polish suggestion
        </span>
        <span className="rumo-task-polish-version">Version</span>
        <WhoLine
          author="Agent"
          by={entry.note.by ?? undefined}
          robot={false}
          createdAt={entry.note.createdAt}
          now={now}
        />
      </div>
      {ofParent ? (
        <p className="rumo-task-polish-what">A clearer title and prompt for the parent task.</p>
      ) : null}
      {ofParent ? (
        <p className="rumo-task-polish-for">
          For{' '}
          <Link className="rumo-task-plain-link" to={`/tasks/${parent.id}`}>
            <EntityGlyph value={parent.icon} />
            {parent.title}
          </Link>
          <StatusBadge status={parent.closed ? 'closed' : parent.status} />
        </p>
      ) : null}
      {rewrite === null ? (
        <Markdown>{entry.body ?? ''}</Markdown>
      ) : (
        <Diff
          rewrite={rewrite}
          oldTitle={ofParent && state.usable ? parent.title : null}
          oldPrompt={ofParent && state.usable ? polish.parentPrompt : null}
        />
      )}
      {state.usable ? (
        <Button
          variant="default"
          leftSection={<Check size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
          onClick={() => polish.apply(entry, state.rewrite)}
        >
          Apply polished prompt
        </Button>
      ) : (
        <p className="rumo-task-quiet">{state.reason}</p>
      )}
    </article>
  );
}
