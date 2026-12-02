import * as THREE from 'three';
import { BALANCE } from './balance';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { makeLoader } from './loader';

/**
 * Danh sách mod. Mỗi mod:
 *  id, name        định danh + tên hiển thị
 *  url             file GLB (đặt trong public/). Bỏ trống hoặc file không có -> dùng hình nhộng màu `color`
 *  height          chiều cao trong game (mét), model tự được chuẩn hoá về cỡ này
 *  facing          nếu model quay sai hướng thì thử Math.PI (mặc định model nhìn về +Z như chuẩn glTF)
 *  wildWeight      độ hay xuất hiện ngoài hoang dã (0 = không bao giờ xuất hiện)
 *  hp, atk, defense, spd   chỉ số gốc (mỗi level +12%)
 *  moves           tối đa 9 chiêu: { name, power, accuracy }
 *  clips           tên clip animation CỦA MOD NÀY trong file GLB, gán theo trạng thái chung (mỗi mod tên khác nhau):
 *                    idle   đứng yên (lặp)           walk / run   đi / chạy (lặp)
 *                    attack đòn đánh thường          hit          bị đánh trúng
 *                    die    gục xuống (giữ tư thế)   spawn        xuất hiện / được triệu hồi
 *                    win    ăn mừng khi thắng
 *                  Muốn thêm trạng thái riêng (vd attack2, special) cứ khai báo thêm, rồi gán cho chiêu bằng
 *                  moves[].anim = 'attack2'. Chiêu không có anim (hoặc clip không tồn tại) dùng 'attack'.
 *                  Trạng thái nào không khai báo sẽ tự dò theo tên clip; vẫn không có thì dùng hiệu ứng thủ tục
 *                  (nhún nhảy, lao tới, rung, ngã) nên mod nào cũng chạy được kể cả khi chưa có animation.
 *                  Mở console (F12) để xem danh sách clip có trong file và kết quả gán.
 *                  Ví dụ: clips: { idle: 'Idle_A', walk: 'Walk', run: 'Run', attack: 'Bite', attack2: 'Fire',
 *                                  hit: 'GetHit', die: 'Death', spawn: 'Appear', win: 'Cheer' }
 *  moves[].impact  (tuỳ chọn) đòn trúng ở bao nhiêu % thời lượng clip tấn công (mặc định 0.45)
 *  drops           (tuỳ chọn) vật phẩm rơi ra khi mod hoang dã này bị đánh bại, id lấy từ ITEM_DEFS (fooddefs.js):
 *                    [{ item: 'meat', chance: 1, count: [1, 2] }, { item: 'apple', chance: 0.3 }]
 *                  Không khai báo thì rơi 1 Thịt. Vật phẩm rơi xuống đất (có model), lại gần là nhặt.
 */
export const MOD_DEFS = [
  {
    // Sát thủ nhanh: ra đòn trước hầu hết các mod, máu nhiều nhưng giáp mỏng. Khắc Quỷ Sư, bị Cá Sấu khắc.
    id: 'quy_ti', name: 'Quỷ Tí', url: '/models/mods/demon.glb', color: 0xff6a3d, height: 1.1,
    wildWeight: 2, hp: 58, atk: 13, defense: 5, spd: 13,
    voice: { base: 85, wave: 'sawtooth', rough: 0.8, formant: 520, len: 1 },
    drops: [{ item: 'meat', chance: 0.5 }, { item: 'berry', chance: 0.3, count: [1, 2] }],
    moves: [
      { name: 'Cào', power: 10, accuracy: 100, fx: 'claw' },
      { name: 'Phun lửa', power: 17, accuracy: 88, fx: 'fire', color: 0xff7a2a, anim: 'attack2' }, // chưa khai báo clip attack2 thì tự dùng 'attack'
      { name: 'Húc', power: 12, accuracy: 95, fx: 'slam' },
    ],
  },
  {
    // Chiến binh: đánh mạnh, giáp khá nhưng chậm. Khắc Cá Sấu, bị Quỷ Sư khắc.
    id: 'nhat_long', name: 'Nhất long', url: '/models/mods/carnotaurus.glb', color: 0x5cc45a, height: 1.1,
    wildWeight: 2, hp: 49, atk: 14, defense: 8, spd: 8,
    voice: { base: 60, wave: 'sawtooth', rough: 0.6, formant: 380, len: 1.3 },
    drops: [{ item: 'meat', chance: 0.5 }],
    moves: [
      { name: 'Quất dây', power: 12, accuracy: 100, fx: 'tail' },
      { name: 'Lá cắt', power: 16, accuracy: 90, fx: 'claw', color: 0x7dff7a },
      { name: 'Đâm gai', power: 13, accuracy: 95, fx: 'slam' },
    ],
  },
  {
    // Pháp sư mong manh: đòn rất mạnh nhưng ít máu, giáp thấp, chiêu cuối hay trượt. Khắc Nhất Long, bị Quỷ Tí khắc.
    id: 'quy_su', name: 'Quỷ sư', url: '/models/mods/magician_ghost.glb', color: 0x4aa8ff, height: 1.1,
    wildWeight: 2, hp: 46, atk: 15, defense: 4, spd: 11,
    voice: { base: 440, wave: 'triangle', rough: 0.15, formant: 1400, len: 1.1 },
    drops: [{ item: 'meat', chance: 0.35 }],
    moves: [
      { name: 'Vỗ nước', power: 9, accuracy: 100, fx: 'water' },
      { name: 'Bắn bọt', power: 15, accuracy: 95, fx: 'water', color: 0x9fe0ff },
      { name: 'Sóng lớn', power: 20, accuracy: 82, fx: 'water', color: 0x4aa8ff },
    ],
  },
  {
    // Thủ thành: chậm nhất, giáp dày nhất, đánh vừa phải; trận đấu với nó kéo dài. Khắc Quỷ Tí, bị Nhất Long khắc.
    id: 'ca_sau', name: 'Cá sấu', url: '/models/mods/crockie.glb', color: 0x8d8a85, height: 1.5,
    wildWeight: 3, hp: 58, atk: 11, defense: 12, spd: 6,
    voice: { base: 70, wave: 'square', rough: 0.9, formant: 300, len: 1.2 },
    drops: [{ item: 'meat', chance: 0.5 }, { item: 'mushroom', chance: 0.25 }],
    moves: [
      { name: 'Cắn', power: 12, accuracy: 100, fx: 'bite' },
      { name: 'Ném đá', power: 17, accuracy: 85, fx: 'slam', color: 0xb5a58a },
      { name: 'Vồ', power: 13, accuracy: 95, fx: 'claw' },
    ],
  },
];

/** Chỉ số của 1 mod theo level (mỗi level +12%). Dùng cho cả trong trận lẫn giao diện túi đồ. */
export function modStats(def, level = 1) {
  const k = 1 + BALANCE.levelGrowth * (level - 1);
  return { maxHp: Math.round(def.hp * k), atk: def.atk * k, defense: def.defense * k, spd: def.spd * k };
}

const FADE = 0.2;
const CLIP_PATTERNS = {
  idle: /idle|stand|breath/i,
  walk: /walk|move/i,
  run: /run|sprint|gallop|dash/i,
  attack: /attack|bite|claw|strike|punch|slash|kick|tackle/i,
  hit: /hit|hurt|damage|react|flinch/i,
  die: /death|die|faint|dead/i,
  spawn: /spawn|appear|summon|intro|emerge/i,
  win: /win|victory|cheer|celebrat|happy|taunt/i,
};
const loggedDefs = new Set(); // chỉ in kết quả gán animation 1 lần cho mỗi loại mod

function lerpAngle(a, b, t) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  else if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}
const easeOutBack = (t) => {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * (t - 1) ** 3 + c1 * (t - 1) ** 2;
};

/** Hình nhộng khi chưa có GLB: thân tròn, đầu, tai, mắt. Mặt nhìn về +Z. */
function makePlaceholder(color) {
  const g = new THREE.Group();
  const mat = new THREE.MeshLambertMaterial({ color });
  const white = new THREE.MeshLambertMaterial({ color: 0xffffff });
  const black = new THREE.MeshLambertMaterial({ color: 0x111111 });
  const body = new THREE.Mesh(new THREE.SphereGeometry(0.42, 16, 12), mat);
  body.position.y = 0.42;
  body.scale.set(1, 0.95, 1.1);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.3, 16, 12), mat);
  head.position.set(0, 0.82, 0.25);
  g.add(body, head);
  for (const sx of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.25, 6), mat);
    ear.position.set(sx * 0.17, 1.08, 0.2);
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 8), white);
    eye.position.set(sx * 0.11, 0.86, 0.5);
    const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 8), black);
    pupil.position.set(sx * 0.11, 0.86, 0.56);
    g.add(ear, eye, pupil);
  }
  return g;
}

/** Scale về đúng chiều cao, chân ở y = 0, căn giữa X/Z. */
function normalize(root, height) {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  root.position.sub(new THREE.Vector3(center.x, box.min.y, center.z));
  const wrapper = new THREE.Group();
  wrapper.add(root);
  wrapper.scale.setScalar(size.y > 1e-6 ? height / size.y : 1);
  return wrapper;
}

export class ModLibrary {
  constructor(defs = MOD_DEFS) {
    this.defs = defs;
    this.map = new Map(defs.map((d) => [d.id, d]));
    this.templates = new Map();
  }

  def(id) {
    return this.map.get(id);
  }

  async load() {
    const loader = makeLoader();
    await Promise.all(
      this.defs.map(async (def) => {
        let root = null;
        let animations = [];
        if (def.url) {
          try {
            const gltf = await loader.loadAsync(def.url);
            root = gltf.scene;
            animations = gltf.animations;
            console.log(`[mods] ${def.name} <- ${def.url}: clip =`, animations.map((c) => c.name));
          } catch {
            console.warn(`[mods] Chưa có "${def.url}" -> dùng hình nhộng cho "${def.name}"`);
          }
        }
        if (!root) root = makePlaceholder(def.color ?? 0x88aaff);
        this.templates.set(def.id, { root: normalize(root, def.height ?? 1.2), animations });
      }),
    );
  }

  spawn(id, opts) {
    const def = this.map.get(id);
    const t = this.templates.get(id);
    return new ModActor(def, cloneSkinned(t.root), t.animations, opts);
  }
}

/** 1 con mod đang có mặt trong thế giới (hoang dã hoặc do người chơi triệu hồi). */
export class ModActor {
  constructor(def, root, animations, { level = 1, owner = 'wild', label = true } = {}) {
    this.def = def;
    this.level = level;
    this.owner = owner;
    const st = modStats(def, level);
    this.stats = { atk: st.atk, defense: st.defense, spd: st.spd };
    this.maxHp = st.maxHp;
    this.hp = this.maxHp;

    // group (vị trí + quay mặt về mục tiêu) > model (hiệu ứng thủ tục) > pivot (bù hướng model) > root
    this.group = new THREE.Group();
    this.model = new THREE.Group();
    const pivot = new THREE.Group();
    pivot.rotation.y = def.facing ?? 0;
    pivot.add(root);
    this.model.add(pivot);
    this.group.add(this.model);

    this.moving = false;
    this.running = false; // đang chạy (dùng clip run nếu có)
    this.engaged = false;
    this.fainted = false;
    this.gone = false;
    this.met = false;
    this.ai = null;
    this.time = Math.random() * 10;
    this.targetYaw = 0;
    this.scale = 1;
    this.scaleAnim = null;
    this.fx = null;
    this.flashT = 0;
    this.mixer = null;
    this.actions = {};
    this.loopCurrent = null;
    this.once = null;
    this.label = null;
    this.emerging = null;

    // Mỗi con có material riêng để nhấp nháy đỏ / mờ dần mà không ảnh hưởng con khác
    this.materials = [];
    root.traverse((o) => {
      if (!o.isMesh) return;
      o.frustumCulled = false;
      const clone = (m) => {
        const c = m.clone();
        c.userData.e0 = c.emissive ? c.emissive.clone() : null;
        this.materials.push(c);
        return c;
      };
      o.material = Array.isArray(o.material) ? o.material.map(clone) : clone(o.material);
    });

    if (animations.length > 0) this.setupAnimations(root, animations);
    if (label) this.buildLabel();
  }

  get name() {
    return this.def.name;
  }

  get tag() {
    return `${this.def.name} Lv${this.level}`;
  }

  setupAnimations(root, animations) {
    const clips = this.def.clips ?? {};
    const byName = (name) => animations.find((c) => c.name.toLowerCase() === String(name).toLowerCase()) ?? null;
    const find = (key) => {
      const given = (key === 'die' ? [clips.die, clips.faint] : [clips[key]]).filter(Boolean);
      if (given.length > 0) {
        for (const n of given) {
          const c = byName(n);
          if (c) return c;
        }
        console.warn(
          `[mods] ${this.def.name}: không thấy clip "${given[0]}" cho trạng thái "${key}". Clip có trong file:`,
          animations.map((c) => c.name),
        );
        return null;
      }
      return animations.find((c) => CLIP_PATTERNS[key].test(c.name)) ?? null; // chưa khai báo: tự dò theo tên
    };

    this.mixer = new THREE.AnimationMixer(root);
    const act = (clip, mode) => {
      if (!clip) return null;
      const a = this.mixer.clipAction(clip);
      if (mode) a.setLoop(THREE.LoopOnce, 1);
      if (mode === 'hold') a.clampWhenFinished = true;
      return a;
    };
    const walk = find('walk');
    this.actions = {
      idle: act(find('idle') ?? walk),
      walk: act(walk),
      run: act(find('run')),
      attack: act(find('attack'), 'once'),
      hit: act(find('hit'), 'once'),
      die: act(find('die'), 'hold'),
      spawn: act(find('spawn'), 'once'),
      win: act(find('win'), 'once'),
    };
    // Trạng thái tuỳ ý khác (attack2, special...): phát 1 lần, gán cho chiêu bằng moves[].anim
    for (const [key, name] of Object.entries(clips)) {
      if (key in this.actions || key === 'faint') continue;
      const c = byName(name);
      if (c) this.actions[key] = act(c, 'once');
      else console.warn(`[mods] ${this.def.name}: không thấy clip "${name}" cho trạng thái "${key}"`);
    }
    if (!loggedDefs.has(this.def.id)) {
      loggedDefs.add(this.def.id);
      console.log(
        `[mods] ${this.def.name}: gán animation`,
        Object.fromEntries(Object.entries(this.actions).filter(([, a]) => a).map(([k, a]) => [k, a.getClip().name])),
      );
    }
    this.mixer.addEventListener('finished', (e) => {
      if (e.action === this.once) this.once = null;
    });
  }

  buildLabel() {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    ctx.beginPath();
    ctx.roundRect(4, 8, 248, 48, 14);
    ctx.fill();
    ctx.fillStyle = this.owner === 'player' ? '#9fffb0' : '#ffffff';
    ctx.font = 'bold 28px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(this.tag, 128, 33);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
    sprite.scale.set(2.2, 0.55, 1);
    sprite.position.y = (this.def.height ?? 1.2) + 0.55;
    sprite.renderOrder = 5;
    this.group.add(sprite);
    this.label = sprite;
  }

  /** Quay mặt về hướng (dx, dz) trên mặt phẳng ngang. */
  faceDir(dx, dz, instant = false) {
    if (Math.hypot(dx, dz) < 1e-4) return;
    this.targetYaw = Math.atan2(dx, dz);
    if (instant) this.group.rotation.y = this.targetYaw;
  }

  /**
   * Chui lên khỏi mặt đất (dùng với cổng sao): thân mod đi từ dưới đất lên; phần còn dưới mặt đất bị địa hình che
   * nên trông như đang trèo ra khỏi cổng. Xong thì hiện lại nhãn tên.
   */
  emerge(dur = 1.1, depth = null) {
    this.emerging = { t: 0, dur, depth: depth ?? (this.def.height ?? 1.2) * 1.15 };
    if (this.label) this.label.visible = false;
    this.playOnce('spawn');
  }

  spawnIn(dur = 0.5) {
    this.scale = 0;
    this.scaleAnim = { t: 0, dur, from: 0, to: 1, ease: easeOutBack };
    this.playOnce('spawn'); // có clip spawn thì phát thêm
  }

  vanish(dur = 0.35) {
    this.scaleAnim = { t: 0, dur, from: this.scale, to: 0, ease: (u) => u * u, onDone: () => (this.gone = true) };
  }

  takeDamage(n) {
    this.hp = Math.max(0, this.hp - n);
  }

  playOnce(key) {
    const a = this.actions[key];
    if (!a) return 0;
    a.reset().setEffectiveWeight(1).fadeIn(0.1).play();
    if (this.loopCurrent) {
      this.loopCurrent.fadeOut(0.1);
      this.loopCurrent = null;
    }
    this.once = key === 'die' ? null : a; // die giữ tư thế cuối, không quay về idle
    return a.getClip().duration;
  }

  setLoop(name) {
    const alt = name === 'run' ? this.actions.walk : name === 'walk' ? this.actions.run : null; // thiếu clip nào mượn clip còn lại
    const next = this.actions[name] ?? alt ?? this.actions.idle ?? null;
    if (next === this.loopCurrent) return;
    next?.reset().setEffectiveWeight(1).fadeIn(FADE).play();
    this.loopCurrent?.fadeOut(FADE);
    this.loopCurrent = next;
  }

  /** Ra đòn bằng clip `animKey` (không có thì dùng 'attack'). Trả về thời lượng (giây). */
  attack(animKey = 'attack') {
    const key = animKey && this.actions[animKey] ? animKey : 'attack';
    const d = this.playOnce(key);
    if (!this.actions[key]) this.fx = { type: 'lunge', t: 0, dur: 0.6, reach: 0.9 }; // không có clip: nhoài người tới
    return d || 0.6;
  }

  /** Ăn mừng khi thắng. Trả về thời lượng (giây). */
  win() {
    const d = this.playOnce('win');
    if (!this.actions.win) this.fx = { type: 'hop', t: 0, dur: 1.2 };
    return d || 1.2;
  }

  hit() {
    this.flashT = 0.3;
    this.playOnce('hit');
    if (!this.actions.hit) this.fx = { type: 'shake', t: 0, dur: 0.35 };
  }

  faint() {
    if (this.fainted) return;
    this.fainted = true;
    const d = this.playOnce('die');
    this.fx = { type: 'faint', t: 0, tip: !this.actions.die, hold: Math.max(d, 0.9), fade: 0.6 };
  }

  setOpacity(o) {
    for (const m of this.materials) {
      m.transparent = true;
      m.opacity = o;
    }
  }

  update(dt) {
    if (this.gone) return;
    this.time += dt;
    this.mixer?.update(dt);
    this.group.rotation.y = lerpAngle(this.group.rotation.y, this.targetYaw, 1 - Math.exp(-10 * dt));

    if (this.scaleAnim) {
      const a = this.scaleAnim;
      a.t += dt;
      const u = Math.min(1, a.t / a.dur);
      this.scale = a.from + (a.to - a.from) * a.ease(u);
      if (u >= 1) {
        this.scaleAnim = null;
        a.onDone?.();
      }
    }
    this.group.scale.setScalar(Math.max(this.scale, 0.0001));
    let sink = 0;
    if (this.emerging) {
      const e = this.emerging;
      e.t += dt;
      const u = Math.min(1, e.t / e.dur);
      sink = e.depth * (1 - (1 - (1 - u) ** 3)); // ra nhanh lúc đầu rồi chậm dần
      if (u >= 1) {
        this.emerging = null;
        sink = 0;
        if (this.label) this.label.visible = true;
      }
    }

    if (this.mixer && !this.once && !this.fainted) this.setLoop(this.moving ? (this.running ? 'run' : 'walk') : 'idle');

    // Hiệu ứng thủ tục: đặt lại rồi áp dụng mỗi frame
    const m = this.model;
    m.position.set(0, -sink, 0);
    m.rotation.set(0, 0, 0);
    m.scale.set(1, 1, 1);
    if (!this.fainted) {
      if (!this.actions.idle) m.scale.y = 1 + Math.sin(this.time * 2.2) * 0.03; // thở nhẹ
      if (this.moving && !this.actions.walk && !this.actions.run) m.position.y = Math.abs(Math.sin(this.time * (this.running ? 14 : 9))) * 0.1; // nhún bước
    }

    const fx = this.fx;
    if (fx) {
      fx.t += dt;
      if (fx.type === 'lunge') {
        const u = Math.min(1, fx.t / fx.dur);
        m.position.z = Math.sin(Math.PI * u) * fx.reach;
        if (u >= 1) this.fx = null;
      } else if (fx.type === 'hop') {
        const u = Math.min(1, fx.t / fx.dur);
        m.position.y = Math.abs(Math.sin(fx.t * Math.PI * 3)) * 0.5 * (1 - u);
        if (u >= 1) this.fx = null;
      } else if (fx.type === 'shake') {
        const u = Math.min(1, fx.t / fx.dur);
        m.position.x = Math.sin(fx.t * 50) * 0.22 * (1 - u);
        if (u >= 1) this.fx = null;
      } else if (fx.type === 'faint') {
        if (fx.tip) m.rotation.z = Math.min(1, fx.t / 0.6) * 1.45;
        if (fx.t > fx.hold) {
          const u = Math.min(1, (fx.t - fx.hold) / fx.fade);
          this.setOpacity(1 - u);
          if (u >= 1) this.gone = true;
        }
      }
    }

    if (this.flashT > 0) {
      this.flashT = Math.max(0, this.flashT - dt);
      const k = this.flashT / 0.3;
      for (const mat of this.materials) {
        if (!mat.emissive) continue;
        if (k > 0) mat.emissive.setRGB(k, k * 0.1, k * 0.05);
        else if (mat.userData.e0) mat.emissive.copy(mat.userData.e0);
        else mat.emissive.setRGB(0, 0, 0);
      }
    }
  }

  dispose() {
    this.group.removeFromParent();
    this.mixer?.stopAllAction();
    for (const m of this.materials) m.dispose();
    if (this.label) {
      this.label.material.map?.dispose();
      this.label.material.dispose();
    }
  }
}