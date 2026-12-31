// Isolated backend regressions. No real CLI, account data or installed Hub.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { PersonaEngine, classifyQuotaLevel } from '../scripts/persona-engine.mjs';
import { QuotaService, normalizeRpcQuota, normalizeCliUsage } from '../scripts/quota-service.mjs';
import { createWidgetRuntime } from '../sidecars/gemini-widget/server.mjs';

const usage = pct => ({
  groups: [{ name: 'Gemini Models', buckets: [{ id: 'gemini-5h', remainingFraction: pct / 100 }] }],
});
const snapshot = pct => normalizeRpcQuota(usage(pct), {});
const models = (...entries) => ({ userStatus: { cascadeModelConfigData: { clientModelConfigs: entries } } });

async function isolated(run) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gemini-backend-'));
  const originalNow = Date.now;
  try {
    await run({
      dataDir, lsAddress: '', csrfToken: '', readCli: async () => null,
    }, time => { Date.now = () => time; });
  } finally {
    Date.now = originalNow;
    fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 3 });
  }
}

export async function verifyBackend(test) {
  await test('11. Missing fractions stay unknown, zero survives, and providers and windows stay distinct', () => {
    const bad = [undefined, null, ' ', 'oops', -1, 1.3, Infinity, false];
    for (const value of bad) {
      const empty = normalizeRpcQuota(
        { groups: [{ name: 'Gemini', buckets: [null, { remainingFraction: value }] }] },
        models({ label: 'Gemini' }, { label: 'Gemini Flash', quotaInfo: { remainingFraction: value } })
      );
      assert.equal(empty.primary, null);
      assert.equal(empty.live, false);
      assert.equal(empty.sourceLabel, '未同步到额度');
      assert.equal(empty.models.length, 0);
    }
    const mixed = normalizeCliUsage({ groups: [{
      name: 'Gemini Models', buckets: [
        { bucket_id: '3p-weekly', window: 'weekly', remaining_fraction: .12 },
        { bucket_id: 'gemini-5h', remaining_fraction: '0.68' },
      ],
    }] });
    assert.equal(mixed.gemini5h.remainingPercent, 68);
    assert.equal(mixed.geminiWeekly, null);
    assert.equal(mixed.secondary.remainingPercent, 12);
    const engine = new PersonaEngine();
    assert.match(engine.reactToActivity({ waitingCount: 1 }, mixed).text, /5h 剩 68% · 周剩 --%/);
    const weekly = normalizeCliUsage({ groups: [{
      name: 'Gemini', buckets: [{ window: '7d', remainingFraction: 0 }],
    }] });
    assert.equal(weekly.geminiWeekly.remainingPercent, 0);
    assert.equal(weekly.gemini5h, null);
    assert.equal(weekly.secondary, null);
    const byModel = normalizeRpcQuota({}, models(
      { label: 'Gemini', quotaInfo: { remainingFraction: 0 } },
      { label: 'Gemini Flash', quotaInfo: { remainingFraction: .8 } }
    ));
    assert.equal(byModel.primary.remainingPercent, 0);
    assert.equal(byModel.gemini5h, null);
    assert.equal(byModel.geminiWeekly, null);
    assert.equal(byModel.secondary, null);
    const other = normalizeRpcQuota({}, models({ label: 'Claude', quotaInfo: { remainingFraction: .7 } }));
    assert.equal(other.primary, null);
    assert.equal(other.secondary.remainingPercent, 70);
  });

  await test('12. Incomplete RPC falls through to CLI and disk, preserving the last valid reading', () => isolated(async opts => {
    let available = true;
    const fake = http.createServer((req, res) => {
      req.resume();
      if (req.url.endsWith('GetUserStatus')) return res.end(JSON.stringify(models({ label: 'Gemini' })));
      if (available === 'interrupted') {
        res.writeHead(200, { 'Content-Length': '100' });
        res.write('{"groups":', () => res.destroy());
        return;
      }
      if (!available) res.writeHead(503);
      res.end(JSON.stringify(available ? usage(34) : {}));
    });
    await new Promise(resolve => fake.listen(0, '127.0.0.1', resolve));
    let cli = null, calls = 0;
    const config = {
      ...opts, lsAddress: 'http://127.0.0.1:' + fake.address().port,
      readCli: async () => { calls++; return cli; },
    };
    try {
      const q = new QuotaService(config);
      assert.equal((await q.refresh(true)).primary.remainingPercent, 34);
      assert.equal(calls, 0);
      available = false;
      const cached = await q.refresh(true);
      assert.equal(calls, 1);
      assert.equal(cached.mode, 'cached');
      assert.equal(cached.live, false);
      assert.equal(cached.primary.remainingPercent, 34);
      assert.equal(new QuotaService(config).getSnapshot().primary.remainingPercent, 34);
      available = 'interrupted';
      cli = usage(29);
      assert.equal((await q.refresh(true)).primary.remainingPercent, 29);
      available = false;
      for (const response of [usage(28), { data: usage(28) }, { command: { data: usage(28) } }]) {
        cli = response;
        const s = await q.refresh(true);
        assert.equal(s.mode, 'live_cli');
        assert.equal(s.primary.remainingPercent, 28);
      }
      cli = usage(0);
      assert.equal((await q.refresh(true)).primary.remainingPercent, 0);
      cli = { groups: [] };
      assert.equal((await q.refresh(true)).mode, 'cached');
      assert.equal(new QuotaService(config).getSnapshot().primary.remainingPercent, 0);
    } finally {
      fake.close();
    }
  }));

  await test('13. Offline startup has no invented balance, and demo presets do not simulate burn events', () => isolated(async opts => {
    const hub = createWidgetRuntime(opts);
    try {
      const offline = await hub.getFullState({ refresh: true });
      assert.equal(offline.quota.mode, 'offline');
      assert.equal(offline.quota.demoMode, false);
      assert.equal(offline.quota.primary, null);
      assert.deepEqual(offline.quota.history, []);
      assert.equal(offline.persona.mood.category, 'offline');
      for (const preset of ['abundant', 'steady', 'low', 'critical', 'exhausted', 'abundant']) {
        const state = await hub.handleDemo({ enabled: true, preset });
        assert.equal(state.persona.mood.category, state.quota.primary.level);
        assert.equal(state.quota.history.at(-1).gemini, state.quota.primary.remainingPercent);
        const refresh = await hub.getFullState({ refresh: true });
        assert.equal(refresh.quota.primary.resetTime, state.quota.primary.resetTime);
      }
      const live = await hub.handleDemo({ enabled: false });
      assert.equal(live.quota.mode, 'offline');
      assert.deepEqual(live.quota.history, []);
      assert.equal(fs.existsSync(path.join(opts.dataDir, 'quota-cache.json')), false);
    } finally { hub.stop(); }
  }));

  await test('14. Late provider responses cannot replace demos, write stale data or clear a newer job', () => isolated(async opts => {
    const pending = [];
    const q = new QuotaService({ ...opts, readCli: () => new Promise(resolve => pending.push(resolve)) });
    const beforeDemo = q.refresh(true);
    q.setDemoMode(true, 'critical');
    pending[0](usage(34));
    const demo = await beforeDemo;
    assert.equal(demo.demoMode, true);
    assert.equal(demo.live, false);
    assert.equal(demo.primary.remainingPercent, 9);
    assert.equal(new QuotaService(opts).getSnapshot().primary, null);

    q.setDemoMode(false);
    const old = q.refresh(true);
    q.setDemoMode(true, 'low');
    q.setDemoMode(false);
    const current = q.refresh(true);
    pending[1](usage(11));
    await old;
    const concurrent = q.refresh(true);
    assert.equal(pending.length, 3);
    pending[2](usage(72));
    for (const reading of await Promise.all([current, concurrent])) {
      assert.equal(reading.primary.remainingPercent, 72);
      assert.deepEqual(reading.history.map(p => p.gemini), [72]);
    }
    assert.equal(new QuotaService(opts).getSnapshot().primary.remainingPercent, 72);

    let release;
    const oldHub = createWidgetRuntime({ ...opts, readCli: () => new Promise(resolve => { release = resolve; }) });
    const late = oldHub.getFullState({ refresh: true });
    oldHub.stop();
    const newHub = createWidgetRuntime({ ...opts, readCli: async () => usage(52) });
    try {
      await newHub.getFullState({ refresh: true });
      release(usage(11));
      await late;
      assert.equal(new QuotaService(opts).getSnapshot().primary.remainingPercent, 52);
      assert.equal(oldHub.personaEngine.currentMood.category, 'offline');
    } finally { newHub.stop(); }
  }));

  await test('15. Four-minute history spans 24 hours, stays separate from demos and expires offline', () => isolated(async (opts, setTime) => {
    const end = Date.UTC(2026, 0, 3);
    const day = 86_400_000;
    setTime(end);
    // Load a previous-version history with 30s samples, then append a real observation.
    const history = Array.from({ length: 3000 }, (_, i) => ({
      ts: end - (3000 - i) * 30_000, gemini: 80 - (i % 5), thirdParty: null,
    }));
    fs.writeFileSync(path.join(opts.dataDir, 'quota-cache.json'), JSON.stringify({ history, version: 1 }));
    let pct = 51;
    const q = new QuotaService({ ...opts, readCli: async () => usage(pct) });
    await q.refresh(true);
    pct = 46; // The second sample can have the very same millisecond timestamp.
    const series = (await q.refresh(true)).history;
    assert.ok(series.length <= 361);
    assert.ok(series[0].ts >= end - day && series[0].ts < end - day + 240_000);
    assert.equal(series.at(-1).gemini, 46);
    assert.equal(series.at(-1).thirdParty, null);
    assert.deepEqual(new QuotaService(opts).getSnapshot().history, series);
    q.setDemoMode(true, 'critical');
    assert.equal(q.getSnapshot().history.at(-1).gemini, 9);
    assert.deepEqual(q.setDemoMode(false).history, series);
    setTime(end + day + 1);
    assert.deepEqual(q.getSnapshot().history, []);
    assert.deepEqual(new QuotaService(opts).getSnapshot().history, []);
  }));

  await test('16. Exact quota thresholds, immediate exhaustion and one-shot deferred reminders', () => isolated(async (_, setTime) => {
    for (const pct of [0, .01, .5, .51, .6, 14.7, 14.99, 15, 39.8, 39.99, 40, 74.9, 74.99, 75, 99.99, 100]) {
      const q = snapshot(pct);
      assert.equal(q.primary.remainingPercent, pct);
      assert.equal(q.primary.level, classifyQuotaLevel(pct));
      assert.equal(q.primary.level, classifyQuotaLevel(q.primary.remainingPercent));
      assert.equal(q.primary.usedPercent + q.primary.remainingPercent, 100);
      assert.equal(new PersonaEngine().reactToQuota(q, { force: true }).category, q.primary.level);
    }
    const start = Date.now();
    setTime(start);
    for (const working of [false, true]) {
      const p = new PersonaEngine();
      p.reactToQuota(snapshot(2), { force: true });
      if (working) p.reactToHook({ event: 'PreToolUse', toolName: 'edit' }, snapshot(2));
      else p.reactToInteraction('pet', snapshot(2));
      const empty = p.reactToQuota(snapshot(0));
      assert.equal(empty.category, 'quota_exhausted');
      assert.equal(p.reactToQuota(snapshot(0)), empty);
      p.reactToHook({ event: 'PreToolUse', toolName: 'edit' }, snapshot(0));
      assert.equal(p.reactToQuota(snapshot(2)).category, 'agent_coding');
      assert.equal(p.reactToQuota(snapshot(0)).category, 'quota_exhausted');
    }
    const p = new PersonaEngine();
    p.reactToQuota(snapshot(16), { force: true });
    const pet = p.reactToInteraction('pet', snapshot(16));
    assert.equal(p.reactToQuota(snapshot(14)), pet);
    setTime(start + 6501);
    const critical = p.advanceTime(snapshot(14));
    assert.equal(critical.category, 'quota_critical');
    assert.equal(p.reactToQuota(snapshot(14)), critical);
    const weekly = normalizeCliUsage({ groups: [{ name: 'Gemini', buckets: [
      { id: 'gemini-weekly', remainingFraction: .95 },
    ] }] });
    assert.equal(p.reactToQuota(weekly).category, 'quota_abundant');

    const agent = new PersonaEngine();
    agent.reactToQuota(snapshot(16), { force: true });
    agent.reactToHook({ event: 'PreInvocation' }, snapshot(16));
    assert.equal(agent.reactToQuota(snapshot(14)).category, 'agent_thinking');
    agent.reactToHook({ event: 'Stop' }, snapshot(14));
    setTime(start + 15_000);
    const reminder = agent.advanceTime(snapshot(14));
    assert.equal(reminder.category, 'quota_critical');
    setTime(start + 32_000);
    assert.equal(agent.advanceTime(snapshot(14)), reminder);
    assert.equal(agent.lastWorkState, 'idle');
  }));

  await test('17. Waiting, Stop hooks and temporary dialogue settle without activity RPC or idle cycling', () => isolated(async (opts, setTime) => {
    const start = Date.now();
    setTime(start);
    const hub = createWidgetRuntime(opts);
    try {
      const { quota } = await hub.handleDemo({ enabled: true, preset: 'steady' });
      const p = hub.personaEngine;
      const waiting = p.reactToActivity({ waitingCount: 1, runningCount: 0 }, quota);
      const say = await hub.handleInteract({ action: 'say', text: 'short', durationMs: 1000 });
      setTime(start + 999);
      assert.equal((await hub.getFullState()).persona.mood, say.mood);
      setTime(start + 1001);
      assert.equal((await hub.getFullState()).persona.mood, waiting);
      assert.equal(p.reactToActivity({ runningCount: 0, waitingCount: 0 }, quota).category, 'agent_done');
      setTime(start + 27_000);
      assert.equal((await hub.getFullState()).persona.mood.category, 'quota_steady');
      assert.equal(p.lastWorkState, 'idle');
      await hub.handleHook({ event: 'Stop' });
      setTime(start + 53_000);
      assert.equal((await hub.getFullState()).persona.mood.category, 'quota_steady');
      await hub.handleInteract({ action: 'say', text: 'temporary' });
      setTime(start + 62_001);
      const rest = (await hub.getFullState()).persona.mood;
      assert.equal(rest.category, 'quota_steady');
      setTime(start + 180_000);
      assert.equal((await hub.getFullState({ refresh: true })).persona.mood, rest);
    } finally { hub.stop(); }
  }));

  await test('18. Slow refresh releases the client before WPF timeout and publishes the late result', () => isolated(async opts => {
    let finish, calls = 0;
    const hub = createWidgetRuntime({ ...opts, readCli: () => {
      calls++;
      return new Promise(resolve => { finish = resolve; });
    } });
    const watchdog = setTimeout(() => finish(usage(99)), 3500);
    try {
      const first = hub.getFullState({ refresh: true });
      const second = hub.getFullState({ refresh: true });
      assert.equal(calls, 1);
      assert.equal((await first).quota.mode, 'offline');
      assert.equal((await second).quota.mode, 'offline');
      finish(usage(36));
      await hub.quotaService.inFlight;
      await new Promise(resolve => setImmediate(resolve));
      const state = await hub.getFullState();
      assert.equal(state.quota.primary.remainingPercent, 36);
      assert.equal(state.persona.mood.category, 'quota_low');
    } finally {
      clearTimeout(watchdog);
      hub.stop();
    }
  }));

  await test('19. Legacy summary caches survive incomplete records without mixing providers', () => isolated(async opts => {
    const file = path.join(opts.dataDir, 'quota-cache.json');
    const history = [{ ts: Date.now(), gemini: 0, thirdParty: null }];
    const load = lastRealSnapshot => {
      fs.writeFileSync(file, JSON.stringify({ version: 1, lastRealSnapshot, history }));
      return new QuotaService(opts).getSnapshot();
    };
    const primary = { id: 'gemini-5h', remainingPercent: 0 };
    const compact = load({ primary, groups: [], models: [] });
    assert.equal(compact.mode, 'cached');
    assert.equal(compact.primary.remainingPercent, 0);
    assert.equal(compact.gemini5h.remainingPercent, 0);
    const partial = load({
      primary, groups: [null, { buckets: [null, {}] }, { buckets: {} }], models: [null],
      secondary: { id: 'gemini-weekly', remainingPercent: 79 },
    });
    assert.deepEqual(partial.history, history);
    assert.equal(partial.secondary, null);
    assert.equal(partial.geminiWeekly.remainingPercent, 79);
    assert.deepEqual(partial.groups, []);
    assert.equal(load({ primary: { id: '3p-weekly', remainingPercent: 9 } }).primary, null);
    assert.equal(load({ mode: 'demo', primary }).mode, 'offline');
  }));

  await test('20. Real CLI launcher runs the isolated /usage shim with the expected arguments', () => isolated(async opts => {
    const win = process.platform === 'win32';
    const json = JSON.stringify(usage(19));
    const script = win
      ? '@echo off\r\nif not "%*"=="-p /usage --output-format json" exit /b 2\r\necho ' + json + '\r\n'
      : '#!/bin/sh\n[ "$*" = "-p /usage --output-format json" ] || exit 2\necho ' + "'" + json + "'\n";
    fs.writeFileSync(path.join(opts.dataDir, win ? 'agy.cmd' : 'agy'), script, { mode: 0o755 });
    const moduleUrl = new URL('../scripts/quota-service.mjs', import.meta.url).href;
    const probe = [
      'import { QuotaService } from ' + JSON.stringify(moduleUrl) + ';',
      'const q = new QuotaService({ dataDir: process.cwd(), lsAddress: "" });',
      'console.log(JSON.stringify(await q.refresh(true)));',
    ].join('\n');
    const env = { PATH: opts.dataDir };
    if (win) Object.assign(env, { SystemRoot: process.env.SystemRoot, ComSpec: process.env.ComSpec });
    const result = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', probe], {
      cwd: opts.dataDir, env, windowsHide: true, timeout: 5000, encoding: 'utf8',
    }));
    assert.equal(result.mode, 'live_cli', result.error);
    assert.equal(result.primary.remainingPercent, 19);
  }));

  await test('21. Smart expression triggers: review, anti-flicker, error streak, recovery victory, level-up & cozy idle', () => isolated(async (_, setTime) => {
    // Anchor at 12:00 local time (outside any time-of-day greeting window)
    const noon = new Date(2026, 5, 15, 12, 0, 0).getTime();
    setTime(noon);
    const q = snapshot(62);
    const p = new PersonaEngine();
    p.reactToQuota(q, { force: true });

    // 1) Read tool routes to agent_review with peek_code/inspect; rapid same-cat call within 1.5s does not flicker
    const rev1 = p.reactToHook({ event: 'PreToolUse', toolName: 'read_file', toolLabel: '审阅 app.cs' }, q);
    assert.equal(rev1.category, 'agent_review');
    assert.equal(rev1.badge, '认真审码');
    setTime(noon + 500);
    const rev2 = p.reactToHook({ event: 'PreToolUse', toolName: 'read_file', toolLabel: '审阅 models.cs' }, q);
    assert.equal(rev2, rev1, 'Same-category tool calls within 1.5s should not flicker');

    // 2) Category change (edit_file) switches immediately
    setTime(noon + 600);
    const edit = p.reactToHook({ event: 'PreToolUse', toolName: 'edit_file', toolLabel: '编辑 app.cs' }, q);
    assert.equal(edit.category, 'agent_coding');

    // 3) Consecutive errors escalate to agent_error_streak, then clean Stop triggers recovery victory!
    setTime(noon + 2000);
    const e1 = p.reactToHook({ event: 'PostToolUse', hasError: true }, q);
    assert.equal(e1.badge, '抓虫警戒');
    setTime(noon + 3000);
    const e2 = p.reactToHook({ event: 'PostToolUse', hasError: true }, q);
    assert.equal(e2.badge, '连环抓虫');
    setTime(noon + 5000);
    const win = p.reactToHook({ event: 'Stop', hasError: false }, q);
    assert.equal(win.category, 'agent_done');
    assert.equal(win.badge, '破障收工');

    // 4) Long/multi-step task completion triggers 大功告成
    setTime(noon + 35_000);
    p.advanceTime(q);
    p.reactToHook({ event: 'PreToolUse', toolName: 'edit_file', toolLabel: '编辑 A' }, q);
    setTime(noon + 90_000);
    const longDone = p.reactToHook({ event: 'Stop', hasError: false }, q);
    assert.equal(longDone.category, 'agent_done');
    assert.equal(longDone.badge, '大功告成');

    // 5) Affection level-up celebration (Lv.1 -> Lv.2 at score 8)
    setTime(noon + 125_000);
    p.advanceTime(q);
    p.petCount = 3; // score = 6
    const lvlUp = p.reactToInteraction('pet', q); // score = 8 -> Lv.2
    assert.equal(lvlUp.category, 'affection_levelup');
    assert.equal(lvlUp.badge, '羁绊升级');

    // 6) Long idle (>= 10 min) enters idle_cozy; crossing into 14:00 triggers afternoon greeting once
    setTime(noon + 125_000 + 10_000);
    const settled = p.advanceTime(q); // settles quietly back to quota_steady
    assert.equal(settled.silent, true, 'Settling back to idle after interaction should be silent');
    setTime(noon + 125_000 + 10_000 + 11 * 60_000);
    const cozy = p.advanceTime(q);
    assert.equal(cozy.category, 'idle_cozy');
    assert.equal(cozy.badge, '惬意摸鱼');
    assert.ok(!cozy.silent, 'Cozy idle expression change should not be silent');

    const twoPm = new Date(2026, 5, 15, 14, 5, 0).getTime();
    setTime(twoPm);
    const tea = p.advanceTime(q);
    assert.equal(tea.category, 'time_afternoon');
    assert.equal(tea.badge, '下午茶');
    assert.ok(!tea.silent, 'Time-of-day greeting should not be silent');

    // 7) 45+ minutes continuous coding triggers warm break care (idle_care) upon settling
    p.continuousWorkMs = 46 * 60_000;
    p.reactToHook({ event: 'Stop', hasError: false }, q);
    setTime(twoPm + 26_000);
    const care = p.advanceTime(q);
    assert.equal(care.category, 'idle_care');
    assert.equal(care.badge, '暖心护肝');
    assert.ok(!care.silent, 'Warm break care reminder should not be silent');
  }));

  await test('22. Settings management: clamping, dynamic polling reschedule, custom cozy/care timers, position & default reset', () => isolated(async (opts, setTime) => {
    const noon = new Date(2026, 5, 15, 12, 0, 0).getTime();
    setTime(noon);
    const hub = createWidgetRuntime(opts);
    try {
      hub.startBackgroundPolling();
      const init = await hub.getFullState();
      assert.equal(init.settings.quotaPollSec, 30);
      assert.equal(init.settings.activityPollSec, 3);
      assert.equal(init.settings.widgetPollSec, 2);
      assert.equal(init.settings.idleCozyMin, 10);
      assert.equal(init.settings.workCareMin, 45);
      assert.equal(init.settings.bubbleHoldSec, 5);
      assert.equal(hub.getPollingStatus().quotaPollMs, 30_000);
      assert.equal(hub.getPollingStatus().activityPollMs, 3_000);

      // Clamping & live timer rescheduling
      const clamped = await hub.handleConfig({
        personaId: 'tsundere',
        quotaPollSec: 4,
        activityPollSec: 99,
        widgetPollSec: 0,
        idleCozyMin: 0,
        workCareMin: 0,
        bubbleHoldSec: 99,
        scale: 0.2,
        opacity: 2.5,
        topmost: false,
        autoHideFullscreen: true,
        left: 120,
        top: 240,
      });
      assert.equal(clamped.settings.quotaPollSec, 10);
      assert.equal(clamped.settings.activityPollSec, 30);
      assert.equal(clamped.settings.widgetPollSec, 1);
      assert.equal(clamped.settings.idleCozyMin, 0);
      assert.equal(clamped.settings.workCareMin, 0);
      assert.equal(clamped.settings.bubbleHoldSec, 15);
      assert.equal(clamped.settings.scale, 0.65);
      assert.equal(clamped.settings.opacity, 1.0);
      assert.equal(clamped.settings.topmost, false);
      assert.equal(clamped.settings.autoHideFullscreen, true);
      assert.equal(hub.getPollingStatus().quotaPollMs, 10_000);
      assert.equal(hub.getPollingStatus().activityPollMs, 30_000);
      assert.equal(hub.getPollingStatus().cacheTtlMs, 8_000);

      // Disabled idleCozyMin=0 & workCareMin=0 stay silent during long idle & work
      const q = snapshot(80);
      hub.personaEngine.reactToQuota(q, { force: true });
      hub.personaEngine.continuousWorkMs = 90 * 60_000;
      hub.personaEngine.reactToHook({ event: 'Stop', hasError: false }, q);
      setTime(noon + 30_000);
      const settled = hub.personaEngine.advanceTime(q);
      assert.equal(settled.category, 'quota_abundant');
      assert.equal(settled.silent, true);
      setTime(noon + 40 * 60_000);
      assert.equal(hub.personaEngine.advanceTime(q).category, 'quota_abundant');

      // Re-enabling idleCozyMin=5 triggers cozy after 5 minutes
      await hub.handleConfig({ idleCozyMin: 5 });
      hub.personaEngine.idleSinceAt = noon + 40 * 60_000;
      hub.personaEngine.lastCozyAt = 0;
      setTime(noon + 46 * 60_000);
      assert.equal(hub.personaEngine.advanceTime(q).category, 'idle_cozy');

      // Persist affection & reload from disk
      await hub.handleInteract({ action: 'pet' });
      await hub.handleInteract({ action: 'feed' });
      const seqBefore = (await hub.getFullState()).settings.positionSeq;
      const posReset = await hub.handleConfig({ resetPosition: true });
      assert.equal(posReset.settings.positionSeq, seqBefore + 1);
      assert.equal(posReset.settings.left, null);
      assert.equal(posReset.settings.top, null);
      assert.equal(posReset.settings.anchorX, 0.96);

      // Reload runtime from disk to verify persistence
      hub.stop();
      const reloaded = createWidgetRuntime(opts);
      try {
        const s2 = (await reloaded.getFullState()).settings;
        assert.equal(s2.quotaPollSec, 10);
        assert.equal(s2.activityPollSec, 30);
        assert.equal(s2.widgetPollSec, 1);
        assert.equal(s2.idleCozyMin, 5);
        assert.equal(s2.personaId, 'tsundere');
        assert.equal(s2.petCount, 1);
        assert.equal(s2.feedCount, 1);

        // Reset defaults restores tunables while keeping persona & affection!
        const afterReset = await reloaded.handleConfig({ resetDefaults: true });
        assert.equal(afterReset.settings.quotaPollSec, 30);
        assert.equal(afterReset.settings.activityPollSec, 3);
        assert.equal(afterReset.settings.widgetPollSec, 2);
        assert.equal(afterReset.settings.idleCozyMin, 10);
        assert.equal(afterReset.settings.workCareMin, 45);
        assert.equal(afterReset.settings.bubbleHoldSec, 5);
        assert.equal(afterReset.settings.scale, 1.0);
        assert.equal(afterReset.settings.topmost, true);
        assert.equal(afterReset.settings.autoHideFullscreen, false);
        assert.equal(afterReset.settings.personaId, 'tsundere');
        assert.equal(afterReset.settings.petCount, 1);
        assert.equal(afterReset.settings.feedCount, 1);
      } finally { reloaded.stop(); }
    } finally { hub.stop(); }
  }));

  await test('23. Quota burn-rate forecast, 7-day history separation, and diagnostics', () => isolated(async (opts, setTime) => {
    const t0 = Date.UTC(2026, 6, 10, 10, 0, 0);
    setTime(t0);
    let pct = 80;
    const q = new QuotaService({
      ...opts,
      readCli: async () => ({
        groups: [{
          name: 'Gemini Models',
          buckets: [{
            id: 'gemini-5h',
            remainingFraction: pct / 100,
            resetTime: new Date(Date.now() + 3 * 3600_000).toISOString(),
          }],
        }],
      }),
    });
    await q.refresh(true);
    setTime(t0 + 30 * 60_000);
    pct = 65; // dropped 15% in 0.5h => 30%/h burn rate => 65 / 30 = ~2.17h < 3h reset => danger
    const snap = await q.refresh(true);
    assert.equal(snap.analytics.burnRatePerHour, 30);
    assert.equal(snap.analytics.survivalStatus, 'danger');
    assert.ok(snap.analytics.estimatedExhaustionMs > 0);
    assert.equal(snap.analytics.todayConsumedPct, 15);
    assert.ok(snap.history7d.length >= 2);
    assert.equal(snap.diagnostics.lastSource, 'live_cli');
    assert.equal(snap.diagnostics.errorCount, 0);

    // 24h history expires after 25h, while 7-day history retains samples!
    setTime(t0 + 26 * 3600_000);
    const later = q.getSnapshot();
    assert.deepEqual(later.history, []);
    assert.ok(later.history7d.length >= 2);
  }));

  await test('24. Pomodoro focus lifecycle awards affection & transitions to break, plus health reminders', () => isolated(async (opts, setTime) => {
    const t0 = new Date(2026, 5, 15, 11, 0, 0).getTime();
    setTime(t0);
    const hub = createWidgetRuntime(opts);
    try {
      const started = await hub.handleFocus({ action: 'start', focusMin: 25, breakMin: 5, label: '写测试' });
      assert.equal(started.focus.status, 'focus');
      assert.equal(started.persona.mood.badge, '番茄专注中');
      assert.equal(started.telemetry.recentEvents[0].badge, '开始专注');

      // Pause & resume preserves remaining time
      setTime(t0 + 5 * 60_000);
      const paused = await hub.handleFocus({ action: 'pause' });
      assert.equal(paused.focus.status, 'paused');
      assert.equal(paused.focus.remainingMs, 20 * 60_000);

      setTime(t0 + 7 * 60_000);
      const resumed = await hub.handleFocus({ action: 'resume' });
      assert.equal(resumed.focus.status, 'focus');

      // Finish focus => increments pomodorosToday, affection score +4, enters break
      const scoreBefore = resumed.persona.affection.score;
      setTime(t0 + 27 * 60_000 + 500);
      const done = await hub.getFullState();
      assert.equal(done.focus.status, 'break');
      assert.equal(done.focus.completedToday, 1);
      assert.equal(done.focus.focusMinutesToday, 25);
      assert.equal(done.persona.affection.score, scoreBefore + 4);
      assert.equal(done.latestAlert.kind, 'focus_complete');

      // Finish break => returns idle
      setTime(t0 + 32 * 60_000 + 1000);
      const backIdle = await hub.getFullState();
      assert.equal(backIdle.focus.status, 'idle');
      assert.equal(backIdle.latestAlert.kind, 'break_done');

      // Skipping focus moves to break WITHOUT awarding unearned completion credit
      await hub.handleFocus({ action: 'start', focusMin: 25, breakMin: 5, label: '跳过测试' });
      const afterSkip = await hub.handleFocus({ action: 'skip' });
      assert.equal(afterSkip.focus.status, 'break');
      assert.equal(afterSkip.focus.completedToday, 1, 'Skipping focus must not increment completedToday');
      assert.equal(afterSkip.persona.affection.score, scoreBefore + 4, 'Skipping focus must not award extra affection');
      await hub.handleFocus({ action: 'stop' });

      // Enable water reminder (30 min) and advance clock
      await hub.handleConfig({ waterReminderMin: 30 });
      setTime(t0 + 63 * 60_000);
      const hydrated = await hub.getFullState();
      assert.equal(hydrated.latestAlert.kind, 'water');
      assert.equal(hydrated.persona.mood.sticker, 'drink_water');
    } finally { hub.stop(); }
  }));

  await test('25. Telemetry report, expression favorites/pin, custom dialogue lines, theme & full backup roundtrip', () => isolated(async (opts, setTime) => {
    const t0 = new Date(2026, 5, 15, 12, 0, 0).getTime();
    setTime(t0);
    const hub = createWidgetRuntime(opts);
    try {
      // Telemetry hooks
      await hub.handleHook({ event: 'PreToolUse', toolName: 'edit_file', toolLabel: '编辑 index.html' });
      await hub.handleHook({ event: 'PostToolUse', hasError: true, toolName: 'run_command', toolLabel: '编译失败' });
      await hub.handleHook({ event: 'Stop', hasError: false });
      const st1 = await hub.getFullState();
      assert.equal(st1.telemetry.toolCounts.coding, 1);
      assert.equal(st1.telemetry.errorsSeen, 1);
      assert.equal(st1.telemetry.tasksCompleted, 1);
      assert.equal(st1.telemetry.bugsFixed, 1);
      assert.ok(st1.telemetry.recentEvents.length >= 3);

      // Favorites, pin & theme + explicit gallery pick smoothly updates pin
      await hub.handleConfig({ toggleFavoriteSticker: 'crown_queen', pinnedSticker: 'crown_queen', themeId: 'sakura_nebula' });
      const st2 = await hub.getFullState();
      assert.deepEqual(st2.settings.favoriteStickers, ['crown_queen']);
      assert.equal(st2.persona.pinnedSticker, 'crown_queen');
      assert.equal(st2.persona.mood.sticker, 'crown_queen');
      assert.equal(st2.settings.themeId, 'sakura_nebula');

      // Explicit say with custom sticker overrides pin temporarily; explicit gallery pick updates pin!
      const tempSay = await hub.handleInteract({ action: 'say', sticker: 'drink_water', text: '喝口水！' });
      assert.equal(tempSay.persona.mood.sticker, 'drink_water');
      await hub.handleInteract({ action: 'sticker', sticker: 'sunglasses_cool' });
      const afterPick = await hub.getFullState();
      assert.equal(afterPick.persona.pinnedSticker, 'sunglasses_cool');
      assert.equal(afterPick.persona.mood.sticker, 'sunglasses_cool');
      // Restore crown_queen pin for backup test below
      await hub.handleConfig({ pinnedSticker: 'crown_queen' });

      // Custom dialogue line add & delete
      const clRes = await hub.handleCustomLines({ action: 'add', category: 'interact_pet', sticker: 'crown_queen', text: '本王驾到！' });
      assert.equal(clRes.ok, true);
      assert.equal(clRes.customLines.length, 1);

      // Diagnostics endpoint
      const diag = hub.getDiagnostics();
      assert.equal(diag.ok, true);
      assert.ok(diag.polling.quotaPollMs > 0);

      // Export backup & restore into a brand new isolated data directory!
      await hub.handleInteract({ action: 'feed' });
      const backup = hub.exportBackup();
      assert.equal(backup.schemaVersion, 1);
      assert.equal(backup.settings.themeId, 'sakura_nebula');
      assert.equal(backup.customLines.length, 1);

      const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'gemini-restore-'));
      const hub2 = createWidgetRuntime({ ...opts, dataDir: dir2 });
      try {
        const restored = await hub2.importBackup(backup);
        assert.equal(restored.ok, true);
        assert.equal(restored.settings.themeId, 'sakura_nebula');
        assert.equal(restored.settings.feedCount, 1);
        assert.deepEqual(restored.settings.favoriteStickers, ['crown_queen']);
        assert.equal(restored.persona.pinnedSticker, 'crown_queen');
        assert.equal(restored.customLines.length, 1);
        assert.equal(restored.telemetry.bugsFixed, 1);
      } finally {
        hub2.stop();
        fs.rmSync(dir2, { recursive: true, force: true, maxRetries: 3 });
      }
    } finally { hub.stop(); }
  }));
}
