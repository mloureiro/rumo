import { envObject } from '../env.js';
import { defineModule } from '../module.js';

export interface UpdatesConfig {
  socket: string;
  owner: string;
}

export const updatesModule = defineModule({
  name: 'updates',
  schema: envObject.transform((env): UpdatesConfig | null =>
    env.APP_SOCKET !== undefined && env.SERVER_OWNER !== undefined
      ? { socket: env.APP_SOCKET, owner: env.SERVER_OWNER }
      : null,
  ),
});
