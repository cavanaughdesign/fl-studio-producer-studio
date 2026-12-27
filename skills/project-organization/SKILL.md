---
name: project-organization
description: Naming conventions, color coding, mixer bus and send routing hygiene, sample library organization, checkpoints, and session handoff continuity.
---

# Project Organization

Use this skill when cleaning up a cluttered FL Studio session, building consistent bus/send routing, indexing samples, or catching up after a break.

## Visual & Color Coding Standard
| Group | Hex Range | Routing Target |
| :--- | :--- | :--- |
| **Drums** | `#ef4444` (Kick), `#f97316` (Snare/Clap), `#eab308` (Hats/Perc) | Route to `Drum Bus` insert |
| **Bass / 808** | `#06b6d4` (Cyan/Teal) | Direct to Master (mono below `150 Hz`) |
| **Keys / Chords / Pads** | `#3b82f6` (Blue) | Direct or `Music Bus` + `Reverb Send` |
| **Leads / Vocals / Hooks** | `#a855f7` (Purple) | Direct or `Vocal Bus` + `Reverb/Delay Sends` |
| **FX / Sends** | `#14b8a6` (Reverb), `#6366f1` (Delay) | `Wet Level: 100%`, HPF `220 Hz` |

## Session Hygiene Workflow
1. **Orient first**: Call `fl_project_intelligence` and inspect `fl://project/summary`, `fl://project/history`, and `fl://mixer/routing`.
2. **Batch naming & routing safely**: Use `fl_set_channel_name`, `fl_set_channel_color`, `fl_set_track_name`, `fl_set_track_color`, `fl_route_channel_to_mixer`, and `fl_set_mixer_routing`.
3. **Checkpoint milestones**: Save named snapshots (`fl_create_snapshot`) at clear production stages (e.g., `"Beat Locked v1"`, `"Pre-Mix Balance"`, `"Atmos Ready"`).
4. **Keep samples tidy**: Use `fl_scan_samples` (or `fl_start_sample_index`), `fl_find_duplicate_samples` (SHA-256), `fl_tag_sample`, and `fl_find_similar_samples` to organize kits inside allowed roots (`FL_ALLOWED_DIRS`).
5. **Persist session memory**:
   - Project decisions & TODOs: `fl_add_project_note` (`decision`, `todo`, `mix_note`, `idea`, `session`).
   - Reusable producer preferences (favorite kits, loudness targets, naming rules): `fl_producer_memory_set` / `fl_producer_memory_get`.
