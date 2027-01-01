import { CliError } from '../../../errors.js';
import type { EndpointProfile } from './profiles.js';

export const STRIPPED_PREFIX = 'ANTHROPIC_';

export const STRIPPED_NAMES = [
  'CLAUDE_CODE_OAUTH_TOKEN',
  'CLAUDE_CODE_USE_BEDROCK',
  'CLAUDE_CODE_USE_VERTEX',
  'CLAUDE_CODE_USE_FOUNDRY',
  'CLAUDE_CODE_EFFORT_LEVEL',
  'CLAUDE_CODE_SUBAGENT_MODEL',
  'CLAUDE_CODE_MAX_CONTEXT_TOKENS',
  'CLAUDE_CODE_AUTO_COMPACT_WINDOW',
] as const;

export const SET_NAMES = [
  'ANTHROPIC_BASE_URL',
  'ANTHROPIC_AUTH_TOKEN',
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_DEFAULT_FABLE_MODEL',
  'ANTHROPIC_DEFAULT_OPUS_MODEL',
  'ANTHROPIC_DEFAULT_SONNET_MODEL',
  'ANTHROPIC_DEFAULT_HAIKU_MODEL',
  'CLAUDE_CODE_SUBAGENT_MODEL',
  'DISABLE_TELEMETRY',
  'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC',
  'CLAUDE_CODE_ATTRIBUTION_HEADER',
] as const;

export const STRUCTURED_OUTPUTS_OFF = 'CLAUDE_CODE_DISABLE_STRUCTURED_OUTPUTS';

export function endpointEnvironment(
  base: Readonly<Record<string, string | undefined>>,
  profile: EndpointProfile,
): Record<string, string | undefined> {
  const environment: Record<string, string | undefined> = {};
  for (const [name, value] of Object.entries(base)) {
    const stripped =
      name.startsWith(STRIPPED_PREFIX) || (STRIPPED_NAMES as readonly string[]).includes(name);
    if (!stripped) environment[name] = value;
  }
  environment.ANTHROPIC_BASE_URL = profile.baseUrl;
  environment.ANTHROPIC_AUTH_TOKEN = profile.key;
  environment.ANTHROPIC_API_KEY = '';
  environment.ANTHROPIC_DEFAULT_FABLE_MODEL = profile.models.fable;
  environment.ANTHROPIC_DEFAULT_OPUS_MODEL = profile.models.opus;
  environment.ANTHROPIC_DEFAULT_SONNET_MODEL = profile.models.sonnet;
  environment.ANTHROPIC_DEFAULT_HAIKU_MODEL = profile.models.haiku;
  environment.CLAUDE_CODE_SUBAGENT_MODEL = profile.models.subagent;
  environment.DISABLE_TELEMETRY = '1';
  environment.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = '1';
  environment.CLAUDE_CODE_ATTRIBUTION_HEADER = '0';
  if (!profile.structuredOutputs) environment[STRUCTURED_OUTPUTS_OFF] = '1';
  const url = environment.ANTHROPIC_BASE_URL;
  const token = environment.ANTHROPIC_AUTH_TOKEN;
  if (url !== undefined && url !== '' && (token === undefined || token === '')) {
    throw new CliError(
      `refusing to start: ANTHROPIC_BASE_URL without ANTHROPIC_AUTH_TOKEN would send the Claude login to ${url}`,
    );
  }
  return environment;
}
