import { Paper } from '@mantine/core';
import { useEffect, useRef, useState, type ReactNode } from 'react';

import { useCompactShell } from '../../components/index.js';

const COVERED = '--panel-covered';

interface Inset {
  readonly bottom: number;
  readonly height: number | null;
}

const readInset = (): Inset => {
  const viewport = window.visualViewport as VisualViewport | null | undefined;
  if (viewport === null || viewport === undefined) return { bottom: 0, height: null };
  return {
    bottom: Math.max(0, Math.round(window.innerHeight - viewport.offsetTop - viewport.height)),
    height: viewport.height,
  };
};

export function useViewportInset(): Inset {
  const [inset, setInset] = useState<Inset>(readInset);
  useEffect(() => {
    const update = (): void => setInset(readInset());
    const viewport = window.visualViewport as VisualViewport | null | undefined;
    viewport?.addEventListener('resize', update);
    viewport?.addEventListener('scroll', update);
    window.addEventListener('resize', update);
    update();
    return () => {
      viewport?.removeEventListener('resize', update);
      viewport?.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, []);
  return inset;
}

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
