import { useId, type ReactNode } from 'react';

import './new-task.css';

export interface Segment<T extends string> {
  readonly value: T;
  readonly label: string;
  readonly icon: ReactNode;
}

export function Segments<T extends string>(props: {
  readonly label: string;
  readonly value: T;
  readonly options: readonly Segment<T>[];
  readonly grid?: boolean;
  readonly small?: boolean;
  readonly onChange: (value: T) => void;
}): ReactNode {
  const { label, value, options, grid = false, small = false, onChange } = props;
  const name = useId();
  return (
    <div
      className="rumo-segments"
      role="radiogroup"
      aria-label={label}
      data-grid={grid ? '' : undefined}
      data-size={small ? 'sm' : undefined}
    >
      {options.map((option) => (
        <label
          key={option.value}
          className="rumo-segment"
          data-checked={option.value === value ? '' : undefined}
        >
          <input
            type="radio"
            name={name}
            value={option.value}
            checked={option.value === value}
            onChange={() => onChange(option.value)}
          />
          {option.icon}
          {option.label}
        </label>
      ))}
    </div>
  );
}
