# Actions

Portal runs project automation through a single **Actions** model.

## Concepts

| Term         | Meaning                                                     |
| ------------ | ----------------------------------------------------------- |
| **Action**   | One runnable unit (`install`, `build`, `github:…`, `n8n:…`) |
| **Workflow** | Named DAG/list of actions (`ci`, custom file workflows)     |
| **Runner**   | `local` (shell), `github` (Actions dispatch), or `n8n`      |

## DX

```ts
import { actions } from '$lib/domains/actions';

// Single action
await actions.forProject(project).run('build');

// List
await actions.forProject(project).run(['install', 'test', 'build']);

// Workflow
await actions.forProject(project).run('ci');

// Any folder
await actions.forDirectory('D:/my-app').run('install');
```

## Definition priority (highest wins)

1. Optional `.portal/pipeline.yml` (or `.yaml` / `.json`) in the project root
2. Custom actions saved in Portal (when present)
3. Smart defaults from project metadata (framework, package manager, `build_command` / `start_command` / `test_command`)

### Example `.portal/pipeline.yml`

```yaml
version: 1
actions:
  migrate:
    name: Migrate DB
    run: pnpm db:migrate
    category: utility
workflows:
  release:
    name: Release
    steps:
      - action: install
      - action: test
        needs: [install]
      - action: build
        needs: [test]
      - action: migrate
        needs: [build]
```

A step on a file-defined action may fan out with `foreach` (`items: [...]` or
`items_file: list.txt`; each item reaches its node as `$ITEM`, or the variable
named by `as`). A catalog run takes up to 100 items per step; a release has no
limit.

## Releases

A `release:` block in `.portal/pipeline.yml` marks two workflows as the project's
release: the one that **ships** and the one that **rehearses** it. Steps may set
`cwd` (relative to the project) and `env`; `release.env` applies to every step and
a step's own `env` wins. Variables (`RELEASE_DRY_RUN`, `BUMP`) reach steps as env.

```yaml
release:
  kind: flutter-android # label only; nothing branches on it
  ship: ship # workflow that really deploys
  rehearse: ship-dry # required for rehearsing; it never runs `ship`
  bump: minor # exposed as ${BUMP} / $BUMP
  env: { PORTAL_PROGRESS: plain }
  server: # optional "Server only" scope; offered only when declared
    ship: ship-server
    rehearse: ship-server-dry # omit to offer it for Ship only
actions:
  deploy: { run: npm run deploy, cwd: server }
```

The `workflow` argument of `release_rehearse` / `release_ship` is accepted only
when the `release:` block declares it for that mode.

Project -> Actions shows a **Release** card (Rehearse / Ship). Commands, all in
`src-tauri/src/domains/projects/pipelines/commands.rs`:

| command                            | reachable over the daemon | does                                     |
| ---------------------------------- | ------------------------- | ---------------------------------------- |
| `release_describe {projectId}`     | yes                       | the `release:` block and resolved steps  |
| `release_list {projectId, limit?}` | yes                       | recent release executions                |
| `release_rehearse {projectId}`     | yes                       | runs `rehearse` with `RELEASE_DRY_RUN=1` |
| `release_ship {projectId}`         | **no** (`local_only`)     | runs `ship` with `RELEASE_DRY_RUN=0`     |
| `retry_execution {executionId}`    | **no** (`local_only`)     | reruns a failed run's non-success steps  |

Watch and stop with the existing `get_pipeline_execution` and
`cancel_pipeline_execution`. A failed run shows a **Retry failed** button on its
run page: it reruns only the step that failed and the steps after it, keeping the
ones that already succeeded, on the same execution. It reuses the run's stored
variables, so retrying a ship is another real ship (hence `local_only`) and
retrying a rehearsal stays a rehearsal. The pipeline's steps are re-read, so a
fix to `.portal/pipeline.yml` is picked up on the retry. Runs are ordinary pipeline executions (the file's
workflow is written to a `pipelines` row with `preset_key = "release:<workflow>"`
on each run). Cancel kills the process tree on Windows, but not detached Gradle
daemons, and a Cloud Run deploy already submitted may still finish. Closing the
window ends running releases (not yet fixed).

## Progress

A step reports progress by printing, on stdout or stderr, a line that is exactly
(after trim):

```
::portal-progress <done>/<total> [label]
```

`done`/`total` are non-negative decimals, `total` > 0; `done` is clamped to
`total`. The latest line wins. A matched line is not written to the step log;
a malformed one is an ordinary log line.

Without the protocol the bar is time-based: each step's expected duration is the
median of its last 5 successful runs (searched in the pipeline's last 20), fixed
when the run starts as `expectedMs`. The run's `progress` key (on
`pipeline-execution-update`, `get_pipeline_execution`, `release_list`) is
`{percent, etaAt, segments[]}`. First run: equal segments, no ETA. `longRunning`
steps carry no weight and no ETA; a failed or cancelled run freezes the bar.

## Where to look in the UI

- Project → **Actions** tab — catalog, multi-select run, history, GitHub runs
- **Action Runs** in the nav — global local execution history
- `/automation` Quick Run — cwd-bound block runs (legacy-compatible)

Legacy `/projects/:id/pipelines` redirects to the Actions tab. Auto-provisioned Install/Dev/Build DB pipelines are no longer created on project open.
