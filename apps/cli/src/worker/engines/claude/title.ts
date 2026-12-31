import { isRecord } from '../../../domain/values.js';
import type { Runtime } from '../../../runtime.js';
import { defaultTitle } from '../../../scheduling/args.js';
import {
  checkTitle,
  MAX_TITLE_CHARS,
  titleQuestion,
  type TitleAnswer,
  type TitleWriter,
} from '../../auto-title.js';
import { CLAUDE_PROGRAM } from './program.js';

const TITLE_TIMEOUT_MS = 120_000;
const TITLE_MAX_BYTES = 1024 * 1024;

export const TITLE_MODEL = 'haiku';
export const TITLE_TOOL_RULES = ['Bash(gh pr view:*)', 'Bash(gh issue view:*)'] as const;

const TITLE_SCHEMA = {
  type: 'object',
  properties: { title: { type: 'string', maxLength: MAX_TITLE_CHARS } },
  required: ['title'],
};

export function titleArguments(): string[] {
  return [
    '-p',
    '--model',
    TITLE_MODEL,
    '--output-format',
    'json',
    '--json-schema',
    JSON.stringify(TITLE_SCHEMA),
    '--tools=Bash',
    '--allowedTools',
    ...TITLE_TOOL_RULES,
    '--permission-mode',
    'dontAsk',
    '--setting-sources',
    'user',
    '--strict-mcp-config',
  ];
}

export function parseTitleAnswer(stdout: string): TitleAnswer {
  let outer: unknown;
  try {
    outer = JSON.parse(stdout);
  } catch {
    return { problem: 'the answer is not JSON' };
  }
  const structured = isRecord(outer) ? outer.structured_output : undefined;
  const title = isRecord(structured) ? structured.title : undefined;
  return typeof title === 'string' ? { title } : { problem: 'no title in the answer' };
}

export function smallModelTitleWriter(exec: Runtime['exec']): TitleWriter {
  return async ({ instruction, prompt, cwd, signal }) => {
    let result: { code: number; stdout: string };
    try {
      result = await exec(CLAUDE_PROGRAM, titleArguments(), {
        stdin: titleQuestion(instruction, prompt),
        cwd,
        timeoutMs: TITLE_TIMEOUT_MS,
        maxBytes: TITLE_MAX_BYTES,
        ...(signal === undefined ? {} : { signal }),
      });
    } catch (error) {
      return { problem: error instanceof Error ? (error.message.split('\n')[0] ?? '') : 'failed' };
    }
    if (result.code !== 0) return { problem: `${CLAUDE_PROGRAM} exited with ${result.code}` };
    const answer = parseTitleAnswer(result.stdout);
    if ('problem' in answer) return answer;
    return checkTitle(answer.title, defaultTitle(prompt));
  };
}
