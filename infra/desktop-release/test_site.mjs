import assert from 'node:assert/strict';
import fs from 'node:fs';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const path = process.argv[2] || 'sites/aira-download/app.js';
const source = fs.readFileSync(path, 'utf8');
const html = fs.readFileSync(join(dirname(path), 'index.html'), 'utf8');
const linkIds = ['windows-download', 'mac-download'];
for (const id of linkIds) {
  const anchor = html.match(new RegExp(`<a\\b[^>]*\\bid="${id}"[^>]*>`))?.[0];
  assert.ok(anchor?.includes('aria-disabled="true"'));
  assert.doesNotMatch(anchor, /\bhref\s*=/);
}

async function load(response) {
  const nodes = new Map([...linkIds, 'release-note', 'mac-release-note'].map(id => [id, {
    disabled: linkIds.includes(id),
    removeAttribute(name) { assert.equal(name, 'aria-disabled'); this.disabled = false; },
    classList: { add(name) { assert.equal(name, "available"); } },
  }]));
  const element = { addEventListener() {}, setAttribute() {}, append() {} };
  const context = vm.createContext({
    document: {
      querySelector: () => element,
      querySelectorAll: () => [],
      createElementNS: () => element,
      documentElement: element,
      addEventListener() {},
      getElementById: id => nodes.get(id),
    },
    window: { matchMedia: () => ({ matches: false }) },
    fetch: async (url, options) => {
      assert.equal(url, '/updates/releases.json');
      assert.equal(options.redirect, 'error');
      assert.equal(options.credentials, 'omit');
      assert.equal(options.cache, "no-store");
      return response;
    },
    AbortSignal,
  });
  await vm.runInContext(source, context);
  return { context, nodes };
}

const record = (version, windows) => {
  const filename = windows ? `AIRA-Setup-${version}.exe` : `AIRA-${version}-apple-silicon.dmg`;
  return { version, filename, bytes: 1750000, sha256: 'a'.repeat(64), url: 'https://51.250.81.70/downloads/' + filename };
};
const metadata = { schema: 1, platforms: {
  'windows-x64': record('0.3.11', true), 'macos-arm64': record('0.3.11', false),
} };
const { context, nodes } = await load({ ok: true, json: async () => metadata });
const plan = context.planReleaseLinks(metadata);
assert.equal(plan.length, 2);
assert.equal(plan[0].url, metadata.platforms['windows-x64'].url);
assert.match(plan[0].text, /0\.3\.11 · 2 МБ/);
for (const { linkId, noteId, url, text } of plan) {
  assert.equal(nodes.get(linkId).href, url);
  assert.equal(nodes.get(linkId).disabled, false);
  assert.equal(nodes.get(noteId).textContent, text);
}
// This manual release predates Windows acceptance. Only its website EXE is ahead.
const manual = { schema: 1, manual: true, version: '0.2.9', build: 9, platforms: {
  'windows-x64': { ...record('0.2.8', true), bytes: 507605919 },
  'macos-arm64': { ...record('0.2.9', false), bytes: 889326803 },
} };
const { nodes: pilot } = await load({ ok: true, json: async () => manual });
assert.equal(pilot.get('windows-download').href, record('0.2.9', true).url);
assert.match(pilot.get('release-note').textContent, /0\.2\.9 · 501 МБ/);
assert.equal(pilot.get('mac-download').href, manual.platforms['macos-arm64'].url);
assert.match(pilot.get('mac-release-note').textContent, /macOS 14\+ · Apple Silicon · 0\.2\.9 · 889 МБ/);
assert.equal(manual.platforms['windows-x64'].version, '0.2.8');
for (const change of [{ manual: false }, { version: '0.2.10' }, { build: 10 }]) {
  const ordinary = context.planReleaseLinks({ ...manual, ...change });
  assert.equal(ordinary[0].url, manual.platforms['windows-x64'].url);
}
const promoted = structuredClone(manual);
promoted.platforms['windows-x64'] = record('0.2.10', true);
assert.equal(context.planReleaseLinks(promoted)[0].url, promoted.platforms['windows-x64'].url);
const invalidManual = structuredClone(manual);
invalidManual.platforms['windows-x64'].url = 'https://foreign.invalid/installer.exe';
assert.throws(() => context.planReleaseLinks(invalidManual));
for (const mutate of [
  (data) => { data.platforms['windows-x64'].url = 'https://foreign.invalid/installer.exe'; },
  (data) => { data.platforms['macos-arm64'].version = '<script>'; },
  (data) => { delete data.platforms['macos-arm64']; },
  (data) => { data.platforms['windows-x64'].bytes = -1; },
  (data) => { data.platforms['windows-x64'].bytes = 2 * 1024 ** 3 + 1; },
  (data) => { data.platforms['windows-x64'].version = ['0.3.11']; },
  (data) => { data.schema = 2; },
  (data) => { data.platforms['windows-x64'].sha256 = 'invalid'; },
  (data) => { data.platforms['macos-arm64'].filename = 'other.dmg'; },
]) {
  const invalid = structuredClone(metadata);
  mutate(invalid);
  assert.throws(() => context.planReleaseLinks(invalid));
}
const incomplete = { ...metadata, platforms: { 'windows-x64': metadata.platforms['windows-x64'] } };
for (const response of [
  { ok: false },
  { ok: true, json: async () => incomplete },
  { ok: true, json: async () => invalidManual },
  { ok: true, json: async () => { throw new SyntaxError('invalid JSON'); } },
]) {
  const { nodes: unavailable } = await load(response);
  for (const id of linkIds) {
    assert.equal(unavailable.get(id).href, undefined);
    assert.equal(unavailable.get(id).disabled, true);
  }
  assert.match(unavailable.get('release-note').textContent, /недоступны/);
}
console.log('Verified release metadata enables both links; missing or invalid metadata leaves them disabled.');
