import { useEffect, useRef, useState, type ReactNode } from 'react';

export function EpicNameField(props: {
  readonly name: string;
  readonly commitOnBlur: boolean;
  readonly onCommit: (name: string, byKey: boolean) => Promise<boolean>;
  readonly onCancel: (byKey: boolean) => void;
}): ReactNode {
  const [value, setValue] = useState(props.name);
  const field = useRef<HTMLInputElement>(null);
  const settled = useRef(false);
  useEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, []);
  const commit = async (byKey: boolean): Promise<void> => {
    if (settled.current) return;
    const trimmed = value.trim();
    if (trimmed === '' || trimmed === props.name) {
      settled.current = true;
      props.onCancel(byKey);
      return;
    }
    settled.current = true;
    const done = await props.onCommit(trimmed, byKey);
    if (!done) {
      settled.current = false;
      field.current?.focus();
    }
  };
  return (
    <form
      className="rumo-epic-rename"
      onSubmit={(event) => {
        event.preventDefault();
        void commit(true);
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        settled.current = true;
        props.onCancel(true);
      }}
    >
      <input
        ref={field}
        className="rumo-epic-input"
        aria-label="Epic name"
        data-autofocus
        value={value}
        onChange={(event) => setValue(event.currentTarget.value)}
        onBlur={props.commitOnBlur ? () => void commit(false) : undefined}
      />
    </form>
  );
}
