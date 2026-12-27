# name=FL Studio MCP Controller
# url=https://github.com/karl-andres/fl-studio-mcp
# supportedDevices=FL Studio MCP

"""
FL Studio MIDI Controller Script for FL Studio Producer Studio (MCP v2).

Supports BOTH:
1. Legacy single-file mode: mcp_command.json -> mcp_response.json (MIDI Note 127 trigger)
2. Serialized queue mode:   queue/<request_id>.json -> responses/<request_id>.json
   (processed atomically from both OnMidiMsg and OnIdle so commands work reliably
   even without fragile trigger timing)

Also implements:
- Handshake & capabilities (system.ping, system.getCapabilities)
- Atomic batch execution (batch.execute)
- Expanded FL Studio API coverage:
  * patterns.clone, patterns.select, patterns.getCurrent, patterns.getLength
  * channels.getStepParam, channels.setStepParam, channels.getFullStepGrid
  * mixer.getRouting, mixer.setRouting, mixer.getPeakMeters, mixer.getPluginSlots
- Throttled event log (events.jsonl) from OnRefresh, OnProjectLoad, OnUpdateMeters
"""

import json
import os
import sys
import time
from pathlib import Path

# FL Studio API modules (available when running inside FL Studio)
import channels
import midi
import mixer
import patterns
import playlist
import plugins
import transport

try:
    import general
except Exception:
    general = None

try:
    import ui
except Exception:
    ui = None


def _get_script_dir() -> Path:
    """Get the script directory path (FL Studio Python has no __file__)."""
    if sys.platform == "darwin":
        base = Path.home() / "Documents" / "Image-Line" / "FL Studio" / "Settings"
    elif sys.platform == "win32":
        userprofile = os.environ.get("USERPROFILE", "~")
        base = Path(userprofile) / "Documents" / "Image-Line" / "FL Studio" / "Settings"
    else:
        base = Path.home() / "Documents" / "Image-Line" / "FL Studio" / "Settings"
    return base / "Hardware" / "FLStudioMCP"


SCRIPT_DIR = _get_script_dir()
COMMAND_FILE = SCRIPT_DIR / "mcp_command.json"
RESPONSE_FILE = SCRIPT_DIR / "mcp_response.json"
QUEUE_DIR = SCRIPT_DIR / "queue"
RESPONSES_DIR = SCRIPT_DIR / "responses"
EVENTS_FILE = SCRIPT_DIR / "events.jsonl"
PROTOCOL_VERSION = "2.0"

# MIDI trigger note
TRIGGER_NOTE = 127

# Internal state for throttled events & idle polling
_event_seq = 0
_last_meter_emit = 0.0
_last_idle_scan = 0.0
_last_project_hash = ""
_MAX_EVENT_LINES = 500

# Step parameter index mapping (FL Studio MIDI scripting API)
STEP_PARAM_MAP = {
    "pitch": 0,
    "velocity": 1,
    "release": 2,
    "fine_pitch": 3,
    "pan": 4,
    "mod_x": 5,
    "mod_y": 6,
    "shift": 7,
}


def _ensure_dirs():
    try:
        SCRIPT_DIR.mkdir(parents=True, exist_ok=True)
        QUEUE_DIR.mkdir(parents=True, exist_ok=True)
        RESPONSES_DIR.mkdir(parents=True, exist_ok=True)
    except Exception as e:
        print(f"Error creating bridge dirs: {e}")


def _atomic_write_json(target: Path, payload: dict):
    """Write JSON atomically via temp file + os.replace."""
    try:
        target.parent.mkdir(parents=True, exist_ok=True)
        tmp = target.with_suffix(target.suffix + ".tmp")
        tmp.write_text(json.dumps(payload, indent=2), encoding="utf-8")
        os.replace(str(tmp), str(target))
    except Exception as e:
        print(f"Atomic write error for {target}: {e}")


def _emit_event(event_type: str, data: dict):
    """Append a compact JSONL event to events.jsonl."""
    global _event_seq
    _event_seq += 1
    entry = {
        "seq": _event_seq,
        "type": event_type,
        "timestamp": time.time(),
        "data": data,
    }
    try:
        EVENTS_FILE.parent.mkdir(parents=True, exist_ok=True)
        # Keep file bounded
        if EVENTS_FILE.exists():
            try:
                if EVENTS_FILE.stat().st_size > 262_144:
                    lines = EVENTS_FILE.read_text(encoding="utf-8").splitlines()
                    tail = lines[-(_MAX_EVENT_LINES // 2):]
                    tmp = EVENTS_FILE.with_suffix(".jsonl.tmp")
                    tmp.write_text("\n".join(tail) + "\n", encoding="utf-8")
                    os.replace(str(tmp), str(EVENTS_FILE))
            except Exception:
                pass
        with open(EVENTS_FILE, "a", encoding="utf-8") as f:
            f.write(json.dumps(entry) + "\n")
    except Exception as e:
        print(f"Event emit error: {e}")


def _hex(color: int) -> str:
    return f"#{color & 0xFFFFFF:06x}"


def _rgb(params: dict) -> int:
    return (int(params.get("r", 0)) << 16) | (int(params.get("g", 0)) << 8) | int(params.get("b", 0))


# =============================================================================
# FL Studio Lifecycle Hooks
# =============================================================================


def OnInit():
    """Called when the script is loaded."""
    _ensure_dirs()
    print(f"FL Studio Producer Studio Controller v{PROTOCOL_VERSION} initialized")
    print(f"Bridge dir: {SCRIPT_DIR}")
    _emit_event("bridge.initialized", {
        "protocol_version": PROTOCOL_VERSION,
        "fl_version": _get_fl_version(),
    })


def OnDeInit():
    """Called when the script is unloaded."""
    _emit_event("bridge.deinitialized", {})
    print("FL Studio Producer Studio Controller deinitialized")


def OnMidiMsg(event):
    """Handle incoming MIDI trigger note 127."""
    if event.midiId == 0x90 and event.data1 == TRIGGER_NOTE and event.data2 > 0:
        _drain_queue()
        execute_pending_command()
        event.handled = True


def OnIdle():
    """Periodically drain serialized request queue even without MIDI triggers."""
    global _last_idle_scan
    now = time.time()
    if now - _last_idle_scan < 0.025:  # ~40 Hz max scan
        return
    _last_idle_scan = now
    _drain_queue()


def OnRefresh(flags):
    """Emit state refresh events when FL Studio UI/project updates."""
    data = {"flags": flags}
    try:
        data["pattern"] = patterns.patternNumber()
    except Exception:
        pass
    try:
        sel = channels.selectedChannel(canBeNone=True, indexGlobal=True)
        if sel is not None and sel >= 0:
            data["selected_channel"] = sel
    except Exception:
        pass
    _emit_event("fl.refresh", data)


def OnProjectLoad(status):
    """Emit project.loaded event when a project finishes loading."""
    _emit_event("project.loaded", {
        "status": status,
        "title": _get_project_title(),
        "tempo": _get_tempo(),
    })


def OnUpdateMeters():
    """Emit throttled mixer peak meter snapshots (~100ms)."""
    global _last_meter_emit
    now = time.time()
    if now - _last_meter_emit < 0.12:
        return
    _last_meter_emit = now
    try:
        if transport.isPlaying() != 1:
            return
        count = min(mixer.trackCount(), 32)
        peaks = []
        for i in range(count):
            peak = mixer.getTrackPeaks(i, 2)  # LR max
            if peak > 0.001 or i == 0:
                peaks.append({"track": i, "peak": round(float(peak), 4)})
        if peaks:
            _emit_event("mixer.meters", {"peaks": peaks})
    except Exception:
        pass


# =============================================================================
# Queue & Legacy Command Execution
# =============================================================================


def _drain_queue():
    """Process all queued request files in FIFO order."""
    if not QUEUE_DIR.exists():
        return
    try:
        req_files = sorted(
            (p for p in QUEUE_DIR.iterdir() if p.suffix == ".json" and not p.name.endswith(".tmp")),
            key=lambda p: p.stat().st_mtime,
        )
    except Exception:
        return

    for req_path in req_files[:8]:  # Cap per idle tick to keep UI snappy
        request_id = req_path.stem
        response = {"request_id": request_id, "success": False, "error": None, "timestamp": time.time()}
        try:
            command_text = req_path.read_text(encoding="utf-8")
            command = json.loads(command_text)
            request_id = str(command.get("request_id") or request_id)
            response["request_id"] = request_id
            action = command.get("action", "")
            params = command.get("params", {}) or {}
            result = dispatch_command(action, params)
            if "error" in result and len(result) == 1:
                response = {
                    "request_id": request_id,
                    "success": False,
                    "error": result["error"],
                    "timestamp": time.time(),
                }
            else:
                response = {
                    "request_id": request_id,
                    "success": True,
                    "timestamp": time.time(),
                    **result,
                }
        except json.JSONDecodeError as e:
            response["error"] = f"Invalid JSON in command file: {e}"
        except Exception as e:
            response["error"] = f"Error executing command: {e}"

        # Write response atomically then remove request file
        resp_path = RESPONSES_DIR / f"{request_id}.json"
        _atomic_write_json(resp_path, response)
        try:
            req_path.unlink()
        except Exception:
            pass


def execute_pending_command():
    """Legacy single-file command execution (backward compatible)."""
    if not COMMAND_FILE.exists():
        return

    response = {"success": False, "error": None}
    try:
        command_text = COMMAND_FILE.read_text(encoding="utf-8")
        command = json.loads(command_text)
        request_id = command.get("request_id")
        action = command.get("action", "")
        params = command.get("params", {}) or {}
        result = dispatch_command(action, params)
        response = {"success": "error" not in result or len(result) > 1, **result}
        if request_id:
            response["request_id"] = request_id
    except json.JSONDecodeError as e:
        response["error"] = f"Invalid JSON in command file: {e}"
    except Exception as e:
        response["error"] = f"Error executing command: {e}"

    _atomic_write_json(RESPONSE_FILE, response)


# =============================================================================
# Helpers
# =============================================================================


def _get_fl_version() -> str:
    try:
        if general is not None and hasattr(general, "getVersion"):
            return str(general.getVersion())
    except Exception:
        pass
    return "unknown"


def _get_project_title() -> str:
    try:
        if general is not None and hasattr(general, "getProjectTitle"):
            return str(general.getProjectTitle())
    except Exception:
        pass
    return "Untitled Project"


def _get_tempo() -> float:
    try:
        return round(mixer.getCurrentTempo() / 1000.0, 3)
    except Exception:
        return 120.0


# =============================================================================
# Command Dispatcher
# =============================================================================


HANDLERS = {}


def _reg(action: str):
    def decorator(fn):
        HANDLERS[action] = fn
        return fn
    return decorator


def dispatch_command(action: str, params: dict) -> dict:
    handler = HANDLERS.get(action)
    if handler is None:
        return {"error": f"Unknown action: {action}"}
    return handler(params)


# --- System & Batch ---

@_reg("system.ping")
def _handle_ping(params: dict) -> dict:
    return {
        "pong": True,
        "protocol_version": PROTOCOL_VERSION,
        "fl_version": _get_fl_version(),
        "project_title": _get_project_title(),
        "tempo": _get_tempo(),
        "echo": params.get("echo"),
        "timestamp": time.time(),
    }


@_reg("system.getCapabilities")
def _handle_capabilities(_params: dict) -> dict:
    return {
        "protocol_version": PROTOCOL_VERSION,
        "fl_version": _get_fl_version(),
        "project_title": _get_project_title(),
        "mode": "live",
        "supports_queue": True,
        "supports_batch": True,
        "supports_events": True,
        "supports_step_params": hasattr(channels, "getStepParam") and hasattr(channels, "setStepParam"),
        "supports_pattern_clone": hasattr(patterns, "clonePattern"),
        "supports_pattern_select": hasattr(patterns, "jumpToPattern"),
        "supports_pattern_length": hasattr(patterns, "getPatternLength"),
        "supports_mixer_routing": hasattr(mixer, "getRouteSendActive"),
        "supports_peak_meters": hasattr(mixer, "getTrackPeaks"),
        "supports_plugin_loading": False,
        "supports_playlist_clip_editing": False,
        "supports_stem_rendering": False,
        "supports_live_audio_buffers": False,
        "actions": sorted(HANDLERS.keys()),
    }


@_reg("batch.execute")
def _handle_batch(params: dict) -> dict:
    commands = params.get("commands", [])
    stop_on_error = bool(params.get("stop_on_error", False))
    results = []
    errors = 0
    for idx, item in enumerate(commands):
        act = item.get("action", "")
        p = item.get("params", {}) or {}
        try:
            res = dispatch_command(act, p)
            ok = not ("error" in res and len(res) == 1)
            if not ok:
                errors += 1
            results.append({"index": idx, "action": act, "success": ok, "result": res})
            if not ok and stop_on_error:
                break
        except Exception as e:
            errors += 1
            results.append({"index": idx, "action": act, "success": False, "error": str(e)})
            if stop_on_error:
                break
    return {"executed": len(results), "errors": errors, "results": results}


# --- Transport Handlers ---

@_reg("transport.start")
def _transport_start(_params: dict) -> dict:
    transport.start()
    is_playing = transport.isPlaying() == 1
    _emit_event("transport.changed", {"is_playing": is_playing})
    return {"is_playing": is_playing}


@_reg("transport.stop")
def _transport_stop(_params: dict) -> dict:
    transport.stop()
    _emit_event("transport.changed", {"is_playing": False, "stopped": True})
    return {"stopped": True}


@_reg("transport.record")
def _transport_record(_params: dict) -> dict:
    transport.record()
    is_rec = transport.isRecording() == 1
    _emit_event("transport.changed", {"is_recording": is_rec})
    return {"is_recording": is_rec}


@_reg("transport.getStatus")
def _transport_get_status(_params: dict) -> dict:
    loop_mode = transport.getLoopMode()
    return {
        "is_playing": transport.isPlaying() == 1,
        "is_recording": transport.isRecording() == 1,
        "position": transport.getSongPosHint(),
        "loop_mode": "song" if loop_mode == 1 else "pattern",
        "tempo": _get_tempo(),
    }


@_reg("transport.setPosition")
def _transport_set_position(params: dict) -> dict:
    position = params.get("position", 0)
    mode = params.get("mode", 2)
    transport.setSongPos(position, mode)
    return {"position": transport.getSongPosHint()}


@_reg("transport.getLength")
def _transport_get_length(_params: dict) -> dict:
    return {
        "ticks": transport.getSongLength(3),
        "seconds": transport.getSongLength(2),
        "milliseconds": transport.getSongLength(1),
    }


@_reg("transport.setLoopMode")
def _transport_set_loop_mode(params: dict) -> dict:
    mode = params.get("mode", "pattern")
    current_mode = transport.getLoopMode()
    target_mode = 1 if mode.lower() == "song" else 0
    if current_mode != target_mode:
        transport.setLoopMode()
    _emit_event("transport.changed", {"loop_mode": mode})
    return {"mode": mode}


@_reg("transport.setPlaybackSpeed")
def _transport_set_playback_speed(params: dict) -> dict:
    speed = params.get("speed", 1.0)
    transport.setPlaybackSpeed(speed)
    return {"speed": speed}


# --- Mixer Handlers ---

@_reg("mixer.getTrackCount")
def _mixer_get_track_count(_params: dict) -> dict:
    return {"count": mixer.trackCount()}


@_reg("mixer.getTrackInfo")
def _mixer_get_track_info(params: dict) -> dict:
    track = int(params.get("track", 0))
    return {
        "index": track,
        "name": mixer.getTrackName(track),
        "volume": mixer.getTrackVolume(track),
        "volume_db": mixer.getTrackVolume(track, 1),
        "pan": mixer.getTrackPan(track),
        "stereo_separation": mixer.getTrackStereoSep(track),
        "is_muted": mixer.isTrackMuted(track) == 1,
        "is_solo": mixer.isTrackSolo(track) == 1,
        "is_armed": mixer.isTrackArmed(track) == 1,
        "color": _hex(mixer.getTrackColor(track)),
    }


@_reg("mixer.getAllTracks")
def _mixer_get_all_tracks(params: dict) -> dict:
    include_empty = bool(params.get("include_empty", False))
    tracks = []
    track_count = mixer.trackCount()
    for i in range(track_count):
        name = mixer.getTrackName(i)
        if not include_empty and (not name or name.startswith("Insert ")):
            if i != 0:
                continue
        tracks.append({
            "index": i,
            "name": name if name else ("Master" if i == 0 else f"Insert {i}"),
            "volume": mixer.getTrackVolume(i),
            "volume_db": mixer.getTrackVolume(i, 1),
            "pan": mixer.getTrackPan(i),
            "stereo_separation": mixer.getTrackStereoSep(i),
            "is_muted": mixer.isTrackMuted(i) == 1,
            "is_solo": mixer.isTrackSolo(i) == 1,
            "is_armed": mixer.isTrackArmed(i) == 1,
            "color": _hex(mixer.getTrackColor(i)),
        })
    return {"tracks": tracks}


@_reg("mixer.setTrackVolume")
def _mixer_set_track_volume(params: dict) -> dict:
    track = int(params.get("track", 0))
    volume = float(params.get("volume", 0.8))
    mixer.setTrackVolume(track, volume)
    _emit_event("mixer.changed", {"track": track, "field": "volume"})
    return {
        "volume": mixer.getTrackVolume(track),
        "volume_db": mixer.getTrackVolume(track, 1),
    }


@_reg("mixer.setTrackPan")
def _mixer_set_track_pan(params: dict) -> dict:
    track = int(params.get("track", 0))
    pan = float(params.get("pan", 0.0))
    mixer.setTrackPan(track, pan)
    _emit_event("mixer.changed", {"track": track, "field": "pan"})
    return {"pan": mixer.getTrackPan(track)}


@_reg("mixer.muteTrack")
def _mixer_mute_track(params: dict) -> dict:
    track = int(params.get("track", 0))
    muted = params.get("muted")
    if muted is None:
        mixer.muteTrack(track, -1)
    else:
        mixer.muteTrack(track, 1 if muted else 0)
    is_muted = mixer.isTrackMuted(track) == 1
    _emit_event("mixer.changed", {"track": track, "field": "muted", "value": is_muted})
    return {"is_muted": is_muted, "track_name": mixer.getTrackName(track)}


@_reg("mixer.soloTrack")
def _mixer_solo_track(params: dict) -> dict:
    track = int(params.get("track", 0))
    solo = params.get("solo")
    mode = int(params.get("mode", 3))
    if solo is None:
        mixer.soloTrack(track, -1, mode)
    else:
        mixer.soloTrack(track, 1 if solo else 0, mode)
    is_solo = mixer.isTrackSolo(track) == 1
    _emit_event("mixer.changed", {"track": track, "field": "solo", "value": is_solo})
    return {"is_solo": is_solo, "track_name": mixer.getTrackName(track)}


@_reg("mixer.armTrack")
def _mixer_arm_track(params: dict) -> dict:
    track = int(params.get("track", 0))
    mixer.armTrack(track)
    return {"is_armed": mixer.isTrackArmed(track) == 1, "track_name": mixer.getTrackName(track)}


@_reg("mixer.setTrackName")
def _mixer_set_track_name(params: dict) -> dict:
    track = int(params.get("track", 0))
    name = str(params.get("name", ""))
    mixer.setTrackName(track, name)
    return {"name": name}


@_reg("mixer.setTrackColor")
def _mixer_set_track_color(params: dict) -> dict:
    track = int(params.get("track", 0))
    r = int(params.get("r", 0))
    g = int(params.get("g", 0))
    b = int(params.get("b", 0))
    mixer.setTrackColor(track, (r << 16) | (g << 8) | b)
    return {"color": f"RGB({r}, {g}, {b})"}


@_reg("mixer.setStereoSep")
def _mixer_set_stereo_sep(params: dict) -> dict:
    track = int(params.get("track", 0))
    separation = float(params.get("separation", 0.0))
    mixer.setTrackStereoSep(track, separation)
    return {"separation": separation}


@_reg("mixer.getRouting")
def _mixer_get_routing(params: dict) -> dict:
    max_tracks = int(params.get("max_tracks", min(mixer.trackCount(), 32)))
    edges = []
    if hasattr(mixer, "getRouteSendActive"):
        for src in range(min(max_tracks, mixer.trackCount())):
            for dst in range(min(max_tracks, mixer.trackCount())):
                if src == dst:
                    continue
                try:
                    if mixer.getRouteSendActive(src, dst) == 1:
                        level = 1.0
                        if hasattr(mixer, "getRouteSendValue"):
                            level = float(mixer.getRouteSendValue(src, dst))
                        edges.append({"source": src, "dest": dst, "level": round(level, 4), "active": True})
                except Exception:
                    continue
    return {"edges": edges}


@_reg("mixer.setRouting")
def _mixer_set_routing(params: dict) -> dict:
    src = int(params.get("source", 1))
    dst = int(params.get("dest", 0))
    active = bool(params.get("active", True))
    level = params.get("level")
    if not hasattr(mixer, "setRouteTo"):
        return {"error": "mixer.setRouteTo not available in this FL Studio version"}
    mixer.setRouteTo(src, dst, 1 if active else 0)
    if level is not None and hasattr(mixer, "setRouteSendValue"):
        try:
            mixer.setRouteSendValue(src, dst, float(level))
        except Exception:
            pass
    _emit_event("mixer.changed", {"track": src, "field": "routing", "dest": dst, "active": active})
    return {"source": src, "dest": dst, "active": active, "level": level if level is not None else 1.0}


@_reg("mixer.getPeakMeters")
def _mixer_get_peak_meters(params: dict) -> dict:
    tracks = params.get("tracks")
    if tracks is None:
        tracks = list(range(min(mixer.trackCount(), 32)))
    meters = []
    for t in tracks:
        try:
            left = float(mixer.getTrackPeaks(int(t), 0))
            right = float(mixer.getTrackPeaks(int(t), 1))
            lr = float(mixer.getTrackPeaks(int(t), 2))
            meters.append({"track": int(t), "left": round(left, 4), "right": round(right, 4), "peak": round(lr, 4)})
        except Exception:
            continue
    return {"meters": meters}


@_reg("mixer.getPluginSlots")
def _mixer_get_plugin_slots(params: dict) -> dict:
    track = int(params.get("track", 0))
    slots = []
    for slot in range(10):
        try:
            valid = plugins.isValid(track, slot, True) == 1
            if valid:
                slots.append({
                    "slot": slot,
                    "valid": True,
                    "name": plugins.getPluginName(track, slot, False, True),
                    "param_count": plugins.getParamCount(track, slot, True),
                })
        except Exception:
            continue
    return {"track": track, "slots": slots}


# --- Pattern & Playlist Handlers ---

@_reg("patterns.getAll")
def _patterns_get_all(_params: dict) -> dict:
    current = patterns.patternNumber() if hasattr(patterns, "patternNumber") else 1
    out = []
    for i in range(1, patterns.patternCount() + 1):
        entry = {
            "index": i,
            "name": patterns.getPatternName(i),
            "color": _hex(patterns.getPatternColor(i)),
            "is_current": i == current,
        }
        if hasattr(patterns, "getPatternLength"):
            try:
                entry["length_steps"] = patterns.getPatternLength(i)
            except Exception:
                pass
        out.append(entry)
    return {"patterns": out, "current": current}


@_reg("patterns.set")
def _patterns_set(params: dict) -> dict:
    idx = int(params["index"])
    patterns.setPatternName(idx, str(params["name"]))
    patterns.setPatternColor(idx, _rgb(params))
    _emit_event("pattern.changed", {"index": idx, "name": params["name"]})
    return {"index": idx, "name": params["name"]}


@_reg("patterns.clone")
def _patterns_clone(params: dict) -> dict:
    idx = int(params.get("index", patterns.patternNumber()))
    if not hasattr(patterns, "clonePattern"):
        return {"error": "patterns.clonePattern not available in this FL Studio version"}
    patterns.jumpToPattern(idx)
    patterns.clonePattern(idx)
    new_idx = patterns.patternNumber()
    new_name = params.get("name")
    if new_name:
        patterns.setPatternName(new_idx, str(new_name))
    _emit_event("pattern.changed", {"action": "clone", "source": idx, "index": new_idx})
    return {"source_index": idx, "new_index": new_idx, "name": patterns.getPatternName(new_idx)}


@_reg("patterns.select")
def _patterns_select(params: dict) -> dict:
    idx = int(params.get("index", 1))
    patterns.jumpToPattern(idx)
    cur = patterns.patternNumber()
    _emit_event("pattern.changed", {"action": "select", "index": cur})
    return {"index": cur, "name": patterns.getPatternName(cur)}


@_reg("patterns.getCurrent")
def _patterns_get_current(_params: dict) -> dict:
    cur = patterns.patternNumber()
    return {
        "index": cur,
        "name": patterns.getPatternName(cur),
        "color": _hex(patterns.getPatternColor(cur)),
        "length_steps": patterns.getPatternLength(cur) if hasattr(patterns, "getPatternLength") else 16,
    }


@_reg("patterns.getLength")
def _patterns_get_length(params: dict) -> dict:
    idx = int(params.get("index", patterns.patternNumber()))
    length = patterns.getPatternLength(idx) if hasattr(patterns, "getPatternLength") else 16
    return {"index": idx, "length_steps": length}


@_reg("playlist.getTracks")
def _playlist_get_tracks(_params: dict) -> dict:
    return {"tracks": [
        {"index": i, "name": playlist.getTrackName(i), "color": _hex(playlist.getTrackColor(i))}
        for i in range(1, playlist.trackCount() + 1)
        if playlist.getTrackName(i) != f"Track {i}"
    ]}


@_reg("playlist.setTrack")
def _playlist_set_track(params: dict) -> dict:
    idx = int(params["index"])
    playlist.setTrackName(idx, str(params["name"]))
    playlist.setTrackColor(idx, _rgb(params))
    return {"index": idx, "name": params["name"]}


# --- Channel Handlers ---

@_reg("channels.getCount")
def _channels_get_count(params: dict) -> dict:
    global_count = bool(params.get("global_count", True))
    return {"count": channels.channelCount(global_count)}


@_reg("channels.getInfo")
def _channels_get_info(params: dict) -> dict:
    index = int(params.get("index", 0))
    use_global = bool(params.get("use_global", True))
    return {
        "index": index,
        "name": channels.getChannelName(index, use_global),
        "color": _hex(channels.getChannelColor(index, use_global)),
        "volume": channels.getChannelVolume(index, False, use_global),
        "pan": channels.getChannelPan(index, use_global),
        "pitch": channels.getChannelPitch(index, useGlobalIndex=use_global),
        "is_muted": channels.isChannelMuted(index, use_global) == 1,
        "is_solo": channels.isChannelSolo(index, use_global) == 1,
        "is_selected": channels.isChannelSelected(index, use_global) == 1,
        "target_fx_track": channels.getTargetFxTrack(index, use_global),
    }


@_reg("channels.getAll")
def _channels_get_all(_params: dict) -> dict:
    out = []
    count = channels.channelCount(True)
    for i in range(count):
        out.append({
            "index": i,
            "name": channels.getChannelName(i, True),
            "color": _hex(channels.getChannelColor(i, True)),
            "volume": channels.getChannelVolume(i, False, True),
            "pan": channels.getChannelPan(i, True),
            "is_muted": channels.isChannelMuted(i, True) == 1,
            "is_solo": channels.isChannelSolo(i, True) == 1,
            "is_selected": channels.isChannelSelected(i, True) == 1,
            "target_fx_track": channels.getTargetFxTrack(i, True),
        })
    return {"channels": out}


@_reg("channels.getSelected")
def _channels_get_selected(_params: dict) -> dict:
    index = channels.selectedChannel(canBeNone=True, indexGlobal=True)
    if index is None or index < 0:
        return {"channel": None}
    return {
        "channel": {
            "index": index,
            "name": channels.getChannelName(index, True),
            "volume": channels.getChannelVolume(index, False, True),
            "pan": channels.getChannelPan(index, True),
            "is_muted": channels.isChannelMuted(index, True) == 1,
            "is_solo": channels.isChannelSolo(index, True) == 1,
        }
    }


@_reg("channels.select")
def _channels_select(params: dict) -> dict:
    index = int(params.get("index", 0))
    select = bool(params.get("select", True))
    channels.selectChannel(index, 1 if select else 0, True)
    _emit_event("channel.selected", {"index": index, "selected": select})
    return {"selected": select, "channel_name": channels.getChannelName(index, True)}


@_reg("channels.selectOne")
def _channels_select_one(params: dict) -> dict:
    index = int(params.get("index", 0))
    channels.selectOneChannel(index, True)
    _emit_event("channel.selected", {"index": index, "exclusive": True})
    return {"channel_name": channels.getChannelName(index, True)}


@_reg("channels.triggerNote")
def _channels_trigger_note(params: dict) -> dict:
    channel = int(params.get("channel", 0))
    note = int(params.get("note", 60))
    velocity = int(params.get("velocity", 100))
    midi_channel = int(params.get("midi_channel", -1))
    channels.midiNoteOn(channel, note, velocity, midi_channel)
    return {"triggered": True, "note": note, "velocity": velocity}


@_reg("channels.setVolume")
def _channels_set_volume(params: dict) -> dict:
    index = int(params.get("index", 0))
    volume = float(params.get("volume", 0.8))
    channels.setChannelVolume(index, volume, midi.PIM_None, True)
    return {
        "volume": channels.getChannelVolume(index, False, True),
        "channel_name": channels.getChannelName(index, True),
    }


@_reg("channels.setPan")
def _channels_set_pan(params: dict) -> dict:
    index = int(params.get("index", 0))
    pan = float(params.get("pan", 0.0))
    channels.setChannelPan(index, pan, midi.PIM_None, True)
    return {
        "pan": channels.getChannelPan(index, True),
        "channel_name": channels.getChannelName(index, True),
    }


@_reg("channels.mute")
def _channels_mute(params: dict) -> dict:
    index = int(params.get("index", 0))
    muted = params.get("muted")
    if muted is None:
        channels.muteChannel(index, -1, True)
    else:
        channels.muteChannel(index, 1 if muted else 0, True)
    return {
        "is_muted": channels.isChannelMuted(index, True) == 1,
        "channel_name": channels.getChannelName(index, True),
    }


@_reg("channels.solo")
def _channels_solo(params: dict) -> dict:
    index = int(params.get("index", 0))
    solo = params.get("solo")
    if solo is None:
        channels.soloChannel(index, -1, True)
    else:
        channels.soloChannel(index, 1 if solo else 0, True)
    return {
        "is_solo": channels.isChannelSolo(index, True) == 1,
        "channel_name": channels.getChannelName(index, True),
    }


@_reg("channels.setName")
def _channels_set_name(params: dict) -> dict:
    index = int(params.get("index", 0))
    name = str(params.get("name", ""))
    channels.setChannelName(index, name, True)
    return {"name": name}


@_reg("channels.setColor")
def _channels_set_color(params: dict) -> dict:
    index = int(params.get("index", 0))
    r = int(params.get("r", 0))
    g = int(params.get("g", 0))
    b = int(params.get("b", 0))
    channels.setChannelColor(index, (r << 16) | (g << 8) | b, True)
    return {"color": f"RGB({r}, {g}, {b})"}


@_reg("channels.routeToMixer")
def _channels_route_to_mixer(params: dict) -> dict:
    channel_index = int(params.get("channel_index", 0))
    mixer_track = int(params.get("mixer_track", 0))
    channels.setTargetFxTrack(channel_index, mixer_track, True)
    return {
        "channel_name": channels.getChannelName(channel_index, True),
        "mixer_track": mixer_track,
    }


# --- Step Sequencer Handlers ---

@_reg("channels.getGridBit")
def _channels_get_grid_bit(params: dict) -> dict:
    channel = int(params.get("channel", 0))
    position = int(params.get("position", 0))
    return {"value": channels.getGridBit(channel, position, True) == 1}


@_reg("channels.setGridBit")
def _channels_set_grid_bit(params: dict) -> dict:
    channel = int(params.get("channel", 0))
    position = int(params.get("position", 0))
    value = bool(params.get("value", False))
    channels.setGridBit(channel, position, 1 if value else 0, True)
    return {"value": value, "channel_name": channels.getChannelName(channel, True)}


@_reg("channels.getStepSequence")
def _channels_get_step_sequence(params: dict) -> dict:
    channel = int(params.get("channel", 0))
    steps = int(params.get("steps", 16))
    return {"sequence": [channels.getGridBit(channel, i, True) == 1 for i in range(steps)]}


@_reg("channels.setStepSequence")
def _channels_set_step_sequence(params: dict) -> dict:
    channel = int(params.get("channel", 0))
    pattern = list(params.get("pattern", []))
    for i, value in enumerate(pattern):
        channels.setGridBit(channel, i, 1 if value else 0, True)
    return {
        "active_steps": sum(1 for v in pattern if v),
        "total_steps": len(pattern),
        "channel_name": channels.getChannelName(channel, True),
    }


@_reg("channels.getStepParam")
def _channels_get_step_param(params: dict) -> dict:
    if not hasattr(channels, "getStepParam"):
        return {"error": "channels.getStepParam not available in this FL Studio version"}
    channel = int(params.get("channel", 0))
    step = int(params.get("step", 0))
    param_name = str(params.get("param", "velocity"))
    param_idx = STEP_PARAM_MAP.get(param_name, 1)
    # getCurrentStepParam(index, step, param)
    val = channels.getCurrentStepParam(channel, step, param_idx) if hasattr(channels, "getCurrentStepParam") else channels.getStepParam(step, param_idx, 0, 0)
    return {"channel": channel, "step": step, "param": param_name, "value": val}


@_reg("channels.setStepParam")
def _channels_set_step_param(params: dict) -> dict:
    if not hasattr(channels, "setStepParameterByIndex"):
        return {"error": "channels.setStepParameterByIndex not available in this FL Studio version"}
    channel = int(params.get("channel", 0))
    step = int(params.get("step", 0))
    param_name = str(params.get("param", "velocity"))
    value = int(params.get("value", 100))
    pat = int(params.get("pattern", patterns.patternNumber()))
    param_idx = STEP_PARAM_MAP.get(param_name, 1)
    channels.setStepParameterByIndex(channel, pat, step, param_idx, value, True)
    return {"channel": channel, "step": step, "param": param_name, "value": value}


@_reg("channels.getFullStepGrid")
def _channels_get_full_step_grid(params: dict) -> dict:
    steps = int(params.get("steps", 16))
    count = channels.channelCount(True)
    grid = []
    for ch in range(count):
        seq = [channels.getGridBit(ch, s, True) == 1 for s in range(steps)]
        grid.append({"channel": ch, "name": channels.getChannelName(ch, True), "steps": seq})
    return {"steps": steps, "grid": grid}


# --- Plugin Handlers ---

@_reg("plugins.isValid")
def _plugins_is_valid(params: dict) -> dict:
    index = int(params.get("index", 0))
    slot_index = int(params.get("slot_index", -1))
    use_global = bool(params.get("use_global", True))
    valid = plugins.isValid(index, slot_index, True if slot_index >= 0 else use_global)
    return {"valid": valid == 1}


@_reg("plugins.getName")
def _plugins_get_name(params: dict) -> dict:
    index = int(params.get("index", 0))
    slot_index = int(params.get("slot_index", -1))
    use_global = bool(params.get("use_global", True))
    name = plugins.getPluginName(index, slot_index, False, True if slot_index >= 0 else use_global)
    return {"name": name}


@_reg("plugins.getParamCount")
def _plugins_get_param_count(params: dict) -> dict:
    index = int(params.get("index", 0))
    slot_index = int(params.get("slot_index", -1))
    use_global = bool(params.get("use_global", True))
    count = plugins.getParamCount(index, slot_index, True if slot_index >= 0 else use_global)
    return {"count": count}


@_reg("plugins.getParams")
def _plugins_get_params(params: dict) -> dict:
    index = int(params.get("index", 0))
    slot_index = int(params.get("slot_index", -1))
    use_global = bool(params.get("use_global", True))
    max_params = int(params.get("max_params", 50))
    ug = True if slot_index >= 0 else use_global
    param_count = plugins.getParamCount(index, slot_index, ug)
    out = []
    for i in range(min(param_count, max_params)):
        try:
            out.append({
                "index": i,
                "name": plugins.getParamName(i, index, slot_index, ug),
                "value": plugins.getParamValue(i, index, slot_index, ug),
                "value_string": plugins.getParamValueString(i, index, slot_index, ug),
            })
        except Exception:
            continue
    return {"params": out, "total_count": param_count}


@_reg("plugins.getParamValue")
def _plugins_get_param_value(params: dict) -> dict:
    param_index = int(params.get("param_index", 0))
    plugin_index = int(params.get("plugin_index", 0))
    slot_index = int(params.get("slot_index", -1))
    use_global = bool(params.get("use_global", True))
    ug = True if slot_index >= 0 else use_global
    return {
        "index": param_index,
        "name": plugins.getParamName(param_index, plugin_index, slot_index, ug),
        "value": plugins.getParamValue(param_index, plugin_index, slot_index, ug),
        "value_string": plugins.getParamValueString(param_index, plugin_index, slot_index, ug),
    }


@_reg("plugins.setParamValue")
def _plugins_set_param_value(params: dict) -> dict:
    param_index = int(params.get("param_index", 0))
    value = float(params.get("value", 0.0))
    plugin_index = int(params.get("plugin_index", 0))
    slot_index = int(params.get("slot_index", -1))
    use_global = bool(params.get("use_global", True))
    ug = True if slot_index >= 0 else use_global
    name = plugins.getParamName(param_index, plugin_index, slot_index, ug)
    plugins.setParamValue(value, param_index, plugin_index, slot_index, midi.PIM_None, ug)
    _emit_event("plugin.changed", {"plugin_index": plugin_index, "slot_index": slot_index, "param_index": param_index})
    return {
        "name": name,
        "value": plugins.getParamValue(param_index, plugin_index, slot_index, ug),
        "value_string": plugins.getParamValueString(param_index, plugin_index, slot_index, ug),
    }


@_reg("plugins.getPresetCount")
def _plugins_get_preset_count(params: dict) -> dict:
    index = int(params.get("index", 0))
    slot_index = int(params.get("slot_index", -1))
    use_global = bool(params.get("use_global", True))
    return {"count": plugins.getPresetCount(index, slot_index, True if slot_index >= 0 else use_global)}


@_reg("plugins.nextPreset")
def _plugins_next_preset(params: dict) -> dict:
    index = int(params.get("index", 0))
    slot_index = int(params.get("slot_index", -1))
    use_global = bool(params.get("use_global", True))
    ug = True if slot_index >= 0 else use_global
    name = plugins.getPluginName(index, slot_index, False, ug)
    plugins.nextPreset(index, slot_index, ug)
    return {"plugin_name": name}


@_reg("plugins.prevPreset")
def _plugins_prev_preset(params: dict) -> dict:
    index = int(params.get("index", 0))
    slot_index = int(params.get("slot_index", -1))
    use_global = bool(params.get("use_global", True))
    ug = True if slot_index >= 0 else use_global
    name = plugins.getPluginName(index, slot_index, False, ug)
    plugins.prevPreset(index, slot_index, ug)
    return {"plugin_name": name}


@_reg("plugins.getColor")
def _plugins_get_color(params: dict) -> dict:
    index = int(params.get("index", 0))
    slot_index = int(params.get("slot_index", -1))
    use_global = bool(params.get("use_global", True))
    ug = True if slot_index >= 0 else use_global
    color = plugins.getColor(index, slot_index, midi.GC_BackgroundColor, useGlobalIndex=ug)
    return {"color": _hex(color)}
