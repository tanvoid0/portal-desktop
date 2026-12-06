use crate::domains::projects::move_lock;
use crate::domains::terminal::shell_integration::{
    ShellIntegrationEvent, ShellIntegrationEventV2, ShellIntegrationParser,
};
use crate::domains::terminal::startup_cursor_query::StartupCursorQuery;
use crate::domains::terminal::types::*;
use crate::events::{EventSink, EventSinkExt};
use portable_pty::{CommandBuilder, MasterPty, NativePtySystem, PtySize, PtySystem};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Weak};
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
    writer: PtyWriter,
    /// zsh: temp ZDOTDIR directory; bash: temp rcfile. Deleted on teardown.
    temp_rc_path: Option<PathBuf>,
}

/// The PTY's stdin. `send_input` and the reader thread (which answers ConPTY's
/// startup cursor query) both write to it, so it is shared; the reader holds a
/// `Weak`, so removing the session still drops the writer.
type PtyWriter = Arc<std::sync::Mutex<Box<dyn Write + Send>>>;

pub type ProcessMap = Arc<Mutex<HashMap<String, TerminalProcess>>>;
type SessionMap = Arc<Mutex<HashMap<String, PtySessionResources>>>;

pub struct TerminalManager {
    processes: ProcessMap,
    sessions: SessionMap,
    command_interceptors: Arc<Mutex<Vec<CommandInterceptor>>>,
    output_parsers: Arc<Mutex<Vec<OutputParser>>>,
    /// Whether the reader thread answers ConPTY's startup cursor query itself
    /// (Windows only). Always true; only tests build a manager without it, to
    /// watch a shell that nobody answers.
    answer_startup_cursor_query: bool,
}

impl TerminalManager {
    pub fn new() -> Self {
        // Best-effort sweep of temp rc files left behind by crashed sessions
        // in a previous run (normal teardown deletes them per-session).
        sweep_stale_temp_rc();

        Self::without_sweep(true)
    }

    /// A manager with no temp-rc sweep (the sweep would delete every Portal
    /// session's rc files); tests pass false to watch a shell that nobody answers.
    fn without_sweep(answer_startup_cursor_query: bool) -> Self {
        Self {
            processes: Arc::new(Mutex::new(HashMap::new())),
            sessions: Arc::new(Mutex::new(HashMap::new())),
            command_interceptors: Arc::new(Mutex::new(Vec::new())),
            output_parsers: Arc::new(Mutex::new(Vec::new())),
            answer_startup_cursor_query,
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
        // On Windows `bash.exe` on PATH may be the WSL launcher in System32,
        // which is Linux bash: it cannot read a Windows rcfile path and is not
        // the "Git Bash" profile. Only Git's own bash gets the hooks.
        let git_bash = if cfg!(target_os = "windows") && requested_kind == ShellKind::Bash {
            find_git_bash()
        } else {
            None
        };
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
                    ShellKind::Bash => match &git_bash {
                        Some(path) => (path.to_string_lossy().to_string(), vec![]),
                        // Only WSL's launcher found: start it as always.
                        None => ("bash.exe".to_string(), vec![]),
                    },
                    ShellKind::Wsl => ("wsl.exe".to_string(), wsl_distro_args(&request.shell)?),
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
            let distro_args = if shell_kind == ShellKind::Wsl {
                wsl_distro_args(&request.shell)?
            } else {
                Vec::new()
            };
            shell_args = [distro_args, oneshot_shell_args(&shell_cmd, cmd)].concat();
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
        // Git Bash reads `$SHELL` as is, and a Windows path is not what it expects.
        ensure_env(
            "SHELL",
            if git_bash.is_some() {
                "bash.exe".to_string()
            } else {
                shell_cmd.clone()
            },
        );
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
                "{}ps_{}.ps1",
                rc_name_prefix(),
                process_id.replace('-', "_")
            ));

            std::fs::write(&ps_profile_path, POWERSHELL_OSC133_PROFILE).map_err(|e| {
                format!("Failed to write temporary PowerShell profile for OSC133 injection: {e}")
            })?;

            shell_args = powershell_interactive_args(&ps_profile_path);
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
                    "{}zsh_{}",
                    rc_name_prefix(),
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
            } else if shell_kind == ShellKind::Bash
                && requested_kind == ShellKind::Bash
                && (!cfg!(target_os = "windows") || git_bash.is_some())
            {
                let bash_rc_path = std::env::temp_dir().join(format!(
                    "{}bashrc_{}",
                    rc_name_prefix(),
                    process_id.replace('-', "_")
                ));

                // Git Bash on Windows gets its coloured `user@host MINGW64 cwd`
                // prompt from /etc/bash.bashrc, which `--rcfile` replaces, so
                // the script sources it itself.
                let bashrc = bash_osc133_rcfile(cfg!(target_os = "windows"));
                std::fs::write(&bash_rc_path, bashrc).map_err(|e| {
                    format!("Failed to write temporary bash rcfile for OSC133 injection: {e}")
                })?;
                create_history_scratch(&bash_rc_path).map_err(|e| {
                    format!("Failed to create the scratch file of the bash OSC133 hooks: {e}")
                })?;

                shell_args = bash_interactive_args(&bash_rc_path);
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

        #[cfg(windows)]
        enable_ctrl_c_for_children();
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
        let writer: PtyWriter = Arc::new(std::sync::Mutex::new(
            master
                .take_writer()
                .map_err(|e| format!("Failed to take PTY writer: {}", e))?,
        ));

        // Update metadata with the real PID / running status.
        let pid = child.process_id();
        {
            let mut processes = self.processes.lock().await;
            if let Some(proc) = processes.get_mut(&process_id) {
                proc.pid = pid;
                proc.status = "running".to_string();
            }
        }

        // The reader thread only borrows the writer, so closing the session still
        // drops it.
        let writer_for_reader = Arc::downgrade(&writer);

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
        // ConPTY only exists on Windows, and so does its startup cursor query.
        let startup_query = startup_query_for(
            &request,
            cfg!(target_os = "windows") && self.answer_startup_cursor_query,
        );
        let pid_for_thread = process_id.clone();
        let events_for_reader = Arc::clone(&events);
        std::thread::spawn(move || {
            pump_pty_output(
                reader,
                &pid_for_thread,
                &*events_for_reader,
                writer_for_reader,
                startup_query,
            );
        });

        // Start process monitoring (detects exit, reports real code, tears down).
        self.start_process_monitoring(process_id.clone(), events);

        Ok(process)
    }

    pub async fn send_input(&self, process_id: String, input: String) -> Result<(), String> {
        // NOTE: intentionally does NOT log `input` — it can contain secrets.
        let sessions = self.sessions.lock().await;

        let Some(session) = sessions.get(&process_id) else {
            return Err("No stdin handle found for process".to_string());
        };

        let mut writer = session
            .writer
            .lock()
            .map_err(|_| "Failed to send input: the stdin handle is poisoned".to_string())?;
        writer
            .write_all(input.as_bytes())
            .map_err(|e| format!("Failed to send input: {}", e))?;
        writer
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

/// The PTY reader thread: forwards a process's output until it ends or nobody is
/// listening, as shell-integration events and `terminal-output`.
///
/// With `startup_query` set it first takes conhost's startup cursor query out of
/// the stream and answers it on `writer` (see `startup_cursor_query`), so a shell
/// starts whether or not a terminal is attached to it.
fn pump_pty_output(
    mut reader: impl Read,
    process_id: &str,
    events: &dyn EventSink,
    writer: Weak<std::sync::Mutex<Box<dyn Write + Send>>>,
    mut startup_query: Option<StartupCursorQuery>,
) {
    let mut parser = ShellIntegrationParser::new();
    let mut buf = [0u8; 8192];
    loop {
        match reader.read(&mut buf) {
            Ok(0) => {
                release_held_output(&mut startup_query, &mut parser, events, process_id);
                // Flush any buffered shell-integration events.
                emit_shell_events(events, process_id, parser.flush());
                break;
            }
            Ok(n) => {
                let fed;
                let bytes: &[u8] = match startup_query.as_mut() {
                    Some(query) => {
                        fed = query.feed(&buf[..n]);
                        if fed.answer {
                            answer_startup_cursor_query(&writer, process_id, query.reply());
                        }
                        if query.is_done() {
                            startup_query = None;
                        }
                        &fed.pass
                    }
                    None => &buf[..n],
                };
                // Nobody listening ends the reader, but not before the startup query is
                // answered: until then the shell is blocked on it, and conhost may send
                // its first bytes in more than one read.
                if !bytes.is_empty()
                    && !forward_output(&mut parser, events, process_id, bytes)
                    && startup_query.is_none()
                {
                    break;
                }
            }
            Err(e) => {
                eprintln!("PTY read error for process {}: {}", process_id, e);
                release_held_output(&mut startup_query, &mut parser, events, process_id);
                break;
            }
        }
    }
}

/// The stream ended: what was held back while looking for the query is output too.
fn release_held_output(
    startup_query: &mut Option<StartupCursorQuery>,
    parser: &mut ShellIntegrationParser,
    events: &dyn EventSink,
    process_id: &str,
) {
    if let Some(held) = startup_query.as_mut().map(StartupCursorQuery::finish) {
        if !held.is_empty() {
            forward_output(parser, events, process_id, &held);
        }
    }
}

/// The filter for a new process's output, when it is to answer conhost's startup
/// cursor query. The answer is the position the creator gave for its terminal's
/// cursor (1;1 when it gave none), kept inside the PTY's own size.
fn startup_query_for(request: &CreateProcessRequest, enabled: bool) -> Option<StartupCursorQuery> {
    enabled.then(|| {
        StartupCursorQuery::at(
            request.cursor_row.unwrap_or(1).min(request.rows as u16),
            request.cursor_col.unwrap_or(1).min(request.cols as u16),
        )
    })
}

/// Emits one piece of output; false once nobody is listening.
fn forward_output(
    parser: &mut ShellIntegrationParser,
    events: &dyn EventSink,
    process_id: &str,
    bytes: &[u8],
) -> bool {
    let chunk = String::from_utf8_lossy(bytes).to_string();
    emit_shell_events(events, process_id, parser.process_output(&chunk));
    let output = TerminalOutput {
        process_id: process_id.to_string(),
        content: chunk,
        output_type: "stdout".to_string(),
        timestamp: chrono::Utc::now().to_rfc3339(),
    };
    events.emit("terminal-output", &output)
}

fn emit_shell_events(events: &dyn EventSink, process_id: &str, parsed: Vec<ShellIntegrationEvent>) {
    for event in parsed {
        events.emit("shell-integration-event", &event);
        let v2 = ShellIntegrationEventV2 {
            process_id: process_id.to_string(),
            event,
        };
        events.emit("shell-integration-event-v2", &v2);
    }
}

/// Writes `reply` to the PTY, the answer to conhost's startup cursor query. A failure is logged and
/// left at that: the reader goes on, and the shell that was not told stays
/// blocked, which the log line says.
fn answer_startup_cursor_query(
    writer: &Weak<std::sync::Mutex<Box<dyn Write + Send>>>,
    process_id: &str,
    reply: &[u8],
) {
    let Some(writer) = writer.upgrade() else {
        eprintln!(
            "PTY {process_id}: the startup cursor query was not answered, the session is already closed"
        );
        return;
    };
    let written = match writer.lock() {
        Ok(mut writer) => writer.write_all(reply).and_then(|()| writer.flush()),
        Err(_) => Err(std::io::Error::other("the stdin handle is poisoned")),
    };
    if let Err(e) = written {
        eprintln!(
            "PTY {process_id}: could not answer the startup cursor query, the shell will not start: {e}"
        );
    }
}

/// Windows: Ctrl+C is switched off for a process started with CREATE_NEW_PROCESS_GROUP
/// (what a Node `spawn(..., { detached: true })` does, as `scripts/ensure-portal.mjs`
/// does for the shared Portal), and every child inherits that. A PTY shell and the
/// commands in it then never get the CTRL_C_EVENT the ConPTY makes of a `\x03` (QA-320:
/// PowerShell and `ping` ignore it; Git Bash does not use the event). The flag is the
/// process's own, so clearing it before the shell is spawned gives the shell the
/// default; nothing else in Portal relies on ignoring Ctrl+C.
#[cfg(windows)]
fn enable_ctrl_c_for_children() {
    set_ctrl_c_ignored(false);
}

/// Sets or clears this process's "ignore CTRL+C" attribute, which children inherit.
#[cfg(windows)]
fn set_ctrl_c_ignored(ignored: bool) {
    #[link(name = "kernel32")]
    extern "system" {
        fn SetConsoleCtrlHandler(
            handler: Option<unsafe extern "system" fn(u32) -> i32>,
            add: i32,
        ) -> i32;
    }
    // SAFETY: no handler routine is the documented way to set or clear the
    // "ignore CTRL+C" attribute of this process; no pointer is passed.
    unsafe {
        SetConsoleCtrlHandler(None, ignored as i32);
    }
}

/// The PowerShell session hooks, sourced from a temp file at start-up (see
/// `powershell_interactive_args`). Loads the user's own profile first (we spawn with
/// -NoProfile), then wraps, not replaces, their prompt, waveterm-style.
const POWERSHELL_OSC133_PROFILE: &str = r#"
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

# Pre-exec hook: requires PSReadLine (loaded by default in console hosts). It wraps
# PSReadLine's own PSConsoleHostReadLine instead of calling [PSConsoleReadLine]::ReadLine
# itself: that method's overloads differ between versions (2.0.0 takes the runspace and
# the engine, 2.4.5 also wants the last command's status and has no shorter form), and a
# call that does not exist throws, so the host got no line, drew the prompt again, and
# the tab never ran anything (QA-314). The original reads `$?` first thing, so it has to
# be the first statement here, and a failure in our own markers must not eat the line.
if (Get-Command -Name Set-PSReadLineOption -ErrorAction SilentlyContinue) {
  $Global:__portal_original_readline = $function:PSConsoleHostReadLine
  if ($Global:__portal_original_readline) {
    function Global:PSConsoleHostReadLine {
      $line = & $Global:__portal_original_readline
      try {
        if ($line -and $line.Trim()) {
          __PortalOscWrite "A;$($ExecutionContext.SessionState.Path.CurrentLocation.Path)"
          __PortalOscWrite "C;$line"
        }
      } catch { }
      $line
    }
  }
}
"#;

/// How an interactive PowerShell tab is started: no profile of its own, then `profile`
/// dot-sourced as the initial command, and the shell stays.
fn powershell_interactive_args(profile: &Path) -> Vec<String> {
    vec![
        "-NoLogo".to_string(),
        "-NoProfile".to_string(),
        "-NoExit".to_string(),
        "-Command".to_string(),
        format!(". '{}'", profile.to_string_lossy()),
    ]
}

/// `-d <name>` when a WSL request names a distribution (`wsl.exe -d Ubuntu`,
/// `wsl --distribution Ubuntu`), nothing when it names none (WSL's default one).
/// A Windows Terminal "Ubuntu" profile is `wsl.exe -d Ubuntu`; dropping the name
/// would open whichever distribution happens to be the default (QA-317). The name
/// goes onto a command line, so only plain names are accepted, and a `-d` without
/// one is an error rather than a silent fall back to the default.
fn wsl_distro_args(shell: &str) -> Result<Vec<String>, String> {
    let mut words = shell.split_whitespace();
    while let Some(word) = words.next() {
        if word.eq_ignore_ascii_case("-d") || word.eq_ignore_ascii_case("--distribution") {
            let name = words.next().unwrap_or("").trim_matches('"');
            return if is_plain_distro_name(name) {
                Ok(vec!["-d".to_string(), name.to_string()])
            } else {
                Err(format!("`{name}` is not a valid WSL distribution name"))
            };
        }
    }
    Ok(Vec::new())
}

/// Letters, digits, `.`, `_` and `-`, starting with a letter or digit: what WSL
/// gives distributions (`Ubuntu`, `Ubuntu-22.04`, `docker-desktop`).
fn is_plain_distro_name(name: &str) -> bool {
    let mut chars = name.chars();
    chars.next().is_some_and(|c| c.is_ascii_alphanumeric())
        && chars.all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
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
    /// for the shells this OS can launch. The fallback reads each word's last
    /// path segment only, so a directory called `cmdr` never counts:
    /// `C:\tools\cmdr\sh.exe` is not cmd.
    fn requested(shell: &str) -> Self {
        let exact = Self::of_exe(shell);
        if exact != Self::Other {
            return exact;
        }
        let lower = shell.to_lowercase();
        let leaves: Vec<&str> = lower
            .split(|c: char| c.is_whitespace() || c == '"')
            .map(|word| word.rsplit(['/', '\\']).next().unwrap_or(word))
            .collect();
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
            .find(|(name, _)| leaves.iter().any(|leaf| leaf.contains(name)))
            .map_or(Self::Other, |(_, kind)| *kind)
    }
}

/// Whether `path` sits in a Windows folder that holds the WSL `bash.exe`
/// launcher (System32, SysWOW64, Sysnative, the WindowsApps alias folder) rather
/// than a Git Bash. Whole folder names, either slash, any case.
fn is_wsl_bash_launcher(path: &str) -> bool {
    path.split(['/', '\\']).any(|part| {
        matches!(
            part.to_ascii_lowercase().as_str(),
            "system32" | "syswow64" | "sysnative" | "windowsapps"
        )
    })
}

/// The first candidate that exists and is not the WSL launcher.
fn pick_git_bash(candidates: &[PathBuf], exists: impl Fn(&Path) -> bool) -> Option<PathBuf> {
    candidates
        .iter()
        .find(|path| exists(path) && !is_wsl_bash_launcher(&path.to_string_lossy()))
        .cloned()
}

/// Where Git for Windows' `bash.exe` can be: the installer's folders first (its
/// `bin\bash.exe` sets `MSYSTEM=MINGW64`, which the `usr\bin` one leaves empty),
/// then whatever is on PATH.
fn git_bash_candidates() -> Vec<PathBuf> {
    let mut candidates = Vec::new();
    for (var, tail) in [
        ("ProgramFiles", "Git\\bin\\bash.exe"),
        ("ProgramFiles(x86)", "Git\\bin\\bash.exe"),
        ("LOCALAPPDATA", "Programs\\Git\\bin\\bash.exe"),
    ] {
        if let Some(base) = std::env::var_os(var) {
            candidates.push(Path::new(&base).join(tail));
        }
    }
    if let Some(path) = std::env::var_os("PATH") {
        candidates.extend(std::env::split_paths(&path).map(|dir| dir.join("bash.exe")));
    }
    candidates
}

/// Git for Windows' bash, if installed. `bash.exe` alone is ambiguous on a
/// machine with WSL, so the Git Bash profile never goes through PATH blindly.
fn find_git_bash() -> Option<PathBuf> {
    pick_git_bash(&git_bash_candidates(), Path::exists)
}

/// Arguments that start an interactive bash on the hooks rcfile. `--norc` must
/// not be here: it switches `--rcfile` off too, so no hook was ever loaded (on
/// any OS). `-i` states what the PTY implies, since only an interactive shell
/// reads the rcfile; long options have to come before it.
fn bash_interactive_args(rcfile: &Path) -> Vec<String> {
    vec![
        "--noprofile".to_string(),
        "--rcfile".to_string(),
        rcfile.to_string_lossy().to_string(),
        "-i".to_string(),
    ]
}

/// The rcfile bash runs instead of its startup files: what plain `bash -i`
/// would read (`~/.bashrc`; on Windows `/etc/bash.bashrc` first, which `--rcfile`
/// would otherwise skip), then the OSC 133 hooks, wrapped around whatever the
/// user's rc left behind.
fn bash_osc133_rcfile(system_bashrc: bool) -> String {
    let system = if system_bashrc {
        "[ -f /etc/bash.bashrc ] && source /etc/bash.bashrc\n"
    } else {
        ""
    };
    format!("{system}{BASH_OSC133_HOOKS}")
}

/// The hooks, installed after the user's rc and around what it set:
///
/// - `$?` is read first thing in the precmd: any statement before it (even an
///   assignment) replaces it with its own status, and every command then
///   reports exit code 0 (QA-307). The precmd hands that status on, so the
///   user's own prompt commands see the `$?` they would have seen, unless
///   errexit is on, where a non-zero return would end the shell.
/// - A command's block opens from `PS0` (bash 4.4+), which bash expands once for
///   every line it is about to run, whatever the line is. The DEBUG trap cannot do
///   that: it does not fire in the shell itself for a subshell `( ... )` or a
///   function definition, so those never got a start and the next rows shifted
///   (QA-312). PS0 runs no command (a command substitution would fork, slow on
///   Windows, and could not set a variable): it prints the `A` marker with
///   `${PWD}`, and `${__portal_osc133_open=}` marks the block as open in the
///   shell itself. All of it sits in `${__portal_osc133_ready:+...}`, and only `arm`
///   sets that: a shell that lost our PROMPT_COMMAND (`source ~/.bashrc` assigning
///   it) prints no start that nothing would ever end. The ST terminator comes from a variable because a `\` before
///   `${` would escape it (the ESC and ST bytes are made with `printf -v`: a `$'\e'`
///   in a command word is shown as a real ESC by `$BASH_COMMAND`, and a user's DEBUG
///   trap that prints it would forge a marker). Older bash, or `shopt -u promptvars`,
///   has no PS0 and keeps the DEBUG trap as the start. So does, from the next prompt
///   on, a shell that switched `promptvars` off, replaced PS0, or no longer sends
///   stderr, where PS0 is printed, to the same place as stdout (`2>/dev/null`, a
///   stderr colouring filter): `arm` notices and takes our PS0 out.
/// - The DEBUG trap fires for each simple command (every pipeline stage, every
///   `&&` operand), so `__portal_osc133_ready` lets only the first one after a
///   prompt name the command; a second `C` would rename a block. Everything the
///   trap calls returns 0: under `set -e` a failing trap ends the shell, under
///   `shopt -s extdebug` it skips the command. With extdebug the trap also fires
///   inside our own functions, hence the FUNCNAME check.
/// - The command is named by what the user typed, from `history 1` (so a pipeline
///   or an `&&` list is not titled by its first simple command, QA-315, and the
///   title is the text the History row holds), and only when that entry is newer
///   than the prompt (`HISTCONTROL` can drop the line, `set +o history` stops it).
///   Otherwise it is `$BASH_COMMAND`. Only the first line is used, so a here-doc's
///   body never becomes a title. History is read through a file beside the rcfile
///   (`>|`, for noclobber): capturing `history`'s output would fork, and nothing else
///   prints it into a variable. It is parsed without `=~`, which would overwrite the
///   user's `BASH_REMATCH` before every command. The file is emptied again at once,
///   and the app creates it for its owner alone (`create_history_scratch`): a unix
///   temp dir is shared and a command line can carry a password.
/// - When the prompt comes back and the trap never fired, the command was one bash
///   runs without it (a subshell, a function definition): the precmd names it from
///   history, then closes the block. With PS0 the block was opened already, so the
///   subshell's own output is inside it; without PS0 the precmd opens it too, and a
///   typed comment line, which bash records but does not run, is reported as a
///   command with no output.
/// - An EXIT trap closes the block of a command that ends the shell (`exit 3`) with
///   the shell's status. It also deletes the history scratch file. The user's own
///   EXIT trap runs first, still seeing that status in `$?` (not under errexit),
///   so its output is inside the block.
/// - PROMPT_COMMAND becomes `precmd`, the user's entries, `arm`, in that order
///   for the string form and for the array form (bash 5.1+): the status is
///   captured before anything else runs, and the next command is only reported
///   once the user's entries are done. A string is joined with newlines so a
///   trailing `# comment` or `&` of the user's cannot swallow `arm`.
/// - A DEBUG or EXIT trap the user's rc set is kept: it runs first and, for
///   DEBUG, its status is the trap's status. It is read at the top level because
///   bash hides the DEBUG trap inside functions, and through a file because with
///   extdebug the trap runs inside `$(...)` too and would pollute the capture.
/// - The user's own `PS0` stays, after ours.
///
/// Not handled: a PROMPT_COMMAND, PS0 or trap the user changes after the rc has
/// run. A PROMPT_COMMAND that is assigned drops our entries: the line that did it
/// stays open until the shell exits, and nothing after it is reported. One that is
/// only added to (a tool at runtime) is outside the wrapper, and its commands may
/// be reported as the user's.
const BASH_OSC133_HOOKS: &str = r##"[ -f "$HOME/.bashrc" ] && source "$HOME/.bashrc"

__portal_osc133_ready=
__portal_osc133_hcmd=0
__portal_osc133_ps0=0
__portal_osc133_ps0text=
__portal_osc133_text=
printf -v __portal_osc133_ESC '\033'
printf -v __portal_osc133_ST '\033\\'
__portal_osc133_hf=${BASH_SOURCE[0]}.hist

__portal_osc133_preexec() {
  [ "$__portal_osc133_ready" = 1 ] || return 0
  case "${FUNCNAME[1]-}" in
    __portal_osc133_* ) return 0 ;;
  esac
  case "$BASH_COMMAND" in
    *__portal_osc133_* ) return 0 ;;
  esac
  # With PS0, a command line the user ran has announced itself: a trap firing before
  # that is not for one (end of input at the prompt, `$(__git_ps1)` under extdebug).
  if [ "$__portal_osc133_ps0" = 1 ] && [ -z "${__portal_osc133_open+x}" ]; then
    return 0
  fi
  __portal_osc133_ready=
  __portal_osc133_typed
  if [ "$__portal_osc133_ps0" != 1 ] && [ -z "${__portal_osc133_open+x}" ]; then
    __portal_osc133_open=1
    printf '\033]133;A;%s\033\\' "$PWD"
  fi
  printf '\033]133;C;%s\033\\' "${__portal_osc133_text:-${BASH_COMMAND//"$__portal_osc133_ESC"/}}"
  return 0
}

__portal_osc133_typed() {
  __portal_osc133_text=
  [ -o history ] || return 0
  local line= num=
  { HISTTIMEFORMAT= builtin history 1 >| "$__portal_osc133_hf" &&
    IFS= read -r -d '' line < "$__portal_osc133_hf"; } 2>/dev/null || :
  # The line may carry a secret: do not leave it on disk.
  { : >| "$__portal_osc133_hf"; } 2>/dev/null || :
  line=${line#"${line%%[![:space:]]*}"}
  num=${line%%[!0-9]*}
  if [ -n "$num" ] && (( 10#$num >= __portal_osc133_hcmd )); then
    line=${line#"$num"}
    line=${line#[* ] }
    line=${line%%$'\n'*}
    __portal_osc133_text=${line//"$__portal_osc133_ESC"/}
  fi
  return 0
}

__portal_osc133_ret() { return "$1"; }

__portal_osc133_precmd() {
  local st=$?
  if [ "$__portal_osc133_ready" = 1 ] &&
    { [ -n "${__portal_osc133_open+x}" ] || [ "$__portal_osc133_ps0" != 1 ]; }; then
    __portal_osc133_typed
    if [ -n "${__portal_osc133_open+x}" ] ||
      { [ "$__portal_osc133_ps0" != 1 ] && [ -n "$__portal_osc133_text" ]; }; then
      if [ -z "${__portal_osc133_open+x}" ]; then
        printf '\033]133;A;%s\033\\' "$PWD"
      fi
      if [ -n "$__portal_osc133_text" ]; then
        printf '\033]133;C;%s\033\\' "$__portal_osc133_text"
      fi
    fi
  fi
  __portal_osc133_ready=
  unset __portal_osc133_open
  printf '\033]133;B;%s\033\\' "$st"
  case $- in *e* ) return 0 ;; esac
  return "$st"
}

__portal_osc133_arm() {
  if [ "$__portal_osc133_ps0" = 1 ]; then
    if ! shopt -q promptvars || ! [ /dev/fd/1 -ef /dev/fd/2 ]; then
      PS0=${PS0-}
      PS0=${PS0//"$__portal_osc133_ps0text"/}
      __portal_osc133_ps0=0
    elif [[ ${PS0-} != *"$__portal_osc133_ps0text"* ]]; then
      __portal_osc133_ps0=0
    fi
  fi
  __portal_osc133_hcmd=${HISTCMD-0}
  __portal_osc133_ready=1
}

__portal_osc133_exit() {
  if [ -n "${__portal_osc133_open+x}" ]; then
    unset __portal_osc133_open
    printf '\033]133;B;%s\033\\' "$1"
  fi
  command rm -f -- "$__portal_osc133_hf"
  return 0
}

__portal_osc133_prev=
__portal_osc133_t=
__portal_osc133_f=${BASH_SOURCE[0]}.dbg
{ trap -p DEBUG >| "$__portal_osc133_f" && IFS= read -r -d '' __portal_osc133_t < "$__portal_osc133_f"; } 2>/dev/null || :
if [ -n "$__portal_osc133_t" ]; then
  eval "__portal_osc133_w=( $__portal_osc133_t )"
  __portal_osc133_prev=${__portal_osc133_w[2]-}
  unset __portal_osc133_w
fi
if [ -n "$__portal_osc133_prev" ]; then
  trap "$__portal_osc133_prev"$'\n''__portal_osc133_st=$?'$'\n''__portal_osc133_preexec'$'\n''__portal_osc133_ret "$__portal_osc133_st"' DEBUG
else
  trap '__portal_osc133_preexec' DEBUG
fi

__portal_osc133_prev=
__portal_osc133_t=
{ trap -p EXIT >| "$__portal_osc133_f" && IFS= read -r -d '' __portal_osc133_t < "$__portal_osc133_f"; } 2>/dev/null || :
command rm -f -- "$__portal_osc133_f"
if [ -n "$__portal_osc133_t" ]; then
  eval "__portal_osc133_w=( $__portal_osc133_t )"
  __portal_osc133_prev=${__portal_osc133_w[2]-}
  unset __portal_osc133_w
fi
__portal_osc133_t='__portal_osc133_xs=$?'$'\n''__portal_osc133_ready='
if [ -n "$__portal_osc133_prev" ]; then
  __portal_osc133_t+=$'\n''case $- in *e* ) ;; * ) __portal_osc133_ret "$__portal_osc133_xs" ;; esac'$'\n'"$__portal_osc133_prev"
fi
trap "$__portal_osc133_t"$'\n''__portal_osc133_exit "$__portal_osc133_xs"' EXIT
unset __portal_osc133_f __portal_osc133_t __portal_osc133_prev

if [ -z "${__portal_osc133_legacy-}" ] && shopt -q promptvars &&
  (( BASH_VERSINFO[0] > 4 || (BASH_VERSINFO[0] == 4 && BASH_VERSINFO[1] >= 4) )); then
  __portal_osc133_ps0=1
  printf -v __portal_osc133_ps0text '${__portal_osc133_ready:+\033]133;A;${PWD}${__portal_osc133_ST}${__portal_osc133_open=}}'
  PS0=$__portal_osc133_ps0text"${PS0-}"
fi

if [[ "$(declare -p PROMPT_COMMAND 2>/dev/null)" == "declare -a"* ]] &&
  (( BASH_VERSINFO[0] > 5 || (BASH_VERSINFO[0] == 5 && BASH_VERSINFO[1] >= 1) )); then
  PROMPT_COMMAND=(__portal_osc133_precmd "${PROMPT_COMMAND[@]}" __portal_osc133_arm)
else
  PROMPT_COMMAND="__portal_osc133_precmd"$'\n'"${PROMPT_COMMAND-}"$'\n''__portal_osc133_arm'
fi
"##;

/// The file the bash hooks read `history 1` through, beside the rcfile.
fn history_scratch_path(rcfile: &Path) -> PathBuf {
    let mut name = rcfile.as_os_str().to_owned();
    name.push(".hist");
    PathBuf::from(name)
}

/// Creates that file before the shell starts, readable by its owner alone. The
/// shell's `>|` truncates it and keeps the mode.
fn create_history_scratch(rcfile: &Path) -> std::io::Result<()> {
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    options.open(history_scratch_path(rcfile)).map(drop)
}

/// Delete a session's temp rc artifact (zsh ZDOTDIR dir or bash rcfile, and the
/// scratch file the bash hooks read history through, `<rcfile>.hist`: the shell
/// removes it when it exits, which a killed shell never does).
fn remove_temp_rc(path: Option<&Path>) {
    if let Some(path) = path {
        if path.is_dir() {
            let _ = std::fs::remove_dir_all(path);
        } else {
            let _ = std::fs::remove_file(path);
            let _ = std::fs::remove_file(history_scratch_path(path));
        }
    }
}

/// What every temp rc artifact's name starts with.
const RC_NAME_ROOT: &str = "portal_osc133_";

/// A build only writes, and sweeps, its own flavour: a release and a dev build
/// share the temp dir, and starting one must not delete the other's live rc.
fn rc_name_prefix() -> String {
    let flavour = if cfg!(debug_assertions) { "dev" } else { "rel" };
    format!("{RC_NAME_ROOT}{flavour}_")
}

/// Old names had no flavour. Whose they are is unknown, so only those old
/// enough to be a crash leftover go.
const LEGACY_RC_MIN_AGE: std::time::Duration = std::time::Duration::from_secs(24 * 60 * 60);

/// Whether the sweep deletes a temp entry called `name` that is `age` old.
fn is_stale_rc(name: &str, age: std::time::Duration, own_prefix: &str) -> bool {
    if name.starts_with(own_prefix) {
        return true;
    }
    let flavoured = ["dev_", "rel_"]
        .iter()
        .any(|flavour| name.starts_with(&format!("{RC_NAME_ROOT}{flavour}")));
    name.starts_with(RC_NAME_ROOT) && !flavoured && age >= LEGACY_RC_MIN_AGE
}

/// On startup, delete this build's OSC133 temp rc artifacts left by crashed
/// sessions, and unflavoured ones from before the flavours that are a day old.
fn sweep_stale_temp_rc() {
    sweep_stale_temp_rc_in(&std::env::temp_dir(), &rc_name_prefix());
}

fn sweep_stale_temp_rc_in(dir: &Path, own_prefix: &str) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let age = entry
            .metadata()
            .and_then(|meta| meta.modified())
            .ok()
            .and_then(|modified| modified.elapsed().ok())
            .unwrap_or_default();
        if is_stale_rc(&name.to_string_lossy(), age, own_prefix) {
            let path = entry.path();
            if path.is_dir() {
                let _ = std::fs::remove_dir_all(&path);
            } else {
                let _ = std::fs::remove_file(&path);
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
    fn a_wsl_profile_keeps_its_distribution() {
        let args = |shell: &str| wsl_distro_args(shell).unwrap();
        assert_eq!(args("wsl.exe"), Vec::<String>::new());
        assert_eq!(args("wsl.exe -d Ubuntu"), ["-d", "Ubuntu"]);
        assert_eq!(args("wsl.exe -D Ubuntu-22.04"), ["-d", "Ubuntu-22.04"]);
        assert_eq!(
            args("wsl --distribution docker-desktop"),
            ["-d", "docker-desktop"]
        );
        assert_eq!(args("wsl.exe -d \"Debian\" --cd ~"), ["-d", "Debian"]);
    }

    #[test]
    fn a_wsl_distribution_must_be_a_plain_name() {
        for shell in [
            "wsl.exe -d",
            "wsl.exe -d \"\"",
            "wsl.exe -d Ubuntu;calc",
            "wsl.exe -d ..\\x",
            "wsl.exe -d -u",
            "wsl.exe -d Ubuntu&calc",
        ] {
            assert!(wsl_distro_args(shell).is_err(), "{shell:?}");
        }
    }

    #[test]
    fn requested_never_matches_inside_a_directory_name() {
        // Only the executable's own name counts, not the folders on the way.
        for path in [
            r"C:\tools\cmdr\sh.exe",
            r"C:\cmdr\nu.exe",
            r"C:\Users\bash\dash.exe",
            r"C:\pwsh-tools\tcsh.exe",
            "/home/zsh/bin/tcsh",
            r#""C:\Program Files\wsl-utils\ksh.exe" -l"#,
        ] {
            assert_eq!(ShellKind::requested(path), ShellKind::Other, "{path:?}");
        }
        // ... while a profile name or command line is still read as before.
        assert_eq!(ShellKind::requested("Git Bash"), ShellKind::Bash);
        assert_eq!(
            ShellKind::requested(r"C:\Program Files\Git\bin\bash.exe -li"),
            ShellKind::Bash
        );
        assert_eq!(
            ShellKind::requested(r#""C:\cmdr\bash.exe" -li"#),
            ShellKind::Bash
        );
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
            find_git_bash()?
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

    /// (major, minor) of `bash`.
    fn bash_version(bash: &Path) -> (u32, u32) {
        let out = std::process::Command::new(bash)
            .args(["-c", "echo ${BASH_VERSINFO[0]} ${BASH_VERSINFO[1]}"])
            .output()
            .expect("bash runs");
        let text = String::from_utf8_lossy(&out.stdout).to_string();
        let mut parts = text.split_whitespace().map(|n| n.parse().unwrap_or(0));
        (parts.next().unwrap_or(0), parts.next().unwrap_or(0))
    }

    /// What an interactive bash printed, and the parser's reading of it.
    struct BashRun {
        stdout: String,
        events: Vec<ShellIntegrationEvent>,
    }

    impl BashRun {
        fn started(&self) -> usize {
            self.events
                .iter()
                .filter(|e| matches!(e, ShellIntegrationEvent::CommandStarted(_)))
                .count()
        }

        /// (command, exit code) of every block the shell reported complete.
        fn completed(&self) -> Vec<(String, Option<i32>)> {
            self.events
                .iter()
                .filter_map(|e| match e {
                    ShellIntegrationEvent::CommandCompleted(block) => {
                        Some((block.command.clone(), block.exit_code))
                    }
                    _ => None,
                })
                .collect()
        }

        /// What the shell printed inside the block of `command`, between its start and end.
        fn output_of(&self, command: &str) -> Option<String> {
            self.events.iter().find_map(|e| match e {
                ShellIntegrationEvent::CommandCompleted(block) if block.command == command => {
                    Some(block.output.clone())
                }
                _ => None,
            })
        }
    }

    /// Run `lines` through an interactive bash started with the arguments
    /// `create_process` uses, on the generated rcfile, with `user_bashrc` as the
    /// user's `~/.bashrc`; feed what it printed to the real parser, as the
    /// reader thread does.
    fn run_through_bash(bash: &Path, user_bashrc: &str, lines: &str) -> BashRun {
        use std::io::Write;
        use std::process::{Command, Stdio};

        let dir = tempfile::tempdir().expect("temp dir");
        // A $HOME of its own keeps the developer's ~/.bashrc out of the run.
        let home = dir.path().join("home");
        std::fs::create_dir(&home).unwrap();
        // PS0 is printed on stderr, as the PTY of a real tab would carry it: send it to the
        // same pipe, in order, so the parser sees what a terminal would.
        std::fs::write(home.join(".bashrc"), format!("exec 2>&1\n{user_bashrc}")).unwrap();
        let rc_path = dir.path().join("rc");
        std::fs::write(&rc_path, bash_osc133_rcfile(cfg!(target_os = "windows"))).unwrap();

        let mut child = Command::new(bash)
            .args(bash_interactive_args(&rc_path))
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

        let stdout = String::from_utf8_lossy(&out.stdout).to_string();
        let mut parser = ShellIntegrationParser::new();
        let mut events = parser.process_output(&stdout);
        events.extend(parser.flush());
        BashRun { stdout, events }
    }

    fn done(command: &str, code: i32) -> (String, Option<i32>) {
        (command.to_string(), Some(code))
    }

    #[test]
    fn bash_hooks_report_each_command_once_with_its_real_exit_status() {
        let Some(bash) = test_bash() else {
            eprintln!("skipped: no bash to run the generated rcfile");
            return;
        };
        // A pipeline and `&&` run several simple commands: still one report each,
        // named by what was typed (QA-315), not by the first simple command.
        let run = run_through_bash(
            &bash,
            "",
            "false\ntrue\ntrue | false\ntrue && false\nexit\n",
        );
        assert_eq!(
            run.completed(),
            [
                done("false", 1),
                done("true", 0),
                done("true | false", 1),
                done("true && false", 1),
                // `exit` ends the shell: the EXIT trap closes its block with the
                // shell's status (the `true && false` before it failed).
                done("exit", 1)
            ],
            "{:?}",
            run.events
        );
        assert_eq!(run.started(), 5, "{:?}", run.events);
    }

    #[test]
    fn bash_hooks_do_not_end_a_shell_running_with_errexit_and_nounset() {
        let Some(bash) = test_bash() else {
            return;
        };
        // A DEBUG trap or prompt command that returns non-zero ends such a shell.
        let run = run_through_bash(
            &bash,
            "set -eu\n",
            "echo alive-1\ntrue\n\necho alive-2\nexit\n",
        );
        assert_eq!(
            run.completed(),
            [
                done("echo alive-1", 0),
                done("true", 0),
                done("echo alive-2", 0),
                done("exit", 0)
            ],
            "{:?}",
            run.events
        );
        assert!(run.stdout.contains("alive-2"), "{}", run.stdout);
    }

    #[test]
    fn bash_hooks_do_not_skip_commands_under_extdebug() {
        let Some(bash) = test_bash() else {
            return;
        };
        // With extdebug a non-zero DEBUG trap skips the command it fired for,
        // and the trap also fires inside our own functions.
        let run = run_through_bash(
            &bash,
            "shopt -s extdebug\n",
            "echo ran-one\n\nfalse\ntrue | false\nexit\n",
        );
        assert!(run.stdout.contains("ran-one"), "{}", run.stdout);
        assert_eq!(
            run.completed(),
            [
                done("echo ran-one", 0),
                done("false", 1),
                done("true | false", 1),
                done("exit", 1)
            ],
            "{:?}",
            run.events
        );
        assert_eq!(run.started(), 4, "{:?}", run.events);
    }

    #[test]
    fn bash_hooks_keep_a_string_prompt_command_after_the_status_capture() {
        let Some(bash) = test_bash() else {
            return;
        };
        let rc = r#"PROMPT_COMMAND='echo "user:$?"'"#;
        let run = run_through_bash(&bash, rc, "false\ntrue\nexit\n");
        assert_eq!(
            run.completed(),
            [done("false", 1), done("true", 0), done("exit", 0)],
            "{:?}",
            run.events
        );
        // The user's command runs after our report and still sees the real `$?`.
        assert!(
            run.stdout.contains("\x1b]133;B;1\x1b\\user:1"),
            "{:?}",
            run.stdout
        );
        assert!(
            run.stdout.contains("\x1b]133;B;0\x1b\\user:0"),
            "{:?}",
            run.stdout
        );
    }

    #[test]
    fn bash_hooks_keep_every_entry_of_an_array_prompt_command() {
        let Some(bash) = test_bash() else {
            return;
        };
        if bash_version(&bash) < (5, 1) {
            eprintln!("skipped: PROMPT_COMMAND is not an array before bash 5.1");
            return;
        }
        // Entries after ours used to run once the hook was armed, so each of
        // them was reported as the user's next command.
        let rc = "PROMPT_COMMAND=('echo \"first:$?\"' 'echo second' 'echo third')\n";
        let run = run_through_bash(&bash, rc, "false\ntrue\nexit\n");
        assert_eq!(
            run.completed(),
            [done("false", 1), done("true", 0), done("exit", 0)],
            "{:?}",
            run.events
        );
        assert_eq!(run.started(), 3, "{:?}", run.events);
        let after_false = "\x1b]133;B;1\x1b\\first:1";
        let at = run.stdout.find(after_false).expect("first entry after B");
        let rest = &run.stdout[at..];
        assert!(
            rest.find("second").unwrap() < rest.find("third").unwrap(),
            "{rest:?}"
        );
    }

    #[test]
    fn bash_hooks_chain_a_debug_trap_the_user_set() {
        let Some(bash) = test_bash() else {
            return;
        };
        let rc = r#"trap 'printf "<ud:%s>" "$BASH_COMMAND"' DEBUG"#;
        let run = run_through_bash(&bash, rc, "false\ntrue | false\nexit\n");
        // The user's trap still runs for their commands ...
        assert!(run.stdout.contains("<ud:false>"), "{:?}", run.stdout);
        assert!(run.stdout.contains("<ud:true>"), "{:?}", run.stdout);
        // ... and the hooks still report them once.
        assert_eq!(
            run.completed(),
            [done("false", 1), done("true | false", 1), done("exit", 1)],
            "{:?}",
            run.events
        );
        assert_eq!(run.started(), 3, "{:?}", run.events);
    }

    #[test]
    fn bash_hooks_pass_the_user_debug_trap_status_on_for_extdebug() {
        let Some(bash) = test_bash() else {
            return;
        };
        // extdebug: the user's trap returning non-zero skips `echo skipme`.
        let rc = "shopt -s extdebug\ntrap '[ \"$BASH_COMMAND\" != \"echo skipme\" ]' DEBUG\n";
        let run = run_through_bash(&bash, rc, "echo skipme\necho kept\nexit\n");
        // The report names the command; what follows it is its own output.
        assert!(
            !run.stdout.contains("echo skipme\x1b\\skipme"),
            "{:?}",
            run.stdout
        );
        assert!(
            run.stdout.contains("echo kept\x1b\\kept"),
            "{:?}",
            run.stdout
        );
    }

    /// Commands that bash runs without firing the DEBUG trap in the shell itself, and `exit`.
    const QA312_LINES: &str =
        "(exit 3)\necho qa312-after-1\ntrue | false\nf() { echo from-f; }\nf\n\
        (echo from-subshell; exit 2)\n# a comment\n\nexit 5\n";

    fn qa312_expected() -> [(String, Option<i32>); 7] {
        [
            done("(exit 3)", 3),
            done("echo qa312-after-1", 0),
            done("true | false", 1),
            done("f() { echo from-f; }", 0),
            done("f", 0),
            done("(echo from-subshell; exit 2)", 2),
            done("exit 5", 5),
        ]
    }

    #[test]
    fn bash_hooks_report_subshells_function_definitions_and_exit() {
        let Some(bash) = test_bash() else {
            return;
        };
        // Without PS0 a comment line is reported as a command (see the test below).
        let has_ps0 = bash_version(&bash) >= (4, 4);
        let lines = if has_ps0 {
            QA312_LINES.to_string()
        } else {
            QA312_LINES.replace("# a comment\n", "")
        };
        let run = run_through_bash(&bash, "", &lines);
        // QA-312: a subshell and a function definition used to get no start, so the
        // next rows shifted; `exit` ended the shell with its block open. A comment
        // line and an empty line run nothing and open no block.
        assert_eq!(run.completed(), qa312_expected(), "{:?}", run.events);
        assert_eq!(run.started(), 7, "{:?}", run.events);
        if has_ps0 {
            // PS0 opens the block before the command runs, so a subshell's own output is
            // in it (the precmd alone would only name the command once it was over).
            assert_eq!(
                run.output_of("(echo from-subshell; exit 2)")
                    .map(|out| out.contains("from-subshell")),
                Some(true),
                "{:?}",
                run.events
            );
        }
    }

    #[test]
    fn bash_hooks_report_the_same_without_ps0() {
        let Some(bash) = test_bash() else {
            return;
        };
        // The path for bash before 4.4, forced: the DEBUG trap opens blocks, and the precmd
        // names and opens the ones the trap never saw. A comment line counts as a command
        // there (bash records it but runs nothing), so it is left out of this run.
        let lines = QA312_LINES.replace("# a comment\n", "");
        let run = run_through_bash(&bash, "__portal_osc133_legacy=1\n", &lines);
        assert_eq!(run.completed(), qa312_expected(), "{:?}", run.events);
        assert_eq!(run.started(), 7, "{:?}", run.events);
    }

    #[test]
    fn bash_hooks_name_a_command_by_what_was_typed_only_when_history_kept_it() {
        let Some(bash) = test_bash() else {
            return;
        };
        // A line starting with a space, or a repeat of the last one, is not recorded
        // (HISTCONTROL): `history 1` would then be an older command, so the trap's own
        // text is used, and a subshell has none. HISTTIMEFORMAT must not leak into it.
        let rc = "HISTCONTROL=ignoreboth\nHISTTIMEFORMAT='%F %T '\n";
        let run = run_through_bash(
            &bash,
            rc,
            " true | false\n(exit 3)\n(exit 3)\ntrue && false\nexit\n",
        );
        assert_eq!(
            run.completed(),
            [
                done("true", 1),
                done("(exit 3)", 3),
                done("", 3),
                done("true && false", 1),
                done("exit", 1)
            ],
            "{:?}",
            run.events
        );
        assert_eq!(run.started(), 5, "{:?}", run.events);
    }

    #[test]
    fn bash_hooks_fall_back_to_the_trap_when_ps0_was_replaced() {
        let Some(bash) = test_bash() else {
            return;
        };
        // A prompt command of the user's that wipes PS0 after the rc ran: the next
        // `arm` sees it, and the DEBUG trap opens the blocks again.
        let run = run_through_bash(
            &bash,
            "PROMPT_COMMAND='PS0='\n",
            "false\n(exit 3)\nexit 4\n",
        );
        assert_eq!(
            run.completed(),
            [done("false", 1), done("(exit 3)", 3), done("exit 4", 4)],
            "{:?}",
            run.events
        );
        assert_eq!(run.started(), 3, "{:?}", run.events);
    }

    #[test]
    fn bash_hooks_start_no_block_once_the_prompt_command_was_replaced() {
        let Some(bash) = test_bash() else {
            return;
        };
        // `source ~/.bashrc` that assigns PROMPT_COMMAND drops `precmd` and `arm`: a start
        // that nothing ends would leave every later command running forever.
        let run = run_through_bash(&bash, "", "PROMPT_COMMAND=:\nfalse\n(exit 3)\nexit\n");
        // Only the line that did it, which the EXIT trap closes when the shell goes.
        assert_eq!(run.started(), 1, "{:?}", run.events);
        assert_eq!(
            run.completed(),
            [done("PROMPT_COMMAND=:", 3)],
            "{:?}",
            run.events
        );
    }

    #[test]
    fn bash_hooks_start_blocks_from_the_trap_when_stderr_goes_elsewhere() {
        let Some(bash) = test_bash() else {
            return;
        };
        // PS0 is written to stderr, `C` and `B` to stdout: with stderr redirected the
        // start never arrived and every command was left with an end alone.
        let expected = [done("false", 1), done("(exit 3)", 3), done("exit 4", 4)];
        let from_rc = run_through_bash(&bash, "exec 2>/dev/null\n", "false\n(exit 3)\nexit 4\n");
        assert_eq!(from_rc.completed(), expected, "{:?}", from_rc.events);
        assert_eq!(from_rc.started(), 3, "{:?}", from_rc.events);

        let typed = run_through_bash(&bash, "", "exec 2>/dev/null\nfalse\n(exit 3)\nexit 4\n");
        let mut after_exec = vec![done("exec 2>/dev/null", 0)];
        after_exec.extend(expected);
        assert_eq!(typed.completed(), after_exec, "{:?}", typed.events);
        assert_eq!(typed.started(), 4, "{:?}", typed.events);
    }

    #[test]
    fn bash_hooks_do_not_trip_nounset_when_history_cannot_be_read() {
        let Some(bash) = test_bash() else {
            return;
        };
        // A scratch file that cannot be written left `line` unset: under `set -u` the
        // trap raised "unbound variable" and the user's command was thrown away.
        let rc = "set -u\nPROMPT_COMMAND='__portal_osc133_hf=/no/such/dir/x'\n";
        let run = run_through_bash(&bash, rc, "echo ran-$((40+2))\n(exit 3)\nexit\n");
        assert!(run.stdout.contains("ran-42"), "{:?}", run.stdout);
        assert!(!run.stdout.contains("unbound variable"), "{:?}", run.stdout);
        let codes: Vec<_> = run.completed().into_iter().map(|(_, code)| code).collect();
        assert_eq!(codes, [Some(0), Some(3), Some(3)], "{:?}", run.events);
    }

    #[test]
    fn the_history_scratch_file_is_for_its_owner_and_goes_with_the_rcfile() {
        let dir = tempfile::tempdir().expect("temp dir");
        let rc = dir.path().join("rc");
        std::fs::write(&rc, "x").unwrap();
        create_history_scratch(&rc).expect("scratch file");
        let scratch = dir.path().join("rc.hist");
        assert!(scratch.is_file());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(&scratch).unwrap().permissions().mode();
            assert_eq!(mode & 0o777, 0o600);
        }
        // A killed shell never runs its EXIT trap.
        remove_temp_rc(Some(&rc));
        assert!(!scratch.exists() && !rc.exists());
    }

    #[test]
    fn bash_hooks_leave_no_command_line_in_the_scratch_file() {
        let Some(bash) = test_bash() else {
            return;
        };
        // The trap has just read the line that does the checking.
        let run = run_through_bash(
            &bash,
            "",
            "F=$__portal_osc133_hf\n[ -s \"$F\" ] || echo empty-$((40+2))\nexit\n",
        );
        assert!(run.stdout.contains("empty-42"), "{:?}", run.stdout);
    }

    #[test]
    fn bash_hooks_run_the_users_exit_trap_before_closing_the_block() {
        let Some(bash) = test_bash() else {
            return;
        };
        let run = run_through_bash(
            &bash,
            "trap 'echo user-exit-trap' EXIT\n",
            "false\nexit 7\n",
        );
        assert_eq!(
            run.completed(),
            [done("false", 1), done("exit 7", 7)],
            "{:?}",
            run.events
        );
        // The user's trap ran, inside the block, and the shell kept its status.
        let out = run.output_of("exit 7").unwrap_or_default();
        assert!(out.contains("user-exit-trap"), "{out:?}");
    }

    #[test]
    fn bash_hooks_do_not_name_commands_after_a_stale_history_entry() {
        let Some(bash) = test_bash() else {
            return;
        };
        // With history off the last entry is `set +o history`: the title must not be it.
        let run = run_through_bash(
            &bash,
            "",
            "set +o history\n(exit 2)\necho two | cat\nexit\n",
        );
        assert_eq!(
            run.completed(),
            [
                done("set +o history", 0),
                done("", 2),
                done("echo two", 0),
                done("exit", 0)
            ],
            "{:?}",
            run.events
        );
    }

    #[test]
    fn bash_hooks_name_commands_under_noclobber() {
        let Some(bash) = test_bash() else {
            return;
        };
        // The history scratch file exists from the second command on.
        let run = run_through_bash(
            &bash,
            "set -o noclobber\n",
            "true | false\n(exit 3)\ntrue && false\nexit\n",
        );
        assert_eq!(
            run.completed(),
            [
                done("true | false", 1),
                done("(exit 3)", 3),
                done("true && false", 1),
                done("exit", 1)
            ],
            "{:?}",
            run.events
        );
    }

    #[test]
    fn bash_hooks_leave_the_users_bash_rematch_alone() {
        let Some(bash) = test_bash() else {
            return;
        };
        let run = run_through_bash(
            &bash,
            "",
            "[[ abc =~ (b) ]]\necho \"m=${BASH_REMATCH[1]}\"\nexit\n",
        );
        assert!(run.stdout.contains("m=b"), "{:?}", run.stdout);
    }

    #[test]
    fn bash_hooks_let_the_users_exit_trap_see_the_exit_status() {
        let Some(bash) = test_bash() else {
            return;
        };
        let run = run_through_bash(&bash, "trap 'echo status=$?' EXIT\n", "exit 3\n");
        assert!(run.stdout.contains("status=3"), "{:?}", run.stdout);
        assert_eq!(run.completed(), [done("exit 3", 3)], "{:?}", run.events);
    }

    #[test]
    fn bash_hooks_title_a_here_doc_by_its_first_line() {
        let Some(bash) = test_bash() else {
            return;
        };
        let run = run_through_bash(&bash, "", "cat <<X\nhunter2-body\nX\nexit\n");
        let titles: Vec<_> = run.completed().into_iter().map(|(c, _)| c).collect();
        assert_eq!(titles, ["cat <<X", "exit"], "{:?}", run.events);
    }

    #[test]
    fn bash_hooks_stop_cleanly_when_the_input_ends_at_the_prompt() {
        let Some(bash) = test_bash() else {
            return;
        };
        // Ctrl-D: the trap fires for the shell's own exit with the last command still in
        // `$BASH_COMMAND`. With PS0 that is not mistaken for a command.
        if bash_version(&bash) < (4, 4) {
            return;
        }
        let run = run_through_bash(&bash, "", "true\n");
        let named = run
            .events
            .iter()
            .filter(|e| matches!(e, ShellIntegrationEvent::CommandDetected(_)))
            .count();
        assert_eq!(run.completed(), [done("true", 0)], "{:?}", run.events);
        assert_eq!((run.started(), named), (1, 1), "{:?}", run.events);
    }

    #[test]
    fn bash_hooks_take_their_ps0_out_when_promptvars_goes_off() {
        let Some(bash) = test_bash() else {
            return;
        };
        // Without promptvars PS0 is printed as it is: the marker would never end.
        let run = run_through_bash(
            &bash,
            "",
            "shopt -u promptvars\n(echo visible; exit 2)\nexit\n",
        );
        assert!(!run.stdout.contains("${PWD}"), "{:?}", run.stdout);
        assert_eq!(
            run.completed(),
            [
                done("shopt -u promptvars", 0),
                done("(echo visible; exit 2)", 2),
                done("exit", 2)
            ],
            "{:?}",
            run.events
        );
    }

    #[test]
    fn bash_hooks_start_with_ps0_where_bash_has_it_and_say_so_in_the_rcfile() {
        let rc = bash_osc133_rcfile(false);
        let user = rc.find("$HOME/.bashrc").expect("user bashrc sourced");
        let trap = rc
            .find("trap '__portal_osc133_preexec' DEBUG")
            .expect("DEBUG trap set");
        let ps0 = rc.find("PS0=$__portal_osc133_ps0text").expect("PS0 set");
        let prompt = rc.find("PROMPT_COMMAND=").expect("PROMPT_COMMAND set");
        // After the user's rc, so the user's PS0 is the one it chains to.
        assert!(user < trap && trap < ps0 && ps0 < prompt, "{rc}");
        assert!(rc.contains("\"${PS0-}\""), "the user's PS0 must stay: {rc}");
        // The terminator comes from a variable: a `\` written before `${` would escape the `$`
        // (and the expansion, with it the "open" mark, would never run).
        assert!(rc.contains("${PWD}${__portal_osc133_ST}${__portal_osc133_open=}"));
        assert!(!rc.contains("\\${"), "{rc}");
    }

    #[test]
    fn git_bash_is_never_the_wsl_launcher() {
        for launcher in [
            "C:\\Windows\\System32\\bash.exe",
            "c:\\windows\\system32\\BASH.EXE",
            "C:/Windows/System32/bash.exe",
            "C:\\Windows\\SysWOW64\\bash.exe",
            "C:\\Windows\\Sysnative\\bash.exe",
            "C:\\Users\\a\\AppData\\Local\\Microsoft\\WindowsApps\\bash.exe",
            "C:\\Program Files\\WindowsApps\\Canonical.Ubuntu\\bash.exe",
        ] {
            assert!(is_wsl_bash_launcher(launcher), "{launcher}");
        }
        for git in [
            "C:\\Program Files\\Git\\bin\\bash.exe",
            "C:\\Program Files (x86)\\Git\\bin\\bash.exe",
            "C:\\Users\\a\\AppData\\Local\\Programs\\Git\\bin\\bash.exe",
            "C:\\Program Files\\Git\\usr\\bin\\bash.exe",
            "D:\\tools\\msys64\\usr\\bin\\bash.exe",
            // Only a whole folder name counts.
            "C:\\tools\\system32-tools\\bash.exe",
        ] {
            assert!(!is_wsl_bash_launcher(git), "{git}");
        }
    }

    #[test]
    fn git_bash_resolution_takes_the_first_installed_non_wsl_candidate() {
        let candidates: Vec<PathBuf> = [
            "C:\\Program Files\\Git\\bin\\bash.exe",
            "C:\\Program Files (x86)\\Git\\bin\\bash.exe",
            "C:\\Users\\a\\AppData\\Local\\Programs\\Git\\bin\\bash.exe",
            "C:\\Windows\\System32\\bash.exe",
            "C:\\Users\\a\\AppData\\Local\\Microsoft\\WindowsApps\\bash.exe",
            "D:\\msys64\\usr\\bin\\bash.exe",
        ]
        .iter()
        .map(PathBuf::from)
        .collect();
        let installed = |present: &'static [&'static str]| {
            move |path: &Path| present.contains(&&*path.to_string_lossy())
        };

        // The Program Files install wins over everything else that exists.
        assert_eq!(
            pick_git_bash(
                &candidates,
                installed(&[
                    "C:\\Windows\\System32\\bash.exe",
                    "C:\\Program Files\\Git\\bin\\bash.exe",
                    "D:\\msys64\\usr\\bin\\bash.exe",
                ])
            ),
            Some(PathBuf::from("C:\\Program Files\\Git\\bin\\bash.exe"))
        );
        // A per-user install is found when there is no machine-wide one.
        assert_eq!(
            pick_git_bash(
                &candidates,
                installed(&[
                    "C:\\Windows\\System32\\bash.exe",
                    "C:\\Users\\a\\AppData\\Local\\Programs\\Git\\bin\\bash.exe",
                ])
            ),
            Some(PathBuf::from(
                "C:\\Users\\a\\AppData\\Local\\Programs\\Git\\bin\\bash.exe"
            ))
        );
        // A PATH hit outside the WSL folders counts, listed after the installs.
        assert_eq!(
            pick_git_bash(
                &candidates,
                installed(&[
                    "C:\\Windows\\System32\\bash.exe",
                    "D:\\msys64\\usr\\bin\\bash.exe"
                ])
            ),
            Some(PathBuf::from("D:\\msys64\\usr\\bin\\bash.exe"))
        );
        // Only WSL's launchers: no Git Bash, so the tab starts as it always did.
        assert_eq!(
            pick_git_bash(
                &candidates,
                installed(&[
                    "C:\\Windows\\System32\\bash.exe",
                    "C:\\Users\\a\\AppData\\Local\\Microsoft\\WindowsApps\\bash.exe",
                ])
            ),
            None
        );
        assert_eq!(pick_git_bash(&candidates, installed(&[])), None);
        assert_eq!(pick_git_bash(&[], installed(&[])), None);
    }

    #[test]
    fn bash_args_never_switch_the_rcfile_off() {
        let args = bash_interactive_args(Path::new("/tmp/portal_osc133_dev_bashrc_x"));
        assert_eq!(
            args,
            [
                "--noprofile",
                "--rcfile",
                "/tmp/portal_osc133_dev_bashrc_x",
                "-i"
            ]
        );
        assert!(!args.iter().any(|a| a == "--norc" || a == "--posix"));
    }

    #[test]
    fn temp_rc_names_carry_the_build_flavour() {
        let prefix = rc_name_prefix();
        assert!(prefix.starts_with("portal_osc133_"), "{prefix}");
        assert_eq!(
            prefix,
            if cfg!(debug_assertions) {
                "portal_osc133_dev_"
            } else {
                "portal_osc133_rel_"
            }
        );
    }

    #[test]
    fn sweep_takes_only_its_own_flavour_and_day_old_unflavoured_leftovers() {
        use std::time::Duration;
        let own = "portal_osc133_dev_";
        let day = Duration::from_secs(24 * 60 * 60);
        let fresh = Duration::from_secs(5);
        // Own flavour: always, however new (a crashed session of this build).
        assert!(is_stale_rc("portal_osc133_dev_bashrc_1", fresh, own));
        assert!(is_stale_rc("portal_osc133_dev_zsh_1", fresh, own));
        // The other build's live files are left alone, however old.
        assert!(!is_stale_rc("portal_osc133_rel_bashrc_1", fresh, own));
        assert!(!is_stale_rc("portal_osc133_rel_ps_1.ps1", day * 30, own));
        // Unflavoured names from before: only once a day old.
        assert!(!is_stale_rc("portal_osc133_bashrc_1", fresh, own));
        assert!(!is_stale_rc("portal_osc133_bashrc_1", day - fresh, own));
        assert!(is_stale_rc("portal_osc133_bashrc_1", day, own));
        assert!(is_stale_rc("portal_osc133_ps_1.ps1", day * 3, own));
        // Not ours at all.
        assert!(!is_stale_rc("notes.txt", day * 30, own));
        assert!(!is_stale_rc("portal_osc13_dev_x", day * 30, own));
    }

    #[test]
    fn sweep_deletes_by_the_rule_on_disk() {
        use std::time::{Duration, SystemTime};
        let dir = tempfile::tempdir().expect("temp dir");
        let touch = |name: &str, age: Duration| {
            let path = dir.path().join(name);
            let file = std::fs::File::create(&path).unwrap();
            file.set_modified(SystemTime::now() - age).unwrap();
            path
        };
        let day = Duration::from_secs(24 * 60 * 60);
        let mine = touch("portal_osc133_dev_bashrc_a", Duration::ZERO);
        let theirs = touch("portal_osc133_rel_bashrc_b", day * 9);
        let old = touch("portal_osc133_bashrc_c", day * 2);
        let young_old_name = touch("portal_osc133_bashrc_d", Duration::ZERO);
        let unrelated = touch("keep.txt", day * 9);
        let own_dir = dir.path().join("portal_osc133_dev_zsh_e");
        std::fs::create_dir(&own_dir).unwrap();
        std::fs::write(own_dir.join(".zshrc"), "x").unwrap();

        sweep_stale_temp_rc_in(dir.path(), "portal_osc133_dev_");

        assert!(!mine.exists());
        assert!(!own_dir.exists());
        assert!(!old.exists());
        assert!(theirs.exists());
        assert!(young_old_name.exists());
        assert!(unrelated.exists());
    }
}

/// An event sink that records what was emitted, for the terminal tests.
#[cfg(test)]
mod test_events {
    use crate::events::EventSink;
    use serde_json::Value;

    #[derive(Debug, Default)]
    pub struct Recorded(std::sync::Mutex<Vec<(String, Value)>>);

    impl EventSink for Recorded {
        fn emit_json(&self, event: &str, payload: Value) -> bool {
            self.0.lock().unwrap().push((event.to_string(), payload));
            true
        }
    }

    impl Recorded {
        /// (command, exit code) of every block the shell reported complete.
        pub fn completed(&self) -> Vec<(String, Option<i64>)> {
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

        pub fn started(&self) -> usize {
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

        /// What the shell printed inside the completed block of `command`.
        pub fn block_output(&self, command: &str) -> Option<String> {
            self.0
                .lock()
                .unwrap()
                .iter()
                .filter(|(event, _)| event == "shell-integration-event-v2")
                .filter_map(|(_, payload)| payload["event"].get("CommandCompleted"))
                .find(|block| block["command"].as_str() == Some(command))
                .map(|block| block["output"].as_str().unwrap_or_default().to_string())
        }

        pub fn output(&self) -> String {
            self.0
                .lock()
                .unwrap()
                .iter()
                .filter(|(event, _)| event == "terminal-output")
                .filter_map(|(_, payload)| payload["content"].as_str())
                .collect()
        }
    }
}

/// Real-ConPTY tests: QA-308 (a Git Bash tab, started through `create_process`,
/// must report each command's end), QA-309 (a shell waits for the cursor query's
/// answer) and QA-321 (the reader answers it, no terminal needed). They spawn
/// shells, so they only run on request:
/// `cargo test --lib terminal::manager -- --ignored --test-threads=1`.
#[cfg(all(test, windows))]
mod git_bash_tab_tests {
    use super::test_events::Recorded;
    use super::*;

    async fn wait_until(
        what: &str,
        events: &Recorded,
        ready: impl Fn(&Recorded) -> bool,
    ) -> Result<(), String> {
        for _ in 0..100 {
            if ready(events) {
                return Ok(());
            }
            tokio::time::sleep(std::time::Duration::from_millis(100)).await;
        }
        Err(format!(
            "timed out waiting for {what}; terminal output so far: {:?}",
            events.output()
        ))
    }

    /// The part of the test that can fail, as a `Result` so the caller can
    /// close the tab whatever happens.
    async fn drive(
        manager: &TerminalManager,
        process_id: &str,
        events: &Recorded,
    ) -> Result<(), String> {
        // ConPTY holds all output until its cursor query is answered. Nobody
        // here answers it: the reader thread does, so the shell starts anyway.
        // First prompt: hooks loaded, nothing run yet.
        wait_until("the first prompt", events, |e| {
            e.output().contains("133;B;0")
        })
        .await?;

        for line in ["echo qa-308-a", "false", "ls | grep zzz-no-such-file"] {
            manager
                .send_input(process_id.to_string(), format!("{line}\r"))
                .await?;
        }
        wait_until("three reports", events, |e| e.completed().len() == 3).await?;

        let completed = events.completed();
        let codes: Vec<_> = completed.iter().map(|(_, code)| *code).collect();
        if codes != [Some(0), Some(1), Some(1)] || completed[2].0 != "ls | grep zzz-no-such-file" {
            return Err(format!("unexpected reports: {completed:?}"));
        }
        if events.started() != 3 {
            return Err(format!(
                "expected one start per command, pipeline included, got {}",
                events.started()
            ));
        }
        // The startup query was answered in Rust and kept out of the terminal's stream.
        if events.output().contains("[6n") {
            return Err(format!(
                "the startup cursor query reached the terminal: {:?}",
                events.output()
            ));
        }
        Ok(())
    }

    #[tokio::test]
    #[ignore = "spawns Git Bash in a ConPTY"]
    async fn git_bash_tab_reports_each_command_with_its_exit_status() {
        // Git's bash by its install path, as the app resolves it: the
        // `bash.exe` on PATH may be WSL's launcher.
        let Some(git_bash) = find_git_bash() else {
            eprintln!("skipped: Git Bash is not installed");
            return;
        };
        // Not `new()`: it would sweep every Portal session's temp rc.
        let manager = TerminalManager::without_sweep(true);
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
                    cursor_row: None,
                    cursor_col: None,
                },
                events.clone(),
            )
            .await
            .expect("Git Bash tab starts");

        let outcome = drive(&manager, &process.id, &events).await;

        // Always: close the tab (kills bash, deletes its rcfile), pass or fail.
        manager
            .kill_process(process.id.clone())
            .await
            .expect("tab closes");
        let rc_name = format!(
            "{}bashrc_{}",
            rc_name_prefix(),
            process.id.replace('-', "_")
        );
        let rc_left = std::env::temp_dir().join(rc_name).exists();

        assert!(
            process.command.starts_with(&*git_bash.to_string_lossy()),
            "{}",
            process.command
        );
        assert!(!rc_left, "the rcfile outlived the tab");
        outcome.expect("hooks report every command");
    }

    // ---- QA-309: a tab whose terminal never answers the cursor query is dead ----

    /// What the OS reports for `pid`: (threads, handles, child processes).
    /// `None` once the process is gone.
    fn probe(pid: u32) -> Option<(u32, u32, u32)> {
        let script = format!(
            "$p = Get-Process -Id {pid} -ErrorAction SilentlyContinue; \
             if (-not $p) {{ 'gone'; exit }}; \
             $kids = @(Get-CimInstance Win32_Process -Filter 'ParentProcessId={pid}').Count; \
             \"$($p.Threads.Count) $($p.HandleCount) $kids\""
        );
        let out = std::process::Command::new("powershell.exe")
            .args(["-NoProfile", "-Command", &script])
            .output()
            .ok()?;
        let text = String::from_utf8_lossy(&out.stdout).to_string();
        let mut numbers = text.split_whitespace().map(|n| n.parse::<u32>());
        Some((
            numbers.next()?.ok()?,
            numbers.next()?.ok()?,
            numbers.next()?.ok()?,
        ))
    }

    /// Starts `shell` in a ConPTY the way a tab does, with the reader's own answer
    /// to the cursor query switched off, then plays a terminal that answers it only
    /// after `hold`. Shows that (1) ConPTY keeps the
    /// shell from running anything until the answer arrives, with the process
    /// signature QA-309 saw on dead tabs (1 thread, few handles, no child), and
    /// (2) a late answer still starts the shell, so what kills a tab is an answer
    /// that is lost, not one that is late.
    async fn shell_waits_for_the_cursor_reply(
        shell: &str,
        hold: std::time::Duration,
    ) -> Result<(), String> {
        // The reader's own answer is off: this test is the terminal, and answers late.
        let manager = TerminalManager::without_sweep(false);
        let events = Arc::new(Recorded::default());
        let process = manager
            .create_process(
                CreateProcessRequest {
                    tab_id: "qa-309".to_string(),
                    shell: shell.to_string(),
                    working_directory: std::env::temp_dir().to_string_lossy().to_string(),
                    environment: HashMap::new(),
                    cols: 120,
                    rows: 30,
                    command: None,
                    cursor_row: None,
                    cursor_col: None,
                },
                events.clone(),
            )
            .await?;

        // Everything after the spawn that can fail is in here, so the kill below always runs.
        let outcome = async {
            // `create_process` hands back the record as it was before the spawn; the pid is in the map.
            let pid = manager
                .get_process(process.id.clone())
                .await?
                .and_then(|p| p.pid)
                .ok_or_else(|| "the shell has no pid".to_string())?;

            // How soon after `create_process` returns the query is already out: the
            // window a listener registered later than the spawn would miss.
            let returned = std::time::Instant::now();
            while !events.output().contains("\x1b[6n") {
                if returned.elapsed() > std::time::Duration::from_secs(10) {
                    return Err("timed out waiting for the cursor query".to_string());
                }
                tokio::time::sleep(std::time::Duration::from_millis(2)).await;
            }
            eprintln!(
                "{shell}: cursor query emitted {:?} after create_process returned",
                returned.elapsed()
            );

            // Nobody answers.
            tokio::time::sleep(hold).await;
            let held = probe(pid);
            let seen = events.output();
            eprintln!("{shell}: after {hold:?} unanswered: {held:?} (threads, handles, children); output {seen:?}");
            if seen.contains("133;") {
                return Err(format!("the shell ran before the cursor reply: {seen:?}"));
            }
            // What `fit()` does right after the subscription, while ConPTY still waits.
            manager.resize_terminal(process.id.clone(), 100, 30).await?;

            let answered = std::time::Instant::now();
            manager
                .send_input(process.id.clone(), "\x1b[1;1R".to_string())
                .await?;
            wait_until("the first prompt after the late reply", &events, |e| {
                e.output().contains("133;B;0")
            })
            .await?;
            let healthy = probe(pid);
            eprintln!(
                "{shell}: first prompt {:?} after the late reply; now {healthy:?}",
                answered.elapsed(),
            );

            // The dead-tab signature, judged against the same shell once it runs (QA saw 1
            // thread and 25 handles on a dead tab, a started one far more of both), not
            // against numbers that differ per Windows and shell version.
            let (Some(held), Some(healthy)) = (held, healthy) else {
                return Err(format!(
                    "could not read the process: unanswered {held:?}, started {healthy:?}"
                ));
            };
            let (threads, handles, children) = held;
            let idle = children == 0 && threads < healthy.0 && handles * 2 < healthy.1;
            if !idle {
                return Err(format!(
                    "unanswered {held:?}, started {healthy:?}: not the dead-tab signature"
                ));
            }
            Ok(())
        }
        .await;

        // Always: close the tab, pass or fail.
        let _ = manager.kill_process(process.id.clone()).await;
        outcome
    }

    #[tokio::test]
    #[ignore = "spawns Git Bash in a ConPTY and waits for it"]
    async fn git_bash_waits_for_the_cursor_reply_and_starts_when_it_comes_late() {
        if find_git_bash().is_none() {
            eprintln!("skipped: Git Bash is not installed");
            return;
        }
        shell_waits_for_the_cursor_reply("bash.exe", std::time::Duration::from_secs(3))
            .await
            .expect("a late cursor reply starts Git Bash");
    }

    #[tokio::test]
    #[ignore = "spawns PowerShell in a ConPTY and waits for it"]
    async fn powershell_waits_for_the_cursor_reply_and_starts_when_it_comes_late() {
        shell_waits_for_the_cursor_reply("powershell.exe", std::time::Duration::from_secs(3))
            .await
            .expect("a late cursor reply starts PowerShell");
    }

    // ---- QA-321: the reader thread answers the cursor query, no terminal needed ----

    fn request(shell: &str, command: Option<&str>) -> CreateProcessRequest {
        CreateProcessRequest {
            tab_id: "qa-321".to_string(),
            shell: shell.to_string(),
            working_directory: std::env::temp_dir().to_string_lossy().to_string(),
            environment: HashMap::new(),
            cols: 120,
            rows: 30,
            command: command.map(str::to_string),
            cursor_row: None,
            cursor_col: None,
        }
    }

    /// An interactive shell in a ConPTY with nobody attached: the events are only
    /// recorded, nothing sends input. The shell has to reach its first prompt on
    /// the reader thread's answer alone, and the query must stay out of the stream.
    async fn shell_starts_with_nobody_answering(shell: &str) -> Result<(), String> {
        let manager = TerminalManager::without_sweep(true);
        let events = Arc::new(Recorded::default());
        let process = manager
            .create_process(request(shell, None), events.clone())
            .await?;

        let outcome = async {
            let pid = manager
                .get_process(process.id.clone())
                .await?
                .and_then(|p| p.pid)
                .ok_or_else(|| "the shell has no pid".to_string())?;
            wait_until("the first prompt, nobody answering", &events, |e| {
                e.output().contains("133;B;0")
            })
            .await?;
            let started = probe(pid);
            eprintln!("{shell}: first prompt with nobody answering; process {started:?} (threads, handles, children)");
            // The QA-309 / QA-321 stall was 1 thread, 25 handles, no child.
            match started {
                Some((threads, handles, _)) if threads > 1 && handles > 25 => {}
                other => return Err(format!("{shell} looks stalled: {other:?}")),
            }
            let seen = events.output();
            if seen.contains("\x1b[6n") {
                return Err(format!("the startup query reached the terminal: {seen:?}"));
            }
            Ok(())
        }
        .await;

        let _ = manager.kill_process(process.id.clone()).await;
        outcome
    }

    #[tokio::test]
    #[ignore = "spawns Git Bash in a ConPTY and waits for it"]
    async fn git_bash_starts_with_nobody_answering_the_cursor_query() {
        if find_git_bash().is_none() {
            eprintln!("skipped: Git Bash is not installed");
            return;
        }
        shell_starts_with_nobody_answering("bash.exe")
            .await
            .expect("Git Bash starts without a terminal");
    }

    #[tokio::test]
    #[ignore = "spawns PowerShell in a ConPTY and waits for it"]
    async fn powershell_starts_with_nobody_answering_the_cursor_query() {
        shell_starts_with_nobody_answering("powershell.exe")
            .await
            .expect("PowerShell starts without a terminal");
    }

    /// What a oneshot command ended as: (status, exit code, everything it emitted).
    async fn run_oneshot(
        manager: &TerminalManager,
        request: CreateProcessRequest,
        wait: std::time::Duration,
    ) -> Result<(String, Option<i32>, String), String> {
        let events = Arc::new(Recorded::default());
        let process = manager.create_process(request, events.clone()).await?;
        // Whatever fails in here, the process is killed below.
        let outcome = async {
            let started = std::time::Instant::now();
            let mut last = None;
            while started.elapsed() < wait {
                last = manager.get_process(process.id.clone()).await?;
                if last.as_ref().is_some_and(|p| p.status == "exited") {
                    break;
                }
                tokio::time::sleep(std::time::Duration::from_millis(100)).await;
            }
            last.ok_or_else(|| "the process vanished".to_string())
        }
        .await;
        let _ = manager.kill_process(process.id.clone()).await;
        let last = outcome?;
        Ok((last.status, last.exit_code, events.output()))
    }

    /// The QA-321 scenario itself: a oneshot command (what the coder agent and an RPC
    /// caller start) with no terminal attached and nobody answering anything.
    async fn oneshot_runs_with_no_terminal(shell: &str, at: Option<(u16, u16)>) {
        let manager = TerminalManager::without_sweep(true);
        let mut start = request(shell, Some("echo qa-321-hello"));
        (start.cursor_row, start.cursor_col) = (at.map(|(row, _)| row), at.map(|(_, col)| col));
        let (status, code, output) =
            run_oneshot(&manager, start, std::time::Duration::from_secs(20))
                .await
                .expect("the command starts");
        eprintln!("{shell} oneshot with the cursor given as {at:?}: {output:?}");
        assert_eq!(status, "exited", "{shell}: it never finished: {output:?}");
        assert_eq!(code, Some(0), "{shell}: {output:?}");
        assert!(output.contains("qa-321-hello"), "{shell}: {output:?}");
        assert!(!output.contains("\x1b[6n"), "{shell}: {output:?}");
    }

    #[tokio::test]
    #[ignore = "spawns Git Bash in a ConPTY and waits for it"]
    async fn git_bash_oneshot_runs_with_no_terminal_attached() {
        if find_git_bash().is_none() {
            eprintln!("skipped: Git Bash is not installed");
            return;
        }
        oneshot_runs_with_no_terminal("bash.exe", None).await;
    }

    #[tokio::test]
    #[ignore = "spawns PowerShell in a ConPTY and waits for it"]
    async fn powershell_oneshot_runs_with_no_terminal_attached() {
        oneshot_runs_with_no_terminal("powershell.exe", None).await;
    }

    /// A terminal that already shows a header passes its real cursor; ConPTY takes
    /// that answer as well as 1;1 and the command runs.
    #[tokio::test]
    #[ignore = "spawns PowerShell in a ConPTY and waits for it"]
    async fn powershell_oneshot_starts_when_told_the_cursor_is_below_a_header() {
        oneshot_runs_with_no_terminal("powershell.exe", Some((3, 1))).await;
    }

    #[tokio::test]
    #[ignore = "spawns Git Bash in a ConPTY and waits for it"]
    async fn git_bash_oneshot_starts_when_told_the_cursor_is_below_a_header() {
        if find_git_bash().is_none() {
            eprintln!("skipped: Git Bash is not installed");
            return;
        }
        oneshot_runs_with_no_terminal("bash.exe", Some((3, 1))).await;
    }

    /// The control: the same command with the reader's answer off is the QA-321 hang.
    /// It keeps the test above honest (it can fail), and shows the query is what blocks.
    #[tokio::test]
    #[ignore = "spawns PowerShell in a ConPTY and waits for it"]
    async fn a_oneshot_with_no_terminal_hangs_when_nothing_answers() {
        let manager = TerminalManager::without_sweep(false);
        let (status, code, output) = run_oneshot(
            &manager,
            request("powershell.exe", Some("echo qa-321-hello")),
            std::time::Duration::from_secs(4),
        )
        .await
        .expect("the command starts");
        assert_eq!((status.as_str(), code), ("running", None), "{output:?}");
        // Blocked on the query: it is the last thing that came, and the command never ran.
        assert!(output.ends_with("\x1b[6n"), "{output:?}");
        assert!(!output.contains("qa-321-hello"), "{output:?}");
    }
}

/// QA-321: what the reader thread does with the startup cursor query, without a
/// real ConPTY: scripted reads in, recorded events and PTY input out.
#[cfg(test)]
mod startup_query_pump_tests {
    use super::test_events::Recorded;
    use super::*;
    use crate::domains::terminal::startup_cursor_query::REPLY;
    use serde_json::Value;
    use std::collections::VecDeque;

    /// Each item is one `read`; an `Err` fails that read. Then EOF.
    struct Reads(VecDeque<std::io::Result<Vec<u8>>>);

    impl Read for Reads {
        fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
            match self.0.pop_front() {
                Some(Ok(bytes)) => {
                    buf[..bytes.len()].copy_from_slice(&bytes);
                    Ok(bytes.len())
                }
                Some(Err(e)) => Err(e),
                None => Ok(0),
            }
        }
    }

    /// The PTY's stdin: keeps what was written, or refuses every write.
    #[derive(Clone, Default)]
    struct Stdin {
        written: Arc<std::sync::Mutex<Vec<u8>>>,
        broken: bool,
    }

    impl Write for Stdin {
        fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
            if self.broken {
                return Err(std::io::Error::other("the pipe is closed"));
            }
            self.written.lock().unwrap().extend_from_slice(bytes);
            Ok(bytes.len())
        }

        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }

    struct Run {
        output: String,
        written: Vec<u8>,
        events: Recorded,
    }

    fn pump(reads: &[&[u8]], with_filter: bool, stdin: Stdin, session_open: bool) -> Run {
        pump_with(
            reads,
            with_filter.then(StartupCursorQuery::new),
            stdin,
            session_open,
        )
    }

    fn pump_with(
        reads: &[&[u8]],
        filter: Option<StartupCursorQuery>,
        stdin: Stdin,
        session_open: bool,
    ) -> Run {
        let events = Arc::new(Recorded::default());
        let writer: PtyWriter = Arc::new(std::sync::Mutex::new(Box::new(stdin.clone())));
        let weak = Arc::downgrade(&writer);
        if !session_open {
            drop(writer);
        }
        pump_pty_output(
            Reads(reads.iter().map(|r| Ok(r.to_vec())).collect()),
            "p1",
            &*events,
            weak,
            filter,
        );
        let written = stdin.written.lock().unwrap().clone();
        Run {
            output: events.output(),
            written,
            events: Arc::try_unwrap(events).expect("the pump is done with the sink"),
        }
    }

    #[test]
    fn the_query_is_answered_once_and_a_later_one_reaches_the_terminal() {
        let run = pump(
            &[b"\x1b[?9001h\x1b[?1004h\x1b[6n", b"PS C:\\> ", b"\x1b[6n"],
            true,
            Stdin::default(),
            true,
        );
        assert_eq!(run.written, REPLY);
        assert_eq!(run.output, "\x1b[?9001h\x1b[?1004hPS C:\\> \x1b[6n");
    }

    #[test]
    fn the_reply_is_the_position_the_creator_gave() {
        let run = pump_with(
            &[b"\x1b[6n", b"$ "],
            Some(StartupCursorQuery::at(3, 5)),
            Stdin::default(),
            true,
        );
        assert_eq!(run.written, b"\x1b[3;5R");
        assert_eq!(run.output, "$ ");
    }

    fn request_from(json: &str) -> CreateProcessRequest {
        serde_json::from_str(json).expect("a create request")
    }

    const WITHOUT_CURSOR: &str = r#"{"tab_id":"t","shell":"bash","working_directory":"","environment":{},"cols":80,"rows":24}"#;

    #[test]
    fn a_request_without_a_cursor_still_deserializes_and_is_answered_1_1() {
        let request = request_from(WITHOUT_CURSOR);
        assert_eq!((request.cursor_row, request.cursor_col), (None, None));
        let query = startup_query_for(&request, true).expect("a filter");
        assert_eq!(query.reply(), REPLY);
        // A null from a caller that sends the keys is the same as no key.
        let request = request_from(
            r#"{"tab_id":"t","shell":"bash","working_directory":"","environment":{},"cols":80,"rows":24,"cursor_row":null,"cursor_col":null}"#,
        );
        assert_eq!((request.cursor_row, request.cursor_col), (None, None));
    }

    #[test]
    fn a_request_with_a_cursor_is_answered_with_it_inside_the_pty() {
        let with = |row: &str, col: &str| {
            request_from(&format!(
                r#"{{"tab_id":"t","shell":"bash","working_directory":"","environment":{{}},"cols":80,"rows":24,"cursor_row":{row},"cursor_col":{col}}}"#
            ))
        };
        let reply = |request: &CreateProcessRequest| {
            startup_query_for(request, true)
                .expect("a filter")
                .reply()
                .to_vec()
        };
        assert_eq!(reply(&with("3", "1")), b"\x1b[3;1R");
        assert_eq!(reply(&with("24", "80")), b"\x1b[24;80R");
        // Outside the PTY, or 0: pulled inside, never below 1.
        assert_eq!(reply(&with("99", "200")), b"\x1b[24;80R");
        assert_eq!(reply(&with("0", "0")), REPLY);
        // Only one of the two given: the other is 1.
        assert_eq!(reply(&with("5", "null")), b"\x1b[5;1R");
        // Not asked for (not Windows, or switched off): no filter at all.
        assert!(startup_query_for(&with("3", "1"), false).is_none());
    }

    /// Counts what it was asked to emit and hears none of it.
    #[derive(Debug, Default)]
    struct Deaf(std::sync::atomic::AtomicUsize);

    impl EventSink for Deaf {
        fn emit_json(&self, event: &str, _: Value) -> bool {
            if event == "terminal-output" {
                self.0.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            }
            false
        }
    }

    #[test]
    fn a_deaf_sink_does_not_stop_the_reader_before_the_query_is_answered() {
        let stdin = Stdin::default();
        let writer: PtyWriter = Arc::new(std::sync::Mutex::new(Box::new(stdin.clone())));
        let sink = Deaf::default();
        // conhost's first bytes in two reads, then output, then more the reader must not reach.
        let reads = [&b"\x1b[?9001h"[..], b"\x1b[6n", b"a", b"b"];
        pump_pty_output(
            Reads(reads.iter().map(|r| Ok(r.to_vec())).collect()),
            "p1",
            &sink,
            Arc::downgrade(&writer),
            Some(StartupCursorQuery::new()),
        );
        assert_eq!(*stdin.written.lock().unwrap(), REPLY);
        // The mode sets (window still open) and `a` (window closed: the reader stops there).
        assert_eq!(sink.0.load(std::sync::atomic::Ordering::SeqCst), 2);
    }

    #[test]
    fn a_deaf_sink_stops_the_reader_at_once_when_there_is_no_startup_query() {
        let writer: PtyWriter = Arc::new(std::sync::Mutex::new(Box::new(Stdin::default())));
        let sink = Deaf::default();
        let reads = [&b"a"[..], b"b", b"c"];
        pump_pty_output(
            Reads(reads.iter().map(|r| Ok(r.to_vec())).collect()),
            "p1",
            &sink,
            Arc::downgrade(&writer),
            None,
        );
        assert_eq!(sink.0.load(std::sync::atomic::Ordering::SeqCst), 1);
    }

    #[test]
    fn a_query_split_across_reads_is_still_taken() {
        let run = pump(
            &[b"\x1b", b"[", b"6", b"n", b"$ "],
            true,
            Stdin::default(),
            true,
        );
        assert_eq!(run.written, REPLY);
        assert_eq!(run.output, "$ ");
    }

    #[test]
    fn a_split_that_is_not_the_query_is_released_when_the_next_read_shows_it() {
        let run = pump(&[b"\x1b[6", b";3Hx"], true, Stdin::default(), true);
        assert!(run.written.is_empty());
        assert_eq!(run.output, "\x1b[6;3Hx");
    }

    #[test]
    fn what_is_held_back_is_released_at_eof() {
        let run = pump(&[b"\x1b[6"], true, Stdin::default(), true);
        assert!(run.written.is_empty());
        assert_eq!(run.output, "\x1b[6");
    }

    #[test]
    fn a_process_that_starts_with_text_never_has_a_query_taken() {
        let run = pump(&[b"hello\r\n", b"\x1b[6n"], true, Stdin::default(), true);
        assert!(run.written.is_empty());
        assert_eq!(run.output, "hello\r\n\x1b[6n");
    }

    #[test]
    fn without_the_filter_the_query_stays_in_the_stream() {
        let run = pump(&[b"\x1b[6n", b"x"], false, Stdin::default(), true);
        assert!(run.written.is_empty());
        assert_eq!(run.output, "\x1b[6nx");
    }

    #[test]
    fn a_failed_reply_does_not_stop_the_reader() {
        let stdin = Stdin {
            broken: true,
            ..Stdin::default()
        };
        let run = pump(&[b"\x1b[6n", b"prompt> ", b"more"], true, stdin, true);
        assert_eq!(run.output, "prompt> more");
    }

    #[test]
    fn a_closed_session_does_not_stop_the_reader_either() {
        let run = pump(&[b"\x1b[6n", b"prompt> "], true, Stdin::default(), false);
        assert!(run.written.is_empty());
        assert_eq!(run.output, "prompt> ");
    }

    #[test]
    fn shell_integration_markers_next_to_the_query_are_still_parsed() {
        let run = pump(
            &[b"\x1b[?9001h\x1b[6n\x1b]133;A;/tmp\x1b\\\x1b]133;C;ls\x1b\\"],
            true,
            Stdin::default(),
            true,
        );
        assert_eq!(run.events.started(), 1);
        assert_eq!(
            run.output,
            "\x1b[?9001h\x1b]133;A;/tmp\x1b\\\x1b]133;C;ls\x1b\\"
        );
    }

    #[test]
    fn a_read_error_ends_the_reader_after_what_came_before() {
        let events = Arc::new(Recorded::default());
        let writer: PtyWriter = Arc::new(std::sync::Mutex::new(Box::new(Stdin::default())));
        let reads = Reads(VecDeque::from([
            Ok(b"\x1b[6n".to_vec()),
            Ok(b"a".to_vec()),
            Err(std::io::Error::other("gone")),
            Ok(b"never".to_vec()),
        ]));
        pump_pty_output(
            reads,
            "p1",
            &*events,
            Arc::downgrade(&writer),
            Some(StartupCursorQuery::new()),
        );
        assert_eq!(events.output(), "a");
    }

    #[test]
    fn a_read_error_releases_what_was_held_back_like_eof_does() {
        let events = Arc::new(Recorded::default());
        let writer: PtyWriter = Arc::new(std::sync::Mutex::new(Box::new(Stdin::default())));
        let reads = Reads(VecDeque::from([
            Ok(b"\x1b[?25l\x1b[6".to_vec()),
            Err(std::io::Error::other("gone")),
        ]));
        pump_pty_output(
            reads,
            "p1",
            &*events,
            Arc::downgrade(&writer),
            Some(StartupCursorQuery::new()),
        );
        assert_eq!(events.output(), "\x1b[?25l\x1b[6");
    }
}

/// QA-320: Ctrl+C in a PowerShell tab. Real PowerShell in a real ConPTY, so the tests
/// only run on request: `cargo test --lib terminal::manager -- --ignored --test-threads=1`.
///
/// A process started detached (CREATE_NEW_PROCESS_GROUP, what `scripts/ensure-portal.mjs`
/// does to Portal) ignores Ctrl+C and passes that on to every child. Each test starts by
/// putting this test process in that state, so the result does not depend on how the
/// test runner itself was launched.
#[cfg(all(test, windows))]
mod powershell_ctrl_c_tests {
    use super::test_events::Recorded;
    use super::*;
    use std::time::{Duration, Instant};

    /// The shell starts in a directory with this name, so its prompt (`PS C:\...\qa320cwd> `)
    /// can be counted in the output whatever the hooks do to it.
    const CWD_NAME: &str = "qa320cwd";

    /// A shell started straight in a ConPTY, without `create_process`: the control that shows
    /// the cause is not in the hooks. Answers the startup cursor query like the app's reader.
    struct Raw {
        child: Box<dyn portable_pty::Child + Send + Sync>,
        _master: Box<dyn MasterPty + Send>,
        writer: PtyWriter,
        out: Arc<std::sync::Mutex<String>>,
    }

    impl Raw {
        fn bare_powershell(cwd: &Path) -> Raw {
            let pair = NativePtySystem::default()
                .openpty(PtySize {
                    rows: 30,
                    cols: 120,
                    pixel_width: 0,
                    pixel_height: 0,
                })
                .expect("a pty");
            let mut cmd = CommandBuilder::new("powershell.exe");
            cmd.args(["-NoLogo", "-NoProfile"]);
            cmd.cwd(cwd);
            let child = pair.slave.spawn_command(cmd).expect("the shell starts");
            let mut reader = pair.master.try_clone_reader().expect("a reader");
            let writer: PtyWriter = Arc::new(std::sync::Mutex::new(
                pair.master.take_writer().expect("a writer"),
            ));
            let out = Arc::new(std::sync::Mutex::new(String::new()));
            let (writer_for_reader, out_for_reader) = (Arc::downgrade(&writer), out.clone());
            std::thread::spawn(move || {
                let mut query = StartupCursorQuery::new();
                let mut buf = [0u8; 8192];
                while let Ok(n) = reader.read(&mut buf) {
                    if n == 0 {
                        break;
                    }
                    let fed = query.feed(&buf[..n]);
                    if fed.answer {
                        if let Some(w) = writer_for_reader.upgrade() {
                            let _ = w.lock().unwrap().write_all(query.reply());
                        }
                    }
                    out_for_reader
                        .lock()
                        .unwrap()
                        .push_str(&String::from_utf8_lossy(&fed.pass));
                }
            });
            Raw {
                child,
                _master: pair.master,
                writer,
                out,
            }
        }
    }

    /// The tab a scenario drives: a bare shell, or one started by `create_process`.
    enum Tab {
        Raw(Raw),
        Managed {
            manager: TerminalManager,
            id: String,
            events: Arc<Recorded>,
        },
    }

    impl Tab {
        async fn managed(shell: &str, cwd: &Path) -> Tab {
            let manager = TerminalManager::without_sweep(true);
            let events = Arc::new(Recorded::default());
            let process = manager
                .create_process(
                    CreateProcessRequest {
                        tab_id: "qa-320".to_string(),
                        shell: shell.to_string(),
                        working_directory: cwd.to_string_lossy().to_string(),
                        environment: HashMap::new(),
                        cols: 120,
                        rows: 30,
                        command: None,
                        cursor_row: None,
                        cursor_col: None,
                    },
                    events.clone(),
                )
                .await
                .expect("the tab starts");
            Tab::Managed {
                manager,
                id: process.id,
                events,
            }
        }

        async fn send(&self, input: &str) {
            match self {
                Tab::Raw(raw) => {
                    let mut w = raw.writer.lock().unwrap();
                    w.write_all(input.as_bytes()).unwrap();
                    w.flush().unwrap();
                }
                Tab::Managed { manager, id, .. } => manager
                    .send_input(id.clone(), input.to_string())
                    .await
                    .expect("input is sent"),
            }
        }

        fn output(&self) -> String {
            match self {
                Tab::Raw(raw) => raw.out.lock().unwrap().clone(),
                Tab::Managed { events, .. } => events.output(),
            }
        }

        /// Always: the shell is killed (and a managed tab's temp profile removed).
        async fn close(self) {
            match self {
                Tab::Raw(mut raw) => {
                    let _ = raw.child.kill();
                }
                Tab::Managed { manager, id, .. } => {
                    let _ = manager.kill_process(id).await;
                }
            }
        }
    }

    fn prompts(output: &str) -> usize {
        output.matches(&format!("{CWD_NAME}>")).count()
    }

    /// Polls `ready` on the tab's output; true once it holds, false on timeout.
    async fn until(tab: &Tab, within: Duration, ready: impl Fn(&str) -> bool) -> bool {
        let started = Instant::now();
        while started.elapsed() < within {
            if ready(&tab.output()) {
                return true;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        false
    }

    fn temp_cwd() -> PathBuf {
        let dir = std::env::temp_dir().join(CWD_NAME);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// Runs `command` (which keeps going for 30 s) twice and interrupts it with `\x03` each
    /// time, then sends `\x03` at an empty prompt. After each, the prompt has to come back
    /// within a few seconds and the next command has to run. `running` is text the command
    /// shows once it is going. The error says which step failed.
    async fn interrupt_scenario(tab: &Tab, command: &str, running: &str) -> Result<(), String> {
        let fail = |what: String| format!("{what}; output so far: {:?}", tab.output());
        let secs = Duration::from_secs;
        if !until(tab, secs(20), |o| prompts(o) >= 1).await {
            return Err(fail("no first prompt".to_string()));
        }
        for round in 1..=2 {
            let (shown, seen) = (
                prompts(&tab.output()),
                tab.output().matches(running).count(),
            );
            tab.send(&format!("{command}\r")).await;
            if !until(tab, secs(10), |o| o.matches(running).count() > seen).await {
                return Err(fail(format!("round {round}: the command never ran")));
            }
            // Let it get going before the interrupt.
            tokio::time::sleep(Duration::from_millis(1500)).await;
            tab.send("\x03").await;
            if !until(tab, secs(6), |o| prompts(o) > shown).await {
                return Err(fail(format!(
                    "round {round}: no prompt within 6 s of Ctrl+C, the command was not interrupted"
                )));
            }
            let typed_at = prompts(&tab.output());
            tab.send(&format!("Write-Output ('qa320-' + 'ok{round}')\r"))
                .await;
            if !until(tab, secs(6), |o| o.contains(&format!("qa320-ok{round}"))).await {
                return Err(fail(format!("round {round}: the next command did not run")));
            }
            // The prompt after it: what comes next counts from a settled screen (input typed
            // while a Ctrl+C is still being handled is thrown away with the console's input).
            if !until(tab, secs(6), |o| prompts(o) > typed_at).await {
                return Err(fail(format!(
                    "round {round}: no prompt after the next command"
                )));
            }
        }
        let shown = prompts(&tab.output());
        tab.send("\x03").await;
        if !until(tab, secs(6), |o| prompts(o) > shown).await {
            return Err(fail(
                "no new prompt after Ctrl+C at an empty prompt".to_string(),
            ));
        }
        tab.send("Write-Output ('qa320-' + 'ok3')\r").await;
        if !until(tab, secs(6), |o| o.contains("qa320-ok3")).await {
            return Err(fail(
                "the command after Ctrl+C at an empty prompt did not run".to_string(),
            ));
        }
        Ok(())
    }

    /// An app-started PowerShell tab (hooks and all) in a Portal that was started detached.
    async fn ctrl_c_interrupts_a_hooked_tab(shell: &str, command: &str, running: &str) {
        set_ctrl_c_ignored(true);
        let tab = Tab::managed(shell, &temp_cwd()).await;
        let outcome = interrupt_scenario(&tab, command, running).await;
        let Tab::Managed { id, events, .. } = &tab else {
            unreachable!()
        };
        // The hooks still report: the interrupted command's block is finished, with a code.
        let completed = events.completed();
        let rc_name = format!("{}ps_{}.ps1", rc_name_prefix(), id.replace('-', "_"));
        eprintln!("{shell} [{command}] reported: {completed:?}");
        let interrupted = completed.iter().find(|(c, _)| c == command).cloned();
        tab.close().await;
        assert!(
            !std::env::temp_dir().join(rc_name).exists(),
            "the temp profile outlived the tab"
        );
        outcome.expect("Ctrl+C interrupts the command and the tab keeps working");
        let (_, code) = interrupted.expect("the interrupted command's block was finished");
        assert!(
            code.is_some_and(|c| c != 0),
            "exit code of the interrupt: {code:?}"
        );
    }

    #[tokio::test]
    #[ignore = "spawns PowerShell in a ConPTY and waits for it"]
    async fn ctrl_c_interrupts_ping_in_a_powershell_tab() {
        ctrl_c_interrupts_a_hooked_tab("powershell.exe", "ping -n 30 127.0.0.1", "Reply from")
            .await;
    }

    #[tokio::test]
    #[ignore = "spawns PowerShell in a ConPTY and waits for it"]
    async fn ctrl_c_interrupts_start_sleep_in_a_powershell_tab() {
        ctrl_c_interrupts_a_hooked_tab("powershell.exe", "Start-Sleep 30", "Start-Sleep 30").await;
    }

    /// The control, and the cause: the same bare PowerShell (no hooks, no profile) started
    /// while Ctrl+C is ignored is deaf to it, and once the flag is cleared it is not.
    #[tokio::test]
    #[ignore = "spawns PowerShell in a ConPTY and waits for it"]
    async fn a_bare_powershell_ignores_ctrl_c_only_when_its_parent_does() {
        set_ctrl_c_ignored(true);
        let tab = Tab::Raw(Raw::bare_powershell(&temp_cwd()));
        let deaf = interrupt_scenario(&tab, "ping -n 30 127.0.0.1", "Reply from").await;
        tab.close().await;
        let err = deaf.expect_err("started with Ctrl+C ignored, it must not be interrupted");
        assert!(err.contains("the command was not interrupted"), "{err}");

        enable_ctrl_c_for_children();
        let tab = Tab::Raw(Raw::bare_powershell(&temp_cwd()));
        let outcome = interrupt_scenario(&tab, "ping -n 30 127.0.0.1", "Reply from").await;
        tab.close().await;
        outcome.expect("with Ctrl+C enabled, a bare PowerShell is interrupted");
    }
}

/// QA-314 / QA-312: a hooked tab, started through `create_process`, in a real ConPTY.
/// Each test starts the shell the way the app does and drives it with typed lines, so they
/// only run on request: `cargo test --lib terminal::manager::hooked_tab_tests -- --ignored
/// --test-threads=1`. A shell that is not installed skips its test.
#[cfg(all(test, windows))]
mod hooked_tab_tests {
    use super::test_events::Recorded;
    use super::*;
    use std::time::Duration;

    /// A tab started like the app's: hooks injected, nobody but the reader thread answering
    /// the startup cursor query.
    struct HookedTab {
        manager: TerminalManager,
        id: String,
        events: Arc<Recorded>,
    }

    impl HookedTab {
        async fn start(shell: &str) -> HookedTab {
            let manager = TerminalManager::without_sweep(true);
            let events = Arc::new(Recorded::default());
            let process = manager
                .create_process(
                    CreateProcessRequest {
                        tab_id: "hooked-tab".to_string(),
                        shell: shell.to_string(),
                        working_directory: std::env::temp_dir().to_string_lossy().to_string(),
                        environment: HashMap::new(),
                        cols: 120,
                        rows: 30,
                        command: None,
                        cursor_row: None,
                        cursor_col: None,
                    },
                    events.clone(),
                )
                .await
                .expect("the tab starts");
            HookedTab {
                manager,
                id: process.id,
                events,
            }
        }

        async fn type_line(&self, line: &str) {
            self.manager
                .send_input(self.id.clone(), format!("{line}\r"))
                .await
                .expect("input is sent");
        }

        /// Polls until `ready` holds; the error carries everything the shell printed.
        async fn wait_for(
            &self,
            what: &str,
            within: Duration,
            ready: impl Fn(&Recorded) -> bool,
        ) -> Result<(), String> {
            let started = std::time::Instant::now();
            while started.elapsed() < within {
                if ready(&self.events) {
                    return Ok(());
                }
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
            Err(format!(
                "timed out waiting for {what}; terminal output so far: {:?}",
                self.events.output()
            ))
        }

        /// Always: kills the shell and removes its temp rc.
        async fn close(self) {
            let _ = self.manager.kill_process(self.id).await;
        }
    }

    /// Prompts the shell drew: one end marker is written per `prompt`.
    fn end_markers(output: &str) -> usize {
        output.matches("\x1b]133;B;").count()
    }

    /// A shell started straight in a ConPTY with the arguments given, without
    /// `create_process`: for the control that shows what an older hook script did.
    struct RawTab {
        child: Box<dyn portable_pty::Child + Send + Sync>,
        _master: Box<dyn MasterPty + Send>,
        writer: PtyWriter,
        out: Arc<std::sync::Mutex<String>>,
    }

    impl RawTab {
        /// Answers the startup cursor query like the app's reader thread does.
        fn start(exe: &str, args: &[String], cwd: &Path) -> RawTab {
            let pair = NativePtySystem::default()
                .openpty(PtySize {
                    rows: 30,
                    cols: 120,
                    pixel_width: 0,
                    pixel_height: 0,
                })
                .expect("a pty");
            let mut cmd = CommandBuilder::new(exe);
            cmd.args(args);
            cmd.cwd(cwd);
            let child = pair.slave.spawn_command(cmd).expect("the shell starts");
            let mut reader = pair.master.try_clone_reader().expect("a reader");
            let writer: PtyWriter = Arc::new(std::sync::Mutex::new(
                pair.master.take_writer().expect("a writer"),
            ));
            let out = Arc::new(std::sync::Mutex::new(String::new()));
            let (writer_for_reader, out_for_reader) = (Arc::downgrade(&writer), out.clone());
            std::thread::spawn(move || {
                let mut query = StartupCursorQuery::new();
                let mut buf = [0u8; 8192];
                while let Ok(n) = reader.read(&mut buf) {
                    if n == 0 {
                        break;
                    }
                    let fed = query.feed(&buf[..n]);
                    if fed.answer {
                        if let Some(w) = writer_for_reader.upgrade() {
                            let _ = w.lock().unwrap().write_all(query.reply());
                        }
                    }
                    out_for_reader
                        .lock()
                        .unwrap()
                        .push_str(&String::from_utf8_lossy(&fed.pass));
                }
            });
            RawTab {
                child,
                _master: pair.master,
                writer,
                out,
            }
        }

        fn type_line(&self, line: &str) {
            let mut w = self.writer.lock().unwrap();
            w.write_all(format!("{line}\r").as_bytes()).unwrap();
            w.flush().unwrap();
        }

        fn output(&self) -> String {
            self.out.lock().unwrap().clone()
        }
    }

    /// `pwsh.exe` run to completion with `script`: its output, or `None` when PowerShell
    /// Core is not installed.
    fn pwsh_says(script: &str) -> Option<String> {
        let out = std::process::Command::new("pwsh.exe")
            .args(["-NoLogo", "-NoProfile", "-Command", script])
            .output()
            .ok()
            .filter(|out| out.status.success())?;
        Some(String::from_utf8_lossy(&out.stdout).trim().to_string())
    }

    /// What PowerShell does with three typed commands: it runs them, each is reported once
    /// with its exit status, and the prompt is drawn once per command, not over and over
    /// (a tab that only redraws it never runs anything). The cmdlet that fails comes first:
    /// `$LASTEXITCODE` of a native command that ran before it would be reported instead.
    async fn ps_scenario(tab: &HookedTab) -> Result<(), String> {
        tab.wait_for("the first prompt", Duration::from_secs(30), |e| {
            e.output().contains("133;B;0")
        })
        .await?;
        for line in [
            r"Get-Item C:\qa314-no-such-path",
            "Write-Output qa314-ran-1",
            "cmd /c exit 3",
        ] {
            let before = tab.events.completed().len();
            tab.type_line(line).await;
            tab.wait_for(line, Duration::from_secs(30), |e| {
                e.completed().len() > before
            })
            .await?;
        }
        let completed = tab.events.completed();
        let want = [
            (r"Get-Item C:\qa314-no-such-path".to_string(), Some(1)),
            ("Write-Output qa314-ran-1".to_string(), Some(0)),
            ("cmd /c exit 3".to_string(), Some(3)),
        ];
        if completed != want {
            return Err(format!("unexpected reports: {completed:?}"));
        }
        if tab.events.started() != 3 {
            return Err(format!("expected 3 starts, got {}", tab.events.started()));
        }
        let output = tab.events.output();
        if !output.contains("qa314-ran-1") {
            return Err(format!("the command printed nothing: {output:?}"));
        }
        // The startup prompt and one per command; a loop would draw dozens.
        let prompts = end_markers(&output);
        if prompts != 4 {
            return Err(format!("{prompts} prompts for 3 commands: {output:?}"));
        }
        let ran = tab
            .events
            .block_output("Write-Output qa314-ran-1")
            .unwrap_or_default();
        if !ran.contains("qa314-ran-1") {
            return Err(format!("the block lost the output: {ran:?}"));
        }
        Ok(())
    }

    async fn ps_tab_reports_each_command(shell: &str) {
        let tab = HookedTab::start(shell).await;
        let outcome = ps_scenario(&tab).await;
        tab.close().await;
        outcome.unwrap_or_else(|e| panic!("{shell}: {e}"));
    }

    #[tokio::test]
    #[ignore = "spawns PowerShell Core in a ConPTY"]
    async fn pwsh_tab_runs_each_typed_command_and_reports_it() {
        if pwsh_says("'ok'").is_none() {
            eprintln!("skipped: PowerShell Core is not installed");
            return;
        }
        ps_tab_reports_each_command("pwsh.exe").await;
    }

    #[tokio::test]
    #[ignore = "spawns Windows PowerShell in a ConPTY"]
    async fn windows_powershell_tab_runs_each_typed_command_and_reports_it() {
        ps_tab_reports_each_command("powershell.exe").await;
    }

    /// The profile as it was until QA-314: it calls `[PSConsoleReadLine]::ReadLine` with the
    /// runspace and the engine only.
    const QA314_OLD_PROFILE: &str = r#"
function Global:__PortalOscWrite([string]$s) {
  [Console]::Write("$([char]27)]133;$s$([char]27)\")
}
function Global:prompt {
  $code = if ($?) { 0 } elseif ($global:LASTEXITCODE) { $global:LASTEXITCODE } else { 1 }
  __PortalOscWrite "B;$code"
  "PS $($ExecutionContext.SessionState.Path.CurrentLocation)> "
}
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

    /// The control, and the cause: with the old override a PowerShell Core whose PSReadLine
    /// has no two-argument `ReadLine` (2.2 and later; Windows PowerShell has 2.0.0) gets no
    /// line from it, so the typed command is never taken and the prompt is drawn in a loop.
    #[tokio::test]
    #[ignore = "spawns PowerShell Core in a ConPTY"]
    async fn the_old_readline_override_leaves_a_pwsh_tab_dead() {
        let overloads = pwsh_says(
            "Import-Module PSReadLine; \
             [Microsoft.PowerShell.PSConsoleReadLine]::ReadLine.OverloadDefinitions -join ' | '",
        );
        let Some(overloads) = overloads else {
            eprintln!("skipped: PowerShell Core is not installed");
            return;
        };
        if overloads.contains("EngineIntrinsics engineIntrinsics)") {
            eprintln!("skipped: this PSReadLine still has the two-argument ReadLine");
            return;
        }
        let dir = tempfile::tempdir().expect("temp dir");
        let profile = dir.path().join("old-profile.ps1");
        std::fs::write(&profile, QA314_OLD_PROFILE).unwrap();
        let tab = RawTab::start(
            "pwsh.exe",
            &powershell_interactive_args(&profile),
            dir.path(),
        );
        tokio::time::sleep(Duration::from_secs(3)).await;
        tab.type_line("Write-Output qa314-control-ran");
        tokio::time::sleep(Duration::from_secs(3)).await;
        let output = tab.output();
        let mut child = tab.child;
        let _ = child.kill();
        assert!(
            !output.contains("qa314-control-ran"),
            "the old hook ran the command after all (PSReadLine: {overloads}): {output:?}"
        );
        assert!(
            end_markers(&output) > 5,
            "expected the prompt to be redrawn in a loop (PSReadLine: {overloads}): {output:?}"
        );
    }

    // ---- QA-312: a Git Bash tab, commands bash runs without its DEBUG trap, and exit ----

    #[tokio::test]
    #[ignore = "spawns Git Bash in a ConPTY"]
    async fn git_bash_tab_reports_subshells_function_definitions_and_exit() {
        if find_git_bash().is_none() {
            eprintln!("skipped: Git Bash is not installed");
            return;
        }
        let tab = HookedTab::start("bash.exe").await;
        let outcome = async {
            tab.wait_for("the first prompt", Duration::from_secs(30), |e| {
                e.output().contains("133;B;0")
            })
            .await?;
            // Each line only once the one before is reported: the typed text is what the
            // History rows are matched on, and a late report must not be mistaken.
            let lines = [
                ("(exit 3)", 3),
                ("echo qa312-after-1", 0),
                ("true | false", 1),
                ("f() { echo from-f; }", 0),
                ("f", 0),
                ("(echo from-subshell; exit 2)", 2),
                ("exit 5", 5),
            ];
            for (line, _) in lines {
                let before = tab.events.completed().len();
                tab.type_line(line).await;
                tab.wait_for(line, Duration::from_secs(30), |e| {
                    e.completed().len() > before
                })
                .await?;
            }
            let completed = tab.events.completed();
            let want: Vec<_> = lines
                .iter()
                .map(|(line, code)| (line.to_string(), Some(*code)))
                .collect();
            if completed != want {
                return Err(format!("unexpected reports: {completed:?}"));
            }
            if tab.events.started() != 7 {
                return Err(format!("expected 7 starts, got {}", tab.events.started()));
            }
            let sub = tab
                .events
                .block_output("(echo from-subshell; exit 2)")
                .unwrap_or_default();
            if !sub.contains("from-subshell") {
                return Err(format!(
                    "the subshell's output is outside its block: {sub:?}"
                ));
            }
            Ok::<(), String>(())
        }
        .await;
        tab.close().await;
        outcome.expect("every command, `exit` included, is reported once");
    }
}
