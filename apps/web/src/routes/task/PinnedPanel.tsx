import { Paper } from '@mantine/core';
import { useEffect, useRef, type ReactNode } from 'react';

import { useCompactShell, useViewportInset } from '../../components/index.js';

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
    <Paper
      ref={panelRef}
      component="section"
      aria-label={props.label}
      withBorder
      p="sm"
      data-pinned-panel
      className="rumo-task-panel"
      style={{
        ...(floating ? { position: 'sticky', bottom, zIndex: 20 } : { marginBottom: bottom }),
        display: 'flex',
        flexDirection: 'column',
        gap: 'var(--mantine-spacing-xs)',
        maxHeight: height === null ? '50dvh' : `${Math.floor(height / 2)}px`,
        overflow: 'hidden',
      }}
    >
      {props.children}
    </Paper>
  );
}

export function PanelBody(props: { readonly children: ReactNode }): ReactNode {
  return (
    <div className="rumo-task-panel-body" data-panel-body>
      {props.children}
    </div>
  );
}

export function PanelFoot(props: { readonly children: ReactNode }): ReactNode {
  return (
    <div className="rumo-task-panel-foot" data-panel-foot>
      {props.children}
    </div>
  );
}
