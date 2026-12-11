//! Pluggable dev-tool cleaners — each implementation discovers reclaimable
//! resources via its own mechanism (CLI, filesystem walk, …). Register new
//! cleaners in `registry()` below.

pub mod cargo_build_dirs;
pub mod container_runtime;
mod discovery;
pub mod git_worktrees;
pub mod known_caches;
pub mod projects;
pub mod temp_files;
mod util;
pub mod vm_disk;

use std::sync::atomic::AtomicBool;

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::domains::disk::classify::Risk;
use crate::domains::disk::scan;

/// Scan roots and protected paths shared by filesystem-walk cleaners.
#[derive(Clone, Default)]
pub struct DevCleanerScanContext {
    pub roots: Vec<String>,
    pub extra_protected: Vec<String>,
}

/// Progress + cancellation hooks for long filesystem walks.
pub struct DevCleanerWalkHooks<'a> {
    pub cancel: &'a AtomicBool,
    pub on_progress: &'a dyn Fn(scan::Progress),
}

/// One reclaimable resource surfaced for human review.
#[derive(Serialize, Deserialize, Clone, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/domains/disk/generated/")]
pub struct DevCleanerItem {
    pub id: String,
    pub cleaner_id: String,
    pub path: String,
    pub kind: String,
    pub reason: String,
    #[ts(type = "number")]
    pub size_bytes: u64,
    #[ts(type = "number")]
    pub file_count: u64,
    pub risk: Risk,
    /// Parent grouping key — e.g. project root for nested UI.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub group_label: Option<String>,
}

/// Scan result from a single cleaner implementation.
#[derive(Serialize, Clone, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/domains/disk/generated/")]
pub struct DevCleanerGroup {
    pub cleaner_id: String,
    pub label: String,
    pub available: bool,
    pub unavailable_reason: Option<String>,
    #[ts(type = "number")]
    pub total_bytes: u64,
    pub items: Vec<DevCleanerItem>,
}

/// Combined scan across every registered cleaner.
#[derive(Serialize, Clone, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/domains/disk/generated/")]
pub struct DevCleanerScan {
    #[ts(type = "number")]
    pub total_bytes: u64,
    #[ts(type = "number")]
    pub item_count: usize,
    pub groups: Vec<DevCleanerGroup>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DevCleanerCleanItem {
    pub cleaner_id: String,
    pub id: String,
    pub path: String,
    pub kind: String,
    /// Hard-delete instead of moving to the Recycle Bin. Ignored by cleaners
    /// (containers, worktrees, Cargo build dirs, temp files, the VM disk) that
    /// are already permanent by nature.
    #[serde(default)]
    pub permanent: bool,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/domains/disk/generated/")]
pub struct CleanedItem {
    pub path: String,
    pub kind: String,
    #[ts(type = "number")]
    pub size_bytes: u64,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/domains/disk/generated/")]
pub struct FailedCleanItem {
    pub path: String,
    pub kind: String,
    pub error: String,
}

#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/domains/disk/generated/")]
pub struct DevCleanerCleanResult {
    pub cleaned: Vec<CleanedItem>,
    pub failed: Vec<FailedCleanItem>,
    #[ts(type = "number")]
    pub reclaimed_bytes: u64,
}

/// Live progress while dev-cleaner items are removed.
#[derive(Serialize, Clone, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/domains/disk/generated/")]
pub struct DevCleanerCleanProgress {
    #[ts(type = "number")]
    pub done: usize,
    #[ts(type = "number")]
    pub total: usize,
    pub current_path: String,
}

/// Strategy interface for dev-tool disk cleaners.
pub trait DevCleaner: Send + Sync {
    fn id(&self) -> &'static str;
    fn label(&self) -> &'static str;
    /// True when `scan` needs filesystem roots in the context (e.g. projects).
    fn needs_roots(&self) -> bool;
    /// What to tell the user when `needs_roots` and none are picked.
    fn roots_hint(&self) -> &'static str {
        "Pick one or more drives or folders to scan for project junk"
    }
    fn scan(
        &self,
        ctx: &DevCleanerScanContext,
        hooks: Option<&DevCleanerWalkHooks<'_>>,
    ) -> Result<DevCleanerGroup, String>;
    fn clean(
        &self,
        items: &[DevCleanerItem],
        permanent: bool,
    ) -> (Vec<CleanedItem>, Vec<FailedCleanItem>);
}

fn registry() -> Vec<Box<dyn DevCleaner>> {
    vec![
        Box::new(known_caches::KnownCachesCleaner),
        Box::new(projects::ProjectDevCleaner),
        Box::new(git_worktrees::GitWorktreesCleaner),
        Box::new(cargo_build_dirs::CargoBuildDirsCleaner),
        Box::new(temp_files::TempFilesCleaner::default()),
        Box::new(container_runtime::ContainerRuntimeCleaner::docker()),
        Box::new(container_runtime::ContainerRuntimeCleaner::podman()),
        Box::new(vm_disk::VmDiskCleaner),
    ]
}

/// Runs every registered cleaner and merges results.
pub fn scan_all(
    ctx: DevCleanerScanContext,
    hooks: Option<&DevCleanerWalkHooks<'_>>,
) -> Result<DevCleanerScan, String> {
    let mut groups = Vec::new();
    for cleaner in registry() {
        let group = if cleaner.needs_roots() && ctx.roots.is_empty() {
            DevCleanerGroup {
                cleaner_id: cleaner.id().to_string(),
                label: cleaner.label().to_string(),
                available: false,
                unavailable_reason: Some(cleaner.roots_hint().into()),
                total_bytes: 0,
                items: vec![],
            }
        } else {
            cleaner.scan(&ctx, if cleaner.needs_roots() { hooks } else { None })?
        };
        groups.push(group);
    }

    let total_bytes = groups.iter().map(|g| g.total_bytes).sum();
    // `Risk::Danger` rows are shown so the user can see why something was kept
    // (a dirty worktree); they are not reclaimable and not counted.
    let item_count = groups
        .iter()
        .flat_map(|g| &g.items)
        .filter(|i| i.risk != Risk::Danger)
        .count();
    Ok(DevCleanerScan {
        total_bytes,
        item_count,
        groups,
    })
}

/// Removes user-confirmed items, routing each to its owning cleaner.
pub fn clean_items<F: FnMut(DevCleanerCleanProgress)>(
    items: Vec<DevCleanerCleanItem>,
    mut on_progress: F,
) -> DevCleanerCleanResult {
    let cleaners = registry();
    let mut cleaned = Vec::new();
    let mut failed = Vec::new();
    let mut reclaimed_bytes = 0u64;
    let total = items.len();

    for (i, item) in items.into_iter().enumerate() {
        on_progress(DevCleanerCleanProgress {
            done: i,
            total,
            current_path: item.path.clone(),
        });

        let Some(cleaner) = cleaners.iter().find(|c| c.id() == item.cleaner_id) else {
            failed.push(FailedCleanItem {
                path: item.path,
                kind: item.kind,
                error: format!("unknown cleaner: {}", item.cleaner_id),
            });
            continue;
        };

        let dev_item = DevCleanerItem {
            id: item.id,
            cleaner_id: item.cleaner_id,
            path: item.path.clone(),
            kind: item.kind,
            reason: String::new(),
            size_bytes: 0,
            file_count: 0,
            risk: Risk::Safe,
            group_label: None,
        };

        let (mut ok, mut err) = cleaner.clean(&[dev_item], item.permanent);
        for c in &ok {
            reclaimed_bytes += c.size_bytes;
        }
        cleaned.append(&mut ok);
        failed.append(&mut err);

        on_progress(DevCleanerCleanProgress {
            done: i + 1,
            total,
            current_path: String::new(),
        });
    }

    DevCleanerCleanResult {
        cleaned,
        failed,
        reclaimed_bytes,
    }
}

#[cfg(test)]
mod live {
    use super::*;

    /// Read-only scan of the four newer cleaners against this machine. Never
    /// cleans. Roots come from `PORTAL_LIVE_ROOTS` (`;`-separated), else `D:\projects`.
    /// Run: `cargo test live_scan_real_machine -- --ignored --nocapture`
    #[test]
    #[ignore = "reads the real machine"]
    fn live_scan_real_machine() {
        let roots: Vec<String> = std::env::var("PORTAL_LIVE_ROOTS")
            .unwrap_or_else(|_| r"D:\projects".into())
            .split(';')
            .filter(|r| !r.is_empty())
            .map(str::to_string)
            .collect();
        let ctx = DevCleanerScanContext {
            roots,
            extra_protected: vec![],
        };
        let cancel = AtomicBool::new(false);
        let hooks = DevCleanerWalkHooks {
            cancel: &cancel,
            on_progress: &|_| {},
        };
        let gb = |b: u64| format!("{:.2} GB", b as f64 / 1_073_741_824.0);

        // Today nothing under D:uild\cargo is a week old, so also show what the
        // Cargo scan would list ten days from now (still read-only).
        let later = std::time::SystemTime::now() + std::time::Duration::from_secs(10 * 24 * 3600);
        let simulated = cargo_build_dirs::CargoBuildDirsCleaner
            .scan_at(&ctx, Some(&hooks), later)
            .unwrap();
        println!(
            "
== SIMULATED +10 days: {} total={} items={}",
            simulated.label,
            gb(simulated.total_bytes),
            simulated.items.len()
        );
        for i in simulated.items.iter().take(12) {
            println!("   {:>10} {:<18} {}", gb(i.size_bytes), i.kind, i.path);
        }

        for id in ["git_worktrees", "cargo_build_dirs", "temp_files", "vm_disk"] {
            let cleaner = registry().into_iter().find(|c| c.id() == id).unwrap();
            let started = std::time::Instant::now();
            let group = cleaner
                .scan(&ctx, cleaner.needs_roots().then_some(&hooks))
                .unwrap();
            println!(
                "\n== {} [{}] available={} total={} items={} ({:.1}s)",
                group.label,
                group.cleaner_id,
                group.available,
                gb(group.total_bytes),
                group.items.len(),
                started.elapsed().as_secs_f32()
            );
            if let Some(why) = &group.unavailable_reason {
                println!("   unavailable: {why}");
            }
            if id == "vm_disk" {
                println!("   {}", vm_disk::describe_machine());
            }
            for i in group.items.iter().take(25) {
                let risk = match i.risk {
                    Risk::Safe => "Safe",
                    Risk::Review => "Review",
                    Risk::Danger => "Danger",
                };
                println!(
                    "   {:>10} {:<6} {:<18} {}\n              {}",
                    gb(i.size_bytes),
                    risk,
                    i.kind,
                    i.path,
                    i.reason
                );
            }
            if group.items.len() > 25 {
                println!("   ... {} more", group.items.len() - 25);
            }
        }
    }
}
