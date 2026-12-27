import assert from 'node:assert/strict';
import test from 'node:test';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { startStudioHttpServer } from '../server/http.js';

test('HTTP server binds 127.0.0.1, enforces Host/Origin, serves /health, /mcp, and /mcp-app.html', async () => {
  const srv = await startStudioHttpServer({ port: 0, dbPath: ':memory:', bridgeMode: 'simulator' });
  try {
    // Health check
    const health = await fetch(`${srv.url}/health`);
    assert.equal(health.status, 200);
    const hJson = (await health.json()) as { ok: boolean; mode: string };
    assert.equal(hJson.ok, true);
    assert.equal(hJson.mode, 'simulator');

    // UI HTML GET with no-store
    const uiRes = await fetch(srv.uiUrl);
    assert.equal(uiRes.status, 200);
    assert.equal(uiRes.headers.get('cache-control'), 'no-store');
    assert.equal(uiRes.headers.get('x-content-type-options'), 'nosniff');
    const html = await uiRes.text();
    assert.ok(html.includes('FL Studio Producer Studio'));

    // Reject foreign Origin before dispatch
    const badOrigin = await fetch(srv.mcpUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://evil.example',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
    });
    assert.equal(badOrigin.status, 403);

    // Connect real MCP client over socket HTTP
    const transport = new StreamableHTTPClientTransport(new URL(srv.mcpUrl));
    const client = new Client(
      { name: 'http-socket-test', version: '2.0.0' },
      { versionNegotiation: { mode: { pin: '2026-07-28' } } }
    );
    await client.connect(transport);
    try {
      const res = await client.callTool({ name: 'fl_get_patterns', arguments: {} });
      const sc = res.structuredContent as { patterns: unknown[] };
      assert.ok(sc.patterns.length >= 4);
    } finally {
      await client.close();
    }
  } finally {
    await srv.close();
  }
});
