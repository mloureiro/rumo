import { useEffect, useState } from 'react';

interface Inset {
  readonly bottom: number;
  readonly height: number | null;
}

const UNZOOMED_SCALE_LIMIT = 1.01;

const readInset = (): Inset => {
  const viewport = window.visualViewport as VisualViewport | null | undefined;
  if (viewport === null || viewport === undefined || viewport.scale > UNZOOMED_SCALE_LIMIT) {
    return { bottom: 0, height: null };
  }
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
