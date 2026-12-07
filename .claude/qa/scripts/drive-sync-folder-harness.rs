//! Harness for drive-sync-folder.mjs: runs the working tree's drive_sync functions against a plain
//! folder "drive". Build it as a throwaway crate outside the repo (as with QA-238.rs):
//!   Cargo.toml: portal-core = { path = "<repo>/src-tauri/portal-core" }, serde_json = "1.0", [workspace]
//!   copy src-tauri/Cargo.lock beside it, then `cargo build` and point QA_DSHARNESS at the exe.
//! usage: status|toLocal <local> <mount>  |  toDrive <local> <mount> <name> <force> <confirmed>
use std::path::Path;

use portal_core::domains::projects::drive_sync as ds;
use serde_json::{json, to_value};

fn main() {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let (local, mount) = (Path::new(&a[1]), Path::new(&a[2]));
    let out: Result<serde_json::Value, String> = match a[0].as_str() {
        "status" => ds::status(local, mount).map(|s| to_value(s).unwrap()),
        "toLocal" => ds::to_local(local, mount).map(|s| to_value(s).unwrap()),
        "toDrive" => {
            ds::to_drive_confirmed(local, mount, &a[3], a[4] == "true", a[5] == "true", u64::MAX)
                .map(|s| to_value(s).unwrap())
        }
        other => Err(format!("unknown command {other}")),
    };
    match out {
        Ok(v) => println!("{}", json!({ "ok": v })),
        Err(e) => println!("{}", json!({ "err": e })),
    }
}
