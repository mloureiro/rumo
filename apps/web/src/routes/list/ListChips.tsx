import { useEffect, useRef, type ReactNode } from 'react';

import { LIST_KEYS, type ListKey } from './list-filter.js';
import { GROUP_WORDS } from './list-words.js';
import './list.css';

export function ListChips(props: {
  readonly filter: readonly ListKey[];
  readonly counts: Readonly<Partial<Record<ListKey, number>>>;
  readonly onToggle: (key: ListKey) => void;
  readonly onClear: () => void;
}): ReactNode {
  const { filter, counts, onToggle, onClear } = props;
  const row = useRef<HTMLDivElement>(null);
  const first = filter[0];
  const widths = Object.values(counts).join();
  useEffect(() => {
    if (first === undefined) return;
    const chips = row.current;
    const chip = chips?.querySelector<HTMLElement>(`[data-chip='${first}']`);
    if (!chips || !chip) return;
    const shown = chips.getBoundingClientRect();
    const box = chip.getBoundingClientRect();
    if (box.left < shown.left) chips.scrollLeft -= Math.ceil(shown.left - box.left);
    else if (box.right > shown.right) chips.scrollLeft += Math.ceil(box.right - shown.right);
  }, [first, widths]);
  return (
    <div className="rumo-list-chips" role="group" aria-label="Filters" ref={row}>
      <button
        type="button"
        className="rumo-list-chip"
        aria-pressed={filter.length === 0}
        onClick={onClear}
      >
        All
      </button>
      {LIST_KEYS.map((key) => {
        const { chip, icon: Glyph, weight } = GROUP_WORDS[key];
        const count = counts[key] ?? 0;
        return (
          <button
            key={key}
            type="button"
            className="rumo-list-chip"
            data-chip={key}
            data-tone={key}
            aria-pressed={filter.includes(key)}
            onClick={() => onToggle(key)}
          >
            <Glyph size="var(--rumo-icon-sm)" weight={weight} aria-hidden="true" />
            {chip}
            {count === 0 ? null : <span className="rumo-list-chip-count">{count}</span>}
          </button>
        );
      })}
    </div>
  );
}
