export function describedBy(...ids: readonly (string | null)[]): string | undefined {
  const present = ids.filter((id) => id !== null);
  return present.length === 0 ? undefined : present.join(' ');
}
