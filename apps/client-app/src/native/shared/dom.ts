type Child = Node | string;

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attributes: Record<string, string> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    element.setAttribute(name, value);
  }
  element.append(...children);
  return element;
}

export interface IconOptions {
  readonly weight?: 'bold' | 'fill';
  readonly name?: string;
  readonly spin?: boolean;
  readonly extra?: string;
}

export function icon(glyph: string, options: IconOptions = {}): HTMLElement {
  const classes = [`ph-${options.weight ?? 'bold'}`, `ph-${glyph}`];
  if (options.spin) classes.push('spin');
  if (options.extra !== undefined) classes.push(options.extra);
  const element = h('i', { class: classes.join(' ') });
  if (options.name === undefined) {
    element.setAttribute('aria-hidden', 'true');
  } else {
    element.setAttribute('role', 'img');
    element.setAttribute('aria-label', options.name);
  }
  return element;
}
