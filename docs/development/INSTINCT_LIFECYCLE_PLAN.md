# Instinct lifecycle for the learning domain

Status: steps 1 and 2 landed 2026-12-07 (migration + entity + repository counters + backfill;
`confidence.rs` and the `learn_pattern` repeat-observation fix). Steps 3-7 not started.
Written 2026-12-03.

Design borrowed from ECC's `continuous-learning-v2` skill (MIT, <https://github.com/affaan-m/ECC>):
the atomic instinct, the confidence band, project scoping, and promote/prune/export. None of its
code is vendored — the storage and the runner are ours, for reasons under "What we deliberately
do not take".

---

## 1. Why

`learned_patterns` already has the right shape — `pattern_type`, `pattern_data`, `context`,
`frequency`, `last_used`, `success_rate`, `is_important`
([learned_pattern.rs](../../src-tauri/portal-core/src/entities/learned_pattern.rs)) — and it is
**not** in `VOLATILE_TABLES`, so rows survive a cloud restore. What is missing is everything that
would make a number on that row worth trusting:

1. **Repeat observations are not counted.** `LearningService::learn_pattern` calls `find_or_create`
   and then does `if pattern.frequency == 1 { return id }`
   ([learning_service.rs:82](../../src-tauri/portal-core/src/domains/learning/services/learning_service.rs#L82)).
   A pattern created on its first observation sits at `frequency == 1`, so the second, third and
   hundredth observation all take that early return. Frequency never moves through this path.
2. **One counter is being asked to mean two things.** `increment_frequency` derives
   `success_rate` with `frequency` as the denominator, but `frequency` is bumped both by
   observation (`learn_pattern`) and by outcome (`record_pattern_outcome`). The ratio is only
   meaningful if nothing else touches the denominator.
3. **No lifecycle.** Nothing is tentative, nothing decays, nothing is pruned, nothing is scoped to
   a project, and `success_rate` starts at a flattering `1.0`.
4. **Maintenance lives in the webview.** `learningService.initialize()` sets a `setInterval` and is
   called from `app-shell.svelte`, so cleanup only runs while a window is open — wrong for the
   shared daemon on 18420, which is the one backend every project and agent talks to.
5. **Agents cannot see any of it.** `portal.js` has no learning or pattern tool. The machine has
   learned things that no agent working on these projects can read.

The result, per the session notes: the project-create form prefills build/start command and dev
port from `config` patterns and reports kept-vs-changed, and that accept/reject is the _only_ thing
that moves `success_rate` off its 1.0 default.

## 2. What we take from ECC, and what we do not

Take:

- **Atomic instinct** — one trigger, one action, evidence-backed. Our `pattern_data` row is already
  that; it just needs the confidence and status fields around it.
- **A confidence band with defined behaviour per band**, rather than a bare float.
- **Project scope by default**, global only on promotion — their v2.1 change, made after
  cross-project contamination. Their scope-decision table is a good guide: framework and layout
  conventions are project-scoped, tool and git habits are global.
- **Promotion criteria**: the same instinct in 2+ projects with mean confidence >= 0.8.
- **Prune of pending instincts that never recur**, and export/import of instincts (patterns) but
  never of raw observations.

Do not take:

- **Their storage.** A YAML file per instinct under `${XDG_DATA_HOME}/ecc-homunculus/projects/<hash>/`.
  We have SQLite, migrations, and a sync/restore story. A hash-keyed file tree would be a second
  source of truth.
- **Their hook-spawned background observer.** Their own skill documents that on native Windows
  (Git Bash / MSYS2) the observer process is killed when the spawning hook exits and its Job Object
  closes, so no analysis ever runs — `observer.enabled: true` is a no-op there (ECC issue #2489).
  This is a Windows machine. Portal is a resident daemon, which is the thing their design is
  missing, so the runner is ours.
- **Hashing the git remote for the project key.** We already have `projects.id` and
  `projects.git_repository`. Scope on the Portal project id; the remote hash is only needed in
  export payloads, where it is the portable key.

## 3. Schema

Landed as `m20261207_000059_add_pattern_instinct_lifecycle.rs`, on `learned_patterns`.
(This section originally said `000058`, written when that was next. `000058` was
taken on 2026-12-06 by `add_project_package_manager_override`.)

| Column             | Type             | Default     | Meaning                                                                                  |
| ------------------ | ---------------- | ----------- | ---------------------------------------------------------------------------------------- |
| `status`           | TEXT NOT NULL    | `'pending'` | `pending` \| `active` \| `retired`                                                       |
| `confidence`       | REAL NOT NULL    | `0.5`       | derived, recomputed on every write (see §4)                                              |
| `observed_count`   | INTEGER NOT NULL | `0`         | times the pattern was seen                                                               |
| `applied_count`    | INTEGER NOT NULL | `0`         | times it was offered to the user                                                         |
| `accepted_count`   | INTEGER NOT NULL | `0`         | times the user kept what was offered                                                     |
| `scope`            | TEXT NOT NULL    | `'project'` | `project` \| `global`                                                                    |
| `project_id`       | INTEGER NULL     | NULL        | FK `projects.id`; NULL when `scope = 'global'`                                           |
| `pattern_hash`     | TEXT NOT NULL    | —           | SHA-256 of `pattern_data`, for lookup and for matching the same instinct across projects |
| `last_observed_at` | DATETIME NULL    | NULL        | drives decay                                                                             |
| `promoted_at`      | DATETIME NULL    | NULL        | set when project -> global                                                               |
| `expires_at`       | DATETIME NULL    | NULL        | pending only; prune deadline                                                             |

Indexes: `(pattern_type, context, project_id, pattern_hash)` unique, and `(status, scope)` for the
dashboard and suggestion queries.

Backfill: existing rows become `status = 'active'`, `confidence = 0.5`, `scope = 'project'` with
`project_id = NULL` (unknown origin — they predate scoping), `observed_count = frequency`,
`applied_count = frequency`, `accepted_count = round(success_rate * frequency)`,
`pattern_hash` computed, `last_observed_at = last_used`. They are already trusted by the prefill
path, so demoting them to `pending` would visibly regress project creation.

`frequency` and `success_rate` stay on the row, written as derived mirrors of `observed_count` and
`accepted_count / applied_count`, so `get_all_patterns`, `get_suggestions` and
`LearningDashboard.svelte` keep working unchanged while the new fields are wired.

## 4. Confidence

Pure function in a new `learning/services/confidence.rs`, so `cargo test` covers it without a DB:

```rust
pub const OBSERVATIONS_FOR_FULL_SUPPORT: f64 = 5.0;
pub const DECAY_HALF_LIFE_DAYS: f64 = 90.0;
pub const CONFIDENCE_FLOOR: f64 = 0.3;
pub const CONFIDENCE_CEIL: f64 = 0.95;

pub fn confidence(observed: i64, applied: i64, accepted: i64, days_since_observed: f64) -> f64 {
    // Laplace prior at 0.5 with weight 2: one rejection on a fresh pattern drops it to ~0.33,
    // and zero evidence sits at 0.5 rather than at 1.0.
    let base = (accepted as f64 + 1.0) / (applied as f64 + 2.0);

    // Support: a single accept still counts, but five observations are worth more than one.
    let support = 0.6 + 0.4 * (observed as f64 / OBSERVATIONS_FOR_FULL_SUPPORT).min(1.0);

    // Decay: never more than halves, so an old pattern becomes quiet, not wrong.
    let days = days_since_observed.max(0.0);
    let decay = 0.5f64.max(0.5f64.powf(days / DECAY_HALF_LIFE_DAYS));

    (base * support * decay).clamp(CONFIDENCE_FLOOR, CONFIDENCE_CEIL)
}
```

`days_since_observed` is clamped at 0: a restored DB can carry timestamps ahead of the local clock.

Bands, and what each one is allowed to do:

| Confidence | Band      | Behaviour                                                   |
| ---------- | --------- | ----------------------------------------------------------- |
| < 0.4      | tentative | stored, never prefilled, never shown outside the dashboard  |
| 0.4 – 0.6  | suggest   | offered with a visible "learned" marker the user can reject |
| 0.6 – 0.8  | prefill   | today's project-create behaviour                            |
| >= 0.8     | settled   | prefill, and eligible for promotion to global               |

Nothing in this spec lets a pattern take an action. `is_important` remains the user's override and
confidence never overrides it.

## 5. Lifecycle

```
observe ──> pending (expires_at = now + 30d)
              │  observed_count >= 3, or an explicit accept
              ▼
            active ──> retired   (confidence < 0.35 after a rejection, or unseen 180d)
              │                     │
              │ same pattern_hash   │ + 90d and not is_important
              │ in 2+ projects,     ▼
              │ mean conf >= 0.8  deleted
              ▼
            global
```

- **pending -> deleted** when `expires_at` passes with `observed_count < 3` and not `is_important`.
- **active -> retired** keeps the row: it is evidence _against_ a pattern, and re-learning it from
  scratch would lose that. Retired rows are excluded from suggestions.
- **project -> global** inserts (or merges into) a `scope = 'global'`, `project_id = NULL` row.
  The per-project rows stay; lookup prefers an exact project match, then global.
- Promotion is **proposed, not applied**, by default — see §9.

### Where it runs

A `tokio::spawn` maintenance loop in portal-core, not the webview. Precedent for the shape:
`domains/agents/service.rs` and `domains/sdk/services/service_manager.rs`. Once per daemon, every
6h, plus on demand through the dry-run RPCs. The existing frontend `setInterval` in
`learningService.initialize()` is removed in the same step, so there is one owner.

### ML intensity

`MLIntensityManager::should_analyze_pattern` refuses `framework`/`config` below Medium and `code`
below Deep, and `learn_pattern` currently returns
`Err("Pattern type not analyzed at current intensity level")` — which the frontend shows as a
failure. Per the no-silent-failures rule, keep the refusal but make it a distinct outcome
(`LearnOutcome::SkippedByIntensity`) so the UI can say _learning is off for config patterns at
Light intensity_ with a link to the setting, instead of a generic error.

## 6. RPC surface

New `#[portal_rpc_macro::rpc]` commands in
[src-tauri/src/domains/learning/commands.rs](../../src-tauri/src/domains/learning/commands.rs):

| Command                    | Params                                                                           | Returns                     |
| -------------------------- | -------------------------------------------------------------------------------- | --------------------------- |
| `get_instincts`            | `scope?`, `status?`, `pattern_type?`, `project_id?`, `min_confidence?`, `limit?` | `Instinct[]`                |
| `record_instinct_feedback` | `pattern_id`, `applied: bool`, `accepted: bool`, `note?`                         | `Instinct`                  |
| `set_instinct_status`      | `pattern_id`, `status`                                                           | `Instinct`                  |
| `promote_instincts`        | `dry_run: bool`                                                                  | `{ promoted[], skipped[] }` |
| `prune_instincts`          | `dry_run: bool`                                                                  | `{ deleted[], kept[] }`     |
| `export_instincts`         | `scope?`, `min_confidence?`, `include_code: bool`                                | `{ instincts[] }`           |
| `import_instincts`         | `instincts[]`, `scope`, `merge: bool`                                            | `{ imported, skipped }`     |

`record_pattern_outcome` is **kept** as a thin wrapper over `record_instinct_feedback`
(`applied: true, accepted: success`). Renaming it would break `learningService.ts` and anything
already calling the RPC — rename is a break.

Import rules: imported rows land `status = 'pending'`, `confidence` capped at 0.6,
`learned_from = 'import'`. An imported confidence is never trusted as given.

Export rules: patterns only, never `learning_events` (volatile, and raw telemetry).
`pattern_data` for `pattern_type = 'code'` can carry source fragments, so it is excluded unless
`include_code` is explicitly set. The logger's credential redaction is a different path and does
not cover this one.

## 7. MCP — same task, per the keep-in-sync rule

One tool in `D:/projects/production/ai/plugins/crew/mcp/portal.js`, not seven —
the surface is already around 40 tools:

```
instincts { action: "list" | "feedback" | "export" | "promote" | "prune", ... }
```

mapping straight onto the RPCs above. What it buys an agent: before it changes a project's build or
start command or dev port, `instincts list` tells it what this machine already learned for context
`fw_<framework>_pm_<pm>`; after the change sticks, `instincts feedback` records it. That closes the
loop across every project on the box — which is exactly what ECC's design cannot do here, since its
observer does not survive on native Windows.

Ship it: bump `.claude-plugin/plugin.json`, `claude plugin update crew@<marketplace>`, restart,
verify with one real call against the release daemon on 18420 (not 18421, and not a syntax check).

## 8. UI

[LearningDashboard.svelte](../../src/lib/domains/settings/components/learning/LearningDashboard.svelte)
already exists. Add status and confidence columns, a scope filter, pending/active/retired tabs, and
per-row promote / retire / delete. Shell primitives (`PageHeader`, `PageStats`, `PageFilters`) plus
`Table` and `Badge`; `confirmAction()` for prune. TanStack Query with keys in
`domains/shared/query/keys.ts` — no new `writable()` for server data.

`/settings/ai/training` reads `ai_training_data`, which still has no writer. Out of scope here, and
instincts must not be written into that table on the way past.

## 9. Order of work

Each step is shippable on its own.

1. Migration, entity, repository counters, backfill. No behaviour change.
2. `confidence.rs` with unit tests. Fix `learn_pattern` so repeat observations count, and split
   observed / applied / accepted so the ratio means something.
3. Maintenance loop in Rust; remove the frontend `setInterval`. Dry-run RPCs land before the
   loop is allowed to delete anything.
4. RPC surface, with `record_pattern_outcome` as a wrapper.
5. `instincts` MCP tool, plugin bump, verified against 18420.
6. Dashboard.
7. Export / import last — least load-bearing, and the privacy review matters more than the feature.

## 10. Risks

- **A confidence number that looks authoritative off three observations.** Mitigated by the 0.3
  floor, the support factor, and never prefilling below 0.6 — but the dashboard should show
  `observed_count`, not only the float.
- **Export leaking code.** `pattern_data` is free-form JSON; `include_code` defaults off.
- **Clock skew after a restore.** `days_since_observed` is clamped at 0.
- **Evidence in the wrong table.** `learning_events` is in `VOLATILE_TABLES`, so a cloud restore
  empties it. Counters live on the pattern row, which is durable.
- **Two owners of maintenance.** Step 3 must delete the frontend interval, not just add the Rust
  loop.

## 11. Decisions still open

- **Automatic promotion, or always user-confirmed?** The spec defaults to proposing promotions and
  letting the dashboard apply them, because a global instinct affects every project. Flipping it to
  automatic at mean confidence >= 0.8 is a one-line change in the maintenance loop.
- **Scope key for pre-existing rows.** Settled as spec'd and shipped in step 1: they backfill with
  `project_id = NULL` and `scope = 'project'`, which means "project-scoped, origin unknown".
  Treating them as global would leak one project's conventions into every other one. Changing
  this now means a follow-up migration, not a one-line edit.

Two things step 1 learned that the sections above do not say:

- `pattern_hash` is `NOT NULL DEFAULT ''`, because SQLite's `ALTER TABLE ADD COLUMN` needs a
  default to fill the rows already there. The empty string doubles as the backfill's "not hashed
  yet" marker, which is what makes the migration a no-op on a second pass.
- the unique index over `(pattern_type, context, project_id, pattern_hash)` does not constrain
  rows where `context` or `project_id` is NULL, because SQLite counts NULLs as distinct from each
  other. Lookup in step 4 must stay find-then-insert; it cannot use this index as an upsert
  target.

## 12. Not in scope

- `autonomyService.evaluateAction()` / `recordActionOutcome()` — still uncalled, and that is a
  product decision, not this cleanup.
- A writer for `ai_training_data`.
- Any pattern that takes an action on its own.
