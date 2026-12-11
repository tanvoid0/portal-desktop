import type { AcpAgent } from '../generated';

/** Mirrors `acp_agents.rs`, which stays the authority; this only answers before the round trip. */
export const MAX_ACP_AGENTS = 12;
export const MAX_ACP_NAME = 40;
export const MAX_ACP_WORD = 260;
export const MAX_ACP_ARGS = 16;

/** What a command or argument must not hold: it lands on a Windows `cmd /C` line for an npm shim. */
const SHELL_CHARS = '&|<>^%"`';

/** The one-click entry for Google's Antigravity CLI (`agy acp`). */
export const ANTIGRAVITY_PRESET: AcpAgent = {
  id: '',
  name: 'Antigravity (ACP)',
  command: 'agy',
  args: ['acp'],
};

/** One argument field holds every argument, split on whitespace: there is no quoting. */
export function argsToText(args: readonly string[]): string {
  return args.join(' ');
}

export function textToArgs(text: string): string[] {
  return text.split(/\s+/).filter((a) => a !== '');
}

/** Why a command or an argument is refused, or `null`. */
function wordProblem(word: string, what: string): string | null {
  if ([...word].length > MAX_ACP_WORD) return `${what} is at most ${MAX_ACP_WORD} characters.`;
  for (const c of word) {
    if (SHELL_CHARS.includes(c) || /[\u0000-\u001f\u007f-\u009f]/.test(c)) {
      return `${what} cannot hold & | < > ^ % " \` or a control character: '${word}'.`;
    }
  }
  return null;
}

/** The first thing wrong with the list as it would be saved, or `null` when it can be sent. */
export function validateAcpAgents(agents: readonly AcpAgent[]): string | null {
  if (agents.length > MAX_ACP_AGENTS) return `At most ${MAX_ACP_AGENTS} agents.`;
  const names = new Set<string>();
  for (const agent of agents) {
    const name = agent.name.trim();
    const command = agent.command.trim();
    if (!name) return 'An agent needs a name.';
    if ([...name].length > MAX_ACP_NAME) {
      return `A name is at most ${MAX_ACP_NAME} characters: '${name}'.`;
    }
    const key = name.toLowerCase();
    if (names.has(key)) return `'${name}' is listed twice.`;
    names.add(key);
    if (!command) return `'${name}' needs a command.`;
    if (command.startsWith('-')) return `The command of '${name}' is a program, not an option.`;
    const commandProblem = wordProblem(command, 'A command');
    if (commandProblem) return commandProblem;
    const args = agent.args.map((a) => a.trim()).filter((a) => a !== '');
    if (args.length > MAX_ACP_ARGS) return `At most ${MAX_ACP_ARGS} arguments for '${name}'.`;
    for (const arg of args) {
      const problem = wordProblem(arg, 'An argument');
      if (problem) return problem;
    }
  }
  return null;
}

/** Whether the list already runs this command with these arguments (the preset's offer test). */
export function hasAcpAgent(
  agents: readonly AcpAgent[],
  command: string,
  args: readonly string[]
): boolean {
  return agents.some((a) => a.command.trim() === command && sameArgs(a.args, args));
}

/** True when the entry is saved as it stands, so Check (which runs the saved one) means this one. */
export function isSavedAsShown(agent: AcpAgent, saved: readonly AcpAgent[]): boolean {
  if (!agent.id) return false;
  const on = saved.find((s) => s.id === agent.id);
  return !!on && on.command === agent.command.trim() && sameArgs(on.args, agent.args);
}

function sameArgs(a: readonly string[], b: readonly string[]): boolean {
  return argsToText(a.map((x) => x.trim())) === argsToText(b.map((x) => x.trim()));
}
