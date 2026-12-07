import type { AnyRoute, RouteRequest, RouteResponse } from '@rumo/contract';

import { readApiError } from '../session/api-error.js';
import type { ServerClient } from '../transport/client.js';

export class UnreadableAnswerError extends Error {
  constructor() {
    super("The server's answer could not be read.");
    this.name = 'UnreadableAnswerError';
  }
}

export async function callRoute<R extends AnyRoute>(
  client: ServerClient,
  route: R,
  input: RouteRequest<R>,
): Promise<RouteResponse<R>> {
  const query = new URLSearchParams(input as Record<string, string>).toString();
  const response =
    route.method === 'GET'
      ? await client.request(query === '' ? route.path : `${route.path}?${query}`)
      : await client.request(route.path, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(input),
        });
  if (!response.ok) throw await readApiError(response);
  const answer = route.response.safeParse(await response.json().catch(() => undefined));
  if (!answer.success) throw new UnreadableAnswerError();
  return answer.data as RouteResponse<R>;
}
