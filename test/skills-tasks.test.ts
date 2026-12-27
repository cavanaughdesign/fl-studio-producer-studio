import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { SkillsClient } from '@modelcontextprotocol/client/ext/skills';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { createStudioServer } from '../server/server/create-server.js';
import { createStudioRuntime } from '../server/server/runtime.js';

test('Skills over MCP serves all 14 production skills and supporting files with verified integrity', async () => {
  const runtime = await createStudioRuntime({ dbPath: ':memory:', bridgeMode: 'simulator', enableStandaloneUi: false });
  const handler = createMcpHandler(() => createStudioServer(runtime.ctx), { legacy: 'stateless' });
  const transport = new StreamableHTTPClientTransport(new URL('http://test.local/mcp'), {
    fetch: (url, init) => handler.fetch(new Request(url, init)),
  });
  const client = new Client(
    { name: 'skills-test', version: '2.0.0' },
    { versionNegotiation: { mode: { pin: '2026-07-28' } } }
  );
  await client.connect(transport);
  try {
    const skillsClient = new SkillsClient(client);
    assert.equal(skillsClient.supported, true);
    const list = await skillsClient.list();
    assert.equal(list.skills.length, 14, `Expected 14 skills, got ${list.skills.length}`);
    const names = list.skills.map((s) => String((s as unknown as { frontmatter?: { name?: string }; name?: string }).frontmatter?.name ?? (s as unknown as { name?: string }).name ?? s.uri));
    for (const expected of [
      'music-theory', 'drum-programming', 'melody-composition', 'bass-design',
      'sound-design', 'mix-engineer', 'mastering-assistant', 'arrangement',
      'vocal-production', 'project-organization', 'plugin-specialist', 'fl-studio-expert',
      'spatial-audio', 'gemini-audio-intelligence',
    ]) {
      assert.ok(names.some((n) => n === expected || n.includes(expected)), `Missing skill: ${expected}`);
    }

    const expertSkill = list.skills.find((s) => s.uri.includes('fl-studio-expert'))!;
    const loaded = await skillsClient.get(expertSkill.uri);
    assert.ok(loaded.skill);
    const skillFile = await skillsClient.read(loaded.skill);
    assert.equal(skillFile.verified, true);
    assert.ok(skillFile.text?.includes('FL Studio Expert'));
    const refFile = await skillsClient.read(loaded.skill, 'api-capabilities-and-limits.md');
    assert.equal(refFile.verified, true);
    assert.ok(refFile.text?.includes('Known FL Studio API Limits'));

    // Verify all remaining supporting reference docs across the 13-skill catalog
    const expectedRefs: Array<[string, string, string]> = [
      ['music-theory', 'scales-and-chords.md', 'Low-Interval Limit Guide'],
      ['drum-programming', 'genre-grooves-and-velocities.md', 'Classic 16-Step Templates'],
      ['sound-design', 'synthesis-recipes.md', 'Warm Analog Pad'],
      ['mix-engineer', 'eq-and-dynamics-reference.md', 'Frequency Band Diagnostic Table'],
      ['mastering-assistant', 'loudness-and-delivery-targets.md', 'Dolby Atmos Music'],
      ['spatial-audio', 'atmos-specs-and-workflows.md', 'ITU-R BS.2076'],
      ['gemini-audio-intelligence', 'vocal-and-mix-audit-rubric.md', 'sibilance_ratio_db'],
    ];
    for (const [slug, file, marker] of expectedRefs) {
      const entry = list.skills.find((s) => s.uri.includes(slug));
      assert.ok(entry, `Missing skill entry: ${slug}`);
      const detail = await skillsClient.get(entry.uri);
      assert.ok(detail.skill, `Could not load skill: ${slug}`);
      const mainDoc = await skillsClient.read(detail.skill);
      assert.equal(mainDoc.verified, true, `Integrity failed for ${slug}/SKILL.md`);
      const subDoc = await skillsClient.read(detail.skill, file);
      assert.equal(subDoc.verified, true, `Integrity failed for ${slug}/${file}`);
      assert.ok(subDoc.text?.includes(marker), `Expected marker "${marker}" in ${slug}/${file}`);
    }
  } finally {
    await client.close();
    await handler.close();
    await runtime.close();
  }
});

test('Durable SQLite background tasks persist across runtime reopen and graceful elicitation fallback works', async () => {
  const tmpDb = path.join(os.tmpdir(), `fl-studio-tasks-${Date.now()}.db`);
  try {
    const rt1 = await createStudioRuntime({ dbPath: tmpDb, bridgeMode: 'simulator', enableStandaloneUi: false });
    const task = rt1.ctx.taskManager.startTask('project_analysis');
    // Wait briefly for microtask completion
    await new Promise((r) => setTimeout(r, 150));
    const finished = rt1.ctx.taskManager.getTask(task.task_id);
    assert.equal(finished?.status, 'completed');
    assert.equal(finished?.progress, 1);
    assert.ok(finished?.result);
    await rt1.close();

    // Reopen fresh runtime against same SQLite file and confirm task survived
    const rt2 = await createStudioRuntime({ dbPath: tmpDb, bridgeMode: 'simulator', enableStandaloneUi: false });
    const persisted = rt2.ctx.taskManager.getTask(task.task_id);
    assert.equal(persisted?.status, 'completed');
    assert.equal(persisted?.kind, 'project_analysis');

    // Verify graceful elicitation fallback on client without elicitation capability
    const handler = createMcpHandler(() => createStudioServer(rt2.ctx), { legacy: 'stateless' });
    const transport = new StreamableHTTPClientTransport(new URL('http://test.local/mcp'), {
      fetch: (url, init) => handler.fetch(new Request(url, init)),
    });
    const client = new Client(
      { name: 'no-elicit-client', version: '1.0.0' },
      { versionNegotiation: { mode: { pin: '2026-07-28' } } }
    );
    await client.connect(transport);
    try {
      const compose = await client.callTool({ name: 'fl_guided_compose', arguments: {} });
      assert.equal(compose.isError, undefined);
      assert.ok((compose.structuredContent as { notes_added: number }).notes_added > 0);

      const clear = await client.callTool({ name: 'fl_confirmed_clear_piano_roll', arguments: {} });
      assert.equal((clear.structuredContent as { cleared: boolean }).cleared, false);
    } finally {
      await client.close();
      await handler.close();
      await rt2.close();
    }
  } finally {
    if (fs.existsSync(tmpDb)) fs.rmSync(tmpDb, { force: true });
    for (const ext of ['-wal', '-shm']) {
      if (fs.existsSync(tmpDb + ext)) fs.rmSync(tmpDb + ext, { force: true });
    }
  }
});
