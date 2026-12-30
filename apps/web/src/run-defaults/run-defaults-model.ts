import {
  EFFORTS,
  MODEL_ALIASES,
  type Effort,
  type RouteRequest,
  type RouteResponse,
  type getClientRunDefaultsRoute,
  type setClientRunDefaultsRoute,
} from '@rumo/contract';

import type { PillOption } from '../components/pill-option.js';

export type RunDefaultsAnswer = RouteResponse<typeof getClientRunDefaultsRoute>;
export type RunDefaultsChange = RouteRequest<typeof setClientRunDefaultsRoute>;
export type RunDefaultField = 'model' | 'effort';

export interface RunDefaults {
  readonly model: string | null;
  readonly effort: Effort | null;
}

export const RUN_DEFAULTS_FEATURE = 'run-defaults';
export const CLAUDE_DEFAULT = 'Claude Code default';
export const CLAUDE_DECIDES = 'Claude Code decides';
export const NO_RUN_DEFAULT = '';
export const NONE_CHOICE = '-none';

const NONE: RunDefaults = { model: null, effort: null };

export const projectRunDefaults = (
  answer: RunDefaultsAnswer | undefined,
  projectId: string,
): RunDefaults => answer?.projects.find((entry) => entry.projectId === projectId) ?? NONE;

export function resolveRunDefaults(
  answer: RunDefaultsAnswer | undefined,
  projectId: string | null | undefined,
): RunDefaults {
  const own = projectId ? projectRunDefaults(answer, projectId) : NONE;
  const account = answer?.account ?? NONE;
  return { model: own.model ?? account.model, effort: own.effort ?? account.effort };
}

export const modelLabel = (model: string): string =>
  MODEL_ALIASES.find((alias) => alias.value === model)?.label ?? model;

export function runDefaultsText({ model, effort }: RunDefaults): string | null {
  const parts = [
    ...(model === null ? [] : [modelLabel(model)]),
    ...(effort === null ? [] : [`${effort} effort`]),
  ];
  return parts.length === 0 ? null : parts.join(' · ');
}

const valueLabel = (field: RunDefaultField, value: string): string =>
  field === 'model' ? modelLabel(value) : value;

export const sameAsAccount = (field: RunDefaultField, account: RunDefaults): string => {
  const value = account[field];
  return `Same as account (${value === null ? CLAUDE_DEFAULT : valueLabel(field, value)})`;
};

export function runDefaultOptions(
  field: RunDefaultField,
  noneLabel: string,
  stored: string | null,
): readonly PillOption[] {
  const known =
    field === 'model'
      ? MODEL_ALIASES.map(({ value, label }) => ({ value, label }))
      : EFFORTS.map((effort) => ({ value: effort, label: effort }));
  const unlisted =
    stored === null || known.some((option) => option.value === stored)
      ? []
      : [{ value: stored, label: stored }];
  return [{ value: NO_RUN_DEFAULT, label: noneLabel }, ...known, ...unlisted];
}

function newTaskFirstLabel(field: RunDefaultField, applied: RunDefaults | undefined): string {
  if (applied === undefined) return 'Default';
  const value = applied[field];
  return value === null ? CLAUDE_DEFAULT : `Default (${valueLabel(field, value)})`;
}

export function newTaskRunOptions(
  field: RunDefaultField,
  applied: RunDefaults | undefined,
  chosen: string,
): readonly PillOption[] {
  const value = applied?.[field] ?? null;
  const options = runDefaultOptions(field, newTaskFirstLabel(field, applied), null);
  return value === null && chosen !== NONE_CHOICE
    ? options
    : [...options, { value: NONE_CHOICE, label: CLAUDE_DEFAULT }];
}

export function runDefaultsChange(
  projectId: string | undefined,
  field: RunDefaultField,
  value: string,
): RunDefaultsChange {
  const target = projectId === undefined ? {} : { projectId };
  return field === 'model'
    ? { ...target, model: value === NO_RUN_DEFAULT ? null : value }
    : { ...target, effort: EFFORTS.find((effort) => effort === value) ?? null };
}

export function withRunDefaultsChange(
  answer: RunDefaultsAnswer,
  change: RunDefaultsChange,
): RunDefaultsAnswer {
  const { projectId, ...values } = change;
  const given = Object.fromEntries(
    Object.entries(values).filter(([, value]) => value !== undefined),
  ) as Partial<RunDefaults>;
  if (projectId === undefined) return { ...answer, account: { ...answer.account, ...given } };
  const next = { ...projectRunDefaults(answer, projectId), ...given, projectId };
  const others = answer.projects.filter((entry) => entry.projectId !== projectId);
  return {
    ...answer,
    projects: next.model === null && next.effort === null ? others : [...others, next],
  };
}
