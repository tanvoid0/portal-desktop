//! `.portal/pipeline.yml`, read from Rust so a workflow can run without the webview.
//!
//! The same file the frontend's `pipelineFile.ts` reads (`actions`, `workflows`),
//! plus a `release:` block that names which workflow ships and which one
//! rehearses it. See `docs/development/ACTIONS.md`.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};
use std::path::Path;

const CANDIDATES: [&str; 3] = [
    ".portal/pipeline.yml",
    ".portal/pipeline.yaml",
    ".portal/pipeline.json",
];

/// Names `foreach.as` may not take, spelled exactly so (`shell` is an ordinary name):
/// Portal's placeholders and POSIX-style env.
#[rustfmt::skip]
const RESERVED_ITEM_VARS: &[&str] = &[
    "PROJECT_PATH", "CWD", "WORKING_DIR", "PROJECT_NAME", "PACKAGE_MANAGER", "PROJECT_ID",
    "BUILD_COMMAND", "START_COMMAND", "TEST_COMMAND", "FRAMEWORK",
    "HOME", "SHELL", "NODE_OPTIONS",
];

/// Taken in any case, because Windows env is: `path` is `PATH` there. System vars a
/// process depends on, and the run controls (`release_dry_run` would override a rehearsal).
#[rustfmt::skip]
const RESERVED_WINDOWS_VARS: &[&str] = &[
    "PATH", "PATHEXT", "COMSPEC", "SYSTEMROOT", "WINDIR", "USERPROFILE", "TEMP", "TMP",
    "CI", "RELEASE_DRY_RUN", "BUMP",
];

/// Most items one `foreach` step may fan out to in a catalog run, where each node
/// stores the whole plan. A release stores its steps once and has no limit.
pub const MAX_FANOUT_ITEMS: usize = 100;

#[derive(Debug, Clone, Default, Deserialize, Serialize)]
pub struct PipelineFile {
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub actions: BTreeMap<String, FileAction>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub workflows: BTreeMap<String, FileWorkflow>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub release: Option<ReleaseSpec>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct FileAction {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    pub run: String,
    /// Relative to the project root.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cwd: Option<String>,
    #[serde(default, skip_serializing_if = "HashMap::is_empty")]
    pub env: HashMap<String, String>,
    #[serde(
        default,
        rename = "longRunning",
        skip_serializing_if = "std::ops::Not::not"
    )]
    pub long_running: bool,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct FileWorkflow {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    pub steps: Vec<FileStep>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct FileStep {
    pub action: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub needs: Vec<String>,
    /// Fan this step out to one runtime node per item. Node ids are
    /// `{action}:{item}`, and any step that `needs` this action depends on all of
    /// them. See `ForEach`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub foreach: Option<ForEach>,
}

/// Fans a step out to one node per item. Items come from an inline `items` list
/// (known everywhere) or an `items_file` — a path, relative to the project root,
/// of a file listing them one per line — read natively at release start and by
/// `release_describe`. Where it is not read (`release_validate`, or a missing or
/// empty list in a preview) the step stays one placeholder node named after the
/// action.
#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct ForEach {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub items: Vec<String>,
    /// Path (relative to the project root) of a file listing the items, one per
    /// line; blank lines and `#` comments are ignored. Read natively — no shell —
    /// so the list can be owned by another tool without gluing a script into the
    /// pipeline.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub items_file: Option<String>,
    /// Env var each item is injected into (default `ITEM`). `build_nodes` rejects a
    /// malformed or reserved name, for the workflow it is building only.
    #[serde(default, rename = "as", skip_serializing_if = "Option::is_none")]
    pub as_var: Option<String>,
}

/// What makes a workflow a release: which one ships, which one rehearses it.
/// `kind` is a label for templates and the UI; nothing branches on it.
#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct ReleaseSpec {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    /// Workflow id that really deploys.
    pub ship: String,
    /// Workflow id run by default. Omitted: `ship` runs with `RELEASE_DRY_RUN=1`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rehearse: Option<String>,
    /// Exposed to steps as `${BUMP}`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bump: Option<String>,
    /// Applied to every step; a step's own `env` wins.
    #[serde(default, skip_serializing_if = "HashMap::is_empty")]
    pub env: HashMap<String, String>,
    /// "Server only" scope. Absent: the launcher does not offer it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub server: Option<ScopeSpec>,
}

/// Alternative workflows for a narrower release.
#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct ScopeSpec {
    pub ship: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rehearse: Option<String>,
}

impl ReleaseSpec {
    /// The workflow a release run starts. `requested` (a scope pick, reachable over
    /// RPC) must be one this block declares for the same mode, so a rehearsal can
    /// never be pointed at a ship workflow.
    pub fn pick(&self, ship: bool, requested: Option<&str>) -> Result<String, String> {
        let scoped = self.server.as_ref();
        let (main, server) = if ship {
            (Some(&self.ship), scoped.map(|s| &s.ship))
        } else {
            (
                // No `rehearse` declared: the ship workflow runs with RELEASE_DRY_RUN=1
                // (start_release sets it), as the field's docs say.
                Some(self.rehearse.as_ref().unwrap_or(&self.ship)),
                scoped.and_then(|s| s.rehearse.as_ref()),
            )
        };
        let mode = if ship { "ship" } else { "rehearse" };
        match requested.filter(|w| !w.is_empty()) {
            Some(w) => [main, server]
                .into_iter()
                .flatten()
                .find(|id| *id == w)
                .cloned()
                .ok_or_else(|| {
                    format!("'{w}' is not a {mode} workflow declared in the `release:` block")
                }),
            None => main
                .cloned()
                .ok_or_else(|| format!("No {mode} workflow declared in the `release:` block")),
        }
    }
}

pub fn parse(raw: &str) -> Result<PipelineFile, String> {
    // JSON is YAML, so one parser covers all three file names.
    let file: PipelineFile =
        serde_yaml::from_str(raw).map_err(|e| format!("Invalid pipeline file: {e}"))?;
    if let Some(r) = &file.release {
        let server = r.server.iter();
        let server = server.flat_map(|s| std::iter::once(&s.ship).chain(s.rehearse.iter()));
        for id in std::iter::once(&r.ship)
            .chain(r.rehearse.iter())
            .chain(server)
        {
            if !file.workflows.contains_key(id) {
                return Err(format!(
                    "release names workflow '{id}', which is not defined"
                ));
            }
        }
    }
    for step in file.workflows.values().flat_map(|w| &w.steps) {
        let Some(fe) = &step.foreach else { continue };
        if fe.items.is_empty() && fe.items_file.is_none() {
            return Err(format!(
                "foreach on '{}' needs a non-empty `items` or an `items_file`",
                step.action
            ));
        }
        if let Some(dup) = first_duplicate(&fe.items) {
            return Err(format!("foreach on '{}' repeats item '{dup}'", step.action));
        }
    }
    Ok(file)
}

/// A `foreach` step's `as` must name a free environment variable. Checked per
/// workflow, never by `parse`: one workflow's bad name must not stop the others.
fn check_item_var(step: &FileStep) -> Result<(), String> {
    let Some(var) = step.foreach.as_ref().and_then(|fe| fe.as_var.as_deref()) else {
        return Ok(());
    };
    let well_formed = var.starts_with(|c: char| c.is_ascii_alphabetic() || c == '_')
        && var.chars().all(|c| c.is_ascii_alphanumeric() || c == '_');
    let why = if !well_formed {
        "is not a valid environment variable name"
    } else if RESERVED_ITEM_VARS.contains(&var)
        || RESERVED_WINDOWS_VARS
            .iter()
            .any(|r| r.eq_ignore_ascii_case(var))
    {
        "is reserved; pick another variable name"
    } else {
        return Ok(());
    };
    Err(format!("foreach on '{}': `as: {var}` {why}", step.action))
}

/// Why one workflow of a file that loads would still be refused.
#[derive(Debug, Clone, Serialize)]
pub struct WorkflowProblem {
    pub workflow: String,
    pub message: String,
}

/// What the file alone says would refuse a catalog run, at most one per workflow,
/// so the catalog does not list it as runnable.
pub fn workflow_problems(file: &PipelineFile) -> Vec<WorkflowProblem> {
    let inline_only = HashMap::new();
    file.workflows
        .iter()
        .filter_map(|(id, wf)| {
            let message = wf
                .steps
                .iter()
                .find_map(|s| check_item_var(s).err())
                .or_else(|| check_catalog_fanout(file, id, &inline_only).err())?;
            Some(WorkflowProblem {
                workflow: id.clone(),
                message,
            })
        })
        .collect()
}

/// The catalog's `MAX_FANOUT_ITEMS`, over inline `items` and the lists in `resolved`.
/// Not part of `build_nodes`: a release run is not capped.
pub fn check_catalog_fanout(
    file: &PipelineFile,
    workflow_id: &str,
    resolved: &HashMap<String, Vec<String>>,
) -> Result<(), String> {
    let steps = file.workflows.get(workflow_id).map(|w| &w.steps);
    for step in steps.into_iter().flatten() {
        let Some(fe) = &step.foreach else { continue };
        let count = if fe.items.is_empty() {
            resolved.get(&step.action).map_or(0, Vec::len)
        } else {
            fe.items.len()
        };
        if count > MAX_FANOUT_ITEMS {
            return Err(format!(
                "foreach on '{}' has {count} items; the limit is {MAX_FANOUT_ITEMS} per step — split the list or run it in batches",
                step.action
            ));
        }
    }
    Ok(())
}

/// Items become node ids, so each must be unique.
pub fn first_duplicate(items: &[String]) -> Option<&String> {
    let mut seen = std::collections::HashSet::new();
    items.iter().find(|i| !seen.insert(*i))
}

/// The file as YAML text, with the `version: 1` the frontend requires.
pub fn to_yaml(file: &PipelineFile) -> Result<String, String> {
    let body = serde_yaml::to_string(file).map_err(|e| e.to_string())?;
    Ok(format!(
        "version: 1
{body}"
    ))
}

/// `Ok(None)` when the project has no pipeline file.
pub fn load(project_path: &str) -> Result<Option<PipelineFile>, String> {
    for rel in CANDIDATES {
        let path = Path::new(project_path).join(rel);
        if path.is_file() {
            let raw =
                std::fs::read_to_string(&path).map_err(|e| format!("{}: {e}", path.display()))?;
            return parse(&raw).map(Some);
        }
    }
    Ok(None)
}

/// The item a fanned-out node runs for, injected as the env var `var`.
#[derive(Debug, Clone, Serialize)]
pub struct PlanItem {
    pub var: String,
    pub value: String,
}

/// One runtime node of a workflow: a step, or one item of a fanned-out step.
/// `build_steps` turns these into the runner's rows; `plan_file_workflow` hands
/// them to the Actions catalog, so both always expand a workflow the same way.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanNode {
    pub id: String,
    pub name: String,
    /// The pipeline-file action this node runs.
    pub action: String,
    pub item: Option<PlanItem>,
    pub depends_on: Vec<String>,
    pub command: String,
    pub cwd: Option<String>,
    pub env: HashMap<String, String>,
    pub long_running: bool,
    /// The step's action is not defined in this file (a default or custom catalog
    /// action): a passthrough node with no command, resolved by the caller.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub external: bool,
}

/// A workflow as the runner's `steps_json` shape: `{id, name, dependsOn, config}`.
///
/// `resolved` supplies the item lists for `foreach` steps whose items come from an
/// `items_file` (see `ForEach`); pass an empty map where there is no run context
/// (`release_validate`) and such a step collapses to one placeholder node. A `foreach` with inline `items` expands either way.
pub fn build_steps(
    file: &PipelineFile,
    workflow_id: &str,
    resolved: &HashMap<String, Vec<String>>,
) -> Result<Vec<Value>, String> {
    Ok(build_nodes(file, workflow_id, resolved, false, true)?
        .into_iter()
        .map(|n| {
            json!({
                "id": n.id,
                "name": n.name,
                "dependsOn": n.depends_on,
                "config": {
                    "command": n.command,
                    "cwd": n.cwd,
                    "env": n.env,
                    "longRunning": n.long_running,
                },
            })
        })
        .collect())
}

/// A workflow's runtime nodes, `foreach` steps fanned out; see `build_steps`.
///
/// `external`: a step whose action this file does not define (a default or custom
/// catalog action) becomes a passthrough node instead of an error; a `foreach` step
/// still must use a file action. `release_env`: merge the `release:` block's env
/// into each node (a release run does; a catalog run is not a release).
pub fn build_nodes(
    file: &PipelineFile,
    workflow_id: &str,
    resolved: &HashMap<String, Vec<String>>,
    external: bool,
    release_env: bool,
) -> Result<Vec<PlanNode>, String> {
    let wf = file
        .workflows
        .get(workflow_id)
        .ok_or_else(|| format!("No workflow '{workflow_id}'"))?;
    let release_env = file
        .release
        .as_ref()
        .filter(|_| release_env)
        .map(|r| &r.env);

    // Pass 1: emit the (possibly fanned-out) nodes, recording for each source
    // action the node ids it produced, so `needs` can be rewritten in pass 2.
    let mut nodes: Vec<PlanNode> = Vec::with_capacity(wf.steps.len());
    let mut produced: HashMap<&str, Vec<String>> = HashMap::new();

    for step in &wf.steps {
        check_item_var(step)?;
        let Some(action) = file.actions.get(&step.action) else {
            if !external {
                return Err(format!(
                    "Workflow '{workflow_id}' uses undefined action '{}'",
                    step.action
                ));
            }
            if step.foreach.is_some() {
                return Err(format!(
                    "foreach step '{}' must use an action defined in the pipeline file",
                    step.action
                ));
            }
            nodes.push(PlanNode {
                id: step.action.clone(),
                name: step.action.clone(),
                action: step.action.clone(),
                item: None,
                depends_on: step.needs.clone(), // rewritten in pass 2
                command: String::new(),
                cwd: None,
                env: HashMap::new(),
                long_running: false,
                external: true,
            });
            produced.insert(step.action.as_str(), vec![step.action.clone()]);
            continue;
        };
        let name = action.name.clone().unwrap_or_else(|| step.action.clone());
        let base_env = || {
            let mut env: HashMap<String, String> = release_env
                .into_iter()
                .flatten()
                .map(|(k, v)| (k.clone(), v.clone()))
                .collect();
            env.extend(action.env.iter().map(|(k, v)| (k.clone(), v.clone())));
            env
        };
        let node = |id: &str, name: &str, item: Option<PlanItem>, env: HashMap<String, String>| {
            PlanNode {
                id: id.to_string(),
                name: name.to_string(),
                action: step.action.clone(),
                item,
                depends_on: step.needs.clone(), // rewritten in pass 2
                command: action.run.clone(),
                cwd: action.cwd.clone(),
                env,
                long_running: action.long_running,
                external: false,
            }
        };

        // A foreach step fans out when its items are known: inline `items`, or an
        // `items_file` resolved for this run. Otherwise it stays one placeholder.
        let items: Option<&[String]> = step.foreach.as_ref().and_then(|fe| {
            if !fe.items.is_empty() {
                Some(fe.items.as_slice())
            } else {
                resolved.get(&step.action).map(|v| v.as_slice())
            }
        });

        match (step.foreach.as_ref(), items) {
            (Some(fe), Some(items)) => {
                let var = fe.as_var.as_deref().unwrap_or("ITEM");
                let mut ids = Vec::with_capacity(items.len());
                for item in items {
                    let id = format!("{}:{}", step.action, item);
                    let mut env = base_env();
                    env.insert(var.to_string(), item.clone());
                    let plan_item = PlanItem {
                        var: var.to_string(),
                        value: item.clone(),
                    };
                    nodes.push(node(&id, &format!("{name} · {item}"), Some(plan_item), env));
                    ids.push(id);
                }
                produced.insert(step.action.as_str(), ids);
            }
            _ => {
                nodes.push(node(&step.action, &name, None, base_env()));
                produced.insert(step.action.as_str(), vec![step.action.clone()]);
            }
        }
    }

    // Pass 2: a dependency on a fanned-out action becomes a dependency on all of
    // its node ids; a dependency on a normal action maps to itself.
    for node in &mut nodes {
        let mut out: Vec<String> = Vec::new();
        for dep in std::mem::take(&mut node.depends_on) {
            match produced.get(dep.as_str()) {
                Some(ids) => out.extend(ids.iter().cloned()),
                None => out.push(dep),
            }
        }
        node.depends_on = out;
    }

    Ok(nodes)
}

#[cfg(test)]
mod tests {
    use super::*;

    const YML: &str = r#"
release: { ship: ship, rehearse: ship-dry, env: { A: "1", B: "1" } }
actions:
  gate: { run: echo gate }
  go: { run: echo go, cwd: server, env: { B: "2" } }
workflows:
  ship: { steps: [ { action: gate }, { action: go, needs: [gate] } ] }
  ship-dry: { steps: [ { action: gate } ] }
"#;

    fn no_items() -> HashMap<String, Vec<String>> {
        HashMap::new()
    }

    #[test]
    fn builds_steps_with_deps_cwd_and_env_precedence() {
        let file = parse(YML).unwrap();
        let steps = build_steps(&file, "ship", &no_items()).unwrap();
        assert_eq!(steps[1]["dependsOn"], json!(["gate"]));
        assert_eq!(steps[1]["config"]["cwd"], "server");
        // release env fills in, the step's own env wins
        assert_eq!(steps[1]["config"]["env"]["A"], "1");
        assert_eq!(steps[1]["config"]["env"]["B"], "2");
    }

    /// A typo in our own release file would otherwise surface on release day.
    #[test]
    fn this_repos_own_release_file_builds() {
        let file = parse(include_str!("../../../../../../../.portal/pipeline.yml")).unwrap();
        for (id, wf) in &file.workflows {
            build_steps(&file, id, &no_items()).unwrap();
            for need in wf.steps.iter().flat_map(|s| &s.needs) {
                assert!(wf.steps.iter().any(|s| &s.action == need), "{id}: {need}");
            }
        }
        // A rehearsal must never reach the real publish step.
        let rehearse = &file.workflows[&file.release.as_ref().unwrap().rehearse.clone().unwrap()];
        assert!(rehearse.steps.iter().all(|s| s.action != "publish"));
    }

    #[test]
    fn rejects_release_naming_a_missing_workflow() {
        let bad = YML.replace("rehearse: ship-dry", "rehearse: nope");
        assert!(parse(&bad).unwrap_err().contains("nope"));
    }

    #[test]
    fn release_override_must_be_declared_for_that_mode() {
        let yml = YML.replace(
            "rehearse: ship-dry,",
            "rehearse: ship-dry, server: { ship: ship-server },",
        ) + "  ship-server: { steps: [ { action: go } ] }\n";
        let release = parse(&yml).unwrap().release.unwrap();

        assert_eq!(release.pick(false, None).unwrap(), "ship-dry");
        assert_eq!(release.pick(true, None).unwrap(), "ship");
        assert_eq!(
            release.pick(true, Some("ship-server")).unwrap(),
            "ship-server"
        );
        // A rehearsal never reaches a ship workflow, by override or otherwise.
        assert!(release.pick(false, Some("ship")).is_err());
        assert!(release.pick(false, Some("ship-server")).is_err());
        assert!(release.pick(true, Some("ship-dry")).is_err());
        assert!(release.pick(true, Some("anything")).is_err());
        // No `rehearse` declared: the rehearsal falls back to the ship workflow (dry-run flag).
        let mut no_rehearse = release.clone();
        no_rehearse.rehearse = None;
        assert_eq!(no_rehearse.pick(false, None).unwrap(), "ship");

        let bad = yml.replace("ship: ship-server", "ship: nope");
        assert!(parse(&bad).unwrap_err().contains("nope"));
    }

    #[test]
    fn rejects_foreach_without_items_or_with_duplicates() {
        for (foreach, why) in [
            ("{}", "needs a non-empty"),
            ("{ items: [] }", "needs a non-empty"),
            ("{ items: [a, a] }", "repeats item 'a'"),
        ] {
            let yml = FANOUT.replace("{ items_file: apps.txt, as: APP }", foreach);
            assert!(parse(&yml).unwrap_err().contains(why), "{foreach}");
        }
    }

    /// `pipelineFile.ts` warns that these block the whole file, so they must; and it
    /// must not warn about the ones that load.
    #[test]
    fn only_a_foreach_rust_cannot_read_fails_the_whole_file() {
        let with =
            |foreach: &str| parse(&FANOUT.replace("{ items_file: apps.txt, as: APP }", foreach));
        for foreach in [
            "just-text",
            "[a, b]",
            "{ items: a }",
            "{ items: [[a]] }",
            "{ items: [{ a: 1 }] }",
            "{ items: [a], as: [APP] }",
            "{ items_file: [l.txt] }",
        ] {
            assert!(with(foreach).is_err(), "{foreach}");
        }
        // A scalar is read as its text.
        for foreach in [
            "{ items: [a], as: 4 }",
            "{ items_file: 3 }",
            "{ items: [a, ~] }",
            "{ items: [1, true] }",
        ] {
            assert!(with(foreach).is_ok(), "{foreach}");
        }
    }

    const FANOUT: &str = r#"
actions:
  plan: { run: echo plan }
  build: { name: Build, run: 'echo $APP', env: { SHARED: "1" } }
  stage: { run: echo stage }
workflows:
  ship:
    steps:
      - { action: plan }
      - { action: build, needs: [plan], foreach: { items_file: apps.txt, as: APP } }
      - { action: stage, needs: [build] }
"#;

    #[test]
    fn inline_items_fan_out_with_ids_names_and_env() {
        let file = parse(FANOUT).unwrap();
        let mut resolved = HashMap::new();
        resolved.insert("build".to_string(), vec!["gym".to_string(), "task".to_string()]);
        let steps = build_steps(&file, "ship", &resolved).unwrap();

        let ids: Vec<&str> = steps.iter().map(|s| s["id"].as_str().unwrap()).collect();
        assert_eq!(ids, vec!["plan", "build:gym", "build:task", "stage"]);

        // name carries the item; the loop var is injected alongside the action env.
        assert_eq!(steps[1]["name"], "Build · gym");
        assert_eq!(steps[1]["config"]["env"]["APP"], "gym");
        assert_eq!(steps[1]["config"]["env"]["SHARED"], "1");
        assert_eq!(steps[2]["config"]["env"]["APP"], "task");

        // each fanned node keeps the source step's needs; stage depends on ALL of them.
        assert_eq!(steps[1]["dependsOn"], json!(["plan"]));
        assert_eq!(steps[3]["dependsOn"], json!(["build:gym", "build:task"]));
    }

    #[test]
    fn items_file_foreach_with_no_resolved_items_is_a_single_placeholder() {
        // validate/describe context: no run, so an items_file fan-out stays one
        // node and dependents still resolve against the action name.
        let file = parse(FANOUT).unwrap();
        let steps = build_steps(&file, "ship", &no_items()).unwrap();
        let ids: Vec<&str> = steps.iter().map(|s| s["id"].as_str().unwrap()).collect();
        assert_eq!(ids, vec!["plan", "build", "stage"]);
        assert_eq!(steps[2]["dependsOn"], json!(["build"]));
    }

    const INLINE: &str = r#"
actions:
  plan: { run: echo plan, cwd: tools }
  fan: { name: Fan, run: node item.js, env: { SHARED: "1" }, longRunning: true }
  stage: { run: echo stage }
workflows:
  ship:
    steps:
      - { action: plan }
      - { action: fan, needs: [plan], foreach: { items: [alpha, beta, gamma], as: WHO } }
      - { action: stage, needs: [fan] }
"#;

    #[test]
    fn build_nodes_fans_out_inline_items_with_the_item_and_rewritten_needs() {
        let file = parse(INLINE).unwrap();
        let nodes = build_nodes(&file, "ship", &no_items(), false, true).unwrap();

        let ids: Vec<&str> = nodes.iter().map(|n| n.id.as_str()).collect();
        assert_eq!(
            ids,
            vec!["plan", "fan:alpha", "fan:beta", "fan:gamma", "stage"]
        );

        let beta = &nodes[2];
        assert_eq!(beta.action, "fan");
        assert_eq!(beta.name, "Fan · beta");
        assert_eq!(beta.command, "node item.js");
        assert!(beta.long_running);
        assert_eq!(beta.depends_on, vec!["plan"]);
        assert_eq!(beta.env["SHARED"], "1");
        let item = beta.item.as_ref().unwrap();
        assert_eq!((item.var.as_str(), item.value.as_str()), ("WHO", "beta"));
        assert_eq!(beta.env["WHO"], "beta");

        assert_eq!(
            nodes[4].depends_on,
            vec!["fan:alpha", "fan:beta", "fan:gamma"]
        );
    }

    #[test]
    fn a_step_without_foreach_is_one_node_with_no_item() {
        let file = parse(INLINE).unwrap();
        let nodes = build_nodes(&file, "ship", &no_items(), false, true).unwrap();
        let plan = &nodes[0];
        assert_eq!((plan.id.as_str(), plan.action.as_str()), ("plan", "plan"));
        assert!(plan.item.is_none());
        assert_eq!(plan.cwd.as_deref(), Some("tools"));
        assert!(plan.depends_on.is_empty());
        assert!(!plan.env.contains_key("WHO"));
    }

    #[test]
    fn foreach_item_var_defaults_to_item() {
        let yml = INLINE.replace(", as: WHO", "");
        let nodes = build_nodes(&parse(&yml).unwrap(), "ship", &no_items(), false, true).unwrap();
        let item = nodes[1].item.as_ref().unwrap();
        assert_eq!((item.var.as_str(), item.value.as_str()), ("ITEM", "alpha"));
        assert_eq!(nodes[1].env["ITEM"], "alpha");
    }

    #[test]
    fn foreach_as_accepts_ordinary_variable_names() {
        // Portal's own and the POSIX names are reserved as spelled, not in other cases.
        #[rustfmt::skip]
        let names = ["APP", "_x1", "ITEM", "shell", "home", "node_options", "cwd", "Framework"];
        for var in names {
            let yml = INLINE.replace("as: WHO", &format!("as: {var}"));
            let file = parse(&yml).unwrap();
            let nodes = build_nodes(&file, "ship", &no_items(), false, true).unwrap();
            assert_eq!(nodes[1].env[var], "alpha");
        }
    }

    #[test]
    fn foreach_as_rejects_reserved_and_malformed_names() {
        const RESERVED: &str = "is reserved; pick another variable name";
        const INVALID: &str = "is not a valid environment variable name";
        let exact = RESERVED_ITEM_VARS.iter().map(|v| (*v, *v, RESERVED));
        let windows = ["PATH", "path", "Path", "pathext", "ComSpec", "systemroot"]
            .into_iter()
            .chain(["WinDir", "userprofile", "Temp", "tmp"])
            .chain(["CI", "ci", "BUMP", "bump", "RELEASE_DRY_RUN", "release_dry_run"])
            .map(|v| (v, v, RESERVED));
        let invalid = [("a=b", "a=b"), ("1X", "1X"), ("a b", "a b"), ("''", "")]
            .into_iter()
            .map(|(written, var)| (written, var, INVALID));
        for (written, var, why) in exact.chain(windows).chain(invalid) {
            let yml = FANOUT.replace("as: APP", &format!("as: {written}"));
            // The file still loads; building that workflow is what is refused,
            // whether or not its list is known.
            let file = parse(&yml).unwrap();
            let expected = format!("foreach on 'build': `as: {var}` {why}");
            assert_eq!(
                build_nodes(&file, "ship", &no_items(), true, false).unwrap_err(),
                expected
            );
            assert_eq!(
                build_steps(&file, "ship", &no_items()).unwrap_err(),
                expected
            );
        }
    }

    const ONE_BAD: &str = r#"
release: { ship: ship }
actions:
  go: { run: echo go }
workflows:
  ship: { steps: [ { action: go, foreach: { items: [a, b], as: APP } } ] }
  other: { steps: [ { action: go, foreach: { items: [a], as: PATH } } ] }
"#;

    #[test]
    fn a_bad_as_name_blocks_only_its_own_workflow() {
        let file = parse(ONE_BAD).unwrap();
        assert_eq!(build_steps(&file, "ship", &no_items()).unwrap().len(), 2);
        assert_eq!(
            build_steps(&file, "other", &no_items()).unwrap_err(),
            "foreach on 'go': `as: PATH` is reserved; pick another variable name"
        );
    }

    /// Released before the check existed, so it must keep releasing.
    #[test]
    fn a_release_that_uses_as_shell_still_builds() {
        let file = parse(&ONE_BAD.replace("as: APP", "as: shell")).unwrap();
        let steps = build_steps(&file, "ship", &no_items()).unwrap();
        assert_eq!(steps[1]["config"]["env"]["shell"], "b");
    }

    #[test]
    fn workflow_problems_lists_only_the_bad_workflow() {
        let problems = workflow_problems(&parse(ONE_BAD).unwrap());
        assert_eq!(problems.len(), 1);
        assert_eq!(problems[0].workflow, "other");
        assert_eq!(
            problems[0].message,
            "foreach on 'go': `as: PATH` is reserved; pick another variable name"
        );
        assert!(workflow_problems(&parse(INLINE).unwrap()).is_empty());
    }

    fn numbered(n: usize) -> Vec<String> {
        (0..n).map(|i| format!("i{i}")).collect()
    }

    /// `INLINE` with `n` inline items.
    fn inline_of(n: usize) -> PipelineFile {
        parse(&INLINE.replace("alpha, beta, gamma", &numbered(n).join(", "))).unwrap()
    }

    #[test]
    fn a_release_is_not_capped() {
        // a resolved `items_file` list, then an inline one: plan + the fan-out + stage
        let resolved = HashMap::from([("build".to_string(), numbered(150))]);
        let file = parse(FANOUT).unwrap();
        assert_eq!(build_steps(&file, "ship", &resolved).unwrap().len(), 152);
        let inline = build_steps(&inline_of(150), "ship", &no_items()).unwrap();
        assert_eq!(inline.len(), 152);
    }

    #[test]
    fn catalog_fan_out_is_capped_per_step() {
        let over = |action: &str| {
            format!("foreach on '{action}' has 101 items; the limit is 100 per step — split the list or run it in batches")
        };

        let file = parse(FANOUT).unwrap();
        let from_file = |n| {
            let resolved = HashMap::from([("build".to_string(), numbered(n))]);
            check_catalog_fanout(&file, "ship", &resolved)
        };
        assert!(from_file(MAX_FANOUT_ITEMS).is_ok());
        assert_eq!(from_file(MAX_FANOUT_ITEMS + 1).unwrap_err(), over("build"));

        let inline = |n| check_catalog_fanout(&inline_of(n), "ship", &no_items());
        assert!(inline(MAX_FANOUT_ITEMS).is_ok());
        assert_eq!(inline(MAX_FANOUT_ITEMS + 1).unwrap_err(), over("fan"));

        // The catalog is told about an inline list before it offers the workflow.
        assert!(workflow_problems(&inline_of(MAX_FANOUT_ITEMS)).is_empty());
        let problems = workflow_problems(&inline_of(MAX_FANOUT_ITEMS + 1));
        assert_eq!(problems.len(), 1);
        assert_eq!(problems[0].workflow, "ship");
        assert_eq!(problems[0].message, over("fan"));
    }

    /// The release preview and the catalog run read the same expansion, so they
    /// can never disagree on how many steps a workflow has.
    #[test]
    fn build_nodes_and_build_steps_agree_on_every_workflow() {
        let mut resolved = HashMap::new();
        resolved.insert("build".to_string(), vec!["gym".to_string(), "task".to_string()]);
        for (yml, resolved) in [
            (INLINE, no_items()),
            (FANOUT, no_items()),
            (FANOUT, resolved),
            (YML, no_items()),
        ] {
            let file = parse(yml).unwrap();
            for id in file.workflows.keys() {
                let nodes = build_nodes(&file, id, &resolved, false, true).unwrap();
                let steps = build_steps(&file, id, &resolved).unwrap();
                assert_eq!(nodes.len(), steps.len(), "{id}");
                for (n, s) in nodes.iter().zip(&steps) {
                    assert_eq!(s["id"], n.id.as_str());
                    assert_eq!(s["dependsOn"], json!(n.depends_on));
                    assert_eq!(s["config"]["env"], json!(n.env));
                }
            }
        }
    }

    const MIXED: &str = r#"
release: { ship: ship, env: { REL: "1" } }
actions:
  fan: { name: Fan, run: node item.js, cwd: sub, env: { OWN: "1" } }
workflows:
  ship:
    steps:
      - { action: install }
      - { action: fan, needs: [install], foreach: { items: [a, b] } }
      - { action: build, needs: [fan] }
  bad:
    steps:
      - { action: ghost, foreach: { items: [a] } }
"#;

    #[test]
    fn external_actions_pass_through_and_the_rest_fans_out() {
        let file = parse(MIXED).unwrap();
        let nodes = build_nodes(&file, "ship", &no_items(), true, false).unwrap();

        let ids: Vec<&str> = nodes.iter().map(|n| n.id.as_str()).collect();
        assert_eq!(ids, vec!["install", "fan:a", "fan:b", "build"]);

        let install = &nodes[0];
        assert!(install.external);
        assert_eq!(install.action, "install");
        assert!(install.command.is_empty() && install.cwd.is_none() && install.env.is_empty());
        assert!(install.item.is_none() && install.depends_on.is_empty());

        assert!(!nodes[1].external);
        assert_eq!(nodes[1].depends_on, vec!["install"]);
        assert_eq!(nodes[1].cwd.as_deref(), Some("sub"));
        assert!(nodes[3].external);
        assert_eq!(nodes[3].depends_on, vec!["fan:a", "fan:b"]);

        // `external` is only on the wire when set.
        let wire = serde_json::to_value(&nodes).unwrap();
        assert_eq!(wire[0]["external"], true);
        assert!(wire[1].get("external").is_none());
    }

    #[test]
    fn foreach_on_an_undefined_action_is_an_error() {
        let file = parse(MIXED).unwrap();
        assert_eq!(
            build_nodes(&file, "bad", &no_items(), true, false).unwrap_err(),
            "foreach step 'ghost' must use an action defined in the pipeline file"
        );
    }

    #[test]
    fn release_paths_still_reject_an_undefined_action() {
        let file = parse(MIXED).unwrap();
        for err in [
            build_steps(&file, "ship", &no_items()).unwrap_err(),
            build_nodes(&file, "ship", &no_items(), false, true).unwrap_err(),
        ] {
            assert_eq!(err, "Workflow 'ship' uses undefined action 'install'");
        }
    }

    #[test]
    fn release_env_reaches_nodes_only_when_asked() {
        let file = parse(MIXED).unwrap();
        let with = build_nodes(&file, "ship", &no_items(), true, true).unwrap();
        assert_eq!(with[1].env["REL"], "1");
        assert_eq!(with[1].env["OWN"], "1");

        // A catalog run is not a release: the action's own env stays, the block's goes.
        let without = build_nodes(&file, "ship", &no_items(), true, false).unwrap();
        assert!(!without[1].env.contains_key("REL"));
        assert_eq!(without[1].env["OWN"], "1");
        assert_eq!(without[1].env["ITEM"], "a");
    }
}
