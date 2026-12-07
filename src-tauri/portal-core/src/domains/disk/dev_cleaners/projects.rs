//! Project-ecosystem cleaner — walks drives/folders, finds marker files
//! (package.json, Cargo.toml, …), flags regenerable temp dirs under each root.

use std::collections::{BTreeSet, HashMap};
use std::path::{Path, PathBuf};

use serde::Serialize;
use ts_rs::TS;

use super::{
    CleanedItem, DevCleaner, DevCleanerGroup, DevCleanerItem, DevCleanerScanContext,
    DevCleanerWalkHooks, FailedCleanItem,
};
use crate::domains::disk::classify::{is_protected, Risk};
use crate::domains::disk::quarantine::{self, QuarantineItem};
use crate::domains::disk::scan::{self, FileEntry};
use crate::domains::projects::move_lock::is_within;

/// A recognized project ecosystem: how we detect its root and which of its
/// directories are regenerable (rebuilt by the toolchain — safe to reclaim).
struct Ecosystem {
    kind: &'static str,
    markers: &'static [&'static str],
    marker_exts: &'static [&'static str],
    temp_dirs: &'static [&'static str],
}

const ECOSYSTEMS: &[Ecosystem] = &[
    Ecosystem {
        kind: "node",
        markers: &["package.json"],
        marker_exts: &[],
        temp_dirs: &[
            "node_modules",
            ".next",
            ".nuxt",
            "dist",
            ".turbo",
            ".parcel-cache",
            ".svelte-kit",
            ".angular",
            "coverage",
        ],
    },
    Ecosystem {
        kind: "rust",
        markers: &["Cargo.toml"],
        marker_exts: &[],
        temp_dirs: &["target"],
    },
    Ecosystem {
        kind: "maven",
        markers: &["pom.xml"],
        marker_exts: &[],
        temp_dirs: &["target"],
    },
    Ecosystem {
        kind: "gradle",
        markers: &[
            "build.gradle",
            "build.gradle.kts",
            "settings.gradle",
            "settings.gradle.kts",
        ],
        marker_exts: &[],
        temp_dirs: &["build", ".gradle"],
    },
    Ecosystem {
        kind: "python",
        markers: &[
            "pyproject.toml",
            "setup.py",
            "setup.cfg",
            "requirements.txt",
        ],
        marker_exts: &[],
        temp_dirs: &[
            "__pycache__",
            ".venv",
            "venv",
            ".pytest_cache",
            ".mypy_cache",
            ".ruff_cache",
            ".tox",
            "build",
            "dist",
            ".eggs",
        ],
    },
    Ecosystem {
        kind: "dotnet",
        markers: &[],
        marker_exts: &[".csproj", ".fsproj", ".vbproj", ".sln"],
        temp_dirs: &["bin", "obj"],
    },
    Ecosystem {
        kind: "go",
        markers: &["go.mod"],
        marker_exts: &[],
        temp_dirs: &["vendor"],
    },
    Ecosystem {
        kind: "php",
        markers: &["composer.json"],
        marker_exts: &[],
        temp_dirs: &["vendor"],
    },
];

/// Dirs a toolchain usually rebuilds but that can hold things it won't: a
/// committed `vendor/`, hand-written `bin/` or `build/` scripts, a shipped
/// `dist/`, packages installed into a venv by hand.
const REVIEW_DIRS: &[&str] = &["vendor", "bin", "build", "dist", ".venv", "venv"];

/// Process names (lowercase, no `.exe`) that build or serve a project. Shells
/// and editors are left out: they only sit in the folder.
const BUILD_TOOLS: &[&str] = &[
    "node", "bun", "deno", "cargo", "rustc", "java", "javaw", "gradle", "mvn", "python",
    "python3", "pythonw", "dotnet", "msbuild", "go", "php",
];

/// True if this process is building or serving out of `project`.
fn holds(name: &str, cwd: Option<&Path>, exe: Option<&Path>, project: &str) -> bool {
    let within = |p: &Path| is_within(&p.to_string_lossy(), project);
    // A binary run from inside the project (target/debug/app.exe) counts
    // whatever it is called.
    if exe.is_some_and(within) {
        return true;
    }
    let name = name.to_lowercase();
    BUILD_TOOLS.contains(&name.trim_end_matches(".exe")) && cwd.is_some_and(within)
}

/// Why `dir` must not be removed right now, if something is using its project.
// ponytail: sees cwd and exe only. A Gradle daemon runs from ~/.gradle and is
// missed; inspect open handles if that ever bites.
fn busy_reason(dir: &Path) -> Option<String> {
    let project = dir.parent()?.to_string_lossy().into_owned();
    let sys = sysinfo::System::new_all();
    let p = sys
        .processes()
        .values()
        .find(|p| holds(p.name(), p.cwd(), p.exe(), &project))?;
    Some(format!(
        "{} (pid {}) is running in {project}; stop the build or dev server first",
        p.name(),
        p.pid()
    ))
}

pub struct ProjectDevCleaner;

impl DevCleaner for ProjectDevCleaner {
    fn id(&self) -> &'static str {
        "projects"
    }

    fn label(&self) -> &'static str {
        "Projects"
    }

    fn needs_roots(&self) -> bool {
        true
    }

    fn scan(
        &self,
        ctx: &DevCleanerScanContext,
        hooks: Option<&DevCleanerWalkHooks<'_>>,
    ) -> Result<DevCleanerGroup, String> {
        if ctx.roots.is_empty() {
            return Ok(unavailable_group(
                "Pick one or more drives or folders to scan for project junk",
            ));
        }
        let Some(hooks) = hooks else {
            return Err("filesystem walk hooks required for project scan".into());
        };

        let mut items = Vec::new();
        for root in &ctx.roots {
            let raw = scan::walk(
                root,
                hooks.cancel,
                |p| (hooks.on_progress)(p),
                |_files, _total, _bytes, _elapsed| {},
            );
            if raw.cancelled {
                return Err("cancelled".into());
            }
            items.extend(detect_items(root, &raw.files, &ctx.extra_protected));
        }

        items.sort_by_key(|b| std::cmp::Reverse(b.size_bytes));
        let total_bytes = items.iter().map(|i| i.size_bytes).sum();
        Ok(DevCleanerGroup {
            cleaner_id: self.id().to_string(),
            label: self.label().to_string(),
            available: true,
            unavailable_reason: None,
            total_bytes,
            items,
        })
    }

    fn clean(
        &self,
        items: &[DevCleanerItem],
        permanent: bool,
    ) -> (Vec<CleanedItem>, Vec<FailedCleanItem>) {
        let mut busy = Vec::new();
        let mut batch = Vec::new();
        for i in items {
            match busy_reason(Path::new(&i.path)) {
                Some(error) => busy.push(FailedCleanItem {
                    path: i.path.clone(),
                    kind: i.kind.clone(),
                    error,
                }),
                None => batch.push(QuarantineItem {
                    path: i.path.clone(),
                    kind: i.kind.clone(),
                    permanent,
                }),
            }
        }
        let result = quarantine::quarantine(batch, |_| {});
        let cleaned = result
            .moved
            .into_iter()
            .map(|m| CleanedItem {
                path: m.path,
                kind: m.kind,
                size_bytes: m.size_bytes,
            })
            .collect();
        let failed = busy
            .into_iter()
            .chain(result.failed.into_iter().map(|f| FailedCleanItem {
                path: f.path,
                kind: f.kind,
                error: f.error,
            }))
            .collect();
        (cleaned, failed)
    }
}

fn unavailable_group(reason: &str) -> DevCleanerGroup {
    DevCleanerGroup {
        cleaner_id: "projects".to_string(),
        label: "Projects".to_string(),
        available: false,
        unavailable_reason: Some(reason.to_string()),
        total_bytes: 0,
        items: vec![],
    }
}

fn matches_marker(eco: &Ecosystem, name: &str) -> bool {
    eco.markers.contains(&name) || eco.marker_exts.iter().any(|e| name.ends_with(e))
}

/// Detects project roots and temp dirs from an already-walked file list.
pub fn detect_items(
    root: &str,
    files: &[FileEntry],
    extra_protected: &[String],
) -> Vec<DevCleanerItem> {
    let root_path = PathBuf::from(root);
    let project_kinds = find_project_roots(files, extra_protected);

    struct Group {
        eco_kind: &'static str,
        project_root: PathBuf,
        size: u64,
        count: u64,
    }
    let mut groups: HashMap<PathBuf, Group> = HashMap::new();

    for f in files {
        if is_protected(&f.path, extra_protected) {
            continue;
        }
        let Ok(rel) = f.path.strip_prefix(&root_path) else {
            continue;
        };
        let mut acc = root_path.clone();
        for comp in rel.components() {
            let parent = acc.clone();
            acc.push(comp.as_os_str());
            let name = comp.as_os_str().to_string_lossy();
            if let Some(ecos) = project_kinds.get(&parent) {
                if let Some(eco) = ecos.iter().find(|e| e.temp_dirs.contains(&name.as_ref())) {
                    let g = groups.entry(acc.clone()).or_insert(Group {
                        eco_kind: eco.kind,
                        project_root: parent.clone(),
                        size: 0,
                        count: 0,
                    });
                    g.size += f.size;
                    g.count += 1;
                    break;
                }
            }
        }
    }

    let mut items: Vec<DevCleanerItem> = groups
        .into_iter()
        .map(|(dir, g)| {
            let temp_kind = dir
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_else(|| g.eco_kind.to_string());
            let project_root = g.project_root.display().to_string();
            let eco_label = project_kind_label(&project_kinds, &g.project_root);
            DevCleanerItem {
                id: format!("proj:{}", dir.display()),
                cleaner_id: "projects".to_string(),
                path: dir.display().to_string(),
                kind: temp_kind.clone(),
                reason: format!("regenerable {eco_label} dir ({temp_kind})"),
                size_bytes: g.size,
                file_count: g.count,
                risk: if REVIEW_DIRS.contains(&temp_kind.as_str()) {
                    Risk::Review
                } else {
                    Risk::Safe
                },
                group_label: Some(project_root),
            }
        })
        .collect();

    items.sort_by_key(|b| std::cmp::Reverse(b.size_bytes));
    items
}

fn find_project_roots(
    files: &[FileEntry],
    extra_protected: &[String],
) -> HashMap<PathBuf, Vec<&'static Ecosystem>> {
    let mut roots: HashMap<PathBuf, Vec<&'static Ecosystem>> = HashMap::new();
    for f in files {
        if is_protected(&f.path, extra_protected) {
            continue;
        }
        let (Some(parent), Some(name)) = (f.path.parent(), f.path.file_name()) else {
            continue;
        };
        let name = name.to_string_lossy();
        for eco in ECOSYSTEMS {
            if matches_marker(eco, &name) {
                let e = roots.entry(parent.to_path_buf()).or_default();
                if !e.iter().any(|x| x.kind == eco.kind) {
                    e.push(eco);
                }
            }
        }
    }
    roots
}

fn project_kind_label(
    roots: &HashMap<PathBuf, Vec<&'static Ecosystem>>,
    root_dir: &Path,
) -> String {
    let kinds: BTreeSet<&str> = roots
        .get(root_dir)
        .map(|ecos| ecos.iter().map(|e| e.kind).collect())
        .unwrap_or_default();
    if kinds.is_empty() {
        "project".to_string()
    } else {
        kinds.into_iter().collect::<Vec<_>>().join("+")
    }
}

// ── Legacy view types (Projects tab IPC) ────────────────────────────────────

#[derive(Serialize, Clone, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/domains/disk/generated/")]
pub struct ProjectTemp {
    pub id: String,
    pub path: String,
    pub temp_kind: String,
    #[ts(type = "number")]
    pub size_bytes: u64,
    #[ts(type = "number")]
    pub file_count: u64,
    pub risk: Risk,
}

#[derive(Serialize, Clone, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/domains/disk/generated/")]
pub struct Project {
    pub root: String,
    pub kind: String,
    #[ts(type = "number")]
    pub total_bytes: u64,
    #[ts(type = "number")]
    pub file_count: u64,
    pub temps: Vec<ProjectTemp>,
}

#[derive(Serialize, Clone, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../src/lib/domains/disk/generated/")]
pub struct ProjectScan {
    pub root: String,
    #[ts(type = "number")]
    pub project_count: usize,
    #[ts(type = "number")]
    pub total_bytes: u64,
    pub projects: Vec<Project>,
}

/// Converts unified cleaner items back into the nested Projects-tab shape.
pub fn to_project_scan(primary_root: &str, group: &DevCleanerGroup) -> ProjectScan {
    let mut by_root: HashMap<String, (String, Vec<ProjectTemp>)> = HashMap::new();

    for item in &group.items {
        let project_root = item
            .group_label
            .clone()
            .unwrap_or_else(|| primary_root.to_string());
        let eco = item
            .reason
            .strip_prefix("regenerable ")
            .and_then(|r| r.split(' ').next())
            .unwrap_or("project")
            .to_string();
        let entry = by_root
            .entry(project_root.clone())
            .or_insert((eco, Vec::new()));
        entry.1.push(ProjectTemp {
            id: item.id.clone(),
            path: item.path.clone(),
            temp_kind: item.kind.clone(),
            size_bytes: item.size_bytes,
            file_count: item.file_count,
            risk: item.risk,
        });
    }

    let mut projects: Vec<Project> = by_root
        .into_iter()
        .map(|(root, (kind, mut temps))| {
            temps.sort_by_key(|b| std::cmp::Reverse(b.size_bytes));
            let total_bytes = temps.iter().map(|t| t.size_bytes).sum();
            let file_count = temps.iter().map(|t| t.file_count).sum();
            Project {
                root,
                kind,
                total_bytes,
                file_count,
                temps,
            }
        })
        .collect();

    projects.sort_by_key(|b| std::cmp::Reverse(b.total_bytes));
    let total_bytes = projects.iter().map(|p| p.total_bytes).sum();

    ProjectScan {
        root: primary_root.to_string(),
        project_count: projects.len(),
        total_bytes,
        projects,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    #[test]
    fn detect_items_finds_node_modules() {
        let root = PathBuf::from("code").join("myapp");
        let files = vec![
            FileEntry {
                path: root.join("package.json"),
                size: 100,
                modified_secs: 0,
            },
            FileEntry {
                path: root.join("node_modules").join("lodash").join("index.js"),
                size: 5000,
                modified_secs: 0,
            },
        ];
        let items = detect_items(&root.to_string_lossy(), &files, &[]);
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].kind, "node_modules");
        assert_eq!(items[0].size_bytes, 5000);
        assert!(items[0].risk == Risk::Safe);
    }

    #[test]
    fn vendor_needs_review() {
        let root = PathBuf::from("code").join("api");
        let file = |p: PathBuf| FileEntry {
            path: p,
            size: 1,
            modified_secs: 0,
        };
        let files = vec![
            file(root.join("go.mod")),
            file(root.join("vendor").join("a.go")),
        ];
        let items = detect_items(&root.to_string_lossy(), &files, &[]);
        assert!(items[0].risk == Risk::Review);
    }

    #[test]
    fn build_tools_hold_a_project_but_shells_do_not() {
        let project = PathBuf::from("code").join("myapp");
        let p = project.to_string_lossy().into_owned();
        let inside = project.join("src");
        let other = PathBuf::from("code").join("other");
        assert!(holds("cargo.exe", Some(&inside), None, &p));
        assert!(holds("app.exe", None, Some(&project.join("target").join("app.exe")), &p));
        assert!(!holds("pwsh.exe", Some(&inside), None, &p));
        assert!(!holds("node.exe", Some(&other), None, &p));
    }
}
