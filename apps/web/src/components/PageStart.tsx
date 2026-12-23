import { useEffect, useRef, type ReactNode } from 'react';

import { useKeys } from '../keys/index.js';
import { useHasUnsavedEdits } from './leave-guard.js';
import { focusPageStart, PAGE_START_ID } from './page-start.js';

const DIALOG_HOST_ID = 'dialog-host';
const GATED = new Set(['locked', 'setup', 'forget']);

export const dialogPortal = (): { target?: HTMLElement } => {
  const target = document.getElementById(DIALOG_HOST_ID);
  return target === null ? {} : { target };
};

const followsHere = (event: MouseEvent): boolean =>
  !event.defaultPrevented &&
  event.button === 0 &&
  !(event.ctrlKey || event.metaKey || event.shiftKey || event.altKey);

const holdsFocusAbove = (button: Element): boolean =>
  document.activeElement !== button && document.activeElement?.contains(button) === true;

export function PageStart(): ReactNode {
  const status = useKeys().state.status;
  const previous = useRef(status);
  const unsaved = useRef(false);
  unsaved.current = useHasUnsavedEdits();
  useEffect(() => {
    const onClick = (event: MouseEvent): void => {
      const target = event.target instanceof Element ? event.target : null;
      const link = target?.closest<HTMLElement>('a[href^="/"]') ?? null;
      const button = target?.closest('button') ?? null;
      if (link !== null && followsHere(event)) {
        if (unsaved.current) link.focus({ preventScroll: true });
        else focusPageStart();
      }
      // WebKit does not focus a pressed button, so a dialog it opens would return focus to the body.
      else if (button !== null && holdsFocusAbove(button)) button.focus({ preventScroll: true });
    };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, []);
  useEffect(() => {
    if (status === 'unlocked' && GATED.has(previous.current)) focusPageStart();
    previous.current = status;
  }, [status]);
  return (
    <>
      <div id={PAGE_START_ID} tabIndex={-1} />
      <div id={DIALOG_HOST_ID} />
    </>
  );
}
