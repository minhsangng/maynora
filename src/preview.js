import * as THREE from 'three';

/**
 * Khung xem model 3D nhỏ trong Hành trang: mod hoặc vật phẩm đang chọn xoay chậm, mod phát animation chờ.
 * Dùng 1 renderer WebGL riêng (nền trong suốt) nên không ảnh hưởng cảnh game; chỉ dựng khi mở Hành trang lần đầu và
 * chỉ vẽ (30 FPS) khi đang hiển thị. Không tạo được WebGL thì bỏ qua êm (giao diện vẫn hiện huy hiệu chữ cái).
 */
export class Preview {
  constructor({ library, items, size = 220 }) {
    this.library = library;
    this.items = items;
    this.size = size;
    this.renderer = null;
    this.failed = false;
    this.visible = false;
    this.actor = null;
    this.itemGroup = null;
    this.turn = new THREE.Group(); // xoay quanh trục đứng
    this.t = 0;
    this.acc = 0;
    this.scene = new THREE.Scene();
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8a7a66, 1.5));
    const sun = new THREE.DirectionalLight(0xfff1d6, 2.2);
    sun.position.set(2.5, 4, 3);
    this.scene.add(sun);
    this.scene.add(this.turn);
    this.camera = new THREE.PerspectiveCamera(32, 1, 0.05, 100);
    // bệ tròn dưới chân
    const pad = new THREE.Mesh(new THREE.CylinderGeometry(1, 1.05, 0.06, 40).translate(0, -0.03, 0), new THREE.MeshBasicMaterial({ color: 0x6b4a2b, transparent: true, opacity: 0.35 }));
    this.pad = pad;
    this.scene.add(pad);
  }

  /** Tạo renderer lần đầu. Trả false nếu máy không tạo được. */
  ensure() {
    if (this.renderer) return true;
    if (this.failed) return false;
    try {
      this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
      this.renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio ?? 1, 1.5));
      this.renderer.setSize(this.size, this.size);
      this.renderer.setClearColor?.(0x000000, 0);
      const c = this.renderer.domElement;
      if (c.style) c.style.cssText = 'width:100%;height:100%;display:block';
      return true;
    } catch (err) {
      console.warn('[preview] Không tạo được khung xem 3D:', err?.message ?? err);
      this.failed = true;
      return false;
    }
  }

  /** Gắn khung vào phần tử chứa (gọi lại sau mỗi lần Hành trang vẽ lại HTML). */
  mount(holder) {
    if (!holder || !this.ensure()) return false;
    const c = this.renderer.domElement;
    if (c.parentNode !== holder) holder.appendChild(c);
    this.visible = true;
    return true;
  }

  clearSubject() {
    if (this.actor) {
      this.turn.remove(this.actor.group);
      this.actor.dispose?.();
      this.actor = null;
    }
    if (this.itemGroup) {
      this.turn.remove(this.itemGroup);
      this.itemGroup = null;
    }
  }

  /** Hiện 1 đối tượng: kind = 'mod' | 'item'. */
  show(kind, id, level = 1) {
    if (!this.ensure()) return;
    this.clearSubject();
    let height = 1;
    if (kind === 'mod' && this.library.def(id)) {
      this.actor = this.library.spawn(id, { level, owner: 'preview', label: false });
      this.actor.group.position.set(0, 0, 0);
      this.turn.add(this.actor.group);
      this.actor.update(0.016);
      height = this.library.def(id).height ?? 1.2;
    } else if (kind === 'item') {
      const g = new THREE.Group();
      for (const p of this.items.parts(id)) g.add(new THREE.Mesh(p.geometry, p.material));
      this.itemGroup = g;
      this.turn.add(g);
      height = 1;
    }
    this.frame(height);
    this.t = 0;
    this.acc = 1;
  }

  /** Đặt camera sao cho đối tượng vừa khung. */
  frame(height) {
    const target = this.actor ? this.actor.group : this.itemGroup;
    let maxDim = height;
    let cy = height * 0.5;
    if (target) {
      const box = new THREE.Box3().setFromObject(target);
      const s = box.getSize(new THREE.Vector3());
      const c = box.getCenter(new THREE.Vector3());
      const m = Math.max(s.x, s.y, s.z);
      if (Number.isFinite(m) && m > 0.05) {
        maxDim = Math.max(m, height);
        cy = c.y;
      }
    }
    const dist = (maxDim * 0.5) / Math.tan((32 * Math.PI) / 360) * 1.35 + maxDim * 0.5;
    this.camera.position.set(0, cy + maxDim * 0.12, dist);
    this.camera.lookAt?.(0, cy, 0);
    this.pad.scale.setScalar(Math.max(0.5, maxDim * 0.55));
  }

  hide() {
    this.visible = false;
    this.clearSubject();
    this.renderer?.domElement?.remove?.();
  }

  /** Gọi mỗi frame (dt thật). Chỉ vẽ khi đang hiển thị, tối đa ~30 FPS. */
  tick(dt) {
    if (!this.visible || !this.renderer) return;
    this.t += dt;
    this.actor?.update(dt);
    this.turn.rotation.y = this.t * 0.7;
    this.acc += dt;
    if (this.acc < 1 / 30) return;
    this.acc = 0;
    this.renderer.render(this.scene, this.camera);
  }
}