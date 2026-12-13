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

function buildBoard(board, shop, menu, option) {
  board.replaceChildren();
  board.style.gridTemplateRows = "";

  // Đầu trang tối giản (tên quán + tiêu đề menu), không hiện SĐT/địa chỉ để dành chỗ cho món.
  // Nhiều cột: nằm đầu cột cuối, để cột cháo cao hết màn hình.
  const top = el("header", "top");
  top.appendChild(el("h1", "display", shop.name));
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
