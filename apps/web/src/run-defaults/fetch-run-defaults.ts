import { getClientRunDefaultsRoute } from '@rumo/contract';

import type { RequestOptions } from '../auth/api.js';
import type { Page } from '../pages/use-page.js';
import type { RunDefaultsAnswer } from './run-defaults-model.js';

export const fetchRunDefaults = (
  page: Pick<Page, 'call'>,
  options?: RequestOptions,
): Promise<RunDefaultsAnswer> => page.call(getClientRunDefaultsRoute, {}, options);
