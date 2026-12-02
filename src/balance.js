/**
 * CÂN BẰNG CHIẾN ĐẤU — chỉnh số ở đây, không cần sửa code chiến đấu.
 * (Các con số dưới đây được chọn bằng mô phỏng hàng chục nghìn trận: xem phần giải thích khi bàn giao.)
 *
 *  levelGrowth  mỗi cấp tăng bao nhiêu % chỉ số gốc (hp, atk, defense, spd). 0.05 = +5% / cấp.
 *  damageDiv    chia sát thương: số lớn -> trận dài hơn. Công thức đòn đánh:
 *                 sát thương = atk × sức mạnh chiêu / damageDiv × [atk / (atk + defK × def đối thủ)] × ngẫu nhiên
 *               Phần [ ... ] là giảm sát thương nhờ phòng thủ, tính theo TỈ LỆ nên vai trò các mod giống nhau ở mọi cấp.
 *  defK         độ hiệu quả của phòng thủ (lớn = phòng thủ càng đáng giá).
 *  variance     độ ngẫu nhiên mỗi đòn: 0.4 = ±20% quanh giá trị chuẩn.
 *  crit         xác suất chí mạng; critMult = nhân sát thương khi chí mạng.
 *  initiative   độ ngẫu nhiên của thứ tự ra đòn mỗi hiệp: tốc độ mỗi bên nhân với số ngẫu nhiên trong khoảng ±initiative/2.
 *               Mod nhanh hơn rõ rệt vẫn gần như luôn đánh trước, nhưng 2 mod ngang tốc độ thì 50/50 (không ai được ưu ái).
 */
export const BALANCE = {
  levelGrowth: 0.05,
  damageDiv: 13,
  defK: 1.0,
  variance: 0.4,
  crit: 0.08,
  critMult: 1.5,
  initiative: 0.3,
};