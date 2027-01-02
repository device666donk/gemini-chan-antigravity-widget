/**
 * Gemini-chan Antigravity Widget — Unified Update-Resilient Sidecar & Local Hub
 *
 * Update-Persistence Architecture (survives every Antigravity Desktop update):
 * 1. Zero ASAR/binary patching: lives strictly inside ~/.gemini/config/plugins/gemini-chan-widget
 *    and stores all user state in %LOCALAPPDATA%\GeminiChanWidget.
 * 2. Zero-Downtime Sidecar Handoff: when Antigravity restarts after an update and boots this
 *    official sidecar, it sends a signed local handoff request (/api/internal/handoff) so any
 *    temporary standalone --hub-only process yields port 47920 seamlessly. The desktop WPF widget
 *    stays alive and reconnects automatically without restarting.
 * 3. Auto-Wake Desktop Widget: optionally wakes app/GeminiWidget.exe whenever Antigravity starts
 *    (sidecar boot & SessionStart hook), plus optional Windows Startup shortcut management.
 * 4. Resilient Sidecar SDK fallback: if a future Antigravity update relocates sidecar_sdk, a
 *    built-in loopback compat server still serves ANTIGRAVITY_SIDECAR_WEB_PORT cleanly.
 */

import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { PersonaEngine } from '../../scripts/persona-engine.mjs';
import { QuotaService, getDataDir } from '../../scripts/quota-service.mjs';
import { writeJsonAtomic, writeJsonBatch } from '../../scripts/widget-store.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = path.resolve(__dirname, '..', '..');
let PLUGIN_VERSION = '1.5.0';
try {
  PLUGIN_VERSION = JSON.parse(fs.readFileSync(path.join(PLUGIN_ROOT, 'plugin.json'), 'utf8')).version || PLUGIN_VERSION;
} catch {}
const HTML_PATH = path.join(__dirname, 'index.html');
const RIG_FILES = new Map([
  ['/gemini-rig-25d.js', [path.join(__dirname, 'gemini-rig-25d.js'), 'application/javascript']],
  ['/gemini-rig.svg', [path.join(PLUGIN_ROOT, 'assets', 'gemini-rig.svg'), 'image/svg+xml']],
  ['/rig-poses.json', [path.join(PLUGIN_ROOT, 'data', 'rig-poses.json'), 'application/json']],
  ['/levitate-portrait.png', [path.join(PLUGIN_ROOT, 'assets', 'levitate-portrait.png'), 'image/png']],
]);

function rigContentType(mime) {
  return mime === 'image/png' ? mime : mime + '; charset=utf-8';
}

export function registerRigPages(app, Response) {
  for (const [route, [file, mime]] of RIG_FILES) {
    app.page(route, () => new Response(fs.readFileSync(file), {
      contentType: rigContentType(mime),
      headers: { 'Cache-Control': 'no-cache' },
    }));
  }
}
const STICKERS_DIR = path.join(PLUGIN_ROOT, 'assets', 'stickers');
const LOGO_PATH = path.join(PLUGIN_ROOT, 'assets', 'logo.svg');
const WIDGET_EXE_PATH = path.join(PLUGIN_ROOT, 'app', 'GeminiWidget.exe');
const START_VBS_PATH = path.join(PLUGIN_ROOT, 'start-widget.vbs');
const OFFICIAL_PLUGINS_DIR = path.join(os.homedir(), '.gemini', 'config', 'plugins');

const HUB_HOST = '127.0.0.1';
const HUB_PORT = Number(process.env.GEMINI_WIDGET_PORT || 47920);

const VALID_THEMES = new Set(['starry_blue', 'sakura_nebula', 'aurora_emerald', 'obsidian_void']);

const DEFAULT_SETTINGS = {
  personaId: 'energetic',
  petCount: 0,
  feedCount: 0,
  focusCompleted: 0,
  topmost: true,
  compact: false,
  hideQuota: false,
  scale: 1.0,
  opacity: 0.98,
  showBubble: true,
  use25DRig: true,
  ambientChatterSec: 75,
  autoHideFullscreen: false,
  autoLaunchDesktop: true,
  onlyInAntigravity: true,
  anchorX: 0.96,
  anchorY: 0.95,
  left: null,
  top: null,
  quotaPollSec: 30,
  activityPollSec: 3,
  widgetPollSec: 2,
  idleCozyMin: 10,
  workCareMin: 45,
  bubbleHoldSec: 5,
  positionSeq: 0,
  themeId: 'starry_blue',
  alertThreshold5h: 20,
  alertThresholdWeekly: 15,
  notifyOnReset: true,
  soundEnabled: true,
  waterReminderMin: 0,
  stretchReminderMin: 0,
  favoriteStickers: [],
  pinnedSticker: null,
};

function localDayKey(ts = Date.now()) {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function emptyDailyStats(dayKey = localDayKey()) {
  return {
    dayKey,
    codingSec: 0,
    tasksCompleted: 0,
    bugsFixed: 0,
    errorsSeen: 0,
    interactionsToday: 0,
    pomodorosToday: 0,
    focusMinutesToday: 0,
    toolCounts: { coding: 0, review: 0, terminal: 0, searching: 0, thinking: 0 },
    recentEvents: [],
  };
}

function normalizeDailyStats(raw, now = Date.now()) {
  const today = localDayKey(now);
  if (!raw || typeof raw !== 'object' || raw.dayKey !== today) {
    return emptyDailyStats(today);
  }
  const base = emptyDailyStats(today);
  base.codingSec = Math.max(0, Number(raw.codingSec || 0));
  base.tasksCompleted = Math.max(0, Math.round(Number(raw.tasksCompleted || 0)));
  base.bugsFixed = Math.max(0, Math.round(Number(raw.bugsFixed || 0)));
  base.errorsSeen = Math.max(0, Math.round(Number(raw.errorsSeen || 0)));
  base.interactionsToday = Math.max(0, Math.round(Number(raw.interactionsToday || 0)));
  base.pomodorosToday = Math.max(0, Math.round(Number(raw.pomodorosToday || 0)));
  base.focusMinutesToday = Math.max(0, Math.round(Number(raw.focusMinutesToday || 0)));
  if (raw.toolCounts && typeof raw.toolCounts === 'object') {
    for (const k of Object.keys(base.toolCounts)) {
      base.toolCounts[k] = Math.max(0, Math.round(Number(raw.toolCounts[k] || 0)));
    }
  }
  if (Array.isArray(raw.recentEvents)) {
    base.recentEvents = raw.recentEvents
      .filter((e) => e && typeof e.text === 'string')
      .slice(0, 24)
      .map((e) => ({
        ts: Number(e.ts || now),
        icon: String(e.icon || '✦').slice(0, 4),
        badge: String(e.badge || '').slice(0, 20),
        text: String(e.text).slice(0, 120),
        category: String(e.category || 'info').slice(0, 32),
      }));
  }
  return base;
}

function clampInt(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function clampFloat(value, min, max, decimals, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  const factor = 10 ** decimals;
  return Math.round(Math.max(min, Math.min(max, n)) * factor) / factor;
}

function normalizeFavoriteStickers(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const id = String(item || '').trim();
    if (!id || !/^[a-z0-9_-]+$/i.test(id) || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= 100) break;
  }
  return out;
}

function normalizeSettings(raw = {}) {
  const merged = { ...DEFAULT_SETTINGS, ...(raw || {}) };
  merged.petCount = clampInt(merged.petCount, 0, 1_000_000, 0);
  merged.feedCount = clampInt(merged.feedCount, 0, 1_000_000, 0);
  merged.focusCompleted = clampInt(merged.focusCompleted, 0, 1_000_000, 0);
  merged.topmost = Boolean(merged.topmost);
  merged.compact = Boolean(merged.compact);
  merged.hideQuota = Boolean(merged.hideQuota);
  merged.showBubble = merged.showBubble !== false;
  merged.use25DRig = merged.use25DRig !== false;
  merged.autoHideFullscreen = Boolean(merged.autoHideFullscreen);
  merged.autoLaunchDesktop = merged.autoLaunchDesktop !== false;
  merged.onlyInAntigravity = merged.onlyInAntigravity !== false;
  merged.scale = clampFloat(merged.scale, 0.65, 1.8, 2, DEFAULT_SETTINGS.scale);
  merged.opacity = clampFloat(merged.opacity, 0.45, 1.0, 2, DEFAULT_SETTINGS.opacity);
  merged.anchorX = clampFloat(merged.anchorX, 0, 1, 4, DEFAULT_SETTINGS.anchorX);
  merged.anchorY = clampFloat(merged.anchorY, 0, 1, 4, DEFAULT_SETTINGS.anchorY);
  merged.left = merged.left === null || merged.left === undefined ? null : (Number.isFinite(Number(merged.left)) ? Number(merged.left) : null);
  merged.top = merged.top === null || merged.top === undefined ? null : (Number.isFinite(Number(merged.top)) ? Number(merged.top) : null);
  merged.quotaPollSec = clampInt(merged.quotaPollSec, 10, 300, DEFAULT_SETTINGS.quotaPollSec);
  merged.activityPollSec = clampInt(merged.activityPollSec, 1, 30, DEFAULT_SETTINGS.activityPollSec);
  merged.widgetPollSec = clampInt(merged.widgetPollSec, 1, 15, DEFAULT_SETTINGS.widgetPollSec);
  merged.idleCozyMin = clampInt(merged.idleCozyMin, 0, 60, DEFAULT_SETTINGS.idleCozyMin);
  merged.workCareMin = clampInt(merged.workCareMin, 0, 120, DEFAULT_SETTINGS.workCareMin);
  merged.bubbleHoldSec = clampInt(merged.bubbleHoldSec, 0, 15, DEFAULT_SETTINGS.bubbleHoldSec);
  merged.positionSeq = clampInt(merged.positionSeq, 0, 1_000_000, 0);
  merged.themeId = VALID_THEMES.has(merged.themeId) ? merged.themeId : DEFAULT_SETTINGS.themeId;
  merged.alertThreshold5h = clampInt(merged.alertThreshold5h, 0, 50, DEFAULT_SETTINGS.alertThreshold5h);
  merged.alertThresholdWeekly = clampInt(merged.alertThresholdWeekly, 0, 50, DEFAULT_SETTINGS.alertThresholdWeekly);
  merged.notifyOnReset = merged.notifyOnReset !== false;
  merged.soundEnabled = merged.soundEnabled !== false;
  merged.waterReminderMin = clampInt(merged.waterReminderMin, 0, 180, DEFAULT_SETTINGS.waterReminderMin);
  merged.stretchReminderMin = clampInt(merged.stretchReminderMin, 0, 180, DEFAULT_SETTINGS.stretchReminderMin);
  merged.favoriteStickers = normalizeFavoriteStickers(merged.favoriteStickers);
  merged.pinnedSticker = typeof merged.pinnedSticker === 'string' && /^[a-z0-9_-]+$/i.test(merged.pinnedSticker.trim())
    ? merged.pinnedSticker.trim()
    : null;
  return merged;
}

function quotaCacheTtlForPollSec(pollSec) {
  return Math.max(4000, Math.min(240_000, Math.round(pollSec * 1000 * 0.8)));
}

function getStartupShortcutPath() {
  if (process.platform !== 'win32') return null;
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  return path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'GeminiChanWidget.lnk');
}

export function isStartupShortcutEnabled() {
  const lnk = getStartupShortcutPath();
  return Boolean(lnk && fs.existsSync(lnk));
}

export function setStartupShortcut(enabled) {
  if (process.platform !== 'win32') {
    return { ok: false, enabled: false, error: '仅 Windows 支持登录自启快捷方式' };
  }
  const lnk = getStartupShortcutPath();
  try {
    if (!enabled) {
      if (fs.existsSync(lnk)) fs.unlinkSync(lnk);
      return { ok: true, enabled: false, path: lnk };
    }
    const target = fs.existsSync(START_VBS_PATH) ? START_VBS_PATH : WIDGET_EXE_PATH;
    const workDir = PLUGIN_ROOT;
    const icon = path.join(PLUGIN_ROOT, 'app', 'GeminiWidget.ico');
    const esc = (s) => String(s).replace(/'/g, "''");
    const ps = [
      "$ws = New-Object -ComObject WScript.Shell;",
      `$sc = $ws.CreateShortcut('${esc(lnk)}');`,
      `$sc.TargetPath = '${esc(target)}';`,
      `$sc.WorkingDirectory = '${esc(workDir)}';`,
      fs.existsSync(icon) ? `$sc.IconLocation = '${esc(icon)},0';` : '',
      "$sc.Description = 'Gemini 娘反重力挂件（更新免疫持久运行）';",
      "$sc.Save();",
    ].filter(Boolean).join(' ');
    execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', ps], {
      timeout: 6000,
      windowsHide: true,
    });
    return { ok: true, enabled: fs.existsSync(lnk), path: lnk };
  } catch (err) {
    return { ok: false, enabled: isStartupShortcutEnabled(), error: err?.message || String(err) };
  }
}

function readJsonSafe(filePath, fallback = null) {
  try {
    if (fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, 'utf8'));
    }
  } catch {
    // ignore corrupt JSON
  }
  return fallback;
}

function restoreFocus(raw) {
  const focusMin = clampInt(raw?.focusMin, 1, 120, 25);
  const breakMin = clampInt(raw?.breakMin, 1, 30, 5);
  const idle = {
    status: 'idle', pausedPhase: 'focus', focusMin, breakMin,
    mode: String(raw?.mode || (focusMin + '/' + breakMin)),
    label: String(raw?.label || '').slice(0, 40),
    startedAt: 0, endsAt: 0, remainingMs: focusMin * 60_000, totalMs: focusMin * 60_000,
  };
  if (!['focus', 'break', 'paused'].includes(raw?.status)) return idle;
  const pausedPhase = raw.pausedPhase === 'break' ? 'break' : 'focus';
  const phase = raw.status === 'paused' ? pausedPhase : raw.status;
  const totalMs = (phase === 'focus' ? focusMin : breakMin) * 60_000;
  if (!Number.isFinite(raw.startedAt) || !Number.isFinite(raw.endsAt) || raw.endsAt <= 0 ||
      !Number.isFinite(raw.remainingMs)) return idle;
  return {
    ...idle, status: raw.status, pausedPhase, totalMs,
    startedAt: raw.startedAt, endsAt: raw.endsAt,
    remainingMs: Math.max(0, Math.min(totalMs, raw.remainingMs)),
  };
}

function requestHandoff(port, token, reason = 'sidecar_takeover') {
  return new Promise((resolve) => {
    const body = Buffer.from(JSON.stringify({ token, reason }), 'utf8');
    const req = http.request(
      {
        hostname: HUB_HOST,
        port,
        path: '/api/internal/handoff',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Length': body.length,
        },
        timeout: 900,
      },
      (res) => {
        res.resume();
        resolve(res.statusCode === 200);
      }
    );
    req.on('timeout', () => { req.destroy(); resolve(false); });
    req.on('error', () => resolve(false));
    req.end(body);
  });
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function readJsonBody(req) {
  const maxBytes = 4 * 1024 * 1024;
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= maxBytes) chunks.push(chunk);
  }
  if (size > maxBytes) throw Object.assign(new Error('请求内容过大'), { statusCode: 413 });
  if (!size) return {};
  // Decode once so UTF-8 characters split across network packets stay intact.
  // A broken request must never fall back to a default interaction.
  let data;
  try { data = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw Object.assign(new Error('无效的 JSON 请求'), { statusCode: 400 }); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw Object.assign(new Error('请求内容必须为对象'), { statusCode: 400 });
  }
  return data;
}

export function createWidgetRuntime(opts = {}) {
  const dataDir = opts.dataDir || getDataDir();
  const settingsPath = path.join(dataDir, 'settings.json');
  const dailyStatsPath = path.join(dataDir, 'daily-stats.json');
  const customLinesPath = path.join(dataDir, 'custom-lines.json');
  const lockPath = path.join(dataDir, 'hub-lock.json');
  const hubRole = opts.hubRole || (process.env.ANTIGRAVITY_LS_ADDRESS ? 'sidecar' : 'standalone');
  const handoffToken = crypto.randomBytes(16).toString('hex');
  const exitOnHandoff = Boolean(opts.exitOnHandoff);
  const startedAtMs = Date.now();

  const focusPath = path.join(dataDir, 'focus.json');
  let settings, dailyStats, focusState, quotaService, personaEngine;
  let activeQuotaPollMs, activeActivityPollMs;

  function loadRuntimeState() {
    settings = normalizeSettings(readJsonSafe(settingsPath, {}));
    dailyStats = normalizeDailyStats(readJsonSafe(dailyStatsPath, null));
    focusState = restoreFocus(readJsonSafe(focusPath, null));
    activeQuotaPollMs = settings.quotaPollSec * 1000;
    activeActivityPollMs = settings.activityPollSec * 1000;
    quotaService = new QuotaService({
      dataDir, lsAddress: opts.lsAddress, csrfToken: opts.csrfToken, readCli: opts.readCli,
      cacheTtlMs: quotaCacheTtlForPollSec(settings.quotaPollSec),
    });
    personaEngine = new PersonaEngine(settings);
    personaEngine.setCustomLines(readJsonSafe(customLinesPath, []));
    personaEngine.setFocusActive(focusState.status === 'focus');
    personaEngine.reactToQuota(quotaService.getSnapshot(), { force: true });
  }
  loadRuntimeState();

  let lastHookEvent = null;
  let hubServer = null;
  let pollTimer = null;
  let activityTimer = null;
  let pollingActive = false;
  let stopped = false;
  let activityInFlight = false;
  let refreshJob = null;
  const stoppedResponse = Object.freeze({ ok: false, error: '挂件服务已交接' });
  let lastAutoLaunchAt = 0;
  let handoffOccurred = false;
  let lastWidgetPollAt = 0;

  let healthResumeAt = 0;
  // Health & quota alert tracking
  let lastWaterReminderAt = Date.now();
  let lastStretchReminderAt = Date.now();
  let alertEventSeq = 0;
  let latestAlertEvent = null;
  let alerted5hLow = false;
  let alertedWeeklyLow = false;
  let prevLive5hPct = null;

  // Live task telemetry tracking
  let activeTask = {
    runningCount: 0,
    waitingCount: 0,
    title: '',
    startedAt: 0,
  };
  let lastActivitySampleAt = 0;
  let lastHookLogAt = 0;

  function saveDailyStatsNow() {
    writeJsonAtomic(dailyStatsPath, dailyStats);
  }

  function ensureTodayStats(now = Date.now()) {
    const today = localDayKey(now);
    if (dailyStats.dayKey !== today) {
      dailyStats = emptyDailyStats(today);
    }
    return dailyStats;
  }

  function pushActivityEvent(icon, badge, text, category = 'info', now = Date.now()) {
    const stats = ensureTodayStats(now);
    stats.recentEvents.unshift({
      ts: now,
      icon: String(icon || '✦').slice(0, 4),
      badge: String(badge || '').slice(0, 20),
      text: String(text || '').slice(0, 120),
      category,
    });
    if (stats.recentEvents.length > 24) stats.recentEvents.length = 24;
  }

  function emitAlertEvent(kind, title, now = Date.now()) {
    alertEventSeq += 1;
    latestAlertEvent = { id: alertEventSeq, kind, title, ts: now };
    return latestAlertEvent;
  }

  function checkQuotaAlerts(snap) {
    if (!snap || snap.demoMode || !snap.live) return;
    const now = Date.now();
    const b5h = snap.gemini5h;
    const bWeek = snap.geminiWeekly;
    const pct5h = Number.isFinite(b5h?.remainingPercent) ? b5h.remainingPercent : null;
    const pctWeek = Number.isFinite(bWeek?.remainingPercent) ? bWeek.remainingPercent : null;

    if (pct5h !== null) {
      if (settings.notifyOnReset && prevLive5hPct !== null && pct5h - prevLive5hPct >= 25 && pct5h >= 80) {
        alerted5hLow = false;
        if (snap.primary?.level !== 'quota_exhausted') {
          personaEngine.reactToQuotaAlert('recovered', { pct: Math.round(pct5h) });
        }
        emitAlertEvent('quota_reset', `Gemini 额度已回血至 ${Math.round(pct5h)}% ✨`, now);
        pushActivityEvent('✨', '额度回血', `Gemini 5h 额度已回充至 ${Math.round(pct5h)}%`, 'quota', now);
        saveDailyStatsNow();
      } else if (settings.alertThreshold5h > 0 && pct5h <= settings.alertThreshold5h && !alerted5hLow) {
        alerted5hLow = true;
        personaEngine.reactToQuotaAlert('low_5h', {
          pct: Math.round(pct5h),
          threshold: settings.alertThreshold5h,
          reset: b5h?.resetCountdown || '--',
        });
        emitAlertEvent('quota_alert', `5小时额度低于 ${settings.alertThreshold5h}%（剩余 ${Math.round(pct5h)}%）`, now);
        pushActivityEvent('⚠', '额度预警', `5小时额度降至 ${Math.round(pct5h)}%`, 'alert', now);
        saveDailyStatsNow();
      } else if (settings.alertThreshold5h > 0 && pct5h >= settings.alertThreshold5h + 5) {
        alerted5hLow = false;
      }
      prevLive5hPct = pct5h;
    }

    if (pctWeek !== null) {
      if (settings.alertThresholdWeekly > 0 && pctWeek <= settings.alertThresholdWeekly && !alertedWeeklyLow) {
        alertedWeeklyLow = true;
        personaEngine.reactToQuotaAlert('low_weekly', {
          pct: Math.round(pctWeek),
          threshold: settings.alertThresholdWeekly,
        });
        emitAlertEvent('quota_alert', `每周额度低于 ${settings.alertThresholdWeekly}%（剩余 ${Math.round(pctWeek)}%）`, now);
        pushActivityEvent('⚠', '周额预警', `每周额度降至 ${Math.round(pctWeek)}%`, 'alert', now);
        saveDailyStatsNow();
      } else if (settings.alertThresholdWeekly > 0 && pctWeek >= settings.alertThresholdWeekly + 5) {
        alertedWeeklyLow = false;
      }
    }
  }

  function advanceFocusAndReminders(now = Date.now()) {
    ensureTodayStats(now);
    let statsDirty = false;
    const previousStats = dailyStats;
    const completed = focusState.status === 'focus' && now >= focusState.endsAt;
    const breakStart = completed ? focusState.endsAt : focusState.startedAt;
    const breakMs = focusState.breakMin * 60_000;
    const breakEnd = completed ? breakStart + breakMs : focusState.endsAt;
    const rested = (completed || focusState.status === 'break') && now >= breakEnd;

    if (completed || rested) {
      // Use the original deadline even if the computer slept through both phases.
      const totalMs = rested ? focusState.focusMin * 60_000 : breakMs;
      const next = {
        ...focusState, status: rested ? 'idle' : 'break', totalMs,
        startedAt: rested ? 0 : breakStart, endsAt: rested ? 0 : breakEnd,
        remainingMs: rested ? totalMs : breakEnd - now,
      };
      const files = [[focusPath, next]];
      dailyStats = { ...previousStats, recentEvents: previousStats.recentEvents.slice() };
      if (completed) {
        files.push([settingsPath, { ...settings, focusCompleted: personaEngine.focusCompleted + 1 }]);
        if (localDayKey(breakStart) === dailyStats.dayKey) {
          dailyStats.pomodorosToday += 1;
          dailyStats.focusMinutesToday += focusState.focusMin;
          pushActivityEvent('🍅', '番茄达标', `完成 ${focusState.focusMin} 分钟${focusState.label ? ' · ' + focusState.label : '专注'}`, 'focus', breakStart);
        }
      }
      if (rested && localDayKey(breakEnd) === dailyStats.dayKey) {
        pushActivityEvent('☕', '充电完毕', '番茄课间休息结束，元气满血归来', 'focus', breakEnd);
      }
      files.push([dailyStatsPath, dailyStats]);
      try {
        writeJsonBatch(files);
      } catch (err) {
        dailyStats = previousStats;
        throw err;
      }
      focusState = next;
      if (completed) {
        personaEngine.reactToFocus('complete', focusState);
        settings.focusCompleted = personaEngine.focusCompleted;
      }
      if (rested) {
        personaEngine.reactToFocus('break_done', focusState);
        emitAlertEvent('break_done', '休息结束，准备开启下一轮专注！', now);
      } else {
        emitAlertEvent('focus_complete', `完成 ${focusState.focusMin} 分钟番茄专注！休息 ${focusState.breakMin} 分钟`, now);
      }
      // Keep the focus result available through repeated client polls. Due health
      // reminders retain their original due times and are delivered afterwards.
      healthResumeAt = now + 15_000;
    }

    if (!quotaService.demoMode && focusState.status !== 'focus' && now >= healthResumeAt) {
      if (settings.waterReminderMin > 0 && now - lastWaterReminderAt >= settings.waterReminderMin * 60_000) {
        lastWaterReminderAt = now;
        personaEngine.reactToHealthReminder('water');
        emitAlertEvent('water', '喝水时间到！补充水分润润嗓子～', now);
        pushActivityEvent('💧', '喝水提醒', '记得喝一口水补充水分喵', 'health', now);
        statsDirty = true;
      } else if (settings.stretchReminderMin > 0 && now - lastStretchReminderAt >= settings.stretchReminderMin * 60_000) {
        lastStretchReminderAt = now;
        personaEngine.reactToHealthReminder('stretch');
        emitAlertEvent('stretch', '久坐拉伸时间到！起来伸个懒腰吧～', now);
        pushActivityEvent('🧘', '伸懒腰提醒', '起身放松肩颈，保护脊椎与视力', 'health', now);
        statsDirty = true;
      }
    }

    if (statsDirty) saveDailyStatsNow();
  }

  function getFocusSnapshot(now = Date.now()) {
    const remMs = (focusState.status === 'focus' || focusState.status === 'break')
      ? Math.max(0, focusState.endsAt - now)
      : focusState.remainingMs;
    return {
      ...focusState,
      remainingMs: remMs,
      completedToday: dailyStats.pomodorosToday,
      focusMinutesToday: dailyStats.focusMinutesToday,
      completedTotal: settings.focusCompleted,
    };
  }

  function getTelemetrySnapshot(now = Date.now()) {
    const stats = ensureTodayStats(now);
    const activeElapsedMs = activeTask.runningCount > 0 && activeTask.startedAt > 0
      ? Math.max(0, now - activeTask.startedAt)
      : 0;
    return {
      dayKey: stats.dayKey,
      codingMinutes: Math.round((stats.codingSec / 60) * 10) / 10,
      codingSec: Math.round(stats.codingSec),
      tasksCompleted: stats.tasksCompleted,
      bugsFixed: stats.bugsFixed,
      errorsSeen: stats.errorsSeen,
      interactionsToday: stats.interactionsToday,
      pomodorosToday: stats.pomodorosToday,
      focusMinutesToday: stats.focusMinutesToday,
      toolCounts: { ...stats.toolCounts },
      activeTask: {
        runningCount: activeTask.runningCount,
        waitingCount: activeTask.waitingCount,
        title: activeTask.title,
        startedAt: activeTask.startedAt,
        elapsedMs: activeElapsedMs,
      },
      recentEvents: stats.recentEvents.slice(0, 20),
    };
  }

  // Hooks and RPC polling change both the task state and the report. A failed
  // synchronous save must leave the terminal event eligible for a retry.
  function applyTaskUpdate(update) {
    const before = {
      dailyStats, activeTask, lastActivitySampleAt, lastHookEvent, lastHookLogAt,
      persona: personaEngine.checkpoint(),
    };
    dailyStats = { ...dailyStats, toolCounts: { ...dailyStats.toolCounts }, recentEvents: dailyStats.recentEvents.slice() };
    activeTask = { ...activeTask };
    try {
      return update();
    } catch (err) {
      ({ dailyStats, activeTask, lastActivitySampleAt, lastHookEvent, lastHookLogAt } = before);
      Object.assign(personaEngine, before.persona);
      throw err;
    }
  }

  // All terminal signals share the same task outcome. Count it once, independent
  // of the localized badge or the order of Stop, PostInvocation and RPC idle.
  function recordCompletion(previous, mood, now) {
    const result = personaEngine.lastCompletion;
    if (!result || result === previous || result.failed) return false;
    const stats = ensureTodayStats(now);
    stats.tasksCompleted += 1;
    if (result.wasError) stats.bugsFixed += 1;
    pushActivityEvent(result.wasError ? '🏆' : '🎉', mood.badge, mood.text, 'done', now);
    return true;
  }

  function recordActivitySnapshot(activity, now = Date.now()) {
    const stats = ensureTodayStats(now);
    const previous = personaEngine.lastCompletion;
    const mood = personaEngine.reactToActivity(activity, quotaService.getSnapshot());
    const prevRunning = activeTask.runningCount;
    const running = Number(activity.runningCount || 0);
    const waiting = Number(activity.waitingCount || 0);
    const title = String(activity.activeTitle || '');
    let dirty = false;

    if (running > 0) {
      if (prevRunning === 0 && !activeTask.startedAt) {
        activeTask.startedAt = now;
        activeTask.title = title;
        pushActivityEvent('⚡', '开始工作', title ? `正在处理：${title}` : 'AI 正在执行任务', 'work', now);
        dirty = true;
      } else if (prevRunning > 0 && lastActivitySampleAt > 0) {
        const dtSec = Math.min(30, Math.max(0, (now - lastActivitySampleAt) / 1000));
        stats.codingSec += dtSec;
        dirty = true;
      }
      if (title) activeTask.title = title;
    } else if (waiting === 0) {
      activeTask.startedAt = 0;
      activeTask.title = '';
    }
    if (recordCompletion(previous, mood, now)) dirty = true;

    activeTask.runningCount = running;
    activeTask.waitingCount = waiting;
    lastActivitySampleAt = now;
    if (dirty) saveDailyStatsNow();
  }

  function getDiagnostics() {
    const now = Date.now();
    const qDiag = quotaService.getDiagnostics();
    return {
      ok: true,
      ts: now,
      version: PLUGIN_VERSION,
      hubRole,
      hubPort: hubServer?.address()?.port || HUB_PORT,
      uptimeSec: Math.max(0, Math.round((now - startedAtMs) / 1000)),
      nodeVersion: process.version,
      platform: process.platform,
      pluginDir: PLUGIN_ROOT,
      dataDir,
      desktopExeExists: fs.existsSync(WIDGET_EXE_PATH),
      widgetConnected: lastWidgetPollAt > 0 && now - lastWidgetPollAt < 25_000,
      lastWidgetPollAt: lastWidgetPollAt || null,
      polling: {
        pollingActive,
        quotaPollMs: activeQuotaPollMs,
        activityPollMs: activeActivityPollMs,
        widgetPollSec: settings.widgetPollSec,
        cacheTtlMs: quotaService.cacheTtlMs,
      },
      quota: qDiag,
    };
  }

  function exportBackup() {
    return {
      ok: true,
      schemaVersion: 1,
      app: 'gemini-chan-widget',
      pluginVersion: PLUGIN_VERSION,
      exportedAt: new Date().toISOString(),
      settings: { ...settings },
      customLines: personaEngine.customLines.slice(),
      dailyStats: ensureTodayStats(),
      history24h: quotaService.history.slice(),
      history7d: quotaService.history7d.slice(),
    };
  }

  async function importBackup(payload = {}) {
    if (stopped) return stoppedResponse;
    if (!payload || typeof payload !== 'object' || !payload.settings || typeof payload.settings !== 'object' ||
        Array.isArray(payload.settings) || (payload.app && payload.app !== 'gemini-chan-widget') ||
        ['history24h', 'history7d', 'customLines'].some(key => key in payload && !Array.isArray(payload[key]))) {
      return { ok: false, error: '无效的备份文件格式（缺少 settings 字段）' };
    }
    const prevQuotaPollSec = settings.quotaPollSec;
    const prevActivityPollSec = settings.activityPollSec;
    const nextSettings = normalizeSettings(payload.settings);
    nextSettings.positionSeq = (settings.positionSeq || 0) + 1;
    if (!Object.hasOwn(personaEngine.data.personas, nextSettings.personaId)) {
      return { ok: false, error: '备份中的人设不可用' };
    }
    const nextStats = payload.dailyStats ? normalizeDailyStats(payload.dailyStats) : dailyStats;
    const nextLines = PersonaEngine.normalizeCustomLines(payload.customLines ?? personaEngine.customLines);
    nextSettings.pinnedSticker = personaEngine.resolvePinnedSticker(nextSettings.pinnedSticker);
    const files = [[settingsPath, nextSettings]];
    if (payload.customLines) files.push([customLinesPath, nextLines]);
    if (payload.dailyStats) files.push([dailyStatsPath, nextStats]);
    // Publish memory only after the entire restore has been written successfully.
    try {
      if (payload.history24h || payload.history7d) {
        quotaService.importHistory(payload.history24h, payload.history7d, files);
      } else {
        writeJsonBatch(files);
      }
    } catch (err) {
      return { ok: false, error: '备份写入失败：' + err.message };
    }
    settings = nextSettings;
    dailyStats = nextStats;
    personaEngine.customLines = nextLines;

    personaEngine.setPersona(settings.personaId);
    personaEngine.petCount = settings.petCount;
    personaEngine.feedCount = settings.feedCount;
    personaEngine.focusCompleted = settings.focusCompleted;
    personaEngine.setPinnedSticker(settings.pinnedSticker);
    personaEngine.updateTimingSettings({
      idleCozyMin: settings.idleCozyMin,
      workCareMin: settings.workCareMin,
    });

    if (settings.quotaPollSec !== prevQuotaPollSec) {
      activeQuotaPollMs = settings.quotaPollSec * 1000;
      quotaService.setCacheTtlMs(quotaCacheTtlForPollSec(settings.quotaPollSec));
      if (pollingActive) scheduleQuotaTimer();
    }
    if (settings.activityPollSec !== prevActivityPollSec) {
      activeActivityPollMs = settings.activityPollSec * 1000;
      if (pollingActive) scheduleActivityTimer();
    }

    prevLive5hPct = null;
    lastWaterReminderAt = Date.now();
    lastStretchReminderAt = Date.now();
    alerted5hLow = false;
    alertedWeeklyLow = false;
    personaEngine.reactToQuota(quotaService.getSnapshot(), { force: true });
    return await getFullState({ refresh: false });
  }

  function getPersistenceInfo() {
    const normalizedRoot = path.resolve(PLUGIN_ROOT).toLowerCase();
    const normalizedPlugins = path.resolve(OFFICIAL_PLUGINS_DIR).toLowerCase();
    const installedInPluginsDir = normalizedRoot.startsWith(normalizedPlugins);
    return {
      zeroAsarPatch: true,
      updateSafe: true,
      hubRole,
      handoffOccurred,
      installedInPluginsDir,
      pluginDir: PLUGIN_ROOT,
      officialPluginDir: path.join(OFFICIAL_PLUGINS_DIR, 'gemini-chan-widget'),
      dataDir,
      autoLaunchDesktop: settings.autoLaunchDesktop !== false,
      onlyInAntigravity: settings.onlyInAntigravity !== false,
      launchOnStartup: isStartupShortcutEnabled(),
      startupShortcutPath: getStartupShortcutPath(),
    };
  }

  // Coalesce simultaneous refreshes from the widget, sidecar and timer. Apply
  // each reading to the persona once, and discard jobs from previous modes.
  function refreshQuota(force, announceReconnect = false) {
    if (stopped) return Promise.resolve();
    const service = quotaService;
    const revision = service.revision;
    if (refreshJob?.service === service && refreshJob.revision === revision) return refreshJob.promise;
    const job = { service, revision };
    const initialMood = personaEngine.currentMood;
    job.promise = service.refresh(force).then(snap => {
      if (stopped || service !== quotaService || revision !== service.revision) return;
      const canAnnounce = announceReconnect && snap.live && snap.primary &&
        snap.primary.level !== 'quota_exhausted' && initialMood === personaEngine.currentMood;
      personaEngine.reactToQuota(snap);
      checkQuotaAlerts(snap);
      if (canAnnounce) personaEngine.reactToInteraction('reconnected', snap);
    }).finally(() => {
      if (refreshJob === job) refreshJob = null;
    });
    refreshJob = job;
    return job.promise;
  }

  async function refreshForClient() {
    // WPF waits 3.5s for POSTs. Slow providers may complete in the background
    // while clients continue to read the last snapshot from the responsive Hub.
    let timer;
    try {
      await Promise.race([
        refreshQuota(true),
        new Promise(resolve => { timer = setTimeout(resolve, 2800); }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  async function getFullState({ refresh = false } = {}) {
    if (refresh) await refreshForClient();
    if (stopped) return stoppedResponse;
    const now = Date.now();
    advanceFocusAndReminders(now);
    const quota = quotaService.getSnapshot();
    personaEngine.advanceTime(quota);
    let uiRevision = 0;
    try { uiRevision = Math.round(fs.statSync(HTML_PATH).mtimeMs); } catch {}
    return {
      ok: true,
      version: PLUGIN_VERSION,
      uiRevision,
      hubPort: hubServer?.address()?.port || HUB_PORT,
      hubRole,
      ts: now,
      quota,
      persona: personaEngine.getState(),
      settings: { ...settings },
      focus: getFocusSnapshot(now),
      telemetry: getTelemetrySnapshot(now),
      customLines: personaEngine.customLines.slice(),
      latestAlert: latestAlertEvent,
      persistence: getPersistenceInfo(),
      lastHook: lastHookEvent,
      desktopExeExists: fs.existsSync(WIDGET_EXE_PATH),
    };
  }

  async function handleInteract(body = {}) {
    if (stopped) return stoppedResponse;
    const action = String(body.action || 'pet');
    const previous = personaEngine.checkpoint();
    let mood;
    try {
      mood = personaEngine.reactToInteraction(action, quotaService.getSnapshot(), body);
      const { petCount, feedCount, pinnedSticker } = personaEngine;
      const nextSettings = { ...settings, petCount, feedCount, pinnedSticker };
      const files = [];
      if (petCount !== settings.petCount || feedCount !== settings.feedCount || pinnedSticker !== settings.pinnedSticker) {
        files.push([settingsPath, nextSettings]);
      }
      let nextStats = ensureTodayStats();
      if (['pet', 'feed', 'wish', 'click'].includes(action)) {
        nextStats = { ...nextStats, interactionsToday: nextStats.interactionsToday + 1 };
        files.push([dailyStatsPath, nextStats]);
      }
      if (files.length) writeJsonBatch(files);
      settings = nextSettings;
      dailyStats = nextStats;
    } catch (err) {
      Object.assign(personaEngine, previous);
      throw err;
    }
    return {
      ok: true,
      mood,
      persona: personaEngine.getState(),
      settings: { ...settings },
      persistence: getPersistenceInfo(),
    };
  }

  async function handleFocus(body = {}) {
    if (stopped) return stoppedResponse;
    const now = Date.now();
    advanceFocusAndReminders(now);
    const action = String(body.action || 'status');

    const previous = focusState;
    focusState = { ...previous };
    if (action === 'start') {
      const focusMin = clampInt(body.focusMin, 1, 120, focusState.focusMin || 25);
      const breakMin = clampInt(body.breakMin, 1, 30, focusState.breakMin || 5);
      const label = typeof body.label === 'string' ? body.label.trim().slice(0, 40) : focusState.label;
      const mode = typeof body.mode === 'string' ? body.mode : `${focusMin}/${breakMin}`;
      const totalMs = focusMin * 60_000;
      focusState = {
        status: 'focus',
        pausedPhase: 'focus',
        mode,
        focusMin,
        breakMin,
        label,
        startedAt: now,
        endsAt: now + totalMs,
        remainingMs: totalMs,
        totalMs,
      };
      const previousStats = dailyStats;
      dailyStats = { ...previousStats, recentEvents: previousStats.recentEvents.slice() };
      pushActivityEvent('🍅', '开始专注', `${focusMin} 分钟${label ? ' · ' + label : '番茄钟'}`, 'focus', now);
      try {
        writeJsonBatch([[focusPath, focusState], [dailyStatsPath, dailyStats]]);
      } catch (err) {
        dailyStats = previousStats;
        focusState = previous;
        throw err;
      }
      personaEngine.reactToFocus('start', focusState);
    } else if (action === 'pause' && (focusState.status === 'focus' || focusState.status === 'break')) {
      focusState.pausedPhase = focusState.status;
      focusState.remainingMs = Math.max(0, focusState.endsAt - now);
      focusState.status = 'paused';
      persistFocus(previous);
      personaEngine.setFocusActive(false);
    } else if (action === 'resume' && focusState.status === 'paused') {
      const phase = focusState.pausedPhase === 'break' ? 'break' : 'focus';
      focusState.status = phase;
      focusState.startedAt = now;
      focusState.endsAt = now + Math.max(1000, focusState.remainingMs);
      persistFocus(previous);
      personaEngine.setFocusActive(phase === 'focus');
    } else if (action === 'skip') {
      const inFocus = focusState.status === 'focus' || (focusState.status === 'paused' && focusState.pausedPhase === 'focus');
      const inBreak = focusState.status === 'break' || (focusState.status === 'paused' && focusState.pausedPhase === 'break');
      if (inFocus) {
        // Skipping a focus block moves directly to break WITHOUT awarding unearned completion credit
        const breakMs = focusState.breakMin * 60_000;
        focusState.status = 'break';
        focusState.startedAt = now;
        focusState.endsAt = now + breakMs;
        focusState.totalMs = breakMs;
        focusState.remainingMs = breakMs;
        persistFocus(previous);
        personaEngine.setFocusActive(false);
        personaEngine.reactToInteraction('say', quotaService.getSnapshot(), {
          sticker: 'sparkle_tea',
          badge: '课间休息',
          text: `已切入 ${focusState.breakMin} 分钟休息时段，歇口气再继续吧～`,
          durationMs: 7000,
        });
      } else if (inBreak) {
        focusState.endsAt = now;
        focusState.status = 'break';
        try { advanceFocusAndReminders(now); }
        catch (err) { focusState = previous; throw err; }
      }
    } else if (action === 'stop') {
      focusState.status = 'idle';
      focusState.startedAt = 0;
      focusState.endsAt = 0;
      focusState.totalMs = focusState.focusMin * 60_000;
      focusState.remainingMs = focusState.totalMs;
      persistFocus(previous);
      personaEngine.reactToFocus('stop', focusState);
    }

    return await getFullState({ refresh: false });
  }

  function persistFocus(previous) {
    try { writeJsonAtomic(focusPath, focusState); }
    catch (err) { focusState = previous; throw err; }
  }

  async function handleCustomLines(body = {}) {
    if (stopped) return stoppedResponse;
    const action = String(body.action || 'list');
    let list = personaEngine.customLines.slice();

    if (action === 'add') {
      const text = String(body.text || '').trim().slice(0, 120);
      if (!text) return { ok: false, error: '台词内容不能为空' };
      const category = String(body.category || 'interact_pet');
      const sticker = String(body.sticker || 'starry_eyes');
      list.unshift({
        id: 'cl_' + crypto.randomBytes(4).toString('hex'),
        category,
        sticker,
        text,
      });
    } else if (action === 'delete' && body.id) {
      list = list.filter((item) => item.id !== String(body.id));
    } else if (action === 'import' && Array.isArray(body.lines)) {
      list = [...body.lines, ...list];
    } else if (action === 'clear') {
      list = [];
    } else {
      return { ok: true, customLines: list };
    }
    const next = PersonaEngine.normalizeCustomLines(list);
    writeJsonAtomic(customLinesPath, next);
    personaEngine.customLines = next;

    return { ok: true, customLines: personaEngine.customLines.slice() };
  }

  function prepareSettings(current, body) {
    const settings = body.resetDefaults === true
      ? normalizeSettings({
          personaId: current.personaId,
          petCount: current.petCount,
          feedCount: current.feedCount,
          focusCompleted: current.focusCompleted,
          favoriteStickers: current.favoriteStickers,
          positionSeq: current.positionSeq + 1,
        })
      : { ...current, favoriteStickers: current.favoriteStickers.slice() };

    if (body.resetPosition === true) {
      settings.anchorX = DEFAULT_SETTINGS.anchorX;
      settings.anchorY = DEFAULT_SETTINGS.anchorY;
      settings.left = null;
      settings.top = null;
      settings.positionSeq = (settings.positionSeq || 0) + 1;
    }

    if (typeof body.personaId === 'string' && Object.hasOwn(personaEngine.data.personas, body.personaId)) {
      settings.personaId = body.personaId;
    }

    if (typeof body.use25DRig === 'boolean') settings.use25DRig = body.use25DRig;
    const boolKeys = [
      'topmost', 'compact', 'hideQuota', 'showBubble',
      'autoHideFullscreen', 'autoLaunchDesktop', 'onlyInAntigravity',
      'notifyOnReset', 'soundEnabled',
    ];
    for (const k of boolKeys) {
      if (typeof body[k] === 'boolean') settings[k] = body[k];
    }
    if (typeof body.themeId === 'string' && VALID_THEMES.has(body.themeId)) {
      settings.themeId = body.themeId;
    }
    for (const key of ['alertThreshold5h', 'alertThresholdWeekly']) {
      if (body[key] !== undefined) settings[key] = clampInt(body[key], 0, 50, settings[key]);
    }
    for (const key of ['waterReminderMin', 'stretchReminderMin']) {
      if (body[key] !== undefined) settings[key] = clampInt(body[key], 0, 180, settings[key]);
    }
    if (Array.isArray(body.favoriteStickers)) {
      settings.favoriteStickers = normalizeFavoriteStickers(body.favoriteStickers);
    }
    if (typeof body.toggleFavoriteSticker === 'string' && /^[a-z0-9_-]+$/i.test(body.toggleFavoriteSticker.trim())) {
      const fid = body.toggleFavoriteSticker.trim();
      const idx = settings.favoriteStickers.indexOf(fid);
      if (idx >= 0) settings.favoriteStickers.splice(idx, 1);
      else settings.favoriteStickers.unshift(fid);
    }
    if (body.pinnedSticker !== undefined) {
      settings.pinnedSticker = personaEngine.resolvePinnedSticker(body.pinnedSticker);
    }

    if (body.scale !== undefined) settings.scale = clampFloat(body.scale, 0.65, 1.8, 2, settings.scale);
    if (body.opacity !== undefined) settings.opacity = clampFloat(body.opacity, 0.45, 1.0, 2, settings.opacity);
    if (body.anchorX !== undefined) settings.anchorX = clampFloat(body.anchorX, 0, 1, 4, settings.anchorX);
    if (body.anchorY !== undefined) settings.anchorY = clampFloat(body.anchorY, 0, 1, 4, settings.anchorY);
    if (body.left !== undefined) {
      settings.left = body.left === null ? null : (Number.isFinite(Number(body.left)) ? Number(body.left) : settings.left);
    }
    if (body.top !== undefined) {
      settings.top = body.top === null ? null : (Number.isFinite(Number(body.top)) ? Number(body.top) : settings.top);
    }
    if (body.ambientChatterSec !== undefined) {
      settings.ambientChatterSec = clampInt(body.ambientChatterSec, 15, 600, settings.ambientChatterSec);
    }
    if (body.quotaPollSec !== undefined) {
      settings.quotaPollSec = clampInt(body.quotaPollSec, 10, 300, settings.quotaPollSec);
    }
    if (body.activityPollSec !== undefined) {
      settings.activityPollSec = clampInt(body.activityPollSec, 1, 30, settings.activityPollSec);
    }
    if (body.widgetPollSec !== undefined) {
      settings.widgetPollSec = clampInt(body.widgetPollSec, 1, 15, settings.widgetPollSec);
    }
    if (body.idleCozyMin !== undefined) {
      settings.idleCozyMin = clampInt(body.idleCozyMin, 0, 60, settings.idleCozyMin);
    }
    if (body.workCareMin !== undefined) {
      settings.workCareMin = clampInt(body.workCareMin, 0, 120, settings.workCareMin);
    }
    if (body.bubbleHoldSec !== undefined) {
      settings.bubbleHoldSec = clampInt(body.bubbleHoldSec, 0, 15, settings.bubbleHoldSec);
    }

    return settings;
  }

  async function handleConfig(body = {}) {
    if (stopped) return stoppedResponse;
    const previous = settings;
    const next = prepareSettings(previous, body);
    writeJsonAtomic(settingsPath, next);
    settings = next;

    const personaChanged = settings.personaId !== previous.personaId;
    if (personaChanged) personaEngine.setPersona(settings.personaId);
    if (settings.pinnedSticker !== previous.pinnedSticker) personaEngine.setPinnedSticker(settings.pinnedSticker);
    if (settings.alertThreshold5h !== previous.alertThreshold5h) alerted5hLow = false;
    if (settings.alertThresholdWeekly !== previous.alertThresholdWeekly) alertedWeeklyLow = false;
    if (body.resetDefaults === true || settings.waterReminderMin !== previous.waterReminderMin) lastWaterReminderAt = Date.now();
    if (body.resetDefaults === true || settings.stretchReminderMin !== previous.stretchReminderMin) lastStretchReminderAt = Date.now();

    if (settings.quotaPollSec !== previous.quotaPollSec) {
      activeQuotaPollMs = settings.quotaPollSec * 1000;
      quotaService.setCacheTtlMs(quotaCacheTtlForPollSec(settings.quotaPollSec));
      if (pollingActive) scheduleQuotaTimer();
    }
    if (settings.activityPollSec !== previous.activityPollSec) {
      activeActivityPollMs = settings.activityPollSec * 1000;
      if (pollingActive) scheduleActivityTimer();
    }
    if (settings.idleCozyMin !== previous.idleCozyMin || settings.workCareMin !== previous.workCareMin) {
      personaEngine.updateTimingSettings(settings);
    }

    if (typeof body.launchOnStartup === 'boolean') {
      const startup = setStartupShortcut(body.launchOnStartup);
      if (!startup.ok) return startup;
    }
    const connectionChanged = quotaService.configureConnection(body);
    if (personaChanged || (connectionChanged && !quotaService.demoMode)) {
      personaEngine.reactToQuota(quotaService.getSnapshot(), { force: true });
    }
    return await getFullState({ refresh: connectionChanged || Boolean(body.lsAddress) });
  }

  async function handleDemo(body = {}) {
    if (stopped) return stoppedResponse;
    const enabled = body.enabled !== undefined ? Boolean(body.enabled) : true;
    const preset = body.preset || 'abundant';
    const snapshot = quotaService.setDemoMode(enabled, preset, body.customPct);
    personaEngine.reactToQuota(snapshot, { force: true });
    return await getFullState({ refresh: !enabled });
  }

  async function handleHook(body = {}) {
    if (stopped) return stoppedResponse;
    const now = Date.now();
    const eventAt = Number(body.ts ?? now);
    // Late deliveries must never rotate the current report back to yesterday.
    if (!Number.isFinite(eventAt) || localDayKey(eventAt) !== localDayKey(now)) {
      return { ok: true, ignored: true, mood: personaEngine.currentMood };
    }
    return applyTaskUpdate(() => recordHook(body, now, eventAt));
  }

  function recordHook(body, now, eventAt) {
    lastHookEvent = {
      event: String(body.event || ''),
      toolName: String(body.toolName || ''),
      toolLabel: String(body.toolLabel || ''),
      hasError: Boolean(body.hasError),
      ts: eventAt,
    };
    if (lastHookEvent.event === 'SessionStart' && settings.autoLaunchDesktop !== false) {
      ensureDesktopWidgetLaunched({ respectCooldown: true });
    }
    const previous = personaEngine.lastCompletion;
    const mood = personaEngine.reactToHook(lastHookEvent, quotaService.getSnapshot());
    const stats = ensureTodayStats(now);
    let dirty = recordCompletion(previous, mood, now);
    const terminal = lastHookEvent.event === 'Stop' || lastHookEvent.event === 'PostInvocation';
    if (lastHookEvent.hasError && (!terminal || previous !== personaEngine.lastCompletion)) {
      stats.errorsSeen += 1;
      pushActivityEvent('🐛', '发现报错', lastHookEvent.toolLabel || lastHookEvent.toolName || '工具执行异常', 'error', now);
      dirty = true;
    } else if (lastHookEvent.event === 'PreToolUse') {
      const cat = mood.category;
      if (cat === 'agent_coding') stats.toolCounts.coding += 1;
      else if (cat === 'agent_review') stats.toolCounts.review += 1;
      else if (cat === 'agent_terminal') stats.toolCounts.terminal += 1;
      else if (cat === 'agent_searching') stats.toolCounts.searching += 1;
      else stats.toolCounts.thinking += 1;
      if (now - lastHookLogAt >= 2000) {
        lastHookLogAt = now;
        const iconMap = {
          agent_coding: '💻', agent_review: '🔎', agent_terminal: '⚡', agent_searching: '🧭', agent_thinking: '🧠',
        };
        pushActivityEvent(iconMap[cat] || '✦', mood.badge || '执行中', lastHookEvent.toolLabel || lastHookEvent.toolName || '执行工具', 'tool', now);
      }
      dirty = true;
    }
    if (dirty) saveDailyStatsNow();
    return { ok: true, mood };
  }

  function launchDesktopWidget() {
    if (process.platform !== 'win32') {
      return { ok: false, error: '原生桌面悬浮挂件当前仅支持 Windows 10/11，请继续使用侧边栏或浏览器视图。' };
    }
    if (!fs.existsSync(WIDGET_EXE_PATH)) {
      return { ok: false, error: `未找到 ${WIDGET_EXE_PATH}，请先在项目目录运行 build.ps1 编译。` };
    }
    try {
      const port = hubServer?.address()?.port || HUB_PORT;
      const child = spawn(WIDGET_EXE_PATH, [`--hub=http://${HUB_HOST}:${port}`], {
        detached: true,
        stdio: 'ignore',
        windowsHide: false,
      });
      child.on('error', () => {});
      child.unref();
      lastAutoLaunchAt = Date.now();
      return { ok: true, launched: WIDGET_EXE_PATH };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  }

  function ensureDesktopWidgetLaunched({ respectCooldown = true } = {}) {
    if (process.platform !== 'win32') return { ok: false, skipped: true };
    if (settings.autoLaunchDesktop === false) return { ok: false, skipped: true };
    if (respectCooldown && Date.now() - lastAutoLaunchAt < 30_000) {
      return { ok: true, skipped: true };
    }
    return launchDesktopWidget();
  }

  function scheduleQuotaTimer() {
    if (pollTimer) clearInterval(pollTimer);
    activeQuotaPollMs = settings.quotaPollSec * 1000;
    // Quota refresh on configurable interval — strictly updates numbers & ONLY reacts if quota tier crosses a threshold or resets!
    // ZERO random timer sticker swapping while idle.
    pollTimer = setInterval(async () => {
      try {
        await refreshQuota(false);
      } catch {
        // ignore transient poll error
      }
    }, activeQuotaPollMs);
    if (pollTimer.unref) pollTimer.unref();
  }

  async function pollActivity() {
    if (stopped) return;
    advanceFocusAndReminders(Date.now());
    personaEngine.advanceTime(quotaService.getSnapshot());
    if (activityInFlight) return;
    const service = quotaService;
    const revision = service.revision;
    const hook = lastHookEvent;
    try {
      activityInFlight = true;
      const activity = await service.fetchActivitySummary();
      if (!stopped && service === quotaService && revision === service.revision && hook === lastHookEvent) {
        if (activity) applyTaskUpdate(() => recordActivitySnapshot(activity));
      }
    } finally {
      activityInFlight = false;
    }
  }

  function scheduleActivityTimer() {
    if (activityTimer) clearInterval(activityTimer);
    activeActivityPollMs = settings.activityPollSec * 1000;
    activityTimer = setInterval(() => {
      return pollActivity().catch(err => console.error('[gemini-chan-widget] Activity poll:', err.message));
    }, activeActivityPollMs);
    activityTimer.unref?.();
  }

  function startBackgroundPolling({ announceReconnect = false } = {}) {
    if (pollingActive || stopped) return;
    pollingActive = true;
    refreshQuota(true, announceReconnect).catch(() => {});
    scheduleQuotaTimer();
    scheduleActivityTimer();
  }

  function stop() {
    // A delayed provider response from the previous Hub must never overwrite
    // the new owner's cache or update the persona after a handoff.
    stopped = true;
    pollingActive = false;
    quotaService.invalidatePending();
    if (pollTimer) clearInterval(pollTimer);
    if (activityTimer) clearInterval(activityTimer);
    pollTimer = activityTimer = null;
    if (hubServer) {
      try {
        if (typeof hubServer.closeAllConnections === 'function') hubServer.closeAllConnections();
        hubServer.close();
      } catch {}
      hubServer = null;
    }
    // Clear lock file only if we still own it
    const cur = readJsonSafe(lockPath);
    if (cur && cur.handoffToken === handoffToken) {
      try { fs.unlinkSync(lockPath); } catch {}
    }
  }

  function sendJson(res, status, obj) {
    const buf = Buffer.from(JSON.stringify(obj), 'utf8');
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': buf.length,
      'Cache-Control': 'no-store',
    });
    res.end(buf);
  }

  function createHubHttpServer() {
    return http.createServer(async (req, res) => {
      const actualPort = hubServer?.address()?.port || HUB_PORT;
      const url = new URL(req.url || '/', `http://${HUB_HOST}:${actualPort}`);
      const p = url.pathname;

      try {
        if (p === '/healthz' && req.method === 'GET') {
          return sendJson(res, 200, {
            ok: true,
            app: 'gemini-chan-widget',
            version: PLUGIN_VERSION,
            port: actualPort,
            role: hubRole,
            pid: process.pid,
          });
        }

        // Signed loopback handoff endpoint so a newly started Antigravity Sidecar can
        // gracefully reclaim port 47920 from an earlier standalone --hub-only instance.
        if (p === '/api/internal/handoff' && req.method === 'POST') {
          const body = await readJsonBody(req);
          if (!body || body.token !== handoffToken) {
            return sendJson(res, 403, { ok: false, error: 'Invalid handoff token' });
          }
          sendJson(res, 200, { ok: true, yielded: true, prevRole: hubRole });
          setTimeout(() => {
            stop();
            if (exitOnHandoff) process.exit(0);
          }, 30);
          return;
        }

        if ((p === '/' || p === '/index.html') && req.method === 'GET') {
          const html = fs.readFileSync(HTML_PATH);
          res.writeHead(200, {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'no-store, no-cache, must-revalidate',
          });
          return res.end(html);
        }
        if (RIG_FILES.has(p) && req.method === 'GET') {
          const [file, mime] = RIG_FILES.get(p);
          res.writeHead(200, { 'Content-Type': rigContentType(mime), 'Cache-Control': 'no-cache' });
          return res.end(fs.readFileSync(file));
        }
        if (p === '/preload.js' && req.method === 'GET') {
          res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
          return res.end('// Standalone local hub mode\n');
        }
        if (p === '/logo.svg' && req.method === 'GET' && fs.existsSync(LOGO_PATH)) {
          res.writeHead(200, {
            'Content-Type': 'image/svg+xml; charset=utf-8',
            'Cache-Control': 'no-cache',
          });
          return res.end(fs.readFileSync(LOGO_PATH));
        }
        if (p.startsWith('/stickers/') && req.method === 'GET') {
          const name = path.basename(p.slice('/stickers/'.length));
          if (/^[a-z0-9_-]+\.png$/i.test(name)) {
            const full = path.join(STICKERS_DIR, name);
            if (fs.existsSync(full)) {
              res.writeHead(200, {
                'Content-Type': 'image/png',
                'Cache-Control': 'public, max-age=86400',
              });
              return res.end(fs.readFileSync(full));
            }
          }
          res.writeHead(404);
          return res.end('Sticker not found');
        }

        if (p === '/api/state' && (req.method === 'GET' || req.method === 'POST')) {
          if (req.method === 'GET') lastWidgetPollAt = Date.now();
          const body = req.method === 'POST' ? await readJsonBody(req) : {};
          const refresh = body.refresh === true || url.searchParams.get('refresh') === '1';
          return sendJson(res, 200, await getFullState({ refresh }));
        }
        if (p === '/api/stickers' && (req.method === 'GET' || req.method === 'POST')) {
          return sendJson(res, 200, { ok: true, stickers: personaEngine.stickers });
        }
        if (p === '/api/interact' && req.method === 'POST') {
          const body = await readJsonBody(req);
          return sendJson(res, 200, await handleInteract(body));
        }
        if (p === '/api/config' && req.method === 'POST') {
          const body = await readJsonBody(req);
          return sendJson(res, 200, await handleConfig(body));
        }
        if (p === '/api/focus' && req.method === 'POST') {
          const body = await readJsonBody(req);
          return sendJson(res, 200, await handleFocus(body));
        }
        if (p === '/api/custom-lines' && (req.method === 'GET' || req.method === 'POST')) {
          const body = req.method === 'POST' ? await readJsonBody(req) : { action: 'list' };
          return sendJson(res, 200, await handleCustomLines(body));
        }
        if (p === '/api/diagnostics' && (req.method === 'GET' || req.method === 'POST')) {
          return sendJson(res, 200, getDiagnostics());
        }
        if (p === '/api/backup/export' && (req.method === 'GET' || req.method === 'POST')) {
          return sendJson(res, 200, exportBackup());
        }
        if (p === '/api/backup/import' && req.method === 'POST') {
          const body = await readJsonBody(req);
          return sendJson(res, 200, await importBackup(body));
        }
        if (p === '/api/demo' && req.method === 'POST') {
          const body = await readJsonBody(req);
          return sendJson(res, 200, await handleDemo(body));
        }
        if (p === '/api/hook' && req.method === 'POST') {
          const body = await readJsonBody(req);
          return sendJson(res, 200, await handleHook(body));
        }
        if (p === '/api/desktop/launch' && req.method === 'POST') {
          return sendJson(res, 200, launchDesktopWidget());
        }
        if (p === '/api/desktop/ensure' && req.method === 'POST') {
          return sendJson(res, 200, ensureDesktopWidgetLaunched({ respectCooldown: true }));
        }
        if (p === '/api/persistence/startup' && req.method === 'POST') {
          const body = await readJsonBody(req);
          const result = setStartupShortcut(Boolean(body?.enabled));
          return sendJson(res, 200, { ...result, persistence: getPersistenceInfo() });
        }

        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
      } catch (err) {
        if (!res.destroyed) sendJson(res, err.statusCode || 500, { ok: false, error: err?.message || String(err) });
      }
    });
  }

  function tryBindPort(port) {
    return new Promise((resolve, reject) => {
      const srv = createHubHttpServer();
      const onError = (err) => {
        srv.removeListener('listening', onListening);
        reject(err);
      };
      const onListening = () => {
        srv.removeListener('error', onError);
        resolve(srv);
      };
      srv.once('error', onError);
      srv.once('listening', onListening);
      srv.listen(port, HUB_HOST);
    });
  }

  async function startLocalHub(port = HUB_PORT, { takeOverStandalone = false } = {}) {
    handoffOccurred = false;
    try {
      hubServer = await tryBindPort(port);
    } catch (err) {
      if (err?.code === 'EADDRINUSE' && takeOverStandalone && port !== 0) {
        const existingLock = readJsonSafe(lockPath);
        if (existingLock && existingLock.handoffToken) {
          const yielded = await requestHandoff(port, existingLock.handoffToken, 'sidecar_takeover');
          if (yielded) {
            handoffOccurred = true;
            for (let i = 0; i < 16; i++) {
              await sleep(110);
              try {
                hubServer = await tryBindPort(port);
                break;
              } catch (retryErr) {
                if (retryErr?.code !== 'EADDRINUSE') throw retryErr;
              }
            }
          }
        }
      }
      if (!hubServer) {
        if (err?.code === 'EADDRINUSE') {
          console.log(`[gemini-chan-widget] Hub port ${port} already bound; continuing.`);
          return { server: null, port, takenOver: false };
        }
        throw err;
      }
    }

    const actualPort = hubServer.address()?.port || port;
    try {
      // The previous owner may exit just before bind, even without an explicit handoff.
      if (takeOverStandalone) {
        quotaService.invalidatePending();
        refreshJob = null;
        loadRuntimeState();
        if (pollingActive) {
          scheduleQuotaTimer();
          scheduleActivityTimer();
        }
      }
      writeJsonAtomic(lockPath, {
        pid: process.pid,
        role: hubRole,
        port: actualPort,
        handoffToken,
        startedAt: new Date().toISOString(),
      });
      stopped = false;
    } catch (err) {
      stop();
      throw err;
    }
    console.log(`[gemini-chan-widget] Local hub (${hubRole}) ready at http://${HUB_HOST}:${actualPort}`);
    return { server: hubServer, port: actualPort, takenOver: handoffOccurred };
  }

  return {
    get quotaService() { return quotaService; },
    get personaEngine() { return personaEngine; },
    getFullState,
    handleInteract,
    handleConfig,
    handleDemo,
    handleHook,
    handleFocus,
    handleCustomLines,
    getDiagnostics,
    exportBackup,
    importBackup,
    launchDesktopWidget,
    ensureDesktopWidgetLaunched,
    pollActivity,
    startBackgroundPolling,
    startLocalHub,
    getPollingStatus: () => ({
      pollingActive,
      quotaPollMs: activeQuotaPollMs,
      activityPollMs: activeActivityPollMs,
      cacheTtlMs: quotaService.cacheTtlMs,
    }),
    stop,
  };
}

/**
 * Lightweight zero-dependency fallback if a future Antigravity update relocates sidecar_sdk.
 * Implements the exact loopback HTTP + X-Sidecar-Token contract used by Antigravity UI sidecars.
 */
class CompatSidecarApp {
  constructor() {
    this.port = parseInt(process.env.ANTIGRAVITY_SIDECAR_WEB_PORT || '0', 10);
    this.token = process.env.ANTIGRAVITY_SIDECAR_UI_TOKEN || '';
    this.pages = new Map();
    this.apis = new Map();
  }
  page(p, fn) { this.pages.set(p, fn); }
  api(p, fn, method = 'POST') {
    if (!this.apis.has(p)) this.apis.set(p, new Map());
    this.apis.get(p).set(method.toUpperCase(), fn);
  }
  run() {
    this.pages.set('/preload.js', () => '// Compat sidecar fallback preload\n');
    const server = http.createServer(async (req, res) => {
      const url = new URL(req.url || '/', `http://127.0.0.1:${this.port}`);
      if (req.method !== 'GET' && this.token) {
        const provided = req.headers['x-sidecar-token'] || url.searchParams.get('token');
        if (provided !== this.token) {
          res.writeHead(401, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'unauthorized' }));
          return;
        }
      }
      if (req.method === 'GET' && this.pages.has(url.pathname)) {
        const content = await this.pages.get(url.pathname)();
        if (content && typeof content === 'object' && content.contentType && content.body !== undefined) {
          res.writeHead(content.status || 200, { 'Content-Type': content.contentType, ...(content.headers || {}) });
          res.end(content.body);
          return;
        }
        res.writeHead(200, { 'Content-Type': url.pathname.endsWith('.js') ? 'application/javascript' : 'text/html; charset=utf-8' });
        res.end(content);
        return;
      }
      if (this.apis.has(url.pathname) && this.apis.get(url.pathname).has(req.method)) {
        const handler = this.apis.get(url.pathname).get(req.method);
        try {
          const data = {};
          for (const [k, v] of url.searchParams.entries()) if (k.toLowerCase() !== 'token') data[k] = v;
          const out = await handler({ ...data, ...await readJsonBody(req) });
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify(out));
        } catch (err) {
          if (res.destroyed) return;
          res.writeHead(err.statusCode || 500, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: err?.message || String(err) }));
        }
        return;
      }
      res.writeHead(404);
      res.end('Not found');
    });
    return new Promise((resolve) => server.listen(this.port, HUB_HOST, () => resolve(server)));
  }
}

class CompatResponse {
  constructor(body, { contentType = 'text/plain', status = 200, headers } = {}) {
    this.body = body;
    this.contentType = contentType;
    this.status = status;
    this.headers = headers;
  }
}

async function loadSidecarSdk() {
  const candidates = [
    () => import('sidecar_sdk'),
    () => import(pathToFileURL(path.join(os.homedir(), '.gemini', 'antigravity', 'lib', 'node_modules', 'sidecar_sdk', 'index.mjs')).href),
    () => import(pathToFileURL(path.join(os.homedir(), '.gemini', 'config', 'node_modules', 'sidecar_sdk', 'index.mjs')).href),
  ];
  for (const loader of candidates) {
    try {
      const mod = await loader();
      if (mod?.SidecarApp) return mod;
    } catch {
      // try next candidate
    }
  }
  return null;
}

const isDirectRun =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  const hubOnly = process.argv.includes('--hub-only') || process.argv.includes('--standalone');
  const hasSidecarEnv = Boolean(
    !hubOnly &&
    process.env.ANTIGRAVITY_LS_ADDRESS &&
    process.env.ANTIGRAVITY_CSRF_TOKEN &&
    process.env.ANTIGRAVITY_SIDECAR_WEB_PORT
  );

  const runtime = createWidgetRuntime({
    hubRole: hasSidecarEnv ? 'sidecar' : 'standalone',
    exitOnHandoff: !hasSidecarEnv,
  });

  // If booting as Antigravity's official Sidecar, reclaim port 47920 seamlessly from any standby hub
  const hubInfo = await runtime.startLocalHub(HUB_PORT, { takeOverStandalone: hasSidecarEnv });
  // A losing standby process must not keep polling and writing to the owner's cache.
  if (!hubInfo.server) {
    if (!hasSidecarEnv) process.exit(0);
    throw new Error('未取得挂件 Hub 端口，等待 Sidecar 重试');
  }
  runtime.startBackgroundPolling({ announceReconnect: Boolean(hubInfo.takenOver) });

  if (hasSidecarEnv) {
    const sdk = (await loadSidecarSdk()) || { SidecarApp: CompatSidecarApp, Response: CompatResponse };
    const { SidecarApp, Response } = sdk;
    const app = new SidecarApp();

    app.page('/', () =>
      new Response(fs.readFileSync(HTML_PATH, 'utf8'), {
        contentType: 'text/html; charset=utf-8',
        headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate' },
      })
    );
    registerRigPages(app, Response);
    if (fs.existsSync(LOGO_PATH)) {
      app.page('/logo.svg', () =>
        new Response(fs.readFileSync(LOGO_PATH), {
          contentType: 'image/svg+xml; charset=utf-8',
          headers: { 'Cache-Control': 'no-cache' },
        })
      );
    }

    if (fs.existsSync(STICKERS_DIR)) {
      for (const file of fs.readdirSync(STICKERS_DIR)) {
        if (!file.endsWith('.png')) continue;
        const fullPath = path.join(STICKERS_DIR, file);
        app.page(`/stickers/${file}`, () =>
          new Response(fs.readFileSync(fullPath), {
            contentType: 'image/png',
            headers: { 'Cache-Control': 'public, max-age=86400' },
          })
        );
      }
    }

    app.api('/api/state', async (data) => runtime.getFullState({ refresh: Boolean(data?.refresh) }), 'POST');
    app.api('/api/state', async (data) => runtime.getFullState({ refresh: data?.refresh === '1' || data?.refresh === true }), 'GET');
    app.api('/api/stickers', async () => ({ ok: true, stickers: runtime.personaEngine.stickers }), 'POST');
    app.api('/api/stickers', async () => ({ ok: true, stickers: runtime.personaEngine.stickers }), 'GET');
    app.api('/api/interact', async (data) => runtime.handleInteract(data || {}), 'POST');
    app.api('/api/config', async (data) => runtime.handleConfig(data || {}), 'POST');
    app.api('/api/focus', async (data) => runtime.handleFocus(data || {}), 'POST');
    app.api('/api/custom-lines', async (data) => runtime.handleCustomLines(data || {}), 'POST');
    app.api('/api/custom-lines', async () => runtime.handleCustomLines({ action: 'list' }), 'GET');
    app.api('/api/diagnostics', async () => runtime.getDiagnostics(), 'POST');
    app.api('/api/diagnostics', async () => runtime.getDiagnostics(), 'GET');
    app.api('/api/backup/export', async () => runtime.exportBackup(), 'POST');
    app.api('/api/backup/export', async () => runtime.exportBackup(), 'GET');
    app.api('/api/backup/import', async (data) => runtime.importBackup(data || {}), 'POST');
    app.api('/api/demo', async (data) => runtime.handleDemo(data || {}), 'POST');
    app.api('/api/desktop/launch', async () => runtime.launchDesktopWidget(), 'POST');
    app.api('/api/desktop/ensure', async () => runtime.ensureDesktopWidgetLaunched({ respectCooldown: false }), 'POST');
    app.api('/api/persistence/startup', async (data) => {
      const result = setStartupShortcut(Boolean(data?.enabled));
      return { ...result, persistence: (await runtime.getFullState()).persistence };
    }, 'POST');

    await app.run();
    console.log('[gemini-chan-widget] Antigravity sidecar UI registered and running');

    // Auto-wake desktop floating widget right after Antigravity boots (including post-update restarts!)
    runtime.ensureDesktopWidgetLaunched({ respectCooldown: false });
  }
}
