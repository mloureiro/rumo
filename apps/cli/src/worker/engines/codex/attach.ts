import type { AttachCommand, AttachOptions } from '../engine.js';
import { CODEX_PROGRAM } from './program.js';

export function codexAttachCommand(sessionId: string, options: AttachOptions): AttachCommand {
  if (options.desktop) return { refused: 'Codex has no desktop app to attach to; drop --desktop' };
  return { program: CODEX_PROGRAM, args: [options.fork ? 'fork' : 'resume', sessionId] };
}
