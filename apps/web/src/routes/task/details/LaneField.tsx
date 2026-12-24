import { useState, type ReactNode } from 'react';

export function LaneField(props: {
  readonly value: string | null;
  readonly disabled: boolean;
  readonly onCommit: (lane: string | null) => void;
}): ReactNode {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = (): void => {
    if (draft === null) return;
    const lane = draft.trim() === '' ? null : draft.trim();
    setDraft(null);
    if (lane !== props.value) props.onCommit(lane);
  };
  return (
    <input
      className="rumo-task-input"
      aria-label="Lane"
      value={draft ?? props.value ?? ''}
      disabled={props.disabled}
      placeholder="Any lane"
      onChange={(event) => setDraft(event.currentTarget.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') commit();
      }}
    />
  );
}
