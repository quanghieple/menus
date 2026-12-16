// Tiệm Cháo EmBes: vẽ menu từ menu.json + shop.json.
// Không chứa tên món hay giá viết cứng. Không dùng localStorage, không gọi API ngoài.

const FRAME = { landscape: [1600, 900], portrait: [900, 1600] };
const BASE_FONT = 22.5; // px, cỡ chữ gốc khi hệ số = 1
const K_MIN = 0.45;
const K_MAX = 1.4;
const REFRESH_MS = 60_000;
const RETRY_FIRST_MS = 10_000;
// Khung giờ kiểm tra bản mới (giờ Việt Nam), lấy từ shop.reload_hours; mặc định 5h–6h
const RELOAD_HOURS_DEFAULT = { from: 5, to: 6 };
const RELOAD_TICK_MS = 60_000;
const VN_OFFSET_MS = 7 * 3_600_000;
// Số cột cố định để bố cục giữ nguyên giữa các ngày; chỉ thêm cột khi menu quá dài không vừa.
const PREFERRED_COLS = { landscape: 2, portrait: 1 };
// Cột “tô cháo” rộng hơn các cột khác để tên cháo ít xuống dòng
const BOWL_FR = 2.4;
// Tên cháo được phóng to thêm tối đa bao nhiêu lần so với cỡ gốc, nếu còn chỗ
const BN_MAX = 2.4;
// Nhóm cháo chung giá có từ ngần này món: thử xếp món thành 2 cột để bớt khoảng trống bên phải tên ngắn
const SPLIT_MIN_ITEMS = 4;
// Tên cháo luôn nằm trên một dòng (dễ đọc lướt); chỉ cho xuống dòng khi tên quá dài dù chữ ở cỡ gốc
const BOWL_ONE_LINE = true;
// Cỡ chữ theo số món: cột cháo có từ ngần này dòng món trở xuống thì cho tên dài xuống tối đa 2 dòng
// để cả cột chữ to (thay vì giữ một dòng rồi để trống), nếu nhờ vậy chữ to hơn ít nhất 15%.
const FEW_ROWS = 6;
const WRAP_GAIN = 1.15;
// Khoảng cách giữa các món cháo được giãn tối đa bao nhiêu lần để lấp chỗ trống
const RP_MAX = 4;

// ---------- Hàm thuần (có test) ----------

/** 25000 → "25k", 25500 → "25,5k". */
export function formatPrice(value) {
  const k = Math.round(value / 10) / 100; // giữ tối đa 2 chữ số thập phân
  return `${String(k).replace(".", ",")}k`;
}

/** Nhãn chung của nhóm nếu mọi món có giá đều dùng cùng bộ nhãn (vd. Nhỏ / Lớn), ngược lại null. */
export function sharedLabels(items) {
  let shared = null;
  for (const it of items) {
    if (!it.prices.length) continue;
    const labels = it.prices.map((p) => (p.label ?? "").trim());
    if (labels.some((l) => !l)) return null;
    const key = labels.join("\u0000");
    if (shared === null) shared = key;
    else if (shared !== key) return null;
  }
  return shared === null ? null : shared.split("\u0000");
}

/**
 * Giá chung của nhóm (từ 2 món trở lên): mọi món đều có giá và giống hệt nhau (cùng mức, cùng nhãn) thì trả mảng giá đó,
 * ngược lại null. Có giá chung thì giá hiện một lần ở tiêu đề nhóm, các món không có ô giá riêng.
 */
export function sharedPrices(items) {
  if (items.length < 2 || items.some((it) => !it.prices.length)) return null;
  const key = (it) => JSON.stringify(it.prices.map((p) => [p.value, (p.label ?? "").trim()]));
  const first = key(items[0]);
  return items.every((it) => key(it) === first) ? items[0].prices : null;
}

/** Nhãn cỡ (Nhỏ/Vừa/Lớn…): giá gọn trên một dòng “15k / 20k”, nhãn hiện ở tiêu đề nhóm. */
const SIZE_LABELS = new Set(["nho", "vua", "lon", "s", "m", "l", "size s", "size m", "size l"]);
const labelKey = (s) => (s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").toLowerCase().trim();

/**
 * Giá xếp dọc dưới tên, mỗi dòng “nhãn ... giá”: món có từ 3 mức giá có nhãn,
 * hoặc từ 2 mức giá có nhãn mà không phải nhãn cỡ (ví dụ đồ uống Ly / Chai).
 */
export function stackedPrices(prices) {
  if (prices.length < 2 || !prices.every((p) => (p.label ?? "").trim())) return false;
  return prices.length >= 3 || !prices.every((p) => SIZE_LABELS.has(labelKey(p.label)));
}

/** Chuỗi giá của một món. Trả "" nếu món không có giá. */
export function priceText(prices, withLabels) {
  return prices
    .map((p) => (withLabels && p.label ? `${p.label} ${formatPrice(p.value)}` : formatPrice(p.value)))
    .join(" / ");
}

/**
 * Chia các nhóm (giữ thứ tự) thành `cols` cột liền nhau sao cho cột nặng nhất nhẹ nhất.
 * Trả mảng các mảng chỉ số nhóm.
 */
export function partition(weights, cols) {
  const n = weights.length;
  cols = Math.max(1, Math.min(cols, n));
  const pre = [0];
  for (const w of weights) pre.push(pre[pre.length - 1] + w);
  // best[c][i]: chi phí tốt nhất khi chia i nhóm đầu vào c cột
  const best = Array.from({ length: cols + 1 }, () => new Array(n + 1).fill(Infinity));
  const cut = Array.from({ length: cols + 1 }, () => new Array(n + 1).fill(0));
  best[0][0] = 0;
  for (let c = 1; c <= cols; c++) {
    for (let i = c; i <= n; i++) {
      for (let j = c - 1; j < i; j++) {
        const cost = Math.max(best[c - 1][j], pre[i] - pre[j]);
        if (cost < best[c][i]) {
          best[c][i] = cost;
          cut[c][i] = j;
        }
      }
    }
  }
  const out = [];
  for (let c = cols, i = n; c > 0; c--) {
    const j = cut[c][i];
    out.unshift(Array.from({ length: i - j }, (_, t) => j + t));
    i = j;
  }
  return out;
}

/**
 * Các khối của menu theo `group.block` (giữ thứ tự nhóm): [{ n, groups: [chỉ số nhóm] }].
 * Trả null nếu menu không chia khối.
 */
export function menuBlocks(groups) {
  if (!groups.some((g) => g.block != null)) return null;
  const out = [];
  groups.forEach((g, gi) => {
    const n = g.block ?? 1;
    const last = out[out.length - 1];
    if (last && last.n === n) last.groups.push(gi);
    else out.push({ n, groups: [gi] });
  });
  return out;
}

/**
 * Các cách xếp khối vào cột, cách đầu tiên là cách chuẩn (giữ nguyên mỗi ngày):
 * ngang: khối 1 ở cột trái, các khối còn lại xếp chồng ở cột phải; dọc: một cột.
 * Các cách sau chỉ dùng khi cách chuẩn không vừa khung kể cả với chữ nhỏ nhất.
 */
export function blockArrangements(blocks, orientation) {
  if (blocks.length === 1) return [[blocks]];
  const two = [[blocks[0]], blocks.slice(1)];
  if (orientation === "portrait") return [[blocks], two];
  const out = [two];
  if (blocks.length > 2) out.push([[blocks[0]], ...blocks.slice(1).map((b) => [b])]);
  return out;
}

/**
 * Chọn bố cục từ các kết quả đo [{ option, k }] (k < K_MIN nghĩa là không vừa).
 * Ưu tiên bố cục có đúng `preferredCols` cột còn vừa khung, để menu mỗi ngày giữ cùng cấu trúc;
 * nếu không có thì lấy bố cục vừa khung cho chữ to nhất.
 */
export function pickLayout(results, preferredCols) {
  const fitting = results.filter((r) => r.k >= K_MIN);
  const preferred = fitting.filter((r) => r.option.columns.length === preferredCols);
  const pool = preferred.length ? preferred : fitting.length ? fitting : results;
  let best = null;
  // Ưu tiên chữ to; chỉ dùng thêm cột/chia đôi khi chữ to hơn rõ rệt (>3%)
  for (const r of pool) if (!best || r.k > best.k * 1.03) best = r;
  return best;
}

// ---------- Dựng DOM ----------

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function priceBadge(prices, withLabels, cls = "price") {
  const price = el("span", cls);
  prices.forEach((p, i) => {
    if (i) price.appendChild(document.createTextNode(" / "));
    if (withLabels && p.label) price.appendChild(el("span", "pl", p.label));
    price.appendChild(document.createTextNode(formatPrice(p.value)));
  });
  return price;
}

function itemRow(item, withLabels, showPrice = true, forceStack = false) {
  const tags = item.tags ?? [];
  const row = el("div", "row");
  if (tags.includes("het")) row.classList.add("is-out");
  if (tags.includes("dac-biet")) row.classList.add("is-special");

  const txt = el("div", "txt");
  const name = el("div", "name");
  if (tags.includes("moi")) name.appendChild(el("span", "tag new", "Mới"));
  if (tags.includes("het")) name.appendChild(el("span", "tag out", "Hết"));
  name.appendChild(document.createTextNode(item.name));
  txt.appendChild(name);
  row.appendChild(txt);

  if (showPrice && (forceStack ? item.prices.some((p) => (p.label ?? "").trim()) : stackedPrices(item.prices))) {
    row.classList.add("stacked");
    const list = el("div", "plist");
    for (const p of item.prices) {
      const line = el("div", "pline");
      line.appendChild(el("span", "plabel", (p.label ?? "").trim()));
      line.appendChild(el("span", "price", formatPrice(p.value)));
      list.appendChild(line);
    }
    row.appendChild(list);
  } else if (showPrice && item.prices.length) row.appendChild(priceBadge(item.prices, withLabels));
  else if (!showPrice) row.classList.add("no-price");
  return row;
}

/**
 * Kiểu hiển thị của nhóm (`group.display`, do bố cục của quán gán; không có thì tự chọn như trước):
 * - list: mỗi món một dòng kèm giá riêng (cháo cao cấp, món ăn);
 * - grid: món xếp 2 cột, giá chung hiện ở tiêu đề (cháo dinh dưỡng);
 * - names: chỉ tên món, không giá (món đặc biệt);
 * - drink: tên món, rồi mỗi dòng một mức giá “dung tích … giá” (sữa hạt).
 */
// Biểu tượng tô cháo bốc khói cho nhóm nổi bật (SVG tĩnh, khói chuyển động bằng CSS, không có chữ)
const STEAM_BOWL = `<svg class="steam-bowl" viewBox="0 0 64 64" aria-hidden="true">
  <path class="wisp w1" d="M22 26c-4-5 4-8 0-13"/>
  <path class="wisp w2" d="M32 26c-4-5 4-8 0-13"/>
  <path class="wisp w3" d="M42 26c-4-5 4-8 0-13"/>
  <path class="bowl-body" d="M8 32h48c0 12-10 21-24 21S8 44 8 32z"/>
  <path class="bowl-rim" d="M6 32h52"/>
  <path class="bowl-foot" d="M24 55h16"/>
</svg>`;

// Biểu tượng chồi lá cho các nhóm cháo còn lại: tĩnh, nhỏ, màu dịu, kém nổi hơn tô cháo bốc khói
const SPROUT = `<svg class="sprout" viewBox="0 0 64 64" aria-hidden="true">
  <path class="stem" d="M32 56V30"/>
  <path class="leaf" d="M32 34C30 20 20 14 8 14c0 13 10 20 24 20z"/>
  <path class="leaf" d="M32 30c2-12 11-18 24-18 0 12-10 18-24 18z"/>
</svg>`;

function groupBlock(group, { inner2, prevLabels = null, featured = false, plainIcon = false }) {
  const display = group.display ?? null;
  if (display === "grid") inner2 = true;
  else if (display) inner2 = false;
  // Nhóm không tên = món lẻ của khối: không có tiêu đề, nối tiếp ngay dưới nhóm trước
  const loose = group.name == null;
  const sec = el("section", loose ? "group loose" : "group");
  if (display) sec.dataset.display = display;
  const labels = display === "drink" ? null : sharedLabels(group.items);
  // Cả nhóm chung một giá: hiện giá một lần ở tiêu đề, các món không có ô giá để tên món rộng hơn
  const shared = display === "list" || display === "names" || display === "drink" ? null : sharedPrices(group.items);
  if (shared) sec.classList.add("shared");
  // Món lẻ cùng nhãn giá với nhóm ngay trên: không lặp lại hàng nhãn (“Nhỏ / Lớn”)
  // Món giá xếp dọc đã có nhãn trên từng dòng: không cần hàng nhãn ở tiêu đề
  const allStacked = group.items.every((it) => !it.prices.length || stackedPrices(it.prices));
  const showLabels = !shared && !allStacked && labels && !(loose && prevLabels && labels.join("/") === prevLabels.join("/"));

  const head = el("div", loose ? "ghead only-labels" : "ghead");
  if (!loose) {
    const h2 = el("h2", "display");
    if (featured) {
      // Nhóm nổi bật (nhóm đầu của cột cháo): icon tô cháo bốc khói + ánh sáng lướt nhẹ qua tên nhóm
      sec.classList.add("featured");
      h2.insertAdjacentHTML("beforeend", STEAM_BOWL);
      h2.appendChild(el("span", "shine", group.name));
    } else if (plainIcon) {
      h2.insertAdjacentHTML("beforeend", SPROUT);
      h2.appendChild(el("span", "", group.name));
      sec.classList.add("with-icon");
    } else h2.textContent = group.name;
    head.appendChild(h2);
  }
  if (shared) head.appendChild(priceBadge(shared, false, "price gprice")); // giá chung: chỉ số, không nhãn Nhỏ/Lớn
  else if (showLabels) head.appendChild(el("span", "plabels", labels.join(" / ")));
  if (head.childNodes.length) sec.appendChild(head);

  const items = el("div", inner2 ? "items inner2" : "items");
  let list = null;
  for (const item of group.items) {
    const row = itemRow(item, !labels, !shared && display !== "names", display === "drink");
    // Món không giá đứng liền nhau thì gom vào lưới 2 cột cho gọn (nhóm chưa có kiểu hiển thị)
    if (!display && !inner2 && !shared && !item.prices.length) {
      if (!list) items.appendChild((list = el("div", "list")));
      list.appendChild(row);
    } else {
      list = null;
      items.appendChild(row);
    }
  }
  sec.appendChild(items);
  return sec;
}

// ---------- Tuyết trên tên quán ----------
// Bông tuyết 8 cánh rơi chậm qua tên quán; chạm mép trên nét chữ thì đọng lại; tuyết đọng trên một nét
// cao quá ngưỡng thì gom thành cục rơi xuống, mờ dần trước khi ra khỏi khung tên quán (không chạm phần menu).
// Vẽ trên một canvas phủ đúng khung tên quán. Đơn vị theo cỡ chữ tên quán (em) để TV nào cũng cùng tỉ lệ.
const SNOW = {
  flakes: 14, // số bông đang rơi cùng lúc
  fallSec: [7, 11], // thời gian rơi hết chiều cao khung (giây)
  sizeEm: [0.15, 0.22], // đường kính bông
  topEm: 0.45, // khung tuyết nhô lên trên tên quán để bông rơi từ trên xuống
  landEm: 0.045, // mỗi bông đọng làm lớp tuyết cao thêm bao nhiêu
  dropEm: 0.2, // lớp tuyết trên một nét cao hơn mức này thì rơi thành cục
  keep: 0.15, // phần tuyết còn lại trên nét sau khi cục rơi
  gravityEm: 2.5, // gia tốc cục tuyết (em/giây²)
  fps: 30,
};

function brandSnow() {
  const c = document.createElement("canvas");
  c.className = "snow";
  c.setAttribute("aria-hidden", "true");
  // Kích thước 0 cho tới khi tuyết chạy: canvas mặc định 300×150 sẽ làm khung tên quán “tràn” khi đo cỡ chữ
  c.width = 0;
  c.height = 0;
  return c;
}

let snowStop = null;

/** Chạy tuyết trên tên quán vừa vẽ xong; dừng bản trước nếu có. Gỡ sạch khi stop() (đổi design tại chỗ). */
function startBrandSnow(h1) {
  if (snowStop) snowStop();
  snowStop = null;
  const canvas = h1 && h1.querySelector("canvas.snow");
  const text = h1 && h1.firstChild && h1.firstChild.nodeType === 3 ? h1.firstChild.textContent : "";
  if (!canvas || !text || !canvas.getContext) return;
  if (window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  let raf = 0;
  let dead = false;
  const halt = () => {
    dead = true;
    cancelAnimationFrame(raf);
  };
  snowStop = halt;
  life.cleanups.push(halt);
  const cs = getComputedStyle(h1);
  const font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  const ready = document.fonts && document.fonts.load ? document.fonts.load(font, text).catch(() => {}) : Promise.resolve();
  ready.then(() => {
    if (!dead) runSnow(h1, canvas, text, font, cs, (fn) => (raf = requestAnimationFrame(fn)), () => dead);
  });
}

const rand = (a, b) => a + Math.random() * (b - a);

/** Mép trên nét chữ theo từng cột (px trong khung canvas), Infinity nếu cột không có chữ. */
function letterSurface(text, font, W, H, baseline) {
  const m = document.createElement("canvas");
  m.width = W;
  m.height = H;
  const mc = m.getContext("2d", { willReadFrequently: true });
  mc.font = font;
  mc.fillStyle = "#000";
  mc.fillText(text, 0, baseline);
  const data = mc.getImageData(0, 0, W, H).data;
  const surface = new Float32Array(W).fill(Infinity);
  for (let x = 0; x < W; x++) {
    for (let y = 0; y < H; y++) {
      if (data[(y * W + x) * 4 + 3] > 140) {
        surface[x] = y;
        break;
      }
    }
  }
  return surface;
}

/** Sườn nét chữ dốc hơn mức này (độ cao đổi trên mỗi cột, ~50°) thì tuyết không bám. */
const SNOW_MAX_SLOPE = 1.2;

/**
 * Nhóm các cột liền nhau có mép trên gần nhau thành từng “nét” (tuyết đọng và rơi theo từng nét).
 * Cột ở sườn dốc (gần thẳng đứng) không thuộc nét nào: bông rơi qua, không đọng.
 */
function strokeSegments(surface, jump) {
  const n = surface.length;
  const seg = new Int16Array(n).fill(-1);
  const list = [];
  const steep = (x) => {
    const l = x > 0 ? surface[x - 1] : Infinity;
    const r = x < n - 1 ? surface[x + 1] : Infinity;
    if (!Number.isFinite(l) || !Number.isFinite(r)) return true; // mép nét
    return Math.abs(r - l) / 2 > SNOW_MAX_SLOPE;
  };
  for (let x = 0; x < n; x++) {
    if (!Number.isFinite(surface[x]) || steep(x)) continue;
    if (x > 0 && seg[x - 1] >= 0 && Math.abs(surface[x] - surface[x - 1]) <= jump) {
      seg[x] = seg[x - 1];
      list[seg[x]].end = x;
    } else {
      seg[x] = list.length;
      list.push({ start: x, end: x });
    }
  }
  return { seg, list };
}

function drawFlake(ctx, f) {
  const r = f.size / 2;
  ctx.save();
  ctx.translate(f.x, f.y);
  ctx.rotate(f.rot);
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    ctx.moveTo(0, 0);
    ctx.lineTo(ca * r, sa * r);
    // nhánh chữ V ở 55% cánh
    const bx = ca * r * 0.55;
    const by = sa * r * 0.55;
    for (const s of [-1, 1]) {
      const b = a + s * 0.75;
      ctx.moveTo(bx, by);
      ctx.lineTo(bx + Math.cos(b) * r * 0.32, by + Math.sin(b) * r * 0.32);
    }
  }
  ctx.lineCap = "round";
  ctx.strokeStyle = "rgba(80,110,140,.55)"; // viền xanh xám: thấy được trên nền kem
  ctx.lineWidth = Math.max(1.2, f.size * 0.17);
  ctx.stroke();
  ctx.strokeStyle = "#fff";
  ctx.lineWidth = Math.max(0.6, f.size * 0.08);
  ctx.stroke();
  ctx.restore();
}

function drawClump(ctx, c) {
  ctx.save();
  ctx.globalAlpha = c.alpha;
  ctx.translate(c.x, c.y);
  ctx.rotate(c.rot);
  ctx.beginPath();
  for (const [dx, dy, rr] of c.parts) ctx.moveTo(dx * c.r + rr * c.r, dy * c.r), ctx.arc(dx * c.r, dy * c.r, rr * c.r, 0, Math.PI * 2);
  ctx.fillStyle = "#fff";
  ctx.strokeStyle = "rgba(80,110,140,.5)";
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fill();
  ctx.restore();
}

// ---------- Ông già Noel nghịch ngợm quanh tên quán ----------
// Cây thông và hộp quà (tĩnh khi ông không đụng tới) ở khoảng trống bên phải tên quán. Ông già Noel trốn sau các chữ
// kiểu trốn vụng: ngồi thụp sau một chữ cao, lâu lâu nghiêng người ló ra; chữ chỉ che được phần nét nên vẫn lộ người.
// Giữa các lần trốn, ông làm một trong các trò (chọn ngẫu nhiên, không lặp liền một trò):
//   - lén đi sau các chữ sang nấp ở chữ khác;
//   - đi trên đầu chữ, đá tuyết đọng rơi xuống, dừng lại vẫy tay;
//   - hú hòa: đi sau các chữ, núp sau một chữ hoa, thụp xuống mất hút rồi bật lên vẫy tay;
//   - vác hộp quà trên vai, đi trên đầu chữ qua lại;
//   - mở hộp quà: nắp bật ra, sao lấp lánh bay lên, ông nhảy lên mừng.
// Đi sau chữ: vẽ lại tên quán đè lên ông (chỉ trong khung quanh ông). Thụp xuống thì bị cắt ở mép dưới khung tên quán,
// không chạm dòng tiêu đề menu bên dưới.
const SANTA = {
  heightEm: [0.6, 0.95], // chiều cao (theo cỡ chữ tên quán), tùy chỗ trống phía trên chữ
  speedEm: 0.5, // tốc độ đi (em/giây)
  hideSec: [6, 12], // nấp sau một chữ bao lâu giữa hai trò
  treeMinEm: 0.9, // khoảng trống hẹp hơn mức này thì không vẽ cây
  knockEm: 0.07, // đi trên chữ gặp tuyết đọng dày hơn mức này thì đá rơi xuống
  plans: { sneak: 3, top: 3, boo: 3, carry: 3, gift: 2 }, // tần suất mỗi trò
};

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function blob(ctx, color, parts) {
  ctx.fillStyle = color;
  ctx.beginPath();
  for (const [x, y, rx, ry = rx] of parts) {
    ctx.moveTo(x + rx, y);
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  }
  ctx.fill();
}

function star(ctx, x, y, r, color, points = 5) {
  ctx.fillStyle = color;
  ctx.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / points;
    const rr = i % 2 ? r * 0.45 : r;
    ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  ctx.closePath();
  ctx.fill();
}

/**
 * Ông già Noel cao `u`, chân tại (x, y), quay mặt theo `dir` (1 phải, -1 trái).
 * `arm`: "down" | "wave" | "up" (mừng) | "carry" (vác hộp quà trên vai).
 */
function drawSanta(ctx, { x, y, u, dir, step, walking, arm, wave, halo }) {
  const RED = "#C62828";
  const DARK = "#2B1B17";
  const WHITE = "#FFFFFF";
  const EDGE = "rgba(70,40,30,.55)";
  ctx.save();
  if (halo) {
    // viền sáng mờ: tách ông khỏi chữ đỏ phía sau
    ctx.shadowColor = "rgba(255,250,240,.95)";
    ctx.shadowBlur = Math.max(2, u * 0.08);
  }
  ctx.translate(x, y);
  ctx.scale(dir, 1);
  ctx.lineJoin = "round";
  ctx.lineWidth = Math.max(1, u * 0.018);
  ctx.strokeStyle = EDGE;
  // ủng: bước chân so le khi đi
  const l = walking ? Math.sin(step) * 0.07 * u : 0;
  ctx.fillStyle = DARK;
  roundRect(ctx, -0.17 * u + l, -0.1 * u, 0.15 * u, 0.1 * u, 0.03 * u);
  ctx.fill();
  roundRect(ctx, 0.03 * u - l, -0.1 * u, 0.15 * u, 0.1 * u, 0.03 * u);
  ctx.fill();
  ctx.translate(0, walking ? -Math.abs(Math.sin(step)) * 0.03 * u : 0);
  if (arm === "carry") {
    // hộp quà xanh nơ đỏ vác trên vai, sau lưng (vẽ trước để thân và đầu che một phần)
    ctx.save();
    ctx.translate(-0.14 * u, -0.66 * u);
    ctx.rotate(-0.2);
    const b = 0.34 * u;
    ctx.fillStyle = "#2E7D32";
    ctx.fillRect(-b / 2, -b / 2, b, b);
    ctx.strokeRect(-b / 2, -b / 2, b, b);
    ctx.fillStyle = "#D32F2F";
    ctx.fillRect(-b * 0.08, -b / 2, b * 0.16, b);
    ctx.fillRect(-b / 2, -b * 0.08, b, b * 0.16);
    blob(ctx, "#D32F2F", [
      [-b * 0.13, -b * 0.58, b * 0.14, b * 0.08],
      [b * 0.13, -b * 0.58, b * 0.14, b * 0.08],
    ]);
    ctx.restore();
  }
  // áo đỏ, viền lông trắng, thắt lưng
  ctx.beginPath();
  ctx.ellipse(0, -0.3 * u, 0.22 * u, 0.2 * u, 0, 0, Math.PI * 2);
  ctx.fillStyle = RED;
  ctx.fill();
  ctx.stroke();
  blob(ctx, WHITE, [[0, -0.12 * u, 0.22 * u, 0.045 * u]]);
  ctx.fillStyle = DARK;
  ctx.fillRect(-0.21 * u, -0.27 * u, 0.42 * u, 0.05 * u);
  ctx.fillStyle = "#E0A100";
  ctx.fillRect(-0.04 * u, -0.28 * u, 0.08 * u, 0.07 * u);
  // tay
  const angle = { down: 0.45, wave: -2.3 + Math.sin(wave) * 0.45, up: -2.75 + Math.sin(wave) * 0.15, carry: 2.36 }[arm] ?? 0.45;
  ctx.save();
  ctx.translate(0.15 * u, -0.38 * u);
  ctx.rotate(angle);
  ctx.fillStyle = RED;
  roundRect(ctx, -0.04 * u, 0, 0.08 * u, 0.18 * u, 0.04 * u);
  ctx.fill();
  ctx.stroke();
  blob(ctx, DARK, [[0, 0.19 * u, 0.045 * u]]);
  ctx.restore();
  // mặt, râu trắng (viền mờ để thấy trên nền kem), mũi, mắt
  blob(ctx, "#F3C6A5", [[0.02 * u, -0.6 * u, 0.12 * u]]);
  ctx.save();
  ctx.shadowColor = "rgba(80,110,140,.6)";
  ctx.shadowBlur = Math.max(1, 0.03 * u);
  blob(ctx, WHITE, [
    [-0.06 * u, -0.5 * u, 0.08 * u],
    [0.03 * u, -0.47 * u, 0.09 * u],
    [0.11 * u, -0.51 * u, 0.065 * u],
    [0.02 * u, -0.41 * u, 0.065 * u],
  ]);
  ctx.restore();
  blob(ctx, WHITE, [[0.08 * u, -0.555 * u, 0.06 * u, 0.028 * u]]);
  blob(ctx, "#E8907A", [[0.13 * u, -0.585 * u, 0.026 * u]]);
  blob(ctx, DARK, [[0.075 * u, -0.635 * u, 0.019 * u]]);
  // mũ đỏ rủ ra sau, quả bông trắng, vành lông
  ctx.fillStyle = RED;
  ctx.beginPath();
  ctx.moveTo(-0.13 * u, -0.67 * u);
  ctx.quadraticCurveTo(-0.08 * u, -0.95 * u, -0.27 * u, -0.86 * u);
  ctx.quadraticCurveTo(0.05 * u, -0.98 * u, 0.15 * u, -0.67 * u);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  blob(ctx, WHITE, [[-0.27 * u, -0.86 * u, 0.05 * u]]);
  ctx.fillStyle = WHITE;
  roundRect(ctx, -0.15 * u, -0.72 * u, 0.32 * u, 0.075 * u, 0.035 * u);
  ctx.fill();
  ctx.restore();
}

/** Cây thông phủ tuyết, sao vàng, quả châu (tĩnh). Gốc tại (cx, base), cao h, rộng w. */
function drawTree(ctx, { cx, base, h, w }) {
  ctx.fillStyle = "#6B4226";
  ctx.fillRect(cx - w * 0.06, base - h * 0.12, w * 0.12, h * 0.12);
  const tiers = [
    [0.58, 0.1, 0.5],
    [0.75, 0.32, 0.4],
    [0.9, 0.53, 0.29],
  ];
  for (const [ap, bt, hw] of tiers) {
    const ay = base - h * ap;
    const by = base - h * bt;
    ctx.fillStyle = "#1F6B3A";
    ctx.beginPath();
    ctx.moveTo(cx, ay);
    ctx.lineTo(cx + w * hw, by);
    ctx.lineTo(cx - w * hw, by);
    ctx.closePath();
    ctx.fill();
    const sn = [];
    for (let i = -2; i <= 2; i++) sn.push([cx + i * w * hw * 0.42, by - h * 0.015, w * hw * 0.24, h * 0.03]);
    blob(ctx, "#FFFFFF", sn);
  }
  const balls = [
    [-0.22, 0.2, "#C62828"],
    [0.2, 0.24, "#E0A100"],
    [0.02, 0.4, "#2E6FB7"],
    [-0.13, 0.55, "#E0A100"],
    [0.12, 0.6, "#C62828"],
    [-0.04, 0.73, "#C62828"],
  ];
  for (const [bx, by, c] of balls) blob(ctx, c, [[cx + bx * w, base - by * h, Math.max(1.2, h * 0.035)]]);
  star(ctx, cx, base - h * 0.93, h * 0.075, "#E8B52A");
}

/** Hộp quà đỏ nơ vàng, đáy tại (x, base), cạnh s; `lid` 0 (đóng) → 1 (mở), `sparkles` bay lên khi mở. */
function drawGift(ctx, { x, base, s, lid, sparkles }) {
  ctx.fillStyle = "#B71C1C";
  ctx.fillRect(x, base - s, s, s);
  ctx.fillStyle = "#E0A100";
  ctx.fillRect(x + s * 0.42, base - s, s * 0.16, s);
  if (lid > 0) {
    ctx.fillStyle = "#5A0E0E"; // lòng hộp
    ctx.fillRect(x + s * 0.04, base - s, s * 0.92, s * 0.08);
  }
  // nắp: bản lề ở góc trên bên phải, mở thì xoay lên
  ctx.save();
  ctx.translate(x + s * 1.04, base - s);
  ctx.rotate(-lid * 1.15);
  ctx.fillStyle = "#C62828";
  ctx.fillRect(-s * 1.08, -s * 0.2, s * 1.08, s * 0.2);
  ctx.fillStyle = "#E0A100";
  ctx.fillRect(-s * 0.62, -s * 0.2, s * 0.16, s * 0.2);
  blob(ctx, "#E0A100", [
    [-s * 0.68, -s * 0.27, s * 0.14, s * 0.08],
    [-s * 0.4, -s * 0.27, s * 0.14, s * 0.08],
  ]);
  ctx.restore();
  for (const p of sparkles) {
    ctx.globalAlpha = Math.max(0, p.a);
    star(ctx, p.x, p.y, p.r, p.c, 4);
  }
  ctx.globalAlpha = 1;
}

const ease = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

function makeScene({ W, H, fs, surface, pile, baseline, knock, behindText }) {
  let textRight = 0;
  let highest = Infinity;
  for (let x = 0; x < W; x++) {
    if (Number.isFinite(surface[x])) {
      textRight = x + 1;
      highest = Math.min(highest, surface[x]);
    }
  }
  if (!textRight) return { update() {}, drawBack() {}, drawFront() {} };
  // Cỡ ông: to nhất mà khi đứng trên chữ cao nhất vẫn không ra khỏi mép trên
  const u = Math.min(SANTA.heightEm[1] * fs, Math.max(SANTA.heightEm[0] * fs, (highest - fs * 0.15) / 0.98));
  const feet = baseline + fs * 0.04;

  // Cây thông và hộp quà ở khoảng trống bên phải
  const x0 = textRight + fs * 0.2;
  const x1 = W - fs * 0.05;
  let tree = null;
  let gift = null;
  if (x1 - x0 >= SANTA.treeMinEm * fs) {
    const base = baseline + fs * 0.1;
    const h = Math.min(base - fs * 0.18, (x1 - x0) * 1.6);
    const w = Math.min(x1 - x0, h * 0.72);
    tree = { cx: x1 - w / 2, base, h, w };
    const gs = Math.min(fs * 0.4, h * 0.3);
    const gx = x1 - x0 - w >= gs * 0.6 ? tree.cx - w * 0.5 - gs * 0.55 : tree.cx + w * 0.08;
    gift = { x: gx, base, s: gs, lid: 0, sparkles: [] };
  }
  const behindTree = (x) => tree && Math.abs(x - tree.cx) < tree.w * 0.42;

  // Chữ cao (chữ hoa, chữ có nét lên) để núp sau
  const tall = [];
  for (let x = 0, start = -1; x <= textRight; x++) {
    const hi = x < textRight && surface[x] < baseline - fs * 0.62;
    if (hi && start < 0) start = x;
    if (!hi && start >= 0) {
      if (x - start >= 3) tall.push((start + x) / 2);
      start = -1;
    }
  }
  // Chỗ nấp: sau một chữ cao (không có chữ cao thì sau cây, hoặc ra ngoài mép phải)
  const hideSpot = () => (tall.length ? pick(tall) : tree ? tree.cx : W + u);
  const anyX = () => rand(u * 0.4, Math.max(u * 0.5, textRight - u * 0.4));
  const pick = (a) => a[Math.floor(Math.random() * a.length)];

  /** Mặt đất khi đi trên chữ: đỉnh cao nhất (chữ + tuyết) trong tầm chân; ngoài chữ thì là chân chữ. */
  const topGround = (x) => {
    let g = Infinity;
    const half = x < textRight ? Math.max(u * 0.22, fs * 0.35) : u * 0.22;
    for (let c = Math.max(0, Math.floor(x - half)); c <= Math.min(W - 1, Math.ceil(x + half)); c++) {
      if (Number.isFinite(surface[c])) g = Math.min(g, surface[c] - pile[c]);
    }
    return Number.isFinite(g) ? Math.max(g, u * 0.98) : feet;
  };

  // Kịch bản từng trò: danh sách bước. Xong trò nào ông cũng đi sau các chữ về nấp ở một chữ cao.
  const plans = {
    sneak: () =>
      tall.length > 1 && [
        { go: pick(tall), layer: "back", speed: 0.45, arm: "down" },
        { wait: rand(0.6, 1.2) },
      ],
    top: () => [
      { go: anyX(), layer: "top" },
      { wait: rand(1.5, 2.5), arm: "wave" },
      { go: anyX(), layer: "top" },
      { wait: rand(0.8, 1.5) },
    ],
    boo: () =>
      tall.length && [
        { go: pick(tall), layer: "back" },
        { boo: 4.2 },
        { go: pick(tall), layer: "back" },
        { boo: 4.2 },
      ],
    carry: () => {
      // vác quà đi trên đầu chữ, từ đầu này sang đầu kia rồi quay lại
      const left = rand(0.08, 0.3) * textRight;
      const right = rand(0.7, 0.92) * textRight;
      const [a, b] = Math.random() < 0.5 ? [left, right] : [right, left];
      return [
        { go: a, layer: "top", arm: "carry" },
        { go: b, layer: "top", arm: "carry", speed: 0.8 },
        { wait: rand(0.6, 1.2), arm: "carry" },
        { go: a, layer: "top", arm: "carry", speed: 0.8 },
      ];
    },
    gift: () =>
      gift && [
        { go: gift.x - u * 0.28, layer: "front" },
        { open: 4.8 },
      ],
  };
  let lastPlan = "";
  const nextPlan = () => {
    const names = Object.keys(plans).filter((n) => n !== lastPlan);
    for (let tries = 0; tries < 10; tries++) {
      let r = Math.random() * names.reduce((s, n) => s + SANTA.plans[n], 0);
      const name = names.find((n) => (r -= SANTA.plans[n]) < 0) ?? names[0];
      const steps = plans[name]();
      if (steps) {
        lastPlan = name;
        return [...steps, ...hideSteps()];
      }
    }
    return hideSteps();
  };
  /** Về nấp: đi sau các chữ tới một chữ cao rồi ngồi nấp (không có chữ cao thì trốn hẳn sau cây). */
  const hideSteps = () => {
    const x = hideSpot();
    return tall.length ? [{ go: x, layer: "back" }, { hide: rand(...SANTA.hideSec), x }] : [{ go: x, layer: "base" }, { hide: rand(...SANTA.hideSec), x, gone: true }];
  };

  const start = hideSpot();
  const st = { x: start, y: feet, dx: 0, dy: 0, dir: -1, step: 0, wave: 0, layer: "back", arm: "down", walking: false, visible: true, queue: [{ hide: rand(3, 6), x: start, gone: !tall.length }], cur: null, t: 0, knockT: 0, side: 1 };

  const begin = (s) => {
    st.cur = s;
    st.t = 0;
    st.arm = s.arm ?? "down";
    if (s.layer) st.layer = s.layer;
    st.visible = !s.gone;
    if (s.hide != null) {
      st.x = s.x;
      if (!s.gone) st.layer = "back";
    }
  };

  const update = (dt) => {
    if (!st.cur) begin(st.queue.length ? st.queue.shift() : (st.queue = nextPlan()).shift());
    const s = st.cur;
    st.t += dt;
    st.wave += dt * 6;
    st.walking = false;
    st.dx = 0;
    st.dy = 0;
    let done = false;
    if (s.go != null) {
      const d = s.go - st.x;
      st.dir = s.face ?? (d < 0 ? -1 : 1);
      const v = SANTA.speedEm * fs * (s.speed ?? 1) * dt;
      st.walking = true;
      st.step += dt * 10;
      if (Math.abs(d) <= v) {
        st.x = s.go;
        done = true;
      } else st.x += Math.sign(d) * v;
    } else if (s.wait != null) done = st.t >= s.wait;
    else if (s.hide != null) {
      // Nấp sau chữ: ngồi thụp, lâu lâu nghiêng người ló ra một bên nhìn, rồi thụt vào; lần sau ló bên kia
      const c = st.t % 3.2;
      if (c < dt) st.side = -st.side;
      const out = c < 1.4 ? 0 : c < 1.8 ? ease((c - 1.4) / 0.4) : c < 2.8 ? 1 : 1 - ease((c - 2.8) / 0.4);
      st.dir = st.side;
      st.dx = st.side * out * u * 0.3;
      st.dy = u * (0.22 - out * 0.12);
      done = st.t >= s.hide;
    } else if (s.boo != null) {
      // hú hòa: thụp xuống sau chữ (vẫn lộ chóp mũ), chờ, bật lên cao, vẫy tay
      const t = st.t;
      const low = u * 0.72; // thụp xuống nhưng vẫn lộ chóp mũ
      if (t < 0.7) st.dy = ease(t / 0.7) * low;
      else if (t < 1.9) st.dy = low;
      else if (t < 2.25) st.dy = low - ease((t - 1.9) / 0.35) * (low + u * 0.25);
      else if (t < 2.6) st.dy = -u * 0.25 + ease((t - 2.25) / 0.35) * u * 0.25;
      if (t >= 2.25) st.arm = "wave";
      done = t >= s.boo;
    } else if (s.open != null) {
      // mở quà: nắp bật, sao bay lên, nhảy mừng, đóng nắp
      const t = st.t;
      st.dir = 1;
      gift.lid = t < 0.4 ? 0 : t < 1 ? ease((t - 0.4) / 0.6) : t < 3.9 ? 1 : 1 - ease((t - 3.9) / 0.6);
      if (t >= 1 && t - dt < 1) {
        const cs = ["#E8B52A", "#FFFFFF", "#E8B52A", "#C62828", "#2E6FB7", "#E8B52A"];
        for (let i = 0; i < 6; i++) {
          gift.sparkles.push({ x: gift.x + gift.s * rand(0.2, 0.8), y: gift.base - gift.s, vx: rand(-0.3, 0.3) * fs, vy: -rand(0.5, 0.9) * fs, r: rand(0.05, 0.09) * fs, a: 1, c: cs[i] });
        }
      }
      if (t >= 1.1 && t < 2.8) {
        st.arm = "up";
        st.dy = -Math.abs(Math.sin((t - 1.1) * 5.5)) * u * 0.18;
      }
      done = t >= s.open;
    }
    if (done) st.cur = null;

    if (gift) {
      for (const p of gift.sparkles) {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.a -= dt * 0.7;
      }
      gift.sparkles = gift.sparkles.filter((p) => p.a > 0);
    }
    // Mặt đất: trên chữ hoặc chân chữ; lên xuống mượt (bước lên đầu chữ, nhảy xuống)
    const g = st.layer === "top" ? topGround(st.x) : feet;
    st.y += (g - st.y) * Math.min(1, dt * 10);
    // Nghịch: đi trên chữ thì đá tuyết đọng rơi xuống
    st.knockT -= dt;
    if (st.layer === "top" && st.walking && st.knockT <= 0) {
      const c = Math.round(st.x + st.dir * u * 0.2);
      if (c >= 0 && c < W && pile[c] > SANTA.knockEm * fs) {
        knock(c, u * 0.35);
        st.knockT = 0.6;
      }
    }
  };

  const santa = (ctx, halo) =>
    drawSanta(ctx, { x: st.x + st.dx, y: st.y + st.dy, u, dir: st.dir, step: st.step, walking: st.walking, arm: st.arm, wave: st.wave, halo });
  // Lớp sau: sau cây (lúc ở gần cây) hoặc sau chữ (vẽ lại chữ đè lên ông)
  const inBack = () => st.visible && (behindTree(st.x) || st.layer === "back");

  return {
    update,
    drawBack(ctx) {
      if (!inBack()) return;
      // Sau chữ hoặc sau cây: phần dưới chân chữ bị che (thụp xuống là biến mất sau chữ, không lún qua)
      const draw = (c) => {
        c.save();
        c.beginPath();
        c.rect(0, 0, W, feet + 1);
        c.clip();
        santa(c, false);
        c.restore();
      };
      // Sau chữ: khoét phần ông trùng với nét chữ (chữ thật trên trang giữ nguyên, không vẽ lại)
      if (st.layer === "back") behindText(ctx, draw);
      else draw(ctx);
    },
    drawFront(ctx) {
      if (tree) drawTree(ctx, tree);
      if (gift) drawGift(ctx, gift);
      if (st.visible && !inBack()) santa(ctx, true);
    },
  };
}

function runSnow(h1, canvas, text, font, cs, frame, isDead) {
  const fs = parseFloat(cs.fontSize);
  // Khung tuyết nhô lên trên tên quán tới mép trên khung menu (chỗ cho ông già Noel đứng trên đầu chữ)
  const top = Math.round(Math.max(fs * SNOW.topEm, h1.offsetTop));
  // Khoảng trống bên phải tên quán (cùng dòng, tới lề phải): chỗ cho cây thông. Tiêu đề menu cùng dòng thì không có.
  const head = h1.parentElement;
  const title = head.querySelector("p");
  const titleBelow = !title || title.offsetTop >= h1.offsetTop + h1.offsetHeight - 2;
  const padR = parseFloat(getComputedStyle(head).paddingRight) || 0;
  const free = titleBelow ? Math.max(0, head.offsetLeft + head.clientWidth - padR - (h1.offsetLeft + h1.offsetWidth)) : 0;
  // Ít nhất rộng hơn khung chữ một chút: đuôi chữ viết tay (ví dụ chữ s cuối) thường nhô ra ngoài khung
  const W = Math.max(1, Math.floor(h1.clientWidth + Math.max(fs * 0.15, free)));
  const H = Math.max(1, Math.ceil(h1.clientHeight) + top);
  canvas.style.top = `${-top}px`;
  canvas.style.width = `${W}px`;
  canvas.style.height = `${H}px`;
  const ctx = canvas.getContext("2d");

  // Mép trên nét chữ: vẽ lại tên quán bằng đúng font lên canvas ẩn. Tên xuống dòng thì không đọng (chỉ rơi qua).
  const range = document.createRange();
  range.selectNodeContents(h1.firstChild);
  const oneLine = range.getClientRects().length <= 1;
  // Đo đường chân chữ thật trên trang (phần tử rỗng canh theo baseline), không đoán từ thông số font
  const probe = document.createElement("span");
  probe.style.cssText = "display:inline-block;width:0;height:0;vertical-align:baseline";
  h1.insertBefore(probe, canvas);
  const baseline = top + probe.offsetTop;
  probe.remove();
  const surface = oneLine ? letterSurface(text, font, W, H, baseline) : new Float32Array(W).fill(Infinity);
  const { seg, list } = strokeSegments(surface, fs * 0.08);
  const pile = new Float32Array(W);
  const tmp = new Float32Array(W);

  const spawn = (f, anywhere) => {
    f.size = rand(SNOW.sizeEm[0], SNOW.sizeEm[1]) * fs;
    f.x0 = rand(0, W);
    f.y = anywhere ? rand(-f.size, H) : -f.size;
    f.v = H / rand(SNOW.fallSec[0], SNOW.fallSec[1]);
    f.sway = rand(0.05, 0.14) * fs;
    f.w = rand(0.5, 1.1);
    f.ph = rand(0, Math.PI * 2);
    f.rot = rand(0, Math.PI);
    f.vr = rand(-0.5, 0.5);
    f.x = f.x0;
    return f;
  };
  const flakes = Array.from({ length: SNOW.flakes }, () => spawn({}, true));
  const clumps = [];

  const land = (x, size) => {
    const cx = Math.round(x);
    const s = seg[cx];
    const r = Math.max(2, size * 0.9);
    for (let c = Math.max(0, Math.floor(cx - r)); c <= Math.min(W - 1, Math.ceil(cx + r)); c++) {
      if (seg[c] !== s) continue;
      const d = (c - cx) / r;
      pile[c] += SNOW.landEm * fs * (1 - d * d);
    }
    const sg = list[s];
    let max = 0;
    let vol = 0;
    let wx = 0;
    for (let c = sg.start; c <= sg.end; c++) {
      max = Math.max(max, pile[c]);
      vol += pile[c];
      wx += pile[c] * c;
    }
    if (max < SNOW.dropEm * fs || vol <= 0) return;
    // Đủ nhiều: gom thành cục rơi xuống
    const gx = wx / vol;
    spawnClump(gx, vol * (1 - SNOW.keep));
    for (let c = sg.start; c <= sg.end; c++) pile[c] *= SNOW.keep;
  };

  /** Cục tuyết rơi từ mặt lớp tuyết tại cột gx, thể tích `fall`. */
  function spawnClump(gx, fall) {
    const gc = Math.max(0, Math.min(W - 1, Math.round(gx)));
    const cr = Math.min(fs * 0.22, Math.max(fs * 0.08, Math.sqrt(fall / Math.PI)));
    clumps.push({
      x: gx,
      y: surface[gc] - pile[gc] + cr * 0.6,
      r: cr,
      vy: 0,
      vx: rand(-0.15, 0.15) * fs,
      rot: rand(0, Math.PI),
      vr: rand(-1.5, 1.5),
      alpha: 1,
      parts: [
        [0, 0, 0.75],
        [rand(-0.5, -0.3), rand(-0.3, 0.2), rand(0.4, 0.55)],
        [rand(0.3, 0.5), rand(-0.3, 0.2), rand(0.4, 0.55)],
        [rand(-0.2, 0.2), rand(-0.6, -0.4), rand(0.35, 0.5)],
      ],
    });
  }

  /** Ông già Noel đá tuyết: tuyết đọng quanh cột cx rơi xuống thành cục. */
  const knock = (cx, half) => {
    let vol = 0;
    let wx = 0;
    for (let c = Math.max(0, Math.floor(cx - half)); c <= Math.min(W - 1, Math.ceil(cx + half)); c++) {
      const v = pile[c] * 0.85;
      vol += v;
      wx += v * c;
      pile[c] -= v;
    }
    if (vol > 0) spawnClump(wx / vol, vol);
  };

  // Ông già Noel đi sau chữ: vẽ ông lên lớp riêng, khoét bỏ phần trùng nét chữ (nới thêm một khe màu nền để
  // chữ đỏ và áo đỏ không dính vào nhau), rồi đặt lớp lên. Không vẽ lại chữ nên chữ thật không bị đổi chút nào.
  let layer = null;
  const behindText = (c2, draw) => {
    if (!layer || layer.k !== k) {
      const lc = document.createElement("canvas");
      lc.width = Math.ceil(W * k);
      lc.height = Math.ceil(H * k);
      layer = { lc, lx: lc.getContext("2d"), k };
    }
    const { lc, lx } = layer;
    lx.setTransform(1, 0, 0, 1, 0, 0);
    lx.clearRect(0, 0, lc.width, lc.height);
    lx.setTransform(k, 0, 0, k, 0, 0);
    draw(lx);
    lx.globalCompositeOperation = "destination-out";
    lx.font = font;
    lx.lineJoin = "round";
    lx.lineWidth = fs * 0.07;
    lx.strokeText(text, 0, baseline);
    lx.fillText(text, 0, baseline);
    lx.globalCompositeOperation = "source-over";
    // Đặt lớp đúng từng điểm ảnh (không co giãn, tránh nhòe)
    c2.save();
    c2.setTransform(1, 0, 0, 1, 0, 0);
    c2.drawImage(lc, 0, 0);
    c2.restore();
  };

  const scene = makeScene({ W, H, fs, surface, pile, baseline, knock, behindText });

  // Lớp tuyết tự dàn đều theo nét (không thành cột nhọn)
  const settle = () => {
    for (let c = 0; c < W; c++) {
      const s = seg[c];
      if (s < 0) continue;
      const l = c > 0 && seg[c - 1] === s ? pile[c - 1] : pile[c];
      const r = c < W - 1 && seg[c + 1] === s ? pile[c + 1] : pile[c];
      tmp[c] = pile[c] + 0.12 * (l + r - 2 * pile[c]);
    }
    for (let c = 0; c < W; c++) if (seg[c] >= 0) pile[c] = tmp[c];
    // Góc nghỉ: lớp tuyết thấp dần về hai đầu nét (mũ tuyết tròn, không thành khối vuông)
    for (const sg of list) {
      for (let c = sg.start; c <= sg.end; c++) {
        const edge = Math.min(c - sg.start, sg.end - c) + 1;
        if (pile[c] > edge * 0.7) pile[c] = edge * 0.7;
      }
    }
  };

  const drawPile = () => {
    const min = 0.4;
    ctx.fillStyle = "#fff";
    ctx.strokeStyle = "rgba(80,110,140,.45)";
    ctx.lineWidth = 1;
    let c = 0;
    while (c < W) {
      if (seg[c] < 0 || pile[c] < min) {
        c++;
        continue;
      }
      const s = seg[c];
      const a = c;
      while (c < W && seg[c] === s && pile[c] >= min) c++;
      const b = c - 1;
      // Đáy lớp tuyết đi đúng theo mép trên nét chữ (không nối thẳng hai đầu: nét cong sẽ bị tô lấn vào chữ)
      ctx.beginPath();
      for (let x = a; x <= b; x++) ctx.lineTo(x + 0.5, surface[x] - pile[x]);
      for (let x = b; x >= a; x--) ctx.lineTo(x + 0.5, surface[x] + 0.5);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      for (let x = a; x <= b; x++) (x === a ? ctx.moveTo : ctx.lineTo).call(ctx, x + 0.5, surface[x] - pile[x]);
      ctx.stroke();
    }
  };

  let k = 0;
  let lastScale = 0;
  let last = 0;
  let t = 0;
  const resize = () => {
    // Khung bị co giãn (transform: scale) và có thể xoay: lấy tỉ lệ thật để canvas không bị nhòe
    const r = h1.getBoundingClientRect();
    const s = Math.max(r.width, r.height) / Math.max(h1.offsetWidth, h1.offsetHeight, 1);
    if (Math.abs(s - lastScale) < 0.01) return;
    lastScale = s;
    k = Math.min(3, Math.max(1, s * (window.devicePixelRatio || 1)));
    canvas.width = Math.ceil(W * k);
    canvas.height = Math.ceil(H * k);
  };
  let sinceResize = 0;

  const step = (now) => {
    if (isDead()) return;
    frame(step);
    if (now - last < 1000 / SNOW.fps - 2) return;
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
    last = now;
    t += dt;
    sinceResize += dt;
    if (!k || sinceResize > 2) {
      sinceResize = 0;
      resize();
    }

    for (const f of flakes) {
      f.y += f.v * dt;
      f.rot += f.vr * dt;
      f.x = f.x0 + Math.sin(f.ph + t * f.w) * f.sway;
      const cx = Math.round(f.x);
      if (cx >= 0 && cx < W && seg[cx] >= 0 && f.y + f.size * 0.3 >= surface[cx] - pile[cx]) {
        land(f.x, f.size);
        spawn(f, false);
      } else if (f.y - f.size > H || f.x < -f.size || f.x > W + f.size) spawn(f, false);
    }
    settle();
    for (let i = clumps.length - 1; i >= 0; i--) {
      const c = clumps[i];
      c.vy += SNOW.gravityEm * fs * dt;
      c.y += c.vy * dt;
      c.x += c.vx * dt;
      c.rot += c.vr * dt;
      // mờ dần ở 40% cuối quãng rơi, hết hẳn trước mép dưới khung tên quán
      c.alpha = Math.max(0, Math.min(1, (H - c.r - c.y) / (H * 0.4)));
      if (c.alpha <= 0) clumps.splice(i, 1);
    }

    // Xóa toàn bộ theo điểm ảnh thật (canvas làm tròn lên, xóa theo đơn vị khung sẽ sót vệt ở mép)
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(k, 0, 0, k, 0, 0);
    scene.update(dt);
    scene.drawBack(ctx); // ông già Noel khi ở sau cây hoặc sau chữ
    drawPile();
    scene.drawFront(ctx); // cây thông, hộp quà, ông già Noel khi ở trước
    for (const c of clumps) drawClump(ctx, c);
    for (const f of flakes) drawFlake(ctx, f);
  };
  frame(step);
}

function buildBoard(board, shop, menu, option) {
  board.replaceChildren();
  board.style.gridTemplateRows = "";

  // Đầu trang tối giản (tên quán + tiêu đề menu), không hiện SĐT/địa chỉ để dành chỗ cho món.
  // Nhiều cột: nằm đầu cột cuối, để cột cháo cao hết màn hình.
  const top = el("header", "top");
  const brand = el("h1", "brand", shop.name);
  brand.appendChild(brandSnow());
  top.appendChild(brand);
  top.appendChild(el("p", "", menu.title));

  // option.columns: mỗi cột là danh sách khối, mỗi khối { n, groups }.
  // Cột đầu là “tô cháo” nền đậm chứa thẳng các nhóm; ở các cột khác mỗi khối là một thẻ sáng.
  const grid = el("section", "grid");
  grid.style.setProperty("--cols", String(option.columns.length));
  const rest = option.columns.length - 1;
  grid.style.gridTemplateColumns = rest ? `minmax(0,${BOWL_FR}fr) repeat(${rest}, minmax(0,1fr))` : "minmax(0,1fr)";
  let lastCol = null;
  option.columns.forEach((blocks, c) => {
    const bowl = c === 0;
    const col = el("div", bowl ? "col bowl" : "col");
    if (bowl && blocks.length === 1 && blocks[0].n != null) col.dataset.block = String(blocks[0].n);
    for (const b of blocks) {
      let host = col;
      if (!bowl) {
        host = el("div", "panel");
        if (b.n != null) host.dataset.block = String(b.n);
        // Khối chỉ có món lẻ (không có tiêu đề nhóm): không cần thẻ nền
        if (b.groups.every((gi) => menu.groups[gi].name == null)) host.classList.add("only-loose");
        col.appendChild(host);
      }
      let prevLabels = null;
      for (const gi of b.groups) {
        const g = menu.groups[gi];
        // Nhóm có tên đầu tiên của cột cháo là nhóm nổi bật
        const featured = bowl && g.name != null && !col.querySelector(".group:not(.loose)");
        // Các nhóm có tên khác của cột cháo: icon tĩnh, nhẹ hơn
        const plainIcon = bowl && g.name != null && !featured;
        host.appendChild(groupBlock(g, { inner2: option.inner2 && g.items.length >= 6, prevLabels, featured, plainIcon }));
        prevLabels = sharedLabels(g.items);
      }
    }
    grid.appendChild(col);
    lastCol = col;
  });
  board.appendChild(grid);
  if (option.columns.length > 1) lastCol.prepend(top);
  else board.prepend(top);
  const rows = ["minmax(0,1fr)"];
  if (option.columns.length === 1) rows.unshift("auto");

  if (menu.notes && menu.notes.length) {
    const notes = el("ul", "notes");
    for (const n of menu.notes) notes.appendChild(el("li", "", n));
    // Nhiều cột: ghi chú nằm cuối cột cuối; một cột: nằm dưới cùng trang
    if (option.columns.length > 1) lastCol.appendChild(notes);
    else {
      rows.push("auto");
      board.appendChild(notes);
    }
  }
  // Nhiều cột: khối cuối của cột cuối chỉ có món lẻ (dòng cố định, ví dụ món thêm) thì nằm dưới cùng, sau ghi chú,
  // trong thẻ cùng kiểu với ghi chú
  if (option.columns.length > 1) {
    const panels = lastCol.querySelectorAll(":scope > .panel");
    const tail = panels[panels.length - 1];
    if (tail && tail.classList.contains("only-loose")) {
      tail.classList.add("as-note");
      lastCol.appendChild(tail);
    }
  }
  board.style.gridTemplateRows = rows.join(" ");
}

// ---------- Tự chọn bố cục và cỡ chữ cho vừa khung ----------

function setK(k) {
  document.documentElement.style.fontSize = `${(BASE_FONT * k).toFixed(3)}px`;
}

/** Tên nhóm luôn một dòng (nowrap): tên nào rộng hơn chỗ của nó thì giảm cỡ chữ riêng tên đó (--gs). */
function fitHeads(board) {
  for (const h of board.querySelectorAll(".ghead h2")) {
    h.style.removeProperty("--gs");
    if (!h.getClientRects().length) continue;
    let gs = 1;
    for (let i = 0; i < 3 && h.scrollWidth > h.clientWidth; i++) {
      gs = Math.max(0.2, (gs * h.clientWidth * 0.98) / h.scrollWidth);
      h.style.setProperty("--gs", gs.toFixed(3));
    }
  }
}

function fits(board) {
  fitHeads(board);
  if (board.scrollHeight > board.clientHeight + 1 || board.scrollWidth > board.clientWidth + 1) return false;
  for (const node of board.querySelectorAll(".top, .grid, .col, .notes, .row")) {
    if (node.scrollHeight > node.clientHeight + 1 || node.scrollWidth > node.clientWidth + 1) return false;
  }
  return true;
}

function layoutOptions(menu, orientation) {
  const hasBig = menu.groups.some((g) => g.items.length >= 6);
  const arrangements = [];
  const blocks = menuBlocks(menu.groups);
  if (blocks) {
    // Menu có chia khối: khối cố định, chỉ co chữ
    arrangements.push(...blockArrangements(blocks, orientation));
  } else {
    // Chưa chia khối: tự chia nhóm vào cột, cột đầu là một khối, mỗi nhóm ở cột khác là một khối
    const weights = menu.groups.map((g) => g.items.length + 2);
    for (let cols = 1; cols <= Math.min(4, menu.groups.length); cols++) {
      arrangements.push(partition(weights, cols).map((idxs, c) => (c === 0 ? [{ n: null, groups: idxs }] : idxs.map((gi) => ({ n: null, groups: [gi] })))));
    }
  }
  const out = [];
  for (const columns of arrangements) {
    out.push({ columns, inner2: false });
    if (hasBig) out.push({ columns, inner2: true });
  }
  return out;
}

function bestK(board) {
  setK(K_MIN);
  if (!fits(board)) return K_MIN - 1; // không vừa kể cả chữ nhỏ nhất
  let lo = K_MIN;
  let hi = K_MAX;
  setK(hi);
  if (fits(board)) return hi;
  for (let i = 0; i < 9; i++) {
    const mid = (lo + hi) / 2;
    setK(mid);
    if (fits(board)) lo = mid;
    else hi = mid;
  }
  return lo;
}

function setBn(board, bn) {
  board.style.setProperty("--bn", bn.toFixed(3));
}

/** Số dòng món của cột cháo (nhóm xếp 2 cột tính một dòng cho mỗi cặp món). */
function bowlRows(board) {
  let rows = 0;
  for (const items of board.querySelectorAll(".bowl .items")) {
    const n = items.children.length;
    rows += items.classList.contains("inner2") ? Math.ceil(n / 2) : n;
  }
  return rows;
}

/**
 * Hệ số tên cháo tối đa theo số dòng món: ít món thì chữ to, nhiều món thì nhỏ dần,
 * để chữ cân với cỡ cột (1 dòng: 2,4; 3 dòng: 2; 6 dòng: 1,5; 12 dòng: 1,25).
 */
export function bnCapForRows(rows) {
  return Math.min(BN_MAX, Math.max(1, 1 + 3 / Math.max(1, rows)));
}

/** Mọi tên cháo nằm trong tối đa `maxLines` dòng. */
function bowlWithin(board, maxLines) {
  for (const n of board.querySelectorAll(".bowl .name")) {
    if (n.getClientRects().length && n.offsetHeight > parseFloat(getComputedStyle(n).lineHeight) * (maxLines + 0.5)) return false;
  }
  return true;
}

/** Hệ số tên cháo lớn nhất (≤ cap) mà nội dung còn vừa khung và tên còn trong `maxLines` dòng (nếu được). */
function searchBn(board, cap, maxLines) {
  setBn(board, 1);
  const limit = maxLines && bowlWithin(board, maxLines);
  const ok = (b) => fits(b) && (!limit || bowlWithin(b, maxLines));
  let lo = 1;
  let hi = cap;
  setBn(board, hi);
  if (ok(board)) return hi;
  for (let i = 0; i < 8; i++) {
    const mid = (lo + hi) / 2;
    setBn(board, mid);
    if (ok(board)) lo = mid;
    else hi = mid;
  }
  return lo;
}

/**
 * Giữ cỡ chữ chung, phóng to riêng tên cháo theo số món (bnCapForRows) hết mức còn vừa khung.
 * Tên giữ một dòng; ít món (≤ FEW_ROWS dòng) mà tên dài làm cả cột chữ nhỏ thì cho xuống 2 dòng.
 */
function bestBn(board) {
  const cap = bnCapForRows(bowlRows(board));
  const one = searchBn(board, cap, BOWL_ONE_LINE ? 1 : 0);
  let bn = one;
  if (BOWL_ONE_LINE && bowlRows(board) <= FEW_ROWS) {
    const two = searchBn(board, cap, 2);
    if (two >= one * WRAP_GAIN) bn = two;
  }
  setBn(board, bn);
  return bn;
}

/**
 * Nhóm cháo chung giá, nhiều món: xếp 2 cột nếu tên cháo vẫn to ít nhất như khi xếp 1 cột
 * (tên ngắn thì 2 cột lấp khoảng trống; tên dài phải xuống dòng thì giữ 1 cột).
 */
function bestSplitBn(board) {
  let bn = bestBn(board);
  const lists = [...board.querySelectorAll(".bowl .group.shared:not([data-display]) > .items:not(.inner2)")].filter((l) => l.children.length >= SPLIT_MIN_ITEMS);
  for (const list of lists) {
    list.classList.add("inner2");
    const bn2 = bestBn(board);
    if (bn2 >= bn * 0.98) bn = bn2;
    else list.classList.remove("inner2");
  }
  return bn;
}

/** Cột cháo còn trống (tên đã to hết mức một dòng): giãn khoảng cách giữa các món cho đều cột. */
function fillRowGap(board) {
  const set = (v) => board.style.setProperty("--rp", v.toFixed(3));
  let lo = 1;
  let hi = RP_MAX;
  set(hi);
  if (fits(board)) return;
  for (let i = 0; i < 8; i++) {
    const mid = (lo + hi) / 2;
    set(mid);
    if (fits(board)) lo = mid;
    else hi = mid;
  }
  set(lo);
}

function render(board, shop, menu) {
  const orientation = shop.orientation === "portrait" ? "portrait" : "landscape";
  board.classList.toggle("portrait", orientation === "portrait");

  const results = [];
  const options = layoutOptions(menu, orientation);
  setBn(board, 1);
  board.style.setProperty("--rp", "1");
  for (const option of options) {
    buildBoard(board, shop, menu, option);
    results.push({ option, k: bestK(board) });
  }
  const preferred = menuBlocks(menu.groups) ? options[0].columns.length : Math.min(PREFERRED_COLS[orientation], menu.groups.length);
  const best = pickLayout(results, preferred);
  buildBoard(board, shop, menu, best.option);
  setK(Math.max(best.k, K_MIN));
  setBn(board, best.k >= K_MIN ? bestSplitBn(board) : 1);
  if (best.k >= K_MIN) fillRowGap(board);
  fitHeads(board);
  document.title = `${menu.title} · ${shop.name}`;
  scale(board);
  startBrandSnow(board.querySelector(".top h1.brand"));
}

/**
 * Co giãn khung cho vừa màn hình. Menu dọc trên màn hình ngang (TV ngang đặt dựng đứng, máy vẫn xuất hình ngang):
 * xoay nội dung -90° để khi dựng TV lên thì chữ đứng thẳng (mép trên menu nằm ở cạnh trái màn hình).
 */
export function fitTransform(portrait, vw, vh) {
  const [w, h] = portrait ? FRAME.portrait : FRAME.landscape;
  if (portrait && vw > vh) {
    // Sau khi xoay, khung chiếm h × w trên màn hình
    const s = Math.min(vw / h, vh / w);
    const left = Math.max(0, (vw - h * s) / 2);
    const top = Math.max(0, (vh - w * s) / 2);
    return `translate(${left}px, ${top + w * s}px) rotate(-90deg) scale(${s})`;
  }
  const s = Math.min(vw / w, vh / h);
  const left = Math.max(0, (vw - w * s) / 2);
  const top = Math.max(0, (vh - h * s) / 2);
  return `translate(${left}px, ${top}px) scale(${s})`;
}

function scale(board) {
  board.style.transform = fitTransform(board.classList.contains("portrait"), window.innerWidth, window.innerHeight);
}

// ---------- Tải dữ liệu và làm mới mỗi 60 giây ----------

/** `true` nếu `ts` nằm trong khung giờ Việt Nam `hours` (từ `from` đến trước `to`; thiếu thì 5h–6h). */
export function inReloadHoursVN(ts, hours) {
  const { from, to } = hours && Number.isInteger(hours.from) && Number.isInteger(hours.to) ? hours : RELOAD_HOURS_DEFAULT;
  const h = new Date(ts + VN_OFFSET_MS).getUTCHours();
  return h >= from && h < to;
}

async function getJson(file) {
  const res = await fetch(`${file}?t=${Date.now()}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`);
  return res.json();
}

// ---------- Vòng đời ----------
// Đổi design không tải lại trang (tải lại thì trình duyệt thoát toàn màn hình và không cho tự vào lại).
// Thay vào đó thay tại chỗ nội dung <head> và <body> bằng index.html mới, giữ nguyên thẻ <html> đang
// toàn màn hình. Bản render.js cũ không gỡ được khỏi trang, nên mọi timer và listener phải đăng ký qua
// các hàm dưới đây để stop() gỡ sạch trước khi bản mới chạy.
const life = { ac: new AbortController(), cleanups: [], stopped: false };

function every(fn, ms) {
  const id = setInterval(fn, ms);
  life.cleanups.push(() => clearInterval(id));
}

function later(fn, ms) {
  const id = setTimeout(fn, ms);
  life.cleanups.push(() => clearTimeout(id));
}

function on(target, type, fn, opts = {}) {
  target.addEventListener(type, fn, { ...opts, signal: life.ac.signal });
}

function stop() {
  if (life.stopped) return;
  life.stopped = true;
  life.ac.abort();
  for (const c of life.cleanups.splice(0)) {
    try {
      c();
    } catch {}
  }
}

/** Script do DOMParser tạo không chạy khi chèn vào trang: tạo lại script mới với cùng thuộc tính và nội dung. */
function freshScript(old) {
  const s = document.createElement("script");
  for (const a of old.attributes) s.setAttribute(a.name, a.value);
  s.textContent = old.textContent;
  return s;
}

/** Đưa các node của tài liệu `doc` vào trang; mọi thẻ script (kể cả lồng bên trong) được tạo lại để chạy được. */
function importNodes(nodes) {
  return [...nodes].map((n) => {
    if (n.nodeName === "SCRIPT") return freshScript(n);
    const copy = document.importNode(n, true);
    if (copy.querySelectorAll) for (const sc of copy.querySelectorAll("script")) sc.replaceWith(freshScript(sc));
    return copy;
  });
}

function copyAttributes(from, to) {
  for (const a of [...to.attributes]) to.removeAttribute(a.name);
  for (const a of from.attributes) to.setAttribute(a.name, a.value);
}

/**
 * Đổi design tại chỗ, giữ toàn màn hình: tải index.html mới, dừng bản đang chạy, chèn <head> mới
 * (script tải style.css, render.js kèm ?t=), rồi đúng lúc style.css mới tải xong (trước khi render.js
 * mới chạy) thì bỏ <head> cũ và thay <body>. Thẻ <link>/<meta> giống hệt bản cũ được giữ nguyên để
 * font không phải tải lại. Lỗi mạng: trả false để thử lại lượt sau. Lỗi khác: tải lại cả trang.
 */
async function swapDesign() {
  let doc;
  try {
    const res = await fetch(`index.html?t=${Date.now()}`, { cache: "no-store" });
    if (!res.ok) throw new Error(`index.html: HTTP ${res.status}`);
    doc = new DOMParser().parseFromString(await res.text(), "text/html");
  } catch {
    return false;
  }
  if (life.stopped) return true;
  stop();
  try {
    const head = document.head;
    const keep = new Map(); // outerHTML → node cũ giữ lại
    for (const n of head.children) if (n.tagName === "LINK" || n.tagName === "META") keep.set(n.outerHTML, n);
    const kept = new Set();
    const newHead = [...doc.head.childNodes].filter((n) => {
      const old = n.nodeType === 1 && (n.tagName === "LINK" || n.tagName === "META") ? keep.get(n.outerHTML) : undefined;
      if (old && !kept.has(old)) {
        kept.add(old);
        return false;
      }
      return true;
    });
    const oldHead = [...head.childNodes].filter((n) => !kept.has(n));

    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      document.removeEventListener("load", onLoad, true);
      document.removeEventListener("error", onLoad, true);
      for (const n of oldHead) n.remove();
      copyAttributes(doc.documentElement, document.documentElement);
      copyAttributes(doc.body, document.body);
      document.body.replaceChildren(...importNodes(doc.body.childNodes));
    };
    // CSS mới (cùng nguồn với trang) tải xong: thay ngay, trước khi script tải render.js mới nhận sự kiện
    const onLoad = (e) => {
      const t = e.target;
      if (t instanceof HTMLLinkElement && t.rel === "stylesheet" && !oldHead.includes(t) && !kept.has(t)) {
        try {
          if (new URL(t.href).origin === location.origin) finish();
        } catch {}
      }
    };
    document.addEventListener("load", onLoad, true);
    document.addEventListener("error", onLoad, true);
    setTimeout(finish, 10_000); // phòng khi design mới không có style.css
    head.append(...importNodes(newHead));
  } catch {
    location.reload();
  }
  return true;
}

function boot() {
  const board = document.getElementById("board");
  let shop = null;
  let menu = null;
  let shopKey = "";
  let swapping = false;

  async function changeDesign() {
    if (swapping) return;
    swapping = true;
    if (!(await swapDesign())) swapping = false; // lỗi mạng: thử lại lượt sau
  }

  async function refresh() {
    let nextShop, nextMenu;
    try {
      [nextShop, nextMenu] = await Promise.all([getJson("shop.json"), getJson("menu.json")]);
    } catch {
      return false; // lỗi mạng: giữ nguyên nội dung đang hiển thị, thử lại lần sau
    }
    if (life.stopped) return true;
    if (shop && nextShop.design_version !== shop.design_version) {
      await changeDesign();
      return true;
    }
    const nextShopKey = JSON.stringify(nextShop);
    if (!menu || nextMenu.version !== menu.version || nextShopKey !== shopKey) {
      shop = nextShop;
      menu = nextMenu;
      shopKey = nextShopKey;
      render(board, shop, menu);
    }
    return true;
  }

  async function first() {
    if (document.fonts && document.fonts.ready) {
      try {
        await document.fonts.ready;
      } catch {}
    }
    if (life.stopped) return;
    const ok = await refresh();
    if (life.stopped) return;
    if (!ok) later(first, RETRY_FIRST_MS);
    else every(refresh, REFRESH_MS);
  }
  first();

  // Trong khung giờ của quán (shop.reload_hours, mặc định 5h–6h giờ Việt Nam), mỗi phút:
  // tải menu.json, shop.json và so với bản đang hiển thị; khác version thì nạp lại design tại chỗ
  // (như tải lại trang nhưng giữ toàn màn hình).
  async function reloadCheck() {
    if (!shop || !menu || !inReloadHoursVN(Date.now(), shop.reload_hours)) return;
    let nextShop, nextMenu;
    try {
      [nextShop, nextMenu] = await Promise.all([getJson("shop.json"), getJson("menu.json")]);
    } catch {
      return; // lỗi mạng: thử lại ở lượt sau
    }
    if (life.stopped) return;
    if (nextMenu.version !== menu.version || nextShop.design_version !== shop.design_version) await changeDesign();
  }
  every(reloadCheck, RELOAD_TICK_MS);

  // Font Google tải xong muộn thì đo lại cho đúng
  if (document.fonts && document.fonts.addEventListener) {
    on(document.fonts, "loadingdone", () => {
      if (shop && menu) render(board, shop, menu);
    });
  }

  on(window, "resize", () => scale(board));
  scale(board);

  setupFullscreen();
  setupWakeLock();
  setupIdleCursor();
}

function setupFullscreen() {
  const btn = document.getElementById("fs");
  const root = document.documentElement;
  const canFs = !!(root.requestFullscreen || root.webkitRequestFullscreen);
  const isFs = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
  const sync = () => {
    btn.hidden = !canFs || isFs();
  };
  sync();
  on(btn, "click", () => {
    try {
      const p = root.requestFullscreen ? root.requestFullscreen() : root.webkitRequestFullscreen();
      if (p && p.catch) p.catch(() => {});
    } catch {}
  });
  on(document, "fullscreenchange", sync);
  on(document, "webkitfullscreenchange", sync);
}

function setupWakeLock() {
  let lock = null;
  const keepAwake = async () => {
    try {
      if ("wakeLock" in navigator && !lock && document.visibilityState === "visible") {
        const l = await navigator.wakeLock.request("screen");
        if (life.stopped) {
          l.release().catch(() => {});
          return;
        }
        lock = l;
        lock.addEventListener("release", () => {
          lock = null;
        });
      }
    } catch {
      lock = null;
    }
  };
  keepAwake();
  on(document, "visibilitychange", keepAwake);
  on(document, "click", keepAwake);
  life.cleanups.push(() => {
    if (lock) lock.release().catch(() => {});
  });
}

function setupIdleCursor() {
  let t;
  const wake = () => {
    document.body.classList.remove("idle");
    clearTimeout(t);
    t = setTimeout(() => document.body.classList.add("idle"), 3000);
  };
  for (const ev of ["mousemove", "mousedown", "touchstart", "keydown"]) {
    on(document, ev, wake, { passive: true });
  }
  life.cleanups.push(() => clearTimeout(t));
  wake();
}

if (typeof window !== "undefined" && typeof document !== "undefined") boot();
