---
name: fl-studio-expert
description: FL Studio MIDI and Piano Roll scripting operational guide, bridge diagnostics, request verification, non-destructive Change Plans, security boundaries, and honest API limits.
---

# FL Studio Expert

Use this skill when diagnosing bridge connectivity, distinguishing live FL Studio from Simulator mode, executing verified Piano Roll writes, managing non-destructive Change Plans, or explaining FL Studio API boundaries.

## Golden Operational Rules
1. **Always check live vs. simulator honestly**: Call `fl_get_capabilities` (or read `fl://capabilities`) before claiming live DAW state. Never represent `mode: "simulator"` (`live_connected: false`) as live FL Studio hardware output.
2. **Use diagnostics when disconnected**: Run `fl_connection_status`, `fl_handshake`, and `fl_bridge_diagnostics` to inspect the FIFO queue dirs (`queue/`, `responses/`), protocol version, and `events.jsonl` health.
3. **Require verified Piano Roll acknowledgements**: Never report a Piano Roll write as applied unless `verified: true` is returned (`request_id` and `state_hash` readback match). If unverified, inspect `fl_get_piano_roll_info` and instruct the user to run `ComposeWithLLM.pyscript` (`Ctrl+Alt+Y` on Windows, `Cmd+Opt+Y` on macOS) or retry `fl_trigger_script`.
4. **Enforce non-destructive editing**: For multi-track or high-impact changes, use the full lifecycle:
   - `fl_plan_change` → `fl_preview_plan` → `fl_approve_plan` → `fl_apply_plan` (automatically captures before/after SQLite snapshots and rolls back on verification mismatch) → `fl_rollback_plan` if needed.
   - Respect locked targets (`fl_list_locks`, `fl_set_lock`). Never override lock conflicts silently.
5. **Respect filesystem & security guardrails**: Audio analysis, sample scanning, stem imports, and exports are restricted to allowed roots (`~/.fl-studio-producer-studio`, `FL_STUDIO_SAMPLES_DIR`, OS temp dir, and `FL_ALLOWED_DIRS`) with `FL_MAX_AUDIO_BYTES` size limits.
6. **Check API limits before promising features**: Read [api-capabilities-and-limits.md](api-capabilities-and-limits.md) before promising VST loading, Playlist clip editing, automatic stem rendering, or live audio buffer capture.

## Tool & Resource Map
- Diagnostics: `fl_connect`, `fl_connection_status`, `fl_handshake`, `fl_get_capabilities`, `fl_bridge_diagnostics`, `fl://capabilities`, `fl://status`
- Piano Roll Queue: `fl_get_piano_roll_info`, `fl_trigger_script`, `fl_clear_request_queue`, `fl_get_piano_roll_state`
- Safety & Jobs: `fl_plan_change`, `fl_preview_plan`, `fl_approve_plan`, `fl_apply_plan`, `fl_rollback_plan`, `fl_set_lock`, `fl_list_locks`, `fl_job_status`, `fl_job_cancel`, `fl_list_jobs`
