import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { makeLoader } from './loader';

/**
 * Ốc Vọng Tinh - vật phẩm triệu hồi mod. Khi thách đấu: người chơi lấy ốc ra cầm trên tay, ốc phát animation riêng
 * (clip `Use_SuDung` trong file GLB), rồi cổng sao mở ra dưới chân phía trước mặt để mod chui lên (xem battle.js).
 *  - hand: tên xương bàn tay của nhân vật để gắn ốc vào (không tìm thấy thì ốc nổi trước ngực).
 *  - offset: dịch ốc trong lòng bàn tay (mét), chỉnh nếu thấy ốc lệch tay.
 */
export const SEASHELL = {
  url: '/models/seashell.glb',
  clip: 'Use_SuDung',
  size: 0.38, // kích thước lớn nhất của ốc trong game (mét)
  hand: /right.?hand|hand.?r(ight)?$|hand_r|r_hand|mixamorigRightHand/i,
  offset: [0, 0.07, 0.03],
};

const easeOutBack = (u) => {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * (u - 1) ** 3 + c1 * (u - 1) ** 2;
};

export class Seashell {
  constructor(opts = {}) {
    this.cfg = { ...SEASHELL, ...opts };
    this.group = new THREE.Group(); // gắn vào xương tay; scale bù trừ tỉ lệ xương
    this.holder = new THREE.Group(); // hiệu ứng hiện / ẩn
    this.group.add(this.holder);
    this.group.visible = false;
    this.mixer = null;
    this.action = null;
    this.duration = 0;
    this.state = 'hidden'; // 'hidden' | 'showing' | 'shown' | 'hiding'
    this.t = 0;
    this.fallback = false;
    this.hasHand = false;
  }

  /** Nạp model ốc. Không có file thì dùng ốc dựng bằng code (vẫn hiện, vẫn có chuyển động). */
  async load() {
    try {
      const gltf = await makeLoader(this.cfg.url).load();
      const root = cloneSkinned(gltf.scene);
      root.updateMatrixWorld?.(true);
      const box = new THREE.Box3().setFromObject(root);
      const size = box.getSize(new THREE.Vector3());
      const center = box.getCenter(new THREE.Vector3());
      const k = this.cfg.size / Math.max(size.x, size.y, size.z, 1e-6);
      root.position.sub(center); // đặt tâm ốc tại gốc
      const wrap = new THREE.Group();
      wrap.add(root);
      wrap.scale.setScalar(k);
      this.holder.add(wrap);
      const clips = gltf.animations ?? [];
      const clip =
        clips.find((c) => c.name.toLowerCase() === this.cfg.clip.toLowerCase()) ?? clips.find((c) => /use|sudung|dung/i.test(c.name)) ?? null;
      if (clip) {
        this.mixer = new THREE.AnimationMixer(root);
        this.action = this.mixer.clipAction(clip);
        this.action.setLoop(THREE.LoopOnce, 1);
        this.action.clampWhenFinished = true;
        this.duration = clip.duration;
      } else {
        console.warn(`[seashell] Không thấy clip "${this.cfg.clip}" trong ${this.cfg.url}. Clip có:`, clips.map((c) => c.name));
      }
    } catch (err) {
      console.warn(`[seashell] Chưa có "${this.cfg.url}" -> dùng ốc dựng bằng code`, err?.message ?? err);
      this.buildFallback();
    }
  }

  buildFallback() {
    this.fallback = true;
    const shellMat = new THREE.MeshBasicMaterial({ color: 0xf2d2c0 });
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.3, 10), shellMat);
    cone.rotation.set(0, 0, Math.PI / 2.6);
    const pearl = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 8), new THREE.MeshBasicMaterial({ color: 0xcdb8ff }));
    pearl.position.set(0.09, 0.07, 0);
    this.holder.add(cone, pearl);
    this.duration = 0;
  }

  /** Gắn vào bàn tay phải của nhân vật (hoặc trước ngực nếu không có xương tay). */
  attach(player) {
    const bone = player.findBone?.(this.cfg.hand) ?? null;
    const parent = bone ?? player.body;
    parent.add(this.group);
    this.hasHand = Boolean(bone);
    if (bone) {
      // Xương thường bị scale (model đã chuẩn hoá chiều cao, rig Mixamo hay có scale 0.01): bù lại để ốc đúng kích thước thật
      const ws = new THREE.Vector3();
      bone.getWorldScale?.(ws);
      const k = 1 / (ws.y || 1);
      this.group.scale.setScalar(k);
      this.group.position.set(this.cfg.offset[0] * k, this.cfg.offset[1] * k, this.cfg.offset[2] * k);
    } else {
      this.group.scale.setScalar(1);
      this.group.position.set(0, 1.25, -0.45); // trước ngực (mặt trước nhân vật là -Z)
    }
  }

  /** Lấy ốc ra và phát animation. Trả về thời lượng (giây) của animation. */
  use() {
    this.group.visible = true;
    this.state = 'showing';
    this.t = 0;
    this.holder.scale.setScalar(0.01);
    if (this.action) this.action.reset().setEffectiveWeight(1).play();
    return this.duration || 1.8;
  }

  hide() {
    if (this.state === 'hidden' || this.state === 'hiding') return;
    this.state = 'hiding';
    this.t = 0;
  }

  update(dt) {
    if (this.state === 'hidden') return;
    this.t += dt;
    this.mixer?.update(dt);
    if (this.state === 'showing') {
      const u = Math.min(1, this.t / 0.35);
      this.holder.scale.setScalar(Math.max(0.01, easeOutBack(u)));
      if (u >= 1) this.state = 'shown';
    } else if (this.state === 'hiding') {
      const u = Math.min(1, this.t / 0.3);
      this.holder.scale.setScalar(Math.max(0.01, 1 - u));
      if (u >= 1) {
        this.state = 'hidden';
        this.group.visible = false;
        this.action?.stop?.();
      }
    }
    if (this.fallback) {
      this.holder.rotation.y += dt * 3.2;
      this.holder.position.y = Math.sin(this.t * 4) * 0.03;
    }
  }
}