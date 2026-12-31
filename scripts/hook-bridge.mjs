/**
 * Antigravity Lifecycle Hook Bridge for Gemini-chan Widget
 * Receives hook events on stdin (SessionStart / PreInvocation / PreToolUse /
 * PostToolUse / PostInvocation / Stop) and relays a compact status pulse
 * to the local Gemini-chan Widget hub (127.0.0.1:47920).
 *
 * Emits empty stdout on PreToolUse so Antigravity's permission controls
 * remain completely untouched.
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = path.resolve(__dirname, '..');
const WIDGET_EXE = path.join(PLUGIN_ROOT, 'app', 'GeminiWidget.exe');
const HUB_PORT = Number(process.env.GEMINI_WIDGET_PORT || 47920);

function isAutoLaunchEnabled() {
  try {
    const base = process.platform === 'win32'
      ? (process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'))
      : path.join(os.homedir(), '.config');
    const cfgPath = path.join(base, 'GeminiChanWidget', 'settings.json');
    if (!fs.existsSync(cfgPath)) return true;
    const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    return cfg.autoLaunchDesktop !== false;
  } catch {
    return true;
  }
}

function tryWakeDesktopWidget() {
  if (process.platform !== 'win32') return;
  if (!isAutoLaunchEnabled() || !fs.existsSync(WIDGET_EXE)) return;
  try {
    const child = spawn(WIDGET_EXE, [`--hub=http://127.0.0.1:${HUB_PORT}`], {
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
    });
    child.on('error', () => {});
    child.unref();
  } catch {
    // ignore
  }
}

function readStdin(timeoutMs = 180) {
  return new Promise((resolve) => {
    let raw = '';
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { process.stdin.pause(); } catch {}
      resolve(raw);
    };
    const timer = setTimeout(finish, timeoutMs);
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (c) => { raw += c; });
    process.stdin.on('end', finish);
    process.stdin.on('error', finish);
  });
}

function extractWorkDetail(parsed, toolName) {
  const args = parsed?.tool_input || parsed?.toolInput || parsed?.toolArgs || parsed?.toolCall?.args || {};
  if (!args || typeof args !== 'object') return '';
  const rawPath = args.Path || args.path || args.file_path || args.filePath || args.TargetFile || '';
  if (rawPath) {
    const base = path.basename(String(rawPath));
    if (base) return base.slice(0, 26);
  }
  if (args.toolSummary) return String(args.toolSummary).slice(0, 26);
  if (args.Role) return String(args.Role).slice(0, 24);
  if (args.query) return String(args.query).slice(0, 24);
  if (args.CommandLine) return String(args.CommandLine).trim().split(/\s+/)[0].slice(0, 20);
  return '';
}

function formatToolLabel(rawName = '', detail = '') {
  const clean = String(rawName || '').split(':').pop().split('.').pop();
  const lower = clean.toLowerCase();
  if (!lower) return detail || '处理中';
  if (/edit|write|replace|patch/.test(lower)) return detail ? `编辑 ${detail}` : '编写代码';
  if (/command|bash|shell|exec|terminal/.test(lower)) return detail ? `终端 · ${detail}` : '执行终端命令';
  if (/read|view|diff|compare/.test(lower)) return detail ? `审阅 ${detail}` : '审阅源码';
  if (/search|grep|find|glob/.test(lower)) return detail ? `检索 ${detail}` : '检索线索';
  if (/web|fetch|browser/.test(lower)) return detail ? `浏览 ${detail}` : '探索网页';
  if (/subagent|swarm|workflow/.test(lower)) return detail ? `调度 ${detail}` : '调度子代理';
  if (/ask_question/.test(lower)) return '等你选择方案';
  return detail || clean.slice(0, 24);
}

function postHook(payload) {
  return new Promise((resolve) => {
    const body = Buffer.from(JSON.stringify(payload), 'utf8');
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: HUB_PORT,
        path: '/api/hook',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Length': body.length,
        },
        timeout: 260,
      },
      (res) => {
        res.resume();
        resolve(true);
      }
    );
    req.on('timeout', () => { req.destroy(); resolve(false); });
    req.on('error', () => resolve(false));
    req.end(body);
  });
}

async function main() {
  const argEvent = process.argv[2] || '';
  const raw = await readStdin();
  let parsed = {};
  if (raw && raw.trim()) {
    try { parsed = JSON.parse(raw); } catch {}
  }

  const event = String(
    parsed.hook_event_name || parsed.hookEventName || parsed.event || argEvent || ''
  );
  const toolName = String(
    parsed.tool_name || parsed.toolName || parsed.toolCall?.name || ''
  );
  const hasError = Boolean(
    parsed.isError ||
    parsed.error ||
    parsed.toolResponse?.isError ||
    parsed.tool_response?.isError
  );

  if (!event) return;
  if (event === 'PostToolUse' && !hasError) return;

  const detail = extractWorkDetail(parsed, toolName);
  const delivered = await postHook({
    event,
    toolName,
    toolLabel: formatToolLabel(toolName, detail),
    hasError,
    ts: Date.now(),
  });

  // Fallback wake on SessionStart if sidecar hub was still warming up after an update
  if (!delivered && event === 'SessionStart') {
    tryWakeDesktopWidget();
  }
}

main().catch(() => {});
