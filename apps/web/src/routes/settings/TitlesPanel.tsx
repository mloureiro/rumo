import { Input, TextInput } from '@mantine/core';
import { parseIcon } from '@rumo/contract';
import { useId, useState, type ReactNode } from 'react';

import { iconLabel } from '../../components/icon-label.js';
import { ArrowRight, Smiley } from '../../components/icons.js';
import { IconGlyph } from '../../components/IconGlyph.js';
import { IconPicker } from '../../new-task/IconPicker.js';
import '../../new-task/new-task.css';
import { useRecentIcons } from '../../pages/index.js';
import { notOffered } from '../../servers/index.js';
import { patternProblem } from './link-rules-model.js';
import { RulesPage, type RulesKind } from './RulesPage.js';
import {
  applyTitleRules,
  parseTitleDrafts,
  serializeTitleDrafts,
  titleProblem,
  type TitleRuleDraft,
} from './title-rules-model.js';

export const NO_TITLE_RULES = notOffered('title-rules');
export const NO_OCCURRENCES = 'Rules never apply to schedule occurrences.';

const BLANK: TitleRuleDraft = { pattern: '', ignoreCase: false, title: '', icon: '', labels: '' };

const KIND: RulesKind<TitleRuleDraft> = {
  name: 'titles',
  feature: 'title-rules',
  noun: 'title rules',
  codec: { parse: parseTitleDrafts, serialize: serializeTitleDrafts },
  notOffered: NO_TITLE_RULES,
  lead: 'A title rule sets a title, an icon or labels on a new task whose title matches. It only fills in what the task does not have yet. The new title may use $1 to $9 from the match.',
  emptyTitle: 'There are no title rules.',
  emptyHint: (
    <>
      Add one to give tasks that start the same way the same icon and labels, such as every{' '}
      <code>/review</code> task.
    </>
  ),
  blank: BLANK,
  problem: titleProblem,
  ordered: { nameOf: (rule, index) => rule.pattern || `rule ${index + 1}` },
  isBlank: (rule) =>
    rule.pattern === '' && rule.title === '' && rule.icon === '' && rule.labels === '',
};

function RuleIcon(props: {
  readonly number: number;
  readonly value: string;
  readonly onChange: (icon: string) => void;
}): ReactNode {
  const recentIcons = useRecentIcons();
  return (
    <Input.Wrapper label="Icon" className="rumo-rule-icon-field">
      <div className="rumo-rule-icon">
        <IconPicker
          value={props.value}
          label={`Icon ${props.number}`}
          recent={recentIcons.icons}
          onChange={(icon) => {
            recentIcons.record(icon);
            props.onChange(icon);
          }}
        />
      </div>
    </Input.Wrapper>
  );
}

function TriedIcon(props: { readonly icon: string | null }): ReactNode {
  if (props.icon === null) return 'none';
  if (parseIcon(props.icon).kind !== 'phosphor') return props.icon;
  return (
    <>
      <IconGlyph
        value={props.icon}
        fallback={<Smiley size="1em" weight="bold" aria-hidden="true" />}
      />{' '}
      {iconLabel(props.icon)}
    </>
  );
}

function TryIt(props: { readonly rules: readonly TitleRuleDraft[] }): ReactNode {
  const [sample, setSample] = useState('');
  const field = useId();
  const outcome = sample === '' ? null : applyTitleRules(sample, props.rules);
  return (
    <section className="rumo-rules-try">
      <label htmlFor={field}>Try it</label>
      <TextInput
        id={field}
        className="rumo-rules-try-field"
        placeholder="Type a task title"
        value={sample}
        onChange={(event) => setSample(event.currentTarget.value)}
      />
      {sample === '' ? null : (
        <ArrowRight size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
      )}
      {sample === '' ? null : outcome === null ? (
        <p>No rule matches this title.</p>
      ) : (
        <p role="status">
          Title: {outcome.title ?? 'unchanged'}. Icon: <TriedIcon icon={outcome.icon} />. Labels:{' '}
          {outcome.labels.length === 0 ? 'none' : outcome.labels.join(', ')}.
        </p>
      )}
    </section>
  );
}

export function TitlesPanel(): ReactNode {
  return (
    <RulesPage
      kind={KIND}
      fields={(rule, index, update, problem) => {
        const patternError = problem === null ? null : patternProblem(rule.pattern);
        const number = index + 1;
        return (
          <>
            <TextInput
              label="Pattern"
              aria-label={`Pattern ${number}`}
              classNames={{ input: 'rumo-mono-input' }}
              value={rule.pattern}
              error={patternError}
              onChange={(event) => update({ pattern: event.currentTarget.value })}
            />
            <TextInput
              label="New title"
              aria-label={`New title ${number}`}
              placeholder="Keeps its title"
              value={rule.title}
              error={patternError === null ? problem : null}
              onChange={(event) => update({ title: event.currentTarget.value })}
            />
            <RuleIcon number={number} value={rule.icon} onChange={(icon) => update({ icon })} />
            <TextInput
              className="rumo-rule-labels"
              label="Labels"
              aria-label={`Labels ${number}`}
              placeholder="None"
              value={rule.labels}
              onChange={(event) => update({ labels: event.currentTarget.value })}
            />
          </>
        );
      }}
      extra={(rules) => (
        <>
          <TryIt rules={rules} />
          <p className="rumo-rules-note">{NO_OCCURRENCES}</p>
        </>
      )}
    />
  );
}
