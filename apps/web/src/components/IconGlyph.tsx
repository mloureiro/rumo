import { parseIcon } from '@rumo/contract';
import type { ReactNode } from 'react';

import { phosphorGlyph } from './phosphor-catalogue.js';
import './entity-glyph.css';

export function IconGlyph(props: {
  readonly value: string;
  readonly fallback: ReactNode;
}): ReactNode {
  const icon = parseIcon(props.value);
  if (icon.kind === 'emoji') return icon.emoji;
  if (icon.kind === 'text') return icon.text;
  const Glyph = phosphorGlyph(icon.name);
  return Glyph === undefined ? (
    props.fallback
  ) : (
    <Glyph size="1em" weight="bold" aria-hidden="true" />
  );
}

export function EntityGlyph(props: {
  readonly value: string | null;
  readonly fallback?: ReactNode;
}): ReactNode {
  const { value, fallback = null } = props;
  if (value === null && fallback === null) return null;
  return (
    <span className="rumo-entity-glyph" aria-hidden="true">
      {value === null ? fallback : <IconGlyph value={value} fallback={fallback} />}
    </span>
  );
}
