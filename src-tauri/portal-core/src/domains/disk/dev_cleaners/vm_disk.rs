//! Docker Desktop's WSL data disk (`docker_data.vhdx`) only grows: deleting
//! images frees space inside it, not on the host. Compacting hands the unused
//! part back to Windows. Windows only; elsewhere the group is unavailable.
//!
//! The order below was worked out by hand and matters:
//! 1. `fstrim` inside the VM while Docker still runs. Without it `compact vdisk`
//!    gives back nothing (21.6 GB -> 13.2 GB with it);
//! 2. one elevated PowerShell (one UAC prompt) stops Docker Desktop and WSL, so
//!    nothing holds the disk, and runs `diskpart` `compact vdisk`. Stopping is
//!    inside it so that declining the prompt costs no downtime;
//! 3. back in this process, start Docker Desktop again if it is not running,
//!    whatever happened in 2 (a guard does it when this code panics).
//!
//! The elevated script is passed as `-EncodedCommand`, so no file that another
//! program of the user's could swap is ever run with administrator rights, and
//! the two diskpart scripts it needs are written to a folder only administrators
//! can open.

use std::path::{Path, PathBuf};
use std::time::Duration;

use base64::Engine as _;
use serde_json::Value;

use super::util::{norm, run_cmd, within};
use super::{
    CleanedItem, DevCleaner, DevCleanerGroup, DevCleanerItem, DevCleanerScanContext,
    DevCleanerWalkHooks, FailedCleanItem,
};
use crate::domains::disk::classify::Risk;
use crate::domains::elevation;
use crate::{log_error, log_info, log_warn};

const ID: &str = "vm_disk";
const LABEL: &str = "Docker VM disk";
const KIND: &str = "vm-disk-compact";

const GIB: u64 = 1024 * 1024 * 1024;
/// Not worth stopping Docker and asking for admin rights for less.
const MIN_RECLAIM: u64 = 2 * GIB;
/// Filesystem overhead and growth room kept out of the estimate.
const MARGIN: u64 = GIB;

pub struct VmDiskCleaner;

impl DevCleaner for VmDiskCleaner {
    fn id(&self) -> &'static str {
        ID
    }

    fn label(&self) -> &'static str {
        LABEL
    }

    fn needs_roots(&self) -> bool {
        false
    }

    fn scan(
        &self,
        _ctx: &DevCleanerScanContext,
        _hooks: Option<&DevCleanerWalkHooks<'_>>,
    ) -> Result<DevCleanerGroup, String> {
        if !cfg!(windows) {
            return Ok(group(
                Some("Compacting Docker's disk is Windows-only".into()),
                vec![],
            ));
        }
        Ok(scan_group(&Real, active_disk()))
    }

    fn clean(
        &self,
        items: &[DevCleanerItem],
        _permanent: bool,
    ) -> (Vec<CleanedItem>, Vec<FailedCleanItem>) {
        let mut cleaned = Vec::new();
        let mut failed = Vec::new();
        for item in items {
            if !cfg!(windows) {
                failed.push(FailedCleanItem {
                    path: item.path.clone(),
                    kind: item.kind.clone(),
                    error: "Compacting Docker's disk is Windows-only".into(),
                });
                continue;
            }
            let (ok, mut bad) = clean_one(&Real, item, &candidates(), wsl_root().as_deref());
            cleaned.extend(ok);
            failed.append(&mut bad);
        }
        (cleaned, failed)
    }
}

fn group(unavailable: Option<String>, items: Vec<DevCleanerItem>) -> DevCleanerGroup {
    DevCleanerGroup {
        cleaner_id: ID.into(),
        label: LABEL.into(),
        available: unavailable.is_none(),
        unavailable_reason: unavailable,
        total_bytes: items.iter().map(|i| i.size_bytes).sum(),
        items,
    }
}

fn gb(bytes: u64) -> String {
    format!("{:.1} GB", bytes as f64 / GIB as f64)
}

// ── Where the disk is ───────────────────────────────────────────────────────

/// `%LOCALAPPDATA%\Docker\wsl`, where Docker Desktop keeps its disks.
fn wsl_root() -> Option<PathBuf> {
    let base = std::env::var_os("LOCALAPPDATA")?;
    Some(PathBuf::from(base).join("Docker").join("wsl"))
}

/// Docker Desktop's data disk, current location first, then the legacy one.
fn candidates() -> Vec<PathBuf> {
    let Some(wsl) = wsl_root() else {
        return vec![];
    };
    vec![
        wsl.join("disk").join("docker_data.vhdx"),
        wsl.join("data").join("ext4.vhdx"),
    ]
}

/// The disk named by an item, checked against the machine rather than trusted:
/// a plain `.vhdx` file that exists, inside `root` once links and aliases are
/// resolved, in the list a scan could have produced, with nothing in its name
/// that could change what diskpart is told.
fn checked_disk(text: &str, allowed: &[PathBuf], root: Option<&Path>) -> Result<PathBuf, String> {
    let refuse = || "not Docker Desktop's data disk".to_string();
    if text.chars().any(|c| c == '"' || c.is_control()) {
        return Err("the disk path has characters that are not allowed".into());
    }
    let disk = PathBuf::from(text);
    if text.split(['/', '\\']).any(|s| s == "." || s == "..")
        || !allowed.iter().any(|a| norm(a) == norm(&disk))
    {
        return Err(refuse());
    }
    let root = root.ok_or("Docker Desktop's folder (LOCALAPPDATA) is not known")?;
    let meta = std::fs::symlink_metadata(&disk).map_err(|e| format!("{}: {e}", disk.display()))?;
    let is_vhdx = disk
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("vhdx"));
    if meta.file_type().is_symlink() || !meta.is_file() || !is_vhdx {
        return Err(refuse());
    }
    let real = std::fs::canonicalize(&disk).map_err(|e| format!("{}: {e}", disk.display()))?;
    let real_root = std::fs::canonicalize(root)
        .map_err(|e| format!("Docker Desktop's folder {}: {e}", root.display()))?;
    if !within(&real, &real_root) {
        return Err(format!(
            "{} is not inside {}",
            real.display(),
            real_root.display()
        ));
    }
    Ok(disk)
}

/// If both exist, the one written to most recently is the one in use.
fn active_disk() -> Option<PathBuf> {
    candidates()
        .into_iter()
        .filter(|p| p.is_file())
        .max_by_key(|p| p.metadata().and_then(|m| m.modified()).ok())
}

/// Bytes of the disk file that are not data: its size, less what Docker says it
/// stores, less a margin.
fn estimate(file_size: u64, used: u64) -> u64 {
    file_size.saturating_sub(used).saturating_sub(MARGIN)
}

/// `1.5GB`, `800kB`, `2GiB`: docker prints decimal units, `iB` is binary.
fn docker_bytes(s: &str) -> u64 {
    let s = s.trim();
    let split = s.find(|c: char| c.is_ascii_alphabetic()).unwrap_or(s.len());
    let Ok(n) = s[..split].trim().parse::<f64>() else {
        return 0;
    };
    let mult = match s[split..].trim().to_ascii_lowercase().as_str() {
        "" | "b" => 1.0,
        "kb" => 1e3,
        "mb" => 1e6,
        "gb" => 1e9,
        "tb" => 1e12,
        "kib" => 1024.0,
        "mib" => 1024.0 * 1024.0,
        "gib" => 1024.0 * 1024.0 * 1024.0,
        "tib" => 1024.0_f64.powi(4),
        _ => return 0,
    };
    (n * mult).max(0.0).round() as u64
}

/// Sum of `Size` over the lines of `docker system df --format "{{json .}}"`.
fn parse_df(stdout: &str) -> Option<u64> {
    let mut total = 0u64;
    let mut any = false;
    for line in stdout.lines().filter(|l| !l.trim().is_empty()) {
        let v: Value = serde_json::from_str(line).ok()?;
        total += docker_bytes(v.get("Size")?.as_str()?);
        any = true;
    }
    any.then_some(total)
}

// ── Scan ────────────────────────────────────────────────────────────────────

fn scan_group(ops: &dyn VmOps, disk: Option<PathBuf>) -> DevCleanerGroup {
    let Some(disk) = disk else {
        return group(
            Some("Docker Desktop's data disk was not found (WSL 2 backend not in use?)".into()),
            vec![],
        );
    };
    let used = match ops.used_bytes() {
        Ok(u) => u,
        Err(e) => {
            return group(
                Some(format!(
                    "Docker is not running ({e}). Start Docker Desktop to see how much its disk can give back"
                )),
                vec![],
            )
        }
    };
    let size = match ops.file_size(&disk) {
        Ok(s) => s,
        Err(e) => return group(Some(e), vec![]),
    };
    let reclaim = estimate(size, used);
    if reclaim < MIN_RECLAIM {
        return group(None, vec![]);
    }
    let path = disk.to_string_lossy().into_owned();
    group(
        None,
        vec![DevCleanerItem {
            id: format!("{ID}:{path}"),
            cleaner_id: ID.into(),
            path,
            kind: KIND.into(),
            // Windows pagefile growth may mask the gain on C:
            reason: format!(
                "The disk file is {} but Docker stores about {}, so compacting can return roughly {}. \
                 Stops Docker Desktop and WSL (containers with a restart policy come back afterwards) \
                 and needs a Windows administrator (UAC) prompt. Windows pagefile growth on C: can \
                 hide the gain.",
                gb(size),
                gb(used),
                gb(reclaim)
            ),
            size_bytes: reclaim,
            file_count: 0,
            risk: Risk::Review,
            group_label: None,
        }],
    )
}

// ── Clean ───────────────────────────────────────────────────────────────────

/// Everything `clean_one` does to the machine, so the order can be tested
/// without Docker.
trait VmOps {
    /// Bytes Docker says it stores (`docker system df`), or why it cannot say.
    fn used_bytes(&self) -> Result<u64, String>;
    fn file_size(&self, disk: &Path) -> Result<u64, String>;
    /// `fstrim` inside the VM; Docker must still be running.
    fn trim(&self) -> Result<(), String>;
    /// One elevated step: ask for administrator rights, and only once they are
    /// granted stop Docker Desktop and WSL and `diskpart` compact. Declining
    /// leaves Docker running.
    fn compact(&self, disk: &Path) -> Result<(), String>;
    /// Does Docker answer right now?
    fn is_running(&self) -> bool;
    /// Start Docker Desktop and wait until it answers.
    fn start(&self) -> Result<(), String>;
}

/// Starts Docker Desktop again if it is down, also when the code between
/// creating the guard and `finish` panics or returns early.
struct RestartGuard<'a> {
    ops: &'a dyn VmOps,
    armed: bool,
}

impl RestartGuard<'_> {
    /// Ok(true) when Docker had to be started, Ok(false) when it was still up.
    fn finish(&mut self) -> Result<bool, String> {
        self.armed = false;
        bring_back(self.ops)
    }
}

impl Drop for RestartGuard<'_> {
    fn drop(&mut self) {
        if self.armed {
            log_error!(
                "DiskCleaner",
                "interrupted while Docker Desktop may be stopped; starting it again"
            );
            if let Err(e) = bring_back(self.ops) {
                log_error!("DiskCleaner", "Docker did not come back: {e}");
            }
        }
    }
}

fn bring_back(ops: &dyn VmOps) -> Result<bool, String> {
    if ops.is_running() {
        log_info!("DiskCleaner", "Docker Desktop is running; nothing to start");
        return Ok(false);
    }
    log_info!("DiskCleaner", "starting Docker Desktop again");
    ops.start().map(|()| true)
}

fn clean_one(
    ops: &dyn VmOps,
    item: &DevCleanerItem,
    allowed: &[PathBuf],
    root: Option<&Path>,
) -> (Option<CleanedItem>, Vec<FailedCleanItem>) {
    let fail = |path: &str, kind: &str, error: String| {
        log_error!("DiskCleaner", "{path}: {error}");
        FailedCleanItem {
            path: path.into(),
            kind: kind.into(),
            error,
        }
    };
    let refuse = |error: String| (None, vec![fail(&item.path, &item.kind, error)]);

    if item.kind != KIND {
        return refuse(format!("not a VM disk item ({})", item.kind));
    }
    let disk = match checked_disk(&item.path, allowed, root) {
        Ok(d) => d,
        Err(e) => return refuse(e),
    };
    let disk = disk.as_path();

    // Look again: the scan may be old, and Docker may be stopped or busy now.
    let before = match ops.file_size(disk) {
        Ok(s) => s,
        Err(e) => return refuse(e),
    };
    let used = match ops.used_bytes() {
        Ok(u) => u,
        Err(e) => return refuse(format!("Docker must be running to compact its disk: {e}")),
    };
    let expected = estimate(before, used);
    if expected < MIN_RECLAIM {
        return refuse(format!(
            "only about {} could be reclaimed now, not worth stopping Docker for",
            gb(expected)
        ));
    }
    log_info!(
        "DiskCleaner",
        "compacting {}: {} on disk, {} in use, about {} expected",
        disk.display(),
        gb(before),
        gb(used),
        gb(expected)
    );

    if let Err(e) = ops.trim() {
        return refuse(format!(
            "fstrim inside the Docker VM failed, so nothing was changed: {e}"
        ));
    }
    log_info!(
        "DiskCleaner",
        "fstrim done; asking for administrator rights to stop Docker and compact"
    );

    // From here Docker may be stopped, so the guard brings it back on any exit.
    let mut guard = RestartGuard { ops, armed: true };
    let compacted = ops.compact(disk);
    // Whatever happened above, Docker must come back; a declined prompt never
    // stopped it, so then there is nothing to start.
    let restart = guard.finish();
    if let Err(e) = &restart {
        log_warn!("DiskCleaner", "Docker did not come back: {e}");
    }

    match compacted {
        Ok(()) => {
            // Only a smaller file counts; an unreadable size or one that did not
            // shrink reclaimed nothing.
            let freed = match ops.file_size(disk) {
                Ok(after) if after < before => before - after,
                _ => 0,
            };
            let after = before.saturating_sub(freed);
            log_info!(
                "DiskCleaner",
                "compaction done: {} -> {}",
                gb(before),
                gb(after)
            );
            let mut failed = vec![];
            if let Err(e) = restart {
                failed.push(fail(
                    "Docker Desktop",
                    "docker-restart",
                    format!("The disk was compacted but Docker Desktop did not start again: {e}. Start it from the Start menu."),
                ));
            }
            (
                Some(CleanedItem {
                    path: item.path.clone(),
                    kind: item.kind.clone(),
                    size_bytes: freed,
                }),
                failed,
            )
        }
        Err(e) => {
            let note = match restart {
                Ok(true) => " Docker Desktop was started again.".to_string(),
                Ok(false) => " Docker Desktop was left running.".to_string(),
                Err(r) => format!(" Docker Desktop could not be started again: {r}. Start it from the Start menu."),
            };
            refuse(format!("{e}.{note}"))
        }
    }
}

// ── The real machine ────────────────────────────────────────────────────────

struct Real;

const SHORT: Duration = Duration::from_secs(90);
const LONG: Duration = Duration::from_secs(10 * 60);

/// `wsl.exe` prints its own messages as UTF-16, which arrives full of NULs.
fn wsl_text(s: &str) -> String {
    s.replace('\u{0}', "").trim().to_string()
}

fn run_checked(program: &str, args: &[&str], timeout: Duration) -> Result<String, String> {
    let o = run_cmd(program, args, None, &[], timeout)?;
    let text = |s: &str| {
        if program == "wsl" {
            wsl_text(s)
        } else {
            s.trim().to_string()
        }
    };
    if o.success {
        Ok(text(&o.stdout))
    } else {
        let msg = o.message(&format!("{program} {} failed", args.join(" ")));
        Err(text(&msg))
    }
}

impl VmOps for Real {
    fn used_bytes(&self) -> Result<u64, String> {
        let out = run_checked("docker", &["system", "df", "--format", "{{json .}}"], SHORT)
            .map_err(|e| {
                if e.contains("could not start") {
                    "docker is not installed or not on PATH".to_string()
                } else {
                    e.lines().next().unwrap_or("no answer").to_string()
                }
            })?;
        parse_df(&out).ok_or_else(|| "could not read `docker system df`".to_string())
    }

    fn file_size(&self, disk: &Path) -> Result<u64, String> {
        std::fs::metadata(disk)
            .map(|m| m.len())
            .map_err(|e| format!("{}: {e}", disk.display()))
    }

    fn trim(&self) -> Result<(), String> {
        let out = run_checked(
            "wsl",
            &["-d", "docker-desktop", "-u", "root", "--", "fstrim", "-av"],
            LONG,
        )?;
        log_info!("DiskCleaner", "fstrim: {out}");
        Ok(())
    }

    fn compact(&self, disk: &Path) -> Result<(), String> {
        compact_elevated(disk)
    }

    fn is_running(&self) -> bool {
        run_checked("docker", &["info", "--format", "{{.ID}}"], SHORT).is_ok()
    }

    fn start(&self) -> Result<(), String> {
        run_checked("docker", &["desktop", "start"], LONG)
            .map_err(|e| format!("docker desktop start: {e}"))?;
        for _ in 0..60 {
            if run_checked("docker", &["info", "--format", "{{.ID}}"], SHORT).is_ok() {
                return Ok(());
            }
            std::thread::sleep(Duration::from_secs(3));
        }
        Err("Docker did not answer within 3 minutes of starting".into())
    }
}

fn ps_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', "''"))
}

/// What the elevated script exits with when it fails before diskpart gives a
/// code of its own. Anything else is diskpart's.
const EXIT_NO_FOLDER: i32 = 90;
const EXIT_STOP: i32 = 91;
const EXIT_WSL: i32 = 92;
const EXIT_NO_RESULT: i32 = 93;

/// The PowerShell the elevated process runs. It is passed as `-EncodedCommand`,
/// so nothing on disk is run with administrator rights, and it does all of:
/// - makes a folder only administrators and SYSTEM can open (the ACL is part of
///   the creating call) for the two diskpart scripts, ANSI as diskpart reads them;
/// - stops Docker Desktop, then WSL, then waits for the disk to be released;
/// - compacts, then always tries to detach the disk so a failed compaction
///   cannot leave it attached read-only;
/// - removes the folder.
///
/// `$rc` names the step in progress until diskpart answers, so an exception
/// (a missing `docker`, say) still exits with that step's code. A diskpart that
/// left no `$LASTEXITCODE` is a failure, not a success: `exit $null` is 0.
fn elevated_script(disk: &Path) -> String {
    let select = format!("select vdisk file=\"{}\"", disk.to_string_lossy());
    let lines = |ls: &[&str]| ls.iter().map(|l| ps_quote(l)).collect::<Vec<_>>().join(",");
    format!(
        "$ErrorActionPreference = 'Continue'\n\
         $d = $null\n\
         try {{\n\
         $acl = New-Object Security.AccessControl.DirectorySecurity\n\
         $acl.SetSecurityDescriptorSddlForm('D:P(A;OICI;FA;;;BA)(A;OICI;FA;;;SY)')\n\
         $d = Join-Path $env:ProgramData ('portal-vm-' + [guid]::NewGuid().ToString('N'))\n\
         $null = [IO.Directory]::CreateDirectory($d, $acl)\n\
         }} catch {{ exit {no_folder} }}\n\
         $rc = {stop}\n\
         try {{\n\
         & docker desktop stop *> $null\n\
         if ($LASTEXITCODE -eq 0) {{\n\
         $rc = {wsl}\n\
         & wsl --shutdown *> $null\n\
         if ($LASTEXITCODE -eq 0) {{\n\
         $rc = {no_result}\n\
         Start-Sleep -Seconds 8\n\
         $c = Join-Path $d 'compact.txt'\n\
         $x = Join-Path $d 'detach.txt'\n\
         Set-Content -Path $c -Encoding Default -Value @({compact_lines})\n\
         Set-Content -Path $x -Encoding Default -Value @({detach_lines})\n\
         $LASTEXITCODE = $null\n\
         & diskpart /s $c *> $null\n\
         if ($null -ne $LASTEXITCODE) {{ $rc = $LASTEXITCODE }}\n\
         & diskpart /s $x *> $null\n\
         }}\n\
         }}\n\
         }} catch {{ }} finally {{\n\
         Remove-Item -LiteralPath $d -Recurse -Force -ErrorAction SilentlyContinue\n\
         }}\n\
         exit $rc\n",
        no_folder = EXIT_NO_FOLDER,
        stop = EXIT_STOP,
        wsl = EXIT_WSL,
        no_result = EXIT_NO_RESULT,
        compact_lines = lines(&[
            &select,
            "attach vdisk readonly",
            "compact vdisk",
            "detach vdisk",
            "exit"
        ]),
        detach_lines = lines(&[&select, "detach vdisk", "exit"]),
    )
}

/// What `powershell -EncodedCommand` takes: the script as UTF-16LE, in base64.
fn encode_command(script: &str) -> String {
    let bytes: Vec<u8> = script.encode_utf16().flat_map(u16::to_le_bytes).collect();
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

/// The exit code `run_elevated` reports inside its error text.
fn exit_code(err: &str) -> Option<i32> {
    err.split("code Some(")
        .nth(1)?
        .split(')')
        .next()?
        .trim()
        .parse()
        .ok()
}

fn explain_exit(err: &str) -> String {
    match exit_code(err) {
        Some(EXIT_NO_FOLDER) => {
            "the administrator step could not make its private working folder, so nothing was changed".into()
        }
        Some(EXIT_STOP) => {
            "Docker Desktop did not stop (`docker desktop stop` failed), so the disk was not compacted".into()
        }
        Some(EXIT_WSL) => "`wsl --shutdown` failed, so the disk was not compacted".into(),
        Some(EXIT_NO_RESULT) => {
            "diskpart gave no result, so the disk is treated as not compacted".into()
        }
        Some(code) => format!("diskpart failed with exit code {code}; the disk may not have been compacted"),
        None => format!("the administrator step failed: {err}"),
    }
}

fn compact_elevated(disk: &Path) -> Result<(), String> {
    let script = elevated_script(disk);
    log_info!(
        "DiskCleaner",
        "asking for administrator rights to stop Docker and run diskpart"
    );
    let ran = elevation::run_elevated(
        "powershell.exe",
        &[
            "-NoProfile".into(),
            "-ExecutionPolicy".into(),
            "Bypass".into(),
            "-EncodedCommand".into(),
            encode_command(&script),
        ],
    );
    match ran {
        Ok(r) if r.success => Ok(()),
        Ok(r) if r.cancelled => {
            Err("The administrator (UAC) prompt was declined, so nothing was changed".into())
        }
        Ok(r) => Err(r.message),
        Err(e) => Err(explain_exit(&e)),
    }
}

/// What the live test prints for the real machine: the disk, its size, what
/// Docker stores and the estimate.
#[cfg(test)]
pub(super) fn describe_machine() -> String {
    let Some(disk) = active_disk() else {
        return "no Docker data disk found".into();
    };
    let size = Real.file_size(&disk);
    let used = Real.used_bytes();
    match (&size, &used) {
        (Ok(s), Ok(u)) => format!(
            "{}: {} on disk, Docker stores {}, estimate {} (offered from {})",
            disk.display(),
            gb(*s),
            gb(*u),
            gb(estimate(*s, *u)),
            gb(MIN_RECLAIM)
        ),
        _ => format!("{}: size {size:?}, docker {used:?}", disk.display()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::{Cell, RefCell};

    #[test]
    fn docker_sizes_are_decimal_unless_marked_binary() {
        assert_eq!(docker_bytes("0B"), 0);
        assert_eq!(docker_bytes("1.5GB"), 1_500_000_000);
        assert_eq!(docker_bytes("800kB"), 800_000);
        assert_eq!(docker_bytes("2GiB"), 2 * GIB);
        assert_eq!(docker_bytes("nonsense"), 0);
        assert_eq!(docker_bytes(""), 0);
    }

    #[test]
    fn df_output_is_summed() {
        let out = "{\"Type\":\"Images\",\"Size\":\"4.2GB\",\"Reclaimable\":\"1GB (20%)\"}\n\
                   {\"Type\":\"Containers\",\"Size\":\"100MB\"}\n\
                   {\"Type\":\"Local Volumes\",\"Size\":\"0B\"}\n\
                   {\"Type\":\"Build Cache\",\"Size\":\"1.3GB\"}\n";
        assert_eq!(
            parse_df(out),
            Some(4_200_000_000 + 100_000_000 + 1_300_000_000)
        );
        assert_eq!(parse_df(""), None);
        assert_eq!(parse_df("error during connect"), None);
    }

    #[test]
    fn estimate_leaves_a_margin_and_never_underflows() {
        assert_eq!(estimate(20 * GIB, 8 * GIB), 11 * GIB);
        assert_eq!(estimate(5 * GIB, 8 * GIB), 0);
        assert_eq!(estimate(8 * GIB, 8 * GIB), 0);
    }

    fn script() -> String {
        elevated_script(Path::new(
            r"C:\Users\O'Neil\AppData\Local\Docker\wsl\disk\docker_data.vhdx",
        ))
    }

    #[test]
    fn the_elevated_script_stops_docker_then_compacts_and_quotes_paths() {
        let s = script();
        let at = |needle: &str| {
            s.find(needle)
                .unwrap_or_else(|| panic!("missing {needle}: {s}"))
        };
        // Stopping is inside the elevated step, so it happens after the prompt.
        assert!(at("docker desktop stop") < at("wsl --shutdown"));
        assert!(at("wsl --shutdown") < at("attach vdisk readonly"));
        assert!(at("attach vdisk readonly") < at("compact vdisk"));
        assert!(at("compact vdisk") < at("'detach vdisk','exit'"));
        assert!(
            s.contains("select vdisk file=\"C:\\Users\\O''Neil\\"),
            "{s}"
        );
        // The detach script runs even when compaction failed, but the exit code is compaction's.
        assert!(at("diskpart /s $c") < at("diskpart /s $x"));
        assert!(s.trim_end().ends_with("exit $rc"));
    }

    #[test]
    fn a_diskpart_with_no_exit_code_is_a_failure_not_a_success() {
        let s = script();
        // `exit $null` is 0, so the code is cleared first and `$rc` starts as a failure.
        assert!(s.contains("$LASTEXITCODE = $null"));
        assert!(s.contains(&format!("$rc = {EXIT_NO_RESULT}")));
        assert!(s.contains("if ($null -ne $LASTEXITCODE) { $rc = $LASTEXITCODE }"));

        assert!(explain_exit("PowerShell exited with code Some(93)").contains("no result"));
        assert!(explain_exit("PowerShell exited with code Some(91)").contains("did not stop"));
        assert!(explain_exit("PowerShell exited with code Some(92)").contains("wsl --shutdown"));
        assert!(explain_exit("PowerShell exited with code Some(5)").contains("exit code 5"));
        assert!(explain_exit("boom").contains("boom"));
        assert_eq!(exit_code("PowerShell exited with code None"), None);
    }

    #[test]
    fn nothing_predictable_is_written_for_the_elevated_process_to_run() {
        let s = script();
        let encoded = encode_command(&s);
        // The elevated process gets exactly this text.
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(&encoded)
            .unwrap();
        let units: Vec<u16> = bytes
            .chunks_exact(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .collect();
        assert_eq!(String::from_utf16(&units).unwrap(), s);
        // Start-Process joins arguments without quoting them.
        assert!(!encoded.contains([' ', '"', '\'']));
        // The diskpart scripts go to a folder only administrators can open, with a random name.
        assert!(s.contains("'D:P(A;OICI;FA;;;BA)(A;OICI;FA;;;SY)'"));
        assert!(s.contains("[guid]::NewGuid()") && s.contains("CreateDirectory($d, $acl)"));
        assert!(!s.to_lowercase().contains("temp") && !s.contains(".ps1"));
        // It still has to fit on the command line of Start-Process -Verb RunAs.
        assert!(encoded.len() < 6000, "{} characters", encoded.len());
    }

    /// Parse only: running it would stop Docker.
    #[cfg(windows)]
    #[test]
    fn windows_powershell_parses_the_elevated_script() {
        let out = std::process::Command::new("powershell")
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                "$e = $null; $t = $null; [void][System.Management.Automation.Language.Parser]::ParseInput($env:PORTAL_PS_TEST, [ref]$t, [ref]$e); if ($e) { $e | ForEach-Object { $_.Message }; exit 1 }",
            ])
            .env("PORTAL_PS_TEST", script())
            .output()
            .unwrap();
        assert!(
            out.status.success(),
            "{}",
            String::from_utf8_lossy(&out.stdout)
        );
    }

    // ── orchestration, with a recording stand-in for the machine ──

    struct Fake {
        calls: RefCell<Vec<&'static str>>,
        sizes: RefCell<Vec<u64>>,
        used: Result<u64, String>,
        trim: Result<(), String>,
        compact: Result<(), String>,
        /// Whether `compact` got as far as stopping Docker; a declined prompt did not.
        stops_docker: bool,
        /// `compact` panics after stopping Docker.
        panics: bool,
        start: Result<(), String>,
        running: Cell<bool>,
        reads: Cell<usize>,
    }

    impl Fake {
        fn ok() -> Self {
            Self {
                calls: RefCell::new(vec![]),
                sizes: RefCell::new(vec![20 * GIB, 9 * GIB]),
                used: Ok(8 * GIB),
                trim: Ok(()),
                compact: Ok(()),
                stops_docker: true,
                panics: false,
                start: Ok(()),
                running: Cell::new(true),
                reads: Cell::new(0),
            }
        }
        fn calls(&self) -> Vec<&'static str> {
            self.calls.borrow().clone()
        }
    }

    impl VmOps for Fake {
        fn used_bytes(&self) -> Result<u64, String> {
            self.calls.borrow_mut().push("used");
            self.used.clone()
        }
        fn file_size(&self, _: &Path) -> Result<u64, String> {
            self.calls.borrow_mut().push("size");
            let sizes = self.sizes.borrow();
            let i = self.reads.get().min(sizes.len() - 1);
            self.reads.set(self.reads.get() + 1);
            Ok(sizes[i])
        }
        fn trim(&self) -> Result<(), String> {
            self.calls.borrow_mut().push("trim");
            self.trim.clone()
        }
        fn compact(&self, _: &Path) -> Result<(), String> {
            self.calls.borrow_mut().push("compact");
            if self.stops_docker {
                self.running.set(false);
            }
            assert!(!self.panics, "compact blew up");
            self.compact.clone()
        }
        fn is_running(&self) -> bool {
            self.calls.borrow_mut().push("running");
            self.running.get()
        }
        fn start(&self) -> Result<(), String> {
            self.calls.borrow_mut().push("start");
            if self.start.is_ok() {
                self.running.set(true);
            }
            self.start.clone()
        }
    }

    /// A real file stands in for the vhdx so the existence check passes; the
    /// folder that holds it stands in for `%LOCALAPPDATA%\Docker\wsl`.
    fn disk_and_item() -> (tempfile::TempDir, PathBuf, DevCleanerItem) {
        let d = tempfile::tempdir().unwrap();
        let disk = d.path().join("docker_data.vhdx");
        std::fs::write(&disk, "x").unwrap();
        let item = DevCleanerItem {
            id: String::new(),
            cleaner_id: ID.into(),
            path: disk.to_string_lossy().into_owned(),
            kind: KIND.into(),
            reason: String::new(),
            size_bytes: 0,
            file_count: 0,
            risk: Risk::Safe,
            group_label: None,
        };
        (d, disk, item)
    }

    #[test]
    fn trim_first_then_one_elevated_step_then_start() {
        let (d, disk, item) = disk_and_item();
        let ops = Fake::ok();
        let (cleaned, failed) = clean_one(&ops, &item, &[disk], Some(d.path()));

        assert_eq!(
            ops.calls(),
            ["size", "used", "trim", "compact", "running", "start", "size"],
            "Docker is stopped inside the elevated step, never before it"
        );
        assert!(failed.is_empty());
        assert_eq!(cleaned.unwrap().size_bytes, 11 * GIB, "before minus after");
    }

    #[test]
    fn a_declined_admin_prompt_leaves_docker_running_and_restarts_nothing() {
        let (d, disk, item) = disk_and_item();
        let ops = Fake {
            compact: Err("The administrator (UAC) prompt was declined".into()),
            stops_docker: false,
            ..Fake::ok()
        };
        let (cleaned, failed) = clean_one(&ops, &item, &[disk], Some(d.path()));

        assert!(cleaned.is_none());
        assert!(failed[0].error.contains("declined") && failed[0].error.contains("left running"));
        assert_eq!(
            ops.calls(),
            ["size", "used", "trim", "compact", "running"],
            "no downtime: Docker is neither stopped nor started"
        );
    }

    #[test]
    fn a_failed_stop_inside_the_elevated_step_still_restarts_docker() {
        let (d, disk, item) = disk_and_item();
        let ops = Fake {
            compact: Err("Docker Desktop did not stop".into()),
            ..Fake::ok()
        };
        let (cleaned, failed) = clean_one(&ops, &item, &[disk], Some(d.path()));
        assert!(cleaned.is_none() && failed.len() == 1);
        assert!(failed[0].error.contains("started again"));
        assert_eq!(
            ops.calls(),
            ["size", "used", "trim", "compact", "running", "start"]
        );
    }

    #[test]
    fn a_panic_while_docker_is_stopped_still_restarts_it() {
        let (d, disk, item) = disk_and_item();
        let ops = Fake {
            panics: true,
            ..Fake::ok()
        };
        let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            clean_one(&ops, &item, &[disk], Some(d.path()))
        }));
        assert!(result.is_err(), "the panic goes on");
        assert_eq!(ops.calls().last(), Some(&"start"));
        assert!(ops.running.get(), "Docker is back");
    }

    #[test]
    fn a_failed_fstrim_changes_nothing() {
        let (d, disk, item) = disk_and_item();
        let ops = Fake {
            trim: Err("no distribution".into()),
            ..Fake::ok()
        };
        let (cleaned, failed) = clean_one(&ops, &item, &[disk], Some(d.path()));
        assert!(cleaned.is_none());
        assert!(failed[0].error.contains("nothing was changed"));
        assert_eq!(
            ops.calls(),
            ["size", "used", "trim"],
            "Docker is never stopped"
        );
    }

    #[test]
    fn docker_failing_to_come_back_is_reported_beside_the_result() {
        let (d, disk, item) = disk_and_item();
        let ops = Fake {
            start: Err("no answer".into()),
            ..Fake::ok()
        };
        let (cleaned, failed) = clean_one(&ops, &item, &[disk], Some(d.path()));
        assert!(cleaned.is_some());
        assert_eq!(failed.len(), 1);
        assert_eq!(failed[0].kind, "docker-restart");
    }

    #[test]
    fn a_file_that_did_not_shrink_reclaimed_nothing() {
        for sizes in [vec![20 * GIB, 20 * GIB], vec![20 * GIB, 25 * GIB]] {
            let (d, disk, item) = disk_and_item();
            let ops = Fake {
                sizes: RefCell::new(sizes),
                ..Fake::ok()
            };
            let (cleaned, failed) = clean_one(&ops, &item, &[disk], Some(d.path()));
            assert!(failed.is_empty());
            assert_eq!(cleaned.unwrap().size_bytes, 0, "not the estimate");
        }
    }

    #[test]
    fn refuses_a_small_gain_a_stopped_docker_and_any_other_path() {
        let (d, disk, item) = disk_and_item();
        let root = Some(d.path());

        let small = Fake {
            sizes: RefCell::new(vec![9 * GIB]),
            ..Fake::ok()
        };
        let (c, f) = clean_one(&small, &item, std::slice::from_ref(&disk), root);
        assert!(c.is_none() && f[0].error.contains("not worth"));
        assert_eq!(small.calls(), ["size", "used"]);

        let down = Fake {
            used: Err("daemon not running".into()),
            ..Fake::ok()
        };
        let (c, f) = clean_one(&down, &item, std::slice::from_ref(&disk), root);
        assert!(c.is_none() && f[0].error.contains("must be running"));
        assert!(!down.calls().contains(&"compact"));

        let elsewhere = Fake::ok();
        let other = DevCleanerItem {
            path: d.path().join("other.vhdx").to_string_lossy().into_owned(),
            ..item.clone()
        };
        let (c, _) = clean_one(&elsewhere, &other, std::slice::from_ref(&disk), root);
        assert!(c.is_none());
        let wrong_kind = DevCleanerItem {
            kind: "worktree".into(),
            ..item.clone()
        };
        let (c, _) = clean_one(&elsewhere, &wrong_kind, std::slice::from_ref(&disk), root);
        assert!(c.is_none());
        assert!(elsewhere.calls().is_empty(), "nothing touched");
    }

    #[test]
    fn the_disk_must_be_a_plain_vhdx_inside_dockers_own_folder() {
        let (d, disk, item) = disk_and_item();
        let allowed = [disk.clone()];
        let text = disk.to_string_lossy().into_owned();
        assert!(checked_disk(&text, &allowed, Some(d.path())).is_ok());

        // A real vhdx somewhere else is refused even when it is on the list.
        let other = tempfile::tempdir().unwrap();
        let outside = other.path().join("docker_data.vhdx");
        std::fs::write(&outside, "x").unwrap();
        let ops = Fake::ok();
        let outside_item = DevCleanerItem {
            path: outside.to_string_lossy().into_owned(),
            ..item
        };
        let (c, f) = clean_one(
            &ops,
            &outside_item,
            std::slice::from_ref(&outside),
            Some(d.path()),
        );
        assert!(
            c.is_none() && f[0].error.contains("is not inside"),
            "{}",
            f[0].error
        );
        assert!(ops.calls().is_empty(), "nothing touched");

        // No known folder, a missing file, a folder, a wrong extension.
        assert!(checked_disk(&text, &allowed, None).is_err());
        let missing = d.path().join("gone.vhdx");
        let missing_text = missing.to_string_lossy().into_owned();
        assert!(checked_disk(&missing_text, &[missing], Some(d.path())).is_err());
        let folder = d.path().join("dir.vhdx");
        std::fs::create_dir(&folder).unwrap();
        let folder_text = folder.to_string_lossy().into_owned();
        assert!(checked_disk(&folder_text, &[folder], Some(d.path())).is_err());
        let txt = d.path().join("notes.txt");
        std::fs::write(&txt, "x").unwrap();
        let txt_text = txt.to_string_lossy().into_owned();
        assert!(checked_disk(&txt_text, &[txt], Some(d.path())).is_err());

        // Dot segments, and a name that would change what diskpart is told.
        let dotted = format!(
            "{}{}.{}docker_data.vhdx",
            d.path().display(),
            std::path::MAIN_SEPARATOR,
            std::path::MAIN_SEPARATOR
        );
        assert!(checked_disk(&dotted, &[PathBuf::from(&dotted)], Some(d.path())).is_err());
        let injected = format!("{text}\"\r\nclean all");
        let err = checked_disk(&injected, &[PathBuf::from(&injected)], Some(d.path())).unwrap_err();
        assert!(err.contains("not allowed"), "{err}");
    }

    #[test]
    fn a_link_to_a_disk_elsewhere_is_refused() {
        let (d, _, _) = disk_and_item();
        let other = tempfile::tempdir().unwrap();
        mk_vhdx(&other.path().join("real"));
        let link = d.path().join("linked");
        if !super::super::util::make_dir_link(&link, &other.path().join("real")) {
            return;
        }
        let through = link.join("docker_data.vhdx");
        let text = through.to_string_lossy().into_owned();
        let err = checked_disk(&text, &[through], Some(d.path())).unwrap_err();
        assert!(err.contains("is not inside"), "{err}");
    }

    fn mk_vhdx(dir: &Path) {
        std::fs::create_dir_all(dir).unwrap();
        std::fs::write(dir.join("docker_data.vhdx"), "x").unwrap();
    }

    #[test]
    fn scan_reports_one_item_only_for_a_big_enough_gain() {
        let (_d, disk, _) = disk_and_item();

        let big = Fake::ok(); // 20 GiB file, 8 GiB used
        let g = scan_group(&big, Some(disk.clone()));
        assert!(g.available);
        assert_eq!(g.items.len(), 1);
        let i = &g.items[0];
        assert!(i.kind == KIND && i.risk == Risk::Review);
        assert_eq!(i.size_bytes, 11 * GIB);
        assert_eq!(g.total_bytes, 11 * GIB);
        for needle in [
            "Stops Docker Desktop and WSL",
            "administrator",
            "restart policy",
            "pagefile",
        ] {
            assert!(i.reason.contains(needle), "missing {needle}: {}", i.reason);
        }

        let small = Fake {
            sizes: RefCell::new(vec![9 * GIB]),
            ..Fake::ok()
        };
        let g = scan_group(&small, Some(disk.clone()));
        assert!(g.available && g.items.is_empty());

        let down = Fake {
            used: Err("daemon not running".into()),
            ..Fake::ok()
        };
        let g = scan_group(&down, Some(disk));
        assert!(!g.available);
        assert!(g
            .unavailable_reason
            .unwrap()
            .contains("Docker is not running"));

        let g = scan_group(&Fake::ok(), None);
        assert!(!g.available);
    }
}
