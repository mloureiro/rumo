import { useEffect, useRef, useState, type ReactNode } from 'react';

export function EpicNameField(props: {
  readonly name: string;
  readonly busy: boolean;
  readonly onCommit: (name: string) => void;
  readonly onCancel: () => void;
}): ReactNode {
  const [value, setValue] = useState(props.name);
  const field = useRef<HTMLInputElement>(null);
  const settled = useRef(false);
  useEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, []);
  const commit = (): void => {
    if (settled.current) return;
    settled.current = true;
    const trimmed = value.trim();
    if (trimmed === '' || trimmed === props.name) props.onCancel();
    else props.onCommit(trimmed);
  };
  return (
    <form
      className="rumo-epic-rename"
      onSubmit={(event) => {
        event.preventDefault();
        commit();
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        settled.current = true;
        props.onCancel();
      }}
    >
      <input
        ref={field}
        className="rumo-epic-input"
        aria-label="Epic name"
        value={value}
        disabled={props.busy}
        onChange={(event) => setValue(event.currentTarget.value)}
        onBlur={commit}
      />
    </form>
  );
}
