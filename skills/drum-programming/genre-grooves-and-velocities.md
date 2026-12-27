# Genre Grooves, Velocities & Micro-Timing Reference

Supporting reference for the `drum-programming` skill. Step indices are 0-based across a 16-step (1-bar 4/4) grid (`0 = 1.1`, `4 = 1.2`, `8 = 1.3`, `12 = 1.4`).

## 1. Classic 16-Step Templates

| Genre (BPM) | Kick | Snare / Clap | Closed Hat | Open Hat / Perc | Swing Shift (odd 16ths) |
| :--- | :--- | :--- | :--- | :--- | :---: |
| **House (122–128)** | `0, 4, 8, 12` | `4, 12` | `0, 2, 4, 6, 8, 10, 12, 14` | `2, 6, 10, 14` (offbeat) | `8–16` |
| **Techno (130–142)** | `0, 4, 8, 12` (opt `14` rumble) | `4, 12` (clap) | `2, 6, 10, 14` or all 16ths | `3, 11` (syncopated ride/perc) | `0–6` |
| **Trap / Rap (130–155 half-time)** | `0, 7, 10` | `8` (beat 3) | `0–15` (rolls on `6–7`, `13–15`) | `14` (perc accent) | `0–4` |
| **Boom-Bap (84–96)** | `0, 7, 10` | `4, 12` (ghost `9, 15`) | `0, 2, 4, 6, 8, 10, 12, 14` | `6, 14` (shaker) | `12–20` |
| **UK Garage (130–136)** | `0, 10` | `4, 12` (ghost `7, 15`) | `2, 5, 6, 10, 13, 14` | `2, 10` | `14–22` |
| **Drum & Bass (170–176)** | `0, 10` | `4, 12` (ghost `7, 9, 15`) | `0, 2, 4, 6, 8, 10, 12, 14` | `6, 14` (shuffle) | `0–4` |
| **Pop / R&B (95–118)** | `0, 6, 8` | `4, 12` | `0, 2, 4, 6, 8, 10, 12, 14` | `14` (tamb/snap) | `4–10` |

## 2. Velocity Humanization Tiers (0–127)

| Element | Accent | Normal | Ghost / Pickup |
| :--- | :---: | :---: | :---: |
| Kick | `116–124` | `102–115` | `78–92` |
| Snare / Clap | `108–118` | `94–106` | `38–68` |
| Closed Hat | `88–104` | `66–82` | `40–58` |
| Open Hat / Crash | `96–112` | `78–94` | `60–74` |
| Shaker / Perc | `80–96` | `58–74` | `34–50` |

## 3. Variation Anti-Patterns to Avoid
- **Over-crowding the pocket**: Never add dense 16th-note kicks over a busy melodic bassline without clearing low-end collisions.
- **Flat velocities**: Leaving every hi-hat at `100` creates harsh robotic fatigue — always shape alternating velocities.
- **Breaking locked anchors**: If the user locked `Kick` or `Snare`, report exact step diffs confirming `0` edits on locked channels.
- **Forgetting fills**: On bars 4, 8, or 16, swap one beat of straight groove for a clap/snare pickup (`13, 14, 15`), tom run, or brief mute gap (`step 14–15` silence before the drop).

## 4. Euclidean Polyrhythm Starting Points
- `3` pulses over `8` steps (`[0, 3, 6]`) — classic tresillo rimshot / bass bounce.
- `5` pulses over `16` steps (`[0, 3, 6, 10, 12]`) — Afro-house / Latin percussion overlay.
- `7` pulses over `16` steps (`[0, 2, 5, 7, 10, 12, 14]`) — driving polyrhythmic top loop against 4/4 kick.
