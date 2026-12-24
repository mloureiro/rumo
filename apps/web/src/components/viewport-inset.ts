import { useEffect, useState } from 'react';

interface Inset {
  readonly bottom: number;
  readonly height: number | null;
}

const readInset = (): Inset => {
  const viewport = window.visualViewport as VisualViewport | null | undefined;
  if (viewport === null || viewport === undefined) return { bottom: 0, height: null };
  // iPhone Safari zooms in on a focused field under 16 px, so a keyboard can be open on a zoomed page.
  const unzoomed = viewport.height * viewport.scale;
  if (window.innerHeight - unzoomed <= viewport.scale) return { bottom: 0, height: unzoomed };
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
