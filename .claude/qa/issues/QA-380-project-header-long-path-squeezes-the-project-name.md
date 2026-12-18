---
id: QA-380
title: "Project header: a long folder path squeezes the project name down to \"QA run d...\""
status: verified
severity: polish
kind: ux
area: projects/[id] (header)
mode: tauri
found: 2026-12-10
---

## Use case

Open a project whose folder has long names and read which project it is.

## Steps

1. Register a project whose folder is long (the fixture "QA run details long path": a 196-character path with two 60-70 character segments, no spaces).
2. Open `/projects/<id>` at 1024x600 and at 1280x800.

## Expected

The project name keeps room for its full text (it is the heading); the path chip gives way first.

## Actual

The name is cut to "QA run d..." at 1024 (104 px of the 218 it needs) and to "QA run details..." at 1280 (147 px), while the grey path chip next to it keeps most of the row width (`D:/.../segment-one-abcdef...` shortened to the last segments, which are themselves long). The breadcrumb above still says the full name, so it is not lost, but the page heading is the thing the eye reads.

Principle: hierarchy; secondary metadata must not outweigh the heading (same idea as QA-217 for the run path).

## Evidence

`.claude/qa/shots/QA-380-before-project-name-squeezed-by-long-path-1024.png`, `.claude/qa/shots/QA-380-before-project-name-squeezed-by-long-path-1280.png`. Probe prints `truncated: true`, `clientW` 104 / 147 vs `scrollW` 218. Extreme fixture (segments of 60-70 characters); a real project with a 40-character folder name and a long name would show it less, so polish.

## Repro

`CDP_PORT=9223 node .claude/qa/scripts/QA-380.mjs` (fixture from `QA-214-218-setup.mjs`).

## Fix

<!-- coder: root cause, files changed, checks run, other QA ids this also fixes -->

## Verification

Verified.

Date 2026-12-18, mode dev:web (headless Edge on http://localhost:1420, dev daemon 18421).

Steps
1. Created fixture "QA run details long path" (196-char folder, two 60-70 char segments) via the QA-214-218 setup contents.
2. Opened /projects/64 at 1024x600, 1280x800 and 1600x900; measured the h1 (clientWidth vs scrollWidth) and screenshotted the header.

Saw
- All three widths: heading "QA run details long path" clientW 227 = scrollW 227, truncated false (before: 104/218 at 1024, 147 at 1280).
- The path chip now shortens instead (`D:/.../segment-one-abcdefghij...`) with the copy button; name, "active" badge and chip fit on one row at 1024.
- Shots: QA-380-after-1024.png, QA-380-after-1280.png, QA-380-after-1600.png.
