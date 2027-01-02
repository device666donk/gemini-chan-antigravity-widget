/**
 * Gemini-chan Persona & Mood Engine
 * Maps real-time Antigravity quota, agent lifecycle hooks, time-of-day,
 * and user interactions (pet / feed / wish / rapid-poke) to the 100 stickers
 * and rich persona dialogue lines with anti-repeat memory & dwell hysteresis.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
const PERSONAS_PATH = path.join(PROJECT_ROOT, 'data', 'personas.json');
const STICKERS_META_PATH = path.join(PROJECT_ROOT, 'assets', 'stickers-meta.json');

export function loadPersonas() {
  return JSON.parse(fs.readFileSync(PERSONAS_PATH, 'utf8'));
}

export function loadStickersCatalog() {
  try {
    const raw = JSON.parse(fs.readFileSync(STICKERS_META_PATH, 'utf8'));
    const list = Array.isArray(raw?.memes) ? raw.memes : [];
    return list.map((m) => {
      const baseName = String(m.file_name || '').replace(/\.(webp|png)$/i, '');
      return {
        id: baseName,
        file: `${baseName}.png`,
        tag: m.tag || 'daily',
        caption: m.caption || baseName,
        keywords: m.keywords || '',
        scene: m.scene || '',
      };
    });
  } catch {
    return [];
  }
}

export function formatCountdown(isoOrMs) {
  if (isoOrMs == null || isoOrMs === '') return '未知时间';
  let diffMs;
  if (typeof isoOrMs === 'number') {
    diffMs = isoOrMs;
  } else {
    const ts = Date.parse(String(isoOrMs));
    if (!Number.isFinite(ts)) return '即将';
    diffMs = ts - Date.now();
  }
  if (diffMs <= 0) return '即将重置';
  const totalMin = Math.ceil(diffMs / 60000);
  const days = Math.floor(totalMin / (60 * 24));
  const hours = Math.floor((totalMin % (60 * 24)) / 60);
  const mins = totalMin % 60;
  if (days > 0) return `${days}天${hours}小时`;
  if (hours > 0) return `${hours}小时${mins}分`;
  return `${Math.max(1, mins)}分钟`;
}

export function classifyQuotaLevel(remainingPct) {
  if (remainingPct == null || !Number.isFinite(remainingPct)) return 'offline';
  if (remainingPct <= 0.5) return 'quota_exhausted';
  if (remainingPct < 15) return 'quota_critical';
  if (remainingPct < 40) return 'quota_low';
  if (remainingPct < 75) return 'quota_steady';
  return 'quota_abundant';
}

export function mapToolToCategory(toolName = '', toolLabel = '') {
  const name = String(toolName).toLowerCase();
  const label = String(toolLabel).toLowerCase();
  if (!name && !label) return 'agent_thinking';
  if (/ask_question/.test(name)) return 'agent_waiting';
  if (/edit|write|replace|patch|format|refactor/.test(name)) return 'agent_coding';
  if (/command|bash|shell|exec|terminal|run_/.test(name)) return 'agent_terminal';
  if (/read|view|diff|compare/.test(name)) return 'agent_review';
  if (/search|grep|find|list|web|fetch|inspect/.test(name)) return 'agent_searching';
  return 'agent_thinking';
}

export function getTimeCategory(date = new Date()) {
  const h = date.getHours();
  if (h >= 6 && h < 11) return 'time_morning';
  if (h >= 14 && h < 17) return 'time_afternoon';
  if (h >= 18 && h < 21) return 'time_offwork';
  if (h >= 23 || h < 5) return 'time_night';
  return null;
}

function getTimeSlotKey(ts = Date.now()) {
  const d = new Date(ts);
  const cat = getTimeCategory(d);
  if (!cat) return null;
  const day = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
  return `${day}:${cat}`;
}

const DEFAULT_IDLE_COZY_MIN = 10;
const DEFAULT_WORK_CARE_MIN = 45;
const WORK_BREAK_RESET_MS = 5 * 60_000;
const LONG_TASK_MS = 45_000;
const TOOL_SAME_CAT_COOLDOWN_MS = 1500;

function normalizeIdleCozyMin(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return DEFAULT_IDLE_COZY_MIN;
  return Math.max(0, Math.min(60, Math.round(n)));
}

function normalizeWorkCareMin(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return DEFAULT_WORK_CARE_MIN;
  return Math.max(0, Math.min(120, Math.round(n)));
}

export class PersonaEngine {
  constructor(initialState = {}) {
    this.data = loadPersonas();
    this.stickers = loadStickersCatalog();
    this.personaId = initialState.personaId || this.data.defaultPersona || 'energetic';
    this.petCount = Number(initialState.petCount || 0);
    this.feedCount = Number(initialState.feedCount || 0);
    this.focusCompleted = Number(initialState.focusCompleted || 0);
    this.pinnedSticker = typeof initialState.pinnedSticker === 'string' && initialState.pinnedSticker ? initialState.pinnedSticker : null;
    this.customLines = Array.isArray(initialState.customLines) ? initialState.customLines : [];
    this.focusActive = false;
    this.idleCozyMin = normalizeIdleCozyMin(initialState.idleCozyMin);
    this.workCareMin = normalizeWorkCareMin(initialState.workCareMin);
    this.idleCozyFirstMs = this.idleCozyMin > 0 ? this.idleCozyMin * 60_000 : 0;
    this.idleCozyRepeatMs = this.idleCozyFirstMs > 0 ? Math.max(this.idleCozyFirstMs, Math.round(this.idleCozyFirstMs * 1.5)) : 0;
    this.workCareThresholdMs = this.workCareMin > 0 ? this.workCareMin * 60_000 : 0;
    this.recentKeys = [];
    this.recentStickers = [];
    this.pokeTimestamps = [];
    this.lastPrimaryPct = null;
    this.lastQuotaSource = null;
    this.lastQuotaCategory = null;
    this.pendingQuota = false;
    this.lastWorkState = 'idle';
    this.lastCompletion = null;
    this.lastHookAt = 0;
    this.lastToolCategory = '';
    this.lastToolSwitchedAt = 0;
    this.workStartedAt = 0;
    this.workToolCount = 0;
    this.errorStreak = 0;
    this.hadErrorInTask = false;
    this.continuousWorkMs = 0;
    this.lastActiveAt = Date.now();
    this.idleSinceAt = Date.now();
    this.lastCozyAt = 0;
    this.greetedTimeSlot = getTimeSlotKey(Date.now());
    this.doneAt = 0;
    this.lockedUntil = 0;
    this.interactionUntil = 0;
    this.resumeMood = null;
    this.currentMood = {
      category: 'quota_abundant',
      sticker: 'levitate',
      text: '星光已就位，今天想一起写点什么喵？',
      motion: 'float',
      badge: '待机守望',
      updatedAt: Date.now(),
    };
  }

  getPersonaList() {
    return Object.values(this.data.personas).map((p) => ({
      id: p.id,
      name: p.name,
      badge: p.badge,
      accent: p.accent,
      tagline: p.tagline,
    }));
  }

  getActivePersona() {
    return this.data.personas[this.personaId] || this.data.personas[this.data.defaultPersona];
  }

  setPersona(id) {
    if (!Object.hasOwn(this.data.personas, id)) return false;
    this.personaId = id;
    this.recentKeys = [];
    this.#clearInteraction();
    this.lockedUntil = 0;
    return true;
  }

  updateTimingSettings({ idleCozyMin, workCareMin } = {}) {
    if (idleCozyMin !== undefined) {
      this.idleCozyMin = normalizeIdleCozyMin(idleCozyMin);
      this.idleCozyFirstMs = this.idleCozyMin > 0 ? this.idleCozyMin * 60_000 : 0;
      this.idleCozyRepeatMs = this.idleCozyFirstMs > 0
        ? Math.max(this.idleCozyFirstMs, Math.round(this.idleCozyFirstMs * 1.5))
        : 0;
    }
    if (workCareMin !== undefined) {
      this.workCareMin = normalizeWorkCareMin(workCareMin);
      this.workCareThresholdMs = this.workCareMin > 0 ? this.workCareMin * 60_000 : 0;
    }
  }

  getAffectionLevel() {
    const score = this.petCount * 2 + this.feedCount * 5 + this.focusCompleted * 4;
    if (score >= 120) return { level: 5, title: '灵魂共振 · 满星羁绊', score };
    if (score >= 60) return { level: 4, title: '专属羁绊 · 心有灵犀', score };
    if (score >= 25) return { level: 3, title: '贴心搭档 · 饼干之交', score };
    if (score >= 8) return { level: 2, title: '熟悉伙伴 · 默契渐生', score };
    return { level: 1, title: '初遇契约 · 刚刚相识', score };
  }

  resolvePinnedSticker(stickerId) {
    return this.stickers.find(s => s.id === stickerId)?.id ?? null;
  }

  setPinnedSticker(stickerId) {
    this.pinnedSticker = this.resolvePinnedSticker(stickerId);
    return this.pinnedSticker;
  }

  setCustomLines(lines) {
    this.customLines = PersonaEngine.normalizeCustomLines(lines);
  }

  static normalizeCustomLines(lines) {
    if (!Array.isArray(lines)) return [];
    return lines
      .filter((item) => item && typeof item.text === 'string' && item.text.trim())
      .slice(0, 80)
      .map((item, idx) => ({
        id: String(item.id || `custom_${idx}`),
        category: String(item.category || 'interact_pet'),
        sticker: String(item.sticker || 'starry_eyes'),
        text: String(item.text).trim().slice(0, 120),
      }));
  }

  // The catalog and moods are read-only. Only the short history lists change in place.
  checkpoint() {
    return {
      ...this, recentKeys: this.recentKeys.slice(), recentStickers: this.recentStickers.slice(),
      pokeTimestamps: this.pokeTimestamps.slice(),
    };
  }

  setFocusActive(active) {
    this.focusActive = Boolean(active);
  }

  #interpolate(template, vars = {}) {
    return String(template || '').replace(/\{(\w+)\}/g, (_, k) => {
      return vars[k] !== undefined && vars[k] !== null ? String(vars[k]) : '';
    });
  }

  #pickLine(category, vars = {}, avoidCurrent = true, preferredStickers = null) {
    const persona = this.getActivePersona();
    const fallback = this.data.personas[this.data.defaultPersona];
    const basePool =
      (persona?.lines?.[category] && persona.lines[category].length > 0
        ? persona.lines[category]
        : fallback?.lines?.[category]) || [];
    const customMatches = (this.customLines || []).filter(
      (c) => c.category === category || c.category === 'all'
    );
    const pool = customMatches.length > 0 ? [...basePool, ...customMatches] : basePool;

    if (pool.length === 0) {
      return {
        sticker: 'roger',
        text: '随时在岗，有事喊我一声就好喵～',
      };
    }

    let candidates = pool.map((item, idx) => ({ item, key: `${this.personaId}:${category}:${idx}` }));
    if (Array.isArray(preferredStickers) && preferredStickers.length > 0) {
      const preferred = candidates.filter((c) => preferredStickers.includes(c.item.sticker));
      if (preferred.length > 0) candidates = preferred;
    }
    if (avoidCurrent && candidates.length > 1) {
      // Strongly avoid repeating BOTH recent line keys AND recent stickers for rich visual variety!
      const freshBoth = candidates.filter(
        (c) => !this.recentKeys.includes(c.key) && !this.recentStickers.includes(c.item.sticker)
      );
      if (freshBoth.length > 0) {
        candidates = freshBoth;
      } else {
        const freshKey = candidates.filter((c) => !this.recentKeys.includes(c.key));
        if (freshKey.length > 0) candidates = freshKey;
      }
    }

    const chosen = candidates[Math.floor(Math.random() * candidates.length)];
    this.recentKeys.push(chosen.key);
    if (this.recentKeys.length > 14) this.recentKeys.shift();
    if (chosen.item.sticker) {
      this.recentStickers.push(chosen.item.sticker);
      if (this.recentStickers.length > 12) this.recentStickers.shift();
    }

    return {
      sticker: chosen.item.sticker || 'roger',
      text: this.#interpolate(chosen.item.text, vars),
    };
  }

  #preferredStickersForTool(category, toolLabel = '') {
    const t = String(toolLabel || '').toLowerCase();
    if (!t) return null;
    if (category === 'agent_coding') {
      if (/git|merge|commit|branch|\bpr\b|合并|分支/.test(t)) return ['git_merge', 'working'];
      if (/css|svg|html|ui|theme|style|design|color|rig|icon|样式|美化|界面/.test(t)) return ['draw_palette', 'working'];
      if (/clean|refactor|delete|remove|format|lint|重构|清理/.test(t)) return ['refactor_broom', 'working'];
      if (/sql|db|database|cache|store|prisma|redis|数据|缓存/.test(t)) return ['database_gem', 'working'];
      if (/auth|key|token|env|secret|config|mcp|plugin|密钥|配置/.test(t)) return ['api_key', 'shield_guard'];
      if (/hotfix|patch|workaround|热修|补丁/.test(t)) return ['hotfix_bandaid', 'debug_net'];
      if (/readme|\.md|doc|skill|guide|文档|笔记/.test(t)) return ['note', 'read_docs'];
      if (/fix|bug|修|排查/.test(t)) return ['debug_net', 'squish', 'working'];
    }
    if (category === 'agent_terminal') {
      if (/git|merge|push|pull|commit|pr/.test(t)) return ['git_merge', 'terminal_cmd'];
      if (/deploy|publish|install|release|cloud|upload|docker|部署|安装|发布/.test(t)) return ['deploy_cloud', 'launch'];
      if (/render|preview|screenshot|capture|png|渲染|预览/.test(t)) return ['camera_snap', 'terminal_cmd'];
      if (/test|verify|check|pytest|jest|audit|security|测试|验|校验/.test(t)) return ['shield_guard', 'sample', 'terminal_cmd'];
      if (/build|compile|编译/.test(t)) return ['terminal_cmd', 'launch', 'push'];
      return ['terminal_cmd', 'launch'];
    }
    if (category === 'agent_review') {
      if (/diff|compare|对比/.test(t)) return ['compare', 'peek_code'];
      if (/readme|\.md|doc|skill|spec|文档/.test(t)) return ['read_docs', 'peek_code'];
      return ['peek_code', 'read_docs', 'inspect'];
    }
    if (category === 'agent_searching') {
      if (/web|http|url|fetch|github|market|网|搜索/.test(t)) return ['web_search', 'inspect'];
      if (/bug|error|trace|log|排查|报错/.test(t)) return ['detective_clue', 'inspect'];
      return ['web_search', 'detective_clue', 'inspect'];
    }
    if (category === 'agent_thinking') {
      if (/calc|math|count|price|quota|algo|算|统计/.test(t)) return ['math_calc', 'ai_brain'];
      return ['ai_brain', 'think', 'lightbulb'];
    }
    return null;
  }

  #motionForCategory(category, sticker = '') {
    if (category === 'agent_coding' || category === 'agent_terminal') return 'work';
    if (sticker === 'nap_bubble' || sticker === 'night' || sticker === 'spent') return 'sleepy';
    if (sticker === 'pout_sulky' || sticker === 'table_flip' || sticker === 'warning_cone'
        || sticker === 'freeze_cold' || sticker === 'cry_river' || sticker === 'ban_stamp') return 'shiver';
    if (sticker === 'clap' || sticker === 'starry_eyes' || sticker === 'trophy_win'
        || sticker === 'git_merge' || sticker === 'deploy_cloud' || sticker === 'cake_party'
        || sticker === 'sing_mic' || sticker === 'peace_v' || sticker === 'crown_queen'
        || sticker === 'ice_cream' || sticker === 'energy_drink') return 'hop';
    if (sticker === 'gaming' || sticker === 'working' || sticker === 'terminal_cmd'
        || sticker === 'draw_palette' || sticker === 'math_calc') return 'work';
    switch (category) {
      case 'quota_exhausted':
      case 'time_night':
        return 'sleepy';
      case 'quota_critical':
      case 'interact_poke_many':
      case 'agent_error':
      case 'agent_error_streak':
        return 'shiver';
      case 'quota_reset':
      case 'reconnected':
      case 'agent_done':
      case 'agent_fix_victory':
      case 'agent_long_done':
      case 'affection_levelup':
      case 'interact_feed':
      case 'interact_pet':
        return 'hop';
      case 'agent_coding':
      case 'agent_terminal':
        return 'work';
      default:
        return 'float';
    }
  }

  #badgeForCategory(category) {
    const map = {
      quota_abundant: '满血充沛',
      quota_steady: '稳步输出',
      quota_low: '偏低提醒',
      quota_critical: '额度告急',
      quota_exhausted: '等待重置',
      quota_reset: '满血回充',
      quota_drop: '高能消耗',
      agent_thinking: '深度思考',
      agent_coding: '敲代码中',
      agent_review: '认真审码',
      agent_terminal: '执行终端',
      agent_searching: '排查检索',
      agent_waiting: '等你回复',
      agent_done: '任务收工',
      agent_fix_victory: '破障收工',
      agent_long_done: '大功告成',
      agent_error: '抓虫警戒',
      agent_error_streak: '连环抓虫',
      interact_pet: '摸头害羞',
      interact_poke_many: '连戳红温',
      interact_feed: '干饭开心',
      interact_wish: '流星许愿',
      affection_levelup: '羁绊升级',
      idle_cozy: '惬意摸鱼',
      idle_care: '暖心护肝',
      time_morning: '早安元气',
      time_afternoon: '下午茶',
      time_night: '深夜护肝',
      time_offwork: '准备下班',
      offline: '离线陪伴',
      reconnected: '无缝重连',
      custom: '特别发言',
    };
    return map[category] || '陪伴中';
  }

  #quotaVars(quotaSummary) {
    const primary = quotaSummary?.primary;
    const percent = bucket => Number.isFinite(bucket?.remainingPercent) ? bucket.remainingPercent : null;
    const pct = percent(primary) ?? '--';
    const pct5h = percent(quotaSummary?.gemini5h) ?? '--';
    const pctWeek = percent(quotaSummary?.geminiWeekly) ?? '--';
    const reset = primary?.resetTime ? formatCountdown(primary.resetTime) : (primary?.resetCountdown || '下个周期');
    const model = primary?.name || 'Gemini';
    const aff = this.getAffectionLevel();
    return {
      primary, pct, pct5h, pctWeek, reset, model,
      petCount: this.petCount,
      level: aff.level,
      affTitle: aff.title.split('·')[0].trim(),
    };
  }

  #markWorkStart(now) {
    this.lastCompletion = null;
    if (this.lastActiveAt && now - this.lastActiveAt >= WORK_BREAK_RESET_MS) {
      this.continuousWorkMs = 0;
    }
    if (!this.workStartedAt) this.workStartedAt = now;
    this.lastActiveAt = now;
  }

  #finishWorkSegment(now, failed = false) {
    if (this.workStartedAt) {
      const elapsed = Math.max(0, Math.min(2 * 3600_000, now - this.workStartedAt));
      this.continuousWorkMs += elapsed;
    }
    const wasError = this.hadErrorInTask;
    const wasLong = this.workToolCount >= 5 || (this.workStartedAt && now - this.workStartedAt >= LONG_TASK_MS);
    this.workStartedAt = 0;
    this.workToolCount = 0;
    this.errorStreak = 0;
    this.hadErrorInTask = false;
    this.lastActiveAt = now;
    this.lastCompletion = { wasError, wasLong, failed };
    return this.lastCompletion;
  }

  #tier(quota) {
    if (!quota?.live && quota?.mode !== 'demo') return 'offline';
    return classifyQuotaLevel(quota.primary?.remainingPercent);
  }

  #holdInteraction(until) {
    if (!this.interactionUntil && this.lastWorkState !== 'idle') this.resumeMood = this.currentMood;
    this.lockedUntil = this.interactionUntil = until;
  }

  #clearInteraction() {
    if (this.interactionUntil) this.lockedUntil = 0;
    this.interactionUntil = 0;
    this.resumeMood = null;
  }

  #showQuota(quota, category = this.#tier(quota), drop, silent = false) {
    const qv = this.#quotaVars(quota);
    const picked = this.#pickLine(category, { ...qv, drop });
    this.#clearInteraction();
    this.pendingQuota = false;
    // Record delivery only after the expression actually changes.
    this.lastQuotaCategory = category;
    this.idleSinceAt = Date.now();
    this.currentMood = {
      category,
      ...picked,
      motion: this.#motionForCategory(category, picked.sticker),
      badge: this.#badgeForCategory(category),
      updatedAt: Date.now(),
      ...(silent ? { silent: true } : {}),
    };
    return this.currentMood;
  }

  // Reads and timers can both expire temporary moods, even without activity RPC.
  // Settling is one-shot so ordinary reads never cycle idle dialogue.
  advanceTime(quota) {
    const now = Date.now();
    const finished = this.lastWorkState === 'done' && now - this.doneAt >= 25_000;
    if (finished) {
      this.lastWorkState = 'idle';
      this.doneAt = 0;
      this.resumeMood = null;
      this.idleSinceAt = now;
    }
    if (now < this.interactionUntil) return this.currentMood;
    const expired = this.interactionUntil > 0;
    if (expired) {
      const previous = this.resumeMood;
      this.#clearInteraction();
      if (previous && this.lastWorkState !== 'idle') this.currentMood = previous;
    }
    const active = this.lastWorkState === 'working' || this.lastWorkState === 'waiting';
    const deferred = this.pendingQuota && !active && now >= this.lockedUntil;
    const tier = this.#tier(quota);
    const resumeIdle = expired || (finished && this.currentMood.category !== tier);
    if (deferred) {
      return this.#showQuota(quota);
    }
    if (resumeIdle && this.lastWorkState === 'idle') {
      // After configurable minutes of continuous coding, offer a warm break reminder once when settling to idle.
      if (finished && this.workCareThresholdMs > 0 && this.continuousWorkMs >= this.workCareThresholdMs &&
          tier !== 'quota_critical' && tier !== 'quota_exhausted' && quota?.mode !== 'demo') {
        this.continuousWorkMs = 0;
        const picked = this.#pickLine('idle_care', this.#quotaVars(quota));
        this.idleSinceAt = now;
        this.lastCozyAt = now;
        this.currentMood = {
          category: 'idle_care',
          ...picked,
          motion: this.#motionForCategory('idle_care', picked.sticker),
          badge: this.#badgeForCategory('idle_care'),
          updatedAt: now,
        };
        return this.currentMood;
      }
      // Quietly return to resting idle expression without re-popping a speech bubble.
      return this.#showQuota(quota, tier, undefined, true);
    }

    // Natural low-noise life while truly idle (skipped during demo mode, focus sessions, and critical/exhausted alerts)
    if (this.lastWorkState === 'idle' && !this.focusActive && quota?.mode !== 'demo' &&
        tier !== 'quota_critical' && tier !== 'quota_exhausted' && now >= this.lockedUntil) {
      // 1) Crossed into a new time-of-day window (once per slot per day)
      const slotKey = getTimeSlotKey(now);
      if (slotKey && slotKey !== this.greetedTimeSlot) {
        const timeCat = getTimeCategory(new Date(now));
        this.greetedTimeSlot = slotKey;
        this.lastCozyAt = now;
        const picked = this.#pickLine(timeCat, this.#quotaVars(quota));
        this.currentMood = {
          category: timeCat,
          ...picked,
          motion: this.#motionForCategory(timeCat, picked.sticker),
          badge: this.#badgeForCategory(timeCat),
          updatedAt: now,
        };
        return this.currentMood;
      }

      // 2) Long uninterrupted idle (configurable; 0 disables): cozy desktop-pet pose
      if (this.idleCozyFirstMs > 0) {
        const idleElapsed = now - this.idleSinceAt;
        const sinceCozy = this.lastCozyAt ? (now - this.lastCozyAt) : idleElapsed;
        if (idleElapsed >= this.idleCozyFirstMs && sinceCozy >= (this.lastCozyAt ? this.idleCozyRepeatMs : this.idleCozyFirstMs)) {
          this.lastCozyAt = now;
          const h = new Date(now).getHours();
          const lateNight = h >= 23 || h < 5;
          const cozyCat = lateNight ? 'time_night' : 'idle_cozy';
          const picked = this.#pickLine(cozyCat, this.#quotaVars(quota), true, lateNight ? ['nap_bubble', 'night'] : null);
          this.currentMood = {
            category: cozyCat,
            ...picked,
            motion: this.#motionForCategory(cozyCat, picked.sticker),
            badge: this.#badgeForCategory(cozyCat),
            updatedAt: now,
          };
          return this.currentMood;
        }
      }
    }

    return this.currentMood;
  }

  reactToQuota(quotaSummary, { force = false } = {}) {
    const tier = this.#tier(quotaSummary);
    const primary = quotaSummary?.primary;
    const pct = primary?.remainingPercent;
    const source = tier === 'offline' ? null :
      [quotaSummary.mode, primary.id, primary.window].join('/');
    // Comparing different windows or manually selected presets creates false spikes.
    const comparable = !force && source && source === this.lastQuotaSource && this.lastPrimaryPct !== null;
    const delta = comparable ? pct - this.lastPrimaryPct : 0;
    const justExhausted = tier === 'quota_exhausted' &&
      (tier !== this.lastQuotaCategory || this.pendingQuota);
    this.lastPrimaryPct = source ? pct : null;
    this.lastQuotaSource = source;

    if (force || justExhausted) {
      return this.#showQuota(quotaSummary, tier);
    }
    if (delta >= 25 && pct >= 80) return this.#showQuota(quotaSummary, 'quota_reset');
    if (delta <= -6 && tier !== 'quota_exhausted') {
      return this.#showQuota(quotaSummary, 'quota_drop', Math.abs(Math.round(delta * 10) / 10));
    }

    this.pendingQuota = tier !== this.lastQuotaCategory;
    return this.advanceTime(quotaSummary);
  }

  reactToActivity(activity, quotaSummary) {
    this.advanceTime(quotaSummary);
    if (!activity) return this.currentMood;
    const now = Date.now();
    const qv = this.#quotaVars(quotaSummary);
    const nextState = activity.runningCount > 0
      ? 'working'
      : (activity.waitingCount > 0 ? 'waiting' : 'idle');

    // If a fine-grained tool hook fired within the last 5s, let the tool hook own the expression
    if (nextState === 'working' && this.lastHookAt && now - this.lastHookAt < 5000) {
      return this.currentMood;
    }

    // Transition: idle/waiting -> working
    if (nextState === 'working' && this.lastWorkState !== 'working') {
      this.#clearInteraction();
      this.#markWorkStart(now);
      this.lastWorkState = 'working';
      this.doneAt = 0;
      const toolLabel = activity.runningCount > 1
        ? `${activity.runningCount} 个并发任务`
        : (activity.activeTitle || '反重力任务');
      const category = activity.runningCount > 1 ? 'agent_coding' : 'agent_thinking';
      const parallelPool = ['magic_star', 'launch', 'working', 'push'];
      const picked = this.#pickLine(category, { ...qv, tool: toolLabel });
      const chosenSticker = activity.runningCount > 1
        ? parallelPool[Math.floor(Math.random() * parallelPool.length)]
        : picked.sticker;
      this.currentMood = {
        category,
        sticker: chosenSticker,
        text: picked.text,
        motion: activity.runningCount > 1 ? 'work' : 'float',
        badge: activity.runningCount > 1 ? '多线并行' : '正在干活',
        updatedAt: now,
      };
      return this.currentMood;
    }

    // Transition: -> waiting for user input/approval (persona-aware!)
    if (nextState === 'waiting' && this.lastWorkState !== 'waiting') {
      this.#clearInteraction();
      this.lastCompletion = null;
      this.lastWorkState = 'waiting';
      this.doneAt = 0;
      const picked = this.#pickLine('agent_waiting', qv);
      this.currentMood = {
        category: 'agent_waiting',
        sticker: picked.sticker,
        text: picked.text,
        motion: 'float',
        badge: '等你回复',
        updatedAt: now,
      };
      return this.currentMood;
    }

    // Approval can be cancelled or completed without another running sample.
    if (nextState === 'idle' && (this.lastWorkState === 'working' || this.lastWorkState === 'waiting')) {
      // An idle sample can briefly lag behind a new tool hook. Don't settle
      // that task before its error or completion hook has had a chance to arrive.
      if (this.lastWorkState === 'working' && this.lastHookAt && now - this.lastHookAt < 2500) {
        return this.currentMood;
      }
      const { wasError, wasLong } = this.#finishWorkSegment(now);
      this.lastWorkState = 'done';
      this.doneAt = now;
      this.#clearInteraction();
      const donePool = wasError ? 'agent_fix_victory' : (wasLong ? 'agent_long_done' : 'agent_done');
      const picked = this.#pickLine(donePool, { ...qv, tool: '当前任务' });
      this.currentMood = {
        category: 'agent_done',
        sticker: picked.sticker,
        text: picked.text,
        motion: 'hop',
        badge: this.#badgeForCategory(donePool),
        updatedAt: now,
      };
      return this.currentMood;
    }

    return this.currentMood;
  }

  reactToHook(event, quotaSummary) {
    const now = Date.now();
    const eventName = String(event?.event || event?.hookEventName || '');
    const tool = String(event?.toolLabel || event?.toolName || '当前任务');
    const qv = this.#quotaVars(quotaSummary);

    let category = null;
    let poolCategory = null;
    let preferredStickers = null;
    let holdMs = 3500;
    if (eventName === 'PreToolUse') {
      category = mapToolToCategory(event?.toolName || '', tool);
      preferredStickers = this.#preferredStickersForTool(category, tool);
      this.#markWorkStart(now);
      this.workToolCount += 1;
      this.lastWorkState = category === 'agent_waiting' ? 'waiting' : 'working';
      this.doneAt = 0;
      holdMs = 5000;
      // Avoid sticker flicker only when we are STILL displaying this exact tool category within 1.5s
      if (category === this.lastToolCategory && this.currentMood?.category === category &&
          now - this.lastToolSwitchedAt < TOOL_SAME_CAT_COOLDOWN_MS) {
        this.lastHookAt = now;
        this.lockedUntil = now + holdMs;
        return this.currentMood;
      }
      this.lastToolCategory = category;
      this.lastToolSwitchedAt = now;
    } else if (eventName === 'PostToolUse' && event?.hasError) {
      this.#markWorkStart(now);
      this.errorStreak += 1;
      this.hadErrorInTask = true;
      category = 'agent_error';
      poolCategory = this.errorStreak >= 2 ? 'agent_error_streak' : 'agent_error';
      this.lastWorkState = 'working';
      this.lastToolCategory = '';
      holdMs = 6000;
    } else if (eventName === 'PreInvocation') {
      this.#markWorkStart(now);
      category = 'agent_thinking';
      this.lastWorkState = 'working';
      this.doneAt = 0;
      this.lastToolCategory = '';
      holdMs = 4500;
    } else if (eventName === 'Stop' || eventName === 'PostInvocation') {
      // Stop, PostInvocation and an idle RPC sample can all end the same task.
      if (this.lastWorkState === 'done' && this.lastCompletion) return this.currentMood;
      this.lastToolCategory = '';
      if (event?.hasError) {
        category = 'agent_error';
        poolCategory = this.errorStreak > 0 ? 'agent_error_streak' : 'agent_error';
        this.#finishWorkSegment(now, true);
      } else {
        const { wasError, wasLong } = this.#finishWorkSegment(now);
        category = 'agent_done';
        poolCategory = wasError ? 'agent_fix_victory' : (wasLong ? 'agent_long_done' : 'agent_done');
      }
      this.lastWorkState = 'done';
      this.doneAt = now;
      holdMs = 8000;
    } else if (eventName === 'SessionStart') {
      this.lastCompletion = null;
      const timeCat = getTimeCategory(new Date(now));
      if (timeCat) this.greetedTimeSlot = getTimeSlotKey(now);
      category = timeCat || this.#tier(quotaSummary);
      this.lastWorkState = 'idle';
      this.idleSinceAt = now;
      this.doneAt = 0;
      holdMs = 5000;
    }

    if (!category) return this.currentMood;
    const effectivePool = poolCategory || category;
    this.#clearInteraction();
    this.lastHookAt = now;
    const picked = this.#pickLine(effectivePool, { ...qv, tool }, true, preferredStickers);
    this.lockedUntil = now + holdMs;
    this.currentMood = {
      category,
      sticker: picked.sticker,
      text: picked.text,
      motion: this.#motionForCategory(effectivePool, picked.sticker),
      badge: this.#badgeForCategory(effectivePool),
      updatedAt: now,
    };
    return this.currentMood;
  }

  reactToInteraction(action, quotaSummary, payload = {}) {
    this.advanceTime(quotaSummary);
    const now = Date.now();
    this.idleSinceAt = now;
    const prevLevel = this.getAffectionLevel().level;

    let category = 'interact_pet';
    let holdMs = 6500;
    let levelUp = false;

    if (action === 'pet' || action === 'click') {
      this.petCount += 1;
      this.pokeTimestamps.push(now);
      this.pokeTimestamps = this.pokeTimestamps.filter((t) => now - t < 2400);
      if (this.pokeTimestamps.length >= 4) {
        category = 'interact_poke_many';
        this.pokeTimestamps = [];
        holdMs = 7000;
      } else {
        levelUp = this.getAffectionLevel().level > prevLevel;
        category = levelUp ? 'affection_levelup' : 'interact_pet';
        holdMs = levelUp ? 8500 : 6500;
      }
    } else if (action === 'random_sticker') {
      const qv = this.#quotaVars(quotaSummary);
      // Shuffle-bag pick across ALL 100 stickers (48 Hajimi + 52 Gemini-chan exclusives)
      const pool = this.stickers.filter((s) => !this.recentStickers.includes(s.id));
      const list = pool.length > 0 ? pool : this.stickers;
      const chosen = list[Math.floor(Math.random() * list.length)] || { id: 'levitate', caption: 'Gemini娘·反重力漂浮', scene: '轻盈浮空陪伴中' };
      this.recentStickers.push(chosen.id);
      if (this.recentStickers.length > 24) this.recentStickers.shift();
      if (this.pinnedSticker) this.pinnedSticker = chosen.id;
      const motions = ['float', 'hop', 'work'];
      const shortName = chosen.caption.replace(/^(哈基米|Gemini娘)·/, '');
      this.#holdInteraction(now + 9000);
      this.currentMood = {
        category: 'custom',
        sticker: chosen.id,
        text: `换上「${shortName}」啦～（5h ${qv.pct5h}% · 周 ${qv.pctWeek}%）`,
        motion: motions[Math.floor(Math.random() * motions.length)],
        badge: chosen.tag === 'banana' ? '限定表情' : shortName,
        updatedAt: now,
      };
      return this.currentMood;
    } else if (action === 'feed') {
      this.feedCount += 1;
      levelUp = this.getAffectionLevel().level > prevLevel;
      category = levelUp ? 'affection_levelup' : 'interact_feed';
      holdMs = levelUp ? 8500 : 7500;
    } else if (action === 'wish') {
      category = 'interact_wish';
      holdMs = 7000;
    } else if (action === 'next_quote') {
      const roll = Math.random();
      const timeCat = getTimeCategory(new Date(now));
      if (roll < 0.25 && timeCat) category = timeCat;
      else if (roll < 0.55) category = 'idle_cozy';
      else category = this.#tier(quotaSummary);
      holdMs = 8000;
    } else if (action === 'reconnected') {
      category = 'reconnected';
      holdMs = 8000;
    } else if (action === 'sticker' && payload?.sticker) {
      const found = this.stickers.find((s) => s.id === payload.sticker);
      const nextId = found ? found.id : payload.sticker;
      if (this.pinnedSticker && found) this.pinnedSticker = found.id;
      const shortName = found ? found.caption.replace(/^(哈基米|Gemini娘)·/, '') : '自由展示';
      this.#holdInteraction(now + 9000);
      this.currentMood = {
        category: 'custom',
        sticker: nextId,
        text: payload.text || (found ? `已切换「${shortName}」· ${found.scene}` : '换上新表情啦喵！'),
        motion: payload.motion || 'hop',
        badge: shortName,
        updatedAt: now,
      };
      return this.currentMood;
    } else if (action === 'say' && payload?.text) {
      const duration = Number(payload.durationMs);
      this.#holdInteraction(now + (Number.isFinite(duration) && duration > 0 ? duration : 9000));
      this.currentMood = {
        category: 'custom',
        sticker: payload.sticker || this.currentMood.sticker || 'roger',
        text: String(payload.text).slice(0, 140),
        motion: payload.motion || 'hop',
        badge: payload.badge || '特别发言',
        updatedAt: now,
        ...(payload.sticker ? { overridePin: true } : {}),
      };
      return this.currentMood;
    }

    const qv = this.#quotaVars(quotaSummary);
    const picked = this.#pickLine(category, {
      ...qv,
      tool: '主人的任务',
    });
    this.#holdInteraction(now + holdMs);
    this.currentMood = {
      category,
      sticker: picked.sticker,
      text: picked.text,
      motion: this.#motionForCategory(category, picked.sticker),
      badge: this.#badgeForCategory(category),
      updatedAt: now,
    };
    return this.currentMood;
  }

  reactToFocus(phase, info = {}) {
    const now = Date.now();
    const label = info.label ? `「${String(info.label).slice(0, 24)}」` : '专注番茄';
    const mins = Number(info.focusMin || 25);
    const breakMin = Number(info.breakMin || 5);
    this.idleSinceAt = now;
    if (phase === 'start') {
      this.focusActive = true;
      this.#holdInteraction(now + 8000);
      this.currentMood = {
        category: 'focus_start',
        sticker: 'working',
        text: `进入 ${mins} 分钟${label}！我帮你安静护航，一起心流拉满喵～`,
        motion: 'work',
        badge: '番茄专注中',
        updatedAt: now,
      };
    } else if (phase === 'complete') {
      this.focusActive = false;
      this.focusCompleted += 1;
      this.#holdInteraction(now + 12000);
      const picks = ['trophy_win', 'clap', 'drink_water', 'stretch'];
      const st = picks[this.focusCompleted % picks.length];
      this.currentMood = {
        category: 'focus_complete',
        sticker: st,
        text: `🎉 ${mins} 分钟${label}达成！羁绊经验 +4，快休息 ${breakMin} 分钟喝口水伸个懒腰吧～`,
        motion: 'hop',
        badge: '番茄达标',
        updatedAt: now,
      };
    } else if (phase === 'break_done') {
      this.focusActive = false;
      this.#holdInteraction(now + 9000);
      this.currentMood = {
        category: 'focus_break_done',
        sticker: 'coffee',
        text: '课间充电完成！准备开启下一轮心流专注了吗喵？',
        motion: 'hop',
        badge: '满血归来',
        updatedAt: now,
      };
    } else if (phase === 'stop') {
      this.focusActive = false;
      this.#holdInteraction(now + 5500);
      this.currentMood = {
        category: 'custom',
        sticker: 'sparkle_tea',
        text: '本轮番茄钟已结束，节奏由你掌控，随时再开一局～',
        motion: 'float',
        badge: '休息一下',
        updatedAt: now,
      };
    }
    return this.currentMood;
  }

  reactToHealthReminder(kind = 'water') {
    const now = Date.now();
    this.idleSinceAt = now;
    this.#holdInteraction(now + 11000);
    if (kind === 'stretch') {
      this.currentMood = {
        category: 'idle_care',
        sticker: 'stretch',
        text: '久坐提醒到啦～站起来转转肩膀、伸个大懒腰再继续写代码喵！',
        motion: 'float',
        badge: '起身伸懒腰',
        updatedAt: now,
        overridePin: true,
      };
    } else {
      this.currentMood = {
        category: 'idle_care',
        sticker: 'drink_water',
        text: '吨吨吨喝水时间到！补充点水分，写起 Bug 都少了呢喵～',
        motion: 'hop',
        badge: '喝水提醒',
        updatedAt: now,
        overridePin: true,
      };
    }
    return this.currentMood;
  }

  reactToQuotaAlert(kind, vars = {}) {
    // A threshold notification must not downgrade an exhausted balance.
    if (this.currentMood.category === 'quota_exhausted' && kind !== 'recovered') return this.currentMood;
    const now = Date.now();
    this.#holdInteraction(now + 11000);
    if (kind === 'recovered') {
      this.currentMood = {
        category: 'quota_reset',
        sticker: 'quota_full',
        text: `✨ 额度回血满档啦（当前 ${vars.pct ?? '--'}%）！可以火力全开继续冲刺喵！`,
        motion: 'hop',
        badge: '回血提醒',
        updatedAt: now,
      };
    } else if (kind === 'low_weekly') {
      this.currentMood = {
        category: 'quota_low',
        sticker: 'quota_panic',
        text: `⚠ 每周额度已低于你设定的 ${vars.threshold}% 预警线（剩余 ${vars.pct}%），建议合理分配火力～`,
        motion: 'shiver',
        badge: '周额预警',
        updatedAt: now,
      };
    } else {
      this.currentMood = {
        category: 'quota_low',
        sticker: 'quota_panic',
        text: `⚠ 5小时额度已低于 ${vars.threshold}% 预警线（剩余 ${vars.pct}%，重置 ${vars.reset || '--'}），记得悠着点用喵～`,
        motion: 'shiver',
        badge: '额度预警',
        updatedAt: now,
      };
    }
    return this.currentMood;
  }

  getState() {
    const persona = this.getActivePersona();
    const mood = (this.pinnedSticker && !this.currentMood?.overridePin)
      ? { ...this.currentMood, sticker: this.pinnedSticker, pinned: true }
      : (this.pinnedSticker ? { ...this.currentMood, pinned: true } : this.currentMood);
    return {
      personaId: this.personaId,
      personaName: persona.name,
      personaBadge: persona.badge,
      personaAccent: persona.accent,
      personaTagline: persona.tagline,
      personas: this.getPersonaList(),
      petCount: this.petCount,
      feedCount: this.feedCount,
      focusCompleted: this.focusCompleted,
      pinnedSticker: this.pinnedSticker,
      affection: this.getAffectionLevel(),
      mood,
    };
  }
}
