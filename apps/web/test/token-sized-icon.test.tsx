import { render } from '@testing-library/react';
import { createRef } from 'react';
import { describe, expect, it } from 'vitest';

import { Check } from '../src/components/icons.js';

const iconOf = (container: HTMLElement): SVGSVGElement => {
  const svg = container.querySelector('svg');
  if (svg === null) throw new Error('no svg rendered');
  return svg;
};

describe('icons sized by a design token', () => {
  it('[web-377] moves a CSS variable size out of the attributes and into the inline style', () => {
    const { container } = render(<Check size="var(--rumo-icon-md)" />);
    const svg = iconOf(container);
    expect(svg.getAttribute('width') ?? '').not.toContain('var(');
    expect(svg.getAttribute('height') ?? '').not.toContain('var(');
    expect(svg.style.width).toBe('var(--rumo-icon-md)');
    expect(svg.style.height).toBe('var(--rumo-icon-md)');
  });

  it('[web-377] keeps a numeric size in the attributes and writes no inline size', () => {
    const { container } = render(<Check size={20} />);
    const svg = iconOf(container);
    expect(svg.getAttribute('width')).toBe('20');
    expect(svg.getAttribute('height')).toBe('20');
    expect(svg.style.width).toBe('');
  });

  it('[web-377] passes a plain length size through untouched', () => {
    const { container } = render(<Check size="1em" />);
    const svg = iconOf(container);
    expect(svg.getAttribute('width')).toBe('1em');
    expect(svg.style.width).toBe('');
  });

  it('[web-377] keeps the caller style and ref beside a token size', () => {
    const ref = createRef<SVGSVGElement>();
    const { container } = render(
      <Check ref={ref} size="var(--rumo-icon-lg)" style={{ marginLeft: '3px', width: '9px' }} />,
    );
    const svg = iconOf(container);
    expect(ref.current).toBe(svg);
    expect(svg.style.marginLeft).toBe('3px');
    expect(svg.style.width).toBe('9px');
    expect(svg.style.height).toBe('var(--rumo-icon-lg)');
  });

  it('[web-377] renders the svg alone, with nothing added inside it', () => {
    const { container } = render(<Check size="var(--rumo-icon-md)" />);
    expect(container.children).toHaveLength(1);
    expect(iconOf(container).querySelector('title')).toBeNull();
    expect(iconOf(container).textContent).toBe('');
  });
});
