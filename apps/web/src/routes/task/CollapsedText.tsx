import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

import { Markdown } from '../../components/index.js';
import { holdFocusInside } from './clipped-focus.js';

export function CollapsedText(props: {
  readonly text: string;
  readonly collapsible: boolean;
  readonly moreLabel: string;
  readonly reading?: boolean;
  readonly actions?: ReactNode;
}): ReactNode {
  const { text, collapsible, actions } = props;
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  const body = useRef<HTMLDivElement>(null);
  const [cut, setCut] = useState(false);
  const collapsed = collapsible && !open;
  useLayoutEffect(() => {
    const element = body.current;
    if (!collapsed || element === null) return undefined;
    let restore = (): void => undefined;
    const measure = (): void => {
      const isCut = element.scrollHeight > element.clientHeight;
      setCut(isCut);
      restore();
      if (isCut) restore = holdFocusInside(element);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    if (element.firstElementChild !== null) observer.observe(element.firstElementChild);
    return () => {
      observer.disconnect();
      restore();
    };
  }, [collapsed, text]);
  const toggle =
    collapsible && (cut || open) ? (
      <button
        type="button"
        className="rumo-task-text-action"
        data-reading={props.reading === true ? '' : undefined}
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => setOpen((current) => !current)}
      >
        {open ? 'Show less' : props.moreLabel}
      </button>
    ) : null;
  return (
    <>
      <div
        ref={body}
        id={bodyId}
        className="rumo-task-prompt-body"
        data-collapsed={collapsed ? '' : undefined}
        data-cut={collapsed && cut ? '' : undefined}
      >
        <Markdown>{text}</Markdown>
      </div>
      {actions === undefined ? (
        toggle
      ) : (
        <div className="rumo-task-actions">
          {toggle}
          {actions}
        </div>
      )}
    </>
  );
}
