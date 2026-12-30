import type { CredentialStore } from './auth/index.js';
import type { Clock } from './clock.js';
import type { EventBus } from './modules/events/index.js';
import type { Database } from './modules/database/index.js';
import type { WorkerReport } from './modules/machine/index.js';
import type { ApiConfig } from './modules/registry.js';
import type { OpenStreams } from './streams.js';

export interface ServerServices {
  database: Database;
  credentials: CredentialStore;
  streams: OpenStreams;
  events: EventBus;
  workerReport: WorkerReport;
}

export type ProvidedServices = Omit<ServerServices, 'workerReport'> &
  Partial<Pick<ServerServices, 'workerReport'>>;

export interface ServerContext {
  config: ApiConfig;
  clock: Clock;
  services: ServerServices;
  listeningPort(): number;
}
