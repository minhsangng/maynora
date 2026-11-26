/**
 * Âm thanh TỰ TỔNG HỢP bằng Web Audio (không cần file âm thanh nào):
 *  - audio.play('click' | 'hit' | 'pickup' ...): hiệu ứng, có thể định vị trong thế giới (pan trái/phải + nhỏ dần theo khoảng cách)
 *  - audio.cry(voice, 'attack' | 'hit' | 'die' | 'spawn'): tiếng kêu của từng mod (khai báo `voice` trong mods.js)
 *  - audio.setTrack('menu' | 'explore' | 'battle' | null): nhạc nền tự sinh, chuyển bài mượt
 * Trình duyệt chỉ cho phát âm thanh sau thao tác đầu tiên của người dùng nên phải gọi audio.unlock() trong sự kiện đó.
 */
const AC = typeof globalThis !== 'undefined' ? globalThis.AudioContext || globalThis.webkitAudioContext : null;

const midi = (n) => 440 * 2 ** ((n - 69) / 12);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const MIN_GAP = { hover: 0.05, step: 0.1, hit: 0.04, tick: 0.03, toast: 0.1 }; // giây: chặn phát dồn dập
const MAX_ACTIVE = 70; // số nguồn âm tối đa cùng lúc

// Các bản nhạc: mỗi bước = 1 nốt 1/16
const CHORDS = {
  menu: [[48, 52, 55], [45, 48, 52], [41, 45, 48], [43, 47, 50]], // C Am F G
  explore: [[41, 45, 48, 52], [40, 43, 47, 50], [38, 41, 45, 48], [36, 40, 43, 47]], // Fmaj7 Em7 Dm7 Cmaj7
  battle: [[45, 48, 52], [41, 45, 48], [48, 52, 55], [43, 47, 50]], // Am F C G
};
const PENTA = [0, 2, 4, 7, 9]; // âm giai ngũ cung trưởng

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.enabled = Boolean(AC);
    this.unlocked = false;
    this.vol = { master: 0.8, music: 0.55, sfx: 0.9, muted: false };
    this.track = null;
    this.wantTrack = null;
    this.ducked = false;
    this.last = new Map();
    this.active = 0;
    this.listener = { x: 0, z: 0, yaw: 0 };
    this.timer = null;
    this.noiseBuf = null;
  }

  // ---------------------------------------------------------------- khởi tạo

  /** Gọi trong sự kiện click / phím đầu tiên của người dùng. Gọi nhiều lần cũng được. */
  unlock() {
    if (!this.enabled) return false;
    if (!this.ctx) {
      try {
        this.ctx = new AC();
      } catch {
        this.enabled = false;
        return false;
      }
      this.build();
    }
    if (this.ctx.state === 'suspended') this.ctx.resume?.();
    if (!this.unlocked) {
      this.unlocked = true;
      this.timer = setInterval(() => this.tick(), 100);
      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', () => {
          if (document.hidden) this.ctx.suspend?.();
          else this.ctx.resume?.();
        });
      }
      if (this.wantTrack) this.switchTrack(this.wantTrack);
    }
    return true;
  }

  build() {
    const c = this.ctx;
    this.master = c.createGain();
    const comp = c.createDynamicsCompressor();
    this.master.connect(comp);
    comp.connect(c.destination);
    this.sfxBus = c.createGain();
    this.sfxBus.connect(this.master);
    this.musicBus = c.createGain();
    this.musicLP = c.createBiquadFilter();
    this.musicLP.type = 'lowpass';
    this.musicLP.frequency.value = 18000;
    this.musicBus.connect(this.musicLP);
    this.musicLP.connect(this.master);
    // Vang nhẹ cho nhạc: delay có hồi tiếp
    const delay = c.createDelay(1);
    delay.delayTime.value = 0.31;
    const fb = c.createGain();
    fb.gain.value = 0.32;
    const echoLP = c.createBiquadFilter();
    echoLP.type = 'lowpass';
    echoLP.frequency.value = 2400;
    const echoOut = c.createGain();
    echoOut.gain.value = 0.28;
    this.echoIn = c.createGain();
    this.echoIn.connect(delay);
    delay.connect(echoLP);
    echoLP.connect(fb);
    fb.connect(delay);
    echoLP.connect(echoOut);
    echoOut.connect(this.musicLP);
    // Bộ đệm nhiễu trắng dùng chung
    const len = c.sampleRate * 2;
    this.noiseBuf = c.createBuffer(1, len, c.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.applyVolumes();
  }

  setVolumes(v) {
    Object.assign(this.vol, v);
    this.applyVolumes();
  }

  applyVolumes() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(this.vol.muted ? 0 : this.vol.master, t, 0.05);
    this.sfxBus.gain.setTargetAtTime(this.vol.sfx, t, 0.05);
    this.musicBus.gain.setTargetAtTime(this.vol.music * (this.ducked ? 0.55 : 1), t, 0.1);
  }

  toggleMute() {
    this.vol.muted = !this.vol.muted;
    this.applyVolumes();
    return this.vol.muted;
  }

  /** Giảm nhỏ + làm đục nhạc nền (khi tạm dừng / mở menu). */
  duck(on) {
    this.ducked = on;
    if (!this.ctx) return;
    this.musicLP.frequency.setTargetAtTime(on ? 650 : 18000, this.ctx.currentTime, 0.12);
    this.applyVolumes();
  }

  /** Cập nhật vị trí / hướng người nghe (camera) để định vị âm thanh. */
  setListener(x, z, yaw) {
    this.listener.x = x;
    this.listener.z = z;
    this.listener.yaw = yaw;
  }

  // ---------------------------------------------------------------- phần tử cơ bản

  /** Nút đích cho 1 âm thanh: có pos thì qua bộ pan + nhỏ dần theo khoảng cách. */
  dest(pos, bus = this.sfxBus) {
    if (!pos) return bus;
    const c = this.ctx;
    const dx = pos.x - this.listener.x;
    const dz = pos.z - this.listener.z;
    const dist = Math.hypot(dx, dz);
    const g = c.createGain();
    g.gain.value = clamp(1 / (1 + dist / 9), 0.04, 1);
    let out = g;
    if (c.createStereoPanner) {
      const p = c.createStereoPanner();
      const right = dist > 0.01 ? (dx * Math.cos(this.listener.yaw) - dz * Math.sin(this.listener.yaw)) / dist : 0;
      p.pan.value = clamp(right * 0.85, -1, 1);
      g.connect(p);
      out = p;
    }
    out.connect(bus);
    setTimeout(() => out.disconnect?.(), 4000); // dọn sau khi âm thanh (tối đa vài giây) đã tắt
    return g;
  }

  track_(node, src) {
    this.active++;
    src.onended = () => {
      this.active--;
      node.disconnect?.();
      src.disconnect?.();
    };
  }

  /** Nốt có cao độ: f0 -> f1 (tuỳ chọn), bao biên độ attack/decay. */
  osc({ type = 'sine', f0, f1, t, dur = 0.2, peak = 0.2, attack = 0.005, out, detune = 0 }) {
    const c = this.ctx;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    if (f1) o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
    if (detune) o.detune.value = detune;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g);
    g.connect(out);
    o.start(t);
    o.stop(t + dur + 0.05);
    this.track_(g, o);
    return o;
  }

  /** Nhiễu lọc: quét tần số f0 -> f1. */
  noise({ t, dur = 0.2, peak = 0.2, type = 'bandpass', f0 = 1000, f1 = null, q = 1, attack = 0.004, out }) {
    const c = this.ctx;
    const s = c.createBufferSource();
    s.buffer = this.noiseBuf;
    s.loop = true;
    const f = c.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(f0, t);
    if (f1) f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    f.Q.value = q;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f);
    f.connect(g);
    g.connect(out);
    s.start(t, Math.random() * 1.5);
    s.stop(t + dur + 0.05);
    this.track_(g, s);
    return s;
  }

  // ---------------------------------------------------------------- hiệu ứng

  /**
   * Phát hiệu ứng `name`. opts: { pos: {x,z}, power: 0..1, run: bool, surface: 'grass' | 'sand' | 'rock' }.
   * Không làm gì (không lỗi) nếu chưa mở khoá âm thanh hoặc trình duyệt không hỗ trợ.
   */
  play(name, opts = {}) {
    if (!this.ctx || !this.unlocked || this.vol.muted) return;
    const fn = SFX[name];
    if (!fn) return;
    const now = this.ctx.currentTime;
    const gap = MIN_GAP[name] ?? 0.015;
    if (now - (this.last.get(name) ?? -9) < gap) return;
    if (this.active > MAX_ACTIVE && (name === 'hover' || name === 'step' || name === 'tick')) return;
    this.last.set(name, now);
    fn(this, now + 0.005, this.dest(opts.pos), opts);
  }

  /** Tiếng kêu của mod. voice: { base, wave, rough, formant, len }. kind: spawn | attack | hit | die. */
  cry(voice = {}, kind = 'attack', pos = null) {
    if (!this.ctx || !this.unlocked || this.vol.muted) return;
    const now = this.ctx.currentTime;
    if (now - (this.last.get('cry' + kind) ?? -9) < 0.08) return;
    this.last.set('cry' + kind, now);
    const v = { base: 120, wave: 'sawtooth', rough: 0.4, formant: 700, len: 1, ...voice };
    const t = now + 0.005;
    const out = this.dest(pos);
    const K = {
      spawn: { dur: 0.45 * v.len, p0: 0.8, p1: 1.25, gain: 0.2 },
      attack: { dur: 0.5 * v.len, p0: 1.3, p1: 0.7, gain: 0.3 },
      hit: { dur: 0.22 * v.len, p0: 1.7, p1: 1.1, gain: 0.26 },
      die: { dur: 1.1 * v.len, p0: 1.0, p1: 0.3, gain: 0.28 },
    }[kind] ?? { dur: 0.4, p0: 1, p1: 1, gain: 0.2 };
    const c = this.ctx;
    const f = c.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.setValueAtTime(v.formant * (kind === 'hit' ? 1.4 : 1), t);
    f.frequency.exponentialRampToValueAtTime(v.formant * (kind === 'die' ? 0.5 : 0.8), t + K.dur);
    f.Q.value = 3;
    f.connect(out);
    // độ "gồ ghề" (growl): điều biên bằng dao động tần thấp
    const am = c.createGain();
    am.gain.value = 1;
    const lfo = c.createOscillator();
    const lfoG = c.createGain();
    lfo.frequency.value = 26 + v.rough * 30;
    lfoG.gain.value = v.rough * 0.8;
    lfo.connect(lfoG);
    lfoG.connect(am.gain);
    lfo.start(t);
    lfo.stop(t + K.dur + 0.05);
    this.track_(lfoG, lfo);
    am.connect(f);
    this.osc({ type: v.wave, f0: v.base * K.p0, f1: v.base * K.p1, t, dur: K.dur, peak: K.gain, attack: 0.03, out: am });
    this.noise({ t, dur: K.dur * 0.7, peak: K.gain * 0.35 * (0.4 + v.rough), type: 'bandpass', f0: v.formant, q: 1.2, out: f });
  }

  // ---------------------------------------------------------------- nhạc nền

  setTrack(name) {
    this.wantTrack = name;
    if (this.unlocked) this.switchTrack(name);
  }

  switchTrack(name) {
    if (this.track?.name === name) return;
    const c = this.ctx;
    const now = c.currentTime;
    if (this.track) {
      const old = this.track;
      old.gain.gain.cancelScheduledValues?.(now);
      old.gain.gain.setValueAtTime(old.gain.gain.value ?? 1, now);
      old.gain.gain.linearRampToValueAtTime(0, now + 1.4);
      old.dead = true;
      setTimeout(() => {
        old.gain.disconnect?.();
        old.wind?.stop?.();
      }, 2200);
    }
    this.track = null;
    if (!name || !TRACKS[name]) return;
    const g = c.createGain();
    g.gain.setValueAtTime(0, now);
    g.gain.linearRampToValueAtTime(1, now + 1.6);
    g.connect(this.musicBus);
    const send = c.createGain();
    send.gain.value = 0.5;
    g.connect(send);
    send.connect(this.echoIn);
    this.track = { name, gain: g, next: now + 0.12, step: 0, dead: false, def: TRACKS[name] };
    TRACKS[name].start?.(this, this.track);
  }

  /** Gọi định kỳ (100ms) để xếp lịch các nốt sắp tới. */
  tick() {
    const tr = this.track;
    if (!tr || tr.dead || !this.ctx || this.ctx.state !== 'running') return;
    const stepDur = 60 / tr.def.bpm / 4;
    const now = this.ctx.currentTime;
    if (tr.next < now) tr.next = now + 0.05; // luồng chính bị khựng / tab bị làm chậm: bỏ qua các bước đã lỡ, không phát dồn
    let guard = 0;
    while (tr.next < now + 0.45 && guard++ < 16) {
      tr.def.step(this, tr, tr.next, tr.step % 16, Math.floor(tr.step / 16), stepDur);
      tr.next += stepDur;
      tr.step++;
    }
  }

  /** Nốt nhạc nền (đi qua gain của bản nhạc hiện tại). */
  mnote(tr, o) {
    this.osc({ ...o, out: tr.gain });
  }
}

// ======================================================================== hiệu ứng
const arp = (a, t, out, notes, gap, o = {}) => notes.forEach((n, i) => a.osc({ type: 'sine', f0: midi(n), t: t + i * gap, dur: o.dur ?? 0.35, peak: o.peak ?? 0.16, out }));

const SFX = {
  hover: (a, t, out) => a.osc({ type: 'sine', f0: 1100, f1: 1300, t, dur: 0.04, peak: 0.05, out }),
  tick: (a, t, out) => a.osc({ type: 'square', f0: 700, t, dur: 0.02, peak: 0.03, out }),
  click: (a, t, out) => {
    a.osc({ type: 'triangle', f0: 260, f1: 110, t, dur: 0.09, peak: 0.28, out });
    a.noise({ t, dur: 0.03, peak: 0.12, type: 'highpass', f0: 2500, out });
  },
  confirm: (a, t, out) => arp(a, t, out, [76, 83], 0.07, { peak: 0.18, dur: 0.25 }),
  back: (a, t, out) => arp(a, t, out, [71, 64], 0.07, { peak: 0.16, dur: 0.22 }),
  open: (a, t, out) => a.noise({ t, dur: 0.28, peak: 0.12, f0: 400, f1: 2200, q: 2, out }),
  close: (a, t, out) => a.noise({ t, dur: 0.22, peak: 0.1, f0: 2200, f1: 350, q: 2, out }),
  toast: (a, t, out) => {
    a.osc({ f0: 880, t, dur: 0.45, peak: 0.1, out });
    a.osc({ f0: 1320, t: t + 0.05, dur: 0.4, peak: 0.06, out });
  },
  error: (a, t, out) => a.osc({ type: 'square', f0: 150, f1: 110, t, dur: 0.2, peak: 0.12, out }),
  warn: (a, t, out) => {
    a.osc({ type: 'triangle', f0: 190, t, dur: 0.18, peak: 0.16, out });
    a.osc({ type: 'triangle', f0: 190, t: t + 0.24, dur: 0.18, peak: 0.16, out });
  },
  pickup: (a, t, out) => arp(a, t, out, [84, 88, 91, 96], 0.045, { peak: 0.15, dur: 0.3 }),
  drop: (a, t, out) => {
    a.osc({ f0: 1250, t, dur: 0.3, peak: 0.12, out });
    a.osc({ f0: 1880, t: t + 0.07, dur: 0.35, peak: 0.1, out });
  },
  eat: (a, t, out) => {
    for (let i = 0; i < 3; i++) a.noise({ t: t + i * 0.11, dur: 0.07, peak: 0.28, f0: 1700, q: 1.5, out });
    a.osc({ f0: 220, f1: 110, t: t + 0.4, dur: 0.15, peak: 0.2, out });
  },
  step: (a, t, out, o = {}) => {
    const f = o.surface === 'sand' ? 900 : o.surface === 'rock' ? 1800 : 520;
    a.noise({ t, dur: 0.07, peak: o.run ? 0.16 : 0.1, type: 'lowpass', f0: f, q: 0.7, out });
    a.osc({ f0: 85, f1: 55, t, dur: 0.07, peak: o.run ? 0.12 : 0.07, out });
  },
  jump: (a, t, out) => {
    a.osc({ f0: 300, f1: 560, t, dur: 0.13, peak: 0.1, out });
    a.noise({ t, dur: 0.12, peak: 0.06, f0: 800, f1: 2000, out });
  },
  land: (a, t, out, o = {}) => {
    a.osc({ f0: 110, f1: 45, t, dur: 0.14, peak: 0.12 + (o.power ?? 0.3) * 0.2, out });
    a.noise({ t, dur: 0.1, peak: 0.1, type: 'lowpass', f0: 700, out });
  },
  // --- triệu hồi: ốc vọng tinh + cổng sao ---
  summon_shell: (a, t, out) => {
    arp(a, t, out, [72, 76, 79, 84, 88], 0.12, { peak: 0.13, dur: 0.9 });
    a.noise({ t, dur: 1.2, peak: 0.07, type: 'bandpass', f0: 1500, f1: 5000, q: 4, attack: 0.5, out });
  },
  portal_open: (a, t, out) => {
    a.osc({ type: 'sawtooth', f0: 45, f1: 95, t, dur: 1.2, peak: 0.2, attack: 0.5, out });
    a.noise({ t, dur: 1.1, peak: 0.16, type: 'bandpass', f0: 200, f1: 1800, q: 1.5, attack: 0.4, out });
    arp(a, t + 0.3, out, [60, 67, 72], 0.15, { peak: 0.1, dur: 0.9 });
  },
  portal_close: (a, t, out) => {
    a.osc({ type: 'sawtooth', f0: 95, f1: 38, t, dur: 1.0, peak: 0.16, attack: 0.05, out });
    a.noise({ t, dur: 0.9, peak: 0.12, type: 'bandpass', f0: 1800, f1: 150, q: 1.5, out });
    a.osc({ f0: 1500, f1: 300, t: t + 0.1, dur: 0.7, peak: 0.07, out });
  },
  emerge: (a, t, out) => {
    a.noise({ t, dur: 1.1, peak: 0.24, type: 'lowpass', f0: 200, f1: 900, q: 1, attack: 0.3, out });
    a.osc({ type: 'sawtooth', f0: 50, f1: 130, t, dur: 1.0, peak: 0.16, attack: 0.3, out });
    arp(a, t + 0.8, out, [79, 84, 91], 0.06, { peak: 0.1, dur: 0.5 });
  },
  spawn_wild: (a, t, out) => {
    a.noise({ t, dur: 0.25, peak: 0.12, type: 'lowpass', f0: 1500, f1: 300, out });
    a.osc({ f0: 500, f1: 900, t, dur: 0.12, peak: 0.07, out });
  },
  // --- chiến đấu ---
  swish: (a, t, out, o = {}) => a.noise({ t, dur: o.run ? 0.1 : 0.2, peak: 0.16, f0: 600, f1: o.run ? 2500 : 4200, q: 2.5, out }),
  dash: (a, t, out) => a.noise({ t, dur: 0.3, peak: 0.07, f0: 300, f1: 1600, q: 1.5, out }),
  hit: (a, t, out, o = {}) => {
    const p = clamp(o.power ?? 0.5, 0, 1);
    a.osc({ f0: 170, f1: 50, t, dur: 0.18, peak: 0.25 + p * 0.25, out });
    a.noise({ t, dur: 0.1, peak: 0.2 + p * 0.15, type: 'bandpass', f0: 1800, q: 0.9, out });
    a.osc({ type: 'square', f0: 900, f1: 300, t, dur: 0.05, peak: 0.06, out });
  },
  bite: (a, t, out) => {
    a.noise({ t, dur: 0.08, peak: 0.25, type: 'bandpass', f0: 2600, q: 3, out });
    a.noise({ t: t + 0.1, dur: 0.08, peak: 0.25, type: 'bandpass', f0: 2000, q: 3, out });
  },
  fire: (a, t, out) => {
    a.noise({ t, dur: 0.7, peak: 0.22, type: 'bandpass', f0: 500, f1: 3000, q: 0.8, attack: 0.08, out });
    a.osc({ type: 'sawtooth', f0: 80, f1: 50, t, dur: 0.6, peak: 0.12, out });
  },
  quake: (a, t, out) => {
    a.osc({ f0: 70, f1: 28, t, dur: 0.6, peak: 0.4, out });
    a.noise({ t, dur: 0.5, peak: 0.25, type: 'lowpass', f0: 500, f1: 100, out });
  },
  ghost: (a, t, out) => {
    a.osc({ f0: 500, f1: 900, t, dur: 0.7, peak: 0.12, attack: 0.15, out });
    a.osc({ f0: 507, f1: 910, t, dur: 0.7, peak: 0.1, attack: 0.15, out });
    a.noise({ t, dur: 0.6, peak: 0.08, type: 'highpass', f0: 3000, out });
  },
  miss: (a, t, out) => a.noise({ t, dur: 0.18, peak: 0.1, f0: 500, f1: 1200, q: 1.2, out }),
  faint: (a, t, out) => {
    a.osc({ type: 'triangle', f0: 420, f1: 70, t, dur: 0.9, peak: 0.22, out });
    a.noise({ t, dur: 0.7, peak: 0.1, type: 'lowpass', f0: 1200, f1: 150, out });
  },
  victory: (a, t, out) => {
    arp(a, t, out, [72, 76, 79], 0.11, { peak: 0.18, dur: 0.35 });
    arp(a, t + 0.38, out, [79, 84], 0.18, { peak: 0.2, dur: 0.9 });
    a.osc({ type: 'triangle', f0: midi(60), t: t + 0.38, dur: 1.0, peak: 0.14, out });
  },
  levelup: (a, t, out) => {
    arp(a, t, out, [72, 76, 79, 84, 88, 91, 96], 0.065, { peak: 0.14, dur: 0.5 });
    a.noise({ t, dur: 0.6, peak: 0.05, type: 'highpass', f0: 5000, attack: 0.2, out });
  },
  quest: (a, t, out) => {
    arp(a, t, out, [67, 72, 76, 79], 0.09, { peak: 0.15, dur: 0.7 });
    a.osc({ f0: midi(55), t, dur: 0.9, peak: 0.1, out });
  },
  beacon: (a, t, out) => {
    for (const [m, g] of [[69, 0.16], [81, 0.08], [88, 0.05]]) a.osc({ f0: midi(m), t, dur: 1.6, peak: g, attack: 0.003, out });
  },
  teleport: (a, t, out) => {
    a.noise({ t, dur: 0.9, peak: 0.16, f0: 300, f1: 6000, q: 2, attack: 0.3, out });
    a.osc({ f0: 200, f1: 1200, t, dur: 0.9, peak: 0.12, attack: 0.3, out });
    a.osc({ f0: 60, f1: 30, t: t + 0.8, dur: 0.6, peak: 0.25, out });
  },
};

// ======================================================================== nhạc nền
const TRACKS = {
  // Menu chính: ấm áp, phiêu lưu
  menu: {
    bpm: 84,
    step(a, tr, t, s, bar, dur) {
      const ch = CHORDS.menu[bar % 4];
      const barDur = dur * 16;
      if (s === 0) for (const n of ch) a.mnote(tr, { type: 'triangle', f0: midi(n + 12), t, dur: barDur * 1.05, peak: 0.035, attack: 0.5 });
      if (s % 2 === 0) a.mnote(tr, { type: 'triangle', f0: midi(ch[(s / 2) % 3] + 24), t, dur: dur * 3, peak: 0.07, attack: 0.004 });
      if (s === 0 || s === 8) a.mnote(tr, { type: 'sine', f0: midi(ch[0] - 12), t, dur: dur * 6, peak: 0.2, attack: 0.01 });
      if ((s === 4 || s === 10 || s === 14) && Math.random() < 0.4) {
        const n = 72 + PENTA[Math.floor(Math.random() * 5)] + (ch[0] > 44 ? 0 : -3 * 0);
        a.mnote(tr, { type: 'triangle', f0: midi(n), t, dur: dur * 5, peak: 0.1, attack: 0.01 });
      }
      if (s % 4 === 0) a.mnote(tr, { type: 'sine', f0: 105, f1: 48, t, dur: 0.15, peak: s === 0 ? 0.14 : 0.07 });
      if (s % 2 === 1) a.noise({ t, dur: 0.04, peak: 0.018, type: 'highpass', f0: 7000, out: tr.gain });
    },
  },
  // Khám phá: tĩnh, rộng, có gió và chim
  explore: {
    bpm: 66,
    start(a, tr) {
      const c = a.ctx;
      const s = c.createBufferSource();
      s.buffer = a.noiseBuf;
      s.loop = true;
      const f = c.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.value = 420;
      f.Q.value = 0.7;
      const g = c.createGain();
      g.gain.value = 0.035;
      const lfo = c.createOscillator();
      const lg = c.createGain();
      lfo.frequency.value = 0.12;
      lg.gain.value = 0.02;
      lfo.connect(lg);
      lg.connect(g.gain);
      s.connect(f);
      f.connect(g);
      g.connect(tr.gain);
      s.start();
      lfo.start();
      tr.wind = { stop: () => (s.stop(), lfo.stop()) };
    },
    step(a, tr, t, s, bar, dur) {
      const ch = CHORDS.explore[Math.floor(bar / 2) % 4];
      if (s === 0 && bar % 2 === 0) for (const n of ch) a.mnote(tr, { type: 'sine', f0: midi(n + 12), t, dur: dur * 32, peak: 0.05, attack: 1.4 });
      if (s === 0) a.mnote(tr, { type: 'sine', f0: midi(ch[0]), t, dur: dur * 12, peak: 0.16, attack: 0.05 });
      if (s % 8 === 4 && Math.random() < 0.3) {
        const n = 65 + PENTA[Math.floor(Math.random() * 5)] + 12 * Math.floor(Math.random() * 2);
        a.mnote(tr, { type: 'triangle', f0: midi(n), t, dur: dur * 6, peak: 0.09, attack: 0.008 });
      }
      if (Math.random() < 0.012) {
        const f = 2600 + Math.random() * 1200;
        for (let i = 0; i < 2 + Math.floor(Math.random() * 2); i++) a.mnote(tr, { type: 'sine', f0: f, f1: f * 1.3, t: t + i * 0.13, dur: 0.07, peak: 0.035, attack: 0.005 });
      }
    },
  },
  // Chiến đấu: nhịp nhanh, trống + bass + arpeggio
  battle: {
    bpm: 132,
    step(a, tr, t, s, bar, dur) {
      const ch = CHORDS.battle[bar % 4];
      if (s % 4 === 0) a.mnote(tr, { type: 'sine', f0: 150, f1: 42, t, dur: 0.16, peak: 0.34 });
      if (s === 4 || s === 12) {
        a.noise({ t, dur: 0.13, peak: 0.16, type: 'bandpass', f0: 1900, q: 0.8, out: tr.gain });
        a.mnote(tr, { type: 'triangle', f0: 200, f1: 120, t, dur: 0.1, peak: 0.12 });
      }
      if (s % 2 === 0) a.noise({ t, dur: 0.03, peak: s % 4 === 2 ? 0.05 : 0.025, type: 'highpass', f0: 8000, out: tr.gain });
      if (s % 2 === 0) a.mnote(tr, { type: 'sawtooth', f0: midi(ch[0] - 12 + ([0, 0, 12, 0, 0, 7, 0, 12][(s / 2) % 8])), t, dur: dur * 1.6, peak: 0.06, attack: 0.004 });
      a.mnote(tr, { type: 'square', f0: midi(ch[(s * 7 + bar) % ch.length] + 24 + (s % 8 > 3 ? 12 : 0)), t, dur: dur * 1.3, peak: 0.028, attack: 0.003 });
      if (s === 0) for (const n of ch) a.mnote(tr, { type: 'sawtooth', f0: midi(n), t, dur: dur * 15, peak: 0.018, attack: 0.15, detune: 6 });
    },
  },
};

/** Bản dùng chung cho cả game. */
export const audio = new AudioEngine();