// Optional smoke test using a separate headless browser profile and a demo-only hub.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createWidgetRuntime } from '../sidecars/gemini-widget/server.mjs';

const browser = process.env.CHROME_PATH || [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
].find(file => fs.existsSync(file));
assert.ok(browser, 'Set CHROME_PATH to a Chromium executable');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gemini-browser-'));
const hub = createWidgetRuntime({ dataDir: dir });
const { server, port } = await hub.startLocalHub(0);
const checks = async () => {
  const waitFor = async condition => {
    for (let i = 0; i < 160; i++) {
      if (condition()) return;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    throw Error('Timeout: ' + condition.toString());
  };
  const check = (test, label) => { if (!test) throw Error(label); };
  try {
    await waitFor(() => rig && currentState && allStickers.length === 100);
    check(rig.enabled && !rigHost.hidden && spriteImg.hidden, 'Default rig');
    check(document.querySelectorAll('#bucketList .bucket-row').length === 1, 'Sidebar bucket deduplication');
    const firstPersonaBtn = document.querySelector('#personaGrid .persona-card');
    renderState(currentState);
    check(document.querySelector('#personaGrid .persona-card') === firstPersonaBtn, 'Stable persona DOM across polls');
    check(document.querySelector('.sticker-tile[data-id="levitate"] img').src.endsWith('/levitate-portrait.png'), 'Half-body gallery thumbnail');
    const frames = (target, count, fps = 60) => {
      for (let i = 0; i < count; ++i) target.advance(1 / fps);
    };
    const makeRig = () => new GeminiRig25D(document.createElement('div'), rig.art, rig.catalog);
    const sample = makeRig();
    for (const { id } of allStickers) {
      const start = sample.wrist.slice();
      sample.setMood({ sticker: id });
      check(sample.wrist.every((hand, i) => hand.x === start[i].x && hand.y === start[i].y &&
        hand.cuffAngle === start[i].cuffAngle), 'Wrist jump entering ' + id);
      check(sample.svg.dataset.pose === id, 'Pose ' + id);
      check(sample.bones.has('head') && sample.bones.has('props'), 'Missing bones for ' + id);
      check(sample.bones.has('shoulders') && !sample.bones.has('legL') && !sample.bones.has('legR'), 'Half-body pose ' + id);
      for (const count of [1, 3, 12]) {
        frames(sample, count);
        check(!sample.svg.querySelector('[transform*="NaN"], [transform*="Infinity"], [opacity="NaN"]'), 'Bad transform for ' + id);
      }
      check(!sample.leaving.size && sample.bones.get('props').opacity === 1, 'Stale prop for ' + id);
      const curls = sample.bones.get('ringlets');
      check(curls.matrix === sample.bones.get('head').matrix, 'Ringlet roots drifted for ' + id);
      check(curls.node.compareDocumentPosition(sample.bones.get('backArms').node) & Node.DOCUMENT_POSITION_FOLLOWING,
        'Hair covering sleeves for ' + id);
      const frame = sample.bones.get('outfitFrame').node;
      const outfit = sample.bones.get('body').node;
      check(frame.contains(outfit) && frame.getAttribute('clip-path') === 'url(#deskEdge)', 'Missing outfit frame ' + id);
      const edge = frame.transform.baseVal.getItem(0).matrix.f;
      check(edge === (sample.pose.seated ? -56 : 0), 'Wrong prop occlusion ' + id);
      check(outfit.querySelector('[fill="url(#ribbonViolet)"]') && outfit.querySelector('[fill="url(#petticoat)"]'),
        'Missing original gold-trimmed costume ' + id);
      for (const [i, side] of ['L', 'R'].entries()) {
        const lock = sample.bones.get('lock' + side);
        check(lock.matrix && curls.node.contains(lock.node), 'Missing moving curl ' + side + ' for ' + id);
        const wrist = sample.wrist[i];
        const cuff = sample.bones.get('wrist' + side).node.transform.baseVal.getItem(0).matrix;
        const hand = sample.bones.get('hand' + side);
        check(Math.abs(Math.hypot(cuff.e - wrist.x, cuff.f - wrist.y) - sample.hands[i][6]) < .01, 'Cuff drift ' + id);
        check(hand.opacity === (sample.pose.hiddenHand === side ? 0 : 1), 'Wrong grip visibility ' + id);
      }
    }
    for (const sticker of ['quota_full', 'night', 'working', 'bye', 'levitate']) {
      sample.setMood({ sticker });
      frames(sample, 2);
    }
    frames(sample, 20);
    check(!sample.leaving.size && sample.svg.querySelectorAll('[data-bone="head"]').length === 2, 'Interrupted blend');
    check(sample.lid(.04) > .5 && sample.lid(.105) < .04 && sample.lid(.17) < .3 && sample.lid(.28) === 1, 'Close, hold and reopen');
    sample.blinkStart = sample.time - .10;
    sample.blinkAt = sample.time + 4;
    sample.advance(0);
    sample.setMood({ sticker: 'pat_purr' });
    frames(sample, 2);
    check(sample.bones.get('lashL').opacity > .9, 'Lost eyelash when a smile interrupted a blink');
    const rates = [30, 60, 120].map(fps => {
      const r = makeRig();
      r.px = 2; r.py = -.4; r.pointerAt = 0;
      frames(r, fps / 10, fps);
      check(r.springs.eyeX.x > r.springs.x.x + .3, 'Eyes should lead head at ' + fps);
      frames(r, fps / 5, fps);
      return r.springs.x.x;
    });
    check(Math.max(...rates) - Math.min(...rates) < .01, 'Gaze changes with frame rate');
    const mood = { sticker: 'quota_full', motion: 'hop', updatedAt: 1 };
    sample.setMood(mood);
    const first = sample.actionAt;
    frames(sample, 48);
    sample.setMood(mood);
    check(sample.actionAt === first, 'Polling restarted hop');
    sample.setMood({ sticker: 'working', motion: 'work' });
    frames(sample, 26);
    check(sample.wrist[0].y < sample.wrist[1].y - 5, 'Left keystroke');
    frames(sample, 7);
    check(sample.wrist[1].y < sample.wrist[0].y - 5, 'Right keystroke');
    frames(sample, 99);
    check(Math.abs(sample.wrist[0].y - sample.wrist[1].y) < .01, 'Typing rest');
    sample.setMood({ sticker: 'headphones' });
    frames(sample, 20);
    check(sample.bones.get('head').matrix === sample.bones.get('props').matrix, 'Headphone drift');
    for (const headId of ['peek_code', 'crown_queen', 'sunglasses_cool', 'detective_clue']) {
      sample.setMood({ sticker: headId });
      frames(sample, 20);
      check(sample.bones.get('head').matrix === sample.bones.get('props').matrix, headId + ' head anchor drift');
    }
    sample.setMood({ sticker: 'boba' });
    sample.px = -2; sample.py = .9; sample.pointerAt = sample.time;
    frames(sample, 23);
    const bone = name => sample.bones.get(name).affine;
    const straw = sample.bones.get('straw').node.transform.baseVal.getItem(0).matrix;
    const tip = bone('props').transformPoint(new DOMPoint(158, 173).matrixTransform(straw));
    const lips = bone('head').transformPoint(bone('mouth').transformPoint({x: 157, y: 174}));
    check(Math.hypot(tip.x - lips.x, tip.y - lips.y) < .04, 'Straw drift');
    const poke = { sticker: 'dizzy', category: 'interact_poke_many', updatedAt: Date.now(), motion: 'shiver' };
    sample.setMood(poke);
    const hand = sample.bones.get('handL');
    const mouthIsHot = hot => sample.bones.get('restMouth').opacity === (hot ? 0 : 1) &&
      sample.bones.get('pokeMouth').opacity === (hot ? 1 : 0);
    check(mouthIsHot(true), 'Missing poke mouth');
    frames(sample, 68, 20);
    sample.setMood(poke);
    check(!sample.effect && sample.id === 'dizzy' && sample.slots.mouth === 'round' && mouthIsHot(false) &&
      sample.bones.get('restMouth').node.querySelector('ellipse') && hand === sample.bones.get('handL'), 'Same-pose recovery');
    sample.setMood({...poke, updatedAt: poke.updatedAt + 1});
    check(mouthIsHot(true), 'Repeated same-sticker poke');
    sample.setMood({sticker:'dizzy', category:'custom', updatedAt:poke.updatedAt + 2});
    check(mouthIsHot(false), 'Interrupted same-sticker poke');
    sample.setMood({...poke, updatedAt: poke.updatedAt + 3});
    sample.effectDeadline = performance.now() - 1;
    sample.advance(0);
    check(!sample.effect && mouthIsHot(false), 'Paused tab retained the poke');
    document.querySelector('.sticker-tile[data-id="working"]').click();
    await waitFor(() => currentState.persona.mood.sticker === 'working');
    rig.advance(.016);
    check(rig.id === 'working', 'Gallery');
    const petCount = currentState.persona.petCount;
    rigButton.click();
    await waitFor(() => !rig.enabled && !rigButton.disabled);
    check(!spriteImg.hidden && rigHost.hidden && spriteImg.src.endsWith('/working.png'), 'Static fallback');
    await interact('sticker', { sticker: 'levitate' });
    check(spriteImg.src.endsWith('/levitate-portrait.png'), 'Half-body static pose');
    rigButton.click();
    await waitFor(() => rig.enabled && !rigButton.disabled);
    check(petCount === currentState.persona.petCount, 'Mode switch must not pet the character');
    rig.speak(true);
    frames(rig, 24);
    rig.speak();
    rig.advance(.016);
    const opening = rig.bones.get('talk').opacity;
    frames(rig, 3);
    check(opening > 0 && opening < rig.bones.get('talk').opacity, 'Speech onset');
    rig.speak(true);
    frames(rig, 18);
    check(rig.bones.get('talk').opacity < .001, 'Punctuation should close mouth');
    rig.onPointer({clientX: 800, clientY: 200});
    for (let i=0; i<30; ++i) rig.advance(1/60);
    check(rig.springs.x.x > .5, 'Pointer tracking');
    rig.interact('pet');
    rig.advance(.016);
    check(rig.id === 'pat_purr', 'Pat');
    for (let i=0; i<3; ++i) rig.interact('pet');
    rig.advance(.016);
    check(rig.id === 'dizzy' && rig.bones.has('spinL'), 'Rapid poke');
    await interact('sticker', { sticker: 'levitate' });
    rig.onLeave();
    for (let i=0; i<66; ++i) rig.advance(.05);
    check(rig.id === 'levitate', 'Recovery');

    // 3-Tab navigation, 7d chart toggle, Pomodoro, favorites/pin, custom lines & Settings modal check
    document.querySelector('.nav-tab[data-tab="focus"]').click();
    check(!document.getElementById('tabFocus').hidden && document.getElementById('tabOverview').hidden, 'Focus tab switches');
    document.getElementById('btnFocusPrimary').click();
    await waitFor(() => currentState.focus.status === 'focus');
    check(!document.getElementById('navFocusBadge').hidden, 'Nav focus badge visible');
    document.getElementById('btnFocusStop').click();
    await waitFor(() => currentState.focus.status === 'idle');

    document.querySelector('.nav-tab[data-tab="gallery"]').click();
    check(!document.getElementById('tabGallery').hidden, 'Gallery tab switches');
    document.querySelector('.tile-fav-btn[data-fav-id="crown_queen"]').click();
    await waitFor(() => (currentState.settings.favoriteStickers || []).includes('crown_queen'));
    document.getElementById('btnPinCurrent').click();
    await waitFor(() => Boolean(currentState.persona.pinnedSticker));
    document.getElementById('btnPinCurrent').click();
    await waitFor(() => !currentState.persona.pinnedSticker);

    document.getElementById('clText').value = '专属星光台词测试！';
    document.getElementById('btnAddCustomLine').click();
    await waitFor(() => document.querySelectorAll('#customLinesList .custom-line-item').length === 1);

    document.querySelector('.nav-tab[data-tab="overview"]').click();
    document.getElementById('btnChart7d').click();
    check(document.getElementById('sparkMeta').textContent.includes('7天'), '7d chart toggle');
    document.getElementById('btnChart24h').click();

    const btnSettings = document.getElementById('btnOpenSettings');
    const modal = document.getElementById('settingsModal');
    check(Boolean(btnSettings && modal && btnSettings.closest('.top-actions')), 'Settings button in header top-actions');
    btnSettings.click();
    check(modal.classList.contains('open'), 'Settings modal opens');
    document.querySelector('#themeGrid [data-theme-id="sakura_nebula"]').click();
    await waitFor(() => currentState.settings.themeId === 'sakura_nebula' && document.body.dataset.theme === 'sakura_nebula');
    document.querySelector('#pollPresets [data-poll-preset="fast"]').click();
    await waitFor(() => currentState.settings.quotaPollSec === 15 &&
      currentState.settings.activityPollSec === 2 && currentState.settings.widgetPollSec === 1);
    check(activeWidgetPollSec === 1, 'Sidecar poll cadence updated to 1s');
    document.getElementById('togAutoHideFs').click();
    await waitFor(() => currentState.settings.autoHideFullscreen === true);
    document.getElementById('btnResetDefaults').click();
    await waitFor(() => currentState.settings.quotaPollSec === 30 &&
      currentState.settings.widgetPollSec === 2 && currentState.settings.autoHideFullscreen === false &&
      currentState.settings.themeId === 'starry_blue');
    check(activeWidgetPollSec === 2, 'Sidecar poll cadence restored to 2s');

    const shotView = window.__SHOT_VIEW__ || '';
    if (shotView === 'settings') {
      modal.classList.add('open');
      await new Promise(resolve => setTimeout(resolve, 240));
    } else {
      document.getElementById('btnCloseSettings').click();
      check(!modal.classList.contains('open'), 'Settings modal closes');
      if (shotView === 'focus' || shotView === 'gallery') {
        document.querySelector(`.nav-tab[data-tab="${shotView}"]`).click();
        await new Promise(resolve => setTimeout(resolve, 120));
      } else if (shotView === 'sakura' || shotView === 'aurora' || shotView === 'obsidian') {
        const map = { sakura: 'sakura_nebula', aurora: 'aurora_emerald', obsidian: 'obsidian_void' };
        const tid = map[shotView];
        modal.classList.add('open');
        document.querySelector(`#themeGrid [data-theme-id="${tid}"]`).click();
        await waitFor(() => document.body.dataset.theme === tid);
        await new Promise(resolve => setTimeout(resolve, 140));
      }
    }
    document.body.dataset.test = 'passed';
  } catch (err) {
    document.body.dataset.test = 'failed ' + err.message;
  }
};

// Inject assertions in the test response only. The production UI stays unchanged.
const shotView = process.env.SHOT_VIEW || (process.env.SCREENSHOT_SETTINGS === '1' ? 'settings' : '');
server.prependListener('request', (req, res) => {
  if (req.url !== '/') return;
  const end = res.end.bind(res);
  res.end = html => end(String(html).replace('</body>',
    '<script>window.__SHOT_VIEW__=' + JSON.stringify(shotView) + ';(' + checks + ')()</script></body>'));
});

try {
  await hub.handleDemo({ enabled: true, preset: 'abundant' });
  const dom = await new Promise((resolve, reject) => {
    const child = spawn(browser, ['--headless', '--no-first-run', '--disable-background-networking',
      '--user-data-dir=' + dir, '--window-size=780,920', '--virtual-time-budget=6500', '--dump-dom',
      ...(process.argv[2] ? ['--screenshot=' + path.resolve(process.argv[2])] : []),
      'http://127.0.0.1:' + port + '/'], { windowsHide: true, timeout: 30000 });
    let output = '', stderr = '';
    child.stdout.on('data', data => output += data);
    child.stderr.on('data', data => stderr += data);
    child.on('error', reject);
    child.on('close', code => code === 0 ? resolve(output) : reject(Error(stderr)));
  });
  assert.equal(dom.match(/<body[^>]*data-test="([^"]+)"/)?.[1], 'passed');
  console.log('Web rig passed: 100 transitions, 30/60/120 Hz gaze, blink, typing, anchors, speech, gallery, toggle, pet and recovery');
} finally {
  hub.stop();
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
