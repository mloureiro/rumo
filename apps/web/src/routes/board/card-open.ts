import type { MouseEvent } from 'react';
import { useNavigate } from 'react-router';

const INTERACTIVE = 'a, button, input, select, textarea, [tabindex]';

export function useCardOpen(
  taskId: string,
  onOpen: (() => void) | undefined,
  state?: unknown,
): (event: MouseEvent<HTMLElement>) => void {
  const navigate = useNavigate();
  return (event) => {
    if (onOpen === undefined || event.defaultPrevented) return;
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
      return;
    if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
    const inner = event.target instanceof Element ? event.target.closest(INTERACTIVE) : null;
    if (inner !== null && inner !== event.currentTarget && event.currentTarget.contains(inner)) {
      return;
    }
    onOpen();
    void navigate(`/tasks/${taskId}`, { state });
  };
}
