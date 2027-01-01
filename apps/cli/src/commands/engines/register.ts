import type { Command } from 'commander';

import type { Context } from '../context.js';
import { dryRun } from '../options.js';
import {
  runProfileAdd,
  runProfileList,
  runProfileRemove,
  type ProfileAddOptions,
  type ProfileListOptions,
} from './profile.js';

const ADD_HELP = `
The profile runs Claude Code against another Anthropic-compatible endpoint.
The key is asked without echo (or read from --key-file) and stored in
endpoint-profiles.json with mode 600; it is never a command-line argument.
For Kimi use the pay-as-you-go Open Platform (https://api.moonshot.ai/anthropic),
because the Kimi Code subscription forbids unattended use.
Add [1m] to a model with a 1M context window (kimi-k3[1m]).
Structured outputs are off unless --structured-outputs.
Tasks pick the profile as the engine claude:<name>.`;

export function registerEngines(
  program: Command,
  withContext: (command: Command) => Context,
): void {
  const engines = program.command('engines').description('Manage the engines of this machine');
  const profile = engines
    .command('profile')
    .description('Manage the endpoint profiles Claude Code can run against');

  dryRun(
    profile
      .command('add')
      .description('Save an endpoint profile on this machine')
      .argument('<name>', 'the profile name; tasks use it as claude:<name>')
      .requiredOption('--base-url <url>', 'the Anthropic-compatible endpoint')
      .option('--model <id>', 'the model for every alias not given on its own')
      .option('--fable <id>', 'the model the fable alias resolves to')
      .option('--opus <id>', 'the model the opus alias resolves to')
      .option('--sonnet <id>', 'the model the sonnet alias resolves to')
      .option('--haiku <id>', 'the model the haiku alias resolves to')
      .option('--subagent <id>', 'the model subagents use')
      .option('--structured-outputs', 'let Claude Code use structured outputs on this endpoint')
      .option('--key-file <path>', 'read the key from a file (mode 600) instead of asking')
      .option('--replace', 'replace a profile of the same name')
      .addHelpText('after', ADD_HELP),
  ).action(async (name: string, options: ProfileAddOptions, command: Command) => {
    await runProfileAdd(withContext(command), name, options);
  });

  profile
    .command('list')
    .description('List the endpoint profiles of this machine, never their keys')
    .option('--json', 'print JSON')
    .action(async (options: ProfileListOptions, command: Command) => {
      await Promise.resolve(runProfileList(withContext(command), options));
    });

  dryRun(
    profile
      .command('remove')
      .description('Remove an endpoint profile from this machine')
      .argument('<name>', 'the profile name'),
  ).action(async (name: string, _options: unknown, command: Command) => {
    await Promise.resolve(runProfileRemove(withContext(command), name));
  });
}
