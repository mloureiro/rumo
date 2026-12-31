export const DEFAULT_ENGINE = 'claude';
export const MAX_ENGINES = 32;

export const effectiveEngine = (value: string | null | undefined): string =>
  value ?? DEFAULT_ENGINE;

export const sameEngine = (a: string | null | undefined, b: string | null | undefined): boolean =>
  effectiveEngine(a) === effectiveEngine(b);

export const runsClaudeCode = (value: string | null | undefined): boolean =>
  effectiveEngine(value).split(':')[0] === DEFAULT_ENGINE;
