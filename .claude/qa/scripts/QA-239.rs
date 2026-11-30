//! Throwaway repro: git data made on the drive copy that is not a branch, HEAD or
//! stash. Does "Update drive" (no force) keep it? argv[1] = scratch root (must be new).
use std::path::{Path, PathBuf};
use std::process::Command;

use portal_core::domains::projects::drive_sync as ds;

fn git(dir: &Path, args: &[&str]) -> (bool, String) {
    let out = Command::new("git")
        .arg("-C")
        .arg(dir)
        .args(["-c", "user.email=t@example.invalid", "-c", "user.name=t"])
        .args(args)
        .output()
        .expect("git");
    (out.status.success(), String::from_utf8_lossy(&out.stdout).trim().to_string())
}

fn main() {
    let root = PathBuf::from(std::env::args().nth(1).expect("scratch root"));
    assert!(!root.exists(), "scratch root must be new");
    let (local, mount) = (root.join("pc"), root.join("drv"));
    std::fs::create_dir_all(&local).unwrap();
    std::fs::create_dir_all(&mount).unwrap();
    git(&local, &["init", "-q", "-b", "main"]);
    git(&local, &["config", "core.longpaths", "true"]);
    git(&local, &["config", "core.autocrlf", "false"]);
    std::fs::write(local.join("a.txt"), "one\n").unwrap();
    git(&local, &["add", "."]);
    git(&local, &["commit", "-qm", "base"]);
    ds::to_drive(&local, &mount, "demo", false, u64::MAX).expect("to_drive");

    let rel: PathBuf = local
        .components()
        .filter(|c| matches!(c, std::path::Component::Normal(_)))
        .collect();
    let rep = mount.join(rel);
    assert!(git(&rep, &["notes", "add", "-m", "written on the drive", "HEAD"]).0);
    assert!(git(&rep, &["update-ref", "refs/keep/wip", "HEAD"]).0);
    assert!(git(&rep, &["remote", "add", "other", "https://example.invalid/r.git"]).0);
    let look = |tag: &str| {
        println!(
            "{tag}: note={:?} refs/keep/wip={} remotes={:?}",
            git(&rep, &["notes", "show", "HEAD"]).1,
            git(&rep, &["rev-parse", "-q", "--verify", "refs/keep/wip"]).0,
            git(&rep, &["remote"]).1,
        )
    };
    look("on drive before");
    println!("status: {:?}", ds::status(&local, &mount).expect("status").state);

    // An ordinary change here, then the button the UI offers: "Update drive".
    std::fs::write(local.join("b.txt"), "two\n").unwrap();
    println!("status: {:?}", ds::status(&local, &mount).expect("status").state);
    let r = ds::to_drive(&local, &mount, "demo", false, u64::MAX).expect("update drive");
    println!("update: conflicts={:?} failures={:?} notes={:?}", r.conflicts, r.failures, r.notes);
    look("on drive after");
}
