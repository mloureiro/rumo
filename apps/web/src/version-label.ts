const UNRELEASED = '0.0.0';
const SHORT_COMMIT = 7;

export const shortCommit = (commit: string): string => commit.slice(0, SHORT_COMMIT);

export const versionLabel = (version: string, commit: string | null): string => {
  if (version !== UNRELEASED) return version;
  return commit === null || commit === ''
    ? 'development build'
    : `development build (${shortCommit(commit)})`;
};
