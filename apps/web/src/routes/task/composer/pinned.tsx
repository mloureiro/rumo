import { useEffect, useRef, type ReactNode } from 'react';

import { useCompactShell, useViewportInset } from '../../../components/index.js';

const COVERED = '--panel-covered';

export function PinnedPanel(props: {
  readonly label: string;
  readonly children: ReactNode;
  readonly frame?: string;
  readonly floating?: boolean;
  readonly floor?: string | undefined;
}): ReactNode {
  const { bottom, height } = useViewportInset();
  const compact = useCompactShell();
  const floating = props.floating ?? compact;
  const { frame = '.rumo-task-page', floor } = props;
  const panelRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const panel = panelRef.current;
    const page = panel?.closest<HTMLElement>(frame) ?? null;
    if (!floating || panel === null || page === null) return;
    const publish = (): void => page.style.setProperty(COVERED, `${panel.offsetHeight + bottom}px`);
    const observer = new ResizeObserver(publish);
    observer.observe(panel);
    publish();
    return () => {
      observer.disconnect();
      page.style.removeProperty(COVERED);
    };
  }, [bottom, floating, frame]);
  return (
    <section
      ref={panelRef}
      aria-label={props.label}
      data-pinned-panel
      className="rumo-composer"
      style={{
        ...(floating
          ? {
              position: 'sticky',
              bottom: floor === undefined ? bottom : `max(${floor}, ${bottom}px)`,
              zIndex: 20,
            }
          : { marginBottom: bottom }),
        overflow: 'hidden',
        maxHeight: height === null ? '50dvh' : `${Math.floor(height / 2)}px`,
      }}
    >
      {props.children}
    </section>
  );
}
