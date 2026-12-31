const FOCUSABLE = 'a[href], button, input, select, textarea, summary, [tabindex]';
const MARK = 'data-clipped-tabindex';
const TOLERANCE = 0.5;

function isInside(rect: DOMRect, box: DOMRect): boolean {
  return (
    rect.top >= box.top - TOLERANCE &&
    rect.bottom <= box.bottom + TOLERANCE &&
    rect.left >= box.left - TOLERANCE &&
    rect.right <= box.right + TOLERANCE
  );
}

function release(body: HTMLElement): void {
  for (const element of body.querySelectorAll(`[${MARK}]`)) {
    const original = element.getAttribute(MARK);
    if (original === '') element.removeAttribute('tabindex');
    else if (original !== null) element.setAttribute('tabindex', original);
    element.removeAttribute(MARK);
  }
}

// overflow clipping does not stop sequential focus, and focusing a clipped control scrolls the box to reveal it
export function holdFocusInside(body: HTMLElement): () => void {
  const box = body.getBoundingClientRect();
  for (const element of body.querySelectorAll(FOCUSABLE)) {
    const rect = element.getBoundingClientRect();
    const hidden = rect.width === 0 && rect.height === 0;
    if (hidden || isInside(rect, box) || element.getAttribute('tabindex') === '-1') continue;
    element.setAttribute(MARK, element.getAttribute('tabindex') ?? '');
    element.setAttribute('tabindex', '-1');
  }
  return () => release(body);
}
