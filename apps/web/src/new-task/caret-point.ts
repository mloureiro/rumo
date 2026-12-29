const MIRRORED = [
  'boxSizing',
  'width',
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft',
  'borderTopWidth',
  'borderRightWidth',
  'borderBottomWidth',
  'borderLeftWidth',
  'borderStyle',
  'fontFamily',
  'fontSize',
  'fontWeight',
  'letterSpacing',
  'lineHeight',
] as const;

export interface CaretPoint {
  readonly left: number;
  readonly bottom: number;
}

export function caretPoint(field: HTMLTextAreaElement, position: number): CaretPoint {
  const mirror = document.createElement('div');
  const mark = document.createElement('span');
  const style = getComputedStyle(field);
  for (const property of MIRRORED) mirror.style[property] = style[property];
  Object.assign(mirror.style, {
    position: 'absolute',
    visibility: 'hidden',
    overflowWrap: 'break-word',
    whiteSpace: 'pre-wrap',
  });
  mark.textContent = field.value.slice(position, position + 1) || '/';
  mirror.append(field.value.slice(0, position), mark, field.value.slice(position + 1));
  document.body.append(mirror);
  const point = {
    left: mark.offsetLeft,
    bottom: mark.offsetTop + mark.offsetHeight - field.scrollTop,
  };
  mirror.remove();
  return point;
}
