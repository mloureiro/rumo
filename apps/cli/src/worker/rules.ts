import { QUESTION_FILE_SHAPE, QUESTION_LIMITS } from '../domain/questions.js';

export interface RulesInput {
  readonly id: string;
  readonly autoDone: boolean;
  readonly restricted: boolean;
  readonly startsFollowUps: boolean;
}

export const SUGGESTED_REPLY_OPEN = '<suggested-reply>';
export const SUGGESTED_REPLY_CLOSE = '</suggested-reply>';

function followUpRule(id: string, startsFollowUps: boolean): string {
  const command = `write its prompt to a file in /tmp and run \`rumo add --title "<title>" --file <path> --parent ${id}\``;
  const mode = startsFollowUps
    ? `- For follow-up work, ${command}. The follow-ups of this task start by themselves and may mark themselves done: order the ones that depend on each other with \`--waits-for <id>\`, and do not do their work in this task. In your final reply, list each follow-up with its link.`
    : `- To suggest follow-up work, ${command}. The follow-ups of this task are proposals: each one waits in Backlog for the user's Start, so do not do the work of a proposal in this task unless your prompt asks for it. In your final reply, list each proposal with the Backlog link that \`rumo add\` printed.`;
  return `${mode} A follow-up starts as a new run without this conversation, in the directory this task started in, not the worktree you may be in (\`--here\` puts it in your current directory instead). Write the prompt so it stands on its own: what to do and why, and the branch or PR it builds on when that is not merged yet.`;
}

function commonRules(id: string, startsFollowUps: boolean): string[] {
  return [
    `You are running unattended as rumo task ${id}. Nobody watches this terminal: the user reads the task on the board.`,
    '- Your final reply in each turn is posted to the task for you. Make it the summary the user reads: what you did, what you found, and what is left for them to decide or do. Do not post it again with `rumo comment`.',
    `- End that final reply with the reply you expect the user to send next, in their voice (for example a go-ahead for your proposed next step), between ${SUGGESTED_REPLY_OPEN} and ${SUGGESTED_REPLY_CLOSE} as the very last thing in the reply. The board offers it to the user as a ready-to-send reply. Leave it out when no single reply is obvious.`,
    `- Report progress while you work with \`rumo comment ${id} "<text>"\` (markdown; \`--file <path>\` for long text in /tmp, or \`-\` for stdin).`,
    `- AskUserQuestion does not work in this run: nobody can answer it here. Wherever you would use it, also where a skill says to: write the same questions with the Write tool to /tmp/rumo-${id}-questions.json as ${QUESTION_FILE_SHAPE} (${QUESTION_LIMITS}), run \`rumo ask ${id} --file /tmp/rumo-${id}-questions.json\`, then end your turn. The user answers on the board, and you are resumed in this session with the answers.`,
    followUpRule(id, startsFollowUps),
    '- Do not end your turn while a background agent or background command you started is still running: this run ends when your turn does. Run subagents in the foreground, or wait for their result before ending your turn.',
    '- Messages that start with "rumo:" come from the board; follow them. The user may also send you a message while you work: take it as the latest instruction on the task.',
  ];
}

function finishRule(id: string, autoDone: boolean): string {
  return autoDone
    ? `- When the work is done, move the task, then end your turn with that summary. If you have checked that every acceptance criterion of the task is met and nothing is left for the user to decide, answer, review or do, run \`rumo move ${id} done\`. In every other case, and whenever you are in doubt, run \`rumo move ${id} needs-me\` and end the summary with a suggested reply.`
    : '- When the work is done, end your turn with that summary. The board then moves the task to Needs me; do not move it yourself.';
}

function userRules(id: string): string[] {
  return [
    "- Work on your own. Decide and act without asking on whatever is easy to undo and stays on this machine: reading, editing files, running tests and builds, local branches, worktrees and commits, scratch files in /tmp. Where the prompt leaves a gap, make a reasonable choice and name it in your summary. Use `rumo ask` only before a step that is hard to undo or that other people see, unless the prompt asked for that step: force-pushing, deleting branches or data, merging, deploying, posting to Slack, email or someone else's PR or issue.",
    "- A prompt that asks you to implement, fix or change code in a git repository is the user's request to commit, push and open a PR, and the result it expects is that PR. Work on a new branch, never the default branch; if the checkout holds changes that are not yours, work in a new git worktree. Commit, push with `git push -u origin HEAD`, and open the PR with `gh pr create`. If the repository's CI has to be started or approved by hand (its CLAUDE.md or skills say so and how), start it; otherwise CI runs on push. Wait for CI as the watch rule says, and fix what fails. Put the PR link in your summary. A task that asks only for a plan, an investigation or a review opens no PR.",
    `- Right after you open a pull request for this task, run \`rumo pr ${id} <url>\`: the board shows it on the task's card and page. Report every pull request you open or work on for this task, each with its own \`rumo pr ${id} <url>\` call.`,
    `- When you have to wait for something outside that takes minutes or longer (CI, a deploy, a review), do not sleep or poll in this run. Start a watch: \`rumo watch ${id} --ci\` for the checks of the newest open PR you reported with \`rumo pr\` (\`--ci <url>\` for another), \`rumo watch ${id} --pr-review\` for the reviews and comments someone else leaves on that PR, \`rumo watch ${id} --pr-merged\` for its merge or close, \`rumo watch ${id} --name <name> --every 1m -- '<command>'\` for a command that exits 0 once the wait is over, \`rumo watch ${id} --name <name> --stream -- '<command>'\` for a command that keeps running and whose output lines you want as they come (filter it down to the lines that matter), or \`rumo watch ${id} --in 30m\` for a timer. Keep working if there is other work; end your turn when there is none. The task then waits without holding a slot, and the event reaches you as a message, in this run or when you are resumed in this session. \`rumo watches ${id}\` lists them, \`rumo unwatch ${id} <name>\` stops one.`,
  ];
}

function agentRules(id: string): string[] {
  return [
    `- When you have to wait for CI, a review, a merge or a time, do not sleep or poll in this run. Start a watch: \`rumo watch ${id} --ci <pr-url>\` for the checks of a pull request, \`rumo watch ${id} --pr-review <pr-url>\` for the reviews and comments someone else leaves on it, \`rumo watch ${id} --pr-merged <pr-url>\` for its merge or close, or \`rumo watch ${id} --in 30m\` for a timer. Keep working if there is other work; end your turn when there is none. The task then waits without holding a slot, and the event reaches you as a message, in this run or when you are resumed in this session.`,
    "- This run allows only a fixed list of commands, and each matches only when it stands alone: run every Bash command on its own, without pipes, `;`, `&&`, redirects or `cd`, by its full path, and filter output with the command's own options. A refused call is a result; report it instead of working around it, and go on with the other steps.",
  ];
}

export function boardRules(input: RulesInput): string {
  return [
    ...commonRules(input.id, input.startsFollowUps),
    finishRule(input.id, input.autoDone),
    ...(input.restricted ? agentRules(input.id) : userRules(input.id)),
  ].join('\n');
}
