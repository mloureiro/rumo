import type { ScheduleDraft } from '@rumo/contract';

import type { schedule } from '../../db/schema/index.js';
import type { AskedRunSettings } from '../tasks/run-defaults.js';

export type ScheduleRow = typeof schedule.$inferSelect;

export type ScheduleView = ScheduleRow & { pendingNotBefore: Date | null };

export type NewSchedule = Omit<ScheduleDraft, 'model' | 'effort'> & AskedRunSettings;

export type PendingOutcome = 'updated' | 'started' | 'none' | 'removed' | 'created';
