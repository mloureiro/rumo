import type { FastifyInstance } from 'fastify';

import type { ServerContext } from '../../context.js';
import { createLoad } from './load.js';
import { describeRequest, registerMeasure } from './measure.js';
import { openRotatingFile } from './rotating-file.js';

const SLOW_REQUEST_MS = 1000;
const LOG_LIMIT_BYTES = 10 * 1024 * 1024;

export const registerAccessLog = async (
  app: FastifyInstance,
  context: ServerContext,
  { slowMs = SLOW_REQUEST_MS }: { slowMs?: number } = {},
): Promise<void> => {
  const path = context.config.accessLog;
  const file = path === null ? null : await openRotatingFile(path, LOG_LIMIT_BYTES);
  const load = createLoad(() => performance.now());
  app.decorate('load', load);
  registerMeasure(app, context.clock, (measured) => {
    const stamp = measured.at.toISOString();
    file?.write(`${stamp} ${describeRequest(measured)}\n`);
    if (measured.stream) return;
    load.add(measured.ms);
    if (measured.ms >= slowMs)
      process.stderr.write(`${stamp} WARN slow request ${describeRequest(measured)}\n`);
  });
  if (file !== null) app.addHook('onClose', () => file.close());
};
