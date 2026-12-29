import { useEffect, useState, type RefObject } from 'react';

const ANYWHERE = '100000px';

export function useNameAlone(
  head: RefObject<HTMLElement | null>,
  body: RefObject<HTMLElement | null>,
  active: boolean,
): boolean {
  const [alone, setAlone] = useState(false);
  useEffect(() => {
    const name = head.current;
    const box = body.current;
    const scroller = name?.closest('main') ?? null;
    if (!active || name === null || box === null || scroller === null) return;
    let passing: IntersectionObserver | null = null;
    const watch = (): void => {
      passing?.disconnect();
      const corners = parseFloat(getComputedStyle(box).borderBottomLeftRadius) || 0;
      passing = new IntersectionObserver(
        (entries) => setAlone(entries.at(-1)?.isIntersecting === false),
        {
          root: scroller,
          rootMargin: `${-(name.offsetHeight + corners)}px ${ANYWHERE} ${ANYWHERE} ${ANYWHERE}`,
        },
      );
      passing.observe(box);
    };
    const resized = new ResizeObserver(watch);
    resized.observe(name);
    return () => {
      resized.disconnect();
      passing?.disconnect();
      setAlone(false);
    };
  }, [head, body, active]);
  return alone;
}
