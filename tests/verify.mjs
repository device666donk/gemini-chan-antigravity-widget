/**
 * Comprehensive verification test suite for Gemini-chan Antigravity Widget.
 * Verifies:
 * 1. All 100 stickers & JSON manifests
 * 2. Persona dialogue bank integrity across all 4 personas and 22 triggers
 * 3. PersonaEngine reactions (quota levels, drop/reset deltas, hooks, pet/feed/wish/4x poke, affection)
 * 4. QuotaService normalization (RPC + CLI + demo modes + 24h history)
 * 5. Live HTTP Local Hub endpoints & PNG sticker serving
 * 6. Live MCP stdio server JSON-RPC handshake & tool calls
 * 7. Native Windows WPF binary (app/GeminiWidget.exe) PE signature
 * 8. Sidecar handoff, shared rig resources, pose coverage and persisted toggle
 */

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  PersonaEngine,
  loadPersonas,
  loadStickersCatalog,
  classifyQuotaLevel,
} from '../scripts/persona-engine.mjs';
import {
  normalizeRpcQuota,
  normalizeCliUsage,
  buildDemoQuota,
} from '../scripts/quota-service.mjs';
import { createWidgetRuntime, registerRigPages } from '../sidecars/gemini-widget/server.mjs';
import { verifyBackend } from './verify-backend.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

let passed = 0;
let total = 0;
async function test(name, fn) {
  total++;
  try {
    await fn();
    passed++;
    console.log(`  [PASS] ${name}`);
  } catch (err) {
    console.error(`  [FAIL] ${name}`);
    console.error(err);
    process.exitCode = 1;
  }
}

console.log('=== Gemini-chan Antigravity Widget Verification ===');

await test('1. JSON manifests (plugin.json, hooks.json, mcp_config.json, sidecar.json) parse cleanly', () => {
  const files = [
    'plugin.json',
    'hooks.json',
    'mcp_config.json',
    'sidecars/gemini-widget/sidecar.json',
    'assets/stickers-meta.json',
    'data/personas.json',
  ];
  for (const rel of files) {
    const parsed = JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
    assert.ok(parsed && typeof parsed === 'object', `${rel} should be valid JSON object`);
  }
  const plugin = JSON.parse(fs.readFileSync(path.join(ROOT, 'plugin.json'), 'utf8'));
  assert.equal(plugin.name, 'gemini-chan-widget');
  assert.ok(fs.existsSync(path.join(ROOT, plugin.logo)), 'plugin logo svg must exist');
});

await test('2. All 100 HD transparent PNG stickers (48 Hajimi + 52 Gemini-chan Exclusives) exist and match metadata', () => {
  const stickers = loadStickersCatalog();
  assert.equal(stickers.length, 100, 'Expected 100 stickers in catalog');
  for (const s of stickers) {
    const p = path.join(ROOT, 'assets', 'stickers', s.file);
    assert.ok(fs.existsSync(p), `Missing sticker PNG: ${s.file}`);
    const header = fs.readFileSync(p).subarray(0, 8);
    assert.equal(header[0], 0x89);
    assert.equal(header[1], 0x50); // PNG magic
  }
});

await test('3. All 4 personas & 31 triggers reference valid stickers and non-empty lines', () => {
  const data = loadPersonas();
  const stickerIds = new Set(loadStickersCatalog().map((s) => s.id));
  const personaIds = Object.keys(data.personas);
  assert.deepEqual(personaIds.sort(), ['energetic', 'gentle', 'tsundere', 'worker']);

  const requiredCats = [
    'quota_abundant', 'quota_steady', 'quota_low', 'quota_critical', 'quota_exhausted',
    'quota_reset', 'quota_drop', 'agent_thinking', 'agent_coding', 'agent_review',
    'agent_terminal', 'agent_searching', 'agent_waiting', 'agent_done',
    'agent_fix_victory', 'agent_long_done', 'agent_error', 'agent_error_streak',
    'interact_pet', 'interact_poke_many', 'interact_feed', 'interact_wish',
    'affection_levelup', 'idle_cozy', 'idle_care',
    'time_morning', 'time_afternoon', 'time_night', 'time_offwork',
    'offline', 'reconnected',
  ];

  for (const pid of personaIds) {
    const p = data.personas[pid];
    for (const cat of requiredCats) {
      const arr = p.lines[cat];
      assert.ok(Array.isArray(arr) && arr.length > 0, `${pid}.${cat} must have lines`);
      for (const entry of arr) {
        assert.ok(stickerIds.has(entry.sticker), `${pid}.${cat} invalid sticker: ${entry.sticker}`);
        assert.ok(entry.text && entry.text.trim().length >= 6, `${pid}.${cat} line too short`);
      }
    }
  }
});

await test('4. QuotaService normalizes Antigravity RPC & CLI /usage payloads accurately', () => {
  const rpc = normalizeRpcQuota(
    {
      response: {
        description: 'Weekly quota',
        groups: [
          {
            displayName: 'Gemini Models',
            buckets: [
              { bucketId: 'gemini-5h', displayName: 'Gemini 5h', remainingFraction: 0.68, resetTime: new Date(Date.now() + 7200_000).toISOString() },
            ],
          },
          {
            displayName: 'Claude & GPT',
            buckets: [
              { bucketId: '3p-weekly', displayName: '3P Weekly', remainingFraction: 0.12, resetTime: new Date(Date.now() + 86400_000).toISOString() },
            ],
          },
        ],
      },
    },
    {
      userStatus: {
        name: 'Tester',
        userTier: { name: 'Pro Tier' },
        planStatus: { availablePromptCredits: 420, planInfo: { planName: 'Pro', monthlyPromptCredits: 500 } },
        cascadeModelConfigData: { clientModelConfigs: [{ label: 'Gemini Pro', quotaInfo: { remainingFraction: 0.68 } }] },
      },
    }
  );
  assert.equal(rpc.live, true);
  assert.equal(rpc.primary.remainingPercent, 68);
  assert.equal(rpc.secondary.remainingPercent, 12);
  assert.equal(rpc.account.tier, 'Pro Tier');

  const cli = normalizeCliUsage({
    command: {
      data: {
        groups: [
          {
            name: 'Gemini Models',
            buckets: [{ id: 'gemini-weekly', name: 'Gemini Weekly', remaining_fraction: 0.08, reset_time: new Date(Date.now() + 1800_000).toISOString() }],
          },
        ],
      },
    },
  });
  assert.equal(cli.live, true);
  assert.equal(cli.primary.remainingPercent, 8);
  assert.equal(classifyQuotaLevel(cli.primary.remainingPercent), 'quota_critical');
});

await test('5. PersonaEngine handles quota transitions, burn alerts, hooks & 4x rapid-poke easter egg', () => {
  // Routine polling in the SAME quota tier must NOT randomly change sticker (work/event-driven only!)
  const eng = new PersonaEngine();
  const qHigh = buildDemoQuota('abundant');
  const m1 = eng.reactToQuota(qHigh, { force: true });
  assert.equal(m1.category, 'quota_abundant');
  const mSteadyPoll = eng.reactToQuota(qHigh, { force: false });
  assert.equal(mSteadyPoll.sticker, m1.sticker, 'Same-tier routine poll must keep current sticker unchanged');
  assert.equal(mSteadyPoll.text, m1.text, 'Same-tier routine poll must keep current speech unchanged');

  // Drop by >6% triggers quota_drop
  const qDrop = buildDemoQuota('steady');
  const mDrop = eng.reactToQuota(qDrop, { force: false });
  assert.equal(mDrop.category, 'quota_drop');

  // Jump back up to 92% triggers quota_reset
  const mReset = eng.reactToQuota(qHigh, { force: false });
  assert.equal(mReset.category, 'quota_reset');

  // Real work activity transitions: idle -> working -> waiting -> done
  const mWorkStart = eng.reactToActivity({ runningCount: 1, waitingCount: 0, activeTitle: '重构悬浮窗' }, qHigh);
  assert.equal(mWorkStart.badge, '正在干活');
  const mWait = eng.reactToActivity({ runningCount: 0, waitingCount: 1, activeTitle: '' }, qHigh);
  assert.equal(mWait.badge, '等你回复');
  eng.reactToActivity({ runningCount: 2, waitingCount: 0, activeTitle: '' }, qHigh);
  assert.equal(eng.currentMood.badge, '多线并行');
  const mDone = eng.reactToActivity({ runningCount: 0, waitingCount: 0, activeTitle: '' }, qHigh);
  assert.equal(mDone.category, 'agent_done');

  // Hook reaction
  const mHook = eng.reactToHook({ event: 'PreToolUse', toolName: 'edit_file', toolLabel: '编辑 WidgetWindow.cs' }, qHigh);
  assert.equal(mHook.category, 'agent_coding');
  assert.equal(mHook.motion, 'work');
  assert.ok(mHook.text.includes('WidgetWindow.cs'));

  // 4 rapid pokes trigger interact_poke_many; spaced pets produce diverse unique stickers
  const diverseSet = new Set();
  for (let i = 0; i < 6; i++) {
    eng.pokeTimestamps = [];
    const m = eng.reactToInteraction('pet', qHigh);
    diverseSet.add(m.sticker);
  }
  assert.ok(diverseSet.size >= 5, `Expected >=5 distinct stickers across 6 pets, got ${diverseSet.size}`);

  // Random sticker across full 100-sticker catalog
  const randMood = eng.reactToInteraction('random_sticker', qHigh);
  assert.ok(randMood.sticker && randMood.text);

  eng.pokeTimestamps = [];
  let lastPoke;
  for (let i = 0; i < 4; i++) {
    lastPoke = eng.reactToInteraction('pet', qHigh);
  }
  assert.equal(lastPoke.category, 'interact_poke_many');
  assert.equal(lastPoke.motion, 'shiver');

  // Feed increases affection
  eng.reactToInteraction('feed', qHigh);
  assert.ok(eng.getAffectionLevel().level >= 2);
});

await test('6. Local Hub HTTP server + MCP stdio server work end-to-end', async () => {
  const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'gemini-widget-test-'));
  const runtime = createWidgetRuntime({ dataDir: tmpData });
  const { port } = await runtime.startLocalHub(0);

  try {
    const base = `http://127.0.0.1:${port}`;

    // Health, HTML, Logo, PNG sticker
    const health = await (await fetch(`${base}/healthz`)).json();
    assert.equal(health.ok, true);

    const html = await (await fetch(`${base}/`)).text();
    assert.ok(html.includes('Gemini 娘'), 'HTML page should render title');

    const pngRes = await fetch(`${base}/stickers/working.png`);
    assert.equal(pngRes.status, 200);
    assert.equal(pngRes.headers.get('content-type'), 'image/png');

    // Demo switch & state query
    const demoState = await (await fetch(`${base}/api/demo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: true, preset: 'critical' }),
    })).json();
    assert.equal(demoState.quota.primary.remainingPercent, 9);
    assert.equal(demoState.persona.mood.category, 'quota_critical');

    // Persona switch
    const cfgState = await (await fetch(`${base}/api/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ personaId: 'tsundere' }),
    })).json();
    assert.equal(cfgState.persona.personaId, 'tsundere');

    // Hook pulse
    const hookRes = await (await fetch(`${base}/api/hook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event: 'Stop', hasError: false }),
    })).json();
    assert.equal(hookRes.mood.category, 'agent_done');

    // Test MCP stdio server against this live test hub!
    const mcpResponses = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [path.join(ROOT, 'scripts', 'mcp-server.mjs')], {
        env: { ...process.env, GEMINI_WIDGET_PORT: String(port) },
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      const out = [];
      let buf = '';
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk) => {
        buf += chunk;
        const lines = buf.split('\n');
        buf = lines.pop() || '';
        for (const l of lines) {
          if (l.trim()) out.push(JSON.parse(l));
        }
        if (out.length >= 4) {
          child.kill();
          resolve(out);
        }
      });
      child.on('error', reject);
      const timer = setTimeout(() => { child.kill(); reject(new Error('MCP server timed out')); }, 5000);
      child.on('exit', () => clearTimeout(timer));

      const send = (obj) => child.stdin.write(JSON.stringify(obj) + '\n');
      send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05' } });
      send({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
      send({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'gemini_widget_status', arguments: {} } });
      send({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'gemini_widget_say', arguments: { text: '测试成功喵！', sticker: 'passed' } } });
    });

    // JSON-RPC responses can complete out of order.
    const results = new Map(mcpResponses.map(r => [r.id, r.result]));
    assert.equal(results.get(1).serverInfo.name, 'gemini-chan-widget');
    assert.equal(results.get(2).tools.length, 4);
    assert.ok(results.get(3).content[0].text.includes('9%'));
    assert.ok(results.get(4).content[0].text.includes('测试成功喵！'));
  } finally {
    runtime.stop();
    try { fs.rmSync(tmpData, { recursive: true, force: true }); } catch {}
  }
});

await test('7. Update-resilient Sidecar Handoff seamlessly reclaims port from standalone hub', async () => {
  const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'gemini-handoff-test-'));
  const standalone = createWidgetRuntime({ dataDir: tmpData, hubRole: 'standalone', exitOnHandoff: false });
  const sidecar = createWidgetRuntime({ dataDir: tmpData, hubRole: 'sidecar', exitOnHandoff: false });

  try {
    // 1. Standalone hub binds an ephemeral port
    const s1 = await standalone.startLocalHub(0, { takeOverStandalone: false });
    assert.ok(s1.port > 0);
    const h1 = await (await fetch(`http://127.0.0.1:${s1.port}/healthz`)).json();
    assert.equal(h1.role, 'standalone');

    // 2. Antigravity restarts after update -> Sidecar reclaims exact same port via signed handoff
    const s2 = await sidecar.startLocalHub(s1.port, { takeOverStandalone: true });
    assert.equal(s2.port, s1.port);
    assert.equal(s2.takenOver, true, 'Sidecar should have seamlessly taken over from standalone hub');

    const h2 = await (await fetch(`http://127.0.0.1:${s1.port}/healthz`)).json();
    assert.equal(h2.role, 'sidecar');

    const st = await (await fetch(`http://127.0.0.1:${s1.port}/api/state`)).json();
    assert.equal(st.persistence.zeroAsarPatch, true);
    assert.equal(st.persistence.handoffOccurred, true);
  } finally {
    standalone.stop();
    sidecar.stop();
    try { fs.rmSync(tmpData, { recursive: true, force: true }); } catch {}
  }
});

await test('8. Compiled native Windows WPF binary (app/GeminiWidget.exe) exists with valid MZ PE header', () => {
  const exePath = path.join(ROOT, 'app', 'GeminiWidget.exe');
  assert.ok(fs.existsSync(exePath), 'app/GeminiWidget.exe must exist');
  const stat = fs.statSync(exePath);
  assert.ok(stat.size > 50_000, 'Expected compiled binary > 50 KB');
  const magic = fs.readFileSync(exePath).subarray(0, 2).toString('ascii');
  assert.equal(magic, 'MZ');
});

await test('9. Local Hub and Sidecar serve identical rig resources and persist use25DRig', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gemini-rig-test-'));
  const hub = createWidgetRuntime({ dataDir });
  try {
    const { port } = await hub.startLocalHub(0);
    const base = 'http://127.0.0.1:' + port;
    const html = await (await fetch(base)).text();
    assert.match(html, /<script src="\/gemini-rig-25d\.js">/);
    const pages = new Map();
    registerRigPages({ page: (url, fn) => pages.set(url, fn) }, class {
      constructor(body, options) { Object.assign(this, options, { body }); }
    });
    for (const [file, mime] of [
      ['gemini-rig-25d.js', 'application/javascript'],
      ['gemini-rig.svg', 'image/svg+xml'],
      ['rig-poses.json', 'application/json'],
      ['levitate-portrait.png', 'image/png'],
    ]) {
      const res = await fetch(base + '/' + file);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('content-type').split(';')[0], mime);
      const sidecar = pages.get('/' + file)();
      assert.equal(sidecar.contentType, res.headers.get('content-type'));
      assert.deepEqual(Buffer.from(await res.arrayBuffer()), sidecar.body);
      if (file.endsWith('.js')) {
        assert.match(sidecar.body.toString(), /requestAnimationFrame/);
        assert.match(sidecar.body.toString(), /class GeminiRig25D/);
      }
    }
    const old = await (await fetch(base + '/api/state')).json();
    assert.equal(old.settings.use25DRig, true);
    for (const value of [false, true]) {
      const result = await (await fetch(base + '/api/config', {
        method: 'POST', body: JSON.stringify({ use25DRig: value }),
      })).json();
      assert.equal(result.settings.use25DRig, value);
      assert.deepEqual(result.persona.mood, old.persona.mood);
      const reader = createWidgetRuntime({ dataDir, hubRole: 'sidecar' });
      assert.equal((await reader.getFullState()).settings.use25DRig, value);
      reader.stop();
    }
  } finally {
    hub.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

await test('10. All 100 gallery IDs resolve to shared bones, hands, expressions and props', async () => {
  const svg = fs.readFileSync(path.join(ROOT, 'assets/gemini-rig.svg'), 'utf8');
  assert.doesNotMatch(svg, /(?:id|data-bone)="(?:leg[LR]?|skirt|shoe[LR]?)"/i);
  assert.match(svg, /data-bone="shoulders"/);
  const { poses, arms, armArt } = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/rig-poses.json'), 'utf8'));
  const symbols = new Set(Array.from(svg.matchAll(/\bid="([^"]+)"/g), m => m[1]));
  const depths = new Set(Array.from(svg.matchAll(/data-z="([^"]+)"/g), m => Number(m[1])));
  assert.deepEqual(depths, new Set([
    -1.1, 0, // ambient orbit and non-drawing head pivot
    -.85, -.75, -.35, -.15, -.05, -.3, -.2, .1, .15, .25,
    .35, .38, .42, .58, .68, .78, .65, .85,
  ]));
  for (const [, ref] of svg.matchAll(/href="#([^"]+)"/g)) assert.ok(symbols.has(ref), ref);
  for (const [, ref] of svg.matchAll(/url\(#([^)]+)\)/g)) assert.ok(symbols.has(ref), ref);
  for (const pair of Object.values(armArt)) {
    assert.equal(pair.length, 2);
    assert.ok(pair.every(name => symbols.has(name)));
  }
  const ids = loadStickersCatalog().map(s => s.id).sort();
  assert.equal(ids.length, 100);
  assert.deepEqual(Object.keys(poses).sort(), ids);
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gemini-poses-'));
  const hub = createWidgetRuntime({ dataDir });
  try {
    const { port } = await hub.startLocalHub(0);
    const base = 'http://127.0.0.1:' + port;
    for (const id of ids) {
      const p = poses[id];
      assert.ok(symbols.has(id), 'Missing prop ' + id);
      assert.ok(symbols.has(p.eyes) || p.eyes === 'wink');
      assert.ok(symbols.has(p.mouth === 'wave' ? 'waveMouth' : p.mouth));
      assert.ok(['soft','up','angry','focus','smug','sad'].includes(p.brow));
      assert.ok(!('legs' in p) && (p.resting === undefined || typeof p.resting === 'boolean'));
      assert.ok(p.blush >= 0 && p.blush <= 1 && Number.isFinite(p.ears) && p.speed > 0);
      assert.equal(arms[p.arms].length, 2);
      assert.ok(!p.hiddenHand || ['L', 'R'].includes(p.hiddenHand));
      for (const [x, y, angle, hand, cuffAngle, size, offset] of arms[p.arms]) {
        assert.ok([x, y, angle, cuffAngle, size, offset].every(Number.isFinite) && symbols.has(hand));
        assert.ok(size > 0 && offset > 0);
      }
      const event = await (await fetch(base + '/api/interact', {
        method: 'POST', body: JSON.stringify({ action: 'sticker', sticker: id }),
      })).json();
      assert.equal(event.mood.sticker, id);
      const snapshot = await (await fetch(base + '/api/state')).json();
      assert.deepEqual(snapshot.persona.mood, event.mood);
    }
    // Opt-in native UI check. Keep the window offscreen and use only the temporary Hub.
    if (process.argv.includes('--desktop')) {
      await hub.handleConfig({ onlyInAntigravity: false, topmost: false, autoLaunchDesktop: false });
      await hub.handleDemo({ enabled: true, preset: 'steady' });
      await hub.handleInteract({ action: 'sticker', sticker: 'working' });
      await new Promise((resolve, reject) => {
        const child = spawn('powershell.exe', [
          '-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File',
          path.join(__dirname, 'check-window.ps1'), '-Port', String(port),
        ], { windowsHide: true, stdio: 'inherit', timeout: 20000 });
        child.on('error', reject);
        child.on('exit', code => code === 0 ? resolve() : reject(Error('WPF test exited ' + code)));
      });
    }
  } finally {
    hub.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

await verifyBackend(test);

console.log(`\nResult: ${passed}/${total} test suites passed.`);
if (process.exitCode) process.exit(process.exitCode);
