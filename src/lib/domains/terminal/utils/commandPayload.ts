/**
 * What goes to a shell to run `command` typed in the command bar: the line and one Enter.
 *
 * The Enter is `\r` on every platform and every shell, the byte a terminal sends for the key.
 * `\r\n` was an Enter and then a second one: bash ran the command and then an empty line, so
 * every command was followed by an extra prompt and a second `PROMPT_COMMAND` (QA-319). PowerShell
 * took the pair without a sign, which is why it went unnoticed.
 *
 * A command of several lines (an AI-suggested script) goes as a bracketed paste, so the shell
 * (PSReadLine, zsh, ...) takes it as one unit instead of stalling at continuation prompts line
 * by line.
 */
export function commandPayload(command: string): string {
  return command.includes('\n') ? `\x1b[200~${command}\x1b[201~\r` : `${command}\r`;
}
