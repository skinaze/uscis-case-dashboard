// Browser tests: the built bookmark, dashboard, extension and setup page, run in headless Chrome against fake USCIS data.
// Run: node --test tests/
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, findChrome } from './helpers/chrome.mjs';
import { makeFakeUscis } from './helpers/fake-uscis.mjs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const SITE = 'https://site.test/';
const skip = findChrome() ? false : 'Chrome is not installed';
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'uscis-site-'));
const site = { up: true };
let browser, page, fake, bookmark;

const TYPES = { html: 'text/html; charset=utf-8', js: 'application/javascript', txt: 'text/plain', csv: 'text/csv', zip: 'application/zip' };
const route = (url) => {
  const u = new URL(url);
  if (u.hostname === 'my.uscis.gov') return fake.route(url);
  if (u.origin + '/' === SITE) {
    if (!site.up) return null;
    const file = path.join(out, u.pathname === '/' ? 'index.html' : u.pathname.slice(1));
    if (!fs.existsSync(file)) return { status: 404, body: 'not found' };
    return { headers: { 'Content-Type': TYPES[file.split('.').pop()] || 'application/octet-stream' }, body: fs.readFileSync(file) };
  }
  if (u.hostname === 'other.test') return { body: '<!doctype html><title>Another site</title><p>Some other website</p>' };
  return null; // Block everything else, so tests never touch the internet.
};

// Helpers that run inside the page.
const dash = () => document.getElementById('case-dashboard-host')?.shadowRoot;
const openDashboard = async () => {
  await page.goto('https://my.uscis.gov/');
  await page.run((code) => { location.href = code; }, bookmark);
  await page.waitFor(() => {
    const r = document.getElementById('case-dashboard-host')?.shadowRoot;
    return r && !document.getElementById('case-dashboard-host').shadowRoot.querySelector('button')?.disabled && r.querySelector('.note').textContent !== 'Loading your cases...' && (r.querySelectorAll('tbody tr').length > 0 || !r.querySelector('.signin').hidden);
  });
};
const rows = () => page.run(() => [...document.getElementById('case-dashboard-host').shadowRoot.querySelectorAll('tbody tr:not(.history)')].map((tr) => ({
  form: tr.querySelector('strong')?.textContent, status: tr.querySelector('.status')?.firstChild?.textContent,
  group: tr.querySelector('.status small')?.textContent, alerts: [...tr.querySelectorAll('.alert')].map((a) => a.textContent),
})));
const history = (form) => page.run((f) => {
  const r = document.getElementById('case-dashboard-host').shadowRoot;
  const tr = [...r.querySelectorAll('tbody tr:not(.history)')].find((x) => x.querySelector('strong').textContent === f);
  return [...tr.nextElementSibling.querySelectorAll('ol li')].map((li) => ({
    when: li.children[0].textContent, label: li.querySelector('.cat').textContent, title: li.children[1].childNodes[1].textContent,
    detail: li.querySelector('small').textContent, isNew: Boolean(li.querySelector('.new')),
  }));
}, form);

before(async () => {
  if (skip) return;
  execFileSync('python3', ['build.py', '--site', SITE, '--repo', 'owner/repo', '--version', 'testver', '--out', out], { cwd: ROOT });
  bookmark = fs.readFileSync(path.join(out, 'bookmark-code.txt'), 'utf8');
  fake = makeFakeUscis();
  browser = await launch(route);
  page = browser.page;
});
after(async () => {
  if (browser) await browser.close();
  fs.rmSync(out, { recursive: true, force: true });
});

test('signed out: shows a sign-in button, then loads the cases when the person comes back', { skip }, async () => {
  fake.state.signedIn = false;
  await openDashboard();
  assert.equal(await page.run(() => !document.getElementById('case-dashboard-host').shadowRoot.querySelector('.signin').hidden), true);
  await page.run(() => {
    const link = document.getElementById('case-dashboard-host').shadowRoot.querySelector('.signin a');
    link.addEventListener('click', (e) => e.preventDefault());
    link.click();
  });
  fake.state.signedIn = true;
  await page.run(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.waitFor(() => document.getElementById('case-dashboard-host').shadowRoot.querySelectorAll('tbody tr:not(.history)').length === 3);
  assert.equal(await page.run(() => document.getElementById('case-dashboard-host').shadowRoot.querySelector('.signin').hidden), true);
});

const refresh = async () => {
  await page.run(() => document.getElementById('case-dashboard-host').shadowRoot.querySelector('header button').click());
  await page.waitFor(() => !document.getElementById('case-dashboard-host').shadowRoot.querySelector('header button').disabled);
};
const signInShown = () => page.run(() => !document.getElementById('case-dashboard-host').shadowRoot.querySelector('.signin').hidden);

test('signed in to an account without cases: says so and shows which account, instead of asking to sign in', { skip }, async () => {
  fake.state.linked = false;
  try {
    await refresh();
    assert.equal(await signInShown(), false, 'must not say you are signed out');
    const message = await page.run(() => document.getElementById('case-dashboard-host').shadowRoot.querySelector('td.message')?.textContent);
    assert.match(message, /No cases are linked to the USCIS account you're signed in to \(t\*\*\*@example\.com\)/);
    assert.match(message, /sign in with that one/);
  } finally {
    fake.state.linked = true;
  }
});

test('half-finished sign-in (the case API still redirects) counts as signed out', { skip }, async () => {
  fake.state.sessionReady = false;
  try {
    await refresh();
    assert.equal(await signInShown(), true);
  } finally {
    fake.state.sessionReady = true;
  }
});

test('finds the cases when they are only on the new /accounts/ pages', { skip }, async () => {
  fake.state.newSite = true;
  try {
    await refresh();
    assert.equal(await signInShown(), false);
    assert.deepEqual((await rows()).map((r) => r.form).sort(), ['I-140', 'I-485', 'I-765']);
  } finally {
    fake.state.newSite = false;
    await refresh();
  }
});

test('lists every case, including ones filed together and ones only in the case list', { skip }, async () => {
  await page.run(() => localStorage.clear());
  await openDashboard();
  const list = await rows();
  assert.deepEqual(list.map((r) => r.form).sort(), ['I-140', 'I-485', 'I-765']);
  assert.deepEqual(Object.fromEntries(list.map((r) => [r.form, r.group])), { 'I-485': 'In progress', 'I-765': 'In progress', 'I-140': 'Completed' });
});

test('filters by group and by status, and sorts', { skip }, async () => {
  const counts = await page.run(() => [...document.getElementById('case-dashboard-host').shadowRoot.querySelectorAll('.filters button')].map((b) => b.textContent));
  assert.deepEqual(counts, ['All (3)', 'In progress (2)', 'Completed (1)']);
  await page.run(() => [...document.getElementById('case-dashboard-host').shadowRoot.querySelectorAll('.filters button')][2].click());
  assert.deepEqual((await rows()).map((r) => r.form), ['I-140']);
  await page.run(() => [...document.getElementById('case-dashboard-host').shadowRoot.querySelectorAll('.filters button')][0].click());
  await page.run(() => { const s = document.getElementById('case-dashboard-host').shadowRoot.querySelector('select'); s.value = 'Request for Initial Evidence Was Sent'; s.dispatchEvent(new Event('change')); });
  assert.deepEqual((await rows()).map((r) => r.form), ['I-765']);
  await page.run(() => { const s = document.getElementById('case-dashboard-host').shadowRoot.querySelector('select'); s.value = ''; s.dispatchEvent(new Event('change')); });
  await page.run(() => [...document.getElementById('case-dashboard-host').shadowRoot.querySelectorAll('th button')].find((b) => b.textContent.startsWith('Form')).click());
  assert.deepEqual((await rows()).map((r) => r.form), ['I-140', 'I-485', 'I-765']);
});

test('shows alerts for an upcoming appointment, an evidence request and required action', { skip }, async () => {
  const byForm = Object.fromEntries((await rows()).map((r) => [r.form, r.alerts]));
  assert.match(byForm['I-485'].join(' '), /^Appointment on .+\. Check your notice for the time and place\.$/);
  assert.ok(byForm['I-765'].some((a) => a.includes('evidence request')));
  assert.ok(byForm['I-765'].some((a) => a.includes('need to take action')));
  assert.deepEqual(byForm['I-140'], []);
});

test('history shows every event with a category and an explanation', { skip }, async () => {
  const items = await history('I-485');
  const find = (title) => items.find((i) => i.title.startsWith(title));
  assert.equal(find('IAF:').label, 'Step');
  assert.equal(find('FTA0:').label, 'Check');
  assert.equal(find('H008:').label, 'Unconfirmed');
  assert.match(find('H008:').detail, /Case trackers report it as "approved"/);
  assert.equal(find('USCIS saved its IAF entry').label, 'System');
  assert.match(find('USCIS saved its IAF entry').detail, /The event itself is not new/);
  assert.equal(find('USCIS created a notice: Appointment Scheduled').label, 'Action');
  assert.match(find('USCIS changed the case record').detail, /At the same time: USCIS created a notice: Appointment Scheduled/);
  assert.equal(find('Files you or your attorney sent were added').title, 'Files you or your attorney sent were added (2)');
  assert.match((await history('I-765')).find((i) => i.title === 'USCIS changed the case record').detail, /silent update/);
  assert.ok((await history('I-140')).some((i) => i.title === 'Public status: Case Was Received'), 'earlier statuses are listed');
});

test('case details and raw data come from all five USCIS APIs', { skip }, async () => {
  const facts = await page.run(() => {
    const r = document.getElementById('case-dashboard-host').shadowRoot;
    const panel = [...r.querySelectorAll('tbody tr:not(.history)')].find((x) => x.querySelector('strong').textContent === 'I-765').nextElementSibling;
    return { facts: Object.fromEntries([...panel.querySelectorAll('dl div')].map((d) => [d.querySelector('dt').textContent, d.querySelector('dd').textContent])),
      raw: Object.keys(JSON.parse(panel.querySelector('pre').textContent)) };
  });
  assert.equal(facts.facts['Filing category'], '147-C9');
  assert.equal(facts.facts['Office'], 'NATIONAL BENEFITS CENTER (NBC)');
  assert.equal(facts.facts['Processing time estimate'], 'Not provided by USCIS');
  assert.equal(facts.facts['Evidence requests'], '1');
  assert.deepEqual(facts.raw, ['cases', 'case_status', 'documents', 'receipt_info', 'processing_times']);
  const requested = new Set(fake.state.requests);
  for (const p of ['/account/applicant', '/account/case-service/api/cases', '/account/case-service/api/case_status/IOE0000000102',
    '/account/case-service/api/cases/IOE0000000102/documents', '/secure-messaging/api/case-service/receipt_info/IOE0000000102',
    '/account/case-service/api/cases/I-765/processing_times/IOE0000000102']) assert.ok(requested.has(p), p);
});

test('an entry USCIS re-saves on its own (as at each sign-in) is explained once, not added as new each time', { skip }, async () => {
  for (let i = 0; i < 2; i++) {
    await page.run(() => document.getElementById('case-dashboard-host').shadowRoot.querySelector('header button').click());
    await page.waitFor(() => !document.getElementById('case-dashboard-host').shadowRoot.querySelector('header button').disabled);
  }
  const items = await history('I-765');
  assert.deepEqual(items.filter((i) => i.title.startsWith('USCIS updated its')).map((i) => i.title), [], 'no entry per re-save');
  assert.equal(items.filter((i) => i.title === 'USCIS saved its SA entry').length, 3, 'one creation entry per SA event');
  assert.equal(items.filter((i) => i.title.startsWith('SA:')).length, 3, 'all three SA events, two of them at the same moment');
  assert.equal(items.filter((i) => i.isNew).length, 0, 'nothing marked new when only re-save times changed');
  assert.ok(items.some((i) => i.title.startsWith('SA:') && /USCIS last re-saved this entry on .+ for example when you sign in/.test(i.detail)));
  assert.equal((await rows()).find((r) => r.form === 'I-765').alerts.filter((a) => a.includes('new in the history')).length, 0);
});

for (const timezoneId of ['America/Los_Angeles', 'Asia/Shanghai']) {
  test(`dates in ${timezoneId}: event times in local time, plain dates keep their day`, { skip }, async () => {
    await page.send('Emulation.setTimezoneOverride', { timezoneId });
    try {
      await page.run(() => document.getElementById('case-dashboard-host').shadowRoot.querySelector('header button').click());
      await page.waitFor(() => !document.getElementById('case-dashboard-host').shadowRoot.querySelector('header button').disabled);
      const expected = await page.run(() => {
        const r = document.getElementById('case-dashboard-host').shadowRoot;
        const panel = [...r.querySelectorAll('tbody tr:not(.history)')].find((x) => x.querySelector('strong').textContent === 'I-765').nextElementSibling;
        const events = JSON.parse(panel.querySelector('pre').textContent).cases.events;
        const evening = events.find((e) => e.eventId === 'sa-1').eventTimestamp;
        const asDate = (ymd) => new Date(ymd + 'T12:00:00').toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
        return {
          evening: new Date(evening).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }),
          plain: asDate(events.find((e) => e.eventCode === 'IAF').eventTimestamp.slice(0, 10)),
          usStyle: asDate('2025-11-24'),
        };
      });
      const items = await history('I-765');
      const sa = items.filter((i) => i.title.startsWith('SA:')).map((i) => i.when);
      assert.ok(sa.includes(expected.evening), `SA should show ${expected.evening}, got ${sa.join(' / ')}`);
      assert.equal(items.find((i) => i.title.startsWith('IAF:')).when, expected.plain, 'a midnight-UTC date keeps its own day');
      assert.equal((await history('I-140')).find((i) => i.title === 'Public status: Case Was Received').when, expected.usStyle, 'a US-style date (11-24-2025) keeps its own day, with no time');
    } finally {
      await page.send('Emulation.setTimezoneOverride', { timezoneId: '' });
    }
  });
}

test('two events with the same code on the same day are both listed', { skip }, async () => {
  assert.equal((await history('I-485')).filter((i) => i.title.startsWith('FTA0:')).length, 2);
});

test('the public status uses the date in its own text, and corrects one saved with the action code date', { skip }, async () => {
  const utcDay = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
  await page.run((wrong) => {
    const s = JSON.parse(localStorage.getItem('case-dashboard-history'));
    const items = s.IOE0000000103.items.filter((i) => i.title !== 'Public status: Case Was Approved');
    items.push({ id: `status Case Was Approved ${wrong}`, at: `${wrong}T17:12:39.000Z`, cat: 'I', title: 'Public status: Case Was Approved', detail: '', dateOnly: true });
    s.IOE0000000103.items = items;
    localStorage.setItem('case-dashboard-history', JSON.stringify(s));
  }, utcDay(-300));
  await refresh();
  const saved = await page.run(() => JSON.parse(localStorage.getItem('case-dashboard-history')).IOE0000000103.items.filter((i) => i.title === 'Public status: Case Was Approved').map((i) => i.at.slice(0, 10)));
  assert.deepEqual(saved, [utcDay(-294)]);
  const shown = (await history('I-140')).filter((i) => i.title === 'Public status: Case Was Approved');
  assert.deepEqual(shown.map((i) => i.isNew), [false]);
});

test('clears entries that earlier versions saved on every check', { skip }, async () => {
  await page.run(() => {
    const s = JSON.parse(localStorage.getItem('case-dashboard-history'));
    const old = new Date(Date.now() - 864e5).toISOString();
    s.IOE0000000102.items.push({ id: `saved SA ${old}`, at: old, cat: 'Y', title: 'USCIS updated its SA entry', detail: '' });
    localStorage.setItem('case-dashboard-history', JSON.stringify(s));
    document.getElementById('case-dashboard-host').shadowRoot.querySelector('header button').click();
  });
  await page.waitFor(() => !document.getElementById('case-dashboard-host').shadowRoot.querySelector('header button').disabled);
  assert.deepEqual((await history('I-765')).filter((i) => i.title === 'USCIS updated its SA entry'), []);
  assert.equal(await page.run(() => JSON.parse(localStorage.getItem('case-dashboard-history')).IOE0000000102.items.some((i) => i.title === 'USCIS updated its SA entry')), false);
});

test('USCIS text is shown as text, never run as code', { skip }, async () => {
  const result = await page.run(() => ({ hacked: window.__hacked === 1, images: document.getElementById('case-dashboard-host').shadowRoot.querySelectorAll('.panel img').length }));
  assert.deepEqual(result, { hacked: false, images: 0 });
});

test('marks what is new since the last check, and can clear the saved history', { skip }, async () => {
  fake.state.i765Changed = new Date().toISOString();
  await page.run(() => document.getElementById('case-dashboard-host').shadowRoot.querySelector('header button').click());
  await page.waitFor(() => document.getElementById('case-dashboard-host').shadowRoot.querySelector('.new'));
  const i765 = (await rows()).find((r) => r.form === 'I-765');
  assert.ok(i765.alerts.some((a) => /1 new in the history since/.test(a)), i765.alerts.join(' | '));
  assert.ok((await history('I-765')).find((i) => i.isNew && i.title === 'USCIS changed the case record'));
  await page.run(() => [...document.getElementById('case-dashboard-host').shadowRoot.querySelectorAll('footer button')].find((b) => b.textContent === 'Clear saved history').click());
  assert.equal(await page.run(() => localStorage.getItem('case-dashboard-history')), null);
});

test('fits a phone screen without sideways scrolling', { skip }, async () => {
  await page.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 2, mobile: true });
  const fits = await page.run(() => { const d = document.getElementById('case-dashboard-host').shadowRoot.querySelector('dialog'); return d.scrollWidth <= d.clientWidth; });
  await page.send('Emulation.clearDeviceMetricsOverride');
  assert.equal(fits, true);
});

test('bookmark used on another site shows a message and goes to USCIS', { skip }, async () => {
  await page.goto('https://other.test/');
  browser.dialogs.length = 0;
  await page.run((code) => { location.href = code; }, bookmark);
  await page.waitFor(() => location.hostname === 'my.uscis.gov' && document.readyState === 'complete');
  assert.deepEqual(browser.dialogs, ['Opening USCIS. Then use this bookmark again.']);
});

test('bookmark shows a clear error when the site is down', { skip }, async () => {
  site.up = false;
  browser.dialogs.length = 0;
  try {
    await page.goto('https://my.uscis.gov/');
    await page.run((code) => { location.href = code; }, bookmark);
    await page.waitFor((n) => n, { args: [true], timeout: 300 }).catch(() => {});
    const start = Date.now();
    while (!browser.dialogs.length && Date.now() - start < 5000) await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual(browser.dialogs, ['The dashboard could not load. Check your connection and try again.']);
  } finally {
    site.up = true;
  }
});

test('extension opens the dashboard in one click, even when the site is down', { skip }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uscis-ext-'));
  execFileSync('python3', ['-c', 'import sys, zipfile; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])', path.join(out, 'uscis-extension.zip'), dir]);
  const { id } = await browser.send('Extensions.loadUnpacked', { path: path.join(dir, 'uscis-extension') });
  // Chrome loses clicks made before a new extension's worker has started for the first time, so wait for its click handler.
  const ready = async () => {
    const worker = (await browser.send('Target.getTargets')).targetInfos.find((t) => t.type === 'service_worker' && t.url.includes(id));
    if (!worker) return false;
    try {
      const { sessionId } = await browser.send('Target.attachToTarget', { targetId: worker.targetId, flatten: true }, undefined, 1000);
      return (await browser.send('Runtime.evaluate', { returnByValue: true, expression: 'chrome.action.onClicked.hasListeners()' }, sessionId, 1000)).result.value === true;
    } catch { return false; } // the worker was still starting or was replaced; look again
  };
  const limit = Date.now() + 15000;
  while (!(await ready())) {
    assert.ok(Date.now() < limit, 'the extension worker started');
    await new Promise((r) => setTimeout(r, 100));
  }
  // A genuine icon click, so Chrome wakes the extension's worker the way it does for a person.
  const click = async () => {
    const { targetInfos } = await browser.send('Target.getTargets', { filter: [{ type: 'tab' }] });
    const tab = targetInfos.find((t) => t.url.startsWith('https://my.uscis.gov/'));
    assert.ok(tab, 'the USCIS tab is open');
    await browser.send('Extensions.triggerAction', { id, targetId: tab.targetId });
  };
  const opened = () => document.getElementById('case-dashboard-host')?.shadowRoot?.querySelectorAll('tbody tr:not(.history)').length === 3;
  try {
    await page.goto('https://my.uscis.gov/');
    await click();
    await page.waitFor(opened);
    await page.goto('https://my.uscis.gov/');
    site.up = false;
    await click();
    await page.waitFor(opened);
  } finally {
    site.up = true;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('setup page: device choices, sample, phone layout and a working extension download', { skip }, async () => {
  await page.goto(SITE);
  const shown = () => page.run(() => [...document.querySelectorAll('ol[data-for]')].filter((o) => !o.hidden).map((o) => o.dataset.for));
  assert.deepEqual(await shown(), ['computer']);
  await page.run(() => document.querySelector('[data-method=extension]').click());
  assert.deepEqual(await shown(), ['extension']);
  await page.run(() => document.querySelector('[data-device=android]').click());
  assert.deepEqual(await shown(), ['android']);
  assert.equal(await page.run(() => document.getElementById('bookmark').getAttribute('href')), bookmark);

  await page.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 2, mobile: true });
  assert.equal(await page.run(() => document.documentElement.scrollWidth <= innerWidth), true, 'setup page fits a phone');
  await page.send('Emulation.clearDeviceMetricsOverride');

  await page.run(() => document.getElementById('sample').click());
  assert.equal(await page.run(() => document.getElementById('case-dashboard-host').shadowRoot.querySelectorAll('tbody tr:not(.history)').length), 6);
  await page.run(() => document.getElementById('case-dashboard-host').remove());

  const downloads = fs.mkdtempSync(path.join(os.tmpdir(), 'uscis-dl-'));
  try {
    await browser.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
    await page.run(() => { document.querySelector('[data-device=computer]').click(); document.querySelector('[data-method=extension]').click(); document.getElementById('download').click(); });
    const file = path.join(downloads, 'uscis-extension.zip');
    for (let i = 0; i < 50 && !fs.existsSync(file); i++) await new Promise((r) => setTimeout(r, 100));
    const compare = 'import sys, zipfile\na, b = (zipfile.ZipFile(p) for p in sys.argv[1:])\nprint(all(a.read(n) == b.read(n) for n in b.namelist()) and sorted(a.namelist()) == sorted(b.namelist()))';
    assert.equal(execFileSync('python3', ['-c', compare, file, path.join(out, 'uscis-extension.zip')]).toString().trim(), 'True', 'page download matches the built zip');
  } finally {
    fs.rmSync(downloads, { recursive: true, force: true });
  }
});
