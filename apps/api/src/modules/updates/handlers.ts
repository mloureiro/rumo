import type { ClientPrincipal } from '../../auth/index.js';
import type { ServerContext } from '../../context.js';
import { ApiError } from '../../errors.js';
import type { HandlerSet } from '../../http/handler.js';
import { askApp } from './client.js';

const socketFor = (context: ServerContext, principal: ClientPrincipal): string => {
  const { updates } = context.config;
  if (updates === null || principal.owner !== updates.owner)
    throw new ApiError('forbidden', 'only the owner of this server can update it');
  return updates.socket;
};

export const updateHandlers: HandlerSet = () => ({
  'client.update.get': ({ context, principal }) =>
    askApp(socketFor(context, principal), { command: 'status' }),
  'client.update.check': ({ context, principal }) =>
    askApp(socketFor(context, principal), { command: 'check' }),
  'client.update.start': ({ input, context, principal }) =>
    askApp(socketFor(context, principal), { command: 'start', when: input.when }),
  'client.update.cancel': ({ context, principal }) =>
    askApp(socketFor(context, principal), { command: 'cancel' }),
  'client.update.back': ({ context, principal }) =>
    askApp(socketFor(context, principal), { command: 'back' }),
  'client.update.auto': ({ context, principal }) => {
    socketFor(context, principal);
    throw new ApiError(
      'update-auto-unavailable',
      'automatic updates are not available on this server yet',
    );
  },
});
