import { Textarea, TextInput } from '@mantine/core';
import { useId, useState, type ReactNode } from 'react';

import { linkTargets, parseLinkRules } from '../../components/index.js';
import { notOffered } from '../../servers/index.js';
import {
  linkProblem,
  parseLinkDrafts,
  patternProblem,
  serializeLinkDrafts,
  type LinkRuleDraft,
} from './link-rules-model.js';
import { RulesPage, type RulesKind } from './RulesPage.js';

export const NO_LINK_RULES = notOffered('link-rules');

const BLANK: LinkRuleDraft = { pattern: '', url: '', ignoreCase: false };

const KIND: RulesKind<LinkRuleDraft> = {
  name: 'links',
  feature: 'link-rules',
  noun: 'link rules',
  codec: { parse: parseLinkDrafts, serialize: serializeLinkDrafts },
  notOffered: NO_LINK_RULES,
  lead: 'A link rule turns text such as a ticket number into a link wherever a task’s text is shown. The pattern is a regular expression. The URL may use $1 to $9, $<name> and $& from the match.',
  emptyTitle: 'There are no link rules.',
  emptyHint: (
    <>
      Add one to turn text such as <code>sc-72195</code> into a link to its story: pattern{' '}
      <code>sc-(\d+)</code>, URL <code>https://app.shortcut.com/acme/story/$1</code>.
    </>
  ),
  blank: BLANK,
  problem: linkProblem,
  isBlank: (rule) => rule.pattern === '' && rule.url === '',
};

function TryIt(props: { readonly rules: readonly LinkRuleDraft[] }): ReactNode {
  const [sample, setSample] = useState('');
  const field = useId();
  const valid = parseLinkRules(serializeLinkDrafts(props.rules));
  const targets = sample === '' ? [] : linkTargets(sample, valid);
  return (
    <section className="rumo-rules-try">
      <label htmlFor={field}>Try it</label>
      <Textarea
        id={field}
        className="rumo-rules-try-field"
        placeholder="Text as a task would show it"
        autosize
        minRows={1}
        value={sample}
        onChange={(event) => setSample(event.currentTarget.value)}
      />
      {sample === '' ? null : targets.length === 0 ? (
        <p>No rule matches this text.</p>
      ) : (
        <ul className="rumo-try-matches" aria-label="Matches">
          {targets.map((target, index) => (
            <li key={`${target.text}-${index}`}>
              {target.text} → {target.url}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function LinksPanel(): ReactNode {
  return (
    <RulesPage
      kind={KIND}
      fields={(rule, index, update, problem) => {
        const patternError = problem === null ? null : patternProblem(rule.pattern);
        return (
          <>
            <TextInput
              label="Pattern"
              aria-label={`Pattern ${index + 1}`}
              classNames={{ input: 'rumo-mono-input' }}
              value={rule.pattern}
              error={patternError}
              onChange={(event) => update({ pattern: event.currentTarget.value })}
            />
            <TextInput
              label="URL"
              aria-label={`URL ${index + 1}`}
              classNames={{ input: 'rumo-mono-input' }}
              value={rule.url}
              error={patternError === null ? problem : null}
              onChange={(event) => update({ url: event.currentTarget.value })}
            />
          </>
        );
      }}
      extra={(rules) => <TryIt rules={rules} />}
    />
  );
}
