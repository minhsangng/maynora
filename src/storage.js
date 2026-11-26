/** Bộ nhớ tạm thay thế khi trình duyệt chặn localStorage (chế độ riêng tư, iframe, cookie bị chặn...). */
function memoryStorage() {
  const m = new Map();
  return {
    memory: true,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => void m.set(k, String(v)),
    removeItem: (k) => void m.delete(k),
    keys: () => [...m.keys()],
  };
}

/**
 * Trả về localStorage nếu dùng được, không thì bộ nhớ tạm (game vẫn chạy, chỉ không giữ dữ liệu sau khi đóng tab).
 * Chỉ truy cập `globalThis.localStorage` bên trong try/catch vì ở một số môi trường chính việc đọc nó đã ném lỗi.
 */
export function getStorage() {
  try {
    const s = globalThis.localStorage;
    const k = '__dm_probe__';
    s.setItem(k, '1');
    s.removeItem(k);
    return {
      memory: false,
      getItem: (key) => s.getItem(key),
      setItem: (key, v) => s.setItem(key, v),
      removeItem: (key) => s.removeItem(key),
      keys: () => Object.keys(s),
    };
  } catch {
    return memoryStorage();
  }
}