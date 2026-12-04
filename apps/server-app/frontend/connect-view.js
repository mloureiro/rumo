const CONNECTING = 'Connecting…';
const CONNECTED_PREFIX = 'Connected as ';
export const FAILURE_HEADLINE = 'The worker could not connect';

export function connectPhase(view) {
  const status = view.status ?? '';
  if (status === CONNECTING) return { phase: 'connecting' };
  if (view.can_close && status.startsWith(CONNECTED_PREFIX)) {
    return { phase: 'connected', machine: status.slice(CONNECTED_PREFIX.length) };
  }
  if (view.can_close && status !== '') {
    return { phase: 'failed', headline: FAILURE_HEADLINE, reason: status };
  }
  return { phase: 'empty' };
}
