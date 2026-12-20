// A tiny Chrome DevTools Protocol client with no dependencies, for the browser tests.
// Every network request is answered by the test's own `route` function, so nothing reaches the internet.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function findChrome() {
  const candidates = [process.env.CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
  return candidates.find((p) => p && fs.existsSync(p));
}

export async function launch(route) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'uscis-test-chrome-'));
  const args = ['--headless=new', '--remote-debugging-pipe', '--enable-unsafe-extension-debugging', '--no-first-run',
    '--no-default-browser-check', '--disable-gpu', '--window-size=1280,900', `--user-data-dir=${profile}`, 'about:blank'];
  if (process.env.CI) args.push('--no-sandbox');
  const proc = spawn(findChrome(), args, { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  let nextId = 0, buffer = '';
  const pending = new Map(), listeners = new Set();
  proc.stdio[4].on('data', (chunk) => {
    buffer += chunk;
    let end;
    while ((end = buffer.indexOf('\0')) >= 0) {
      const message = JSON.parse(buffer.slice(0, end));
      buffer = buffer.slice(end + 1);
      if (message.id) {
        const waiting = pending.get(message.id);
        if (!waiting) continue; // it already timed out
        const [resolve, reject] = waiting;
        pending.delete(message.id);
        message.error ? reject(new Error(message.error.message)) : resolve(message.result);
      } else listeners.forEach((listen) => listen(message));
    }
  });
  // Every command has a time limit, so a stuck Chrome fails a test with a clear message instead of hanging the run.
  const send = (method, params = {}, sessionId, limit = 15000) => new Promise((resolve, reject) => {
    const id = ++nextId;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`Chrome did not answer ${method} within ${limit / 1000} s: ${(params.expression || params.url || '').replace(/\s+/g, ' ').slice(0, 90)}`)); }, limit);
    pending.set(id, [(value) => { clearTimeout(timer); resolve(value); }, (error) => { clearTimeout(timer); reject(error); }, sessionId]);
    proc.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0');
  });

  const dialogs = [];
  const sessions = new Map();
  const prepare = async (sessionId) => {
    await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] }, sessionId);
    await send('Page.enable', {}, sessionId).catch(() => {});
    await send('Runtime.runIfWaitingForDebugger', {}, sessionId).catch(() => {});
  };
  listeners.add(async (m) => {
    if (m.method === 'Target.attachedToTarget') {
      sessions.set(m.params.targetInfo.targetId, m.params.sessionId);
      if (m.params.targetInfo.type === 'page') await prepare(m.params.sessionId).catch(() => {});
    }
    if (m.method === 'Target.detachedFromTarget') {
      // Chrome closed this tab or worker: nothing will answer commands sent to it.
      for (const [id, [, reject, session]] of pending) if (session === m.params.sessionId) { pending.delete(id); reject(new Error('Chrome closed the tab or worker before it answered')); }
    }
    if (m.method === 'Page.javascriptDialogOpening') {
      dialogs.push(m.params.message);
      send('Page.handleJavaScriptDialog', { accept: true }, m.sessionId);
    }
    if (m.method === 'Fetch.requestPaused') {
      const { requestId, request } = m.params;
      const reply = await route(request.url, request);
      if (!reply) return send('Fetch.failRequest', { requestId, errorReason: 'ConnectionRefused' }, m.sessionId);
      const headers = Object.entries({ 'Content-Type': 'text/html; charset=utf-8', ...reply.headers }).map(([name, value]) => ({ name, value }));
      const body = reply.status === 204 || reply.status === 302 ? undefined : Buffer.from(reply.body ?? '').toString('base64');
      send('Fetch.fulfillRequest', { requestId, responseCode: reply.status ?? 200, responseHeaders: headers, body }, m.sessionId);
    }
  });
  // Pause new tabs until their requests are covered, but never extension workers: one told to continue just before
  // it pauses stays paused for good, and then never answers.
  await send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true, filter: [{ type: 'page' }] });
  await send('Target.setDiscoverTargets', { discover: true });
  // Auto-attach already covers the first tab; only attach by hand if it has not happened yet, so no tab gets two sessions.
  const first = (await send('Target.getTargets')).targetInfos.find((t) => t.type === 'page');
  for (let i = 0; i < 20 && !sessions.has(first.targetId); i++) await new Promise((r) => setTimeout(r, 50));
  let sessionId = sessions.get(first.targetId);
  if (!sessionId) {
    sessionId = (await send('Target.attachToTarget', { targetId: first.targetId, flatten: true })).sessionId;
    await prepare(sessionId);
  }

  const page = {
    sessionId,
    send: (method, params) => send(method, params, sessionId),
    // Runs fn(...args) in the page and returns its JSON-able result.
    run: async (fn, ...args) => {
      const r = await send('Runtime.evaluate', { expression: `(${fn})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true }, sessionId);
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    },
    goto: async (url) => {
      // Mark the current document, so reloading the same address cannot be mistaken for the new page being ready.
      await page.run(() => { window.__leaving = true; }).catch(() => {});
      await send('Page.navigate', { url }, sessionId);
      await page.waitFor(() => !window.__leaving && document.readyState === 'complete' && location.href !== 'about:blank');
    },
    waitFor: async (fn, { timeout = 10000, args = [] } = {}) => {
      const start = Date.now();
      let last;
      while (Date.now() - start < timeout) {
        last = await page.run(fn, ...args).catch((e) => undefined);
        if (last) return last;
        await new Promise((r) => setTimeout(r, 100));
      }
      throw new Error(`Timed out waiting for: ${fn}`);
    },
  };
  return {
    page, send, dialogs, sessions,
    close: () => new Promise((resolve) => {
      proc.once('exit', () => { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); resolve(); });
      proc.kill();
    }),
  };
}
