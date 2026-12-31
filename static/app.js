// 记账本 —— 纯静态前端 + Supabase Auth（邮箱密码），依赖 config.js
const sb = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

const CATEGORIES = {
  "超市/买菜/水果": "🧺",
  "充电": "🔋",
  "药品": "💊",
  "门诊": "🏥",
  "餐饮": "🍜",
  "交通": "🚗",
  "学校餐费": "🍱",
  "日用品": "🧴",
  "零花": "💰",
  "快递费": "📦",
  "停车/洗车": "🅿️",
  "文具": "✏️",
  "图书": "📚",
  "电影": "🎬",
  "衣服鞋包": "👕",
  "礼品": "🎁",
};
function categoryLabel(category) {
  const icon = CATEGORIES[category];
  return icon ? `${icon} ${category}` : category;
}


// 操作列图标（SVG，省空间且跨平台一致）
const ICON_EDIT = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>';
const ICON_DEL  = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>';
const ICON_CHECK = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>';
const ICON_CLOSE = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';

const $ = (id) => document.getElementById(id);
let viewYear, viewMonth; // viewMonth: 1-12
let monthRows = []; // 当前月份从数据库或归档文件加载的全部记录
let monthLoadToken = 0;
let categoryFilter = ""; // 表头分类筛选，空字符串表示全部分类
let editingId = null;
let appReady = false;
let currentUser = null; // 当前登录用户（含 email）
let reportYear, reportMonth;
let reportRowsCache = null;
let reportMonths = [];
let reportMonthsDirty = true;
let reportLoadToken = 0;

// ---------- 工具 ----------
function pad(n) { return n < 10 ? "0" + n : "" + n; }
function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function esc(s) {
  return (s == null ? "" : String(s)).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])
  );
}
function monthKey(y, m) { return `${y}-${pad(m)}`; }
function monthText(y, m) { return `${y} 年 ${m} 月`; }
function isArchivedMonth(key) {
  return Object.prototype.hasOwnProperty.call(ARCHIVE_MONTHS, key);
}
function compareRows(a, b) {
  const da = String(a.transaction_date || ""), db = String(b.transaction_date || "");
  if (da !== db) return da < db ? 1 : -1;
  const ca = String(a.created_at || ""), cb = String(b.created_at || "");
  if (ca !== cb) return ca < cb ? 1 : -1;
  return 0;
}
async function loadArchivedRows(key) {
  const res = await fetch(ARCHIVE_MONTHS[key]);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  return Array.isArray(data) ? data : [];
}
function excludeArchivedMonths(query) {
  const clauses = Object.keys(ARCHIVE_MONTHS).map((key) => {
    const [y, m] = key.split("-").map(Number);
    const last = new Date(y, m, 0).getDate();
    return `(transaction_date.lt.${key}-01,transaction_date.gt.${key}-${pad(last)})`;
  });
  return clauses.length ? query.or(clauses.join(",")) : query;
}
function isReportHash() { return location.hash.startsWith("#report"); }
function reportHashMonth() {
  const match = location.hash.match(/^#report\/(\d{4})-(\d{1,2})$/);
  if (!match) return null;
  const m = Number(match[2]);
  return m >= 1 && m <= 12 ? { year: Number(match[1]), month: m } : null;
}

// 全局委托：不依赖 initApp 是否执行过，入口点击始终有效
document.addEventListener("click", (e) => {
  if (!e.target.closest) return;
  const el = e.target.closest("#monthTotalBtn, #reportBack");
  if (!el) return;
  if (el.id === "monthTotalBtn") openReport(viewYear, viewMonth);
  else backToMain();
});
document.addEventListener("change", (e) => {
  if (e.target.id !== "reportMonthSelect" || !e.target.value) return;
  const [y, m] = e.target.value.split("-").map(Number);
  openReport(y, m);
});
window.addEventListener("hashchange", () => {
  if (!currentUser) return;
  if (isReportHash()) showReport(); else showMain();
});

// 自定义确认弹窗，返回 Promise<boolean>
function showConfirm(text) {
  return new Promise((resolve) => {
    const dlg = $("confirmDialog");
    $("confirmText").textContent = text;
    dlg.classList.remove("hidden");
    const ok = $("confirmOk"), cancel = $("confirmCancel");
    const done = (res) => {
      dlg.classList.add("hidden");
      ok.onclick = null; cancel.onclick = null;
      resolve(res);
    };
    ok.onclick = () => done(true);
    cancel.onclick = () => done(false);
  });
}

// 距离今天多少天（以本地日期 00:00 计算）
function daysAgo(dateStr) {
  const d = new Date(dateStr + "T00:00:00");
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.floor((today - d) / 86400000);
}
// 三天前（含）及更早的数据视为已锁定，不允许修改/删除
function isLocked(dateStr) {
  return daysAgo(dateStr) >= 3;
}

// ---------- 认证（用户由 Supabase 后台手动创建，这里只登录）----------
async function handleAuth() {
  const email = $("email").value.trim();
  const password = $("password").value;
  $("authMsg").textContent = "";
  if (!email || !password) {
    $("authMsg").textContent = "请输入邮箱和密码。";
    return;
  }
  const { error } = await sb.auth.signInWithPassword({ email, password });
  if (error) { $("authMsg").textContent = error.message; return; }
  enterApp(); // 登录成功，auth 状态变化也会触发 onAuthStateChange
}

$("authBtn").onclick = handleAuth;
["email", "password"].forEach((id) =>
  $(id).addEventListener("keydown", (e) => { if (e.key === "Enter") handleAuth(); })
);

async function signOut() {
  await sb.auth.signOut();
  showAuth();
}

function showAuth() {
  $("app").classList.add("hidden");
  $("report").classList.add("hidden");
  $("auth").classList.remove("hidden");
}
function showMain() {
  $("report").classList.add("hidden");
  $("app").classList.remove("hidden");
}
function enterApp() {
  $("auth").classList.add("hidden");
  const userEmail = currentUser ? (currentUser.email || "") : "";
  $("userEmail").textContent = userEmail;
  $("reportUserEmail").textContent = userEmail;
  $("logoutBtn").onclick = signOut;
  $("reportLogoutBtn").onclick = signOut;
  if (!appReady) initApp();
  if (isReportHash()) showReport(); else showMain();
}
function initApp() {
  appReady = true;

  const sel = $("f_category");
  Object.keys(CATEGORIES).forEach((c) => {
    const o = document.createElement("option");
    o.value = c; o.textContent = categoryLabel(c);
    sel.appendChild(o);
  });
  const savedCat = localStorage.getItem("lastCategory");
  if (savedCat && Object.prototype.hasOwnProperty.call(CATEGORIES, savedCat)) sel.value = savedCat;
  sel.addEventListener("change", () => localStorage.setItem("lastCategory", sel.value));
  $("f_date").value = todayStr();

  const filterSel = $("categoryFilter");
  const allOpt = document.createElement("option");
  allOpt.value = "";
  allOpt.textContent = "全部分类";
  filterSel.appendChild(allOpt);
  Object.keys(CATEGORIES).forEach((c) => {
    const o = document.createElement("option");
    o.value = c; o.textContent = categoryLabel(c);
    filterSel.appendChild(o);
  });
  filterSel.addEventListener("change", () => {
    categoryFilter = filterSel.value;
    renderRows(visibleRows());
  });

  const now = new Date();
  viewYear = now.getFullYear();
  viewMonth = now.getMonth() + 1;
  renderMonthLabel();
  loadMonth();

  $("prevMonth").onclick = () => shiftMonth(-1);
  $("nextMonth").onclick = () => shiftMonth(1);
  $("addForm").onsubmit = onAdd;
}

// 登录态变化时自动切换界面
sb.auth.onAuthStateChange((_event, session) => {
  if (session && session.user) { currentUser = session.user; enterApp(); }
  else { currentUser = null; showAuth(); }
});

// 启动：根据当前会话决定显示登录框还是应用
sb.auth.getSession().then(({ data }) => {
  if (data.session && data.session.user) { currentUser = data.session.user; enterApp(); }
  else showAuth();
});

// ---------- 月份导航 ----------
function shiftMonth(d) {
  let m = viewMonth + d, y = viewYear;
  if (m < 1) { m = 12; y--; }
  if (m > 12) { m = 1; y++; }
  viewYear = y; viewMonth = m;
  renderMonthLabel();
  loadMonth();
}
function renderMonthLabel() {
  $("monthLabel").textContent = `${viewYear} 年 ${viewMonth} 月`;
}

// ---------- 月度报表 ----------
function openReport(y, m) {
  const target = `#report/${monthKey(y, m)}`;
  if (location.hash !== target) {
    try { history.pushState(null, "", target); }
    catch { location.hash = target; }
  }
  showReport();
}
function backToMain() {
  try { history.replaceState(null, "", location.pathname + location.search); }
  catch { location.hash = ""; }
  showMain();
}

async function showReport() {
  const target = reportHashMonth();
  if (!target) {
    const fallback = `#report/${monthKey(viewYear, viewMonth)}`;
    try { history.replaceState(null, "", fallback); }
    catch { location.hash = fallback; }
    showReport();
    return;
  }
  reportYear = target.year;
  reportMonth = target.month;
  $("report").classList.remove("hidden");
  $("app").classList.add("hidden");
  await loadReport();
}

async function ensureReportData() {
  if (!reportMonthsDirty && reportRowsCache) return;
  const { data, error } = await excludeArchivedMonths(
    sb.from("transactions").select("transaction_date, amount, category")
  );
  if (error) throw error;
  const archived = await Promise.all(Object.keys(ARCHIVE_MONTHS).map(loadArchivedRows));
  reportRowsCache = [...(data || []), ...archived.flat()];
  const totals = new Map();
  reportRowsCache.forEach((r) => {
    const amount = Number(r.amount) || 0;
    if (!amount || !r.transaction_date) return;
    const key = String(r.transaction_date).slice(0, 7);
    totals.set(key, (totals.get(key) || 0) + amount);
  });
  reportMonths = Array.from(totals, ([key, total]) => {
    const [y, m] = key.split("-").map(Number);
    return { year: y, month: m, total };
  }).sort((a, b) => b.year - a.year || b.month - a.month);
  reportMonthsDirty = false;
}

function renderMonthOptions() {
  const sel = $("reportMonthSelect");
  sel.innerHTML = "";
  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = "选择有记录的月份";
  placeholder.disabled = true;
  sel.appendChild(placeholder);
  reportMonths.forEach((item) => {
    const o = document.createElement("option");
    o.value = monthKey(item.year, item.month);
    o.textContent = `${monthText(item.year, item.month)}（${item.total.toFixed(2)}）`;
    sel.appendChild(o);
  });
  const key = monthKey(reportYear, reportMonth);
  sel.value = reportMonths.some((item) => monthKey(item.year, item.month) === key) ? key : "";
}

async function loadReport() {
  const token = ++reportLoadToken;
  $("reportTotal").textContent = "0.00";
  $("reportBody").innerHTML = "";
  $("reportFooterCount").textContent = "0";
  $("reportFooterAmount").textContent = "0.00";
  $("reportEmpty").classList.add("hidden");
  renderMonthOptions();
  try {
    await ensureReportData();
    if (token !== reportLoadToken) return;
    renderMonthOptions();
    const key = monthKey(reportYear, reportMonth);
    const rows = (reportRowsCache || []).filter(
      (r) => r.transaction_date && String(r.transaction_date).slice(0, 7) === key
    );
    renderReportRows(rows);
  } catch (err) {
    if (token !== reportLoadToken) return;
    alert("报表加载失败：" + err.message);
  }
}

function renderReportRows(rows) {
  const byCategory = new Map();
  let total = 0;
  rows.forEach((r) => {
    const amount = Number(r.amount) || 0;
    total += amount;
    const category = r.category || "未分类";
    const item = byCategory.get(category) || { amount: 0, count: 0 };
    item.amount += amount;
    item.count += 1;
    byCategory.set(category, item);
  });
  $("reportTotal").textContent = total.toFixed(2);
  $("reportFooterCount").textContent = rows.length;
  $("reportFooterAmount").textContent = total.toFixed(2);

  const body = $("reportBody");
  body.innerHTML = "";
  if (!rows.length) {
    $("reportEmpty").textContent = `${monthText(reportYear, reportMonth)}暂无消费记录。`;
    $("reportEmpty").classList.remove("hidden");
    return;
  }
  $("reportEmpty").classList.add("hidden");

  Array.from(byCategory, ([category, item]) => ({ category, ...item }))
    .sort((a, b) => b.amount - a.amount)
    .forEach((item) => {
      const pct = total ? (item.amount / total) * 100 : 0;
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td class="category">${esc(categoryLabel(item.category))}</td>
        <td class="num">${item.count}</td>
        <td class="num">${item.amount.toFixed(2)}</td>
        <td class="share"><div class="share-cell"><div class="share-bar"><span style="width:${pct.toFixed(1)}%"></span></div><span class="share-num">${pct.toFixed(1)}%</span></div></td>`;
      body.appendChild(tr);
    });
}

// ---------- 加载与渲染 ----------
async function loadMonth() {
  const token = ++monthLoadToken;
  const key = monthKey(viewYear, viewMonth);
  const archived = isArchivedMonth(key);
  $("addForm").classList.toggle("hidden", archived);
  $("archiveNotice").textContent = archived ? `${monthText(viewYear, viewMonth)}数据已归档，仅供查看。` : "";
  $("archiveNotice").classList.toggle("hidden", !archived);

  if (archived) {
    try {
      const rows = await loadArchivedRows(key);
      if (token !== monthLoadToken) return;
      monthRows = rows
        .filter((r) => r.transaction_date && String(r.transaction_date).slice(0, 7) === key)
        .sort(compareRows);
      renderRows(visibleRows());
    } catch (err) {
      if (token !== monthLoadToken) return;
      monthRows = [];
      renderRows([]);
      alert("归档数据加载失败：" + err.message);
    }
    return;
  }

  const start = `${key}-01`;
  const last = new Date(viewYear, viewMonth, 0).getDate();
  const end = `${key}-${pad(last)}`;

  const { data, error } = await sb
    .from("transactions")
    .select("*")
    .gte("transaction_date", start)
    .lte("transaction_date", end)
    .order("transaction_date", { ascending: false })
    .order("created_at", { ascending: false });

  if (token !== monthLoadToken) return;
  if (error) { alert("加载失败：" + error.message); return; }
  monthRows = data || [];
  renderRows(visibleRows());
}

function visibleRows() {
  return categoryFilter ? monthRows.filter((r) => r.category === categoryFilter) : monthRows;
}

function renderRows(rows) {
  const body = $("txnBody");
  body.innerHTML = "";
  let total = 0;
  let prevDate = null;
  rows.forEach((r, i) => {
    total += Number(r.amount);
    const tr = renderRow(r);
    if (i > 0 && r.transaction_date !== prevDate) tr.classList.add("day-divider");
    body.appendChild(tr);
    prevDate = r.transaction_date;
  });
  $("summaryLabel").textContent = categoryFilter ? "分类合计：" : "本月合计：";
  $("monthTotal").textContent = total.toFixed(2);
  const emptyHint = $("emptyHint");
  emptyHint.classList.toggle("hidden", rows.length > 0);
  if (!rows.length) {
    emptyHint.textContent = categoryFilter
      ? `${categoryLabel(categoryFilter)}本月没有记录，可在「分类」下拉框选择全部分类。`
      : (isArchivedMonth(monthKey(viewYear, viewMonth))
        ? "归档文件中没有本月的记录。"
        : "本月还没有记录，在下面添加第一笔吧。");
  }
}

function renderRow(r) {
  const tr = document.createElement("tr");
  const archived = isArchivedMonth(monthKey(viewYear, viewMonth));
  if (editingId === r.id) {
    tr.innerHTML = `
      <td><input type="date" class="e_date" value="${esc(r.transaction_date)}"></td>
      <td><select class="e_category">${Object.keys(CATEGORIES).map((c) =>
        `<option value="${esc(c)}" ${c === r.category ? "selected" : ""}>${esc(categoryLabel(c))}</option>`).join("")}</select></td>
      <td class="num"><input type="number" step="0.01" min="0.01" class="e_amount" value="${esc(r.amount)}"></td>
      <td class="desc"><input type="text" class="e_desc" value="${esc(r.description)}"></td>
      <td><span class="actions"><button class="save" title="保存" aria-label="保存">${ICON_CHECK}</button><button class="cancel" title="取消" aria-label="取消">${ICON_CLOSE}</button></span></td>`;
    tr.querySelector(".save").onclick = () => onSave(r, tr);
    tr.querySelector(".cancel").onclick = () => { editingId = null; loadMonth(); };
  } else {
    tr.innerHTML = `
      <td>${esc(r.transaction_date)}</td>
      <td>${esc(categoryLabel(r.category))}</td>
      <td class="num">${Number(r.amount).toFixed(2)}</td>
      <td class="desc">${esc(r.description)}</td>
      <td><span class="actions">${
        archived
          ? `<span class="lock" title="归档数据不可修改">已归档</span>`
          : (isLocked(r.transaction_date)
            ? `<span class="lock" title="三天前的数据不可修改">已锁定</span>`
            : `<button class="edit" title="编辑" aria-label="编辑">${ICON_EDIT}</button><button class="del" title="删除" aria-label="删除">${ICON_DEL}</button>`)
      }</span></td>`;
    if (!archived && !isLocked(r.transaction_date)) {
      tr.querySelector(".edit").onclick = () => { editingId = r.id; loadMonth(); };
      tr.querySelector(".del").onclick = () => onDelete(r);
    }
  }
  return tr;
}

// ---------- 增删改 ----------
async function onAdd(e) {
  e.preventDefault();
  if (isArchivedMonth(monthKey(viewYear, viewMonth))) return;
  const payload = {
    amount: parseFloat($("f_amount").value),
    category: $("f_category").value,
    description: $("f_desc").value.trim() || null,
    transaction_date: $("f_date").value,
  };
  const { error } = await sb.from("transactions").insert(payload);
  if (error) { alert("添加失败：" + error.message); return; }
  localStorage.setItem("lastCategory", payload.category);
  $("f_amount").value = "";
  $("f_desc").value = "";
  $("f_date").value = todayStr();
  if (categoryFilter && categoryFilter !== payload.category) {
    categoryFilter = "";
    $("categoryFilter").value = "";
  }
  reportMonthsDirty = true;
  loadMonth();
}

async function onSave(r, tr) {
  if (isLocked(r.transaction_date)) {
    alert("三天前的数据不允许修改。");
    editingId = null;
    loadMonth();
    return;
  }
  const payload = {
    amount: parseFloat(tr.querySelector(".e_amount").value),
    category: tr.querySelector(".e_category").value,
    description: tr.querySelector(".e_desc").value.trim() || null,
    transaction_date: tr.querySelector(".e_date").value,
  };
  const { error } = await sb.from("transactions").update(payload).eq("id", r.id);
  if (error) { alert("保存失败：" + error.message); return; }
  editingId = null;
  reportMonthsDirty = true;
  loadMonth();
}

async function onDelete(r) {
  if (isLocked(r.transaction_date)) {
    alert("三天前的数据不允许修改。");
    return;
  }
  if (!(await showConfirm("确定删除这笔记录？"))) return;
  const { error } = await sb.from("transactions").delete().eq("id", r.id);
  if (error) { alert("删除失败：" + error.message); return; }
  reportMonthsDirty = true;
  loadMonth();
}
