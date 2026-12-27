import { McpServer } from '@modelcontextprotocol/server';
import type { StudioContext } from './context.js';
import { registerPrompts } from './prompts.js';
import { registerResources } from './resources.js';
import { registerAppInternalTools } from './tools/app-internal.js';
import { registerArrangementTools } from './tools/arrangement.js';
import { registerAudioTools } from './tools/audio.js';
import { registerChannelTools } from './tools/channels.js';
import { registerConnectionTools } from './tools/connection.js';
import { registerJobsAndElicitationTools } from './tools/jobs.js';
import { registerMixerTools } from './tools/mixer.js';
import { registerPianoRollTools } from './tools/piano-roll.js';
import { registerPluginTools } from './tools/plugins.js';
import { registerSpatialTools } from './tools/spatial.js';
import { registerStudioTools } from './tools/studio.js';
import { registerTransportTools } from './tools/transport.js';

export const SERVER_NAME = 'fl-studio-producer-studio';
export const SERVER_VERSION = '2.0.0';

export function createStudioServer(ctx: StudioContext): McpServer {
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    {
      extensions: [ctx.skillsCatalog, ctx.tasksExtension, ctx.eventsExtension],
      instructions: `FL Studio Producer Studio (MCP v2) — AI-assisted music production companion for FL Studio.

Workspaces (open via MCP App tools):
- open_producer_studio (side pane / global fullscreen studio)
- open_pattern_lab, open_piano_roll, open_mixer, open_sound_design, open_arrangement, open_spatial_renderer, open_sample_browser

Core workflows:
- Non-destructive editing: Inspect -> Plan (fl_plan_change) -> Preview -> Approve -> Apply -> Verify (with snapshots & rollback).
- Respect locked channels/tracks/regions (fl_set_lock / fl_list_locks).
- Always check fl_get_capabilities or fl://capabilities to know whether connected to Live FL Studio or Simulator mode.
- Piano Roll edits use request_id + state_hash verification.
- Load specialized production skills on demand via Skills over MCP (music-theory, drum-programming, melody-composition, bass-design, sound-design, mix-engineer, mastering-assistant, arrangement, vocal-production, project-organization, plugin-specialist, fl-studio-expert, spatial-audio, gemini-audio-intelligence).
- Audio limits: FL Studio scripting cannot load new VST/AU plugins or edit Playlist clips directly; live audio buffer capture requires an optional VST3 companion.`,
    }
  );

  // Register resources & MCP App UI resource
  registerResources(server, ctx);

  // Register prompts with argument completion
  registerPrompts(server, ctx);

  // Register all 61 legacy tools + expanded v2 tools
  registerConnectionTools(server, ctx);
  registerTransportTools(server, ctx);
  registerMixerTools(server, ctx);
  registerChannelTools(server, ctx);
  registerPluginTools(server, ctx);
  registerPianoRollTools(server, ctx);
  registerArrangementTools(server, ctx);

  // Register MCP App entrypoints, non-destructive planner, intelligence, audio, jobs/elicitation & app-only tools
  registerStudioTools(server, ctx);
  registerSpatialTools(server, ctx);
  registerAudioTools(server, ctx);
  registerJobsAndElicitationTools(server, ctx);
  registerAppInternalTools(server, ctx);

  return server;
}
