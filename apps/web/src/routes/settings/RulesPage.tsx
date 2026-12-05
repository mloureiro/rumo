import { Button, Checkbox } from '@mantine/core';
import { useState, type ReactNode } from 'react';

import {
  ArrowCounterClockwise,
  CheckCircle,
  FloppyDisk,
  Plus,
  Trash,
} from '../../components/icons.js';
import { ConfirmDialog } from '../../components/index.js';
import type { DocumentName, LoadedDocument } from '../../pages/index.js';
import {
  isReadable,
  useRulesEditor,
  useRulesLoad,
  type RulesCodec,
  type RulesEditor,
  type RulesLoad,
} from './use-rules-document.js';
import { LoadFailed, SettingsNotice, Unavailable } from './settings-parts.js';

export const CONFLICT_TEXT =
  'These rules were changed somewhere else since you opened them. Discard your edits to see the current rules.';
export const SAVE_FAILED_TEXT = 'The rules could not be saved.';

const ICON = 'var(--rumo-icon-md)';

export interface RulesKind<Rule> {
  readonly name: DocumentName;
  readonly feature: string;
  readonly noun: string;
  readonly codec: RulesCodec<Rule>;
  readonly notOffered: string;
  readonly lead: ReactNode;
  readonly emptyTitle: string;
  readonly emptyHint: ReactNode;
  readonly blank: Rule;
  readonly problem: (rule: Rule) => string | null;
  readonly isBlank: (rule: Rule) => boolean;
}

function SaveState(props: {
  readonly editor: RulesEditor<unknown>;
  readonly version: number;
  readonly invalid: number;
}): ReactNode {
  const { editor, version, invalid } = props;
  if (invalid > 0) {
    return (
      <span className="rumo-rules-state" data-tone="danger">
        Fix {invalid} {invalid === 1 ? 'rule' : 'rules'} to save
      </span>
    );
  }
  if (editor.dirty) {
    return (
      <span className="rumo-rules-state">
        Unsaved changes, kept in this browser until you save or discard
      </span>
    );
  }
  if (version === 0) return null;
  return (
    <span className="rumo-rules-state" data-tone="ok">
      <CheckCircle size={ICON} weight="fill" aria-hidden="true" />
      Version {version}, all changes saved
    </span>
  );
}

function RulesFooter<Rule>(props: {
  readonly kind: RulesKind<Rule>;
  readonly editor: RulesEditor<Rule>;
  readonly version: number;
  readonly invalid: number;
  readonly saved: boolean;
}): ReactNode {
  const { kind, editor, version, invalid, saved } = props;
  const [asking, setAsking] = useState(false);
  return (
    <div className="rumo-rules-footer">
      {editor.conflict ? <SettingsNotice tone="danger">{CONFLICT_TEXT}</SettingsNotice> : null}
      {editor.error === null ? null : <SettingsNotice tone="danger">{editor.error}</SettingsNotice>}
      {saved && !editor.dirty ? (
        <SettingsNotice tone="ok">
          Saved. Version {version} applies everywhere you use Rumo.
        </SettingsNotice>
      ) : null}
      <div className="rumo-settings-actions" data-split="">
        <div className="rumo-rules-start">
          <Button
            variant="subtle"
            color="var(--rumo-danger)"
            disabled={!editor.dirty && !editor.conflict}
            leftSection={<ArrowCounterClockwise size={ICON} weight="bold" aria-hidden="true" />}
            onClick={() => setAsking(true)}
          >
            Discard changes
          </Button>
          <SaveState editor={editor as RulesEditor<unknown>} version={version} invalid={invalid} />
        </div>
        <div className="rumo-rules-end">
          <Button
            variant="default"
            leftSection={<Plus size={ICON} weight="bold" aria-hidden="true" />}
            onClick={() => editor.change([...editor.rules, kind.blank])}
          >
            Add rule
          </Button>
          <Button
            variant="default"
            color="var(--rumo-accent-text)"
            loading={editor.saving}
            disabled={!editor.dirty || invalid > 0}
            leftSection={<FloppyDisk size={ICON} weight="bold" aria-hidden="true" />}
            onClick={() => void editor.save()}
          >
            Save rules
          </Button>
        </div>
      </div>
      <ConfirmDialog
        opened={asking}
        title="Discard your changes?"
        onClose={() => setAsking(false)}
        confirmLabel="Discard changes"
        confirmIcon={<ArrowCounterClockwise size={ICON} weight="bold" aria-hidden="true" />}
        onConfirm={() => {
          setAsking(false);
          void editor.discard();
        }}
      >
        Your edits to the {kind.noun} are lost. The saved rules stay as they are.
      </ConfirmDialog>
    </div>
  );
}

function Editor<Rule extends { readonly ignoreCase: boolean }>(props: {
  readonly kind: RulesKind<Rule>;
  readonly load: RulesLoad & { readonly loaded: LoadedDocument };
  readonly saved: boolean;
  readonly onSaved: () => void;
  readonly fields: (
    rule: Rule,
    index: number,
    update: (change: Partial<Rule>) => void,
    problem: string | null,
  ) => ReactNode;
  readonly extra: (rules: readonly Rule[]) => ReactNode;
}): ReactNode {
  const { kind, load } = props;
  const editor = useRulesEditor(kind.name, load, kind.codec, props.onSaved, kind.noun);
  const { rules } = editor;
  const problems = rules.map(kind.problem);
  const invalid = problems.filter((problem) => problem !== null).length;
  const changed = (index: number, rule: Rule): boolean => {
    const original = editor.savedRules[index];
    return (
      original === undefined || kind.codec.serialize([rule]) !== kind.codec.serialize([original])
    );
  };
  const update = (index: number, change: Partial<Rule>): void =>
    editor.change(rules.map((rule, at) => (at === index ? { ...rule, ...change } : rule)));
  return (
    <div className="rumo-settings-block">
      <p className="rumo-settings-note">{kind.lead}</p>
      {rules.length === 0 ? (
        <div className="rumo-settings-empty">
          <p>
            <strong>{kind.emptyTitle}</strong>
          </p>
          <p className="rumo-settings-note">{kind.emptyHint}</p>
        </div>
      ) : null}
      {rules.map((rule, index) => {
        const number = index + 1;
        return (
          <section
            key={index}
            className="rumo-rule"
            aria-label={`Rule ${number}`}
            data-changed={changed(index, rule) ? '' : undefined}
          >
            <div className="rumo-rule-fields">
              {props.fields(
                rule,
                index,
                (change) => update(index, change),
                kind.isBlank(rule) ? null : (problems[index] ?? null),
              )}
            </div>
            <div className="rumo-rule-foot">
              <Checkbox
                label="Ignore case"
                aria-label={`Ignore case ${number}`}
                checked={rule.ignoreCase}
                onChange={(event) =>
                  update(index, { ignoreCase: event.currentTarget.checked } as Partial<Rule>)
                }
              />
              <Button
                variant="subtle"
                color="var(--rumo-danger)"
                aria-label={`Remove rule ${number}`}
                leftSection={<Trash size={ICON} weight="bold" aria-hidden="true" />}
                onClick={() => editor.change(rules.filter((_, at) => at !== index))}
              >
                Remove
              </Button>
            </div>
          </section>
        );
      })}
      <RulesFooter
        kind={kind}
        editor={editor}
        version={load.loaded.version}
        invalid={invalid}
        saved={props.saved}
      />
      {props.extra(rules)}
    </div>
  );
}

export function RulesPage<Rule extends { readonly ignoreCase: boolean }>(props: {
  readonly kind: RulesKind<Rule>;
  readonly fields: (
    rule: Rule,
    index: number,
    update: (change: Partial<Rule>) => void,
    problem: string | null,
  ) => ReactNode;
  readonly extra: (rules: readonly Rule[]) => ReactNode;
}): ReactNode {
  const { kind } = props;
  const load = useRulesLoad(kind.name, kind.feature);
  const [saved, setSaved] = useState(false);
  if (load.page !== null && !load.offered) return <Unavailable>{kind.notOffered}</Unavailable>;
  const failed = `The ${kind.noun} could not be loaded.`;
  if (load.failed || (load.loaded !== undefined && !isReadable(kind.codec, load.loaded.text))) {
    return <LoadFailed onRetry={() => void load.reload()}>{failed}</LoadFailed>;
  }
  if (load.loaded === undefined)
    return <div className="rumo-settings-skeleton" aria-hidden="true" />;
  return (
    <Editor
      key={load.loaded.version}
      kind={kind}
      load={{ ...load, loaded: load.loaded }}
      saved={saved}
      onSaved={() => setSaved(true)}
      fields={props.fields}
      extra={props.extra}
    />
  );
}
