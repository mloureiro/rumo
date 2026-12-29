import type { ReactNode } from 'react';

import { PRESENCE_LOOKS } from './machine-looks.js';
import type { PresenceWord as Word } from './machine-model.js';

const DOT_PX = 9;

export function PresenceWord(props: { readonly word: Word }): ReactNode {
  const { word } = props;
  const { icon: Glyph, weight, label } = PRESENCE_LOOKS[word];
  return (
    <span className="rumo-presence" data-word={word}>
      <Glyph
        size={word === 'Online' ? DOT_PX : 'var(--rumo-icon-sm)'}
        weight={weight}
        aria-hidden="true"
      />
      {label}
    </span>
  );
}
