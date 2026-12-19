const UNRELEASED = '0.0.0';
const SHORT_COMMIT = 7;

export const shortCommit = (commit: string): string => commit.slice(0, SHORT_COMMIT);

const label = (version: string, commit: string | null, wrap: boolean): string => {
  if (version !== UNRELEASED) return version;
  if (commit === null || commit === '') return 'development build';
  return wrap
    ? `development build (${shortCommit(commit)})`
    : `development build ${shortCommit(commit)}`;
};

export const versionLabel = (version: string, commit: string | null): string =>
  label(version, commit, true);

export const inlineVersionLabel = (version: string, commit: string | null): string =>
  label(version, commit, false);
