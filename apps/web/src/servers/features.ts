import type { ConnectionState } from './connection.js';

export const featuresOf = (
  view: ConnectionState | { readonly state: 'checking' } | undefined,
): readonly string[] => (view !== undefined && 'server' in view ? view.server.server.features : []);
