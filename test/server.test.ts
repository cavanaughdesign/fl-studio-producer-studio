import assert from 'node:assert/strict';
import test from 'node:test';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { createStudioServer } from '../server/server/create-server.js';
import { createStudioRuntime } from '../server/server/runtime.js';

const LEGACY_61_TOOLS = [
  // Connection (2)
  'fl_connect', 'fl_connection_status',
  // Transport (8)
  'fl_play', 'fl_stop', 'fl_record', 'fl_get_transport_status',
  'fl_set_song_position', 'fl_get_song_length', 'fl_set_loop_mode', 'fl_set_playback_speed',
  // Mixer (11)
  'fl_get_mixer_track_count', 'fl_get_mixer_track_info', 'fl_get_all_mixer_tracks',
  'fl_set_track_volume', 'fl_set_track_pan', 'fl_mute_track', 'fl_solo_track',
  'fl_arm_track', 'fl_set_track_name', 'fl_set_track_color', 'fl_set_stereo_separation',
  // Channels (18)
  'fl_get_channel_count', 'fl_get_channel_info', 'fl_get_all_channels', 'fl_get_selected_channel',
  'fl_select_channel', 'fl_select_one_channel', 'fl_trigger_note', 'fl_set_channel_volume',
  'fl_set_channel_pan', 'fl_mute_channel', 'fl_solo_channel', 'fl_set_channel_name',
  'fl_set_channel_color', 'fl_route_channel_to_mixer', 'fl_get_grid_bit', 'fl_set_grid_bit',
  'fl_get_step_sequence', 'fl_set_step_sequence',
  // Plugins (10)
  'fl_is_plugin_valid', 'fl_get_plugin_name', 'fl_get_plugin_param_count', 'fl_get_plugin_params',
  'fl_get_plugin_param_value', 'fl_set_plugin_param_value', 'fl_get_preset_count',
  'fl_next_preset', 'fl_prev_preset', 'fl_get_plugin_color',
  // Piano Roll (8)
  'fl_send_notes', 'fl_send_chord', 'fl_delete_notes', 'fl_clear_piano_roll',
  'fl_get_piano_roll_state', 'fl_clear_request_queue', 'fl_trigger_script', 'fl_get_piano_roll_info',
  // Arrangement / Patterns (4)
  'fl_get_patterns', 'fl_set_pattern', 'fl_get_playlist_tracks', 'fl_set_playlist_track',
];

test('modern 2026-07-28 client lists all 61 legacy tools + studio tools, resources, UI resource, and prompts', async () => {
  const runtime = await createStudioRuntime({ dbPath: ':memory:', bridgeMode: 'simulator', enableStandaloneUi: false });
  const handler = createMcpHandler(() => createStudioServer(runtime.ctx), { legacy: 'stateless' });
  const transport = new StreamableHTTPClientTransport(new URL('http://test.local/mcp'), {
    fetch: (url, init) => handler.fetch(new Request(url, init)),
  });
  const client = new Client(
    { name: 'fl-test-modern', version: '2.0.0' },
    { versionNegotiation: { mode: { pin: '2026-07-28' } } }
  );

  await client.connect(transport);
  try {
    assert.equal(client.getProtocolEra(), 'modern');

    const listed = await client.listTools();
    const names = new Set(listed.tools.map((t) => t.name));

    for (const legacy of LEGACY_61_TOOLS) {
      assert.ok(names.has(legacy), `Missing legacy tool: ${legacy}`);
    }

    // Spot-check new MCP App entrypoints & studio tools
    for (const t of ['open_producer_studio', 'open_pattern_lab', 'open_piano_roll', 'fl_plan_change', 'fl_analyze_audio', 'fl_guided_compose', 'app_get_state']) {
      assert.ok(names.has(t), `Missing new tool: ${t}`);
    }

    // Verify tool execution & structured output
    const tr = await client.callTool({ name: 'fl_get_transport_status', arguments: {} });
    assert.equal(tr.isError, undefined);
    assert.equal((tr.structuredContent as { tempo: number }).tempo, 128);

    const caps = await client.callTool({ name: 'fl_get_capabilities', arguments: {} });
    assert.equal((caps.structuredContent as { mode: string }).mode, 'simulator');
    assert.equal((caps.structuredContent as { live_connected: boolean }).live_connected, false);

    // Schema rejection on invalid input
    const bad = await client.callTool({ name: 'fl_set_playback_speed', arguments: { speed: 99 } });
    assert.equal(bad.isError, true);

    // Verify MCP App UI resource MIME and non-empty HTML
    const uiRes = await client.readResource({ uri: 'ui://fl-studio-producer-studio/app.html' });
    assert.equal(uiRes.contents[0]?.mimeType, 'text/html;profile=mcp-app');
    assert.ok('text' in uiRes.contents[0] && uiRes.contents[0].text.includes('<!doctype html>'));

    // Verify core dynamic resources
    for (const uri of [
      'fl://status', 'fl://project', 'fl://project/summary', 'fl://project/history',
      'fl://transport', 'fl://channels', 'fl://mixer', 'fl://mixer/routing',
      'fl://patterns', 'fl://piano-roll/current', 'fl://samples/library',
      'fl://analysis/mix', 'fl://snapshots', 'fl://capabilities',
    ]) {
      const r = await client.readResource({ uri });
      assert.ok(r.contents.length > 0, `Empty resource: ${uri}`);
    }

    // Verify resource templates
    const tr0 = await client.readResource({ uri: 'fl://mixer/tracks/0' });
    assert.ok('text' in tr0.contents[0] && tr0.contents[0].text.includes('Master'));
    const pat1 = await client.readResource({ uri: 'fl://patterns/1' });
    assert.ok('text' in pat1.contents[0] && pat1.contents[0].text.includes('Main Groove A'));

    // Verify prompts
    const prompts = await client.listPrompts();
    assert.ok(prompts.prompts.length >= 6);
    const p = await client.getPrompt({ name: 'drum-variation-workshop', arguments: { style: 'house', locked_instruments: 'Kick 909' } });
    assert.ok(p.messages.length > 0);
  } finally {
    await client.close();
    await handler.close();
    await runtime.close();
  }
});

test('legacy 2025-11-25 client falls back seamlessly via auto negotiation', async () => {
  const runtime = await createStudioRuntime({ dbPath: ':memory:', bridgeMode: 'simulator', enableStandaloneUi: false });
  const handler = createMcpHandler(() => createStudioServer(runtime.ctx), { legacy: 'stateless' });
  const transport = new StreamableHTTPClientTransport(new URL('http://test.local/mcp'), {
    fetch: (url, init) => handler.fetch(new Request(url, init)),
  });
  const client = new Client(
    { name: 'fl-test-legacy', version: '1.0.0' },
    { versionNegotiation: { mode: 'legacy' } }
  );

  await client.connect(transport);
  try {
    assert.equal(client.getProtocolEra(), 'legacy');
    const res = await client.callTool({ name: 'fl_get_channel_count', arguments: {} });
    assert.equal((res.structuredContent as { count: number }).count, 8);
  } finally {
    await client.close();
    await handler.close();
    await runtime.close();
  }
});
