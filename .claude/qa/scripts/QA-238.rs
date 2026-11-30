//! Throwaway repro: drives the real `drive_sync` functions over scratch folders.
//! argv[1] = scratch root (must not exist yet).
use std::path::{Path, PathBuf};
use std::process::Command;

use portal_core::domains::projects::drive_sync as ds;

fn sh(dir: &Path, args: &[&str]) -> String {
    let out = Command::new("git")
        .arg("-C")
        .arg(dir)
        .args(["-c", "user.email=t@example.invalid", "-c", "user.name=t", "-c", "core.autocrlf=false"])
        .args(args)
        .output()
        .expect("git");
    assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
    String::from_utf8_lossy(&out.stdout).into_owned()
}

fn write(root: &Path, rel: &str, text: &str) {
    let p = root.join(rel);
    std::fs::create_dir_all(p.parent().unwrap()).unwrap();
    std::fs::write(p, text).unwrap();
}

fn read(root: &Path, rel: &str) -> String {
    std::fs::read_to_string(root.join(rel)).unwrap_or_else(|e| format!("<{e}>"))
}

/// Same layout as `rel_key`: the source path minus drive / root.
fn replica(local: &Path, mount: &Path) -> PathBuf {
    let rel: PathBuf = local
        .components()
        .filter(|c| matches!(c, std::path::Component::Normal(_)))
        .collect();
    mount.join(rel)
}

fn show(tag: &str, r: &ds::DriveSyncResult) {
    println!(
        "{tag}: state={:?} copied={} notes={:?} conflicts={:?} failures={:?}",
        r.status.state, r.files_copied, r.notes, r.conflicts, r.failures
    );
}

fn main() {
    let root = PathBuf::from(std::env::args().nth(1).expect("scratch root"));
    assert!(!root.exists(), "scratch root must be new");
    let (local, mount) = (root.join("pc"), root.join("drv"));
    std::fs::create_dir_all(&local).unwrap();
    std::fs::create_dir_all(&mount).unwrap();

    sh(&local, &["init", "-q", "-b", "main"]);
    sh(&local, &["config", "user.email", "t@example.invalid"]);
    sh(&local, &["config", "user.name", "t"]);
    sh(&local, &["config", "core.autocrlf", "false"]);
    // Scratch paths are deep; the drive copy doubles them.
    sh(&local, &["config", "core.longpaths", "true"]);
    write(&local, ".gitignore", "local.env\n");
    write(&local, "a.txt", "one\n");
    sh(&local, &["add", "."]);
    sh(&local, &["commit", "-qm", "base"]);
    write(&local, "local.env", "PC VALUE v1\n");

    show("push", &ds::to_drive(&local, &mount, "demo", false, u64::MAX).expect("to_drive"));

    // On the "other PC": the drive copy starts tracking the ignored file.
    let rep = replica(&local, &mount);
    write(&rep, "local.env", "DRIVE VALUE\n");
    sh(&rep, &["add", "-f", "local.env"]);
    sh(&rep, &["commit", "-qm", "track local.env"]);

    // Back on this PC: the ignored file is edited after the last sync.
    write(&local, "local.env", "PC VALUE v2 - only copy anywhere\n");

    println!("before pull, PC local.env = {:?}", read(&local, "local.env"));
    println!("status before pull: {:?}", ds::status(&local, &mount).expect("status").state);
    show("pull", &ds::to_local(&local, &mount).expect("to_local"));
    println!("after pull,  PC local.env = {:?}", read(&local, "local.env"));
    println!("git objects holding the PC v2 text: {}", {
        let blobs = sh(&local, &["cat-file", "--batch-all-objects", "--batch-check"]);
        blobs
            .lines()
            .filter(|l| l.contains(" blob "))
            .filter(|l| sh(&local, &["cat-file", "-p", &l[..40]]).contains("only copy anywhere"))
            .count()
    });
}
