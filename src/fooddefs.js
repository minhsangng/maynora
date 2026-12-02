import { WATER_LEVEL } from './terraingen';

/**
 * TẤT CẢ vật phẩm ăn được. Mỗi món:
 *  name             tên hiển thị
 *  url              file GLB của món này (đặt trong public/models/items/). Không có file -> dùng hình khối đơn giản
 *                   (shape: sphere | cone | box) tô màu `color`, nên chưa có model vẫn chơi được.
 *                   Model tự được chuẩn hoá: cao đúng `size` mét, đáy đặt sát đất.
 *  hunger, stamina  hồi bao nhiêu điểm độ đói / thể lực khi ăn
 *  size             chiều cao trong game (mét)
 *  grow             (tuỳ chọn) có thì món này MỌC TỰ NHIÊN trên đảo để nhặt:
 *                     perChunk = số lần thử đặt mỗi chunk (có thể là số lẻ: 0.8 = 80% số chunk có 1 lần thử), minHeight/maxHeight/maxSlope/density = luật chỗ mọc.
 *                   Không có `grow` = chỉ nhận từ trận đấu (xem `drops` của từng mod trong mods.js) hoặc quà khởi đầu.
 * Thêm món mới: thêm 1 phần tử vào đây (và thêm file model nếu có).
 */
export const ITEM_DEFS = {
  red_apple: {
    name: 'Táo đỏ', url: '/models/items/red_apple.glb', hunger: 15, stamina: 10, color: 0xe53935, shape: 'sphere', size: 0.5,
    grow: { perChunk: 0.8, minHeight: WATER_LEVEL + 2, maxHeight: 40, maxSlope: 1.2, density: (gen, x, z) => gen.forest(x, z) > gen.forestThreshold - 0.15 }, // gần khu rừng
  },
  green_apple: {
    name: 'Táo xanh', url: '/models/items/green_apple.glb', hunger: 12, stamina: 8, color: 0x4caf50, shape: 'sphere', size: 0.5,
    grow: { perChunk: 0.6, minHeight: WATER_LEVEL + 2, maxHeight: 35, maxSlope: 1.2, density: (gen, x, z) => gen.forest(x, z) > gen.forestThreshold - 0.2 },
  },
  strawberry: {
    name: 'Dâu tây', url: '/models/items/strawberry.glb', hunger: 7, stamina: 18, color: 0x7e57c2, shape: 'sphere', size: 0.4,
    grow: { perChunk: 1.6, minHeight: WATER_LEVEL + 1.5, maxHeight: 45, maxSlope: 1.5 },
  },
  mushroom: {
    name: 'Nấm', url: '/models/items/mushroom.glb', hunger: 10, stamina: 4, color: 0xffb74d, shape: 'cone', size: 0.5,
    grow: { perChunk: 0.8, minHeight: WATER_LEVEL + 2, maxHeight: 60, maxSlope: 1.5, density: (gen, x, z) => gen.forest(x, z) > gen.forestThreshold - 0.3 },
  },
  blueberry: { name: 'Việt quất', url: '/models/items/blueberry.glb', hunger: 32, stamina: 12, color: 0xc0392b, shape: 'sphere', size: 0.55 },
  // Vật phẩm đặc biệt (key: true): không ăn được, không mọc ngoài đảo. Ốc Vọng Tinh dùng tự động mỗi lần thách đấu (xem seashell.js).
  seashell: {
    name: 'Ốc Vọng Tinh', url: '/models/seashell.glb', key: true, color: 0xb98cff, shape: 'cone', size: 0.5,
    desc: 'Vật phẩm triệu hồi mod. Mỗi lần thách đấu, bạn lấy ốc ra, một cánh cổng sao mở dưới chân và mod của bạn chui lên từ đó.',
  },
};

/** Các món mọc tự nhiên (dạng phẳng, dùng trong worker để đặt lên map). */
export const FOOD_DEFS = Object.entries(ITEM_DEFS)
  .filter(([, d]) => d.grow)
  .map(([id, d]) => ({ id, name: d.name, size: d.size, ...d.grow }));

/** Tra cứu hiệu ứng ăn của mọi món theo id. */
export const FOOD_INFO = Object.fromEntries(
  Object.entries(ITEM_DEFS)
    .filter(([, d]) => !d.key)
    .map(([id, d]) => [id, { name: d.name, hunger: d.hunger, stamina: d.stamina }]),
);

/** Vật phẩm đặc biệt (không ăn được): hiện trong Hành trang nhưng không nằm trong túi đồ ăn. */
export const KEY_ITEMS = Object.entries(ITEM_DEFS).filter(([, d]) => d.key).map(([id]) => id);