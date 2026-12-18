import type { ReactNode } from 'react';
import { Link } from 'react-router';

import { Notice } from '../components/Notice.js';
import { SETUP_HREF } from './setup-href.js';
import { missingText, type StepKey } from './setup-model.js';

export const CONTINUE_SETUP = 'Continue set-up';

export function SetupPointer(props: { readonly next: StepKey }): ReactNode {
  const missing = missingText(props.next);
  if (missing === null) return null;
  return (
    <Notice tone="info">
      Set-up is not finished: {missing}. <Link to={SETUP_HREF}>{CONTINUE_SETUP}</Link>
    </Notice>
  );
}
