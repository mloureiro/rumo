import { useState, type ReactNode } from 'react';

import {
  DetailPill,
  Notice,
  SaveMark,
  failureSentence,
  useFailure,
  useSaveMarks,
} from '../../components/index.js';
import { optionLabel, type PillOption } from '../../components/pill-option.js';
import {
  NO_RUN_DEFAULT,
  runDefaultsChange,
  type RunDefaultField,
  type RunDefaultsData,
} from '../../run-defaults/index.js';
import { SettingsRow, SettingsRows } from './settings-parts.js';

const DEFAULT_NOT_SAVED = 'The default could not be saved.';

export interface DefaultRow {
  readonly field: RunDefaultField;
  readonly title: string;
  readonly stored: string | null;
  readonly options: readonly PillOption[];
  readonly meta: string;
}

export function DefaultRows(props: {
  readonly label: string;
  readonly data: RunDefaultsData;
  readonly projectId?: string;
  readonly readOnly?: boolean;
  readonly rows: readonly DefaultRow[];
}): ReactNode {
  const { data, projectId } = props;
  const marks = useSaveMarks();
  const { failure, report, clear } = useFailure();
  const [pending, setPending] = useState<Partial<Record<RunDefaultField, string>>>({});

  const pick = (field: RunDefaultField, value: string): void => {
    clear();
    setPending((current) => ({ ...current, [field]: value }));
    void marks.apply(field, () =>
      data
        .set(runDefaultsChange(projectId, field, value))
        .then(
          () => true,
          (cause: unknown) => {
            report(failureSentence(DEFAULT_NOT_SAVED, cause));
            return null;
          },
        )
        .finally(() =>
          setPending((current) => {
            const rest = { ...current };
            delete rest[field];
            return rest;
          }),
        ),
    );
  };

  return (
    <>
      <SettingsRows label={props.label}>
        {props.rows.map((row) => {
          const value = pending[row.field] ?? row.stored ?? NO_RUN_DEFAULT;
          return (
            <SettingsRow
              key={row.field}
              label={row.title}
              title={row.title}
              meta={[row.meta]}
              end={
                <span className="rumo-default-end">
                  {props.readOnly === true ? (
                    <span className="rumo-default-text">{optionLabel(row.options, value)}</span>
                  ) : (
                    <>
                      <SaveMark marks={marks} name={row.field} />
                      <DetailPill
                        label={row.title}
                        value={value}
                        options={row.options}
                        saving={pending[row.field] !== undefined}
                        onPick={(next) => pick(row.field, next)}
                      />
                    </>
                  )}
                </span>
              }
            />
          );
        })}
      </SettingsRows>
      {failure === null ? null : <Notice tone="danger">{failure.sentence}</Notice>}
    </>
  );
}
