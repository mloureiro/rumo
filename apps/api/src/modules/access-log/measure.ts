import type { FastifyInstance } from 'fastify';

import type { Clock } from '../../clock.js';

const GAVE_UP_STATUS = 499;

export interface Measured {
  at: Date;
  method: string;
  path: string;
  status: number;
  ms: number;
  stream: boolean;
}

export const describeRequest = ({ method, path, status, ms }: Measured): string =>
  `${method} ${path} ${status} ${ms}ms`;

export const registerMeasure = (
  app: FastifyInstance,
  clock: Clock,
  report: (measured: Measured) => void,
): void => {
  app.addHook('onRequest', async (request, reply) => {
    const start = performance.now();
    const stream = request.routeOptions.config.route?.stream === true;
    let reported = false;
    const done = (status: number): void => {
      if (reported) return;
      reported = true;
      report({
        at: clock.now(),
        method: request.method,
        path: request.url.split('?')[0] ?? '',
        status,
        ms: Math.round(performance.now() - start),
        stream,
      });
    };
    // Fastify's onRequestAbort and onResponse both stay silent when a client leaves after its body was read.
    reply.raw.once('finish', () => done(reply.statusCode));
    reply.raw.once('close', () => done(stream ? reply.statusCode : GAVE_UP_STATUS));
  });
};
