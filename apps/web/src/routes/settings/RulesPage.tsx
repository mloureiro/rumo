import { ActionIcon, Button, Switch } from '@mantine/core';
import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react';

import { ArrowCounterClockwise, Plus, Trash } from '../../components/icons.js';
import {
  ConfirmDialog,
  LoadFailed,
  LoadingShape,
  Notice,
  SilentReason,
  useSilentReason,
} from '../../components/index.js';
import type { DocumentName, LoadedDocument } from '../../pages/index.js';
import {
  isReadable,
  useRulesEditor,
  useRulesLoad,
  type RulesCodec,
  type RulesEditor,
  type RulesLoad,
} from './use-rules-document.js';
import { OrderedRules, type RuleOrder } from './OrderedRules.js';
import { Unavailable } from './settings-parts.js';

export const SAVE_FAILED_TEXT = 'The rules could not be saved.';
export const NOTHING_TO_SAVE = 'No changes to save.';
export const NOTHING_TO_DISCARD = 'No changes to discard.';
export const ORDER_LEAD = 'The first rule that matches wins. Drag a rule to change the order.';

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
  readonly ordered?: { readonly nameOf: (rule: Rule, index: number) => string };
}

function SaveState(props: {
  readonly editor: RulesEditor<unknown>;
  readonly invalid: number;
}): ReactNode {
  const { editor, invalid } = props;
  if (editor.conflict) return null;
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
  return <span className="rumo-reason">{NOTHING_TO_SAVE}</span>;
}

function RulesFooter<Rule>(props: {
  readonly kind: RulesKind<Rule>;
  readonly editor: RulesEditor<Rule>;
  readonly version: number;
  readonly invalid: number;
  readonly saved: boolean;
  readonly focusSaved: RefObject<boolean>;
}): ReactNode {
  const { kind, editor, version, invalid, saved, focusSaved } = props;
  const [asking, setAsking] = useState(false);
  const savedNotice = useRef<HTMLDivElement>(null);
  const saveButton = useRef<HTMLButtonElement>(null);
  const shown = saved && !editor.dirty;
  const nothingToDiscard = !editor.dirty && !editor.conflict;
  const silent = useSilentReason('Save rules');
  const silentId = useId();
  const conflictId = useId();
  useEffect(() => {
    if (!shown || !focusSaved.current) return;
    focusSaved.current = false;
    const focus = document.activeElement;
    if (focus === null || focus === document.body) savedNotice.current?.focus();
  }, [shown, focusSaved]);
  return (
    <div className="rumo-rules-footer">
      {editor.error === null ? null : (
        <Notice tone={editor.conflict ? 'warn' : 'danger'}>
          <span id={conflictId}>{editor.error}</span>
        </Notice>
      )}
      {shown ? (
        <div ref={savedNotice} tabIndex={-1}>
          <Notice tone="ok">Saved. Version {version} applies everywhere you use Rumo.</Notice>
        </div>
      ) : null}
      <SilentReason id={silentId} reason={silent} />
      <div className="rumo-rules-actions">
        <div className="rumo-with-reason">
          <Button
            variant="subtle"
            color="var(--rumo-danger)"
            size="xs"
            disabled={nothingToDiscard}
            onClick={() => setAsking(true)}
          >
            Discard changes
          </Button>
          {nothingToDiscard ? <span className="rumo-reason">{NOTHING_TO_DISCARD}</span> : null}
        </div>
        <div className="rumo-rules-end">
          <Button
            variant="default"
            size="xs"
            leftSection={<Plus size={ICON} weight="bold" aria-hidden="true" />}
            onClick={() => editor.change([...editor.rules, kind.blank])}
          >
            Add rule
          </Button>
          <div className="rumo-with-reason" data-end="">
            <Button
              ref={saveButton}
              variant="default"
              className="rumo-button-accent"
              size="xs"
              loading={editor.saving}
              disabled={!editor.dirty || editor.conflict || invalid > 0 || silent !== null}
              aria-describedby={
                editor.conflict ? conflictId : silent === null ? undefined : silentId
              }
              onClick={() => {
                focusSaved.current = document.activeElement === saveButton.current;
                void editor.save();
              }}
            >
              Save rules
            </Button>
            <SaveState editor={editor as RulesEditor<unknown>} invalid={invalid} />
          </div>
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
  readonly focusSaved: RefObject<boolean>;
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
  const card = (rule: Rule, index: number, order: RuleOrder | null): ReactNode => {
    const number = index + 1;
    return (
      <section
        key={index}
        ref={order?.rowRef}
        className="rumo-rule"
        aria-label={`Rule ${number}`}
        data-changed={changed(index, rule) ? '' : undefined}
        data-ordered={order === null ? undefined : ''}
        data-dragging={order?.dragging === true ? '' : undefined}
        data-landing={order?.landing ?? undefined}
      >
        {order?.grip}
        {props.fields(
          rule,
          index,
          (change) => update(index, change),
          kind.isBlank(rule) ? null : (problems[index] ?? null),
        )}
        <Switch
          className="rumo-rule-case"
          label="Ignore case"
          labelPosition={order === null ? 'right' : 'left'}
          aria-label={`Ignore case ${number}`}
          checked={rule.ignoreCase}
          onChange={(event) =>
            update(index, { ignoreCase: event.currentTarget.checked } as Partial<Rule>)
          }
        />
        <div className="rumo-rule-actions">
          <ActionIcon
            variant="subtle"
            color="var(--rumo-text)"
            aria-label={`Remove rule ${number}`}
            onClick={() => editor.change(rules.filter((_, at) => at !== index))}
          >
            <Trash size={ICON} weight="bold" aria-hidden="true" />
          </ActionIcon>
          {order?.menu}
        </div>
      </section>
    );
  };
  return (
    <div className="rumo-settings-block">
      <div className="rumo-settings-sheet">
        <div className="rumo-rules-head">
          <div>
            <p>{kind.lead}</p>
            {kind.ordered === undefined ? null : <p>{ORDER_LEAD}</p>}
          </div>
          {load.loaded.version === 0 ? null : (
            <span className="rumo-settings-tag">Version {load.loaded.version}</span>
          )}
        </div>
        {rules.length === 0 ? (
          <div className="rumo-settings-sheet-body">
            <div className="rumo-settings-empty">
              <p>
                <strong>{kind.emptyTitle}</strong>
              </p>
              <p className="rumo-settings-note">{kind.emptyHint}</p>
            </div>
          </div>
        ) : null}
        {kind.ordered === undefined ? (
          rules.map((rule, index) => card(rule, index, null))
        ) : (
          <OrderedRules rules={rules} nameOf={kind.ordered.nameOf} onReorder={editor.change}>
            {card}
          </OrderedRules>
        )}
        {props.extra(rules)}
        <div className="rumo-settings-sheet-body">
          <RulesFooter
            kind={kind}
            editor={editor}
            version={load.loaded.version}
            invalid={invalid}
            saved={props.saved}
            focusSaved={props.focusSaved}
          />
        </div>
      </div>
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
  const focusSaved = useRef(false);
  if (load.page !== null && !load.offered) return <Unavailable>{kind.notOffered}</Unavailable>;
  const failed = `The ${kind.noun} could not be loaded.`;
  const lost = load.failed && load.loaded === undefined;
  if (lost || (load.loaded !== undefined && !isReadable(kind.codec, load.loaded.text))) {
    return <LoadFailed onRetry={() => load.reload()}>{failed}</LoadFailed>;
  }
  if (load.loaded === undefined) return <LoadingShape shape="card" />;
  return (
    <Editor
      key={load.loaded.version}
      kind={kind}
      load={{ ...load, loaded: load.loaded }}
      saved={saved}
      focusSaved={focusSaved}
      onSaved={() => setSaved(true)}
      fields={props.fields}
      extra={props.extra}
    />
  );
}
