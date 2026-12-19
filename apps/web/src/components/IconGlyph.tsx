import { parseIcon } from '@rumo/contract';
import type { ReactNode } from 'react';

import { phosphorGlyph } from './phosphor-catalogue.js';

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
