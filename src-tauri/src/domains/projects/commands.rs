use crate::database::DatabaseManager;
use crate::domains::projects::entities::ProjectAnalysis;
use crate::domains::projects::services::ProjectService;
use std::sync::Arc;
use tauri::command;

#[portal_rpc_macro::rpc(cap = "projects")]
pub async fn get_all_projects(
    db_manager: tauri::State<'_, Arc<DatabaseManager>>,
) -> Result<Vec<crate::domains::projects::entities::ProjectResponse>, String> {
    let service = ProjectService::new(&db_manager);
    service.get_all_projects().await.map_err(|e| e.to_string())
}

#[portal_rpc_macro::rpc(cap = "projects")]
pub async fn get_project(
    id: i32,
    db_manager: tauri::State<'_, Arc<DatabaseManager>>,
) -> Result<Option<crate::domains::projects::entities::ProjectResponse>, String> {
    let service = ProjectService::new(&db_manager);
    service.get_project(id).await.map_err(|e| e.to_string())
}

/// Run/Build/Test (and pipelines) execute a project's commands as typed, with
/// `path` as the working directory and `${PROJECT_PATH}`; the n8n deploy
/// workflow is handed `output_directory`. Writing one of these plants a command
/// the user runs next time they click Run, so a remote caller needs
/// `terminal.exec` for it, not just the default `projects`. Local IPC passes.
///
/// `name` reaches a shell too: pipeline steps and actions substitute
/// `${PROJECT_NAME}` raw into `cmd /C` / `sh -c`. A default device may still
/// rename, but only to a name with no shell meaning (see [`shell_inert`]).
pub(crate) fn require_exec_for_run_fields(
    caller: &crate::rpc::Caller,
    path: &Option<String>,
    build_command: &Option<String>,
    start_command: &Option<String>,
    test_command: &Option<String>,
    output_directory: &Option<String>,
    name: &Option<String>,
) -> Result<(), String> {
    let touched = [
        path,
        build_command,
        start_command,
        test_command,
        output_directory,
    ]
    .iter()
    .any(|f| f.is_some());
    if touched || name.as_deref().is_some_and(|n| !shell_inert(n)) {
        caller.require("terminal.exec")?;
    }
    Ok(())
}

/// ASCII letters, digits, space, `.`, `_`, `-`; no word that starts with `-`
/// or is empty / all dots. So no `cmd` or `sh` metacharacter, no `--option`
/// smuggled into whatever command a template splices `${PROJECT_NAME}` into
/// unquoted, and no `..` path segment. ASCII only: Windows best-fit turns
/// letters like U+02BA into `"` for programs that read an ANSI argv.
fn shell_inert(name: &str) -> bool {
    name.chars()
        .all(|c| c.is_ascii_alphanumeric() || " ._-".contains(c))
        && name
            .split(' ')
            .all(|w| !w.starts_with('-') && !w.chars().all(|c| c == '.'))
}

/// `terminal.exec`, not `projects`: a new project always sets `path`, the
/// working directory its Run/Build/Test commands execute in (see
/// [`require_exec_for_run_fields`]).
#[portal_rpc_macro::rpc(cap = "terminal.exec")]
pub async fn create_project(
    name: String,
    description: Option<String>,
    path: String,
    framework_ids: Option<Vec<i32>>,
    package_manager_ids: Option<Vec<i32>>,
    language_ids: Option<Vec<i32>>,
    build_command: Option<String>,
    start_command: Option<String>,
    test_command: Option<String>,
    output_directory: Option<String>,
    dev_port: Option<i32>,
    prod_port: Option<i32>,
    db_manager: tauri::State<'_, Arc<DatabaseManager>>,
) -> Result<crate::domains::projects::entities::ProjectResponse, String> {
    let service = ProjectService::new(&db_manager);
    service
        .create_project(
            name,
            description,
            path,
            framework_ids.unwrap_or_default(),
            package_manager_ids.unwrap_or_default(),
            language_ids.unwrap_or_default(),
            build_command,
            start_command,
            test_command,
            output_directory,
            dev_port,
            prod_port,
        )
        .await
}

#[portal_rpc_macro::rpc(cap = "projects")]
pub async fn update_project(
    id: i32,
    name: Option<String>,
    description: Option<String>,
    path: Option<String>,
    status: Option<String>,
    framework_ids: Option<Vec<i32>>,
    package_manager_ids: Option<Vec<i32>>,
    language_ids: Option<Vec<i32>>,
    build_command: Option<String>,
    start_command: Option<String>,
    test_command: Option<String>,
    output_directory: Option<String>,
    dev_port: Option<i32>,
    prod_port: Option<i32>,
    caller: crate::rpc::Caller,
    db_manager: tauri::State<'_, Arc<DatabaseManager>>,
) -> Result<Option<crate::domains::projects::entities::ProjectResponse>, String> {
    require_exec_for_run_fields(
        &caller,
        &path,
        &build_command,
        &start_command,
        &test_command,
        &output_directory,
        &name,
    )?;
    let service = ProjectService::new(&db_manager);
    service
        .update_project(
            id,
            name,
            description,
            path,
            status,
            framework_ids,
            package_manager_ids,
            language_ids,
            build_command,
            start_command,
            test_command,
            output_directory,
            dev_port,
            prod_port,
        )
        .await
}

#[portal_rpc_macro::rpc(cap = "projects")]
pub async fn delete_project(
    id: i32,
    db_manager: tauri::State<'_, Arc<DatabaseManager>>,
) -> Result<bool, String> {
    let service = ProjectService::new(&db_manager);
    service.delete_project(id).await
}

/// Manually group `id` under `parent_id`, or ungroup it when `parent_id` is null.
#[portal_rpc_macro::rpc(cap = "projects")]
pub async fn set_project_parent(
    id: i32,
    parent_id: Option<i32>,
    db_manager: tauri::State<'_, Arc<DatabaseManager>>,
) -> Result<Option<crate::domains::projects::entities::ProjectResponse>, String> {
    let service = ProjectService::new(&db_manager);
    service.set_project_parent(id, parent_id).await
}

#[portal_rpc_macro::rpc(cap = "projects")]
pub async fn toggle_project_star(
    id: i32,
    db_manager: tauri::State<'_, Arc<DatabaseManager>>,
) -> Result<Option<crate::domains::projects::entities::ProjectResponse>, String> {
    let service = ProjectService::new(&db_manager);
    service.toggle_project_star(id).await
}

/// Sets or clears a project's SDLC stage (`idea | in_progress | stable |
/// released`), or `None` to clear it.
#[portal_rpc_macro::rpc(cap = "projects")]
pub async fn set_project_stage(
    id: i32,
    stage: Option<String>,
    db_manager: tauri::State<'_, Arc<DatabaseManager>>,
) -> Result<Option<crate::domains::projects::entities::ProjectResponse>, String> {
    let service = ProjectService::new(&db_manager);
    service.set_project_stage(id, stage).await
}

/// Flags a project archived or active (reuses the existing `status` field).
#[portal_rpc_macro::rpc(cap = "projects")]
pub async fn set_project_archived(
    id: i32,
    archived: bool,
    db_manager: tauri::State<'_, Arc<DatabaseManager>>,
) -> Result<Option<crate::domains::projects::entities::ProjectResponse>, String> {
    let service = ProjectService::new(&db_manager);
    service.set_project_archived(id, archived).await
}

/// Allowlists a project for "Sync all" pushes. local_only: a LAN device must
/// not be able to grant outbound push.
#[portal_rpc_macro::rpc(local_only)]
pub async fn set_project_push_ok(
    id: i32,
    push_ok: bool,
    db_manager: tauri::State<'_, Arc<DatabaseManager>>,
) -> Result<Option<crate::domains::projects::entities::ProjectResponse>, String> {
    let service = ProjectService::new(&db_manager);
    service.set_project_push_ok(id, push_ok).await
}

/// Pins the package manager Actions run with (`npm | pnpm | yarn | bun`), or
/// clears it (`None` or blank = auto). Detection never writes this. It decides
/// which binary a project's scripts run under, so it needs `terminal.exec` like
/// the project's run commands do.
#[portal_rpc_macro::rpc(cap = "terminal.exec")]
pub async fn set_project_package_manager_override(
    id: i32,
    package_manager: Option<String>,
    db_manager: tauri::State<'_, Arc<DatabaseManager>>,
) -> Result<Option<crate::domains::projects::entities::ProjectResponse>, String> {
    let service = ProjectService::new(&db_manager);
    service
        .set_project_package_manager_override(id, package_manager)
        .await
}

#[portal_rpc_macro::rpc(cap = "projects")]
pub async fn open_project(
    id: i32,
    db_manager: tauri::State<'_, Arc<DatabaseManager>>,
) -> Result<Option<crate::domains::projects::entities::ProjectResponse>, String> {
    let service = ProjectService::new(&db_manager);
    service.open_project(id).await
}

#[portal_rpc_macro::rpc(cap = "projects")]
pub async fn refresh_project_metadata(
    id: i32,
    db_manager: tauri::State<'_, Arc<DatabaseManager>>,
) -> Result<Option<crate::domains::projects::entities::ProjectResponse>, String> {
    let service = ProjectService::new(&db_manager);
    service.refresh_project_metadata(id).await
}

#[portal_rpc_macro::rpc(cap = "projects")]
pub async fn get_projects_with_filters(
    status_filter: Option<String>,
    sort_by: String,
    search_query: Option<String>,
    db_manager: tauri::State<'_, Arc<DatabaseManager>>,
) -> Result<Vec<crate::domains::projects::entities::ProjectResponse>, String> {
    let service = ProjectService::new(&db_manager);
    service
        .get_projects_with_filters(status_filter, sort_by, search_query)
        .await
}

#[portal_rpc_macro::rpc(cap = "projects")]
pub async fn get_frameworks(
    db_manager: tauri::State<'_, Arc<DatabaseManager>>,
) -> Result<Vec<String>, String> {
    let service = ProjectService::new(&db_manager);
    service.get_frameworks().await
}

#[portal_rpc_macro::rpc(cap = "projects")]
pub async fn get_project_stats(
    db_manager: tauri::State<'_, Arc<DatabaseManager>>,
) -> Result<crate::domains::projects::services::ProjectStats, String> {
    let service = ProjectService::new(&db_manager);
    service.get_project_stats().await
}

#[portal_rpc_macro::rpc(cap = "projects")]
pub async fn validate_project_path(
    path: String,
    db_manager: tauri::State<'_, Arc<DatabaseManager>>,
) -> Result<bool, String> {
    let service = ProjectService::new(&db_manager);
    service
        .validate_project_path(&path)
        .await
        .map(|_| true)
        .or_else(|e| Err(e))
}

#[portal_rpc_macro::rpc(cap = "projects")]
pub async fn generate_project_name(
    path: String,
    db_manager: tauri::State<'_, Arc<DatabaseManager>>,
) -> Result<String, String> {
    let service = ProjectService::new(&db_manager);
    service.generate_project_name(&path).await
}

#[portal_rpc_macro::rpc(cap = "projects")]
pub async fn detect_framework(
    path: String,
    db_manager: tauri::State<'_, Arc<DatabaseManager>>,
) -> Result<Vec<String>, String> {
    let service = ProjectService::new(&db_manager);
    service.detect_frameworks(&path).await
}

#[portal_rpc_macro::rpc(cap = "projects")]
pub async fn analyze_project_directory(
    path: String,
    db_manager: tauri::State<'_, Arc<DatabaseManager>>,
) -> Result<ProjectAnalysis, String> {
    let service = ProjectService::new(&db_manager);
    service.analyze_project_directory(&path).await
}

/// Opens the project in the editor mapped to its framework, else the default
/// editor, else the first one installed. Returns the editor's name. Not
/// remotable, like `open_project_in_explorer`: it launches a program on this host.
#[portal_rpc_macro::rpc]
pub async fn open_project_in_ide(
    id: i32,
    db_manager: tauri::State<'_, Arc<DatabaseManager>>,
) -> Result<String, String> {
    ProjectService::new(&db_manager).open_in_ide(id).await
}

#[portal_rpc_macro::rpc]
pub async fn open_project_in_explorer(path: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use std::process::Command;
        Command::new("explorer")
            .arg(path)
            .spawn()
            .map_err(|e| e.to_string())?;
    }

    #[cfg(target_os = "macos")]
    {
        use std::process::Command;
        Command::new("open")
            .arg(path)
            .spawn()
            .map_err(|e| e.to_string())?;
    }

    #[cfg(target_os = "linux")]
    {
        use std::process::Command;
        Command::new("xdg-open")
            .arg(path)
            .spawn()
            .map_err(|e| e.to_string())?;
    }

    Ok(())
}

#[portal_rpc_macro::rpc]
pub async fn select_directory(app_handle: tauri::AppHandle) -> Result<Option<String>, String> {
    use std::sync::mpsc;
    use tauri_plugin_dialog::DialogExt;

    let (tx, rx) = mpsc::channel();

    app_handle
        .dialog()
        .file()
        .set_title("Select Project Directory")
        .pick_folder(move |path| {
            let _ = tx.send(path);
        });

    // Wait for the result
    match rx.recv() {
        Ok(Some(path)) => Ok(Some(path.to_string())),
        Ok(None) => Ok(None),
        Err(_) => Ok(None),
    }
}

// ── Modules: the apps / services / packages inside a project ─────────────

use crate::domains::projects::modules::ModuleService;
use crate::entities::project_module::Model as ProjectModule;

#[portal_rpc_macro::rpc(cap = "projects")]
pub async fn get_project_modules(
    project_id: i32,
    db_manager: tauri::State<'_, Arc<DatabaseManager>>,
) -> Result<Vec<ProjectModule>, String> {
    ModuleService::new(&db_manager).list(project_id).await
}

#[portal_rpc_macro::rpc(cap = "projects")]
pub async fn get_all_project_modules(
    db_manager: tauri::State<'_, Arc<DatabaseManager>>,
) -> Result<Vec<ProjectModule>, String> {
    ModuleService::new(&db_manager).list_all().await
}

/// Rescan one project's folders and return what it now holds.
#[portal_rpc_macro::rpc(cap = "projects")]
pub async fn refresh_project_modules(
    project_id: i32,
    db_manager: tauri::State<'_, Arc<DatabaseManager>>,
) -> Result<Vec<ProjectModule>, String> {
    ModuleService::new(&db_manager).refresh(project_id).await
}

/// Rescan every project; returns all modules when done.
#[portal_rpc_macro::rpc(cap = "projects")]
pub async fn refresh_all_project_modules(
    db_manager: tauri::State<'_, Arc<DatabaseManager>>,
) -> Result<Vec<ProjectModule>, String> {
    ModuleService::new(&db_manager).refresh_all().await
}
