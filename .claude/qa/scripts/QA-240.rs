//! Throwaway repro: what an interrupted copy by another PC reports, and whether
//! the action the UI then offers can work. argv[1] = scratch root (must be new).
use std::path::PathBuf;

use portal_core::domains::projects::drive_sync as ds;

fn main() {
    let root = PathBuf::from(std::env::args().nth(1).expect("scratch root"));
    assert!(!root.exists(), "scratch root must be new");
    let (local, mount) = (root.join("pc"), root.join("drv"));
    std::fs::create_dir_all(&local).unwrap();
    std::fs::create_dir_all(&mount).unwrap();
    std::fs::write(local.join("a.txt"), "one").unwrap();
    ds::to_drive(&local, &mount, "demo", false, u64::MAX).expect("to_drive");

    // The manifest as a copy from another PC leaves it when the cable is pulled.
    let path = mount.join(".portal-sync").join("portal-sync.json");
    let mut m: serde_json::Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
    for (_, e) in m["projects"].as_object_mut().unwrap() {
        e["inProgress"] = true.into();
        e["writer"] = "OTHER-PC|elsewhere".into();
    }
    std::fs::write(&path, serde_json::to_vec(&m).unwrap()).unwrap();

    let s = ds::status(&local, &mount).expect("status");
    println!("status: state={:?} note={:?}", s.state, s.note);
    match ds::to_local(&local, &mount) {
        Ok(_) => println!("to_local (\"Merge into this PC\"): ok"),
        Err(e) => println!("to_local (\"Merge into this PC\"): Err({e})"),
    }
    match ds::to_drive(&local, &mount, "demo", false, u64::MAX) {
        Ok(_) => println!("to_drive without force: ok"),
        Err(e) => println!("to_drive without force: Err({e})"),
    }
}
