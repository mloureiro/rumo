import { useEffect, useRef, type ReactNode } from 'react';

import { useCompactShell, useViewportInset } from '../../../components/index.js';

const COVERED = '--panel-covered';

export function PinnedPanel(props: {
  readonly label: string;
  readonly children: ReactNode;
}): ReactNode {
  const { bottom, height } = useViewportInset();
  const floating = useCompactShell();
  const panelRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const panel = panelRef.current;
    const page = panel?.closest<HTMLElement>('.rumo-task-page') ?? null;
    if (!floating || panel === null || page === null) return;
    const publish = (): void => page.style.setProperty(COVERED, `${panel.offsetHeight + bottom}px`);
    const observer = new ResizeObserver(publish);
    observer.observe(panel);
    publish();
    return () => {
      observer.disconnect();
      page.style.removeProperty(COVERED);
    };
  }, [bottom, floating]);
  return (
    <section
      ref={panelRef}
      aria-label={props.label}
      data-pinned-panel
      className="rumo-composer"
      style={{
        ...(floating ? { position: 'sticky', bottom, zIndex: 20 } : { marginBottom: bottom }),
        overflow: 'hidden',
        maxHeight: height === null ? '50dvh' : `${Math.floor(height / 2)}px`,
      }}
    >
      {props.children}
    </section>
  );
}
