import type { Transport } from './types.js';

// A 5xx can come from a proxy in front of a dead server, and a redirect from a sign-in wall in front of it.
const isFromServer = (status: number): boolean =>
  (status >= 200 && status < 300) || (status >= 400 && status < 500);

export const observed = (transport: Transport, onAnswer: () => void): Transport => ({
  kind: transport.kind,
  fetch: async (path, init) => {
    const response = await transport.fetch(path, init);
    if (!response.redirected && isFromServer(response.status)) onAnswer();
    return response;
  },
});
