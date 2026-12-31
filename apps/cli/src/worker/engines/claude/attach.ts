export function claudeAttachArguments(
  sessionId: string,
  options: { readonly fork: boolean; readonly desktop: boolean },
): string[] {
  return [
    ...(options.desktop ? ['--desktop'] : []),
    '--resume',
    sessionId,
    ...(options.fork ? ['--fork-session'] : []),
  ];
}
