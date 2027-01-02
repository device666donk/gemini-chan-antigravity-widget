/**
 * Antigravity Quota Service
 * Clean, documented multi-source quota provider inspired by:
 * - olcanaskar/antigravity-usage-meter (official Sidecar LS RPC env vars)
 * - IberianSoldierPC/agy-usage-winwidget (official `agy -p "/usage" --output-format json` fallback & 24h history)
 * - kirigayakazima/dsh-antigravity-usage (last-known offline snapshot fallback)
 */

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { formatCountdown, classifyQuotaLevel } from './persona-engine.mjs';
import { writeJsonAtomic, writeJsonBatch } from './widget-store.mjs';

const execFileAsync = promisify(execFile);
const SERVICE_PREFIX = '/exa.language_server_pb.LanguageServerService/';
const REQUEST_TIMEOUT_MS = 8000;
const HISTORY_MS = 24 * 3600_000;
const SAMPLE_MS = 4 * 60_000;
const HISTORY_7D_MS = 7 * 24 * 3600_000;
const SAMPLE_7D_MS = 30 * 60_000;

export function getDataDir() {
  if (process.env.GEMINI_WIDGET_DATA_DIR) {
    fs.mkdirSync(process.env.GEMINI_WIDGET_DATA_DIR, { recursive: true });
    return process.env.GEMINI_WIDGET_DATA_DIR;
  }
  const base = process.platform === 'win32'
    ? (process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'))
    : path.join(os.homedir(), '.config');
  const dir = path.join(base, 'GeminiChanWidget');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function toNum(v, fallback = 0) {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return fallback;
}

// Missing fractions are unknown. In particular, a label alone carries no quota.
function readFraction(quota) {
  const value = toNum(quota?.remainingFraction ?? quota?.remaining_fraction, null);
  return value !== null && value >= 0 && value <= 1 ? value : null;
}

// Keep the familiar one-decimal format unless it would change the alert
// tier or turn a partial balance into an exact 0% or 100%.
function quotaPercent(fraction) {
  const pct = fraction * 100;
  const rounded = Math.round(fraction * 1000) / 10;
  if (rounded === 0 || rounded === 100 || classifyQuotaLevel(rounded) !== classifyQuotaLevel(pct)) {
    return Number(pct.toPrecision(12));
  }
  return rounded;
}

function usedPercent(remaining) {
  return Number((100 - remaining).toFixed(10));
}

function parseAddress(rawAddress) {
  const raw = String(rawAddress || '').trim();
  if (!raw) return null;
  if (/^https?:\/\//i.test(raw)) {
    const url = new URL(raw);
    return {
      host: url.hostname,
      port: Number(url.port || (url.protocol === 'https:' ? 443 : 80)),
      explicitProtocol: url.protocol.replace(':', ''),
    };
  }
  const lastColon = raw.lastIndexOf(':');
  if (lastColon > 0) {
    return {
      host: raw.slice(0, lastColon).replace(/^\[|\]$/g, ''),
      port: Number(raw.slice(lastColon + 1)),
      explicitProtocol: null,
    };
  }
  return { host: raw, port: 5387, explicitProtocol: null };
}

function isProtocolMismatch(err) {
  const code = String(err?.code || '');
  const msg = String(err?.message || '');
  return (
    code === 'EPROTO' ||
    code === 'ERR_SSL_WRONG_VERSION_NUMBER' ||
    code === 'ERR_SSL_PACKET_LENGTH_MISMATCH' ||
    /wrong version number|ssl|tls|socket hang up|http request to an https server/i.test(msg)
  );
}

function rpcRequestOnce(address, protocol, csrfToken, method, body = {}) {
  const payload = Buffer.from(JSON.stringify(body), 'utf8');
  const transport = protocol === 'https' ? https : http;
  return new Promise((resolve, reject) => {
    const req = transport.request(
      {
        host: address.host,
        port: address.port,
        path: SERVICE_PREFIX + method,
        method: 'POST',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        rejectUnauthorized: false,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': payload.length,
          'x-codeium-csrf-token': csrfToken || '',
        },
      },
      (res) => {
        const chunks = [];
        res.on('error', reject);
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          if (res.statusCode < 200 || res.statusCode >= 300) {
            reject(new Error(`${method} HTTP ${res.statusCode}: ${text.slice(0, 160)}`));
            return;
          }
          try {
            resolve(text ? JSON.parse(text) : {});
          } catch {
            reject(new Error(`${method} returned invalid JSON`));
          }
        });
      }
    );
    req.on('error', reject);
    req.end(payload);
  });
}

function providerOf(...labels) {
  for (const label of labels) {
    const gemini = /gemini|neon|carbon|hydrogen/i.test(label);
    const third = /3p|third|claude|gpt|anthropic|openai|opus|sonnet/i.test(label);
    if (gemini !== third) return gemini ? 'gemini' : 'third';
  }
  return null;
}

function formatBucketDisplayName(b, groupName = '') {
  const id = String(b.bucketId || b.bucket_id || b.id || '').toLowerCase();
  const win = String(b.window || '').toLowerCase();
  const rawName = String(b.displayName || b.display_name || b.name || 'Model Quota');
  const provider = providerOf(id, rawName, groupName);
  const isGemini = provider === 'gemini';
  const isThirdParty = provider === 'third';
  const prefix = isGemini ? 'Gemini' : isThirdParty ? 'Claude/GPT' : (groupName || 'Antigravity');

  if (id === 'gemini-5h' || (isGemini && win === '5h')) return 'Gemini · 5小时额度';
  if (id === 'gemini-weekly' || (isGemini && (win === 'weekly' || win === '7d'))) return 'Gemini · 每周额度';
  if (id === '3p-5h' || (isThirdParty && win === '5h')) return 'Claude/GPT · 5小时';
  if (id === '3p-weekly' || (isThirdParty && (win === 'weekly' || win === '7d'))) return 'Claude/GPT · 每周';
  if (groupName && !rawName.toLowerCase().includes(prefix.toLowerCase())) {
    const winLabel = win === '5h' ? '5小时' : (win === 'weekly' || win === '7d') ? '每周' : rawName;
    return `${prefix} · ${winLabel}`;
  }
  return rawName;
}

function buildBucket(b, groupName = '') {
  const frac = readFraction(b);
  if (frac === null) return null;
  const resetTime = b.resetTime || b.reset_time || null;
  const remainingPercent = quotaPercent(frac);
  return {
    id: String(b.bucketId || b.bucket_id || b.id || b.displayName || b.display_name || b.name || 'bucket'),
    name: formatBucketDisplayName(b, groupName),
    rawName: String(b.displayName || b.display_name || b.name || 'Model Quota'),
    description: String(b.description || ''),
    window: String(b.window || ''),
    remainingFraction: frac,
    remainingPercent,
    usedPercent: usedPercent(remainingPercent),
    resetTime,
    resetCountdown: resetTime ? formatCountdown(resetTime) : '动态周期',
    level: classifyQuotaLevel(remainingPercent),
  };
}

function normalizeGroups(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.filter(Boolean).map(g => {
    const name = String(g.displayName || g.display_name || g.name || 'Quota Group');
    const buckets = Array.isArray(g.buckets) ? g.buckets.map(b => buildBucket(b, name)).filter(Boolean) : [];
    return { name, description: String(g.description || ''), buckets };
  }).filter(g => g.buckets.length);
}

function windowOf(bucket) {
  const id = String(bucket.id).toLowerCase();
  if (id === 'gemini-5h' || id === '3p-5h') return '5h';
  if (id === 'gemini-weekly' || id === '3p-weekly') return 'weekly';
  const window = String(bucket.window).toLowerCase();
  return window === '7d' ? 'weekly' : window;
}

function pickPrimaryAndSecondary(groups, models) {
  // Only real time windows can populate the 5h and weekly fields. A model
  // balance may back the summary but must not impersonate a missing window.
  const buckets = groups.flatMap(g => g.buckets.map(b => ({ ...b, groupName: g.name })));
  const byProvider = provider => buckets
    .filter(b => providerOf(b.id, b.rawName, b.name, b.groupName) === provider)
    .sort((a, b) => (a.remainingFraction ?? a.remainingPercent / 100) -
      (b.remainingFraction ?? b.remainingPercent / 100) ||
      Number(windowOf(b) === '5h') - Number(windowOf(a) === '5h'));
  const fromModel = provider => {
    const m = models.find(item => providerOf(item.model, item.label) === provider);
    if (!m) return null;
    return {
      ...m, id: m.model || m.label, name: m.label, window: '',
      groupName: provider === 'gemini' ? 'Gemini' : 'Claude & GPT',
      description: '模型级实时额度', usedPercent: usedPercent(m.remainingPercent),
    };
  };
  const gemini = byProvider('gemini');
  return {
    primary: gemini[0] || fromModel('gemini'),
    secondary: byProvider('third')[0] || fromModel('third'),
    gemini5h: gemini.find(b => windowOf(b) === '5h') || null,
    geminiWeekly: gemini.find(b => windowOf(b) === 'weekly') || null,
  };
}

export function normalizeRpcQuota(quotaRaw, statusRaw) {
  const resp = quotaRaw?.response || quotaRaw || {};
  const us = statusRaw?.userStatus || statusRaw || {};
  const planInfo = us?.planStatus?.planInfo || {};

  const groups = normalizeGroups(resp.groups);
  const rawConfigs = us?.cascadeModelConfigData?.clientModelConfigs || [];
  const models = [];
  for (const c of Array.isArray(rawConfigs) ? rawConfigs : []) {
    const q = c?.quotaInfo ?? c?.quota_info;
    const frac = readFraction(q);
    if (frac === null) continue;
    const resetTime = q.resetTime || q.reset_time || null;
    const remainingPercent = quotaPercent(frac);
    models.push({
      label: String(c.label || c.modelOrAlias?.model || c.model || 'Model'),
      model: String(c.modelOrAlias?.model || c.model || ''),
      remainingFraction: frac,
      remainingPercent,
      resetTime,
      resetCountdown: resetTime ? formatCountdown(resetTime) : '动态周期',
      level: classifyQuotaLevel(remainingPercent),
    });
  }

  const { primary, secondary, gemini5h, geminiWeekly } = pickPrimaryAndSecondary(groups, models);

  return {
    mode: primary || secondary ? 'live_rpc' : 'offline',
    live: Boolean(primary || secondary),
    sourceLabel: primary || secondary ? 'Antigravity 实时连接' : '未同步到额度',
    description: String(resp.description || ''),
    account: {
      name: String(us.name || ''),
      tier: String(us?.userTier?.name || planInfo.planName || 'Antigravity'),
      planName: String(planInfo.planName || us?.userTier?.name || ''),
    },
    credits: {
      promptAvailable: toNum(us?.planStatus?.availablePromptCredits, 0),
      promptMonthly: toNum(planInfo.monthlyPromptCredits, 0),
      flowAvailable: toNum(us?.planStatus?.availableFlowCredits, 0),
      flowMonthly: toNum(planInfo.monthlyFlowCredits, 0),
    },
    groups,
    models,
    primary,
    secondary,
    gemini5h,
    geminiWeekly,
    fetchedAt: new Date().toISOString(),
    error: null,
  };
}

export function normalizeCliUsage(cliJson) {
  const data = cliJson?.command?.data || cliJson?.data || cliJson || {};
  const groups = normalizeGroups(data.groups);
  const { primary, secondary, gemini5h, geminiWeekly } = pickPrimaryAndSecondary(groups, []);
  return {
    mode: primary || secondary ? 'live_cli' : 'offline',
    live: Boolean(primary || secondary),
    sourceLabel: primary || secondary ? 'Antigravity CLI (/usage)' : '未同步到额度',
    description: String(data.description || ''),
    account: {
      name: '',
      tier: 'Antigravity CLI',
      planName: '',
    },
    credits: { promptAvailable: 0, promptMonthly: 0, flowAvailable: 0, flowMonthly: 0 },
    groups,
    models: [],
    primary,
    secondary,
    gemini5h,
    geminiWeekly,
    fetchedAt: new Date().toISOString(),
    error: null,
  };
}

export function buildDemoQuota(preset = 'abundant', customPct = null) {
  const presets = {
    abundant: { gem: 92, tp: 84, hrs: 4.3, label: '满血演示 · 充沛' },
    steady: { gem: 56, tp: 62, hrs: 2.8, label: '稳步演示 · 过半' },
    low: { gem: 24, tp: 31, hrs: 1.6, label: '偏低演示 · 预警' },
    critical: { gem: 9, tp: 15, hrs: 0.7, label: '告急演示 · 飙红' },
    exhausted: { gem: 0, tp: 4, hrs: 0.45, label: '掏空演示 · 429' },
  };
  if (!Object.hasOwn(presets, preset)) preset = 'abundant';
  const chosen = presets[preset];
  customPct = toNum(customPct, null);
  const gemPct = customPct !== null ? Math.max(0, Math.min(100, customPct)) : chosen.gem;
  const tpPct = customPct !== null ? Math.max(0, Math.min(100, Math.round(gemPct * 0.9))) : chosen.tp;
  const resetIso = new Date(Date.now() + chosen.hrs * 3600_000).toISOString();
  const weekIso = new Date(Date.now() + 3.4 * 24 * 3600_000).toISOString();

  const groups = [
    {
      name: 'Gemini Models',
      description: 'Gemini Pro / Flash · 反重力主力模型组',
      buckets: [
        buildBucket({
          id: 'gemini-5h',
          displayName: 'Gemini 5小时滑动窗口',
          description: '主力推理与代码生成窗口',
          window: '5h',
          remainingFraction: gemPct / 100,
          resetTime: resetIso,
        }, 'Gemini Models'),
        buildBucket({
          id: 'gemini-weekly',
          displayName: 'Gemini 每周总配额',
          description: '7天周期累计额度池',
          window: 'weekly',
          remainingFraction: Math.min(1, (gemPct + 8) / 100),
          resetTime: weekIso,
        }, 'Gemini Models'),
      ],
    },
    {
      name: 'Claude & GPT Models',
      description: 'Opus / Sonnet / GPT 扩展协作模型组',
      buckets: [
        buildBucket({
          id: '3p-weekly',
          displayName: '第三方模型配额',
          description: '跨模型协作共享配额',
          window: 'weekly',
          remainingFraction: tpPct / 100,
          resetTime: weekIso,
        }, 'Claude & GPT Models'),
      ],
    },
  ];

  const models = [
    {
      label: 'Gemini Pro (High)',
      model: 'gemini-pro-high',
      remainingFraction: gemPct / 100,
      remainingPercent: gemPct,
      resetTime: resetIso,
      resetCountdown: formatCountdown(resetIso),
      level: classifyQuotaLevel(gemPct),
    },
    {
      label: 'Gemini Flash',
      model: 'gemini-flash',
      remainingFraction: Math.min(1, (gemPct + 6) / 100),
      remainingPercent: Math.min(100, gemPct + 6),
      resetTime: resetIso,
      resetCountdown: formatCountdown(resetIso),
      level: classifyQuotaLevel(Math.min(100, gemPct + 6)),
    },
    {
      label: 'Claude Sonnet / Opus',
      model: 'claude-3p',
      remainingFraction: tpPct / 100,
      remainingPercent: tpPct,
      resetTime: weekIso,
      resetCountdown: formatCountdown(weekIso),
      level: classifyQuotaLevel(tpPct),
    },
  ];

  const { primary, secondary, gemini5h, geminiWeekly } = pickPrimaryAndSecondary(groups, models);
  return {
    mode: 'demo',
    live: false,
    demoPreset: preset,
    sourceLabel: `演示模式 (${chosen.label})`,
    description: '当前为演示数据。退出演示后会重新读取 Antigravity 或 agy CLI 的实际额度。',
    account: {
      name: 'Gemini 娘预览模式',
      tier: 'Demo Preview',
      planName: 'Antigravity Companion',
    },
    credits: {
      promptAvailable: Math.round(gemPct * 5),
      promptMonthly: 500,
      flowAvailable: Math.round(tpPct * 15),
      flowMonthly: 1500,
    },
    groups,
    models,
    primary,
    secondary,
    gemini5h,
    geminiWeekly,
    fetchedAt: new Date().toISOString(),
    error: null,
  };
}

function validPercent(value) {
  return Number.isFinite(value) && value >= 0 && value <= 100;
}

function restoreSnapshot(last) {
  if (!last || last.mode === 'demo' || last.demoMode) return null;
  const usable = item => validPercent(item?.remainingPercent);
  const groups = (Array.isArray(last.groups) ? last.groups : [])
    .filter(group => Array.isArray(group?.buckets))
    .map(group => ({ ...group, buckets: group.buckets.filter(usable) }))
    .filter(group => group.buckets.length);
  const models = (Array.isArray(last.models) ? last.models : []).filter(usable);
  // Version 1 sometimes copied a second Gemini window into secondary.
  // Re-select by provider, keeping compact caches that only stored a summary.
  const fields = pickPrimaryAndSecondary(groups, models);
  const summary = [last.primary, last.secondary, last.gemini5h, last.geminiWeekly].filter(usable);
  const provider = b => providerOf(b.id, b.rawName, b.name, b.groupName);
  const gemini = summary.filter(b => provider(b) === 'gemini');
  const primary = fields.primary || (usable(last.primary) && provider(last.primary) !== 'third'
    ? last.primary : gemini[0]);
  if (!primary) return null;
  return {
    ...last, groups, models, primary,
    secondary: fields.secondary || summary.find(b => provider(b) === 'third') || null,
    gemini5h: fields.gemini5h || gemini.find(b => windowOf(b) === '5h') || null,
    geminiWeekly: fields.geminiWeekly || gemini.find(b => windowOf(b) === 'weekly') || null,
  };
}

// Keep the most recent measurement in each four-minute interval. Evict by
// elapsed time, even on offline reads when no new measurement is appended.
function recentHistory(points, now, duration = HISTORY_MS, interval = SAMPLE_MS) {
  const intervals = new Map();
  for (const point of points) {
    if (!point || !Number.isFinite(point.ts) || point.ts < now - duration || point.ts > now ||
        !validPercent(point.gemini)) continue;
    const key = Math.floor(point.ts / interval);
    if (intervals.has(key) && intervals.get(key).ts > point.ts) continue;
    const sample = {
      ts: point.ts, gemini: point.gemini,
      thirdParty: validPercent(point.thirdParty) ? point.thirdParty : null,
    };
    // Untagged legacy samples remain visible on charts, but their window is unknown.
    for (const field of ['gemini5h', 'geminiWeekly']) {
      if (validPercent(point[field])) sample[field] = point[field];
    }
    intervals.set(key, sample);
  }
  return [...intervals.values()].sort((a, b) => a.ts - b.ts);
}

function recentHistory7d(points, now) {
  return recentHistory(points, now, HISTORY_7D_MS, SAMPLE_7D_MS);
}

export function computeQuotaAnalytics(history, primary, now = Date.now()) {
  const pts = Array.isArray(history) ? history : [];
  const remaining = validPercent(primary?.remainingPercent) ? primary.remainingPercent : null;

  // Today's local midnight bounds
  const todayStart = new Date(now);
  todayStart.setHours(0, 0, 0, 0);
  const midnightMs = todayStart.getTime();

  let todayConsumedPct = 0;
  let todayPeakPct = null;
  let todayLowPct = null;
  let lastResetAt = null;

  for (let i = 0; i < pts.length; i++) {
    const cur = pts[i];
    if (i > 0) {
      const prev = pts[i - 1];
      const delta = cur.gemini - prev.gemini;
      if (delta >= 20) lastResetAt = cur.ts;
      if (cur.ts >= midnightMs && delta < 0) {
        todayConsumedPct += Math.abs(delta);
      }
    }
    if (cur.ts >= midnightMs) {
      if (todayPeakPct === null || cur.gemini > todayPeakPct) todayPeakPct = cur.gemini;
      if (todayLowPct === null || cur.gemini < todayLowPct) todayLowPct = cur.gemini;
    }
  }
  if (remaining !== null) {
    if (todayPeakPct === null || remaining > todayPeakPct) todayPeakPct = remaining;
    if (todayLowPct === null || remaining < todayLowPct) todayLowPct = remaining;
  }

  // Recent burn rate (last 2 hours, never spanning backwards across a quota reset jump >= +15%)
  const windowStart = now - 2 * 3600_000;
  const recent = pts.filter((p) => p.ts >= windowStart && p.ts <= now);
  let burnRatePerHour = 0;
  if (recent.length >= 2) {
    let segStartIdx = recent.length - 1;
    let totalDrop = 0;
    for (let i = recent.length - 1; i > 0; i--) {
      const diff = recent[i].gemini - recent[i - 1].gemini;
      if (diff >= 15) break; // stop at quota reset
      if (diff < 0) totalDrop += Math.abs(diff);
      segStartIdx = i - 1;
    }
    const spanMs = recent[recent.length - 1].ts - recent[segStartIdx].ts;
    if (spanMs >= 60_000 && totalDrop > 0) {
      burnRatePerHour = Math.round((totalDrop / (spanMs / 3600_000)) * 10) / 10;
    }
  }

  const resetMs = primary?.resetTime ? (Date.parse(String(primary.resetTime)) - now) : null;
  let estimatedExhaustionMs = null;
  let estimatedExhaustionLabel = remaining === null ? '等待采样' : (remaining <= 0.5 ? '已耗尽' : '消耗平稳');
  let survivalStatus = remaining === null ? 'idle' : (remaining <= 0.5 ? 'exhausted' : 'idle');

  if (remaining !== null && remaining > 0.5 && burnRatePerHour >= 0.5) {
    estimatedExhaustionMs = Math.round((remaining / burnRatePerHour) * 3600_000);
    estimatedExhaustionLabel = `约 ${formatCountdown(estimatedExhaustionMs)}`;
    if (Number.isFinite(resetMs) && resetMs > 0) {
      if (estimatedExhaustionMs < resetMs * 0.88) survivalStatus = 'danger';
      else if (estimatedExhaustionMs < resetMs * 1.15) survivalStatus = 'tight';
      else survivalStatus = 'safe';
    } else {
      survivalStatus = 'safe';
    }
  }

  return {
    burnRatePerHour,
    estimatedExhaustionMs,
    estimatedExhaustionLabel,
    survivalStatus,
    todayConsumedPct: Math.round(todayConsumedPct * 10) / 10,
    todayPeakPct: todayPeakPct !== null ? Math.round(todayPeakPct * 10) / 10 : null,
    todayLowPct: todayLowPct !== null ? Math.round(todayLowPct * 10) / 10 : null,
    lastResetAt,
  };
}

function offlineSnapshot(last, error = null) {
  if (last) {
    return { ...last, mode: 'cached', live: false, sourceLabel: error ? '离线缓存快照' : '上次同步快照', error };
  }
  return {
    mode: 'offline', live: false, sourceLabel: '未同步到额度', fetchedAt: null,
    description: '暂无可用额度数据', account: {}, credits: {}, groups: [], models: [],
    primary: null, secondary: null, gemini5h: null, geminiWeekly: null, error,
  };
}

export class QuotaService {
  constructor(opts = {}) {
    this.dataDir = opts.dataDir || getDataDir();
    this.cacheFile = path.join(this.dataDir, 'quota-cache.json');
    this.lsAddress = String(opts.lsAddress ?? process.env.ANTIGRAVITY_LS_ADDRESS ?? '').trim();
    this.csrfToken = String(opts.csrfToken ?? process.env.ANTIGRAVITY_CSRF_TOKEN ?? '').trim();
    this.readCli = opts.readCli ?? (() => this.#probeAgyCli());
    this.resolvedProtocol = null;
    this.demoMode = false;
    this.lastFetchAt = 0;
    this.cacheTtlMs = Math.max(3000, Number(opts.cacheTtlMs) || 25000);
    this.inFlight = null;
    this.revision = 0;
    this.lastLatencyMs = null;
    this.lastSuccessAt = null;
    this.lastError = null;
    this.lastSource = 'none';
    this.fetchCount = 0;
    this.errorCount = 0;

    const disk = this.#loadDisk();
    this.lastRealSnapshot = disk.lastRealSnapshot || null;
    this.history = Array.isArray(disk.history) ? disk.history : [];
    this.history7d = Array.isArray(disk.history7d) ? disk.history7d : [];
    this.currentSnapshot = offlineSnapshot(this.lastRealSnapshot);
  }

  #loadDisk() {
    try {
      if (fs.existsSync(this.cacheFile)) {
        const parsed = JSON.parse(fs.readFileSync(this.cacheFile, 'utf8'));
        if (parsed && typeof parsed === 'object') {
          const now = Date.now();
          const history = recentHistory(Array.isArray(parsed.history) ? parsed.history : [], now);
          const raw7d = Array.isArray(parsed.history7d) ? parsed.history7d : history;
          const history7d = recentHistory7d(raw7d, now);
          return { lastRealSnapshot: restoreSnapshot(parsed.lastRealSnapshot), history, history7d };
        }
      }
    } catch {
      // ignore corrupted cache
    }
    return { lastRealSnapshot: null, history: [], history7d: [] };
  }

  cacheRecord(history = this.history, history7d = this.history7d) {
    return {
      version: 3, updatedAt: new Date().toISOString(),
      lastRealSnapshot: this.lastRealSnapshot, history, history7d,
    };
  }

  #accept(snapshot, latencyMs = null) {
    const now = Date.now();
    this.currentSnapshot = this.lastRealSnapshot = snapshot;
    this.lastFetchAt = now;
    this.lastSuccessAt = now;
    this.lastError = null;
    this.lastSource = snapshot.mode || 'live_rpc';
    if (Number.isFinite(latencyMs)) this.lastLatencyMs = Math.max(0, Math.round(latencyMs));
    const sample = {
      ts: now, gemini: snapshot.primary.remainingPercent,
      gemini5h: snapshot.gemini5h?.remainingPercent,
      geminiWeekly: snapshot.geminiWeekly?.remainingPercent,
      thirdParty: snapshot.secondary?.remainingPercent ?? null,
    };
    this.history = recentHistory([...this.history, sample], now);
    this.history7d = recentHistory7d([...this.history7d, sample], now);
    try {
      writeJsonAtomic(this.cacheFile, this.cacheRecord());
      this.lastCacheError = null;
    } catch (err) {
      // A storage error does not invalidate an otherwise valid live reading.
      this.lastCacheError = err.message;
    }
    return this.getSnapshot();
  }

  importHistory(history24h, history7d, otherFiles = []) {
    const now = Date.now();
    const history = recentHistory(history24h ?? history7d ?? [], now);
    const week = recentHistory7d(history7d ?? history24h ?? [], now);
    writeJsonBatch([...otherFiles, [this.cacheFile, this.cacheRecord(history, week)]]);
    this.invalidatePending();
    this.history = history;
    this.history7d = week;
    this.lastCacheError = null;
  }

  getDiagnostics() {
    const parsed = parseAddress(this.lsAddress);
    return {
      lsConfigured: Boolean(this.lsAddress),
      lsHost: parsed ? `${parsed.host}:${parsed.port}` : null,
      protocol: this.resolvedProtocol || parsed?.explicitProtocol || 'auto',
      lastSource: this.lastSource,
      lastLatencyMs: this.lastLatencyMs,
      lastSuccessAt: this.lastSuccessAt,
      lastError: this.lastError,
      lastCacheError: this.lastCacheError ?? null,
      cacheTtlMs: this.cacheTtlMs,
      fetchCount: this.fetchCount,
      errorCount: this.errorCount,
      history24hCount: this.history.length,
      history7dCount: this.history7d.length,
    };
  }

  setCacheTtlMs(ms) {
    const val = Number(ms);
    if (Number.isFinite(val)) {
      this.cacheTtlMs = Math.max(3000, Math.min(240_000, Math.round(val)));
    }
  }

  invalidatePending() {
    this.revision++;
    this.inFlight = null;
    this.lastFetchAt = 0;
  }

  configureConnection({ lsAddress, csrfToken }) {
    const address = typeof lsAddress === 'string' ? lsAddress.trim() : this.lsAddress;
    const token = typeof csrfToken === 'string' ? csrfToken.trim() : this.csrfToken;
    if (address === this.lsAddress && token === this.csrfToken) return false;
    this.invalidatePending();
    this.lsAddress = address;
    this.csrfToken = token;
    this.resolvedProtocol = null;
    if (!this.demoMode) this.currentSnapshot = offlineSnapshot(this.lastRealSnapshot);
    return true;
  }

  setDemoMode(enabled, preset = 'abundant', customPct = null) {
    this.invalidatePending();
    this.demoMode = Boolean(enabled);
    this.currentSnapshot = this.demoMode
      ? buildDemoQuota(preset, customPct)
      : offlineSnapshot(this.lastRealSnapshot);
    return this.getSnapshot();
  }

  async #callLsRpc(method, body = {}) {
    const revision = this.revision;
    const address = parseAddress(this.lsAddress);
    if (!address || !address.port) {
      throw new Error('ANTIGRAVITY_LS_ADDRESS not configured');
    }
    const protocols = address.explicitProtocol
      ? [address.explicitProtocol]
      : this.resolvedProtocol
        ? [this.resolvedProtocol]
        : ['http', 'https'];

    let lastErr;
    for (const proto of protocols) {
      try {
        const res = await rpcRequestOnce(address, proto, this.csrfToken, method, body);
        if (this.revision === revision) this.resolvedProtocol = proto;
        return res;
      } catch (err) {
        lastErr = err;
        if (revision !== this.revision || address.explicitProtocol || !isProtocolMismatch(err)) break;
      }
    }
    throw lastErr;
  }

  async #probeAgyCli() {
    const args = ['-p', '/usage', '--output-format', 'json'];
    const options = { timeout: 9000, windowsHide: true, maxBuffer: 2 * 1024 * 1024 };
    let result;
    try {
      result = await execFileAsync('agy', args, options);
    } catch (err) {
      if (process.platform !== 'win32' || err.code !== 'ENOENT') throw err;
      // Node cannot execFile a .cmd shim directly. Only the fixed /usage
      // command goes through cmd.exe when the native executable is absent.
      result = await execFileAsync(process.env.ComSpec || 'cmd.exe', ['/d', '/c', 'agy.cmd', ...args], options);
    }
    return JSON.parse(result.stdout.replace(/^\uFEFF/, ''));
  }

  async fetchActivitySummary() {
    if (!this.lsAddress) return null;
    try {
      const res = await this.#callLsRpc('GetAllCascadeTrajectories', {});
      const map = res?.trajectorySummaries || {};
      let runningCount = 0;
      let waitingCount = 0;
      let latestRunningTs = 0;
      let activeTitle = '';

      for (const summary of Object.values(map)) {
        if (!summary || summary.killed) continue;
        const st = String(summary.status || '');
        const modMs = Date.parse(summary.lastModifiedTime || '') || 0;
        if (/RUNNING|IN_PROGRESS|STREAMING/i.test(st)) {
          runningCount += 1;
          if (modMs >= latestRunningTs) {
            latestRunningTs = modMs;
            activeTitle = String(summary?.annotations?.title || summary.summary || '').replace(/\s+/g, ' ').trim().slice(0, 22);
          }
        } else if (/WAITING/i.test(st)) {
          waitingCount += 1;
        }
      }

      return {
        runningCount,
        waitingCount,
        activeTitle,
        isWorking: runningCount > 0,
        ts: Date.now(),
      };
    } catch {
      return null;
    }
  }

  async refresh(force = false) {
    if (this.demoMode) return this.getSnapshot();
    if (this.inFlight) return this.inFlight;
    if (!force && this.lastFetchAt && Date.now() - this.lastFetchAt < this.cacheTtlMs) {
      return this.getSnapshot();
    }

    const task = this.#refreshReal(this.revision);
    this.inFlight = task;
    try {
      return await task;
    } finally {
      // A mode or connection change may already have started a newer fetch.
      if (this.inFlight === task) this.inFlight = null;
    }
  }

  async #refreshReal(revision) {
    const startedAt = Date.now();
    this.fetchCount++;
    const errors = [];
    let partial = null;
    if (this.lsAddress) {
      const [quota, status] = await Promise.allSettled([
        this.#callLsRpc('RetrieveUserQuotaSummary'),
        this.#callLsRpc('GetUserStatus'),
      ]);
      if (revision !== this.revision) return this.getSnapshot();
      for (const result of [quota, status]) {
        if (result.status === 'rejected') errors.push(result.reason?.message || 'RPC 请求失败');
      }
      const snap = normalizeRpcQuota(
        quota.value?.code ? null : quota.value,
        status.value?.code ? null : status.value
      );
      if (snap.primary) return this.#accept(snap, Date.now() - startedAt);
      if (snap.secondary) partial = snap;
      errors.push('RPC 未提供有效 Gemini 额度');
    }

    try {
      const cli = await this.readCli();
      if (revision !== this.revision) return this.getSnapshot();
      const snap = normalizeCliUsage(cli);
      if (snap.primary) return this.#accept(snap, Date.now() - startedAt);
      if (!partial && snap.secondary) partial = snap;
      errors.push('CLI 未提供有效 Gemini 额度');
    } catch (err) {
      errors.push(err?.code === 'ENOENT' ? 'agy CLI not in PATH' : (err?.message || 'agy CLI failed'));
    }
    if (revision !== this.revision) return this.getSnapshot();

    // A third-party-only balance is useful, but never replaces a Gemini cache.
    this.lastFetchAt = Date.now();
    this.errorCount++;
    const error = errors.join(' | ');
    this.lastError = error;
    this.lastSource = this.lastRealSnapshot ? 'cached' : 'offline';
    this.currentSnapshot = !this.lastRealSnapshot && partial
      ? { ...partial, error }
      : offlineSnapshot(this.lastRealSnapshot, error);
    return this.getSnapshot();
  }

  getSnapshot() {
    // Recompute live countdown strings on every read
    const snap = JSON.parse(JSON.stringify(this.currentSnapshot));
    for (const g of snap.groups || []) {
      for (const b of g.buckets || []) {
        if (b.resetTime) b.resetCountdown = formatCountdown(b.resetTime);
      }
    }
    for (const m of snap.models || []) {
      if (m.resetTime) m.resetCountdown = formatCountdown(m.resetTime);
    }
    if (snap.primary?.resetTime) {
      snap.primary.resetCountdown = formatCountdown(snap.primary.resetTime);
    }
    if (snap.secondary?.resetTime) {
      snap.secondary.resetCountdown = formatCountdown(snap.secondary.resetTime);
    }
    if (snap.gemini5h?.resetTime) {
      snap.gemini5h.resetCountdown = formatCountdown(snap.gemini5h.resetTime);
    }
    if (snap.geminiWeekly?.resetTime) {
      snap.geminiWeekly.resetCountdown = formatCountdown(snap.geminiWeekly.resetTime);
    }

    const now = Date.now();
    let history = this.history.filter(p => p.ts >= now - HISTORY_MS && p.ts <= now);
    let history7d = this.history7d.filter(p => p.ts >= now - HISTORY_7D_MS && p.ts <= now);
    // Demo points never enter the real series or inherit its values.
    if (this.demoMode && snap.mode === 'demo' && snap.primary) {
      const target = snap.primary.remainingPercent;
      const start = Math.min(100, Math.max(target + 14, 96));
      history = Array.from({ length: 12 }, (_, idx) => {
        const ratio = idx / 11;
        const wave = Math.sin(idx * 1.1) * 2.5;
        const gVal = Math.max(0, Math.min(100, Math.round((start - (start - target) * ratio + wave) * 10) / 10));
        const tVal = Math.max(0, Math.min(100, Math.round((gVal * 0.92) * 10) / 10));
        return { ts: now - (11 - idx) * 2 * 3600_000, gemini: gVal, thirdParty: tVal };
      });
      history[history.length - 1].gemini = target;

      history7d = Array.from({ length: 28 }, (_, idx) => {
        const ratio = idx / 27;
        const cycle = Math.sin(idx * 0.72) * 18 + Math.cos(idx * 0.35) * 8;
        const base = 68 - 18 * ratio + cycle;
        const gVal = Math.max(8, Math.min(100, Math.round(base * 10) / 10));
        const tVal = Math.max(6, Math.min(100, Math.round((gVal * 0.88 + 4) * 10) / 10));
        return { ts: now - (27 - idx) * 6 * 3600_000, gemini: gVal, thirdParty: tVal };
      });
      history7d[history7d.length - 1].gemini = target;
      history7d[history7d.length - 1].thirdParty = snap.secondary?.remainingPercent ?? Math.round(target * 0.9);
    }

    // Model-only readings can report exhaustion, but have no comparable time window.
    const field = snap.gemini5h ? 'gemini5h' : snap.geminiWeekly ? 'geminiWeekly' : null;
    const series = this.demoMode ? history : !field ? [] : history
      .filter(point => validPercent(point[field]))
      .map(point => ({ ts: point.ts, gemini: point[field] }));
    const analytics = computeQuotaAnalytics(series, field ? snap[field] : snap.primary, now);

    return {
      ...snap,
      demoMode: this.demoMode,
      hasLsConfig: Boolean(this.lsAddress),
      history,
      history7d,
      analytics,
      diagnostics: this.getDiagnostics(),
    };
  }
}
