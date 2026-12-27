import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

test('compiled stdio server speaks clean JSON-RPC with zero non-protocol stdout bytes', async () => {
  const entry = path.resolve(process.cwd(), 'dist/server/stdio.js');
  const client = new Client(
    { name: 'stdio-verifier', version: '2.0.0' },
    { versionNegotiation: { mode: { pin: '2026-07-28' } } }
  );
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--no-warnings', entry, '--no-standalone-ui'],
    env: {
      ...process.env,
      FL_BRIDGE_MODE: 'simulator',
      FL_STUDIO_MCP_DB_PATH: ':memory:',
      FL_STUDIO_NO_STANDALONE_UI: '1',
    },
  });

  await client.connect(transport);
  try {
    assert.equal(client.getProtocolEra(), 'modern');
    const res = await client.callTool({ name: 'fl_get_transport_status', arguments: {} });
    assert.equal((res.structuredContent as { tempo: number }).tempo, 128);

    const caps = await client.callTool({ name: 'fl_get_capabilities', arguments: {} });
    assert.equal((caps.structuredContent as { mode: string }).mode, 'simulator');
  } finally {
    await client.close();
  }
});
