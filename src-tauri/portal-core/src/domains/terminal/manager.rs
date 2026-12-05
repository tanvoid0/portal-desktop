use crate::domains::projects::move_lock;
use crate::domains::terminal::shell_integration::{
    ShellIntegrationEventV2, ShellIntegrationParser,
};
use crate::domains::terminal::types::*;
use crate::events::{EventSink, EventSinkExt};
use portable_pty::{CommandBuilder, MasterPty, NativePtySystem, PtySize, PtySystem};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tokio::sync::Mutex;
use uuid::Uuid;

/// All OS-level resources owned by a single PTY-backed terminal session.
///
/// Keeping child / master / writer / temp-rc in one entry means a single
/// `sessions.remove(id)` tears the whole session down: dropping `master`
/// closes the PTY (so the reader thread hits EOF and exits), dropping
/// `child` / `writer` releases the process and stdin handles, and
/// `temp_rc_path` is deleted from disk. Previously these lived in four
/// separate maps and only the child map was ever cleaned, leaking PTYs,
/// stdin writers and temp rc files for the life of the app.
struct PtySessionResources {
    child: Box<dyn portable_pty::Child + Send>,
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    /// zsh: temp ZDOTDIR directory; bash: temp rcfile. Deleted on teardown.
    temp_rc_path: Option<PathBuf>,
}

pub type ProcessMap = Arc<Mutex<HashMap<String, TerminalProcess>>>;
type SessionMap = Arc<Mutex<HashMap<String, PtySessionResources>>>;

pub struct TerminalManager {
    processes: ProcessMap,
    sessions: SessionMap,
    command_interceptors: Arc<Mutex<Vec<CommandInterceptor>>>,
    output_parsers: Arc<Mutex<Vec<OutputParser>>>,
}

impl TerminalManager {
    pub fn new() -> Self {
        // Best-effort sweep of temp rc files left behind by crashed sessions
        // in a previous run (normal teardown deletes them per-session).
        sweep_stale_temp_rc();

        Self {
            processes: Arc::new(Mutex::new(HashMap::new())),
            sessions: Arc::new(Mutex::new(HashMap::new())),
            command_interceptors: Arc::new(Mutex::new(Vec::new())),
            output_parsers: Arc::new(Mutex::new(Vec::new())),
        }
    }

    pub fn get_processes(&self) -> ProcessMap {
        self.processes.clone()
    }

    pub async fn create_process(
        &self,
        request: CreateProcessRequest,
        events: Arc<dyn EventSink>,
    ) -> Result<TerminalProcess, String> {
        let process_id = Uuid::new_v4().to_string();
        let oneshot_command = request.command.clone();
        let is_oneshot = oneshot_command.is_some();

        // Resolve the concrete shell executable + base args from the requested shell.
        // Every later "which shell is this" question asks `ShellKind` about the
        // resolved executable, never compares the string (`"bash.exe" != "bash"`).
        let requested_kind = ShellKind::requested(&request.shell);
        let (shell_cmd, mut shell_args) = {
            if cfg!(target_os = "windows") {
                match requested_kind {
                    ShellKind::Cmd => ("cmd.exe".to_string(), vec!["/k".to_string()]),
                    ShellKind::PowerShell => (
                        "powershell.exe".to_string(),
                        vec![
                            "-NoLogo".to_string(),
                            "-NoProfile".to_string(),
                            "-NoExit".to_string(),
                        ],
                    ),
                    ShellKind::Pwsh => (
                        "pwsh.exe".to_string(),
                        vec![
                            "-NoLogo".to_string(),
                            "-NoProfile".to_string(),
                            "-NoExit".to_string(),
                        ],
                    ),
                    ShellKind::Bash => ("bash.exe".to_string(), vec![]),
                    ShellKind::Wsl => ("wsl.exe".to_string(), vec![]),
                    _ => (allowed_shell(&request.shell)?, vec![]),
                }
            } else {
                match requested_kind {
                    ShellKind::Zsh => ("zsh".to_string(), vec![]),
                    ShellKind::Bash => ("bash".to_string(), vec![]),
                    ShellKind::Fish => ("fish".to_string(), vec![]),
                    _ if request.shell.is_empty() => ("zsh".to_string(), vec![]),
                    _ => (allowed_shell(&request.shell)?, vec![]),
                }
            }
        };
        let shell_kind = ShellKind::of_exe(&shell_cmd);

        // Oneshot: run the command through the shell's non-interactive flag so
        // quoting/builtins work and the exit status is the command's real code.
        // This replaces the old POSIX-only `stty -echo; exec ...` stdin hack.
        if let Some(cmd) = &oneshot_command {
            shell_args = oneshot_shell_args(&shell_cmd, cmd);
        }

        let process = TerminalProcess {
            id: process_id.clone(),
            tab_id: request.tab_id.clone(),
            command: if let Some(cmd) = &oneshot_command {
                cmd.clone()
            } else {
                format!("{} {}", shell_cmd, shell_args.join(" "))
            },
            working_directory: request.working_directory.clone(),
            environment: request.environment.clone(),
            status: "starting".to_string(),
            pid: None,
            start_time: chrono::Utc::now().to_rfc3339(),
            end_time: None,
            exit_code: None,
        };

        {
            let mut processes = self.processes.lock().await;
            processes.insert(process_id.clone(), process.clone());
        }

        // Spawn the shell in a PTY and handle output streaming.
        let pty_system: NativePtySystem = NativePtySystem::default();
        let size = PtySize {
            cols: request.cols as u16,
            rows: request.rows as u16,
            pixel_width: 0,
            pixel_height: 0,
        };

        let pair = pty_system
            .openpty(size)
            .map_err(|e| format!("Failed to open PTY: {}", e))?;

        // Empty working directory → fall back to the user's home dir (then the
        // app's current dir) so we never try to spawn in "" (which fails).
        // Frontend sends "" by default.
        let working_dir = if request.working_directory.trim().is_empty() {
            std::env::var("USERPROFILE")
                .or_else(|_| std::env::var("HOME"))
                .ok()
                .or_else(|| {
                    std::env::current_dir()
                        .ok()
                        .map(|p| p.to_string_lossy().to_string())
                })
                .unwrap_or_else(|| ".".to_string())
        } else {
            request.working_directory.clone()
        };
        move_lock::ensure_unlocked_within(Path::new(&working_dir))?;
        let mut environment = request.environment.clone();

        // Fill in essential env vars from the real process environment when the
        // caller did not provide them. No fake/hardcoded HOME/USER values here.
        let mut ensure_env = |key: &str, value: String| {
            environment.entry(key.to_string()).or_insert(value);
        };
        ensure_env("TERM", "xterm-256color".to_string());
        ensure_env("COLORTERM", "truecolor".to_string());
        if let Ok(home) = std::env::var("HOME") {
            ensure_env("HOME", home);
        }
        if let Ok(user) = std::env::var("USER") {
            ensure_env("USER", user);
        }
        if let Ok(path) = std::env::var("PATH") {
            ensure_env("PATH", path);
        }
        ensure_env("SHELL", shell_cmd.clone());
        ensure_env("LANG", "en_US.UTF-8".to_string());
        ensure_env("LC_ALL", "en_US.UTF-8".to_string());
        ensure_env("HISTSIZE", "10000".to_string());
        ensure_env("HISTFILESIZE", "10000".to_string());
        ensure_env("EDITOR", "nano".to_string());
        ensure_env("PAGER", "less".to_string());
        environment.insert("NO_COLOR".to_string(), "0".to_string());
        environment.insert("FORCE_COLOR".to_string(), "1".to_string());

        // --- OSC 133 injection (command start/end tracking) ---
        // Interactive sessions only (no interactive prompt to instrument in
        // oneshot runs). Protocol (internal, Warp-style):
        //   133;A;<cwd>     command started (pre-exec)
        //   133;C;<command> command text for the current block
        //   133;B;<exit>    command finished with exit code
        let mut temp_rc_path: Option<PathBuf> = None;
        if !is_oneshot && matches!(shell_kind, ShellKind::PowerShell | ShellKind::Pwsh) {
            // PowerShell: PSConsoleHostReadLine fires after Enter and before
            // execution (our pre-exec); prompt fires after each command.
            let ps_profile_path = std::env::temp_dir().join(format!(
                "portal_osc133_ps_{}.ps1",
                process_id.replace('-', "_")
            ));

            // Loads the user's own profile first (we spawn with -NoProfile),
            // then wraps — not replaces — their prompt, waveterm-style.
            let ps_profile = r#"
if (Test-Path $PROFILE) {
  try { . $PROFILE } catch { Write-Host "portal: error loading profile: $_" }
}

function Global:__PortalOscWrite([string]$s) {
  [Console]::Write("$([char]27)]133;$s$([char]27)\")
}

if (Test-Path Function:\prompt) {
  $Global:__portal_original_prompt = $function:prompt
} else {
  $Global:__portal_original_prompt = {
    "PS $($ExecutionContext.SessionState.Path.CurrentLocation)$('>' * ($nestedPromptLevel + 1)) "
  }
}

function Global:prompt {
  $code = if ($?) { 0 } elseif ($global:LASTEXITCODE) { $global:LASTEXITCODE } else { 1 }
  __PortalOscWrite "B;$code"
  & $Global:__portal_original_prompt
}

# Pre-exec hook: requires PSReadLine (loaded by default in console hosts).
if (Get-Command -Name Set-PSReadLineOption -ErrorAction SilentlyContinue) {
  function Global:PSConsoleHostReadLine {
    $line = [Microsoft.PowerShell.PSConsoleReadLine]::ReadLine($Host.Runspace, $ExecutionContext)
    if ($line -and $line.Trim()) {
      __PortalOscWrite "A;$($ExecutionContext.SessionState.Path.CurrentLocation.Path)"
      __PortalOscWrite "C;$line"
    }
    $line
  }
}
"#;

            std::fs::write(&ps_profile_path, ps_profile).map_err(|e| {
                format!("Failed to write temporary PowerShell profile for OSC133 injection: {e}")
            })?;

            shell_args = vec![
                "-NoLogo".to_string(),
                "-NoProfile".to_string(),
                "-NoExit".to_string(),
                "-Command".to_string(),
                format!(". '{}'", ps_profile_path.to_string_lossy()),
            ];
            temp_rc_path = Some(ps_profile_path);
        } else if !is_oneshot {
            // Only a shell the caller asked for by name gets hooks (an empty
            // request that falls back to zsh does not). zsh hooks are
            // unix-only: a Windows zsh would need ZDOTDIR path translation.
            if shell_kind == ShellKind::Zsh
                && requested_kind == ShellKind::Zsh
                && !cfg!(target_os = "windows")
            {
                let zsh_dir = std::env::temp_dir().join(format!(
                    "portal_osc133_zsh_{}",
                    process_id.replace('-', "_")
                ));
                std::fs::create_dir_all(&zsh_dir).map_err(|e| {
                    format!("Failed to create temporary ZDOTDIR for OSC133 injection: {e}")
                })?;

                let zshrc_path = zsh_dir.join(".zshrc");
                // Sources the user's real zshrc (aliases/PATH/prompt survive),
                // then registers hooks additively via add-zsh-hook so any
                // user-defined preexec/precmd keep working (waveterm-style).
                let zshrc = r#"
__PORTAL_ZDOTDIR="$ZDOTDIR"
[ -f "$HOME/.zshrc" ] && source "$HOME/.zshrc"

# Don't let history land in our temp ZDOTDIR
if [[ "$HISTFILE" == "$__PORTAL_ZDOTDIR/.zsh_history" ]]; then
  HISTFILE="$HOME/.zsh_history"
fi

__portal_preexec() {
  printf '\033]133;A;%s\033\\' "$PWD"
  printf '\033]133;C;%s\033\\' "$1"
}

__portal_precmd() {
  printf '\033]133;B;%s\033\\' "$?"
}

autoload -Uz add-zsh-hook
add-zsh-hook preexec __portal_preexec
add-zsh-hook precmd __portal_precmd
"#;

                std::fs::write(&zshrc_path, zshrc).map_err(|e| {
                    format!("Failed to write temporary .zshrc for OSC133 injection: {e}")
                })?;

                environment.insert("ZDOTDIR".to_string(), zsh_dir.to_string_lossy().to_string());
                temp_rc_path = Some(zsh_dir);
            } else if shell_kind == ShellKind::Bash && requested_kind == ShellKind::Bash {
                let bash_rc_path = std::env::temp_dir().join(format!(
                    "portal_osc133_bashrc_{}",
                    process_id.replace('-', "_")
                ));

                // Git Bash on Windows gets its coloured `user@host MINGW64 cwd`
                // prompt from /etc/bash.bashrc, which `--rcfile` replaces, so
                // the script sources it itself.
                let bashrc = bash_osc133_rcfile(cfg!(target_os = "windows"));
                std::fs::write(&bash_rc_path, bashrc).map_err(|e| {
                    format!("Failed to write temporary bash rcfile for OSC133 injection: {e}")
                })?;

                // `--norc` must not be here: it switches off `--rcfile` too, so
                // no hook was ever loaded (on any OS). `-i` states what the PTY
                // implies, since only an interactive shell reads the rcfile;
                // long options have to come before it.
                shell_args = vec![
                    "--noprofile".to_string(),
                    "--rcfile".to_string(),
                    bash_rc_path.to_string_lossy().to_string(),
                    "-i".to_string(),
                ];
                temp_rc_path = Some(bash_rc_path);
            }
        }

        let mut cmd = CommandBuilder::new(&shell_cmd);
        for a in &shell_args {
            cmd.arg(a);
        }
        cmd.cwd(&working_dir);
        for (k, v) in &environment {
            cmd.env(k, v);
        }

        let child = pair
            .slave
            .spawn_command(cmd)
            .map_err(|e| format!("Failed to spawn PTY shell: {}", e))?;

        // Clone the reader and take the writer before the master is moved into
        // the session map (both borrow `&master` immutably).
        let master = pair.master;
        let reader = master
            .try_clone_reader()
            .map_err(|e| format!("Failed to clone PTY reader: {}", e))?;
        let writer = master
            .take_writer()
            .map_err(|e| format!("Failed to take PTY writer: {}", e))?;

        // Update metadata with the real PID / running status.
        let pid = child.process_id();
        {
            let mut processes = self.processes.lock().await;
            if let Some(proc) = processes.get_mut(&process_id) {
                proc.pid = pid;
                proc.status = "running".to_string();
            }
        }

        // Store the whole session under one key.
        {
            let mut sessions = self.sessions.lock().await;
            sessions.insert(
                process_id.clone(),
                PtySessionResources {
                    child,
                    master,
                    writer,
                    temp_rc_path,
                },
            );
        }

        // No banner line — the shell's own prompt is the "ready" signal,
        // matching Warp/Wave. (The old "PTY shell ready: …" line was noise.)

        // Start PTY output streaming. The shell-integration parser is owned by
        // this thread (no shared map / lock needed) since it is only touched here.
        let pid_for_thread = process_id.clone();
        let events_for_reader = Arc::clone(&events);
        std::thread::spawn(move || {
            let mut reader = reader;
            let mut parser = ShellIntegrationParser::new();
            let mut buf = [0u8; 8192];
            loop {
                match reader.read(&mut buf) {
                    Ok(0) => {
                        // EOF: flush any buffered shell-integration events.
                        for event in parser.flush() {
                            events_for_reader.emit("shell-integration-event", &event);
                            let v2 = ShellIntegrationEventV2 {
                                process_id: pid_for_thread.clone(),
                                event,
                            };
                            events_for_reader.emit("shell-integration-event-v2", &v2);
                        }
                        break;
                    }
                    Ok(n) => {
                        let chunk = String::from_utf8_lossy(&buf[..n]).to_string();

                        for event in parser.process_output(&chunk) {
                            events_for_reader.emit("shell-integration-event", &event);
                            let v2 = ShellIntegrationEventV2 {
                                process_id: pid_for_thread.clone(),
                                event,
                            };
                            events_for_reader.emit("shell-integration-event-v2", &v2);
                        }

                        let output = TerminalOutput {
                            process_id: pid_for_thread.clone(),
                            content: chunk,
                            output_type: "stdout".to_string(),
                            timestamp: chrono::Utc::now().to_rfc3339(),
                        };
                        if !events_for_reader.emit("terminal-output", &output) {
                            break;
                        }
                    }
                    Err(e) => {
                        eprintln!("PTY read error for process {}: {}", pid_for_thread, e);
                        break;
                    }
                }
            }
        });

        // Start process monitoring (detects exit, reports real code, tears down).
        self.start_process_monitoring(process_id.clone(), events);

        Ok(process)
    }

    pub async fn send_input(&self, process_id: String, input: String) -> Result<(), String> {
        // NOTE: intentionally does NOT log `input` — it can contain secrets.
        let mut sessions = self.sessions.lock().await;

        let Some(session) = sessions.get_mut(&process_id) else {
            return Err("No stdin handle found for process".to_string());
        };

        session
            .writer
            .write_all(input.as_bytes())
            .map_err(|e| format!("Failed to send input: {}", e))?;
        session
            .writer
            .flush()
            .map_err(|e| format!("Failed to flush stdin: {}", e))?;

        // Previously slept 50ms here on every write, blocking a tokio worker per
        // keystroke/paste chunk. PTY writes are ordered; the sleep bought nothing.
        Ok(())
    }

    pub async fn kill_process(&self, process_id: String) -> Result<(), String> {
        // Kill the child, then remove the whole session entry (dropping master +
        // writer, closing the PTY) and delete its temp rc file.
        let mut kill_err = None;
        {
            let mut sessions = self.sessions.lock().await;
            if let Some(session) = sessions.remove(&process_id) {
                let mut session = session;
                if let Err(e) = session.child.kill() {
                    kill_err = Some(format!("Failed to kill process: {}", e));
                }
                remove_temp_rc(session.temp_rc_path.as_deref());
                // session (child/master/writer) dropped here.
            }
        }

        {
            let mut processes = self.processes.lock().await;
            if let Some(proc) = processes.get_mut(&process_id) {
                proc.status = "killed".to_string();
                proc.end_time = Some(chrono::Utc::now().to_rfc3339());
            }
        }

        match kill_err {
            Some(e) => Err(e),
            None => Ok(()),
        }
    }

    pub async fn get_process(&self, process_id: String) -> Result<Option<TerminalProcess>, String> {
        let processes = self.processes.lock().await;
        Ok(processes.get(&process_id).cloned())
    }

    pub async fn get_all_processes(&self) -> Result<Vec<TerminalProcess>, String> {
        let processes = self.processes.lock().await;
        Ok(processes.values().cloned().collect())
    }

    pub async fn add_command_interceptor(
        &self,
        interceptor: CommandInterceptor,
    ) -> Result<(), String> {
        let mut interceptors = self.command_interceptors.lock().await;
        interceptors.push(interceptor);
        Ok(())
    }

    pub async fn remove_command_interceptor(&self, _id: String) -> Result<(), String> {
        let mut interceptors = self.command_interceptors.lock().await;
        interceptors.clear();
        Ok(())
    }

    pub async fn add_output_parser(&self, parser: OutputParser) -> Result<(), String> {
        let mut parsers = self.output_parsers.lock().await;
        parsers.push(parser);
        Ok(())
    }

    pub async fn remove_output_parser(&self, _id: String) -> Result<(), String> {
        let mut parsers = self.output_parsers.lock().await;
        parsers.clear();
        Ok(())
    }

    pub async fn resize_terminal(
        &self,
        process_id: String,
        cols: u32,
        rows: u32,
    ) -> Result<(), String> {
        let sessions = self.sessions.lock().await;
        if let Some(session) = sessions.get(&process_id) {
            let size = PtySize {
                cols: cols as u16,
                rows: rows as u16,
                pixel_width: 0,
                pixel_height: 0,
            };
            session
                .master
                .resize(size)
                .map_err(|e| format!("Failed to resize PTY: {}", e))?;
            Ok(())
        } else {
            Err("Process not found".into())
        }
    }

    fn start_process_monitoring(&self, process_id: String, events: Arc<dyn EventSink>) {
        let processes = self.processes.clone();
        let sessions = self.sessions.clone();
        tokio::spawn(async move {
            loop {
                tokio::time::sleep(tokio::time::Duration::from_millis(1000)).await;

                // Poll the child for exit under the session lock, then release it.
                let exit_code = {
                    let mut sessions_guard = sessions.lock().await;
                    match sessions_guard.get_mut(&process_id) {
                        Some(session) => match session.child.try_wait() {
                            // portable_pty exposes the real exit code since 0.8.
                            Ok(Some(status)) => Some(status.exit_code() as i32),
                            Ok(None) => None, // still running
                            Err(e) => {
                                eprintln!("Error checking process status: {}", e);
                                // Tear the session down so we don't leak on error.
                                if let Some(s) = sessions_guard.remove(&process_id) {
                                    remove_temp_rc(s.temp_rc_path.as_deref());
                                }
                                break;
                            }
                        },
                        // Session already removed (e.g. killed) — stop polling.
                        None => break,
                    }
                };

                let Some(exit_code) = exit_code else {
                    continue;
                };

                // Full teardown: remove the session (drops child/master/writer,
                // closing the PTY so the reader thread hits EOF) + delete temp rc.
                {
                    let mut sessions_guard = sessions.lock().await;
                    if let Some(session) = sessions_guard.remove(&process_id) {
                        remove_temp_rc(session.temp_rc_path.as_deref());
                    }
                }

                {
                    let mut process_map = processes.lock().await;
                    if let Some(proc) = process_map.get_mut(&process_id) {
                        proc.exit_code = Some(exit_code);
                        proc.status = "exited".to_string();
                        proc.end_time = Some(chrono::Utc::now().to_rfc3339());
                    }
                }

                let output = TerminalOutput {
                    process_id: process_id.clone(),
                    content: format!("\nProcess exited with code: {}\n", exit_code),
                    output_type: "exit".to_string(),
                    timestamp: chrono::Utc::now().to_rfc3339(),
                };
                events.emit("terminal-output", &output);
                break;
            }
        });
    }
}

/// Non-interactive shell args to run a single command and exit with its code.
fn oneshot_shell_args(shell_cmd: &str, command: &str) -> Vec<String> {
    match ShellKind::of_exe(shell_cmd) {
        ShellKind::Cmd => vec!["/C".to_string(), command.to_string()],
        ShellKind::PowerShell | ShellKind::Pwsh => vec![
            "-NoLogo".to_string(),
            "-NoProfile".to_string(),
            "-Command".to_string(),
            command.to_string(),
        ],
        // bash / zsh / sh / fish all accept `-c "<command>"`.
        _ => vec!["-c".to_string(), command.to_string()],
    }
}

/// The shells the manager configures differently. Every "which shell is this"
/// decision goes through here, so `bash`, `bash.exe` and
/// `C:\Program Files\Git\bin\bash.exe` are one answer; comparing the string
/// (`shell_cmd == "bash"`) silently missed the Windows spelling, and
/// `contains("cmd")` on a path matched any directory with "cmd" in its name.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ShellKind {
    Cmd,
    PowerShell,
    Pwsh,
    Bash,
    Zsh,
    Fish,
    Wsl,
    /// Any other shell (sh, dash, tcsh, ...): launched as is, no hooks.
    Other,
}

impl ShellKind {
    /// Classify an executable by its file name alone: directory ignored, case
    /// ignored, `.exe` optional, so `bash`, `BASH.EXE` and
    /// `C:\Program Files\Git\bin\bash.exe` are all `Bash`. Anything that is not
    /// exactly a known shell is `Other`.
    fn of_exe(exe: &str) -> Self {
        let exe = exe.trim().trim_matches('"');
        let name = exe.rsplit(['/', '\\']).next().unwrap_or(exe).to_lowercase();
        match name.strip_suffix(".exe").unwrap_or(&name) {
            "cmd" => Self::Cmd,
            "powershell" | "powershell_ise" => Self::PowerShell,
            "pwsh" => Self::Pwsh,
            "bash" => Self::Bash,
            "zsh" => Self::Zsh,
            "fish" => Self::Fish,
            "wsl" => Self::Wsl,
            _ => Self::Other,
        }
    }

    /// Classify the shell a caller asked for. An exact executable name wins; a
    /// profile name or command line that is not one (`Git Bash`,
    /// `"C:\...\bash.exe" -li`) falls back to finding the shell's name in it,
    /// for the shells this OS can launch.
    fn requested(shell: &str) -> Self {
        let exact = Self::of_exe(shell);
        if exact != Self::Other {
            return exact;
        }
        let lower = shell.to_lowercase();
        let candidates: &[(&str, Self)] = if cfg!(target_os = "windows") {
            &[
                ("cmd", Self::Cmd),
                ("powershell", Self::PowerShell),
                ("pwsh", Self::Pwsh),
                ("bash", Self::Bash),
                ("wsl", Self::Wsl),
            ]
        } else {
            &[
                ("zsh", Self::Zsh),
                ("bash", Self::Bash),
                ("fish", Self::Fish),
            ]
        };
        candidates
            .iter()
            .find(|(name, _)| lower.contains(name))
            .map_or(Self::Other, |(_, kind)| *kind)
    }
}

/// The rcfile bash runs instead of `~/.bashrc`: the user's own setup first (so
/// aliases, PATH and the prompt survive), then the OSC 133 hooks. With
/// `system_bashrc` it also sources `/etc/bash.bashrc` first, which `--rcfile`
/// would otherwise skip.
///
/// The DEBUG trap and PROMPT_COMMAND are set last and win: a user
/// PROMPT_COMMAND is dropped (merging them needs a full bash-preexec).
fn bash_osc133_rcfile(system_bashrc: bool) -> String {
    let system = if system_bashrc {
        "[ -f /etc/bash.bashrc ] && source /etc/bash.bashrc\n"
    } else {
        ""
    };
    format!("{system}{BASH_OSC133_HOOKS}")
}

/// `$?` is read first thing in the precmd: any statement before it (even an
/// assignment) replaces it with its own status, and every command then reports
/// exit code 0. The DEBUG trap fires for each simple command (every pipeline
/// stage, every `&&` operand), so `__portal_osc133_ready` lets only the first
/// one after a prompt report the command; a second `A` would open a block the
/// single `B` never completes.
const BASH_OSC133_HOOKS: &str = r#"[ -f "$HOME/.bashrc" ] && source "$HOME/.bashrc"

__portal_osc133_ready=0

__portal_osc133_preexec() {
  [ "$__portal_osc133_ready" = 1 ] || return

  # The prompt command itself is not the user's command.
  case "$BASH_COMMAND" in
    *__portal_osc133_precmd* ) return ;;
  esac

  __portal_osc133_ready=0
  printf '\033]133;A;%s\033\\' "$PWD"
  printf '\033]133;C;%s\033\\' "$BASH_COMMAND"
}

__portal_osc133_precmd() {
  local st=$?
  printf '\033]133;B;%s\033\\' "$st"
  __portal_osc133_ready=1
}

trap '__portal_osc133_preexec' DEBUG
PROMPT_COMMAND='__portal_osc133_precmd'
"#;

/// Delete a session's temp rc artifact (zsh ZDOTDIR dir or bash rcfile).
fn remove_temp_rc(path: Option<&Path>) {
    if let Some(path) = path {
        if path.is_dir() {
            let _ = std::fs::remove_dir_all(path);
        } else {
            let _ = std::fs::remove_file(path);
        }
    }
}

/// On startup, delete OSC133 temp rc artifacts left by crashed sessions.
fn sweep_stale_temp_rc() {
    let tmp = std::env::temp_dir();
    if let Ok(entries) = std::fs::read_dir(&tmp) {
        for entry in entries.flatten() {
            let name = entry.file_name();
            let name = name.to_string_lossy();
            if name.starts_with("portal_osc133_") {
                let path = entry.path();
                if path.is_dir() {
                    let _ = std::fs::remove_dir_all(&path);
                } else {
                    let _ = std::fs::remove_file(&path);
                }
            }
        }
    }
}

/// The terminal launches a shell, never an arbitrary program.
///
/// `create_process` maps the shells it knows to their canonical executable; a
/// name it does not know used to be spawned verbatim, which let a webview
/// request point the PTY at any binary on disk. Now an unknown name is accepted
/// only when the OS lists it as a shell: on Unix that is `/etc/shells` (an exact
/// path, or a bare name resolved through `PATH`), on Windows the two extra
/// shells `get_available_shells` can report beyond the mapped ones.
fn allowed_shell(shell: &str) -> Result<String, String> {
    let bare = !shell.contains(['/', '\\']);
    let known = if cfg!(target_os = "windows") {
        bare && matches!(
            shell.to_ascii_lowercase().as_str(),
            "zsh" | "zsh.exe" | "fish" | "fish.exe"
        )
    } else {
        std::fs::read_to_string("/etc/shells").is_ok_and(|list| {
            list.lines()
                .map(str::trim)
                .filter(|line| !line.is_empty() && !line.starts_with('#'))
                .any(|line| {
                    line == shell
                        || (bare
                            && Path::new(line).file_name().and_then(|n| n.to_str()) == Some(shell))
                })
        })
    };
    if known {
        Ok(shell.to_string())
    } else {
        Err(format!("`{shell}` is not a recognised shell"))
    }
}

#[cfg(test)]
mod shell_scope_tests {
    use super::allowed_shell;

    #[test]
    fn arbitrary_programs_are_refused() {
        for program in [
            "calc.exe",
            "C:\\Windows\\System32\\calc.exe",
            "/tmp/payload",
            "./sh",
            "../zsh",
            "python",
            "",
        ] {
            assert!(allowed_shell(program).is_err(), "{program} was accepted");
        }
    }

    #[cfg(windows)]
    #[test]
    fn extra_windows_shells_are_accepted_by_bare_name_only() {
        assert!(allowed_shell("fish.exe").is_ok());
        assert!(allowed_shell("zsh").is_ok());
        assert!(allowed_shell("C:\\tools\\fish.exe").is_err());
    }
}

#[cfg(test)]
mod shell_kind_tests {
    use super::*;
    use crate::domains::terminal::shell_integration::{
        ShellIntegrationEvent, ShellIntegrationParser,
    };

    #[test]
    fn executable_name_decides_not_spelling_or_directory() {
        let cases: &[(ShellKind, &[&str])] = &[
            (
                ShellKind::Bash,
                &[
                    "bash",
                    "bash.exe",
                    "BASH.EXE",
                    "Bash",
                    "/bin/bash",
                    "/usr/bin/bash",
                    "C:\\Program Files\\Git\\bin\\bash.exe",
                    "C:/Program Files/Git/usr/bin/bash.exe",
                    "\"C:\\Program Files\\Git\\bin\\bash.exe\"",
                    "  bash.exe  ",
                ],
            ),
            (
                ShellKind::Zsh,
                &["zsh", "zsh.exe", "/usr/bin/zsh", "C:\\tools\\ZSH.EXE"],
            ),
            (
                ShellKind::Fish,
                &["fish", "fish.exe", "/usr/local/bin/fish"],
            ),
            (
                ShellKind::Pwsh,
                &[
                    "pwsh",
                    "pwsh.exe",
                    "C:\\Program Files\\PowerShell\\7\\pwsh.exe",
                ],
            ),
            (
                ShellKind::PowerShell,
                &[
                    "powershell",
                    "powershell.exe",
                    "PowerShell.EXE",
                    "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
                    "powershell_ise.exe",
                ],
            ),
            (
                ShellKind::Cmd,
                &[
                    "cmd",
                    "cmd.exe",
                    "CMD.EXE",
                    "C:\\Windows\\System32\\cmd.exe",
                ],
            ),
            (
                ShellKind::Wsl,
                &["wsl", "wsl.exe", "C:\\Windows\\System32\\wsl.exe"],
            ),
        ];
        for (kind, names) in cases {
            for name in *names {
                assert_eq!(ShellKind::of_exe(name), *kind, "{name:?}");
            }
        }
    }

    #[test]
    fn unknown_shells_and_lookalikes_fall_through_as_other() {
        for name in [
            "",
            " ",
            "sh",
            "dash",
            "tcsh",
            "/bin/sh",
            "/usr/bin/dash",
            "bash-5.2",
            "mybash",
            "bash.exe.bak",
            "bash.cmd",
            "zsh5",
            "pwsh-preview",
            "cmdr.exe",
            // The name is the executable's, not any directory's.
            "C:\\tools\\cmdr\\sh.exe",
            "/opt/pwsh/bin/dash",
            "/home/zsh/bin/tcsh",
            "C:\\Users\\bash\\dash.exe",
        ] {
            assert_eq!(ShellKind::of_exe(name), ShellKind::Other, "{name:?}");
        }
    }

    #[test]
    fn requested_prefers_the_exact_executable_over_a_directory_name() {
        // `contains("cmd")` used to turn each of these into cmd.exe.
        assert_eq!(
            ShellKind::requested("C:\\tools\\cmdr\\bash.exe"),
            ShellKind::Bash
        );
        assert_eq!(
            ShellKind::requested("C:\\cmdline\\pwsh.exe"),
            ShellKind::Pwsh
        );
        assert_eq!(ShellKind::requested("/home/cmdr/bin/zsh"), ShellKind::Zsh);
        assert_eq!(ShellKind::requested("bash.exe"), ShellKind::Bash);
        assert_eq!(ShellKind::requested("zsh"), ShellKind::Zsh);
        assert_eq!(ShellKind::requested("pwsh.exe"), ShellKind::Pwsh);
    }

    #[test]
    fn requested_still_reads_profile_names_and_command_lines() {
        // Windows Terminal profiles reach the manager as a name or a command line.
        assert_eq!(ShellKind::requested("Git Bash"), ShellKind::Bash);
        assert_eq!(
            ShellKind::requested("\"C:\\Program Files\\Git\\bin\\bash.exe\" -li"),
            ShellKind::Bash
        );
        if cfg!(target_os = "windows") {
            assert_eq!(
                ShellKind::requested("Windows PowerShell"),
                ShellKind::PowerShell
            );
            assert_eq!(
                ShellKind::requested("%SystemRoot%\\System32\\cmd.exe /k"),
                ShellKind::Cmd
            );
            assert_eq!(ShellKind::requested("wsl.exe -d Ubuntu"), ShellKind::Wsl);
        } else {
            assert_eq!(
                ShellKind::requested("/usr/local/bin/zsh-5.9"),
                ShellKind::Zsh
            );
            // Not launchable here: allowed_shell decides, as before.
            assert_eq!(ShellKind::requested("Windows PowerShell"), ShellKind::Other);
        }
    }

    #[test]
    fn requested_unknown_shells_stay_unknown() {
        for name in [
            "",
            "sh",
            "dash",
            "/bin/sh",
            "tcsh",
            "calc.exe",
            "Command Prompt",
        ] {
            assert_eq!(ShellKind::requested(name), ShellKind::Other, "{name:?}");
        }
    }

    #[test]
    fn oneshot_args_follow_the_executable_not_its_directory() {
        let cmd = |exe: &str| oneshot_shell_args(exe, "echo hi");
        assert_eq!(cmd("cmd.exe"), ["/C", "echo hi"]);
        assert_eq!(cmd("C:\\Windows\\System32\\CMD.EXE"), ["/C", "echo hi"]);
        for exe in ["powershell.exe", "pwsh.exe", "pwsh"] {
            assert_eq!(
                cmd(exe),
                ["-NoLogo", "-NoProfile", "-Command", "echo hi"],
                "{exe}"
            );
        }
        for exe in [
            "bash",
            "bash.exe",
            "zsh",
            "/bin/sh",
            "/home/cmdr/bin/zsh",
            "C:\\tools\\cmdr\\sh.exe",
            "/opt/pwsh/bin/dash",
        ] {
            assert_eq!(cmd(exe), ["-c", "echo hi"], "{exe}");
        }
    }

    /// The body lines of `name() { ... }` in a generated rcfile.
    fn function_body<'a>(rc: &'a str, name: &str) -> Vec<&'a str> {
        let header = format!("{name}() {{");
        rc.lines()
            .skip_while(|line| *line != header)
            .skip(1)
            .take_while(|line| *line != "}")
            .collect()
    }

    #[test]
    fn precmd_reads_the_exit_status_before_anything_else() {
        for system_bashrc in [false, true] {
            let rc = bash_osc133_rcfile(system_bashrc);
            let body = function_body(&rc, "__portal_osc133_precmd");
            let first = body.iter().find(|line| !line.trim().is_empty());
            assert_eq!(first.map(|l| l.trim()), Some("local st=$?"), "{rc}");
            // ... and that status is what the end marker reports.
            assert!(
                body.iter()
                    .any(|l| l.contains("133;B;%s") && l.contains("\"$st\"")),
                "{rc}"
            );
        }
    }

    #[test]
    fn rcfile_orders_system_rc_user_rc_then_hooks() {
        let unix = bash_osc133_rcfile(false);
        assert!(!unix.contains("/etc/bash.bashrc"), "{unix}");
        assert!(unix.starts_with("[ -f \"$HOME/.bashrc\" ]"), "{unix}");

        let windows = bash_osc133_rcfile(true);
        let system = windows
            .find("/etc/bash.bashrc")
            .expect("system bashrc sourced");
        let user = windows.find("$HOME/.bashrc").expect("user bashrc sourced");
        let hooks = windows
            .find("trap '__portal_osc133_preexec' DEBUG")
            .expect("DEBUG trap set");
        let prompt = windows.find("PROMPT_COMMAND=").expect("PROMPT_COMMAND set");
        // The hooks come after the user's rc, so a user trap cannot unseat them.
        assert!(system < user && user < hooks && hooks < prompt, "{windows}");
    }

    /// A bash that can run the generated rcfile here: Git Bash on Windows (the
    /// `bash.exe` on PATH may be WSL's launcher), `bash` elsewhere.
    fn test_bash() -> Option<PathBuf> {
        let bash = if cfg!(target_os = "windows") {
            let git = Path::new(&std::env::var_os("ProgramFiles")?).join("Git/bin/bash.exe");
            git.exists().then_some(git)?
        } else {
            PathBuf::from("bash")
        };
        std::process::Command::new(&bash)
            .arg("--version")
            .output()
            .ok()
            .filter(|out| out.status.success())
            .map(|_| bash)
    }

    /// Run `lines` through an interactive bash that loaded the generated rcfile
    /// and feed what it printed to the real parser, as the reader thread does.
    fn run_through_bash(bash: &Path, lines: &str) -> Vec<ShellIntegrationEvent> {
        use std::io::Write;
        use std::process::{Command, Stdio};

        let dir = tempfile::tempdir().expect("temp dir");
        // An empty $HOME keeps the developer's own ~/.bashrc out of the run.
        let home = dir.path().join("home");
        std::fs::create_dir(&home).unwrap();
        let rc_path = dir.path().join("rc");
        std::fs::write(&rc_path, bash_osc133_rcfile(cfg!(target_os = "windows"))).unwrap();

        let mut child = Command::new(bash)
            .args(["--noprofile", "--rcfile"])
            .arg(&rc_path)
            .arg("-i")
            .env("HOME", home.to_string_lossy().replace('\\', "/"))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .expect("spawn bash");
        child
            .stdin
            .take()
            .unwrap()
            .write_all(lines.as_bytes())
            .unwrap();
        let out = child.wait_with_output().expect("bash output");

        let mut parser = ShellIntegrationParser::new();
        let mut events = parser.process_output(&String::from_utf8_lossy(&out.stdout));
        events.extend(parser.flush());
        events
    }

    #[test]
    fn bash_hooks_report_each_command_once_with_its_real_exit_status() {
        let Some(bash) = test_bash() else {
            eprintln!("skipped: no bash to run the generated rcfile");
            return;
        };
        // A pipeline and `&&` run several simple commands: still one report each.
        let events = run_through_bash(&bash, "false\ntrue\ntrue | false\ntrue && false\nexit\n");

        let started = events
            .iter()
            .filter(|e| matches!(e, ShellIntegrationEvent::CommandStarted(_)))
            .count();
        let completed: Vec<_> = events
            .iter()
            .filter_map(|e| match e {
                ShellIntegrationEvent::CommandCompleted(block) => {
                    Some((block.command.clone(), block.exit_code))
                }
                _ => None,
            })
            .collect();
        assert_eq!(
            completed,
            [
                ("false".to_string(), Some(1)),
                ("true".to_string(), Some(0)),
                ("true".to_string(), Some(1)),
                ("true".to_string(), Some(1)),
            ],
            "{events:?}"
        );
        // `exit` starts a block the closing shell never completes; the four
        // before it each started once.
        assert_eq!(started, completed.len() + 1, "{events:?}");
    }
}

/// QA-308 end to end: a Git Bash tab, started through `create_process` in a
/// real ConPTY, must report each command's end. Spawns Git Bash, so it only
/// runs on request: `cargo test --lib terminal::manager -- --ignored`.
#[cfg(all(test, windows))]
mod git_bash_tab_tests {
    use super::*;
    use serde_json::Value;

    #[derive(Debug, Default)]
    struct Recorded(std::sync::Mutex<Vec<(String, Value)>>);

    impl EventSink for Recorded {
        fn emit_json(&self, event: &str, payload: Value) -> bool {
            self.0.lock().unwrap().push((event.to_string(), payload));
            true
        }
    }

    impl Recorded {
        /// (command, exit code) of every block the shell reported complete.
        fn completed(&self) -> Vec<(String, Option<i64>)> {
            self.0
                .lock()
                .unwrap()
                .iter()
                .filter(|(event, _)| event == "shell-integration-event-v2")
                .filter_map(|(_, payload)| payload["event"].get("CommandCompleted"))
                .map(|block| {
                    (
                        block["command"].as_str().unwrap_or_default().to_string(),
                        block["exit_code"].as_i64(),
                    )
                })
                .collect()
        }

        fn started(&self) -> usize {
            self.0
                .lock()
                .unwrap()
                .iter()
                .filter(|(event, payload)| {
                    event == "shell-integration-event-v2"
                        && payload["event"].get("CommandStarted").is_some()
                })
                .count()
        }

        fn output(&self) -> String {
            self.0
                .lock()
                .unwrap()
                .iter()
                .filter(|(event, _)| event == "terminal-output")
                .filter_map(|(_, payload)| payload["content"].as_str())
                .collect()
        }
    }

    async fn wait_until(what: &str, events: &Recorded, ready: impl Fn(&Recorded) -> bool) {
        for _ in 0..100 {
            if ready(events) {
                return;
            }
            tokio::time::sleep(std::time::Duration::from_millis(100)).await;
        }
        panic!(
            "timed out waiting for {what}; terminal output so far: {:?}",
            events.output()
        );
    }

    #[tokio::test]
    #[ignore = "spawns Git Bash in a ConPTY"]
    async fn git_bash_tab_reports_each_command_with_its_exit_status() {
        // Built field by field: `new()` would sweep every Portal session's temp rc.
        let manager = TerminalManager {
            processes: Arc::new(Mutex::new(HashMap::new())),
            sessions: Arc::new(Mutex::new(HashMap::new())),
            command_interceptors: Arc::new(Mutex::new(Vec::new())),
            output_parsers: Arc::new(Mutex::new(Vec::new())),
        };
        let events = Arc::new(Recorded::default());
        let process = manager
            .create_process(
                CreateProcessRequest {
                    tab_id: "qa-308".to_string(),
                    shell: "bash.exe".to_string(),
                    working_directory: std::env::temp_dir().to_string_lossy().to_string(),
                    environment: HashMap::new(),
                    cols: 120,
                    rows: 30,
                    command: None,
                },
                events.clone(),
            )
            .await
            .expect("Git Bash tab starts");

        // ConPTY asks where the cursor is and holds all output until answered;
        // in the app xterm replies, here the test does.
        wait_until("the cursor query", &events, |e| e.output().contains("[6n")).await;
        manager
            .send_input(process.id.clone(), "[1;1R".to_string())
            .await
            .expect("cursor report is written");

        // The first prompt: hooks loaded, nothing run yet.
        wait_until("the first prompt", &events, |e| {
            e.output().contains("133;B;0")
        })
        .await;

        for line in ["echo qa-308-a", "false", "ls | grep zzz-no-such-file"] {
            manager
                .send_input(process.id.clone(), format!("{line}\r"))
                .await
                .expect("input is written");
        }
        wait_until("three reports", &events, |e| e.completed().len() == 3).await;
        let completed = events.completed();
        let status = |i: usize| completed[i].1;
        assert_eq!(
            (status(0), status(1), status(2)),
            (Some(0), Some(1), Some(1)),
            "{completed:?}"
        );
        assert_eq!(completed[2].0, "ls", "{completed:?}");
        assert_eq!(
            events.started(),
            3,
            "one start per command, pipeline included"
        );

        manager.kill_process(process.id).await.expect("tab closes");
    }
}
