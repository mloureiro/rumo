import type { AnyRoute, RouteRequest, RouteResponse } from '@rumo/contract';

import { readApiError } from '../session/api-error.js';
import type { ServerClient } from '../transport/client.js';
import { withDeadline } from '../transport/deadline.js';

export class UnreadableAnswerError extends Error {
  constructor() {
    super("The server's answer could not be read.");
    this.name = 'UnreadableAnswerError';
  }
}

export const READ_TIMEOUT_MS = 20_000;
export const CREATE_TIMEOUT_MS = 20_000;

export interface RequestOptions {
  readonly signal?: AbortSignal;
}

async function readAnswer<R extends AnyRoute>(
  route: R,
  response: Response,
): Promise<RouteResponse<R>> {
  if (!response.ok) throw await readApiError(response);
  const answer = route.response.safeParse(await response.json().catch(() => undefined));
  if (!answer.success) throw new UnreadableAnswerError();
  return answer.data as RouteResponse<R>;
}

export async function callRoute<R extends AnyRoute>(
  client: ServerClient,
  route: R,
  input: RouteRequest<R>,
  { signal }: RequestOptions = {},
): Promise<RouteResponse<R>> {
  if (route.method === 'GET') {
    const query = new URLSearchParams(input as Record<string, string>).toString();
    const path = query === '' ? route.path : `${route.path}?${query}`;
    return withDeadline(READ_TIMEOUT_MS, signal, async (inner) =>
      readAnswer(route, await client.request(path, { signal: inner })),
    );
  }
  const response = await client.request(route.path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
    ...(signal === undefined ? {} : { signal }),
  });
  return readAnswer(route, response);
}
