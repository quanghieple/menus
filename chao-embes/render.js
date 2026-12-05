// Tiệm Cháo EmBes: vẽ menu từ menu.json + shop.json.
// Không chứa tên món hay giá viết cứng. Không dùng localStorage, không gọi API ngoài.

const FRAME = { landscape: [1600, 900], portrait: [900, 1600] };
const BASE_FONT = 22.5; // px, cỡ chữ gốc khi hệ số = 1
const K_MIN = 0.45;
const K_MAX = 1.4;
const REFRESH_MS = 60_000;
const RETRY_FIRST_MS = 10_000;
// Số cột cố định để bố cục giữ nguyên giữa các ngày; chỉ thêm cột khi menu quá dài không vừa.
const PREFERRED_COLS = { landscape: 2, portrait: 1 };
// Cột “tô cháo” rộng hơn các cột khác để tên cháo ít xuống dòng
const BOWL_FR = 1.3;
// Tên cháo được phóng to thêm tối đa bao nhiêu lần so với cỡ gốc, nếu còn chỗ
const BN_MAX = 1.7;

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

function steamIcon() {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("class", "steam");
  svg.setAttribute("viewBox", "0 0 40 40");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "3");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("aria-hidden", "true");
  for (const x of [12, 22, 32]) {
    const p = document.createElementNS(ns, "path");
    p.setAttribute("d", `M${x} 34c-4-5 4-8 0-14s4-9 0-14`);
    svg.appendChild(p);
  }
  return svg;
}

function itemRow(item, withLabels) {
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
  if (item.desc) txt.appendChild(el("div", "sub", item.desc));
  row.appendChild(txt);

  if (item.prices.length) {
    const price = el("span", "price");
    item.prices.forEach((p, i) => {
      if (i) price.appendChild(document.createTextNode(" / "));
      if (withLabels && p.label) price.appendChild(el("span", "pl", p.label));
      price.appendChild(document.createTextNode(formatPrice(p.value)));
    });
    row.appendChild(price);
  }
  return row;
}

function groupBlock(group, { inner2, first, inBowl, prevLabels = null }) {
  // Nhóm không tên = món lẻ của khối: không có tiêu đề, nối tiếp ngay dưới nhóm trước
  const loose = group.name == null;
  const sec = el("section", loose ? "group loose" : "group");
  const labels = sharedLabels(group.items);
  // Món lẻ cùng nhãn giá với nhóm ngay trên: không lặp lại hàng nhãn (“Nhỏ / Lớn”)
  const showLabels = labels && !(loose && prevLabels && labels.join("/") === prevLabels.join("/"));

  const head = el("div", loose ? "ghead only-labels" : "ghead");
  if (!loose) {
    const h2 = el("h2", "display", group.name);
    if (first && inBowl) h2.appendChild(steamIcon());
    head.appendChild(h2);
  }
  if (showLabels) head.appendChild(el("span", "plabels", labels.join(" / ")));
  if (head.childNodes.length) sec.appendChild(head);
  if (group.note) sec.appendChild(el("p", "gnote", group.note));

  const items = el("div", inner2 ? "items inner2" : "items");
  let list = null;
  for (const item of group.items) {
    const row = itemRow(item, !labels);
    // Món không giá đứng liền nhau thì gom vào lưới 2 cột cho gọn
    if (!inner2 && !item.prices.length) {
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

function buildBoard(board, shop, menu, option) {
  board.replaceChildren();
  board.style.gridTemplateRows = "";

  const top = el("header", "top");
  const brand = el("div", "brand");
  brand.appendChild(el("h1", "display", shop.name));
  brand.appendChild(el("p", "", menu.title));
  top.appendChild(brand);
  if (shop.phone || shop.address) {
    const contact = el("div", "contact");
    if (shop.phone) contact.appendChild(el("div", "phone display", `📞 ${shop.phone}`));
    if (shop.address) contact.appendChild(el("div", "addr", `🏡 ${shop.address}`));
    top.appendChild(contact);
  }
  board.appendChild(top);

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
    let t = 0;
    for (const b of blocks) {
      let host = col;
      if (!bowl) {
        host = el("div", "panel");
        if (b.n != null) host.dataset.block = String(b.n);
        col.appendChild(host);
      }
      let prevLabels = null;
      for (const gi of b.groups) {
        const g = menu.groups[gi];
        host.appendChild(groupBlock(g, { inner2: option.inner2 && g.items.length >= 6, first: t === 0, inBowl: bowl, prevLabels }));
        prevLabels = sharedLabels(g.items);
        t++;
      }
    }
    grid.appendChild(col);
    lastCol = col;
  });
  board.appendChild(grid);

  if (menu.notes && menu.notes.length) {
    const notes = el("ul", "notes");
    for (const n of menu.notes) notes.appendChild(el("li", "", n));
    // Nhiều cột: ghi chú nằm cuối cột cuối; một cột: nằm dưới cùng trang
    if (option.columns.length > 1) lastCol.appendChild(notes);
    else {
      board.style.gridTemplateRows = "auto minmax(0,1fr) auto";
      board.appendChild(notes);
    }
  }
}

// ---------- Tự chọn bố cục và cỡ chữ cho vừa khung ----------

function setK(k) {
  document.documentElement.style.fontSize = `${(BASE_FONT * k).toFixed(3)}px`;
}

function fits(board) {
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
    const weights = menu.groups.map((g) => g.items.length + 2 + (g.note ? 0.6 : 0));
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

/** Giữ cỡ chữ chung, phóng to riêng tên cháo hết mức còn vừa khung. */
function bestBn(board) {
  let lo = 1;
  let hi = BN_MAX;
  setBn(board, hi);
  if (fits(board)) return hi;
  for (let i = 0; i < 8; i++) {
    const mid = (lo + hi) / 2;
    setBn(board, mid);
    if (fits(board)) lo = mid;
    else hi = mid;
  }
  return lo;
}

function render(board, shop, menu) {
  const orientation = shop.orientation === "portrait" ? "portrait" : "landscape";
  board.classList.toggle("portrait", orientation === "portrait");

  const results = [];
  const options = layoutOptions(menu, orientation);
  setBn(board, 1);
  for (const option of options) {
    buildBoard(board, shop, menu, option);
    results.push({ option, k: bestK(board) });
  }
  const preferred = menuBlocks(menu.groups) ? options[0].columns.length : Math.min(PREFERRED_COLS[orientation], menu.groups.length);
  const best = pickLayout(results, preferred);
  buildBoard(board, shop, menu, best.option);
  setK(Math.max(best.k, K_MIN));
  setBn(board, best.k >= K_MIN ? bestBn(board) : 1);
  document.title = `${menu.title} · ${shop.name}`;
  scale(board);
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

async function getJson(file) {
  const res = await fetch(`${file}?t=${Date.now()}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`);
  return res.json();
}

function boot() {
  const board = document.getElementById("board");
  let shop = null;
  let menu = null;
  let shopKey = "";

  async function refresh() {
    let nextShop, nextMenu;
    try {
      [nextShop, nextMenu] = await Promise.all([getJson("shop.json"), getJson("menu.json")]);
    } catch {
      return false; // lỗi mạng: giữ nguyên nội dung đang hiển thị, thử lại lần sau
    }
    if (shop && nextShop.design_version !== shop.design_version) {
      location.reload();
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
    const ok = await refresh();
    if (!ok) setTimeout(first, RETRY_FIRST_MS);
    else setInterval(refresh, REFRESH_MS);
  }
  first();

  // Font Google tải xong muộn thì đo lại cho đúng
  if (document.fonts) {
    document.fonts.addEventListener?.("loadingdone", () => {
      if (shop && menu) render(board, shop, menu);
    });
  }

  window.addEventListener("resize", () => scale(board));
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
  btn.addEventListener("click", () => {
    try {
      const p = root.requestFullscreen ? root.requestFullscreen() : root.webkitRequestFullscreen();
      if (p && p.catch) p.catch(() => {});
    } catch {}
  });
  document.addEventListener("fullscreenchange", sync);
  document.addEventListener("webkitfullscreenchange", sync);
}

function setupWakeLock() {
  let lock = null;
  const keepAwake = async () => {
    try {
      if ("wakeLock" in navigator && !lock && document.visibilityState === "visible") {
        lock = await navigator.wakeLock.request("screen");
        lock.addEventListener("release", () => {
          lock = null;
        });
      }
    } catch {
      lock = null;
    }
  };
  keepAwake();
  document.addEventListener("visibilitychange", keepAwake);
  document.addEventListener("click", keepAwake);
}

function setupIdleCursor() {
  let t;
  const wake = () => {
    document.body.classList.remove("idle");
    clearTimeout(t);
    t = setTimeout(() => document.body.classList.add("idle"), 3000);
  };
  for (const ev of ["mousemove", "mousedown", "touchstart", "keydown"]) {
    document.addEventListener(ev, wake, { passive: true });
  }
  wake();
}

if (typeof window !== "undefined" && typeof document !== "undefined") boot();
