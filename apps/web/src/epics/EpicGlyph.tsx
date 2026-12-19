import type { ReactNode } from 'react';

import { IconGlyph } from '../components/IconGlyph.js';
import { Stack } from '../components/icons.js';
import type { EpicEntry } from './fetch-epics.js';

export function EpicGlyph(props: { readonly epic: EpicEntry | undefined }): ReactNode {
  const icon = props.epic?.icon ?? null;
  return icon === null ? (
    <Stack size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
  ) : (
    <span className="rumo-detail-pill-emoji" aria-hidden="true">
      <IconGlyph value={icon} fallback={<Stack size="1em" weight="bold" aria-hidden="true" />} />
    </span>
  );
}
