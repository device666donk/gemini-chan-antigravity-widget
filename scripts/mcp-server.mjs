/**
 * Zero-dependency Node.js ESM MCP Server for Gemini-chan Antigravity Widget
 * Speaks JSON-RPC 2.0 over stdio (newline-delimited JSON / MCP stdio transport).
 *
 * Tools:
 * - gemini_widget_status   : Read live quota, countdowns, Gemini-chan mood & affection
 * - gemini_widget_say      : Show a custom speech line + Hajimi sticker on the widget
 * - gemini_widget_interact : Pet, feed cookies, make a wish, or switch Gemini-chan persona
 * - gemini_widget_launch   : Launch or focus the native Windows floating desktop widget
 */

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
let PLUGIN_VERSION = '1.5.0';
try {
  PLUGIN_VERSION = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', 'plugin.json'), 'utf8')).version || PLUGIN_VERSION;
} catch {}

const HUB_PORT = Number(process.env.GEMINI_WIDGET_PORT || 47920);
const SERVER_INFO = {
  name: 'gemini-chan-widget',
  version: PLUGIN_VERSION,
};

const TOOLS = [
  {
    name: 'gemini_widget_status',
    description: '获取 Gemini 娘反重力挂件的实时剩余额度、重置倒计时、当前人设发言、好感度与桌面挂件状态。',
    inputSchema: {
      type: 'object',
      properties: {
        refresh: { type: 'boolean', description: '是否强制立刻刷新一次反重力额度' },
      },
    },
  },
  {
    name: 'gemini_widget_say',
    description: '让桌面上的 Gemini 娘立刻说出指定台词并切换对应的哈基米表情贴纸。',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'Gemini 娘要展示的气泡发言（建议 40 字以内）' },
        sticker: {
          type: 'string',
          description: '100 张表情 ID 之一（48 张哈基米 + 52 张 Gemini 娘全场景限定），如 working, peek_code, git_merge, terminal_cmd, deploy_cloud, ai_brain, crown_queen, sunglasses_cool, trophy_win, cake_party, drink_water, ramen_night, star_jar, passed, fix, love, oom, levitate',
        },
        motion: {
          type: 'string',
          enum: ['float', 'hop', 'work', 'shiver', 'sleepy'],
          description: '挂件动画姿态',
        },
      },
      required: ['text'],
    },
  },
  {
    name: 'gemini_widget_interact',
    description: '与 Gemini 娘互动（摸头 pet / 投喂饼干 feed / 许愿 wish / 换一句 next_quote）或切换人设（energetic / tsundere / gentle / worker）。',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['pet', 'random_sticker', 'feed', 'wish', 'next_quote'],
          description: '互动动作（摸头 / 随机切换100张表情 / 投喂 / 许愿 / 换一句）',
        },
        persona: {
          type: 'string',
          enum: ['energetic', 'tsundere', 'gentle', 'worker'],
          description: '可选：切换 Gemini 娘人设风格',
        },
      },
    },
  },
  {
    name: 'gemini_widget_launch',
    description: '启动或唤醒 Windows 原生悬浮桌面挂件（GeminiWidget.exe）。',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
];

class HubResponseError extends Error {}

function hubRequest(method, urlPath, body = null) {
  return new Promise((resolve, reject) => {
    const payload = body ? Buffer.from(JSON.stringify(body), 'utf8') : null;
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: HUB_PORT,
        path: urlPath,
        method,
        headers: payload
          ? {
              'Content-Type': 'application/json; charset=utf-8',
              'Content-Length': payload.length,
            }
          : {},
        timeout: 4500,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('error', reject);
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let result;
          try {
            result = JSON.parse(text);
          } catch {
            return reject(new HubResponseError('挂件中心返回了无效数据'));
          }
          if (res.statusCode < 200 || res.statusCode >= 300 || result?.ok !== true) {
            return reject(new HubResponseError(result?.error || `HTTP ${res.statusCode}`));
          }
          resolve(result);
        });
      }
    );
    req.on('timeout', () => { req.destroy(new Error('Widget hub timed out')); });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function sendMessage(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

async function handleToolCall(name, args = {}) {
  try {
    if (name === 'gemini_widget_status') {
      // Only the desktop polls state via GET. Other clients must not renew its heartbeat.
      const state = await hubRequest('POST', '/api/state', { refresh: args.refresh === true });
      const q = state.quota || {};
      const p = q.primary;
      const summary = [
        `✨ Gemini 娘状态：${state.persona?.personaName || '元气哈基米'}（${state.persona?.mood?.badge || '陪伴中'}）`,
        `💬 当前发言：「${state.persona?.mood?.text || ''}」`,
        p
          ? `📊 主额度 (${p.name})：剩余 ${p.remainingPercent}%（重置倒计时：${p.resetCountdown}）`
          : '📊 主额度：等待同步',
        q.secondary
          ? `📊 扩展额度 (${q.secondary.name})：剩余 ${q.secondary.remainingPercent}%（重置倒计时：${q.secondary.resetCountdown}）`
          : null,
        `💖 羁绊等级：Lv.${state.persona?.affection?.level || 1} ${state.persona?.affection?.title || ''}`,
        q.analytics && q.analytics.burnRatePerHour >= 0.5
          ? `🔥 当前燃速：${q.analytics.burnRatePerHour}%/h（续航预测：${q.analytics.estimatedExhaustionLabel}）`
          : null,
        state.focus && (state.focus.status === 'focus' || state.focus.status === 'break')
          ? `🍅 番茄钟：${state.focus.status === 'focus' ? '专注中' : '休息中'}（剩余 ${Math.ceil((state.focus.remainingMs || 0) / 60000)} 分钟）`
          : null,
        `🔌 数据来源：${q.sourceLabel || '未知'}`,
      ].filter(Boolean).join('\n');

      return {
        content: [{ type: 'text', text: summary }],
        structuredContent: state,
      };
    }

    if (name === 'gemini_widget_say') {
      const res = await hubRequest('POST', '/api/interact', {
        action: 'say',
        text: args.text,
        sticker: args.sticker,
        motion: args.motion || 'hop',
      });
      return {
        content: [{ type: 'text', text: `已让 Gemini 娘发言：「${res.mood?.text || args.text}」（表情：${res.mood?.sticker || args.sticker || '默认'}）` }],
        structuredContent: res,
      };
    }

    if (name === 'gemini_widget_interact') {
      let lastRes = {};
      if (args.persona) {
        lastRes = await hubRequest('POST', '/api/config', { personaId: args.persona });
      }
      if (args.action) {
        lastRes = await hubRequest('POST', '/api/interact', { action: args.action });
      }
      const mood = lastRes.mood || lastRes.persona?.mood;
      return {
        content: [{ type: 'text', text: `互动完成！Gemini 娘回应：「${mood?.text || '喵～'}」` }],
        structuredContent: lastRes,
      };
    }

    if (name === 'gemini_widget_launch') {
      const res = await hubRequest('POST', '/api/desktop/launch', {});
      return {
        content: [{ type: 'text', text: '已唤醒 Gemini 娘 Windows 悬浮桌面挂件！' }],
        structuredContent: res,
      };
    }

    return {
      isError: true,
      content: [{ type: 'text', text: `Unknown tool: ${name}` }],
    };
  } catch (err) {
    return {
      isError: true,
      content: [{
        type: 'text',
        text: err instanceof HubResponseError
          ? `挂件操作失败：${err.message}`
          : `无法连接到本地 Gemini 娘挂件中心 (127.0.0.1:${HUB_PORT})：${err.message}。请确认插件 Sidecar 已启用或已运行 start-widget.vbs。`,
      }],
    };
  }
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

rl.on('line', async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let req;
  try {
    req = JSON.parse(trimmed);
  } catch {
    return;
  }

  const { id, method, params } = req;
  if (method === 'initialize') {
    sendMessage({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: params?.protocolVersion || '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO,
      },
    });
    return;
  }

  if (method === 'notifications/initialized' || id === undefined) {
    return;
  }

  if (method === 'ping') {
    sendMessage({ jsonrpc: '2.0', id, result: {} });
    return;
  }

  if (method === 'tools/list') {
    sendMessage({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
    return;
  }

  if (method === 'tools/call') {
    const result = await handleToolCall(params?.name, params?.arguments || {});
    sendMessage({ jsonrpc: '2.0', id, result });
    return;
  }

  sendMessage({
    jsonrpc: '2.0',
    id,
    error: { code: -32601, message: `Method not found: ${method}` },
  });
});
