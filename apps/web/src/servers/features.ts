import type { ConnectionView } from './connection.js';

export const featuresOf = (view: ConnectionView | undefined): readonly string[] =>
  view !== undefined && 'server' in view ? view.server.server.features : [];
