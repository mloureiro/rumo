import type { ChildProcess } from 'node:child_process';
import readline from 'node:readline';

import type { ClientNotification } from './protocol/ClientNotification.ts';
import type { ClientRequest } from './protocol/ClientRequest.ts';
import type { RequestId } from './protocol/RequestId.ts';
import type { ServerNotification } from './protocol/ServerNotification.ts';
import type { ServerRequest } from './protocol/ServerRequest.ts';

export const METHOD_NOT_FOUND = -32601;
const INTERNAL_ERROR = -32603;

export class RpcError extends Error {
  readonly code: number;
  readonly data: unknown;

  constructor(code: number, message: string, data?: unknown) {
    super(message);
    this.name = 'RpcError';
    this.code = code;
    this.data = data;
  }
}

type ParamsOf<M extends ClientRequest['method']> = Extract<ClientRequest, { method: M }>['params'];

export interface RpcPeer {
  request<M extends ClientRequest['method']>(method: M, params: ParamsOf<M>): Promise<unknown>;
  notify(method: ClientNotification['method'], params?: unknown): void;
  onNotification(handler: (notification: ServerNotification) => void): void;
  onRequest(handler: (request: ServerRequest) => unknown): void;
}

export interface RpcPeerOptions {
  readonly onLine?: (line: string) => void;
}

interface Pending {
  readonly resolve: (result: unknown) => void;
  readonly reject: (error: Error) => void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isRequestId(value: unknown): value is RequestId {
  return typeof value === 'string' || typeof value === 'number';
}

function errorOf(value: unknown): RpcError {
  if (!isRecord(value)) return new RpcError(INTERNAL_ERROR, 'the app-server sent an invalid error');
  const { code, message, data } = value;
  return new RpcError(
    typeof code === 'number' ? code : INTERNAL_ERROR,
    typeof message === 'string' ? message : 'the app-server sent an error without a message',
    data,
  );
}

export function openRpcPeer(
  child: Pick<ChildProcess, 'stdin' | 'stdout' | 'once'>,
  options: RpcPeerOptions = {},
): RpcPeer {
  const pending = new Map<RequestId, Pending>();
  let nextId = 1;
  let closedBecause: string | null = null;
  let notificationHandler: ((notification: ServerNotification) => void) | null = null;
  let requestHandler: ((request: ServerRequest) => unknown) | null = null;

  function send(message: Record<string, unknown>, failed?: (error: Error) => void): void {
    if (closedBecause !== null || child.stdin === null) {
      failed?.(new Error(closedBecause ?? 'the app-server has no stdin'));
      return;
    }
    child.stdin.write(`${JSON.stringify(message)}\n`, (error) => {
      if (error) failed?.(error);
    });
  }

  function answer(id: RequestId, outcome: { result: unknown } | { error: RpcError }): void {
    if ('error' in outcome) {
      const { code, message, data } = outcome.error;
      send({ id, error: data === undefined ? { code, message } : { code, message, data } });
      return;
    }
    send({ id, result: outcome.result ?? null });
  }

  async function serve(request: ServerRequest): Promise<void> {
    if (requestHandler === null) {
      answer(request.id, {
        error: new RpcError(METHOD_NOT_FOUND, `no handler for ${request.method}`),
      });
      return;
    }
    try {
      answer(request.id, { result: await requestHandler(request) });
    } catch (error) {
      answer(request.id, {
        error:
          error instanceof RpcError
            ? error
            : new RpcError(INTERNAL_ERROR, error instanceof Error ? error.message : String(error)),
      });
    }
  }

  function handle(line: string): void {
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    if (!isRecord(message)) return;
    const { id, method } = message;
    if (typeof method === 'string') {
      // The app-server's messages are not validated here: handlers switch on `method` and read only what they need.
      if (isRequestId(id)) void serve(message as ServerRequest);
      else notificationHandler?.(message as ServerNotification);
      return;
    }
    if (!isRequestId(id)) return;
    const waiting = pending.get(id);
    if (waiting === undefined) return;
    pending.delete(id);
    if ('error' in message) waiting.reject(errorOf(message.error));
    else waiting.resolve(message.result);
  }

  const lines = readline.createInterface({ input: child.stdout as NodeJS.ReadableStream });
  lines.on('line', (line) => {
    options.onLine?.(line);
    handle(line);
  });

  const close = (reason: string) => {
    closedBecause ??= reason;
    for (const [id, waiting] of pending) {
      pending.delete(id);
      waiting.reject(new Error(closedBecause));
    }
  };
  child.once('error', (error: Error) => {
    close(error.message);
  });
  child.once('close', (code: number | null, signal: NodeJS.Signals | null) => {
    close(`the app-server closed (${signal ?? `exit ${String(code)}`})`);
  });
  child.stdin?.on('error', () => undefined);

  return {
    request(method, params) {
      return new Promise<unknown>((resolve, reject) => {
        const id = nextId++;
        pending.set(id, { resolve, reject });
        send({ id, method, params }, (error) => {
          pending.delete(id);
          reject(error);
        });
      });
    },
    notify(method, params) {
      send(params === undefined ? { method } : { method, params });
    },
    onNotification(handler) {
      notificationHandler = handler;
    },
    onRequest(handler) {
      requestHandler = handler;
    },
  };
}
