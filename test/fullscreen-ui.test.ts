import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { StandaloneUiServer } from '../server/server/standalone-ui.js';
import { executeFullscreenLadder } from '../ui/src/hooks/fullscreen-ladder.js';

test('StandaloneUiServer binds 127.0.0.1, serves built HTML with no-store, and enforces single-use handoff tokens', async () => {
  const htmlPath = path.resolve(process.cwd(), 'dist/ui/mcp-app.html');
  assert.ok(fs.existsSync(htmlPath), 'dist/ui/mcp-app.html must be built');

  const srv = new StandaloneUiServer(htmlPath, undefined, 0);
  const url = await srv.start();
  try {
    assert.ok(url.startsWith('http://127.0.0.1:'), `Expected 127.0.0.1 URL, got ${url}`);

    const getRes = await fetch(url);
    assert.equal(getRes.status, 200);
    assert.equal(getRes.headers.get('cache-control'), 'no-store');
    assert.equal(getRes.headers.get('x-content-type-options'), 'nosniff');
    const html = await getRes.text();
    assert.ok(html.includes('<div id="root"></div>'));

    // Single-use expiring handoff token carrying workspace + theme
    const tokenRes = srv.createHandoffToken({ workspace: 'piano-roll', theme: 'light' });
    assert.ok(tokenRes.token);
    const base = url.replace('/mcp-app.html', '');
    const first = await fetch(`${base}/api/handoff/${tokenRes.token}`);
    assert.equal(first.status, 200);
    const payload = (await first.json()) as { state: { workspace: string; theme: string } };
    assert.equal(payload.state.workspace, 'piano-roll');
    assert.equal(payload.state.theme, 'light');

    // Second consume MUST fail (single-use invalidation)
    const second = await fetch(`${base}/api/handoff/${tokenRes.token}`);
    assert.equal(second.status, 404);
  } finally {
    await srv.close();
  }
});

test('Fullscreen ladder handles all 6 host/fallback/standalone branches cleanly', async () => {
  const popUrl = 'http://127.0.0.1:3480/mcp-app.html?standalone=1&handoff=opaque';

  // 1. Hosted: host advertises fullscreen and returns fullscreen
  let openLinkCalls = 0;
  const r1 = await executeFullscreenLadder({
    standalone: false,
    hasApp: true,
    currentHostDisplayMode: 'inline',
    hostAvailableDisplayModes: ['inline', 'fullscreen'],
    canOpenLinks: true,
    browserIsFullscreen: false,
    enterBrowserFullscreen: async () => {},
    exitBrowserFullscreen: async () => {},
    requestHostDisplayMode: async () => ({ mode: 'fullscreen' }),
    createHandoffUrl: async () => popUrl,
    openLink: async () => { openLinkCalls += 1; return { isError: false }; },
  });
  assert.equal(r1.stepUsed, 'host');
  assert.equal(r1.isFullscreen, true);
  assert.equal(openLinkCalls, 0);

  // 2. Hosted: host advertises fullscreen but returns inline -> falls back to openLink
  const r2 = await executeFullscreenLadder({
    standalone: false,
    hasApp: true,
    currentHostDisplayMode: 'inline',
    hostAvailableDisplayModes: ['inline', 'fullscreen'],
    canOpenLinks: true,
    browserIsFullscreen: false,
    enterBrowserFullscreen: async () => {},
    exitBrowserFullscreen: async () => {},
    requestHostDisplayMode: async () => ({ mode: 'inline' }),
    createHandoffUrl: async () => popUrl,
    openLink: async () => ({ isError: false }),
  });
  assert.equal(r2.stepUsed, 'open_link');
  assert.equal(r2.isFullscreen, false);

  // 3. Hosted: host omits fullscreen -> calls openLink directly
  let requestedHost = false;
  const r3 = await executeFullscreenLadder({
    standalone: false,
    hasApp: true,
    currentHostDisplayMode: 'inline',
    hostAvailableDisplayModes: ['inline'],
    canOpenLinks: true,
    browserIsFullscreen: false,
    enterBrowserFullscreen: async () => {},
    exitBrowserFullscreen: async () => {},
    requestHostDisplayMode: async () => { requestedHost = true; return { mode: 'inline' }; },
    createHandoffUrl: async () => popUrl,
    openLink: async () => ({ isError: false }),
  });
  assert.equal(requestedHost, false);
  assert.equal(r3.stepUsed, 'open_link');

  // 4. Hosted: openLink returns isError -> reveals copyable URL
  const r4 = await executeFullscreenLadder({
    standalone: false,
    hasApp: true,
    currentHostDisplayMode: 'inline',
    hostAvailableDisplayModes: ['inline'],
    canOpenLinks: true,
    browserIsFullscreen: false,
    enterBrowserFullscreen: async () => {},
    exitBrowserFullscreen: async () => {},
    requestHostDisplayMode: async () => ({ mode: 'inline' }),
    createHandoffUrl: async () => popUrl,
    openLink: async () => ({ isError: true }),
  });
  assert.equal(r4.stepUsed, 'copy_url');
  assert.equal(r4.copyableUrl, popUrl);

  // 5. Hosted: openLink times out / throws -> reveals copyable URL
  const r5 = await executeFullscreenLadder({
    standalone: false,
    hasApp: true,
    currentHostDisplayMode: 'inline',
    hostAvailableDisplayModes: ['inline'],
    canOpenLinks: true,
    browserIsFullscreen: false,
    enterBrowserFullscreen: async () => {},
    exitBrowserFullscreen: async () => {},
    requestHostDisplayMode: async () => ({ mode: 'inline' }),
    createHandoffUrl: async () => popUrl,
    openLink: async () => { throw new Error('blocked'); },
  });
  assert.equal(r5.stepUsed, 'copy_url');
  assert.equal(r5.copyableUrl, popUrl);

  // 6. Standalone: uses browser Fullscreen API directly (enter & exit)
  let entered = 0;
  let exited = 0;
  const r6a = await executeFullscreenLadder({
    standalone: true,
    hasApp: false,
    canOpenLinks: false,
    browserIsFullscreen: false,
    enterBrowserFullscreen: async () => { entered += 1; },
    exitBrowserFullscreen: async () => { exited += 1; },
    requestHostDisplayMode: async () => ({ mode: 'inline' }),
    createHandoffUrl: async () => null,
    openLink: async () => ({ isError: true }),
  });
  assert.equal(r6a.stepUsed, 'browser');
  assert.equal(r6a.isFullscreen, true);
  assert.equal(entered, 1);

  const r6b = await executeFullscreenLadder({
    standalone: true,
    hasApp: false,
    canOpenLinks: false,
    browserIsFullscreen: true,
    enterBrowserFullscreen: async () => { entered += 1; },
    exitBrowserFullscreen: async () => { exited += 1; },
    requestHostDisplayMode: async () => ({ mode: 'inline' }),
    createHandoffUrl: async () => null,
    openLink: async () => ({ isError: true }),
  });
  assert.equal(r6b.stepUsed, 'browser');
  assert.equal(r6b.isFullscreen, false);
  assert.equal(exited, 1);
});
