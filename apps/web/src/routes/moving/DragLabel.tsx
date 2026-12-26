import { useLayoutEffect, useRef, type ReactNode } from 'react';

import type { LabelText } from './move-words.js';
import './moving.css';

export const LABEL_MARGIN_PX = 8;

function stayInside(label: HTMLElement): void {
  const shifted = Number.parseFloat(label.style.translate) || 0;
  const { left, right } = label.getBoundingClientRect();
  const limit = document.documentElement.clientWidth - LABEL_MARGIN_PX;
  const shift = Math.max(
    Math.min(0, limit - (right - shifted)),
    LABEL_MARGIN_PX - (left - shifted),
  );
  label.style.translate = `${shift}px`;
}

export function DragLabel(props: { readonly label: LabelText | null }): ReactNode {
  const { label } = props;
  const element = useRef<HTMLDivElement>(null);
  const shown = label !== null;
  useLayoutEffect(() => {
    if (!shown) return undefined;
    let frame = 0;
    // The card is moved by the drag library, which reports no event after it has done so.
    const follow = (): void => {
      if (element.current !== null) stayInside(element.current);
      frame = requestAnimationFrame(follow);
    };
    follow();
    return () => cancelAnimationFrame(frame);
  }, [shown]);
  useLayoutEffect(() => {
    if (element.current !== null) stayInside(element.current);
  }, [label]);
  if (label === null) return null;
  return (
    <div ref={element} className="rumo-drag-label" data-tone={label.tone}>
      {label.lines.map((line) => (
        <span key={line}>{line}</span>
      ))}
    </div>
  );
}
