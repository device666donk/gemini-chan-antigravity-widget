// Native SVG counterpart of GeminiRig25DControl. Only the selected symbols enter
// the document. All paths and pose parameters come from the same two assets as WPF.
(() => {
  'use strict';
  const { sin, cos, abs, min, max, random, PI } = Math;
  const clamp = (value, range = 1) => max(-range, min(range, value));
  const mix = (a, b, t) => a + (b - a) * t;
  const turn = (a, b, t) => t >= 1 ? b : a + (b - a - 360 * Math.round((b - a) / 360)) * t;
  const ease = t => {
    t = max(0, min(1, t));
    return t * t * (3 - 2 * t);
  };
  const pulse = (age, rise, fall) => ease(age / rise) * (1 - ease((age - rise) / fall));
  const keyLift = (time, starts) => {
    let lift = 0;
    for (const start of starts) lift += pulse(time - start, .088, .054);
    return lift;
  };
  const ns = 'http://www.w3.org/2000/svg';
  const group = () => document.createElementNS(ns, 'g');

  class Spring {
    x = 0;
    v = 0;
    step(goal, hz, damping, dt, maxSpeed = 0) {
      const n = max(1, Math.ceil(dt * 120)), h = dt / n;
      for (let i = 0; i < n; ++i) {
        this.v += ((goal - this.x) * hz * hz - 2 * damping * hz * this.v) * h;
        if (maxSpeed > 0) this.v = clamp(this.v, maxSpeed);
        this.x += this.v * h;
      }
      if (abs(this.x - goal) < .00001 && abs(this.v) < .0001) { this.x = goal; this.v = 0; }
      return this.x;
    }
  }

  class GeminiRig25D {
    static async create(host, request = window.fetch.bind(window)) {
      const [vector, catalog] = await Promise.all([
        request('/gemini-rig.svg').then(response => response.text()),
        request('/rig-poses.json').then(response => response.json()),
      ]);
      const art = new DOMParser().parseFromString(vector, 'image/svg+xml');
      if (art.querySelector('parsererror')) throw new Error('Invalid Gemini SVG');
      return new GeminiRig25D(host, art, catalog);
    }

    constructor(host, art, catalog) {
      this.host = host;
      this.art = art;
      this.catalog = catalog;
      this.svg = document.importNode(art.documentElement, false);
      this.svg.setAttribute('aria-hidden', 'true');
      const defs = document.importNode(art.querySelector('defs'), true);
      for (const stamp of defs.querySelectorAll(':scope > g')) stamp.remove();
      this.svg.appendChild(defs);
      this.bones = new Map();
      this.springs = {};
      for (const name of ['x', 'y', 'bounce', 'hair', 'tailL', 'tailR', 'shoulders', 'curl',
        'ears', 'pin', 'fringe', 'lockL', 'lockR', 'eyeX', 'eyeY', 'nod', 'roll', 'speech',
        'warmth', 'still', 'lift', 'jellyX', 'jellyY', 'bodyYaw']) this.springs[name] = new Spring();
      this.timing = catalog.timing;
      this.wrist = [0, 1].map(() => ({ x: 0, y: 0, angle: 0, size: 1, cuffAngle: 0, cuffOffset: 0 }));
      this.leaving = new Map();
      this.actionAt = this.spokenAt = this.eyeChange = -5;
      this.requested = 'levitate';
      this.motion = 'float';
      this.time = this.phase = this.gx = this.gy = 0;
      this.glanceAt = this.speechUntil = this.pauseUntil = 0;
      this.blinkAt = 2.8 + random() * 2.7;
      this.twitchAt = 1;
      this.twitchStart = this.blinkStart = -1;
      this.pointerAt = -5;
      this.px = this.py = 0;
      this.taps = [];
      this.onPointer = event => {
        const rect = this.host.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        this.px = (event.clientX - rect.left) * 2 / rect.width - 1;
        this.py = (event.clientY - rect.top) * 2 / rect.height - 1.05;
        this.pointerAt = this.time;
        this.hovering = abs(this.px) < .63 && this.py > -.85 && this.py < .35;
      };
      this.onLeave = () => { this.hovering = false; this.pointerAt = min(this.pointerAt, this.time - 2.05); };
      this.frame = stamp => {
        const dt = this.previous ? min(.05, (stamp - this.previous) / 1000) : 0;
        this.previous = stamp;
        try {
          this.advance(dt);
          this.raf = requestAnimationFrame(this.frame);
        } catch (error) {
          this.enable(false);
          this.host.dispatchEvent(new CustomEvent('rigerror', { detail: error }));
        }
      };
      this.build(this.requested);
      this.advance(0);
      host.replaceChildren(this.svg);
    }

    enable(enabled) {
      if (this.enabled === enabled) return;
      this.enabled = enabled;
      this.host.hidden = !enabled;
      if (enabled) {
        this.previous = 0;
        window.addEventListener('pointermove', this.onPointer, { passive: true });
        document.documentElement.addEventListener('pointerleave', this.onLeave);
        this.raf = requestAnimationFrame(this.frame);
      } else {
        cancelAnimationFrame(this.raf);
        window.removeEventListener('pointermove', this.onPointer);
        document.documentElement.removeEventListener('pointerleave', this.onLeave);
        this.onLeave();
        this.effect = null;
      }
    }

    // Expand <use> into live groups so both pupils, sleeves, etc. can move
    // independently. The outline pass keeps only explicitly marked silhouettes.
    expand(source, side, rim) {
      side = source.dataset.side || side;
      const isUse = source.localName === 'use';
      const branch = isUse || source.localName === 'g';
      if (rim && !branch && !source.dataset.rim) return null;
      const node = isUse ? group() : document.importNode(source, false);
      node.removeAttribute('id');
      if (isUse) {
        const slot = source.dataset.slot;
        const symbol = slot ? this.slots[slot === 'iris' || slot === 'eye' ? slot + side : slot]
          : source.getAttribute('href').slice(1);
        const ref = this.art.getElementById(symbol);
        if (!ref) throw new Error('Missing rig symbol ' + symbol);
        if (source.hasAttribute('transform')) node.setAttribute('transform', source.getAttribute('transform'));
        const child = this.expand(ref, side, rim);
        if (child) node.appendChild(child);
      } else if (branch) {
        for (const child of source.children) {
          const element = this.expand(child, side, rim);
          if (element) node.appendChild(element);
        }
      } else if (rim) {
        node.setAttribute('stroke', '#fff');
        node.setAttribute('stroke-width', source.dataset.rim);
        if (source.hasAttribute('fill') && source.getAttribute('fill') !== 'none') node.setAttribute('fill', '#fff');
      }
      if (branch && !node.childElementCount) return null;
      let name = source.dataset.bone;
      if (name) {
        if (['pupil', 'shine', 'spin', 'fanSpin'].includes(name)) name += side;
        const [cx, cy] = (source.dataset.pivot || '160 160').split(' ').map(Number);
        if (rim) this.bones.get(name).rim = node;
        else this.bones.set(name, { node, cx, cy, z: Number(source.dataset.z || 0) });
      }
      return node;
    }

    keep(key) {
      const bone = this.bones.get(key);
      if (bone?.opacity > .05) this.leaving.set(key, bone);
    }

    blend(key, amount, follow) {
      const from = this.leaving.get(key);
      if (!from) return;
      if (amount < 1) {
        const next = this.bones.get(key);
        if (follow) {
          from.node.setAttribute('transform', next.matrix);
          if (from.rim) from.rim.setAttribute('transform', next.matrix);
        }
        const fade = follow ? min(1, (1 - amount) * 1.65) : 1 - amount;
        this.opacity(from, min(fade, from.opacity));
        this.opacity(next, next.opacity * (follow ? min(1, amount * 1.65) : amount));
        return;
      }
      from.node.remove();
      from.rim?.remove();
      this.leaving.delete(key);
    }

    lash(key, lid) {
      const lash = 1 - ease(lid * 3);
      const from = this.leaving.get(key);
      if (!from) return lash;
      const age = this.time - this.eyeChange;
      const scale = this.lid(age), { close } = this.timing;
      from.node.setAttribute('transform', 'translate(0 ' + from.cy * (1 - scale) + ') scale(1 ' + scale + ') ' + from.matrix);
      const blend = ease((age - close * .6) / (close * .4));
      this.blend(key, blend, false);
      return max(lash, (1 - ease(from.height * scale * 3)) * (1 - blend));
    }

    build(id) {
      this.prior = this.wrist.slice();
      this.priorDesk = this.desk ?? 0;
      this.changedAt = this.id ? this.time : -5;
      const pose = this.catalog.poses[id];
      this.leaving.clear();
      this.keep('props');
      if (this.pose && pose.eyes !== this.pose.eyes) {
        this.eyeChange = this.time;
        this.keep('eyeL');
        this.keep('eyeR');
      }
      if (this.pose && pose.arms !== this.pose.arms) {
        for (const key of ['backArmL', 'backArmR', 'armL', 'armR', 'wristL', 'wristR', 'handL', 'handR']) this.keep(key);
      }
      this.pose = pose;
      this.hands = this.catalog.arms[pose.arms];
      const [arm, cuff] = this.catalog.armArt[pose.arms] || this.catalog.armArt.default;
      this.slots = {
        irisL: 'rose', irisR: 'honey',
        eyeL: pose.eyes === 'wink' ? 'star' : pose.eyes,
        eyeR: pose.eyes === 'wink' ? 'happy' : pose.eyes,
        mouth: pose.mouth === 'wave' ? 'waveMouth' : pose.mouth,
        voice: pose.mouth === 'panic' ? 'panic' : ['round', 'pout', 'tiny'].includes(pose.mouth) ? 'round' : 'joy',
        prop: id, arm, cuff,
        leftHand: this.hands[0][3], rightHand: this.hands[1][3],
      };
      const root = this.art.querySelector('[data-bone="root"]');
      this.bones.clear();
      const figure = this.expand(root, '', false);
      const border = this.expand(root, '', true);
      for (const [key, from] of this.leaving) {
        const next = this.bones.get(key);
        next.node.before(from.node);
        if (from.rim && next.rim) next.rim.before(from.rim);
      }
      this.svg.replaceChildren(this.svg.firstElementChild, border, figure);
      this.svg.dataset.pose = this.id = id;
    }

    setMood({ sticker, motion, category, updatedAt } = {}) {
      const previousEffect = this.effect;
      this.requested = Object.hasOwn(this.catalog.poses, sticker) ? sticker : 'levitate';
      if (motion !== this.motion || updatedAt !== this.lastEvent || (!this.effect && this.requested !== this.id)) this.actionAt = this.time;
      this.motion = motion;
      this.pokeMood = category === 'interact_poke_many';
      if (updatedAt !== this.lastEvent) {
        this.lastEvent = updatedAt;
        const hot = this.pokeMood;
        const remain = (hot ? 3.2 : 1.1) - max(0, (Date.now() - updatedAt) / 1000);
        if ((hot || category === 'interact_pet') && remain > 0) this.react(hot ? 'dizzy' : 'pat_purr', remain);
        else this.effect = null;
      }
      if ((this.effect || this.requested) !== this.id || previousEffect !== this.effect) this.advance(0);
    }

    speak(pause = false) {
      if (!this.enabled) return;
      if (pause) { this.speechUntil = this.time; this.pauseUntil = this.time + .072; return; }
      if (this.time >= this.speechUntil) this.spokenAt = max(this.time, this.pauseUntil);
      this.speechUntil = this.time + .095;
    }
    react(name, duration) {
      if (this.effect !== name) this.springs.bounce.v = 1.55;
      this.effect = name;
      this.effectEnd = this.time + duration;
      this.effectDeadline = performance.now() + 1000 * duration;
    }
    interact(action) {
      if (!this.enabled) return;
      this.springs.bounce.v = action === 'pet' ? 1.85 : .92;
      if (action !== 'pet') return;
      const now = performance.now();
      this.taps = this.taps.filter(stamp => now - stamp < 2400);
      this.taps.push(now);
      const hot = this.taps.length >= 4;
      if (hot) this.taps.length = 0;
      this.react(hot ? 'dizzy' : 'pat_purr', hot ? 3.2 : 1.1);
    }

    opacity(b, value) {
      if (b.opacity === value) return;
      b.opacity = value;
      b.node.setAttribute('opacity', value);
      if (b.rim) b.rim.setAttribute('opacity', value);
    }

    move(key, dx = 0, dy = 0, angle = 0, sx = 1, sy = 1, opacity = 1, depth) {
      const b = this.bones.get(key);
      if (!b) return;
      const { cx, cy } = b, z = depth ?? b.z, x = this.springs.x.x, y = this.springs.y.x;
      const a = angle * PI / 180, c = cos(a), s = sin(a);
      sx *= 1 - .026 * abs(z) * x * x;
      const tx = dx + z * x * 7.5 + cx * (1 - sx*c) + cy * sy*s;
      const ty = dy + z * y * 5 + cy * (1 - sy*c) - cx * sx*s;
      const values = [sx*c, sx*s, -sy*s, sy*c, tx, ty];
      const matrix = 'matrix(' + values.map(n => n.toFixed(4)).join(' ') + ')';
      if (matrix !== b.matrix) {
        b.matrix = matrix;
        b.height = sy*c;
        if (key === 'props' || key === 'head' || key === 'shoulders' || key === 'mouth') b.affine = new DOMMatrix(values);
        b.node.setAttribute('transform', matrix);
        if (b.rim) b.rim.setAttribute('transform', matrix);
      }
      this.opacity(b, opacity);
    }

    // Map the grip and the shoulder to the same space before solving the arm.
    placeArm(i, wave, breath, beat, hop, lift) {
      let [x, y, tilt, , cuffAngle, size, offset] = this.hands[i];
      const cuffRotation = cuffAngle - tilt;
      const sign = i ? 1 : -1, side = i ? 'R' : 'L';
      const { id, time, headAngle, pose: { arms }, armBlend } = this;
      if (id === 'rerun') {
        y = 195 + 13 * lift;
        tilt += sign * 13;
      } else if (arms === 'type') {
        y -= (id === 'bug' ? 3.2 : 6.3) * lift;
        tilt += sign * lift * 5;
        x += 1.4 * sin(time * 3.4 + sign) * lift;
      }
      if (['spread', 'cheer', 'reach'].includes(arms)) y += sign * wave * 2.3 - 3 * hop;
      if (id === 'bye' && i) {
        const greeting = beat * (.33 + .67 * pulse((time - this.changedAt) % 3.5, .55, 1.25));
        x += 7 * greeting;
        tilt += 18 * greeting;
      }
      if (id === 'nice' && !i) y += beat * 1.6;
      if (id === 'note' && !i) {
        const stroke = pulse(time % 2.7, .36, 1.96);
        const dxPen = 2.7 * sin(time * 14) * stroke, dyPen = 1.2 * sin(time * 23) * stroke;
        x += dxPen; y += dyPen;
        this.move('pencil', dxPen, dyPen, dxPen * -.6);
      }
      if (id === 'pat_purr') { x -= sign * breath * 1.6; y += breath * 1.4; }
      if (id === 'clap') {
        const clapBeat = abs(sin(this.phase * 4.8));
        x -= sign * 11 * clapBeat;
        y -= 2.5 * clapBeat;
        tilt += sign * 11 * clapBeat;
      }
      if (id === 'gaming') {
        const tap = pulse((time + (i ? 0.24 : 0)) % 0.68, 0.11, 0.14);
        y -= 3.2 * tap;
        tilt += sign * 4 * tap;
      }
      const cheek = arms === 'face' || arms === 'queue' || (arms === 'salute' && !i);
      const headWear = id === 'headphones' || id === 'peek_code' || id === 'sunglasses_cool';
      const freeHeadProp = id === 'crown_queen' || id === 'detective_clue';
      const target = this.bones.get(cheek ? 'head' : (freeHeadProp ? 'shoulders' : 'props')).affine.transformPoint({x, y});
      if (cheek || headWear) tilt += headAngle;
      const start = this.prior[i];
      const arc = min(6, abs(target.x - start.x) * .1) * 4 * armBlend * (1 - armBlend);
      const w = this.wrist[i] = {
        x: mix(start.x, target.x, armBlend), y: mix(start.y, target.y, armBlend) - arc,
        angle: turn(start.angle, tilt, armBlend), size: mix(start.size, size, armBlend),
        cuffAngle: turn(start.cuffAngle, tilt + cuffRotation, armBlend),
        cuffOffset: mix(start.cuffOffset, offset, armBlend),
      };
      // Crossed forearms start at the tucked elbows rather than the neckline.
      const shoulder = this.bones.get('shoulders').affine.transformPoint({x: 160 + sign * 27, y: arms === 'hug' ? 242 : 210});
      const angle = w.cuffAngle, theta = angle * PI / 180, cuff = w.cuffOffset;
      const cx = w.x - cuff * sin(theta), cy = w.y + cuff * cos(theta);
      const dx = cx - shoulder.x, dy = cy - shoulder.y;
      const armAngle = Math.atan2(dx, -dy) * 180 / PI;
      const armScaleX = (arms === 'hip' ? sign : -sign) * min(1, w.size);
      const armScaleY = max(.12, Math.hypot(dx, dy) / 40);
      const frontArm = arms === 'type' || arms === 'rest' || arms === 'shy'
        || arms === 'hug' || arms === 'catch'
        || (arms === 'salute' && i === 0) || (arms === 'think' && i === 0)
        || (arms === 'check' && i === 1) || (arms === 'hide' && i === 1);
      this.move('backArm' + side, shoulder.x, shoulder.y, armAngle, armScaleX, armScaleY, frontArm ? 0 : 1);
      this.move('arm' + side, shoulder.x, shoulder.y, armAngle, armScaleX, armScaleY, frontArm ? 1 : 0);
      const visible = this.pose.hiddenHand === side ? 0 : 1;
      this.move('wrist' + side, cx, cy, angle, w.size, w.size, arms === 'rest' ? 0 : visible);
      this.move('hand' + side, w.x, w.y, w.angle, -sign * w.size, w.size, visible);
      if (this.leaving.size) {
        const cross = ease((time - this.changedAt) / .128);
        this.blend('backArm' + side, cross, true);
        this.blend('arm' + side, cross, true);
        this.blend('wrist' + side, cross, true);
        this.blend('hand' + side, cross, true);
      }
    }

    placeProps(breath, beat, age) {
      const { id, isTyping, headAngle } = this;
      const opacity = ease((age - .03) / .17);
      if (id === 'headphones' || id === 'peek_code' || id === 'crown_queen' || id === 'sunglasses_cool' || id === 'detective_clue') {
        this.move('props', this.headX, this.headY, headAngle, this.headWidth, this.headHeight, opacity, 0);
      } else {
        let elevation = id === 'night' || id === 'spent' || id === 'nap_bubble' ? -12 : 0;
        const follow = isTyping ? .12 : .58;
        if (id === 'quota_full') elevation -= 2.7 * pulse(age, .33, .62);
        this.move('props', 0, elevation + follow * breath, 0, 1, 1, opacity, isTyping ? .15 : .65);
      }
      this.blend('props', ease(age / .122), false);
      if (id === 'boba' || id === 'pat_purr' || id === 'fire' || id === 'nap_bubble') {
        const inverse = this.bones.get('props').affine.inverse();
        const head = this.bones.get('head').affine;
        if (id === 'pat_purr') {
          const palm = inverse.transformPoint(head.transformPoint({x: 145, y: 62}));
          this.move('pat', palm.x - 145 + 3.2 * beat, palm.y - 62 + 1.4 * beat, headAngle + 2 * beat);
        } else {
          const lips = this.bones.get('mouth').affine.transformPoint({x: 157, y: 174});
          const tip = inverse.transformPoint(head.transformPoint(lips));
          if (id === 'fire') {
            this.move('flame', tip.x - 157, tip.y - 174, headAngle + 3 * beat, .96 + .075 * sin(this.phase * 12));
            return;
          }
          if (id === 'nap_bubble') {
            const puff = .82 + .30 * (.5 - .5 * breath);
            this.move('snotBubble', tip.x - 157, tip.y - 174, headAngle * .5, puff, puff);
            return;
          }
          const angle = Math.atan2(tip.x - 154, 203 - tip.y) - Math.atan2(4, 30);
          const scale = Math.hypot(tip.x - 154, tip.y - 203) / Math.sqrt(916);
          this.move('straw', 0, 0, angle * 180 / PI, scale, scale);
        }
      }
    }

    lid(age) {
      const { close, hold, open } = this.timing;
      return 1 - .97 * (ease(age / close) - ease((age - close - hold) / open));
    }

    advance(dt) {
      dt = max(0, min(.05, dt));
      this.time += dt;
      const { time, springs: sp, motion, timing } = this;
      if (this.effect && (time >= this.effectEnd || performance.now() >= this.effectDeadline)) this.effect = null;
      const id = this.effect || this.requested;
      if (this.id !== id) this.build(id);
      const hot = this.effect === 'dizzy', pose = this.pose;
      const age = time - this.changedAt;
      this.armBlend = ease(age / timing.poseBlend);
      const isTyping = this.isTyping = pose.arms === 'type' || id === 'note';
      const sleepy = motion === 'sleepy' || pose.resting;
      const quiet = sp.still.step(sleepy ? 1 : isTyping ? .68 : 0, 10, 1, dt);
      this.phase += dt * (.72 + .28 * pose.speed);
      const t = this.phase, wave = sin(t * 1.79 + .14 * sin(time * .81)), beat = sin(t * 4.8);
      const breath = -.93 * sin(time * 1.58) - .13 * sin(time * 3.16 + .4);
      if (time >= this.glanceAt) {
        this.gx = (random() - .5) * .46;
        this.gy = (random() - .5) * .22;
        this.glanceAt = time + 1.4 + 2.6 * random();
      }
      const focus = 1 - ease((time - this.pointerAt - 2.05) / 1.32);
      const distance = Math.sqrt(1.6 + this.px * this.px + this.py * this.py);
      const targetX = this.px / distance, targetY = this.py / distance - (this.hovering ? .18 : 0);
      const gazeX = sp.eyeX.step(mix(this.gx, targetX, focus), 31, .91, dt, 8);
      const gazeY = sp.eyeY.step(mix(isTyping ? .46 + this.gy : this.gy, targetY, focus), 30, .92, dt, 7);
      const attention = (1 - .46 * quiet) * (id === 'pat_purr' ? .44 : 1);
      const x = sp.x.step(mix(this.gx * .36, targetX, focus) * attention, 10, 1.02, dt, 2.6);
      const y = sp.y.step(mix(this.gy * .26, targetY, focus) * attention, 10, 1.02, dt, 2.3);
      if (time >= this.blinkAt) {
        this.blinkStart = time;
        this.doubleBlink = !this.doubleBlink && random() < .13;
        this.blinkAt = time + (this.doubleBlink ? .365 : 2.8 + random() * 2.7);
      }
      if (time >= this.twitchAt) {
        this.rightEar = random() < .5;
        this.twitchStart = time;
        this.twitchAt = time + 2.6 + random() * 4.2;
      }
      const blink = min(this.lid(time - this.blinkStart), this.lid(time - this.eyeChange));
      const flick = time - this.twitchStart;
      const twitch = (6 * pulse(flick, .065, .11) - 2.4 * pulse(flick - .13, .07, .15)) * (1 - .55 * quiet);
      const squash = clamp(sp.bounce.step(0, 19, .56, dt), .058);
      const hop = motion === 'hop' && !sleepy && !isTyping ? pulse(time - this.actionAt, .205, .315) : 0;
      const alarm = hot || (motion === 'shiver' && !this.pokeMood) || id === 'quota_panic' || id === 'freeze_cold' || id === 'table_flip' ? 1 : 0;
      const shakeAge = hot ? time - this.effectEnd + 3.2 : age;
      const tremor = alarm * (hot ? 2.1 : 1.15) * sin(time * 32)
        * (pulse(shakeAge, .09, .8) + .5 * pulse(shakeAge % 3.6 - 1.75, .14, .48));
      const bob = (2.65 - quiet * 2) * wave - 5.5 * hop;
      const music = id === 'headphones' || id === 'sing_mic' ? 4.3 * beat : 0;
      const lean = id === 'night' || id === 'nap_bubble' ? -7 : id === 'dizzy' ? 4.8 * wave
        : id === 'think' || id === 'peek_code' || id === 'detective_clue' ? 4.5
        : id === 'smug_cat' || id === 'sunglasses_cool' || id === 'crown_queen' ? 2.7
        : id === 'pout_sulky' ? -3.5 : id === 'pat_purr' ? -2 : 0;
      const pillow = id === 'night' || id === 'spent' || id === 'nap_bubble';
      this.headAngle = sp.roll.step(lean + music + 2.45 * x + .56 * wave, 14, .93, dt, 38);
      // Keep the original face scale and y=176 pivot inside the padded portrait.
      // Apply this before solving the hands, straw and headphones in head space.
      const faceScale = 1.09 / 1.05;
      const pivotShift = (176 * 1.09 - 3 - 5.5) / 1.05 - 176;
      this.headY = pivotShift + faceScale * (breath + sp.nod.step(2.8 * y + (pillow ? 9 : sleepy ? 3 : isTyping ? 1.6 : 0), 13, .95, dt));
      this.headX = faceScale * (2.3 * x + tremor);
      this.headWidth = faceScale * (1.053 - .029 * x * x);
      this.headHeight = faceScale * 1.018;
      // Coupled multi-pendulum Physics3 chains (Live2D / Hakimi-live2d style):
      // parent velocity & acceleration drive trailing tips, ahoge whip, ear perk and eye-jelly highlights.
      const inertia = clamp(sp.x.v * 1.18 + sp.roll.v * .078, 10);
      const torso = sp.bodyYaw.step(x, 7.5, .86, dt);
      const sway = sp.hair.step(.95 * wave + inertia - x * .82, 8.2, .72, dt);
      const leftTip = sp.tailL.step(1.22 * sway + .16 * sp.hair.v - .74 * breath, 7.2, .6, dt);
      const rightTip = sp.tailR.step(1.22 * sway + .16 * sp.hair.v + .74 * breath, 6.8, .59, dt);
      const tilt = sp.shoulders.step(-.6 * wave - 7 * squash, 10, .8, dt);
      const vertical = sp.lift.step(clamp(-.35 * sp.nod.v, 7), 11, .75, dt);
      const tufts = sp.curl.step(-1.75 * sway - .78 * inertia + 64 * squash - 1.6 * vertical, 12.2, .45, dt);
      const soft = sp.ears.step(pose.ears + 50 * squash - (this.hovering ? 6.5 : 0) + .12 * sp.roll.v, 15.5, .74, dt);
      const front = sp.fringe.step(-x * .85 + .36 * wave + .34 * inertia, 11.2, .74, dt);
      const clip = sp.pin.step(-.9 * sway + 25 * squash, 13.5, .58, dt);
      const left = sp.lockL.step(front + .14 * sp.fringe.v + 1.15 * wave + .48 * inertia, 8.4, .61, dt);
      const right = sp.lockR.step(front + .14 * sp.fringe.v + sin(t * 1.79 + .72) + .46 * inertia, 9.0, .6, dt);
      const jx = clamp(sp.jellyX.step(-.18 * sp.eyeX.v - .08 * inertia, 25, .42, dt), 1.35);
      const jy = clamp(sp.jellyY.step(-.18 * sp.eyeY.v + .45 * sp.bounce.v + (1 - blink) * .8, 25, .42, dt), 1.35);
      this.move('root', 0, bob, wave * (.54 - .39 * quiet), 1 + .58 * squash, 1 - squash);
      this.move('orbit', 0, -bob, t * 6, 1, 1, id === 'levitate' ? .4 : .12);
      const desk = this.desk = mix(this.priorDesk, pose.seated ? 1 : 0, this.armBlend);
      this.move('back', -.8 * x, vertical * .35 - 1.2 * y, sway, 1, 1 - .12 * desk);
      this.move('tailL', -.6 * x, vertical - .8 * y, leftTip, 1, 1 - .15 * desk);
      this.move('tailR', -.6 * x, vertical - .8 * y, rightTip, 1, 1 - .15 * desk);
      this.move('shoulders', 1.65 * torso, 1.35 * breath + vertical * .15, tilt + 1.1 * torso);
      // Slide the crop from y=300 to y=244 while the outfit stays anchored.
      this.move('outfitFrame', 0, -56 * desk);
      this.move('body', 1.2 * torso, breath * .86 + 56 * desk, .65 * torso, 1 - .007 * breath - .018 * torso * torso, 1 - .014 * breath);
      this.move('neck', 1.65 * x, .9 * breath);
      this.move('head', this.headX, this.headY, this.headAngle, this.headWidth, this.headHeight);
      this.move('ringlets', this.headX, this.headY, this.headAngle, this.headWidth, this.headHeight);
      this.move('bunL', -2.4 + 1.4 * x, clip * .28 - 1.4 * y, sway - 27 * squash, 1.04 + .045 * x, 1.04);
      this.move('bunR', 2.4 + 1.4 * x, -clip * .28 - 1.4 * y, sway + 27 * squash, 1.04 - .045 * x, 1.04);
      const twL = this.rightEar ? 0 : twitch, twR = this.rightEar ? twitch : 0;
      this.move('earL', -2.2 + 1.2 * x, -1.8 * y, -soft + twL, 1.04 + .05 * x, 1 + .012 * abs(twL));
      this.move('earR', 2.2 + 1.2 * x, -1.8 * y, soft - twR, 1.04 - .05 * x, 1 + .012 * abs(twR));
      this.move('curl', 0, vertical * .26 - .6 * y, tufts);
      this.move('face', 0, 0, 0, (id === 'boba' ? 1.042 : 1.012) - .014 * x * x);
      const pink = sp.warmth.step(hot ? 1 : pose.blush, 18, 1, dt);
      this.move('blush', 0, 0, 0, 1, 1, pink);
      this.move('shy', 0, 0, 0, 1, 1, ease((pink - .71) / .29));
      const closed = pose.eyes === 'sleep' || pose.eyes === 'happy' || pose.eyes === 'squeeze'
        || pose.eyes === 'squint' || pose.eyes === 'flat';
      const lid = closed || pose.eyes === 'spiral' ? 1 : blink;
      const slant = pose.brow === 'angry' ? 13 : pose.brow === 'smug' ? -3 : 0;
      const lidR = pose.eyes === 'wink' ? 1 : lid;
      const nearFarL = 1.035 + .04 * x - .028 * x * x;
      const nearFarR = 1.035 - .04 * x - .028 * x * x;
      this.move('eyeL', .8 * x * x, 0, slant, nearFarL, lid);
      this.move('eyeR', -.8 * x * x, 0, -slant, nearFarR, lidR);
      this.move('pupilL', 3.4 * gazeX, 2.4 * gazeY / lid, 0, 1, 1 / lid);
      this.move('pupilR', -3.4 * gazeX, 2.4 * gazeY / lidR, 0, 1, 1 / lidR);
      this.move('shineL', jx, jy, 0, 1 + .03 * abs(jx), 1 - .025 * abs(jy));
      this.move('shineR', -jx, jy, 0, 1 + .03 * abs(jx), 1 - .025 * abs(jy));
      this.move('lashL', .8 * x * x, 0, 0, nearFarL, 1, this.lash('eyeL', lid));
      this.move('lashR', -.8 * x * x, 0, 0, nearFarR, 1, this.lash('eyeR', lidR));
      this.move('spinL', 0, 0, 130 * time);
      this.move('spinR', 0, 0, -130 * time);
      const brow = pose.brow === 'sad' ? -16 : pose.brow === 'focus' ? 5 : pose.brow === 'angry' ? 21 : 0;
      const high = (pose.brow === 'up' ? -4 : pose.brow === 'angry' ? 4.5 : -1) + (1 - blink) * 1.1;
      this.move('browL', 0, high, brow);
      this.move('browR', 0, pose.brow === 'smug' ? -4.5 + (1 - blink) * .8 : high + breath * .3, pose.brow === 'smug' ? 9 : -brow);
      const syllable = time - this.spokenAt;
      const speaking = time >= this.pauseUntil && time < this.speechUntil && id !== 'boba' && id !== 'fire' && id !== 'nap_bubble';
      const voice = sp.speech.step(speaking ? .6 + .32 * sin(syllable * 29) + .08 * sin(syllable * 13) : 0, 38, .82, dt);
      const talking = ease(voice / .32);
      this.move('mouth', 1, 0, 0, 1 - .02 * x * x, id === 'morning' || id === 'shock' ? 1.38 : 1);
      // Poking and recovering must work even if the base pose is also dizzy.
      this.opacity(this.bones.get('restMouth'), hot ? 0 : 1 - talking);
      this.opacity(this.bones.get('pokeMouth'), hot ? 1 - talking : 0);
      this.move('talk', 0, 0, 0, .73 + .23 * voice, .15 + .8 * voice, talking);
      this.move('lockL', -.6, vertical * .28, left, 1 + .025 * x, 1);
      this.move('lockR', .6, vertical * .28, right, 1 - .025 * x, 1);
      this.move('templeL', -.6, vertical * .28, left, 1 + .025 * x, 1);
      this.move('templeR', .6, vertical * .28, right, 1 - .025 * x, 1);
      this.move('bangs', 0, .24 * breath + .5 * y, front);
      this.move('pin', -.6, .26 * clip + .4 * y, clip, (1 + .022 * wave) * (1 - .05 * x), 1 + .022 * wave);
      this.placeProps(breath, beat, age);
      this.move('backArms', 0, 0, 0, 1, 1, 1, 0);
      this.move('arms', 0, 0, 0, 1, 1, 1, 0);
      this.move('grip', 0, 0, 0, 1, 1, 1, 0);
      const rhythm = age % timing.typeCycle;
      let tapL = 0, tapR = 0;
      if (id === 'rerun') {
        tapL = tapR = pulse(age % 1.92 - .2, .18, .32);
        this.move('button', 0, 0, 0, 1, 1 - .18 * tapL);
      } else if (pose.arms === 'type') {
        tapL = keyLift(rhythm, timing.leftKeys);
        tapR = keyLift(rhythm, timing.rightKeys);
      }
      this.placeArm(0, wave, breath, beat, hop, tapL);
      this.placeArm(1, wave, breath, beat, hop, tapR);
      if (id === 'working') {
        this.move('keyL', 0, -tapL, 0, 1, 1, .45 + .55 * keyLift(rhythm - .06, timing.leftKeys));
        this.move('keyR', 0, -tapR, 0, 1, 1, .45 + .55 * keyLift(rhythm - .06, timing.rightKeys));
      }
      this.move('flash', 0, 0, 0, 1, 1, .78 + .22 * sin(t * 6));
      this.move('drift', 1.7 * wave, sin(t * 2.2) * 3);
      this.move('drip', 0, 2.1 * sin(t * 3.4));
      this.move('glint', 0, 0, 4 * wave, 1 + .11 * beat, 1 + .11 * beat);
      this.move('lens', 0, 0, 4 * wave);
      this.move('wand', 0, 0, 9 * beat);
      this.move('confetti', wave * 5, -beat * 6);
      this.move('clock', 0, 0, time * 130);
      this.move('fanSpinL', 0, 0, time * 180);
      this.move('fanSpinR', 0, 0, time * 180);
    }
  }

  window.GeminiRig25D = GeminiRig25D;
})();
