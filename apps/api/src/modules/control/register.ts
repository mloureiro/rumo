import type { FastifyInstance } from 'fastify';

import { ApiError } from '../../errors.js';
import { createHoldGate } from './hold-gate.js';

const HEALTH_ROUTE = 'public.healthz';

export const registerHoldGate = (app: FastifyInstance): void => {
  const gate = createHoldGate();
  app.decorate('hold', gate);
  app.addHook('onRequest', async (request, reply) => {
    if (gate.isHeld()) {
      if (request.routeOptions.config.route?.name === HEALTH_ROUTE) return;
      throw new ApiError('unavailable', 'the board is on hold: try again in a moment');
    }
    gate.enter();
    reply.raw.once('close', () => gate.leave());
  });
};
