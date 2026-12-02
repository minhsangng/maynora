import { CloudError } from './cloud';

const LOCAL_PREFIX = 'dao-mod-save-v3:'; // + 'offline' hoặc id tài khoản: MỖI TÀI KHOẢN có bản lưu riêng trong máy
const LEGACY_KEYS = ['dao-mod-save-v2', 'infinite-terrain-save-v1']; // bản lưu của các phiên bản cũ -> trở thành hồ sơ offline
const AUTOSAVE_SECONDS = 6; // lưu tự động sau chừng này giây kể từ lần thay đổi cuối

const hasProgress = (d) => (d?.party?.length ?? 0) > 0 || Object.keys(d?.done ?? {}).length > 0 || (d?.stats?.distance ?? 0) > 5;

/**
 * Lưu / nạp dữ liệu người chơi (GameState):
 *  - Bản lưu trong máy được tách theo "ô" (slot): 'offline' (chơi không đăng nhập) và mỗi tài khoản 1 ô riêng,
 *    nên chuyển tài khoản không bao giờ trộn dữ liệu của nhau.
 *  - Chế độ 'cloud' (đang đăng nhập): vẫn ghi bản trong máy (dự phòng khi mất mạng) và đồng bộ lên máy chủ (Neon)
 *    kèm nhật ký sự kiện. Có kiểm tra phiên bản để tránh ghi đè nhầm khi chơi trên 2 máy / 2 tab: nếu lệch thì hỏi
 *    người chơi giữ bản nào.
 * Mất mạng thì tự chuyển sang "offline" và thử lại ở lần lưu kế tiếp, không mất dữ liệu.
 */
export class SaveManager {
  constructor({ state, cloud, storage, askConflict = null, onStatus = null }) {
    this.state = state;
    this.cloud = cloud;
    this.storage = storage;
    this.askConflict = askConflict; // async (local, remote) => 'local' | 'remote'
    this.onStatus = onStatus; // (status, text) => void
    this.slot = 'offline'; // ô lưu trong máy đang dùng
    this.mode = 'local'; // 'local' | 'cloud'
    this.version = 0; // phiên bản bản lưu trên máy chủ mà ta đang dựa vào
    this.dirty = false;
    this.idle = 0; // giây kể từ lần thay đổi cuối
    this.busy = false;
    this.again = false;
    this.status = 'local'; // 'local' | 'saving' | 'cloud' | 'offline'
    this.lastSavedAt = 0;
    this.onRemoteApplied = null; // (data) => void: đã nạp bản của đám mây vào state (main dựng lại đảo)
    state.onChange = () => this.markDirty();
  }

  // ---------------------------------------------------------------- máy này

  useSlot(slot) {
    this.slot = slot;
  }

  readLocal(slot = this.slot) {
    try {
      const raw = this.storage.getItem(LOCAL_PREFIX + slot);
      if (raw) return JSON.parse(raw);
      if (slot === 'offline') {
        for (const k of LEGACY_KEYS) {
          const legacy = this.storage.getItem(k);
          if (legacy) return { ...JSON.parse(legacy), savedAt: JSON.parse(legacy).savedAt ?? 1 }; // hydrate sẽ đổi id mod cũ
        }
      }
    } catch {
      /* bản lưu hỏng: coi như chưa có */
    }
    return null;
  }

  /** Siêu dữ liệu đồng bộ của 1 ô: { cloudVersion, syncedAt } = phiên bản máy chủ và thời điểm bản lưu ở lần đồng bộ thành công gần nhất. */
  readMeta(slot = this.slot) {
    try {
      return JSON.parse(this.storage.getItem(`${LOCAL_PREFIX}${slot}:meta`)) ?? {};
    } catch {
      return {};
    }
  }

  writeMeta(meta, slot = this.slot) {
    try {
      this.storage.setItem(`${LOCAL_PREFIX}${slot}:meta`, JSON.stringify(meta));
    } catch {
      /* bỏ qua */
    }
  }

  writeLocal(data, slot = this.slot) {
    try {
      this.storage.setItem(LOCAL_PREFIX + slot, JSON.stringify(data));
    } catch {
      /* bỏ qua (hết dung lượng...) */
    }
  }

  // ---------------------------------------------------------------- trạng thái

  setStatus(status) {
    this.status = status;
    this.onStatus?.(status, this.statusText());
  }

  statusText() {
    const t = this.lastSavedAt ? new Date(this.lastSavedAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) : '';
    const at = t ? ` · lúc ${t}` : '';
    switch (this.status) {
      case 'saving': return 'Đang lưu...';
      case 'cloud': return `Đã lưu lên tài khoản${at}`;
      case 'offline': return `Mất kết nối — đã lưu trong máy${at}`;
      default: return `Đã lưu trong máy${at}`;
    }
  }

  markDirty() {
    this.dirty = true;
    this.idle = 0;
  }

  /** Gọi mỗi frame: lưu tự động khi đã yên lặng đủ lâu. */
  tick(dt) {
    if (!this.dirty || this.busy) return;
    this.idle += dt;
    if (this.idle >= AUTOSAVE_SECONDS) this.flush();
  }

  // ---------------------------------------------------------------- lưu

  /** Lưu ngay. Trả về trạng thái sau khi lưu. */
  async flush(force = false) {
    if (!this.dirty && !force) return this.status;
    if (this.busy) {
      this.again = true;
      return this.status;
    }
    this.busy = true;
    const data = this.state.serialize();
    this.writeLocal(data);
    this.dirty = false;
    this.lastSavedAt = data.savedAt;
    if (this.mode !== 'cloud') {
      this.setStatus('local');
      this.busy = false;
      return this.status;
    }

    const events = this.state.takeEvents();
    try {
      this.setStatus('saving');
      const r = await this.cloud.save({ data, base: this.version, events });
      if (r.conflict) {
        this.state.requeueEvents(events);
        await this.resolveConflict(data, r);
      } else {
        this.version = r.version;
        this.writeMeta({ cloudVersion: r.version, syncedAt: data.savedAt });
        if (r.eventsOk === false) this.state.requeueEvents(events);
        this.setStatus('cloud');
      }
    } catch (err) {
      this.state.requeueEvents(events);
      this.dirty = true;
      this.setStatus('offline');
      if (err instanceof CloudError && err.status === 401) {
        this.cloud.clearSession(); // phiên hết hạn / bị thu hồi: lần vào game sau sẽ phải đăng nhập lại
        this.mode = 'local';
      }
    } finally {
      this.busy = false;
      if (this.again) {
        this.again = false;
        this.flush();
      }
    }
    return this.status;
  }

  async resolveConflict(local, r) {
    const choice = this.askConflict ? await this.askConflict(local, r.data) : 'local';
    this.version = r.version;
    if (choice === 'remote' && r.data) {
      this.state.hydrate(r.data);
      this.writeLocal(r.data);
      this.writeMeta({ cloudVersion: r.version, syncedAt: r.data.savedAt });
      this.dirty = false;
      this.setStatus('cloud');
      this.onRemoteApplied?.(r.data);
    } else {
      this.dirty = true; // giữ bản trong máy, lần lưu kế tiếp sẽ ghi đè bản trên máy chủ
      this.flush();
    }
  }

  /** Gọi khi đóng tab / ẩn trang: ghi bản trong máy ngay và gửi nhanh lên máy chủ (nếu đang đăng nhập). */
  beacon() {
    if (!this.dirty && this.mode !== 'cloud') return;
    const data = this.state.serialize();
    this.writeLocal(data);
    if (this.mode === 'cloud' && this.dirty) {
      const events = this.state.takeEvents();
      if (!this.cloud.beacon({ data, base: this.version, events })) this.state.requeueEvents(events);
    }
  }

  // ---------------------------------------------------------------- kết nối tài khoản

  fail(err) {
    this.mode = 'local';
    this.setStatus('offline');
    return { source: 'local', data: null, error: err };
  }

  /**
   * Kết nối bằng tài khoản đang đăng nhập trên thiết bị này và chọn bản dữ liệu để dùng.
   * askImportOffline(offlineData) => Promise<boolean>: tài khoản mới chưa có dữ liệu mà máy này có tiến trình offline,
   * hỏi có muốn dùng tiến trình đó cho tài khoản không.
   * Trả về { source: 'cloud' | 'local' | 'offline' | 'fresh', data } - data = bản cần nạp vào state;
   * hoặc { source: 'local', data: null, error } khi không kết nối được (giữ nguyên chế độ máy này).
   */
  async connect(askImportOffline = null) {
    const sess = this.cloud.session;
    if (!sess) return this.fail(new CloudError('chưa đăng nhập', 401, 'unauthorized'));
    try {
      const remote = await this.cloud.load();
      this.useSlot(sess.pid);
      this.mode = 'cloud';
      this.version = remote.version ?? 0;
      const local = this.readLocal(sess.pid);

      if (!remote.data) {
        // Tài khoản chưa có dữ liệu trên máy chủ
        if (hasProgress(local)) {
          this.markDirty();
          this.setStatus('cloud');
          return { source: 'local', data: local };
        }
        const offline = this.readLocal('offline');
        if (hasProgress(offline) && askImportOffline && (await askImportOffline(offline))) {
          this.markDirty();
          this.setStatus('cloud');
          return { source: 'offline', data: offline };
        }
        this.markDirty(); // game mới cho tài khoản này
        this.setStatus('cloud');
        return { source: 'fresh', data: { savedAt: Date.now() } };
      }

      this.setStatus('cloud');
      const useCloud = () => {
        this.writeMeta({ cloudVersion: remote.version, syncedAt: remote.data.savedAt });
        return { source: 'cloud', data: remote.data };
      };
      if (!hasProgress(local)) return useCloud();
      // Bản trong máy có tiến trình CHƯA lên máy chủ không? (so với lần đồng bộ thành công gần nhất)
      const meta = this.readMeta(sess.pid);
      const unsynced = (local.savedAt ?? 0) > (meta.syncedAt ?? 0);
      const remoteChanged = meta.cloudVersion !== remote.version; // thiết bị khác đã lưu lên máy chủ kể từ lần đồng bộ của máy này
      if (!unsynced) return useCloud();
      if (!remoteChanged) {
        // Chỉ máy này có thay đổi mới (vd vừa chơi offline): đưa lên máy chủ, không cần hỏi
        this.markDirty();
        return { source: 'local', data: local };
      }
      // Cả hai bên cùng có thay đổi mới: hỏi người chơi giữ bản nào
      const choice = this.askConflict ? await this.askConflict(local, remote.data) : 'local';
      if (choice === 'remote') return useCloud();
      this.markDirty();
      return { source: 'local', data: local };
    } catch (err) {
      if (err instanceof CloudError && err.status === 401) this.cloud.clearSession(); // phiên không còn hợp lệ
      return this.fail(err);
    }
  }

  /** Về chế độ chơi trong máy (offline hoặc sau khi đăng xuất). */
  disconnect(slot = 'offline') {
    this.mode = 'local';
    this.useSlot(slot);
    this.setStatus('local');
  }
}