import { distribution } from "/dist.js";
import { crystal } from "/crystal.js";
import { designs } from "/designs.js";
import { itemCards } from "/item.js";
import { posPages } from "/pos.js";
import { variantPages } from "/variants.js";
import { foldText, network } from "/offline.js";
import { big, decorate, small, tool as toolPic } from "/icons.js";

// ---------- helpers ----------
let B = null; // what the server said at the start: the company, the user and the options
const $ = (id) => document.getElementById(id);
function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) if (v !== undefined) k in e ? (e[k] = v) : e.setAttribute(k, v);
  e.append(...kids.flat(Infinity).filter((x) => x !== null && x !== undefined && x !== false));
  return e;
}
/** Replaces the contents of an element, skipping empty parts. */
const fill = (e, ...kids) => e.replaceChildren(...kids.flat(Infinity).filter((x) => x !== null && x !== undefined && x !== false));
/**
 * A label and what is filled in under it. The label lies in the empty box and rises onto its edge when the box is entered or holds something, as in
 * the salespeople's app. What is only read, and ticks, keep their label beside them.
 */
const labelled = (name, el, plain = "") => {
  const one = el instanceof Element ? el : null, box = one?.matches("input:not([type=checkbox],[type=file],[type=color],[type=range]),select,textarea,.combo,.withdots,.duo") && (one.matches("input,select,textarea") || one.querySelector("input,select"));
  if (!box) return h("label", { className: plain }, plain ? h("span", {}, name) : name, el);
  for (const i of [one, ...one.querySelectorAll("input")]) if (/^(INPUT|TEXTAREA)$/.test(i.tagName) && !i.placeholder) i.placeholder = " ";
  return h("label", { className: `fl ${one.matches("select,[type=date],[type=time],.duo,.withdots") ? "up" : ""}`.trim() }, h("span", {}, name), el);
};
const field = (name, input) => labelled(name, input);
const check = (name, checked) => { const i = h("input", { type: "checkbox", checked }); return { el: h("label", { className: "check" }, i, name), get on() { return i.checked; } }; };
const btn = (name, onclick, className = "") => h("button", { type: "button", className, onclick }, name);
const localDay = (d = new Date()) => new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const uuid = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");

// Values are integers in thousandths. They become text and back without floating point.
function parse(s, places = 3) {
  s = String(s).trim().replace(/[٠-٩]/g, (d) => "٠١٢٣٤٥٦٧٨٩".indexOf(d)).replace("٫", ".").replace(/[,٬]/g, "");
  if (s === "") return 0;
  const m = s.match(/^(\d{1,9})?(?:\.(\d*))?$/);
  if (!m || (m[2] ?? "").length > places) throw Error(`رقم غير صحيح: ${s}`);
  return Number((m[1] ?? "0") + (m[2] ?? "").padEnd(places, "0"));
}
/** Money shows as the file options say; a given minimum of decimals is kept as it is. */
function fmt(v, min) {
  const money = min === undefined, o = B?.file; min ??= o?.priceDigits ?? 2;
  const a = String(Math.abs(Math.round(v))).padStart(4, "0"), f = a.slice(-3);
  let dec = f; while (dec.length > min && dec.endsWith("0")) dec = dec.slice(0, -1);
  const text = a.slice(0, -3).replace(/\B(?=(\d{3})+$)/g, ",") + (dec ? "." + dec : "");
  return v >= 0 ? text : money && o?.parens ? `\u200E(${text})` : `\u200E-${text}`;
}
const qty = (v) => fmt(v, B?.file?.qtyDigits ?? 0);
const plain = (v) => fmt(v, 0).replaceAll(",", "");
const mul = (a, b, d) => { const n = BigInt(a) * BigInt(b), D = BigInt(d); return Number((n * 2n + D) / (2n * D)); };

let toastTimer;
function toast(message, bad) {
  $("toast").textContent = message; $("toast").className = bad ? "err" : "";
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { $("toast").textContent = ""; }, bad ? 9000 : 5000);
}
const net = network({ user: () => B?.user, toast, changed: () => { document.dispatchEvent(new Event("line")); if ($("status")) drawStatus(); tabs.find((t) => t.key === "outbox")?.refresh(); }, expired: () => { if (B) loginScreen("انتهت الجلسة. سجّل الدخول من جديد، وستبقى مستنداتك المفتوحة كما هي"); } });
/** Asks the server. With doc, a new document that cannot reach it is kept here, and the answer is { queued }. */
const api = (path, data, doc) => net.call(path, data, doc);
const KEPT = "الخادم غير متصل. حُفظ المستند على هذا الجهاز، وسيُرسل وحده عند عودة الاتصال";
const query = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== "" && v !== null && v !== undefined)).toString();
/** Runs an action with its button disabled and shows any error. */
async function run(b, fn) {
  if (b) b.disabled = true;
  try { return await fn(); } catch (e) { toast(e.message, true); } finally { if (b) b.disabled = false; }
}
const action = (name, fn, cls) => { const b = btn(name, () => run(b, fn), cls); return b; };

/** A cell; dates stay on one line. */
const td = (v, num) => h("td", { className: num ? "n" : /^\d{4}-\d\d-\d\d$/.test(v) ? "day" : "" }, v ?? "");
/** Columns: [title, value(row) | key, numeric?] */
function table(cols, rows, { cls, foot, empty = "لا توجد بيانات" } = {}) {
  cols = cols.filter(Boolean);
  if (!rows.length) return h("p", { className: "mute" }, empty);
  const row = (r, extra = "") => h("tr", { className: `${cls?.(r) ?? ""} ${extra}`.trim() }, cols.map(([, get, num]) => td(typeof get === "function" ? get(r) : /code$/.test(get) && r[get] ? h("bdi", {}, r[get]) : r[get], num)));
  return h("div", { className: "wrap" }, h("table", {}, h("thead", {}, h("tr", {}, cols.map(([t, , num]) => h("th", { className: num ? "n" : "" }, t)))),
    h("tbody", {}, rows.map((r) => row(r)), foot && h("tr", { className: "sum" }, foot.map((f) => h("td", { className: typeof f === "number" ? "n" : "" }, typeof f === "number" ? fmt(f) : f))))));
}
const select = (rows, value, first) => h("select", {}, first !== undefined && h("option", { value: "" }, first), rows.map((r) => h("option", { value: r.id, selected: r.id === value }, r.name)));

/** Types held keys into whichever box has the focus now. */
function deliver(keys) {
  for (const [i, part] of keys.split("\n").entries()) {
    const box = document.activeElement;
    if (i) box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    const now = document.activeElement;
    if (part && now.tagName === "INPUT") { now.setRangeText(part, now.selectionStart, now.selectionEnd, "end"); now.dispatchEvent(new Event("input", { bubbles: true })); }
  }
}
// An open list follows its box when the page scrolls or the window changes size.
for (const name of ["resize", "scroll"]) addEventListener(name, () => document.activeElement?.dispatchEvent(new Event("place")), true);
/** Search box with a drop-down list, driven by keyboard or mouse. */
function combo(url, onpick, { value = null, placeholder = "ابحث بالاسم أو الرقم", detail, clear = false } = {}) {
  let picked = value, rows = [], at = 0, timer, turn = 0, shownFor = null, held = null, saveNext = false;
  const ul = h("ul", { hidden: true, role: "listbox" });
  const input = h("input", { placeholder, value: value?.name ?? "", autocomplete: "off", role: "combobox" });
  const close = () => { ul.hidden = true; };
  const place = () => { const b = input.getBoundingClientRect(); ul.style.top = `${b.bottom}px`; ul.style.right = `${document.documentElement.clientWidth - b.right}px`; };
  const show = () => {
    ul.replaceChildren(...(rows.length ? rows.map((r, i) => h("li", { role: "option", "aria-selected": i === at, onmousedown: (e) => { e.preventDefault(); choose(r); } }, r.name, h("small", {}, detail ? detail(r) : h("bdi", {}, r.code)))) : [h("li", { className: "mute" }, "لا توجد نتائج")]));
    place(); ul.hidden = false;
    ul.children[at]?.scrollIntoView({ block: "nearest" });
  };
  const choose = (r) => { picked = r; input.value = clear ? "" : r.name; if (clear) picked = null; turn++; clearTimeout(timer); close(); onpick?.(r); };
  const search = async () => { const mine = ++turn, asked = input.value; const r = await api(`${url()}${query({ q: picked ? "" : input.value })}`); if (mine !== turn) return false; rows = r; at = 0; shownFor = asked; return true; };
  input.oninput = () => { picked = null; if (!input.value) onpick?.(null); clearTimeout(timer); timer = setTimeout(() => run(null, async () => { if (await search() && document.activeElement === input) show(); }), 130); };
  input.onkeydown = (e) => {
    // Keys typed while Enter is still being looked up belong to the next box. Hold them, then deliver them.
    if (held !== null) { if (e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey) { e.preventDefault(); held += e.key; } else if (e.key === "Enter") { e.preventDefault(); held += "\n"; } else if (e.key === "F9") { e.preventDefault(); e.stopPropagation(); saveNext = true; } return; }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (ul.hidden) return run(null, async () => { if (await search()) show(); });
      at = Math.max(0, Math.min(rows.length - 1, at + (e.key === "ArrowDown" ? 1 : -1))); show();
    } else if (e.key === "Escape") close();
    else if (e.key === "Enter") {
      e.preventDefault();
      if (picked || !input.value.trim()) return;
      clearTimeout(timer);
      if (!ul.hidden && shownFor === input.value && rows.length) return choose(rows[at]);
      // The list is missing or belongs to older text (a fast typist or a barcode scanner): look up first.
      held = "";
      run(null, async () => {
        let found = false;
        try { if (await search()) { found = rows.length > 0; if (!found) toast(`لا توجد نتائج: ${input.value}`, true); } }
        finally {
          const keys = held, save = saveNext; held = null; saveNext = false;
          if (found) { choose(rows[0]); deliver(keys); if (save) active?.save?.click(); } else input.select();
        }
      });
    }
  };
  input.addEventListener("place", place);
  input.onblur = () => { close(); clearTimeout(timer); turn++; if (!clear && !picked && input.value) { input.value = ""; onpick?.(null); } };
  const look = h("button", { type: "button", className: "look", tabIndex: -1, ariaLabel: "بحث", onmousedown: (e) => { e.preventDefault(); if (input.disabled) return; input.focus(); input.select(); if (!ul.hidden) return close(); run(null, async () => { if (await search()) show(); }); } }, small("find"));
  return { el: h("div", { className: "combo" }, input, look, ul), input, get id() { return picked?.id ?? null; } };
}
const accountBox = (opts = {}) => combo(() => `find/accounts?${opts.kind ? `kind=${opts.kind}&` : ""}`, opts.onpick, opts);

function dialog(title, body, save, label = "حفظ") {
  const b = h("button", { className: "go" }, label);
  const d = h("dialog", {}, h("form", { onsubmit: (e) => { e.preventDefault(); run(b, async () => { await save(); d.close(); if (!d.quiet) toast("تم الحفظ"); }); } },
    h("h2", { className: "wtitle" }, small("gem"), title), h("div", { className: "dbody" }, body), h("div", { className: "dock" }, b, btn("إغلاق", () => d.close()))));
  d.querySelectorAll(".dock button").forEach(decorate);
  d.onclose = () => d.remove();
  document.body.append(d); d.showModal();
  return d;
}

// ---------- session ----------
let tabs = [], active = null;
const can = (p) => B.user.perms.includes(p);

net.onback = async () => { await reboot(); drawMenu(); drawStatus(); };
async function start() {
  await net.start();
  const s = await api("status");
  if (s.setup) return setupScreen(s);
  try { B = await api("boot"); } catch { return loginScreen(); }
  shell(); net.go();
}
const reboot = async () => { B = await api("boot"); };

function authForm(title, note, inputs, label, submit) {
  const b = h("button", { className: "go" }, label);
  return h("div", { className: "login" }, h("form", { onsubmit: (e) => { e.preventDefault(); run(b, submit); } }, h("h2", {}, title), note && h("p", { className: "mute" }, note), inputs, b));
}
function loginScreen(note) {
  const again = !!B; // the session ended while documents were open: keep them
  if (document.querySelector(".login")) return;
  const u = h("input", { autocomplete: "username", required: true }), p = h("input", { type: "password", autocomplete: "current-password", required: true });
  const page = authForm("تسجيل الدخول", note, [field("اسم المستخدم", u), field("كلمة المرور", p)], "دخول", async () => {
    await api("login", { username: u.value, password: p.value });
    if (!again) return start();
    const old = B.user.id; await reboot();
    d.close(); net.go();
    if (B.user.id !== old) location.reload();
  });
  if (!again) { $("app").replaceChildren(page); u.focus(); return; }
  const d = h("dialog", { oncancel: (e) => e.preventDefault(), onclose: () => d.remove() }, page);
  document.body.append(d); d.showModal();
}
function setupScreen(s) {
  if (!s.local) return $("app").replaceChildren(h("div", { className: "login" }, h("p", {}, "النظام غير مُعدّ بعد. افتحه أول مرة من جهاز الخادم نفسه.")));
  const n = h("input", { required: true }), u = h("input", { required: true, autocomplete: "username" });
  const p = h("input", { type: "password", required: true, minLength: 8, autocomplete: "new-password" }), p2 = h("input", { type: "password", required: true, autocomplete: "new-password" });
  $("app").replaceChildren(authForm("إعداد النظام لأول مرة", "أنشئ حساب مدير النظام. احفظ كلمة المرور في مكان آمن.", [field("الاسم", n), field("اسم المستخدم", u), field("كلمة المرور (8 أحرف على الأقل)", p), field("تأكيد كلمة المرور", p2)], "إنشاء ودخول", async () => {
    if (p.value !== p2.value) throw Error("كلمتا المرور غير متطابقتين");
    await api("setup", { name: n.value, username: u.value, password: p.value });
    await start();
  }));
}

// ---------- shell ----------
const KIND = { sale: "فاتورة بيع", sale_return: "مرتجع بيع", purchase: "فاتورة شراء", purchase_return: "مرتجع شراء" };
const KINDS = { sale: "فواتير البيع", sale_return: "مرتجعات البيع", purchase: "فواتير الشراء", purchase_return: "مرتجعات الشراء" };
const ORDER = { sale_order: "طلبية بيع", quote: "عرض سعر", purchase_order: "طلبية شراء" };
const ORDERS = { sale_order: "طلبيات البيع", quote: "عروض الأسعار", purchase_order: "طلبيات الشراء" };
const STATUS = { open: "مفتوحة", partial: "مفوترة جزئيًا", done: "مكتملة", closed: "مغلقة" };
const canOrder = (k) => can(k === "purchase_order" ? "purchase" : "order");
const VOUCHER = { receipt: "سند قبض", payment: "سند دفع", journal: "سند قيد" };

const tracked = {};
/** The menu shows expiry and serial pages only when some item uses them. */
const showTracked = () => { for (const [k, b] of Object.entries(tracked)) if (b) b.hidden = !B.tracked[k]; };
/** The menu bar, built again when the invoice types change. */
const leave = () => run(null, async () => { if (tabs.some((t) => t.dirty?.()) && !confirm("توجد مستندات غير محفوظة. هل تريد الخروج؟")) return; await api("logout", {}); location.reload(); });
const backupNow = () => run(null, async () => { toast("جارٍ النسخ الاحتياطي…"); const r = await api("backup", {}); B.lastBackup = r.at; drawStatus(); toast(`تمت النسخة الاحتياطية وفُحصت\n${r.file}`); });
function drawMenu() {
  const item = (name, fn) => btn(name, fn), LINE = "-";
  /** A menu that opens beside its line, as in Crystal. */
  const sub = (name, ...items) => {
    items = items.flat().filter(Boolean); if (!items.some((x) => x !== LINE)) return null;
    const box = h("div", { className: "drop" }, items.map((x) => (x === LINE ? h("hr") : x))), at = () => { const b = e.getBoundingClientRect(); box.style.top = `${Math.max(4, Math.min(b.top - 4, innerHeight - box.offsetHeight - 4))}px`; box.style.right = `${document.documentElement.clientWidth - b.left - 3}px`; };
    const e = h("div", { className: "sub", onmouseenter: () => at() }, h("button", { type: "button", className: "more", ariaHasPopup: "true", onclick: (x) => { x.stopPropagation(); e.classList.toggle("open"); at(); } }, name), box); return e;
  };
  const group = (name, ...items) => {
    items = items.flat().filter(Boolean).filter((x, i, a) => x !== LINE || (i > 0 && a[i - 1] !== LINE && a.slice(i).some((y) => y !== LINE)));
    return items.length ? h("details", { name: "menubar", onmouseenter() { if (!this.open && this.parentNode.querySelector("details[open]") && matchMedia("(min-width:761px)").matches) this.open = true; } }, h("summary", {}, name), h("div", { className: "drop" }, items.map((x) => (x === LINE ? h("hr") : x)))) : null;
  };
  const menu = h("button", { type: "button", className: "menu", ariaLabel: "القائمة", ariaExpanded: "false", onclick: () => { menu.ariaExpanded = String(side.classList.toggle("open")); } }, "☰ القائمة"), admin = B.user.admin;
  const side = h("nav", { className: "side", ariaLabel: "القائمة", onclick: (e) => { const b = e.target.closest("button"); if (b && b !== menu) { side.classList.remove("open"); menu.ariaExpanded = "false"; closeMenus(); } } },
    menu,
    group("ملف", item("سطح المكتب", desktop), item("إغلاق جميع النوافذ", closeAll), item("بانتظار الإرسال", outbox), LINE, admin && item("نسخ احتياطي فوري", backupNow), can("settings") && [LINE, item("إعدادات الطباعة", printPage), item("خيارات ملف", () => room.settings())], LINE, window.chrome?.webview && item("طريقة تشغيل البرنامج", () => window.chrome.webview.postMessage("setup")), item("تغيير كلمة المرور", password), item("خروج", leave)),
    group("تعاريف", can("reports") && item("دليل الحسابات", accountTree), item("بطاقة عميل", () => partyCard("customer")), item("بطاقة مورد", () => partyCard("supplier")), LINE, item("العملاء", () => partyList("customer")), item("الموردون", () => partyList("supplier")), item("مجموعات العملاء", () => listsPage("group")), item("المندوبون", () => listsPage("agent")), LINE, can("settings") && [item("أنواع الفواتير", typeList), item("إعدادات الضريبة", taxSettings)]),
    group("المواد", item("دليل المواد", itemList), can("items") && [item("بطاقة مادة", () => itemCard()), item("الألوان والمقاسات", () => variants.define()), item("عروض المواد", offerList)]),
    group("سندات", Object.keys(VOUCHER).map((k) => can(k) && item(VOUCHER[k], () => voucherForm(k))), LINE, (can("cheque") || can("reports")) && [item("الشيكات الواردة", () => chequeList("in")), item("الشيكات الصادرة", () => chequeList("out"))], (can("receipt") || can("reports")) && item("الأقساط", planList), LINE, Object.keys(VOUCHER).map((k) => can(`view_${k}`) && item(`بحث: ${VOUCHER[k]}`, () => voucherList(k)))),
    group("فواتير", Object.keys(ORDER).map((k) => can(k === "purchase_order" ? "view_purchase" : "view_order") && item(ORDERS[k], () => orderList(k))), can("order") && item("المطلوب تجهيزه", demand), LINE, can("stock") && [item("مناقلة", () => room.stockForm("transfer")), item("تسوية جردية", () => room.stockForm("count"))], LINE,
      Object.keys(KIND).flatMap((k) => (can(k) ? typesOf(k).map((x) => item(x.name, () => invoiceForm(k, null, x))) : [])), LINE, Object.keys(KIND).map((k) => can(`view_${k}`) && item(`بحث: ${KINDS[k]}`, () => invoiceList(k))), B.hasOld && can("reports") && item("أرشيف كريستال", oldList)),
    (can("pos") || can("pos_manage") || can("settings")) && group("نقطة البيع", can("pos") && item("فتح نقطة البيع", pos.sale), item("الورديات وإغلاق اليومية", pos.shiftList), can("settings") && [LINE, item("إعدادات نقطة البيع", pos.points), item("أزرار المواد", pos.groups)]),
    can("stock_reports") && group("تقارير مخزنية",
      sub("حركة المواد", item("حركة المواد - تفصيلي", () => movement()), item("حركة المواد - تجميعي", movements), LINE, (tracked.expiry = item("صلاحية المواد", expiryList)), item("المواد الراكدة", () => room.inventory("idle")), item("المواد الأكثر حركة", () => room.inventory("top")), item("الحد الأدنى والأعلى", () => room.inventory("limits")), (tracked.serial = item("تتبع رقم تسلسلي", serialList))),
      can("reports") && can("cost") && item("أرباح المواد", () => profits({ by: "item" })), LINE, item("جرد المواد", () => room.inventory()), item("حركة المستودعات", () => room.stockDocs()), LINE, item("ملخص يومي", daily)),
    can("reports") && group("تقارير مالية", item("كشف حساب", () => statement()), item("ميزان المراجعة", trial), item("أعمار الديون", () => ageing()), LINE, item("تقارير المبيعات", () => salesReport()), LINE, item("الإقرار الضريبي", taxPage), can("cost") && [LINE, item("أرباح الفواتير", () => profits()), item("قائمة الدخل", incomeStatement), item("الميزانية العمومية", balanceSheet)]),
    group("التوزيع", can("settings") && [item("الأجهزة والربط", dist.devices), item("إعدادات الأجهزة", () => dist.settings()), item("المندوبون وخطوط السير", dist.routes), item("ملصقات العملاء", dist.stickers)], LINE, can("reports") && [item("زيارات المندوبين", dist.visits), item("سجل المزامنة", dist.arrived)]),
    admin && group("أدوات", item("إدارة المستخدمين", userList), item("سجل المراقبة", audit), LINE, item("إقفال السنة", yearClose)));
  document.querySelector(".side").replaceWith(side); showTracked(); drawDesk();
}
const closeMenus = () => document.querySelectorAll(".side details[open]").forEach((d) => { d.open = false; });
addEventListener("pointerdown", (e) => { if (!e.target.closest?.(".side")) closeMenus(); });
addEventListener("keydown", (e) => { if (e.key === "Escape") closeMenus(); });

let clock = null;
function drawStatus() {
  const now = h("span", {}), tick = () => { now.textContent = `${localDay()} - ${new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`; }, last = B.lastBackup && new Date(B.lastBackup);
  clearInterval(clock); clock = setInterval(tick, 10000); tick();
  fill($("status"), h("span", {}, h("i", { className: net.down ? "dot off" : "dot" }), net.down ? "دون اتصال" : location.host), net.mine.length > 0 && h("span", {}, btn(`بانتظار الإرسال: ${net.mine.length}`, outbox, net.mine.some((e) => e.state !== "waiting") ? "link bad" : "link")), h("span", {}, B.company), h("span", {}, `المستخدم: ${B.user.name}`), now, B.lockDate && h("span", {}, `مقفل حتى ${B.lockDate}`),
    B.user.admin && h("span", { className: !last || Date.now() - last > 2 * 864e5 ? "bad" : "" }, `آخر نسخة احتياطية: ${last ? `${localDay(last)} ${last.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}` : "لا توجد"}`));
}
function shell() {
  const tool = (pic, name, fn) => h("button", { type: "button", title: name, ariaLabel: name, onclick: fn }, toolPic(pic));
  $("app").replaceChildren(h("div", { className: "shell" }, h("div", { className: "caption" }, small("gem"), h("span", { dir: "rtl" }, `Ledger Next للمحاسبة وإدارة المخزون : ${B.company}`)), h("nav", { className: "side" }),
    h("div", { className: "area" }, h("div", { className: "tools" }, tool("home", "إظهار سطح المكتب", desktop), can("sale") && tool("cart", "فاتورة مبيع", () => invoiceForm("sale")), can("pos") && tool("till", "نقطة البيع", pos.sale), can("view_sale") && tool("find", "بحث فواتير المبيعات", () => invoiceList("sale")), tool("windows", "ترتيب النوافذ", arrange)),
      h("div", { className: "pages", id: "pages" }, h("div", { id: "desk" }))),
    h("div", { className: "tabs", id: "tabs", role: "tablist" }), h("div", { className: "status", id: "status" })));
  tabs = []; active = null; drawMenu(); drawStatus(); drawTabs();
}
function drawTabs() {
  $("tabs").replaceChildren(h("div", { className: `tab${active ? "" : " on"}` }, h("button", { type: "button", role: "tab", "aria-selected": !active, onclick: desktop }, "سطح مكتب")), ...tabs.map((t) => h("div", { className: `tab${t === active ? " on" : ""}` },
    h("button", { type: "button", role: "tab", "aria-selected": t === active, onclick: () => show(t) }, t.title), h("button", { type: "button", className: "x", ariaLabel: `إغلاق ${t.title}`, onclick: () => closeTab(t) }, "×"))));
  for (const t of tabs) { t.win.hidden = !!t.min; t.win.classList.toggle("on", t === active); t.name.textContent = t.title; }
  $("tabs").querySelector(".on")?.scrollIntoView({ inline: "nearest", block: "nearest" });
}
let top_ = 1;
const show = (t) => { t.min = false; t.win.style.zIndex = String(++top_); active = t; drawTabs(); };
/** The window on top of those still shown, or none: the desktop. */
const topmost = () => tabs.filter((t) => !t.min).sort((a, b) => b.win.style.zIndex - a.win.style.zIndex)[0] ?? null;
function minimise(t) { t.min = true; active = topmost(); drawTabs(); if (!active) deskNews(); }
function desktop() { for (const t of tabs) t.min = true; active = null; drawTabs(); deskNews(); }
function closeAll() { for (const t of [...tabs]) closeTab(t); }
function closeTab(t, force) {
  if (!force && t.dirty?.() && !confirm("هذا المستند غير محفوظ. هل تريد إغلاقه؟")) return;
  tabs.splice(tabs.indexOf(t), 1); t.win.remove();
  if (active === t) active = topmost();
  drawTabs(); if (!active) deskNews();
}
function place(t, i) {
  const area = $("pages").getBoundingClientRect(), wide = Math.min(1060, area.width - 24), step = (i % 6) * 24;
  Object.assign(t.win.style, { width: `${wide}px`, height: "", left: `${Math.max(4, Math.min((area.width - wide) / 2 + step - 48, area.width - wide - 8))}px`, top: `${8 + step}px`, maxHeight: `${area.height - step - 14}px` });
}
function arrange() { tabs.forEach((t, i) => { t.win.classList.remove("max"); place(t, i); show(t); }); }
/** Moves a window by its title. */
function dragging(t, bar) {
  bar.onpointerdown = (e) => {
    if (e.button || e.target.closest("button") || t.win.classList.contains("max")) return;
    const x = e.clientX - t.win.offsetLeft, y = e.clientY - t.win.offsetTop, box = $("pages"); bar.setPointerCapture(e.pointerId);
    bar.onpointermove = (m) => { t.win.style.left = `${Math.max(80 - t.win.offsetWidth, Math.min(m.clientX - x, box.clientWidth - 80))}px`; t.win.style.top = `${Math.max(0, Math.min(m.clientY - y, box.clientHeight - 30))}px`; document.activeElement?.dispatchEvent(new Event("place")); };
    bar.onpointerup = bar.onpointercancel = () => { bar.onpointermove = null; };
  };
  bar.ondblclick = (e) => { if (!e.target.closest("button")) t.win.classList.toggle("max"); };
}
/** Puts the buttons of a page in a row at the foot of its window, with a way out. */
function dock(t) {
  const bar = t.page.firstElementChild;
  if (!bar?.classList.contains("bar") || bar.docked) return;
  bar.docked = true;
  const up = (b) => b.textContent === "عرض" || b.textContent === "توزيع", buttons = [...bar.children].filter((b) => b.tagName === "BUTTON" && !up(b));
  t.page.querySelector(":scope>.dock")?.remove();
  const row = h("div", { className: "dock noprint" }, buttons, btn("خروج", () => closeTab(t), "out")); row.querySelectorAll("button").forEach(decorate); [...bar.children].filter((b) => b.tagName === "BUTTON").forEach(decorate);
  bar.classList.toggle("bare", ![...bar.children].some((x) => x.tagName !== "H2" || x.querySelector(".tag"))); t.page.append(row);
}
/** Opens a window. With a key, one that is already open is reused and refreshed. */
function open(title, build, key) {
  let t = key && tabs.find((x) => x.key === key);
  if (!t) {
    t = { title, key, page: h("div", { className: "page" }), name: h("span", {}) };
    const b = (text, name, fn, cls = "") => h("button", { type: "button", className: cls, ariaLabel: name, title: name, onclick: fn }, text);
    const bar = h("div", { className: "wtitle" }, small("gem"), t.name, b("—", "تصغير", () => minimise(t)), b("□", "تكبير", () => t.win.classList.toggle("max")), b("✕", "إغلاق النافذة", () => closeTab(t), "shut"));
    t.win = h("section", { className: "win", ariaLabel: title, onpointerdown: () => { if (active !== t) show(t); } }, bar, t.page);
    dragging(t, bar); $("pages").append(t.win); place(t, tabs.length); tabs.push(t);
  }
  t.refresh = async () => { const done = run(null, () => build(t.page, t)); dock(t); await done; dock(t); };
  show(t); t.refresh();
  return t;
}
addEventListener("keydown", (e) => { if (e.key === "F9" && active?.save && !document.querySelector("dialog")) { e.preventDefault(); active.save.click(); } });
addEventListener("keydown", (e) => { if ((e.ctrlKey || e.metaKey) && e.code === "KeyP" && active?.print) { e.preventDefault(); active.print(); } });
/** The Windows program asks before it closes. */
window.unsaved = () => tabs.some((t) => t.dirty?.());
addEventListener("beforeunload", (e) => { if (tabs.some((t) => t.dirty?.())) e.preventDefault(); });
/** Enter moves to the next box of a line, then on to the search box for the next item. */
const nextOnEnter = (box, last) => { box.onkeydown = (e) => { if (e.key !== "Enter" || e.target.tagName === "BUTTON" || e.target.tagName === "TEXTAREA") return; e.preventDefault(); const all = [...box.querySelectorAll("input,select")].filter((x) => x.offsetParent && !x.disabled), n = all[all.indexOf(e.target) + 1]; n ? (n.focus(), n.select?.()) : last(); }; };

// ---------- desktop ----------
/** The pictures of the desktop, in the places people know from the old program. */
function drawDesk() {
  const b = (ok, pic, name, fn) => ok && h("button", { type: "button", onclick: fn }, big(pic), name), first = (k) => can(k) && typesOf(k)[0], doc = (k, pic) => { const x = first(k); return b(x, pic, x?.name, () => invoiceForm(k, null, x)); };
  const own = Object.keys(KIND).flatMap((k) => (can(k) ? typesOf(k).slice(1).map((x) => b(true, { sale: "sale", sale_return: "saleBack", purchase: "buy", purchase_return: "buyBack" }[k], x.name, () => invoiceForm(k, null, x))) : []));
  const rows = [
    [b(true, "customer", "بطاقة عميل", () => partyCard("customer")), b(true, "supplier", "بطاقة مورد", () => partyCard("supplier")), b(true, "tree", "دليل المواد", itemList), b(can("items"), "offer", "عروض المواد", offerList), b(can("items"), "item", "بطاقة مادة", () => itemDialog(null, () => itemList()))],
    [doc("sale", "sale"), doc("purchase", "buy"), doc("sale_return", "saleBack"), doc("purchase_return", "buyBack"), b(can("stock"), "count", "تسوية جردية", () => room.stockForm("count"))],
    [b(can("journal"), "entry", "سند قيد", () => voucherForm("journal")), b(can("receipt"), "receipt", "سند قبض", () => voucherForm("receipt")), b(can("payment"), "payment", "سند دفع", () => voucherForm("payment")), b(can("cheque"), "chequeIn", "الشيكات الواردة", () => chequeList("in")), b(can("cheque"), "chequeOut", "الشيكات الصادرة", () => chequeList("out"))],
    [b(can("reports"), "statement", "كشف حساب", () => statement()), b(can("reports"), "balances", "أرصدة الحسابات", trial), b(can("stock_reports"), "stock", "جرد المواد", () => room.inventory()), b(can("order"), "order", "طلبية مبيع", () => orderForm("sale_order")), b(can("reports") && can("cost"), "profit", "أرباح الفواتير", () => profits())],
    [b(can("order"), "demand", "المطلوب تجهيزه", demand), b(can("stock_reports"), "daily", "ملخص يومي", daily), b(can("view_sale"), "findSale", "بحث فواتير المبيعات", () => invoiceList("sale")), b(B.user.admin, "backup", "نسخ احتياطي فوري", backupNow), b(can("stock_reports"), "move", "حركة مادة", () => movement())],
    [b(can("settings"), "types", "أنواع الفواتير", typeList), b(B.user.admin, "users", "إدارة المستخدمين", userList), b(can("settings"), "print", "إعدادات الطباعة", printPage), b(can("settings"), "options", "خيارات ملف", () => room.settings()), b(can("stock"), "transfer", "مناقلة", () => room.stockForm("transfer"))], [b(can("stock_reports"), "moveAll", "حركة إجمالي المواد", movements), b(can("reports"), "ageing", "أعمار الديون", () => ageing()), b(can("reports"), "salesReport", "تقارير المبيعات", () => salesReport()), b(can("pos"), "pos", "نقطة البيع", pos.sale), b(can("reports") && can("cost"), "income", "قائمة الدخل", incomeStatement), b(can("settings"), "devices", "أجهزة المندوبين", () => dist.devices())], own,
  ].map((r) => r.filter(Boolean)).filter((r) => r.length);
  // The full set keeps its columns; a user who sees less gets no holes.
  fill($("desk"), h("div", { className: "icons" }, B.user.admin ? rows.flatMap((r) => r.map((x, i) => { if (!i) x.classList.add("start"); return x; })) : rows.flat()), h("div", { className: "news", id: "news", hidden: true }));
  deskNews();
}
/** What needs attention today. */
const deskNews = () => can("reports") && !net.down && run(null, async () => {
  const day = localDay(), soon = localDay(new Date(Date.now() + 7 * 864e5)), notes = [], note = (n, name, go) => n && notes.push(h("p", {}, btn(`${n} ${name}`, go, "link")));
  const [d, i, o, cin, cout, late, old] = await Promise.all([api(`daily?${query({ from: day, to: day })}`), api("integrity"), api("orders?kind=sale_order"), api(`cheques?dir=in&until=${soon}`), api(`cheques?dir=out&until=${soon}`), api(`plans?date=${day}`), B.tracked.expiry ? api(`expiry?${query({ until: localDay(new Date(Date.now() + 30 * 864e5)) })}`) : []]);
  const get = (k) => d.find((x) => x.kind === k) ?? { total: 0, n: 0 };
  const far = await api("dist/alerts"); note(can("settings") && far.waiting, "جهاز مندوب يطلب الربط", dist.devices); note(far.count, "مستند من الأجهزة يحتاج مراجعة", dist.arrived);
  note(cin.rows.length, "شيك وارد يستحق خلال أسبوع أو فات موعده", () => chequeList("in")); note(cout.rows.length, "شيك صادر يستحق خلال أسبوع أو فات موعده", () => chequeList("out"));
  note(late.filter((p) => p.late).length, "عميل عليه أقساط متأخرة", planList); note(old.filter((r) => r.expiry).length, "رصيد انتهت صلاحيته أو تنتهي خلال 30 يومًا", expiryList);
  if (!$("news")) return;
  fill($("news"), h("div", { className: "wtitle" }, h("span", {}, "اليوم")), h("div", { className: "newsbody" }, [["المبيعات", fmt(get("sale").total)], ["عدد الفواتير", String(get("sale").n)], ["المرتجعات", fmt(get("sale_return").total)], ["المشتريات", fmt(get("purchase").total)], ["طلبيات مفتوحة", o.length >= 200 ? "200+" : String(o.length)]].map(([n, v]) => h("div", { className: "r" }, h("span", {}, n), out(v))), notes,
    h("p", { className: i.ok ? "mute" : "bad" }, i.ok ? "القيود متوازنة، وأرصدة المستودعات مطابقة للحركات." : "تحذير: يوجد فرق في القيود أو المخزون. راجع آخر نسخة احتياطية."), B.importedAt && h("p", { className: "mute" }, `البيانات مستوردة من كريستال حتى ${B.importedAt}.`)));
  $("news").hidden = false;
});

// ---------- documents ----------
function docHead(restrict = true) {
  const date = h("input", { type: "date", value: localDay(), required: true, disabled: !can("back_date") });
  const branch = select(B.branches, B.user.branchId ?? B.branches[0]?.id), warehouse = select(B.warehouses, B.user.warehouseId ?? B.warehouses[0]?.id);
  if (restrict) { branch.disabled = !!B.user.branchId; warehouse.disabled = !!B.user.warehouseId; }
  const cur = select(B.currencies.map((c) => ({ id: c.id, name: c.code })), 1), rate = h("input", { inputMode: "decimal", value: "1", disabled: true, size: 7 });
  cur.onchange = () => { rate.value = String(B.currencies.find((c) => c.id == cur.value).rate / 1e6); rate.disabled = cur.value == 1; };
  const money = B.currencies.length > 1 ? [field("العملة", cur), field("سعر الصرف", rate)] : [];
  const preset = (d) => { if (d.branch_id && !branch.disabled) branch.value = d.branch_id; if (d.warehouse_id && !warehouse.disabled) warehouse.value = d.warehouse_id; cur.value = d.currency_id ?? 1; rate.value = String((d.rate ?? 1e6) / 1e6); rate.disabled = cur.value == 1; };
  return { date, branch, warehouse, cur, rate, money, preset, values: () => ({ date: date.value, branchId: Number(branch.value) || null, currencyId: Number(cur.value), rate: parse(rate.value, 6) }) };
}

/** Editable item lines, shared by invoices, orders and stock documents.
 *  flow says what tracked items need: "in", "out", "count", or nothing for orders. */
function itemLines(t, head, { price, onchange = () => {}, sales, lines = [], keepZero, flow = null, party = () => null, level = () => null, exempt = () => false, bound = false, hide = [], noTax = false, keepTax = false }) {
  const body = h("tbody"), find = (q) => `find/items?${query({ warehouseId: head.warehouse.value, date: head.date.value, accountId: price ? party() : null, for: sales ? "sale" : "purchase", ...q })}`;
  const held = (r) => (r.reserved > 0 ? ` · محجوز ${qty(r.reserved)}` : "");
  const add = combo(() => `${find({})}&`, (it) => it && (it.variants ? run(null, () => variants.grid(it, find, (x, unit, n) => push(x, null, { unit, n }), { sales, price })) : push(it)), { clear: true, placeholder: "أضف مادة: اسم أو رقم أو باركود", detail: (r) => `${r.variants ? `${r.variants} لون ومقاس · ` : ""}${r.stock === undefined ? "" : `رصيد ${qty(r.stock)}${held(r)} · `}${fmt(price ? priceOf(r, r.units[0]) : r.units[0].price)}` });
  const feet = { n: h("b", {}, "0"), q: h("b", {}, "0"), sum: h("b", {}, "0.00") };
  const list = [], off = new Set(hide), docRate = (p) => p.tax_bp ?? 0;
  // The tax column is there when the company charges tax, or when the document being continued did.
  const taxed = price && ((B.tax.enabled && !noTax) || (keepTax && lines.some((p) => docRate(p) > 0)));
  const usual = (it) => (!B.tax.enabled || noTax || exempt() ? 0 : it.tax_bp ?? B.tax.rate);
  /** Without the permission, sellers keep the list price; an item without one stays open. */
  const hold = (l) => { if (bound) { l.price.disabled = !can("price") && priceOf(l.it, l.unit) > 0; l.disc.disabled = l.gift.disabled = !can("discount"); if (l.gift.disabled) l.giftAdd.hidden = true; } };
  const priceOf = (it, u) => (sales ? u.prices[level()] ?? u.price : mul(it.buy_price ?? 0, u.factor, 1000));
  const number = (box) => { try { return parse(box.value); } catch { return NaN; } };
  function push(it, pre, some) {
    // Chosen from the grid of colours and sizes: more of a line already there, or a line with that quantity.
    if (some) { const was = list.find((l) => l.it.id === it.id && l.unit.name === some.unit && !l.serials && !l.expiry); if (was) { was.qty.value = plain((number(was.qty) || 0) + some.n); return changed(was); } it.unitId = it.units.find((u) => u.name === some.unit)?.id; }
    // A scanned barcode adds one to its line and keeps the focus here, ready for the next scan.
    const byLot = it.serial && flow, same = !pre && !some && (byLot ? list.find((l) => l.it.id === it.id && l.serials) : it.unitId && !(it.track !== "none" && flow) && list.find((l) => l.it.id === it.id && l.unit.id === it.unitId));
    if (same) { if (byLot) addSerial(same, it.serial); else try { same.qty.value = plain(parse(same.qty.value) + 1000); changed(same); } catch (e) { toast(e.message, true); } return; }
    const one = it.track === "serial" && flow && it.units.find((u) => u.factor === 1000);
    const l = { it, orderLineId: pre?.orderLineId, offerId: pre?.offer_id ?? null, manual: !!pre, unit: it.units.find((u) => u.id === (pre?.unit_id ?? it.unitId)) ?? (one || it.units[0]) };
    l.qty = h("input", { inputMode: "decimal", value: pre ? plain(pre.qty) : some ? plain(some.n) : "1", ariaLabel: "الكمية", oninput: () => changed(l) });
    l.unitBox = h("select", { ariaLabel: "الوحدة", onchange() { l.unit = it.units.find((u) => u.id == this.value); l.manual = false; if (price) { setPrice(l); hold(l); } hint(l); changed(l); } }, it.units.map((u) => h("option", { value: u.id, selected: u === l.unit }, u.factor === 1000 ? u.name : `${u.name} (${qty(u.factor)})`)));
    const byHand = () => { l.manual = true; l.offerId = null; l.tag.replaceChildren(); draw(); };
    if (price) {
      l.price = h("input", { inputMode: "decimal", value: plain(pre?.price ?? priceOf(it, l.unit)), ariaLabel: "السعر", oninput: byHand }); l.last = h("div");
      l.disc = h("input", { inputMode: "decimal", value: plain(pre?.discount ?? 0), ariaLabel: "الخصم", oninput: byHand }); l.sum = h("td", { className: "n" });
      l.gift = h("input", { inputMode: "decimal", value: plain(pre?.gift ?? 0), ariaLabel: "الهدية", oninput: () => { byHand(); lotLabel(l); } });
      l.giftBox = h("label", { hidden: !pre?.gift }, "هدية", l.gift);
      l.giftAdd = h("button", { type: "button", className: "link hint", hidden: !!pre?.gift || off.has("gift"), onclick() { showGift(l); l.gift.focus(); l.gift.select(); } }, "+ هدية");
      if (taxed) { l.taxSet = keepTax && !!pre; l.tax = h("input", { inputMode: "decimal", className: "rate", value: String((l.taxSet ? docRate(pre) : usual(it)) / 100), ariaLabel: "الضريبة %", disabled: !can("tax_edit"), oninput: () => { l.taxSet = true; draw(); } }); }
      l.note = h("input", { value: pre?.note ?? "", ariaLabel: "ملاحظة", maxLength: 200 }); hold(l);
      l.tag = h("div", {}, pre?.offer && h("span", { className: "tag" }, pre.offer));
    }
    l.lotBox = h("div"); l.stock = h("td", { className: "n" });
    if (flow && it.track === "serial") l.serials = h("textarea", { rows: 2, placeholder: "رقم تسلسلي في كل سطر", ariaLabel: "الأرقام التسلسلية", value: (pre?.serials ?? (it.serial ? [it.serial] : [])).join("\n"), oninput: () => fromSerials(l) });
    if (flow && it.track === "expiry" && flow !== "out") l.expiry = h("input", { type: "date", value: pre?.expiry ?? "", ariaLabel: "تاريخ الصلاحية" });
    l.no = h("td", { className: "no" }); l.row = h("tr", {}, l.no, !off.has("code") && h("td", { className: "mute" }, h("bdi", {}, it.code)), h("td", { className: "name" }, it.name, l.tag, l.lotBox), h("td", {}, l.unitBox), h("td", {}, l.qty, l.giftAdd, l.giftBox),
      price && [h("td", {}, l.price, l.last), !off.has("discount") && h("td", {}, l.disc), l.tax && h("td", {}, l.tax), l.sum, !off.has("note") && h("td", { className: "note" }, l.note)].filter(Boolean), !off.has("stock") && can("quantity") && l.stock, h("td", {}, h("button", { type: "button", className: "x", ariaLabel: `حذف ${it.name}`, onclick() { list.splice(list.indexOf(l), 1); l.row.remove(); draw(); } }, "×")));
    nextOnEnter(l.row, () => add.input.focus());
    list.push(l); body.append(l.row); card(l, pre?.expiry); hint(l); changed(l);
    if (!pre && !it.unitId && !it.serial) { const first = l.serials ?? l.qty; first.focus(); first.select(); }
  }
  /** The parts of a line that come from the item card and change with the warehouse. */
  function card(l, chosen) {
    const it = l.it;
    fill(l.stock, qty(it.stock ?? 0), it.reserved > 0 && h("div", { className: "mute small" }, `محجوز ${qty(it.reserved)}`)); l.stock.className = `n ${it.stock < 0 ? "bad" : ""}`;
    if (l.serials) {
      l.count = h("small", { className: "mute" });
      const pick = flow === "out" && h("select", { ariaLabel: "اختر رقمًا من الرصيد", onchange() { addSerial(l, this.value); this.value = ""; } }, h("option", { value: "" }, "اختر من الرصيد"), (it.lots ?? []).map((x) => h("option", { value: x.code }, x.code)));
      fill(l.lotBox, l.serials, h("div", { className: "lots" }, l.count, pick)); lotLabel(l);
    } else if (flow === "out" && it.track === "expiry") {
      const was = chosen ?? l.expiry?.value ?? "", today = localDay();
      l.expiry = h("select", { ariaLabel: "تاريخ الصلاحية" }, h("option", { value: "" }, "الأقرب انتهاءً (تلقائي)"), (it.lots ?? []).map((x) => h("option", { value: x.expiry, selected: x.expiry === was }, `${x.expiry} — ${qty(x.qty)}${x.expiry < today ? " (منتهية)" : ""}`)));
      fill(l.lotBox, l.expiry);
    } else if (l.expiry) fill(l.lotBox, h("label", {}, "تاريخ الصلاحية", l.expiry));
  }
  const codes = (l) => l.serials.value.split("\n").map((x) => x.trim()).filter(Boolean);
  const wanted = (l) => mul(number(l.qty) + (l.gift ? number(l.gift) : 0), l.unit.factor, 1000) / 1000;
  function lotLabel(l) { if (!l.count) return; let n; try { n = wanted(l); } catch { n = "؟"; } const c = codes(l).length; l.count.textContent = `${c} من ${n}`; l.count.className = c === n ? "mute" : "bad"; }
  function fromSerials(l) { const n = codes(l).length, gift = l.gift ? number(l.gift) || 0 : 0; if (l.unit.factor === 1000 && n * 1000 > gift) l.qty.value = plain(n * 1000 - gift); changed(l); }
  function addSerial(l, code) { const all = codes(l); if (!code) return; if (all.includes(code)) return toast(`الرقم ${code} مضاف من قبل`, true); l.serials.value = [...all, code].join("\n"); fromSerials(l); }
  function showGift(l) { l.giftBox.hidden = false; l.giftAdd.hidden = true; }
  const setPrice = (l) => { l.price.value = plain(priceOf(l.it, l.unit)); l.disc.value = "0"; l.gift.value = "0"; l.offerId = null; l.tag.replaceChildren(); };
  function changed(l) { offer(l); lotLabel(l); draw(); }
  /** Applies the best offer for the customer, until the price, discount or gift is typed by hand. */
  function offer(l) {
    if (!price || l.manual) return;
    setPrice(l);
    const best = sales ? bestOffer(l.it, l.unit, number(l.qty), priceOf(l.it, l.unit), level()) : null;
    if (!best) return;
    l.price.value = plain(best.price); l.disc.value = plain(best.disc); l.gift.value = plain(best.gift); l.offerId = best.o.id;
    if (best.gift) showGift(l);
    l.tag.replaceChildren(h("span", { className: "tag" }, best.o.name));
  }
  /** Shows the last price given to this party; clicking it uses it. */
  function hint(l) {
    if (!price) return;
    const x = l.it.last, u = x && l.it.units.find((v) => v.id === x.unit_id);
    if (!u) return l.last.replaceChildren();
    if (l.price.disabled) return l.last.replaceChildren(h("small", { className: "mute" }, `آخر سعر ${fmt(mul(x.price, l.unit.factor, u.factor))}`));
    const v = mul(x.price, l.unit.factor, u.factor);
    l.last.replaceChildren(h("button", { type: "button", className: "link hint", title: `بتاريخ ${x.date} (${u.name})`, onclick() { l.price.value = plain(v); l.price.oninput(); } }, `آخر سعر ${fmt(v)}`));
  }
  /** After the party, warehouse or date changes: refresh the cards, and reprice lines not typed by hand. */
  async function reprice() {
    for (const l of [...list]) {
      const it = (await api(find({ q: l.it.code }))).find((x) => x.id === l.it.id);
      if (!it) continue;
      Object.assign(l.it, { last: it.last, offers: it.offers, lots: it.lots, stock: it.stock, reserved: it.reserved });
      if (l.tax && !l.taxSet) l.tax.value = String(usual(l.it) / 100);
      if (price) hold(l);
      card(l); hint(l); changed(l);
    }
    draw();
  }
  for (const box of [head.warehouse, head.date]) box.addEventListener("change", () => run(null, reprice));
  const amount = (l) => mul(parse(l.qty.value), parse(l.price.value), 10000) * 10 - parse(l.disc.value);
  function draw() {
    const sum = { rows: [], ok: true, qty: 0 };
    for (const l of list) {
      try { sum.qty += parse(l.qty.value) + (l.gift ? parse(l.gift.value) : 0); } catch { sum.ok = false; }
      if (price) try { const a = amount(l); l.sum.textContent = fmt(a); l.sum.className = a < 0 ? "n bad" : "n"; if (a < 0) sum.ok = false; sum.rows.push({ amount: a, bp: l.tax ? parse(l.tax.value, 2) : 0 }); } catch { l.sum.textContent = "؟"; sum.ok = false; sum.rows.push({ amount: 0, bp: 0 }); }
    }
    list.forEach((l, i) => { l.no.textContent = String(i + 1); }); feet.n.textContent = String(list.length); feet.q.textContent = qty(sum.qty || 0); feet.sum.textContent = fmt(sum.rows.reduce((a, x) => a + x.amount, 0));
    onchange(sum);
  }
  t.dirty = () => list.length > 0;
  const heads = ["#", !off.has("code") && "رمز المادة", "اسم المادة", "الوحدة", "الكمية", ...(price ? ["السعر الإفرادي", !off.has("discount") && "الحسم", taxed && "الضريبة %", "السعر الإجمالي", !off.has("note") && "ملاحظة"] : []), !off.has("stock") && can("quantity") && "الرصيد", ""].filter((x) => x !== false);
  for (const p of lines) push(p.it, p);
  return {
    el: h("div", { className: "wrap lines" }, h("table", {}, h("thead", {}, h("tr", {}, heads.map((x) => h("th", {}, x)))), body, h("tbody", {}, h("tr", { className: "new" }, h("td", { className: "no" }, "★"), h("td", { colSpan: heads.length - 1 }, add.el))),
      h("tfoot", {}, h("tr", {}, heads.map((x) => h("td", { className: "n" }, x === "#" ? feet.n : x === "الكمية" ? feet.q : x === "السعر الإجمالي" ? feet.sum : "")))))),
    add, draw, reprice, clear() { list.length = 0; body.replaceChildren(); draw(); },
    /** The lines as a saved document shows them. */
    paper: () => list.map((l) => { const q = parse(l.qty.value), gift = l.gift ? parse(l.gift.value) : 0, lots = l.serials ? codes(l).map((code) => ({ code, expiry: "" })) : l.expiry?.value ? [{ code: "", expiry: l.expiry.value, qty: 0 }] : [];
      return { code: l.it.code, name: l.it.name, item_id: l.it.id, unit_id: l.unit.id, unit_name: l.unit.name, qty: q, gift, price: parse(l.price.value), discount: parse(l.disc.value), amount: amount(l), tax_bp: l.tax ? parse(l.tax.value, 2) : 0, note: l.note.value, offer: l.offerId ? l.tag.textContent : null, offer_id: l.offerId, serials: l.serials && codes(l), expiry: l.expiry?.value || "", lots, base: mul(q + gift, l.unit.factor, 1000) }; }),
    values() {
      if (!list.length) throw Error("أضف مادة واحدة على الأقل");
      return list.map((l) => { const q = parse(l.qty.value); if (!q && !keepZero) throw Error(`أدخل كمية ${l.it.name}`); return { itemId: l.it.id, unitId: l.unit.id, qty: q, orderLineId: l.orderLineId, expiry: l.expiry?.value || undefined, serials: l.serials && codes(l), ...(price && { price: parse(l.price.value), discount: parse(l.disc.value), gift: parse(l.gift.value), offerId: l.offerId, note: l.note.value, taxBp: l.tax ? parse(l.tax.value, 2) : 0 }) }; });
    },
  };
}
/** What the best of an item's offers gives on a quantity at a price, or null. */
function bestOffer(it, unit, q, p, level) {
  const sum = (n, at) => mul(n, at, 10000) * 10; if (!q) return null;
  const base = mul(q, unit.factor, 1000); let best = null;
  for (const o of it.offers ?? []) {
    const min = mul(o.min_qty, o.factor, 1000), x = { o, price: p, disc: 0, gift: 0, gain: 0 };
    if (base < min || (o.level_id !== null && o.level_id !== (level ?? 1))) continue;
    if (o.kind === "percent") x.gain = x.disc = mul(sum(q, p), o.value, 100000) * 10;
    else if (o.kind === "price") { x.price = mul(o.value, unit.factor, o.factor); x.gain = sum(q, p) - sum(q, x.price); }
    else { const free = Math.floor(base / min) * mul(o.value, o.factor, 1000); x.gift = mul(free, 1000, unit.factor); if (mul(x.gift, unit.factor, 1000) !== free) continue; x.gain = sum(x.gift, p); }
    if (x.gain > (best?.gain ?? 0)) best = x;
  }
  return best;
}
/** Quantity, name and lots of a saved line, on screen and on paper. */
const withGift = (l, q = l.qty, g = l.gift) => (g ? `${qty(q)} + ${qty(g)} هدية` : qty(q));
const lineName = (l) => [l.name, l.offer && h("span", { className: "tag noprint" }, l.offer), l.lots?.length > 0 && h("div", { className: "small" }, l.lots[0].code ? `الأرقام: ${l.lots.map((x) => x.code).join("، ")}` : `الصلاحية: ${l.lots.map((x) => (l.lots.length > 1 ? `${x.expiry} (${qty(x.qty)})` : x.expiry)).join("، ")}`)].filter(Boolean);

// ---------- invoice and order forms ----------
/** Tax by rate; src/tax.ts computes the same figures. */
function taxOf(rows, discount, included) {
  const sums = new Map(); let gross = 0;
  for (const l of rows) { gross += l.amount; sums.set(l.bp, (sums.get(l.bp) ?? 0) + l.amount); }
  const rates = [...sums].sort((a, b) => a[0] - b[0]); let left = discount;
  const groups = rates.map(([bp, sum], i) => {
    const off = i === rates.length - 1 ? left : gross ? mul(discount, sum, gross) : 0; left -= off;
    const v = sum - off, tax = included ? mul(v, bp, (10000 + bp) * 10) * 10 : mul(v, bp, 100000) * 10;
    return { bp, net: included ? v - tax : v, tax };
  });
  const tax = groups.reduce((a, g) => a + g.tax, 0);
  return { groups, tax, gross, total: gross - discount + (included ? 0 : tax) };
}
const typesOf = (kind) => B.types.filter((x) => x.kind === kind && x.active);
const out = (v, cls = "") => h("span", { className: `val ${cls}` }, v);
const rowsOf = (list) => list.filter(Boolean).map((x) => (Array.isArray(x) ? labelled(x[0], x[1], "r") : x));
const frame = (...list) => h("div", { className: "fbox" }, rowsOf(list));
/** The layout shared by invoices and orders, open for entry or saved. */
const docFrame = ({ right, mid = [], left, memo, grid, counts, sums, nets, strip = [], extra }) => h("div", { className: "doc" },
  h("div", { className: "dhead" }, frame(...right), frame(...mid), frame(...left)), h("div", { className: "dmemo" }, field("البيان", memo)),
  h("div", { className: "dtab" }, "تفاصيل الفاتورة"), grid, h("div", { className: "dtab" }, "عام"), h("div", { className: "dfoot totals" }, frame(...counts), frame(...sums), frame(...nets)),
  strip.length > 0 && h("div", { className: "dstrip" }, rowsOf(strip)), extra);
/** The foot of an invoice or order: counts, discount as an amount or a rate, tax and net. */
function docFoot(pre, bound, ondraw) {
  const included = pre?.keepTax ? !!pre.tax_included : B.tax.included;
  const cell = (v = "0") => ({ b: h("b", {}, v) }), n = cell(), q = cell(), gross = cell("0.00"), net = cell("0.00"), taxes = h("div", { className: "taxes" });
  let sum = { rows: [], ok: true, qty: 0 }, byRate = false, carded = false;
  const disc = h("input", { inputMode: "decimal", value: plain(pre?.discount ?? 0), size: 9, ariaLabel: "الخصم", oninput: () => { byRate = carded = false; draw(); } }), rate = h("input", { inputMode: "decimal", value: "", size: 5, ariaLabel: "الخصم %", oninput: () => { byRate = true; carded = false; draw(); } });
  disc.disabled = rate.disabled = bound && !can("discount");
  const me = {
    included, total: 0, ok: true, 
    counts: [["عدد السجلات", out(n.b)], ["الكميات", out(q.b)], ["الإجمالي", out(gross.b)]], sums: [["الحسم", disc], ["الحسم %", rate], taxes], net: ["الصافي", out(net.b, "net")],
    lines(v) { sum = v; draw(); }, discount: () => parse(disc.value),
    /** The rate on the customer's card, unless a discount was typed. */
    card(bp = 0) { if (!carded && (byRate || parse(disc.value))) return; if (!bp && !carded) return; carded = byRate = true; rate.value = String(bp / 100); draw(); },
  };
  function draw() {
    n.b.textContent = String(sum.rows.length); q.b.textContent = qty(sum.qty || 0);
    try {
      if (!sum.ok) throw 0;
      const all = sum.rows.reduce((a, l) => a + l.amount, 0);
      if (byRate) disc.value = plain(mul(all, parse(rate.value, 2), 100000) * 10);
      const off = parse(disc.value), t = taxOf(sum.rows, off, included);
      if (!byRate) rate.value = off && all ? String(Math.round((off / all) * 10000) / 100) : "";
      gross.b.textContent = fmt(all); net.b.textContent = fmt(t.total); net.b.className = off > all ? "bad" : "";
      fill(taxes, t.groups.filter((g) => g.bp).map((g) => h("div", {}, `ضريبة ${g.bp / 100}% ${included ? "(مشمولة) " : ""}`, h("b", {}, fmt(g.tax)))));
      me.total = t.total; me.ok = true;
    } catch { net.b.textContent = "؟"; me.ok = false; }
    ondraw?.();
  }
  me.draw = draw;
  return me;
}
/** A document kept on this device, in the shape of a saved one: for the waiting list and for printing. */
function keptDoc({ kind, title, head, who, party, memo, lines, foot, pre, print, paid, stock = 0, owed = 0 }) {
  const rows = lines.paper(), t = taxOf(rows.map((l) => ({ amount: l.amount, bp: l.tax_bp })), foot.discount(), foot.included), cur = B.currencies.find((c) => c.id == head.cur.value), warehouse = Number(head.warehouse.value);
  return { kind, title, print, number: "مؤقت", date: head.date.value, account_id: who.id, party: party?.name ?? null, level: party?.level, tax_exempt: party?.tax_exempt, memo: memo.value, lines: rows, discount: foot.discount(), tax: t.tax, taxes: t.groups, tax_included: foot.included, total: t.total, ...(paid !== undefined && { paid }),
    currency_id: cur.id, currency: cur.code, currency_name: cur.name, rate: parse(head.rate.value, 6), warehouse_id: warehouse, warehouse: B.warehouses.find((w) => w.id === warehouse)?.name, branch_id: Number(head.branch.value) || null, branch: B.branches.find((b) => b.id == head.branch.value)?.name, user: B.user.name,
    moves: stock ? rows.map((l) => ({ item: l.item_id, warehouse, qty: stock * l.base })) : [], owed: who.id && owed && cur.id === 1 ? { [who.id]: owed * (t.total - paid) } : {} };
}
function invoiceForm(kind, pre, type = typesOf(kind).find((x) => x.id === pre?.type_id) ?? typesOf(kind)[0]) {
  if (!type) return toast("لا يوجد نوع فاتورة متاح لك. راجع مدير النظام", true);
  const sales = kind.startsWith("sale"), first = pre?.account_id ? { id: pre.account_id, name: pre.party, level: pre.level, tax_exempt: pre.tax_exempt } : type.account;
  open(pre?.order ? `${type.name} ( طلبية ${pre.order.number} )` : `${type.name}${type.pay ? ` ( ${type.pay === "cash" ? "نقدي" : "آجل"} )` : ""}`, (page, t) => {
    let key = uuid(), party = first, before = null;
    const head = docHead(), memo = h("input", { className: "long", value: pre?.memo ?? "" });
    if (!pre && type.currencyId) head.preset({ currency_id: type.currencyId, rate: B.currencies.find((c) => c.id === type.currencyId)?.rate });
    if (type.warehouseId && !head.warehouse.disabled && (!pre || type.fixWarehouse)) head.warehouse.value = type.warehouseId;
    if (pre?.order || pre?.keepTax) head.preset(pre);
    if (type.fixWarehouse) head.warehouse.disabled = true; if (type.fixDate) head.date.disabled = true;
    const who = accountBox({ kind: sales ? "customer" : "supplier", value: first, placeholder: type.needParty ? "اختر الاسم" : "نقدي (بلا حساب)", onpick: (a) => { party = a; if (kind === "sale") foot.card(a?.discount_bp ?? 0); if (a?.alert_msg && sales) toast(`${a.name}: ${a.alert_msg}`, true); foot.draw(); run(null, async () => { await balance(); await lines.reprice(); }); } });
    if (type.fixParty) who.input.disabled = true;
    const pay = select([{ id: "credit", name: "آجل" }, { id: "cash", name: "نقدي" }], type.pay || (who.id ? "credit" : "cash")); let chosen = !!type.pay; pay.disabled = type.fixPay;
    if (pre?.redo && !type.fixPay) { pay.value = pre.pay; chosen = true; }
    pay.onchange = () => { chosen = true; foot.draw(); };
    const paid = h("input", { inputMode: "decimal", size: 9, value: pre?.redo && pre.paidPart ? plain(pre.paidPart) : "", oninput: () => foot.draw() }), rest = h("b", {}, "0.00"), old = out(""), current = out("");
    const cash = accountBox({ placeholder: type.cash?.name ?? (B.accounts.cash ? "الصندوق الافتراضي" : "اختر الصندوق") });
    const balance = async () => { before = null; if (who.id && (can("reports") || can("balance"))) { const id = who.id, r = await api(`balance?${query({ accountId: id })}`); if (who.id === id) before = r.balance; } foot.draw(); };
    const foot = docFoot(pre, kind === "sale", () => {
      if (!chosen && !pay.disabled) pay.value = who.id ? party?.pay || "credit" : "cash";
      const now = pay.value === "cash"; paid.disabled = now; if (now) paid.value = ""; paid.placeholder = now ? fmt(foot.total) : "0";
      let p = null; try { p = now ? foot.total : parse(paid.value); } catch { /* shown as unknown */ }
      const left = foot.ok && p !== null ? foot.total - p : null, sign = kind === "sale" || kind === "purchase_return" ? 1 : -1;
      rest.textContent = left === null ? "؟" : fmt(left); rest.className = left < 0 ? "bad" : "";
      old.textContent = before === null ? "" : fmt(before); current.textContent = before === null || left === null || head.cur.value != 1 ? "" : fmt(before + sign * left);
    });
    const lines = itemLines(t, head, { price: true, sales, bound: kind === "sale", hide: type.hide, noTax: type.noTax, keepTax: pre?.keepTax, flow: kind === "sale" || kind === "purchase_return" ? "out" : "in", lines: pre?.lines, party: () => who.id, exempt: () => !!party?.tax_exempt, level: () => party?.level ?? type.levelId, onchange: foot.lines });
    t.save = action("حفظ (F9)", async () => {
      const r = await api("invoices", { clientKey: key, kind, typeId: type.id, pay: pay.value, orderId: pre?.order?.id, ...head.values(), warehouseId: Number(head.warehouse.value), accountId: who.id, cashAccountId: B.user.cashAccountId ? null : cash.id, memo: memo.value, discount: foot.discount(), taxIncluded: foot.included, ...(paid.value.trim() && pay.value !== "cash" && { paid: parse(paid.value) }), lines: lines.values() }, () => keptDoc({ kind, title: type.printName || type.name, print: { paper: type.paper, copies: type.copies }, head, who, party, memo, lines, foot, paid: pay.value === "cash" ? foot.total : parse(paid.value), stock: kind === "sale" || kind === "purchase_return" ? -1 : 1, owed: kind === "sale" || kind === "purchase_return" ? 1 : -1 }));
      if (pre?.redo) await net.drop(pre.redo);
      t.dirty = null; key = null; closeTab(t, true);
      if (r.queued) { outbox(); toast(KEPT); if (type.auto || B.print.auto) printKept(net.queue.find((e) => e.key === r.key)); return; }
      invoiceView(r.id, type.auto || B.print.auto);
      toast([`حُفظت ${type.name} رقم ${r.number}`, ...(r.warnings ?? [])].join("\n"));
    }, "go");
    who.el.classList.add("party");
    fill(page, h("div", { className: "bar" }, h("h2", {}, t.title), btn("جديد", () => invoiceForm(kind, null, type)), t.save), docFrame({
      right: [["حـ/المواد", out(type.main?.name ?? B.branches.find((b) => b.id == head.branch.value)?.[`${kind === "sale" ? "sales" : kind}_name`] ?? B.accounts[kind === "sale" ? "sales" : kind]?.name ?? "")], !B.user.cashAccountId && can("all_accounts") && ["حـ/النقدية", cash.el], [sales ? "حـ/العميل" : "حـ/المورد", who.el], ["طريقة الدفع", pay]],
      mid: [["المستودع", head.warehouse], B.branches.length > 1 && ["الفرع", head.branch], B.currencies.length > 1 && ["العملة", head.cur], B.currencies.length > 1 && ["سعر الصرف", head.rate]],
      left: [["الرقم", out("تلقائي")], ["المرجع", out(pre?.order ? `طلبية ${pre.order.number}` : "")], ["التاريخ", head.date]], memo, grid: lines.el, counts: foot.counts, sums: foot.sums, nets: [foot.net, ["المدفوع", paid], ["الباقي", out(rest)]],
      strip: [["الرصيد السابق", old], ["الرصيد الحالي", current], ["منظم الفاتورة", out(B.user.name)]] }));
    foot.draw(); if (who.id) run(null, balance); (pre || type.fixParty ? lines.add : who).input.focus();
  });
}
/** The printed top of a document. */
const letterhead = (name, d, extra = []) => h("div", { className: "letter" },
  h("div", {}, h("h2", {}, B.company), B.phone && h("p", {}, `هاتف: ${B.phone}`), B.address && h("p", {}, B.address)),
  h("div", {}, h("h2", {}, `${name} رقم ${d.number}`), h("p", {}, `التاريخ: ${d.date}`), d.void_journal_id && h("p", { className: "bad" }, "ملغاة"), h("p", { className: "mute" }, [d.branch, d.warehouse, d.user].filter(Boolean).join(" · "))),
  h("div", { className: "full" }, h("p", {}, `السادة: `, h("strong", {}, d.party ?? "نقدي"), d.party_phone ? ` — ${d.party_phone}` : ""), d.memo && h("p", {}, d.memo), extra));
const signatures = (us = "البائع") => h("div", { className: "printonly" }, h("div", { className: "signs" }, h("span", {}, "المستلم: ........................"), h("span", {}, `${us}: ........................`)), B.footer && h("p", {}, B.footer));

// ---------- paper ----------
const ONES = ["", "واحد", "اثنان", "ثلاثة", "أربعة", "خمسة", "ستة", "سبعة", "ثمانية", "تسعة", "عشرة", "أحد عشر", "اثنا عشر", "ثلاثة عشر", "أربعة عشر", "خمسة عشر", "ستة عشر", "سبعة عشر", "ثمانية عشر", "تسعة عشر"];
const TENS = ["", "", "عشرون", "ثلاثون", "أربعون", "خمسون", "ستون", "سبعون", "ثمانون", "تسعون"], HUNDREDS = ["", "مئة", "مئتان", "ثلاثمئة", "أربعمئة", "خمسمئة", "ستمئة", "سبعمئة", "ثمانمئة", "تسعمئة"];
function under1000(n) {
  const r = n % 100;
  return [HUNDREDS[Math.floor(n / 100)], r < 20 ? ONES[r] : [ONES[r % 10], TENS[Math.floor(r / 10)]].filter(Boolean).join(" و")].filter(Boolean).join(" و");
}
/** A count of thousands or millions, with the noun in its right form. */
function counted(n, [one, two, few, many]) {
  const r = n % 100;
  if (n === 1) return one; if (n === 2) return two;
  if (r === 1 || r === 2) return `${counted(n - r, [one, two, few, many])} و${r === 1 ? one : two}`;
  if (r === 0) return `${n === 200 ? "مئتا" : under1000(n)} ${one}`;
  return `${under1000(n)} ${r <= 10 ? few : many}`;
}
/** An amount in thousandths written in Arabic words. */
function words(v, money) {
  const whole = Math.floor(Math.abs(v) / 1000), part = Math.round((Math.abs(v) % 1000) / 10), m = Math.floor(whole / 1e6), t = Math.floor(whole / 1000) % 1000, u = whole % 1000;
  if (m > 999) return "";
  const text = [m && counted(m, ["مليون", "مليونان", "ملايين", "مليونًا"]), t && counted(t, ["ألف", "ألفان", "آلاف", "ألفًا"]), u && under1000(u)].filter(Boolean).join(" و") || "صفر";
  return `فقط ${text} ${money}${part ? ` و${String(part).padStart(2, "0")}/100` : ""} لا غير`;
}

/** The printed form of an invoice or order, as set in «إعدادات الطباعة». */
function paper(d, o = B.print, size = d.print?.paper || o.paper) {
  const slip = size === "80mm", gross = d.lines.reduce((a, l) => a + l.amount, 0), count = d.lines.reduce((a, l) => a + l.qty + (l.gift || 0), 0), has = (k) => d.lines.some((l) => l[k]);
  const pair = (name, v, cls = "") => v !== null && v !== undefined && v !== "" && h("div", { className: `pair ${cls}` }, h("span", {}, `${name}:`), h("b", {}, v));
  const extra = (l) => l.lots?.length > 0 && h("div", { className: "small" }, l.lots.map((x) => x.code || x.expiry).join("، "));
  const how = d.paid === undefined ? "" : d.paid >= d.total ? "نقدي" : "آجل";
  const cols = [["ت", (l) => String(d.lines.indexOf(l) + 1)], o.code && ["رمز المادة", "code"], ["اسم المادة", (l) => [l.name, extra(l)].filter(Boolean)], ["الكمية", (l) => withGift(l), 1], o.unit && ["الوحدة", "unit_name"],
    o.price && ["السعر الإفرادي", (l) => fmt(l.price), 1], o.price && o.discount && has("discount") && ["الخصم", (l) => (l.discount ? fmt(l.discount) : ""), 1], o.price && d.tax > 0 && ["الضريبة", (l) => `${(l.tax_bp ?? d.tax_bp) / 100}%`, 1], o.price && ["السعر الإجمالي", (l) => fmt(l.amount), 1], o.note && has("note") && ["ملاحظة", "note"]];
  const lines = !slip ? table(cols, d.lines) : h("div", { className: "slip" }, d.lines.map((l) => h("div", { className: "item" }, h("div", {}, o.code ? `${l.code} ` : "", l.name, extra(l), o.note && l.note ? h("div", { className: "small" }, l.note) : null), h("div", { className: "pair" }, h("span", {}, `${withGift(l)} ${o.unit ? l.unit_name : ""}${o.price ? ` × ${fmt(l.price)}` : ""}${o.price && o.discount && l.discount ? ` − ${fmt(l.discount)}` : ""}`), o.price && h("b", {}, fmt(l.amount))))));
  return h("div", { className: `paper ${slip ? "p80" : size}`, style: `font-size:${slip ? Math.min(o.font, 13) : o.font}px` },
    h("div", { className: "ptop" }, o.logo && h("img", { src: o.logo, alt: "" }), h("div", {}, h("h1", {}, B.company), o.header && h("p", {}, o.header), (B.phone || B.address) && h("p", {}, [B.address, B.phone && `هاتف: ${B.phone}`].filter(Boolean).join(" — ")), B.tax.enabled && B.tax.number && h("p", {}, `الرقم الضريبي: ${B.tax.number}`))),
    h("h2", { className: "ptitle" }, `${d.title} ${how && `(${how})`}`, d.void_journal_id ? " — ملغاة" : ""),
    h("div", { className: "pinfo" }, pair("رقم المستند", String(d.number), "num"), pair("اسم العميل", d.party ?? "عميل نقدي"), pair("التاريخ", d.date), o.phone && pair("الهاتف", d.party_phone), o.phone && pair("العنوان", d.party_address), pair("الرقم الضريبي", d.party_tax), d.currency_id !== 1 && pair("العملة", d.currency), o.branch && pair("الفرع", d.branch), o.seller && pair("منظم الفاتورة", d.user), pair("البيان", d.memo)),
    lines,
    h("div", { className: "psum" },
      o.count && h("div", {}, pair("عدد الأقلام", String(d.lines.length)), pair("مجموع الكمية", qty(count))),
      o.price && h("div", {}, (d.discount > 0 || d.tax > 0) && pair("إجمالي الفاتورة", fmt(gross)), d.discount > 0 && pair("الخصم", fmt(d.discount)), taxLines(d).map(([n, v]) => pair(n, fmt(v))), pair("صافي الفاتورة", `${fmt(d.total)} ${d.currency_id === 1 ? "" : d.currency}`, "net")),
      o.price && (d.paid !== undefined || (o.balance && d.balance_after !== undefined)) && h("div", {}, d.paid !== undefined && [pair("المدفوع", fmt(d.paid)), pair("الباقي", fmt(d.total - d.paid))], o.balance && d.balance_after !== undefined && [pair("رصيد سابق", fmt(d.balance_before)), pair("رصيد حالي", fmt(d.balance_after))])),
    o.price && o.words && h("p", { className: "pwords" }, "المبلغ كتابة: ", h("b", {}, B.file?.onlyWord === false ? words(d.total, d.currency_name).replace(/^فقط | لا غير$/g, "") : words(d.total, d.currency_name))),
    o.signatures && h("div", { className: "signs" }, h("span", {}, "توقيع المستلم: ................"), h("span", {}, "الختم والتوقيع: ................")),
    B.footer && h("p", { className: "pfoot" }, B.footer));
}
/** Prints copies of a paper and nothing else of the page. */
function printPaper(make, over = {}) {
  const size = over.paper || B.print.paper, copies = over.copies || B.print.copies, slip = size === "80mm";
  $("print")?.remove(); $("pagesize")?.remove();
  const box = h("div", { id: "print", className: slip ? "p80" : "" }, Array.from({ length: copies }, make)), css = h("style", { id: "pagesize" });
  document.body.append(box); document.body.classList.add("papers");
  // A receipt's page is as long as its text.
  const long = slip ? Math.ceil((Math.max(...[...box.children].map((x) => x.scrollHeight)) / 96) * 25.4) + 12 : 0;
  css.textContent = slip ? `@page{size:80mm ${Math.max(long, 81)}mm;margin:3mm}` : `@page{size:${size};margin:10mm}`;
  document.head.append(css);
  // The Windows program prints a receipt straight to its printer; a browser always asks.
  const go = () => (over.printer ? window.chrome.webview.postMessage(`print:${JSON.stringify({ printer: over.printer, width: 80, height: Math.max(long, 81) })}`) : print()), pics = [...box.querySelectorAll("img")];
  pics.length ? Promise.all(pics.map((x) => x.decode().catch(() => {}))).then(go) : go();
}
addEventListener("afterprint", () => { $("print")?.remove(); $("pagesize")?.remove(); document.body.classList.remove("papers"); });

// ---------- documents kept on this device ----------
const printKept = (e) => e && (e.doc.slip ? pos.printKept(e) : printPaper(() => paper(e.doc), e.doc.print));
function outbox() {
  open("بانتظار الإرسال", (page) => {
    const STATE = { waiting: "بانتظار الاتصال", refused: "لم يُقبل", other: "لم يُرسل", sent: "أُرسل" }, mine = (e) => e.userId === B.user.id, list = [...net.queue].reverse();
    const view = { invoices: invoiceView, orders: orderView, vouchers: voucherView, "pos/sale": invoiceView };
    const redo = (e) => run(null, async () => {
      const d = e.doc, sales = d.kind.startsWith("sale") || d.kind === "quote", pre = { ...d, order: undefined, redo: e.key, keepTax: true, type_id: e.data.typeId, pay: e.data.pay, paidPart: e.data.paid, lines: await withItems(d.lines, sales, d.account_id) };
      e.path === "orders" ? orderForm(d.kind, pre) : invoiceForm(d.kind, pre);
    });
    const buttons = (e) => h("div", { className: "bar" }, e.path !== "vouchers" && e.state !== "sent" && btn("طباعة", () => printKept(e), "link"),
      e.state !== "sent" && mine(e) && [...(e.state !== "refused" ? [] : [action("إعادة المحاولة", () => net.retry(e), "link"),
        e.path !== "pos/sale" && !can("back_date") && e.data.date !== localDay() && action("إرسال بتاريخ اليوم", () => net.retry({ ...e, doc: { ...e.doc, date: localDay() } }, { ...e.data, date: localDay() }), "link"),
        e.path === "pos/sale" ? btn("إعادته إلى نقطة البيع", () => pos.restore(e), "link") : e.path !== "vouchers" && !e.data.orderId && btn("تعديل", () => redo(e), "link")]),
      action("حذف", async () => { if (confirm(`هل تريد حذف «${e.doc.title}» بمبلغ ${fmt(e.doc.total)}؟ لن يصل إلى الخادم ولا يمكن استرجاعه.`)) await net.drop(e.key); }, "link")]);
    fill(page, h("div", { className: "bar" }, h("h2", {}, "بانتظار الإرسال"), action("إرسال الآن", async () => { await net.go(); if (net.down) throw Error("ما زال الخادم غير متصل"); }, "go")),
      h("p", { className: "mute" }, net.down ? "الخادم غير متصل الآن. تُحفظ مستنداتك هنا وتُرسل وحدها عند عودة الاتصال." : "الخادم متصل. المستندات التي وصلت تبقى ظاهرة هنا ثلاثة أيام."),
      table([["وقت الحفظ", (e) => new Date(e.at).toLocaleString("en-GB", { dateStyle: "short", timeStyle: "short" })], ["المستند", (e) => (e.state === "sent" ? btn(`${e.doc.title} ${e.number}`, () => view[e.path](e.id), "link") : e.doc.title)], ["التاريخ", (e) => e.doc.date], ["الاسم", (e) => e.doc.party ?? "نقدي"], ["المبلغ", (e) => fmt(e.doc.total), 1],
        ["الحالة", (e) => h("span", { className: e.state === "refused" || e.state === "other" ? "bad" : "" }, STATE[e.state], e.error ? `: ${e.error}` : "", e.state === "sent" && e.warnings?.length ? ` — ${e.warnings.join("، ")}` : "", !mine(e) && e.state !== "sent" ? ` — يُرسل عند دخول ${e.user}` : "")], ["", buttons]], list, { empty: "لا توجد مستندات بانتظار الإرسال." }));
  }, "outbox");
}

/** Saves the tables of the open page as a file that Excel opens. */
function toExcel(name) {
  const cell = (c) => {
    let v = [...c.childNodes].map((n) => n.textContent).join(" ").replace(/\u200E/g, "").trim();
    if (c.classList.contains("n") && /^\([\d,.]+\)$/.test(v)) v = `-${v.slice(1, -1)}`;
    if (c.classList.contains("n") && /^-?[\d,]+(\.\d+)?$/.test(v)) return v.replaceAll(",", "");
    if (/^[=+\-@\t]/.test(v)) v = `'${v}`; // never a formula
    return `"${v.replaceAll('"', '""')}"`;
  };
  const rows = [...active.page.querySelectorAll("table")].filter((x) => x.offsetParent).flatMap((x) => [...[...x.rows].map((r) => [...r.cells].map(cell).join(",")), ""]);
  if (!rows.length) return toast("لا توجد بيانات للتصدير", true);
  const a = h("a", { href: URL.createObjectURL(new Blob(["\uFEFF" + rows.join("\r\n")], { type: "text/csv" })), download: `${name.replace(/[\\/:*?"<>|]/g, "-")}.csv` });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
const excel = (name) => can("export") && btn("تصدير Excel", () => toExcel(name()), "noprint");
const paperBtns = () => [btn("طباعة", () => print(), "noprint"), excel(() => active.title)];

// ---------- orders ----------
/** Matches saved lines with today's item cards so that a form can be filled from them. */
async function withItems(lines, sales, account) {
  const out = [];
  for (const l of lines) {
    const it = l.code && (await api(`find/items?${query({ q: l.code, all: 1, accountId: account, for: sales ? "sale" : "purchase" })}`)).find((x) => x.id === l.item_id);
    if (it && it.units.some((u) => u.id === l.unit_id)) out.push({ ...l, it });
  }
  if (out.length < lines.length) toast(`${lines.length - out.length} مادة لم تُنسخ لأنها حُذفت أو تغيّرت وحدتها`, true);
  return out;
}
function orderForm(kind, pre) {
  const sales = kind !== "purchase_order", edit = pre?.edit;
  open(edit ? `تعديل ${ORDER[kind]} ${pre.number}` : `${ORDER[kind]}: جديد`, (page, t) => {
    const key = uuid(), head = docHead(), memo = h("input", { className: "long", value: pre?.memo ?? "" }); let party = pre?.account_id ? { id: pre.account_id, name: pre.party, level: pre.level, tax_exempt: pre.tax_exempt } : null;
    if (pre) head.preset(pre); if (edit) head.date.value = pre.date;
    const reserve = check("حجز الكميات لهذه الطلبية", edit ? !!pre.reserve : B.reserveOrders);
    const who = accountBox({ kind: sales ? "customer" : "supplier", value: party, onpick: (a) => { party = a; if (sales) foot.card(a?.discount_bp ?? 0); if (a?.alert_msg && sales) toast(`${a.name}: ${a.alert_msg}`, true); run(null, () => lines.reprice()); } });
    const foot = docFoot(pre, sales), lines = itemLines(t, head, { price: true, sales, bound: sales, keepTax: pre?.keepTax, lines: pre?.lines, party: () => who.id, exempt: () => !!party?.tax_exempt, level: () => party?.level ?? null, onchange: foot.lines });
    t.save = action("حفظ (F9)", async () => {
      const r = await api("orders", { clientKey: key, kind, id: edit ? pre.id : undefined, version: edit ? pre.version : undefined, ...head.values(), warehouseId: Number(head.warehouse.value), accountId: who.id, memo: memo.value, discount: foot.discount(), taxIncluded: foot.included, reserve: kind === "sale_order" && reserve.on, lines: lines.values() }, edit ? undefined : () => keptDoc({ kind, title: B.print.titles[kind] || ORDER[kind], head, who, party, memo, lines, foot }));
      if (pre?.redo) await net.drop(pre.redo);
      if (r.queued) { closeTab(t, true); outbox(); return toast(KEPT); }
      closeTab(t, true); orderView(r.id); toast([`حُفظ: ${ORDER[kind]} رقم ${r.number}`, ...(r.warnings ?? [])].join("\n"));
    }, "go");
    who.el.classList.add("party");
    fill(page, h("div", { className: "bar" }, h("h2", {}, t.title), btn("جديد", () => orderForm(kind)), t.save), docFrame({
      right: [[sales ? "حـ/العميل" : "حـ/المورد", who.el], ["المستودع", head.warehouse], B.branches.length > 1 && ["الفرع", head.branch]], mid: B.currencies.length > 1 ? [["العملة", head.cur], ["سعر الصرف", head.rate]] : [],
      left: [["الرقم", out(edit ? String(pre.number) : "تلقائي")], ["التاريخ", head.date], kind === "sale_order" && reserve.el], memo, grid: lines.el, counts: foot.counts, sums: foot.sums, nets: [foot.net] }));
    foot.draw(); (pre?.account_id ? lines.add : who).input.focus();
  });
}
function orderView(id) {
  open("طلبية", async (page, t) => {
    const o = await api(`orders/${id}`), name = ORDER[o.kind], sales = o.kind !== "purchase_order", live = o.status === "open" || o.status === "partial";
    t.title = `${name} ${o.number}`; drawTabs();
    const sheetOf = (size) => paper({ ...o, title: B.print.titles[o.kind] || name }, B.print, size);
    t.print = () => run(null, () => onDesign.order(o, name, (copies, size) => printPaper(() => sheetOf(size), { copies, paper: size }), sheetOf, B.print.copies));
    const inv = sales ? "sale" : "purchase";
    fill(page, h("div", { className: "bar noprint" }, h("h2", {}, t.title, " ", h("span", { className: `tag ${o.status}` }, STATUS[o.status]), " ", o.reserve && !o.closed && o.status !== "done" ? h("span", { className: "tag" }, "الكميات محجوزة") : ""),
      live && can(inv) && typesOf(inv).length > 0 && action("تحويل إلى فاتورة", async () => { const left = o.lines.filter((l) => l.left + l.left_gift > 0).map((l) => (l.left ? { ...l, gift: l.left_gift } : { ...l, left: l.left_gift, gift: 0, price: 0, discount: 0 })); invoiceForm(inv, { ...o, keepTax: true, order: { id: o.id, number: o.number }, discount: o.status === "open" ? o.discount : 0, lines: await withItems(left.map((l) => ({ ...l, qty: l.left, orderLineId: l.id, discount: l.left === l.qty ? l.discount : mul(l.discount, l.left, l.qty) })), sales, o.account_id) }); }, "go"),
      btn("طباعة / PDF", t.print), excel(() => t.title),
      o.status === "open" && canOrder(o.kind) && action("تعديل", async () => orderForm(o.kind, { ...o, edit: true, keepTax: true, lines: await withItems(o.lines, sales, o.account_id) })),
      canOrder(o.kind) && action("نسخ", async () => orderForm(o.kind, { ...o, lines: await withItems(o.lines, sales, o.account_id) })),
      o.kind === "quote" && can("order") && action("تحويل إلى طلبية", async () => orderForm("sale_order", { ...o, lines: await withItems(o.lines, true, o.account_id) })),
      canOrder(o.kind) && o.status !== "done" && action(o.closed ? "إعادة فتح" : "إغلاق", async () => { if (!o.closed && !confirm("إغلاق الطلبية يعني أن الباقي منها لن يُسلَّم. هل تريد المتابعة؟")) return; await api(`orders/${id}/close`, { closed: !o.closed }); await t.refresh(); })),
      docFrame({
        right: [[sales ? "حـ/العميل" : "حـ/المورد", out(o.party ?? "بلا حساب")], ["الهاتف", out(o.party_phone ?? "")], ["المستودع", out(o.warehouse)]], mid: [["الفرع", out(o.branch ?? "")], ["العملة", out(o.currency)]], left: [["الرقم", out(String(o.number), "num")], ["التاريخ", out(o.date)], ["الحالة", h("span", { className: `tag ${o.status}` }, STATUS[o.status])]], memo: out(o.memo),
        grid: h("div", { className: "lines" }, table([["#", (l) => String(o.lines.indexOf(l) + 1)], ["رمز المادة", "code"], ["اسم المادة", lineName], ["الوحدة", "unit_name"], ["الكمية", (l) => withGift(l), 1], o.kind !== "quote" && ["الباقي", (l) => (l.left + l.left_gift ? withGift(l, l.left, l.left_gift) : "✓"), 1], ["السعر الإفرادي", (l) => fmt(l.price), 1], ["الحسم", (l) => (l.discount ? fmt(l.discount) : ""), 1], o.tax > 0 && ["الضريبة %", (l) => String((l.tax_bp ?? o.tax_bp) / 100), 1], ["السعر الإجمالي", (l) => fmt(l.amount), 1], ["ملاحظة", "note"]], o.lines)),
        counts: [["عدد السجلات", out(String(o.lines.length))], ["الكميات", out(qty(o.lines.reduce((a, l) => a + l.qty + l.gift, 0)))]], sums: [["الحسم", out(fmt(o.discount))], ...taxLines(o).map(([n, v]) => [n, out(fmt(v))])], nets: [["الصافي", out(fmt(o.total), "net")]], strip: [["منظم الطلبية", out(o.user ?? "")]] }),
      o.invoices.length > 0 && h("div", { className: "noprint" }, h("h2", {}, "الفواتير الصادرة"), table([["الرقم", (r) => btn(String(r.number), () => invoiceView(r.id), "link")], ["التاريخ", "date"], ["الإجمالي", (r) => fmt(r.total), 1]], o.invoices, { cls: (r) => (r.void ? "void" : "") })));
  }, `order${id}`);
}
function orderList(kind) {
  const all = check("إظهار المكتملة والمغلقة", false);
  listPage(ORDERS[kind], `orders-${kind}`, (t) => { all.el.onchange = () => run(null, t.go); return [all.el, canOrder(kind) && btn("جديد", () => orderForm(kind), "go")]; }, async (q) => {
    const rows = await api(`orders?${query({ kind, q, all: all.on ? 1 : "" })}`);
    return [table([["الرقم", (r) => btn(String(r.number), () => orderView(r.id), "link")], ["التاريخ", "date"], ["الاسم", (r) => r.party ?? "بلا حساب"], ["الفرع", "branch"], ["المستخدم", "user"], ["الإجمالي", (r) => fmt(r.total), 1], ["الحالة", (r) => h("span", { className: `tag ${r.status}` }, STATUS[r.status])], ["البيان", "memo"]], rows, { empty: all.on ? "لا توجد بيانات" : "لا توجد مستندات مفتوحة" }), capped(rows, 200)].filter(Boolean);
  });
}
const demand = () => open("المطلوب تجهيزه", async (page, t) => {
  const rows = await api("demand"), short = (r) => Math.max(0, r.needed - Math.max(0, r.stock));
  fill(page, h("div", { className: "bar" }, h("h2", {}, "المطلوب للطلبيات المفتوحة"), action("تحديث", t.refresh, "noprint"), ...paperBtns()),
    table([["الرقم", "code"], ["المادة", "name"], ["المستودع", "warehouse"], ["الوحدة", "unit"], ["المطلوب", (r) => qty(r.needed), 1], ["الرصيد", (r) => h("span", { className: r.stock < 0 ? "bad" : "" }, qty(r.stock)), 1], ["النقص", (r) => (short(r) ? h("span", { className: "bad" }, qty(short(r))) : ""), 1], ["قادم من المورد", (r) => (r.coming ? qty(r.coming) : ""), 1]], rows, { empty: "لا توجد طلبيات مفتوحة" }));
}, "demand");

function oldList() {
  const kind = select([["sale", "فواتير البيع"], ["sale_order", "الطلبيات"], ["sale_return", "مرتجعات البيع"], ["purchase", "فواتير الشراء"], ["purchase_return", "مرتجعات الشراء"], ["stock_in", "إدخال"], ["stock_out", "إخراج"], ["opening", "بضاعة أول المدة"]].map(([id, name]) => ({ id, name })), "sale"), open_ = check("طلبيات بلا فاتورة فقط", false);
  listPage("أرشيف كريستال", "old", (t) => { kind.onchange = () => run(null, t.go); open_.el.onchange = () => { if (open_.on) kind.value = "sale_order"; run(null, t.go); }; return [kind, open_.el]; }, async (q) => {
    const rows = await api(`old?${query({ kind: kind.value, q, open: open_.on && kind.value === "sale_order" ? 1 : "" })}`);
    return [table([["الرقم", (r) => btn(r.number || "عرض", () => oldView(r.id), "link")], ["النوع", "type_name"], ["التاريخ", "date"], ["الاسم", "party"], ["الإجمالي", (r) => fmt(r.total), 1], ["البيان", "memo"]], rows), capped(rows, 200)].filter(Boolean);
  });
}
function oldView(id) {
  open("مستند قديم", async (page, t) => {
    const d = await api(`old/${id}`); t.title = `${d.type_name} ${d.number}`; drawTabs();
    t.print = () => run(null, () => onDesign.old(d, () => print()));
    const isOrder = d.kind === "sale_order", target = isOrder ? canOrder("sale_order") : KIND[d.kind] && can(d.kind), sales = d.kind.startsWith("sale");
    fill(page, h("div", { className: "bar noprint" }, h("h2", {}, t.title), btn("طباعة", t.print, "noprint"), excel(() => t.title), target && action(isOrder ? "نسخ إلى طلبية جديدة" : "نسخ إلى فاتورة جديدة", async () => { const pre = { account_id: d.account_id, party: d.party, level: d.level, memo: d.memo, lines: (await withItems(d.lines, sales, d.account_id)).map((l) => ({ ...l, discount: 0 })) }; isOrder ? orderForm("sale_order", pre) : invoiceForm(d.kind, pre); })),
      h("p", { className: "mute noprint" }, "مستند محفوظ من كريستال للاطلاع فقط."), letterhead(d.type_name, d),
      table([["الرقم", "code"], ["المادة", "item_name"], ["الكمية", (l) => withGift(l), 1], ["الوحدة", "unit_name"], ["السعر", (l) => fmt(l.price), 1], ["المبلغ", (l) => fmt(l.amount), 1]], d.lines), h("div", { className: "totals" }, h("div", {}, "الإجمالي ", h("b", {}, fmt(d.total)))));
  }, `old${id}`);
}
const taxLines = (d) => (d.taxes ?? []).filter((x) => x.bp).map((x) => [`ضريبة ${x.bp / 100}%${d.tax_included ? " (مشمولة)" : ""}`, x.tax]);
function invoiceView(id, printNow = false) {
  open("فاتورة", async (page, t) => {
    const i = await api(`invoices/${id}`), name = i.type;
    t.title = `${name} ${i.number}`; drawTabs();
    const copy = action("نسخ إلى فاتورة جديدة", async () => {
      invoiceForm(i.kind, { ...i, lines: await withItems(i.lines, i.kind.startsWith("sale"), i.account_id) });
    });
    const back = `${i.kind}_return`, giveBack = KIND[back] && can(back) && typesOf(back).length > 0 && !i.void_journal_id && action("مرتجع منها", async () => invoiceForm(back, { ...i, keepTax: true, memo: `مرتجع من فاتورة ${i.number}`,
      lines: (await withItems(i.lines, i.kind === "sale", i.account_id)).map((l) => ({ ...l, offer: null, offer_id: null, serials: l.lots.map((x) => x.code).filter(Boolean), expiry: l.lots.length === 1 ? l.lots[0].expiry : "" })) }));
    const sheetOf = (size) => paper({ ...i, title: i.print.title }, B.print, size), printOn = (ask = true) => run(null, () => onDesign.invoice(i, (copies, size) => printPaper(() => sheetOf(size), { ...i.print, ...(copies && { copies }), ...(size && { paper: size }) }), sheetOf, i.print.copies || B.print.copies, ask));
    t.print = () => printOn();
    const entry = i.entry && h("div", { hidden: true }, h("div", { className: "dtab" }, "السند"), table([["الرقم", "code"], ["الحساب", "name"], ["مدين", (r) => (r.debit ? fmt(r.debit) : ""), 1], ["دائن", (r) => (r.credit ? fmt(r.credit) : ""), 1]], i.entry));
    fill(page, h("div", { className: "bar noprint" }, h("h2", {}, t.title), can(i.kind) && btn("جديد", () => invoiceForm(i.kind)), btn("طباعة / PDF", t.print), can(i.kind) && copy, giveBack,
      i.kind === "sale" && i.account_id && !i.void_journal_id && i.total > i.paid && i.currency_id === 1 && can("receipt") && btn("تقسيط", () => planForm({ account: { id: i.account_id, name: i.party }, amount: i.total - i.paid, invoiceId: id, branchId: i.branch_id, memo: `تقسيط فاتورة بيع ${i.number}` })),
      entry && btn("السند", () => { entry.hidden = !entry.hidden; }), excel(() => t.title),
      can(`void_${i.kind}`) && !i.void_journal_id && action("إلغاء الفاتورة", async () => { if (!confirm(`هل تريد إلغاء ${t.title}؟ سيُعكس أثرها على الحسابات والمخزون.`)) return; const r = await api(`invoices/${id}/void`, { date: localDay() < i.date ? i.date : localDay() }); await t.refresh(); toast(["أُلغيت الفاتورة", ...r.warnings].join("\n")); }),
      i.previous && btn("◄ السابقة", () => { closeTab(t, true); invoiceView(i.previous); }), i.next && btn("التالية ►", () => { closeTab(t, true); invoiceView(i.next); })),
      docFrame({
        right: [["حـ/المواد", out(i.entry?.[0]?.name ?? "")], [i.kind.startsWith("sale") ? "حـ/العميل" : "حـ/المورد", out(i.party ?? "عميل نقدي")], ["طريقة الدفع", out(i.paid >= i.total ? "نقدي" : "آجل")], ["الهاتف", out(i.party_phone ?? "")]],
        mid: [["المستودع", out(i.warehouse)], ["الفرع", out(i.branch ?? "")], ["العملة", out(i.currency)]], left: [["الرقم", out(String(i.number), "num")], ["المرجع", i.order_id ? btn(`${ORDER[i.order_kind]} ${i.order_number}`, () => orderView(i.order_id), "link") : out("")], ["التاريخ", out(i.date)], i.void_journal_id && h("p", { className: "bad stamp" }, "ملغاة")], memo: out(i.memo),
        grid: h("div", { className: "lines" }, table([["#", (l) => String(i.lines.indexOf(l) + 1)], ["رمز المادة", "code"], ["اسم المادة", lineName], ["الوحدة", "unit_name"], ["الكمية", (l) => withGift(l), 1], ["السعر الإفرادي", (l) => fmt(l.price), 1], i.lines.some((l) => l.discount) && ["الحسم", (l) => (l.discount ? fmt(l.discount) : ""), 1], i.tax > 0 && ["الضريبة %", (l) => String((l.tax_bp ?? i.tax_bp) / 100), 1], ["السعر الإجمالي", (l) => fmt(l.amount), 1], ["ملاحظة", "note"]], i.lines), entry),
        counts: [["عدد السجلات", out(String(i.lines.length))], ["الكميات", out(qty(i.lines.reduce((a, l) => a + l.qty + l.gift, 0)))], ["الإجمالي", out(fmt(i.gross))]], sums: [["الحسم", out(fmt(i.discount))], ...taxLines(i).map(([n, v]) => [n, out(fmt(v))])],
        nets: [["الصافي", out(fmt(i.total), "net")], ["المدفوع", out(fmt(i.paid))], ["الباقي", out(fmt(i.total - i.paid))]],
        strip: [i.balance_after !== undefined && ["الرصيد السابق", out(fmt(i.balance_before))], i.balance_after !== undefined && ["الرصيد بعد الفاتورة", out(fmt(i.balance_after))], ["منظم الفاتورة", out(i.user ?? "")], i.profit !== undefined && i.kind.startsWith("sale") && ["الربح", out(i.lines.some((l) => !l.cost) ? "غير معروف: مواد بلا تكلفة" : fmt(i.profit))]] }));
    if (printNow) { printNow = false; printOn(false); }
  }, `invoice${id}`);
}
/** A page with a search box above a list that reloads as you type. */
function listPage(title, key, extra, load) {
  open(title, async (page, t) => {
    const q = h("input", { type: "search", placeholder: "بحث" }), out = h("div"); let turn = 0, timer;
    const go = async () => { const mine = ++turn, r = await load(q.value, t); if (mine === turn) fill(out, ...[r].flat()); };
    q.oninput = () => { clearTimeout(timer); timer = setTimeout(() => run(null, go), 200); };
    t.go = go;
    fill(page, h("div", { className: "bar" }, h("h2", {}, title), q, extra?.(t), action("تحديث", go)), out);
    await go();
  }, key);
}
const capped = (rows, n) => rows.length >= n && h("p", { className: "mute" }, `تظهر أول ${n} نتيجة. استعمل البحث للوصول إلى غيرها.`);
const invoiceList = (kind) => listPage(KINDS[kind], `list-${kind}`, () => [excel(() => KINDS[kind]), can(kind) && btn("جديد", () => invoiceForm(kind), "go")], async (q) => {
  const rows = await api(`invoices?${query({ kind, q })}`);
  return [table([["الرقم", (r) => btn(String(r.number), () => invoiceView(r.id), "link")], ["التاريخ", "date"], typesOf(kind).length > 1 && ["النوع", "type"], ["الاسم", "party"], ["الفرع", "branch"], ["الإجمالي", (r) => fmt(r.total), 1], ["المدفوع", (r) => fmt(r.paid), 1], can("cost") && kind.startsWith("sale") && ["الربح", (r) => fmt(r.profit), 1], ["البيان", "memo"]], rows, { cls: (r) => (r.void ? "void" : "") }), capped(rows, 200)].filter(Boolean);
});

function voucherForm(kind, pre) {
  open(pre?.title ?? `${VOUCHER[kind]} جديد`, (page, t) => {
    const key = uuid(), head = docHead(), memo = h("input"), rows = [], body = h("tbody"), total = h("b", {}, "0.00"), general = kind === "journal", less = h("input", { inputMode: "decimal", ariaLabel: "الحسم", title: "يُخصم من الحساب مع المبلغ، ولا يدخل الصندوق", oninput: () => draw() });
    const cash = accountBox({ placeholder: B.accounts.cash ? "الصندوق الافتراضي" : "اختر الصندوق" });
    // Cheques are part of the voucher's amount; the rest is cash.
    const paper = [], paperBody = h("tbody"), split = h("span", { className: "mute" }), paperBox = h("div", { className: "wrap", hidden: true }, h("table", {}, h("thead", {}, h("tr", {}, ["رقم الشيك", "البنك", "صاحب الشيك", "الاستحقاق", "مبلغ الشيك", ""].map((x) => h("th", {}, x)))), paperBody));
    function addCheque() {
      const last = paper.at(-1), c = { number: h("input", { ariaLabel: "رقم الشيك" }), bank: h("input", { ariaLabel: "البنك", value: last?.bank.value ?? "" }), owner: h("input", { ariaLabel: "صاحب الشيك", value: last?.owner.value ?? "" }), due: h("input", { type: "date", ariaLabel: "الاستحقاق" }), amount: num("مبلغ الشيك") };
      const boxes = Object.values(c), tr = h("tr", {}, boxes.map((x) => h("td", {}, x)), h("td", {}, h("button", { type: "button", className: "x", ariaLabel: "حذف الشيك", onclick() { paper.splice(paper.indexOf(c), 1); tr.remove(); paperBox.hidden = !paper.length; draw(); } }, "×")));
      nextOnEnter(tr, addCheque); paper.push(c); paperBody.append(tr); paperBox.hidden = false; c.number.focus(); draw();
    }
    const draw = () => { try { const cheques = paper.reduce((a, c) => a + parse(c.amount.value), 0), whole = general ? 0 : rows.reduce((a, r) => a + parse(r.amount.value), 0); split.textContent = cheques ? `شيكات ${fmt(cheques)} · نقدًا ${fmt(whole - cheques)}` : ""; split.className = cheques > whole ? "bad" : "mute"; } catch { split.textContent = ""; } try { const s = (k) => rows.reduce((a, r) => a + parse(r[k].value), 0); if (general) { const d = s("debit") - s("credit"); total.textContent = `${fmt(s("debit"))}${d ? ` — الفرق ${fmt(d)}` : ""}`; total.className = d ? "bad" : ""; } else { const d = parse(less.value); total.textContent = `${fmt(s("amount"))}${d ? ` + حسم ${fmt(d)} = ${fmt(s("amount") + d)}` : ""}`; } } catch { total.textContent = "؟"; } };
    const num = (label) => h("input", { inputMode: "decimal", ariaLabel: label, oninput: draw });
    function add(focus, first) {
      const r = { note: h("input", { className: "wide", ariaLabel: "بيان السطر" }) };
      const cols = general ? [(r.debit = num("مدين")), (r.credit = num("دائن"))] : [(r.amount = num("المبلغ"))];
      r.acc = accountBox({ value: first?.account ?? null, onpick: (a) => a && cols[0].focus() });
      const tr = h("tr", {}, h("td", {}, r.acc.el), cols.map((c) => h("td", {}, c)), h("td", {}, r.note), h("td", {}, h("button", { type: "button", className: "x", ariaLabel: "حذف السطر", onclick() { rows.splice(rows.indexOf(r), 1); tr.remove(); draw(); } }, "×")));
      for (const c of [...cols, r.note]) c.onkeydown = (e) => { if (e.key !== "Enter") return; e.preventDefault(); const all = [...cols, r.note], n = all[all.indexOf(c) + 1]; n ? n.focus() : add(true); };
      if (first?.amount) r.amount.value = plain(first.amount);
      rows.push(r); body.append(tr); if (first) r.amount.select(), r.amount.focus(); else if (focus) r.acc.input.focus(); draw();
    }
    t.dirty = () => rows.some((r) => r.acc.id);
    t.save = action("حفظ (F9)", async () => {
      const used = rows.filter((r) => r.acc.id || [r.amount, r.debit, r.credit].some((x) => x?.value));
      if (!used.length) throw Error("أضف سطرًا واحدًا على الأقل");
      const r = await api("vouchers", { planId: pre?.planId, cheques: paper.length ? paper.map((c) => { if (!c.due.value) throw Error("أدخل تاريخ استحقاق كل شيك"); return { number: c.number.value, bank: c.bank.value, owner: c.owner.value, due: c.due.value, amount: parse(c.amount.value) }; }) : undefined, clientKey: key, kind, ...head.values(), memo: memo.value, discount: general ? undefined : parse(less.value), cashAccountId: general || B.user.cashAccountId ? null : cash.id, lines: used.map((r) => {
        if (!r.acc.id) throw Error("اختر الحساب في كل سطر");
        return { accountId: r.acc.id, memo: r.note.value, ...(general ? { debit: parse(r.debit.value), credit: parse(r.credit.value) } : { amount: parse(r.amount.value) }) };
      }) }, pre ? undefined : () => {
        const sums = used.map((r) => ({ id: r.acc.id, name: r.acc.input.value, v: general ? parse(r.debit.value) - parse(r.credit.value) : parse(r.amount.value) * (kind === "receipt" ? -1 : 1) })), owed = {};
        if (!general && less.value) sums.push({ ...sums[0], v: parse(less.value) * (kind === "receipt" ? -1 : 1) });
        if (head.cur.value == 1) for (const s of sums) owed[s.id] = (owed[s.id] ?? 0) + s.v;
        return { kind, title: VOUCHER[kind], date: head.date.value, party: [...new Set(sums.map((s) => s.name))].join("، "), total: sums.reduce((a, s) => a + Math.max(general ? s.v : Math.abs(s.v), 0), 0), owed };
      });
      if (r.queued) { closeTab(t, true); voucherForm(kind); return toast(KEPT); }
      closeTab(t, true); pre ? pre.done?.(r) : voucherForm(kind); toast(`حُفظ ${VOUCHER[kind]} رقم ${r.number}`);
    }, "go");
    fill(page, h("div", { className: "bar" }, h("h2", {}, t.title), t.save),
      h("div", { className: "bar" }, field("التاريخ", head.date), field("الفرع", head.branch), head.money, !general && !B.user.cashAccountId && can("all_accounts") && field("الصندوق", cash.el), !general && !pre?.planId && field("الحسم", less), field("البيان", memo)),
      h("div", { className: "wrap" }, h("table", {}, h("thead", {}, h("tr", {}, ["الحساب", ...(general ? ["مدين", "دائن"] : ["المبلغ"]), "البيان", ""].map((x) => h("th", {}, x)))), body)),
      h("div", { className: "totals" }, !pre?.planId && btn("إضافة سطر", () => add(true)), !general && btn("إضافة شيك", addCheque), h("div", {}, "المجموع ", total), split), paperBox);
    if (pre?.memo) memo.value = pre.memo;
    add(true, pre); if (general) add();
  });
}
function voucherView(id) {
  open("سند", async (page, t) => {
    const v = await api(`vouchers/${id}`), name = VOUCHER[v.kind], cash = v.kind !== "journal"; t.title = `${name} ${v.number}`; drawTabs();
    // On a receipt or payment, show whose account it is for; the other side is the cash and the cheques.
    const own = cash ? v.lines.filter((l) => (v.kind === "receipt" ? l.v < 0 : l.v > 0)) : v.lines, sum = own.reduce((a, l) => a + Math.max(cash ? Math.abs(l.v) : l.v, 0), 0), paper = v.cheques.reduce((a, c) => a + c.amount, 0), less = v.discount || 0, names = [...new Set(own.map((l) => l.name))], party = names.length === 1 ? names[0] : "";
    if (cash) t.print = () => run(null, () => onDesign.voucher(v, name, party, sum - less, () => print()));
    fill(page, h("div", { className: "bar noprint" }, h("h2", {}, t.title), btn("طباعة", () => (t.print ?? print)(), "noprint"), excel(() => t.title)),
      letterhead(name, { ...v, void_journal_id: v.void || null, party: party || "—" }),
      table([["الرقم", "code"], ["الحساب", "name"], ...(cash ? [["المبلغ", (l) => fmt(Math.abs(l.v)), 1]] : [["مدين", (l) => (l.v > 0 ? fmt(l.v) : ""), 1], ["دائن", (l) => (l.v < 0 ? fmt(-l.v) : ""), 1]]), ["البيان", "memo"]], own),
      v.cheques.length > 0 && table([["رقم الشيك", (c) => btn(c.number, () => chequeView(c.id), "link")], ["البنك", "bank"], ["صاحب الشيك", "owner"], ["الاستحقاق", "due"], ["المبلغ", (c) => fmt(c.amount), 1]], v.cheques),
      h("div", { className: "totals" }, (paper > 0 || less > 0) && h("div", {}, "نقدًا ", h("b", {}, fmt(sum - paper - less))), paper > 0 && h("div", {}, "شيكات ", h("b", {}, fmt(paper))), less > 0 && h("div", {}, "الحسم ", h("b", {}, fmt(less))), h("div", {}, "المجموع ", h("b", {}, fmt(sum)), ` ${v.currency}`)), signatures("المحاسب"));
  }, `voucher${id}`);
}

// ---------- cheques and instalments ----------
const CHEQUE = { held: "في الحافظة", deposited: "برسم التحصيل", collected: "محصّل", endorsed: "مظهّر", returned: "مرجع", issued: "لم يُصرف", paid: "مصروف", void: "ملغى" };
const dueCell = (c) => h("span", { className: ["held", "deposited", "issued"].includes(c.status) && c.due < localDay() ? "bad" : "" }, c.due);
/** Asks for the date, and the account when the step needs one. */
function stepDialog(step, name, ids, done) {
  const date = h("input", { type: "date", value: localDay(), required: true }), needs = ["collect", "pay", "endorse"].includes(step), who = step === "endorse" ? "تظهير إلى" : step === "collect" ? "حُصّل في (بنك أو صندوق)" : "صُرف من (بنك أو صندوق)";
  const acc = accountBox({ kind: step === "endorse" ? "supplier" : undefined, value: step === "endorse" ? null : B.accounts.bank });
  dialog(`${name}: ${ids.length === 1 ? "شيك واحد" : `${ids.length} شيكات`}`, [h("div", { className: "grid2" }, field("التاريخ", date), needs && field(who, acc.el)), step === "bounce" && h("p", { className: "mute" }, "يعود المبلغ دينًا على من أعطى الشيك.")],
    async () => { if (needs && !acc.id) throw Error("اختر الحساب"); await api("cheques", { step, ids, date: date.value, accountId: needs ? acc.id : null }); await done(); });
}
function chequeList(dir) {
  const inn = dir === "in", status = select([["open", "المفتوحة"], ["all", "الكل"], ...(inn ? ["held", "deposited", "collected", "endorsed", "returned"] : ["issued", "paid", "returned"]).map((s) => [s, CHEQUE[s]])].map(([id, name]) => ({ id, name })), "open"), until = h("input", { type: "date" });
  listPage(inn ? "الشيكات الواردة" : "الشيكات الصادرة", `cheques-${dir}`, (t) => { status.onchange = until.onchange = () => run(null, t.go); return [status, field("تستحق حتى", until), ...paperBtns()]; }, async (q, t) => {
    const { rows, accounts } = await api(`cheques?${query({ dir, q, status: status.value, until: until.value })}`), chosen = new Set(), total = h("span");
    const say = () => { const c = rows.filter((r) => chosen.has(r.id)); total.textContent = c.length ? `اخترت ${c.length} بمجموع ${fmt(c.reduce((a, r) => a + r.amount, 0))}` : "اختر شيكات لتنفيذ حركة عليها"; };
    const act = (step, name) => btn(name, () => { if (!chosen.size) return toast("اختر شيكًا واحدًا على الأقل", true); stepDialog(step, name, [...chosen], t.go); });
    say();
    return [can("cheque") && h("div", { className: "bar noprint" }, ...(inn ? [act("deposit", "إيداع للتحصيل"), act("collect", "تحصيل"), act("endorse", "تظهير لمورد"), act("bounce", "إرجاع")] : [act("pay", "صرف"), act("cancel", "إرجاع")]), total),
      table([can("cheque") && ["", (c) => h("input", { type: "checkbox", className: "noprint", ariaLabel: `اختيار الشيك ${c.number}`, onchange() { this.checked ? chosen.add(c.id) : chosen.delete(c.id); say(); } })], ["رقم الشيك", (c) => btn(c.number, () => chequeView(c.id), "link")], ["الاستحقاق", dueCell], [inn ? "من" : "إلى", "party"], ["البنك", "bank"], ["صاحب الشيك", "owner"], ["المبلغ", (c) => `${fmt(c.amount)}${c.currency === B.currencies[0].code ? "" : ` ${c.currency}`}`, 1], ["الحالة", (c) => h("span", { className: `tag ${["collected", "paid", "void"].includes(c.status) ? "closed" : c.status === "returned" ? "partial" : ""}` }, CHEQUE[c.status], c.status === "endorsed" ? ` إلى ${c.holder}` : "")]], rows, { empty: "لا توجد شيكات" }),
      h("div", {}, accounts.map((a) => h("p", { className: a.ledger === a.cheques ? "mute" : "warn" }, `${a.name}: رصيد الحساب ${fmt(a.ledger)}، والشيكات المفتوحة فيه ${fmt(a.cheques)}${a.ledger === a.cheques ? "" : " — يوجد فرق، راجع القيود اليدوية على هذا الحساب"}`))), capped(rows, 300)].filter(Boolean);
  });
}
function chequeView(id) {
  open("شيك", async (page, t) => {
    const c = await api(`cheques/${id}`); t.title = `شيك ${c.number}`; drawTabs();
    const live = c.events.some((e) => !e.undone);
    fill(page, h("div", { className: "bar" }, h("h2", {}, t.title, " ", h("span", { className: "tag" }, CHEQUE[c.status])), c.steps.map((s) => btn(s.name, () => stepDialog(s.id, s.name, [id], t.refresh))),
      live && can("cheque") && can("void_cheque") && action("تراجع عن آخر حركة", async () => { if (!confirm("سيُسجَّل قيد عكسي لآخر حركة على الشيك. هل تريد المتابعة؟")) return; const last = c.events.filter((e) => !e.undone).at(-1).date; await api(`cheques/${id}/undo`, { date: localDay() < last ? last : localDay() }); await t.refresh(); })),
      h("div", { className: "tiles" }, [["المبلغ", fmt(c.amount)], ["الاستحقاق", c.due], [c.dir === "in" ? "من" : "إلى", c.party], ["موجود الآن في", c.holder]].map(([n, v]) => h("div", {}, n, h("b", {}, v)))),
      h("p", {}, [c.bank, c.owner].filter(Boolean).join(" · ")), h("p", { className: "mute" }, c.received ? `${c.received.memo} بتاريخ ${c.received.date}` : "شيك قديم من كريستال"),
      table([["التاريخ", "date"], ["الحركة", "step"], ["المستخدم", "user"], ["", (e) => (e.undone ? "جرى التراجع عنها" : "")]], c.events, { cls: (e) => (e.undone ? "void" : ""), empty: "لا توجد حركات بعد" }));
  }, `cheque${id}`);
}
const planList = () => { const all = check("إظهار المكتملة والموقوفة", false); return listPage("الأقساط", "plans", (t) => { all.el.onchange = () => run(null, t.go); return [all.el, can("receipt") && btn("تقسيط جديد", () => planForm(), "go")]; }, async (q) => {
  const today = localDay(), rows = await api(`plans?${query({ q, date: today, all: all.on ? 1 : "" })}`);
  return [table([["العميل", (p) => btn(p.party, () => planView(p.id), "link")], ["الهاتف", "phone"], ["المبلغ", (p) => fmt(p.total), 1], ["المدفوع", (p) => fmt(p.paid), 1], ["الباقي", (p) => fmt(p.total - p.paid), 1], ["القسط القادم", (p) => (p.next ? h("span", { className: !p.closed && p.next.due < today ? "bad" : "" }, p.next.due) : "مكتمل")], ["المتأخر", (p) => (p.late ? h("span", { className: "bad" }, fmt(p.late)) : ""), 1]], rows, { cls: (p) => (p.closed ? "void" : ""), empty: "لا توجد أقساط مفتوحة", foot: rows.length ? ["المجموع", "", ...["total", "paid"].map((k) => rows.reduce((a, r) => a + r[k], 0)), rows.reduce((a, r) => a + r.total - r.paid, 0), "", rows.reduce((a, r) => a + r.late, 0)] : undefined }), capped(rows, 300)].filter(Boolean);
}); };
function addMonths(day, n) { const [y, m, d] = day.split("-").map(Number), last = new Date(Date.UTC(y, m + n, 0)).getUTCDate(); return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10); }
function planForm(pre) {
  open("تقسيط جديد", (page, t) => {
    const key = uuid(), who = accountBox({ kind: "customer", value: pre?.account ?? null }), total = h("input", { inputMode: "decimal", value: pre ? plain(pre.amount) : "" }), count = h("input", { type: "number", min: 1, max: 120, value: "6" }), every = h("input", { type: "number", min: 1, max: 12, value: "1" }), first = h("input", { type: "date", value: addMonths(localDay(), 1) }), memo = h("input", { value: pre?.memo ?? "" });
    const body = h("tbody"), rows = [], sum = h("b", {}, "0.00");
    const draw = () => { try { const v = rows.reduce((a, r) => a + parse(r.amount.value), 0); sum.textContent = fmt(v); sum.className = v === parse(total.value) ? "" : "bad"; } catch { sum.textContent = "؟"; } };
    const make = () => {
      const all = parse(total.value), n = Number(count.value); if (!all || !(n > 0 && n <= 120) || !first.value) throw Error("أدخل المبلغ وعدد الأقساط وتاريخ أولها");
      // Whole amounts; the last instalment takes what is left.
      const part = Math.max(Math.floor(all / n / 1000) * 1000, 0) || Math.floor(all / n / 10) * 10; rows.length = 0; body.replaceChildren();
      for (let i = 0; i < n; i++) { const r = { due: h("input", { type: "date", value: addMonths(first.value, i * Number(every.value)), ariaLabel: "تاريخ القسط" }), amount: h("input", { inputMode: "decimal", value: plain(i === n - 1 ? all - part * (n - 1) : part), ariaLabel: "مبلغ القسط", oninput: draw }) }; rows.push(r); body.append(h("tr", {}, h("td", {}, String(i + 1)), h("td", {}, r.due), h("td", {}, r.amount))); }
      draw();
    };
    t.dirty = () => rows.length > 0;
    t.save = action("حفظ (F9)", async () => { if (!who.id) throw Error("اختر العميل"); if (!rows.length) make(); const r = await api("plans", { clientKey: key, date: localDay(), accountId: who.id, invoiceId: pre?.invoiceId, branchId: B.user.branchId ?? pre?.branchId, total: parse(total.value), memo: memo.value, lines: rows.map((x) => ({ due: x.due.value, amount: parse(x.amount.value) })) }); closeTab(t, true); planView(r.id); toast("حُفظ التقسيط"); }, "go");
    fill(page, h("div", { className: "bar" }, h("h2", {}, t.title), t.save), h("p", { className: "mute" }, "التقسيط جدول مواعيد لدين موجود على العميل، ولا يضيف دينًا جديدًا."),
      h("div", { className: "bar" }, field("العميل", who.el), field("المبلغ", total), field("عدد الأقساط", count), field("كل كم شهر", every), field("أول قسط", first), field("البيان", memo), action("توزيع", make)),
      h("div", { className: "wrap" }, h("table", {}, h("thead", {}, h("tr", {}, ["القسط", "التاريخ", "المبلغ"].map((x) => h("th", {}, x)))), body)), h("div", { className: "totals" }, h("div", {}, "المجموع ", sum)));
    if (pre) make(); (pre ? count : who.input).focus();
  });
}
function planView(id) {
  open("تقسيط", async (page, t) => {
    const p = await api(`plans/${id}`), today = localDay(); t.title = `تقسيط: ${p.party}`; drawTabs();
    fill(page, h("div", { className: "bar noprint" }, h("h2", {}, t.title), !p.closed && p.next && can("receipt") && btn("قبض قسط", () => voucherForm("receipt", { title: `قبض قسط: ${p.party}`, planId: id, account: { id: p.account_id, name: p.party }, amount: p.next.amount - p.next.paid, memo: `قسط ${p.party}`, done: () => planView(id) }), "go"), ...paperBtns(),
      p.next && can("receipt") && action(p.closed ? "إعادة فتح" : "إيقاف", async () => { if (!p.closed && !confirm("يتوقف التذكير بالأقساط الباقية، ويبقى الدين على العميل كما هو. هل تريد المتابعة؟")) return; await api(`plans/${id}/close`, { closed: !p.closed }); await t.refresh(); })),
      letterhead("تقسيط", { number: p.id, date: p.date, party: p.party, party_phone: p.phone, memo: p.memo }, [p.invoice_id && btn(`فاتورة بيع ${p.invoice}`, () => invoiceView(p.invoice_id), "link noprint")]),
      table([["الاستحقاق", "due"], ["القسط", (l) => fmt(l.amount), 1], ["المدفوع", (l) => (l.paid ? fmt(l.paid) : ""), 1], ["الحالة", (l) => (l.paid === l.amount ? "مدفوع" : l.due < today && !p.closed ? h("span", { className: "bad" }, "متأخر") : l.paid ? "مدفوع جزئيًا" : "لم يستحق"), 0]], p.lines),
      h("div", { className: "totals" }, [["المبلغ", p.total], ["المدفوع", p.paid], ["الباقي", p.total - p.paid]].map(([n, v]) => h("div", {}, `${n} `, h("b", {}, fmt(v))))),
      p.payments.length > 0 && h("div", { className: "noprint" }, h("h2", {}, "الدفعات"), table([["السند", (r) => btn(r.number, () => voucherView(r.id), "link")], ["التاريخ", "date"], ["المبلغ", (r) => fmt(r.amount), 1], ["البيان", "memo"]], p.payments, { cls: (r) => (r.void ? "void" : "") })));
  }, `plan${id}`);
}

// ---------- results and closing ----------
const stockNote = (s) => `قُدّرت من أرصدة البرنامج ${COST_BY[s.method] ? `حسب «${COST_BY[s.method]}»` : "بمتوسط التكلفة"}${s.negative ? `. ${s.negative} مادة رصيدها سالب` : ""}${s.unknown ? `، و${s.unknown} مادة بلا تكلفة معروفة` : ""}.`;
/** Profit for a given closing stock: income less expenses, plus the change in stock. */
const profitOf = (r, stock) => stock - r.openingStock - r.rows.reduce((a, x) => a + x.v, 0);
const lastYearEnd = () => { const y = localDay().slice(0, 4); return localDay().endsWith("12-31") ? localDay() : `${y - 1}-12-31`; };
function incomeStatement() {
  open("قائمة الدخل", (page) => {
    const out = h("div", { className: "page" }), date = h("input", { type: "date", value: localDay() }), stock = h("input", { inputMode: "decimal", placeholder: "تقدير البرنامج" });
    const go = async () => {
      const r = await api(`results?${query({ date: date.value })}`), end = r.closed ? r.closed.stock : stock.value.trim() ? parse(stock.value) : r.stock.net, inc = r.rows.filter((x) => x.kind === "income"), exp = r.rows.filter((x) => x.kind === "expense"), sum = (l, s) => l.reduce((a, x) => a + s * x.v, 0), profit = profitOf(r, end);
      const row = (name, v, cls) => ({ name, v, cls });
      fill(out, h("div", {}, h("h2", {}, "قائمة الدخل"), h("p", { className: "mute" }, `${B.company} — ${r.from ? `بعد ${r.from}` : "من البداية"} حتى ${r.date}${r.closed ? " (سنة مقفلة)" : ""}`)),
        table([["البيان", "name"], ["المبلغ", (x) => (x.v === null ? "" : fmt(x.v)), 1]], [row("الإيرادات", null, "sum"), ...inc.map((x) => row(`${x.code} — ${x.name}`, -x.v)), row("مجموع الإيرادات", sum(inc, -1), "sum"),
          row("المشتريات والمصروفات", null, "sum"), ...exp.map((x) => row(`${x.code} — ${x.name}`, x.v)), row("مجموع المشتريات والمصروفات", sum(exp, 1), "sum"), row("بضاعة أول المدة", r.openingStock), row("بضاعة آخر المدة", end), row(profit < 0 ? "صافي الخسارة" : "صافي الربح", profit, "sum")], { cls: (x) => x.cls ?? "" }),
        !r.closed && !stock.value.trim() && h("p", { className: r.stock.negative || r.stock.unknown ? "warn" : "mute" }, `بضاعة آخر المدة تقديرية: ${stockNote(r.stock)} اكتب قيمة الجرد الفعلي للحصول على ربح دقيق.`));
    };
    fill(page, h("div", { className: "bar noprint" }, h("h2", {}, "قائمة الدخل"), field("حتى تاريخ", date), field("بضاعة آخر المدة", stock), action("عرض", go, "go"), ...paperBtns()), out);
    return go();
  }, "income");
}
function balanceSheet() {
  open("الميزانية العمومية", (page) => {
    const out = h("div", { className: "page" }), date = h("input", { type: "date", value: localDay() }), stock = h("input", { inputMode: "decimal", placeholder: "تقدير البرنامج" }), depth = select([2, 3, 4].map((n) => ({ id: n, name: `المستوى ${n}` })), 2);
    const go = async () => {
      const [r, all] = await Promise.all([api(`results?${query({ date: date.value })}`), api(`trial?${query({ to: date.value })}`)]), end = r.closed ? r.closed.stock : stock.value.trim() ? parse(stock.value) : r.stock.net;
      // Before closing, show the stock and the profit as they would stand if the period ended now.
      const profit = r.closed ? 0 : profitOf(r, end), change = r.closed ? 0 : end - r.openingStock;
      for (const a of all) if (a.id === r.stockAccount) a.debit += change;
      const roots = rollUp(all, ["opening", "debit", "credit"]), max = Number(depth.value), side = (keep, sign) => { const rows = []; const visit = (x) => { const v = x.opening + x.debit - x.credit; if (v) { rows.push({ name: h("span", { style: `padding-inline-start:${x.level * 20}px` }, x.name), v: sign * v, cls: x.level ? "" : "sum" }); if (x.level + 1 < max) x.kids.forEach(visit); } }; roots.filter(keep).forEach(visit); return rows; };
      const total = (keep, sign) => roots.filter(keep).reduce((a, x) => a + sign * (x.opening + x.debit - x.credit), 0), isA = (x) => x.kind === "asset", isL = (x) => x.kind === "liability" || x.kind === "equity", cols = [["البيان", "name"], ["المبلغ", (x) => fmt(x.v), 1]];
      const a = total(isA, 1), l = total(isL, -1) + profit;
      fill(out, h("div", {}, h("h2", {}, "الميزانية العمومية"), h("p", { className: "mute" }, `${B.company} — كما في ${r.date}`)),
        table(cols, side(isA, 1), { cls: (x) => x.cls, foot: ["مجموع الموجودات", a] }), table(cols, [...side(isL, -1), ...(r.closed ? [] : [{ name: profit < 0 ? "خسارة الفترة غير المقفلة" : "ربح الفترة غير المقفلة", v: profit, cls: "" }])], { cls: (x) => x.cls, foot: ["مجموع المطاليب وحقوق الملكية", l] }),
        a !== l && h("p", { className: "bad" }, `الميزانية غير متطابقة: الفرق ${fmt(a - l)}`), !r.closed && !stock.value.trim() && h("p", { className: "mute" }, `بضاعة آخر المدة تقديرية: ${stockNote(r.stock)}`));
    };
    fill(page, h("div", { className: "bar noprint" }, h("h2", {}, "الميزانية العمومية"), field("كما في", date), field("بضاعة آخر المدة", stock), field("التفصيل", depth), action("عرض", go, "go"), ...paperBtns()), out);
    return go();
  }, "balance");
}
function yearClose() {
  open("إقفال السنة", async (page, t) => {
    const date = h("input", { type: "date", value: lastYearEnd() }), stock = h("input", { inputMode: "decimal", placeholder: "قيمة الجرد" }), out = h("div", { className: "page" }), done = await api("closings"); let r = null;
    const draw = () => {
      if (!r) return; let v = null; try { v = stock.value.trim() ? parse(stock.value) : null; } catch { /* shown on saving */ }
      const late = r.importedAt && r.importedAt < r.date;
      fill(out, h("div", { className: "tiles" }, [["الإيرادات", fmt(-r.rows.filter((x) => x.kind === "income").reduce((a, x) => a + x.v, 0))], ["المشتريات والمصروفات", fmt(r.rows.filter((x) => x.kind === "expense").reduce((a, x) => a + x.v, 0))], ["بضاعة أول المدة", fmt(r.openingStock)], ["صافي الربح", v === null ? "أدخل قيمة الجرد" : fmt(profitOf(r, v))]].map(([n, x]) => h("div", {}, n, h("b", {}, x)))),
        h("p", {}, `تقدير البرنامج لقيمة البضاعة: ${fmt(r.stock.net)}، أو ${fmt(r.stock.positive)} إذا أُهملت الأرصدة السالبة. ${stockNote(r.stock)}`),
        late && h("p", { className: "bad" }, `بيانات كريستال مستوردة حتى ${r.importedAt} فقط. أعد الاستيراد بعد آخر يوم عمل فيه قبل الإقفال، وإلا نقص الربح ما بعد هذا التاريخ.`));
    };
    const look = async () => { r = await api(`results?${query({ date: date.value })}`); draw(); };
    date.onchange = () => run(null, look); stock.oninput = draw;
    fill(page, h("h2", {}, "إقفال السنة"), h("p", { className: "mute" }, "يصفّر حسابات الإيرادات والمشتريات والمصروفات، ويسجّل بضاعة آخر المدة، ويرحّل الربح إلى حساب خاص بالسنة، ثم يقفل الفترة. لا تتغير أرصدة العملاء والموردين والصناديق."),
      h("div", { className: "bar" }, field("نهاية السنة", date), field("بضاعة آخر المدة (من الجرد)", stock), action("إقفال السنة", async () => {
        await look(); if (!stock.value.trim()) throw Error("أدخل قيمة بضاعة آخر المدة من الجرد");
        const v = parse(stock.value); if (!confirm(`إقفال السنة حتى ${date.value}
بضاعة آخر المدة: ${fmt(v)}
${profitOf(r, v) < 0 ? "الخسارة" : "الربح"}: ${fmt(Math.abs(profitOf(r, v)))}

هل تريد المتابعة؟`)) return;
        await api("closings", { date: date.value, today: localDay(), stock: v }); await reboot(); await t.refresh(); toast("أُقفلت السنة");
      }, "go")), out, done.length > 0 && h("div", {}, h("h2", {}, "السنوات المقفلة"), table([["حتى", "date"], ["بضاعة آخر المدة", (c) => fmt(c.stock), 1], ["الربح", (c) => fmt(c.profit), 1], ["", (c) => (c.reopened ? "أُعيد فتحها" : action("إعادة فتح", async () => { if (!confirm("يُعكس قيد الإقفال وتُفتح الفترة من جديد، لإضافة مستندات متأخرة. عليك إقفالها مرة أخرى بعد ذلك. هل تريد المتابعة؟")) return; await api(`closings/${c.id}/reopen`, {}); await reboot(); await t.refresh(); }, "link"))]], done, { cls: (c) => (c.reopened ? "void" : "") })));
    await look();
  }, "close");
}
const voucherList = (kind) => listPage(`سجل: ${VOUCHER[kind]}`, `v-${kind}`, () => can(kind) && btn("جديد", () => voucherForm(kind), "go"), async (q, t) => {
  const rows = await api(`vouchers?${query({ kind, q })}`);
  return [table([["الرقم", (r) => btn(r.number || "عرض", () => voucherView(r.id), "link")], ["التاريخ", "date"], ["الحسابات", "accounts"], ["المبلغ", (r) => fmt(r.total - (r.discount || 0)), 1], kind !== "journal" && ["الحسم", (r) => (r.discount ? fmt(r.discount) : ""), 1], ["الفرع", "branch"], ["البيان", "memo"],
    can(`void_${kind}`) && ["", (r) => !r.void && !r.imported && action("إلغاء", async () => { if (!confirm(`هل تريد إلغاء السند رقم ${r.number}؟`)) return; await api(`vouchers/${r.id}/void`, { date: localDay() < r.date ? r.date : localDay() }); toast("أُلغي السند"); await t.go(); })]], rows, { cls: (r) => (r.void ? "void" : "") }), capped(rows, 200)].filter(Boolean);
});

const itemList = () => listPage("المواد", "items", (t) => can("items") && btn("مادة جديدة", () => itemDialog(null, t.go), "go"), async (q, t) => {
  const rows = await api(`find/items?${query({ q, all: 1 })}`);
  return [table([["الرقم", "code"], ["المادة", (r) => (r.variants ? h("span", {}, r.name, " ", can("items") ? btn(`${r.variants} لون ومقاس`, () => variants.manage(r.id, t.go), "link") : h("small", { className: "mute" }, `${r.variants} لون ومقاس`)) : r.name)], ["الوحدات", (r) => r.units.map((u) => (u.factor === 1000 ? u.name : `${u.name} = ${qty(u.factor)}`)).join("، ")], ["سعر البيع", (r) => fmt(r.units[0].price), 1], can("cost") && ["الكلفة", (r) => (r.avg_cost === null ? "غير معروف" : fmt(r.avg_cost)), 1],
    can("quantity") && ["الرصيد", (r) => h("span", { className: r.stock < 0 ? "bad" : r.reorder_qty && r.stock <= r.reorder_qty ? "warn" : "" }, qty(r.stock)), 1],
    ["", (r) => h("span", {}, can("items") && btn("تعديل", () => itemDialog(r, t.go), "link"), can("stock_reports") && btn("الحركة", () => movement(r), "link"))]], rows, { cls: (r) => (r.active ? "" : "void") }), capped(rows, 300)].filter(Boolean);
});
const itemDialog = (it, done) => itemCard(it?.id, done);
const OFFER = { percent: "خصم بالنسبة", price: "سعر خاص", gift: "هدية من المادة نفسها" }, OFFER_STATUS = { on: "سارٍ", soon: "لم يبدأ", ended: "انتهى", off: "موقوف" };
const offerText = (o) => `عند شراء ${qty(o.min_qty)} ${o.unit}: ${o.kind === "percent" ? `خصم ${o.value / 100}%` : o.kind === "price" ? `السعر ${fmt(o.value)}` : `${qty(o.value)} ${o.unit} هدية`}`;
const offerList = () => listPage("العروض", "offers", (t) => btn("عرض جديد", () => offerDialog(null, t.go), "go"), async (q, t) => {
  const rows = await api(`offers?${query({ q, date: localDay() })}`);
  return [table([["العرض", "name"], ["المادة", "item"], ["التفاصيل", offerText], ["للزبائن", (o) => o.level ?? "الكل"], ["من", "date_from"], ["إلى", "date_to"], ["الحالة", (o) => h("span", { className: `tag ${o.status === "on" ? "" : "closed"}` }, OFFER_STATUS[o.status])], ["مرات البيع", (o) => String(o.used), 1], ["", (o) => action("تعديل", async () => offerDialog(o, t.go, (await api(`find/items?${query({ q: o.item_code, all: 1 })}`)).find((x) => x.id === o.item_id)), "link")]], rows, { empty: "لا توجد عروض" }), capped(rows, 200)].filter(Boolean);
});
function offerDialog(o, done, it) {
  const name = h("input", { value: o?.name ?? "", required: true }), kind = select(Object.entries(OFFER).map(([id, n]) => ({ id, name: n })), o?.kind ?? "gift"), unit = h("select"), min = h("input", { value: plain(o?.min_qty ?? 1000), inputMode: "decimal" });
  const value = h("input", { value: o ? (o.kind === "percent" ? String(o.value / 100) : plain(o.value)) : "", inputMode: "decimal", required: true }), title = h("span"), level = select(B.levels, o?.level_id, "كل الزبائن");
  const from = h("input", { type: "date", value: o?.date_from ?? localDay(), required: true }), to = h("input", { type: "date", value: o?.date_to ?? "", required: true }), active = check("فعّال", o?.active ?? true);
  const units = (x) => fill(unit, (x?.units ?? []).map((u) => h("option", { value: u.id, selected: u.id === o?.unit_id }, u.name)));
  const item = combo(() => "find/items?", units, { value: it && { id: it.id, name: it.name } }); units(it);
  (kind.onchange = () => { title.textContent = { percent: "نسبة الخصم %", price: "السعر الخاص للوحدة", gift: "الكمية الهدية" }[kind.value]; })();
  dialog(o ? "تعديل عرض" : "عرض جديد", [h("div", { className: "grid2" }, field("اسم العرض", name), field("المادة", item.el), field("نوع العرض", kind), field("الوحدة", unit), field("عند شراء كمية", min), field(title, value), field("للزبائن بمستوى سعر", level), field("من تاريخ", from), field("إلى تاريخ", to)), active.el,
    h("p", { className: "mute" }, "يُقترح العرض تلقائيًا في الطلبيات وفواتير البيع، ويمكن للبائع تعديل السطر. تتكرر الهدية: إذا كانت 1 لكل 10 فإن 20 تعطي 2. وإذا انطبق أكثر من عرض اختير الأوفر للزبون.")],
    async () => { if (!item.id) throw Error("اختر المادة"); await api("offers", { id: o?.id, name: name.value, kind: kind.value, itemId: item.id, unitId: Number(unit.value), minQty: parse(min.value), value: kind.value === "percent" ? parse(value.value, 2) : parse(value.value), levelId: Number(level.value) || null, dateFrom: from.value, dateTo: to.value, active: active.on }); await done(); });
}
function expiryList() {
  const days = h("input", { type: "number", min: 0, max: 3650, value: "90", size: 5 }), wh = select(B.warehouses, B.user.warehouseId, "كل المستودعات"); wh.disabled = !!B.user.warehouseId;
  listPage("تواريخ الصلاحية", "expiry", (t) => { days.oninput = wh.onchange = () => run(null, t.go); return [field("خلال أيام", days), wh, ...paperBtns()]; }, async (q) => {
    const today = localDay(), rows = await api(`expiry?${query({ q, warehouseId: wh.value, until: localDay(new Date(Date.now() + (Number(days.value) || 0) * 864e5)) })}`);
    return table([["الصلاحية", (r) => (r.expiry ? h("span", { className: r.expiry < today ? "bad" : "" }, r.expiry, r.expiry < today ? " (منتهية)" : "") : h("span", { className: "warn" }, "غير مسجلة"))], ["الرقم", "code"], ["المادة", "name"], ["المستودع", "warehouse"], ["الكمية", (r) => qty(r.qty), 1], ["الوحدة", "unit"]], rows, { empty: "لا توجد مواد تنتهي خلال هذه المدة" });
  });
}
const serialList = () => listPage("تتبع رقم تسلسلي", "serials", null, async (q) => table([["الرقم التسلسلي", "code"], ["المادة", "name"], ["التاريخ", "date"], ["الحركة", (r) => (r.invoice_id ? btn(r.memo, () => invoiceView(r.invoice_id), "link") : r.memo)], ["الاسم", "party"], ["المستودع", "warehouse"], ["", (r) => (r.qty > 0 ? "دخل" : "خرج")]], await api(`serials?${query({ q })}`), { empty: q ? "لا توجد نتائج" : "اكتب الرقم التسلسلي أو جزءًا منه" }));

// ---------- customer and supplier cards ----------
const PARTY = { customer: ["عميل", "العملاء", "عميل جديد"], supplier: ["مورد", "الموردون", "مورد جديد"] };
const partyList = (kind) => {
  const group = select(B.groups, undefined, "كل المجموعات"), agent = select(B.agents, undefined, "كل المندوبين");
  group.ariaLabel = "المجموعة"; agent.ariaLabel = "المندوب";
  return listPage(PARTY[kind][1], `p-${kind}`, (t) => { group.onchange = agent.onchange = () => run(null, t.go); return [B.groups.length > 0 && group, B.agents.length > 0 && agent, can("parties") && btn(PARTY[kind][2], () => partyDialog(kind, null, t.go), "go"), ...paperBtns()].filter(Boolean); }, async (q, t) => {
    const rows = await api(`parties?${query({ kind, q, group: group.value, agent: agent.value })}`), some = (k) => rows.some((r) => r[k]);
    return [table([["الرقم", "code"], ["الاسم", (r) => btn(r.name, () => partyCard(kind, r.id), "link")], some("phone") && ["الهاتف", "phone"], some("mobile") && ["الجوال", "mobile"], some("city") && ["المدينة", "city"], some("region") && ["المنطقة", "region"], some("address") && ["العنوان", "address"], some("group_name") && ["المجموعة", "group_name"], some("agent_name") && ["المندوب", "agent_name"], (can("reports") || can("balance")) && ["الرصيد", (r) => fmt(r.balance), 1],
      ["", (r) => h("span", { className: "noprint" }, can("reports") && btn("كشف حساب", () => statement(r), "link"), " ", can("parties") && btn("تعديل", () => editParty(kind, r.id, t.go), "link"))]], rows, { cls: (r) => (r.active ? "" : "void") }), capped(rows, 300)].filter(Boolean);
  });
};
/** Pages behind a row of tabs; with side, the tabs stand in a column as on the edit card. */
function tabbed(pages, side, first = 0) {
  pages = pages.filter(Boolean);
  const heads = pages.map(([name], i) => h("button", { type: "button", role: "tab", onclick: () => pick(i) }, name)), pick = (n) => pages.forEach(([, body], i) => { body.hidden = i !== n; heads[i].ariaSelected = String(i === n); });
  pick(first);
  return h("div", { className: side ? "sidetabs" : "toptabs" }, h("div", { className: "theads", role: "tablist" }, heads), h("div", { className: "tbody" }, pages.map(([, body]) => body)));
}
const tabPage = (...rows) => h("div", { className: "fbox" }, rowsOf(rows));
const pairOf = (a, b) => h("span", { className: "duo" }, a, b);
/** Reads one card after another, in the order of the account numbers. */
function partyCard(kind, id) {
  open(`بطاقة ${PARTY[kind][0]}`, async (page, t) => {
    if (!t.sized) { t.sized = true; t.win.style.width = "min(720px, 98%)"; }
    let p = null; const body = h("div", { className: "pcard" }), money = can("reports") || can("balance"), v = (x) => out(x || "");
    const nav = (pic, name, go) => h("button", { type: "button", className: "nav", title: name, ariaLabel: name, onclick: () => run(null, () => load(go)) }, small(pic)), need = (fn) => () => (p ? fn(p) : toast("لا توجد بطاقة", true));
    const load = async (go) => {
      p = await api(`card?${query({ kind, id: p?.id ?? id, go })}`);
      if (!p) return fill(body, h("p", { className: "mute" }, "لا توجد بطاقات بعد. اضغط «جديد»."));
      fill(body, h("fieldset", {}, h("legend", {}, "معلومات عامة"), tabPage(["الاسم", v(p.name)], ["الشركة", v(p.company)], ["المهنة", v(p.work)], ["المجموعة", v(p.group_name)], ["الحساب المقابل", out(`${p.code} - ${p.name}`)],
          ["نسبة الحسم", out(`${p.discount_bp / 100}%`)], ["نمط التسعير", out(p.level_name ?? B.levels[0].name)], ["حد الأعلى للدين", out(p.credit_limit ? fmt(p.credit_limit) : "بلا حد")], ["المندوب", v(p.agent_name)], money && ["الرصيد الحالي", out(fmt(p.balance), p.balance < 0 ? "bad" : "")],
          (!p.active || p.both || p.no_credit) && h("div", {}, !p.active && h("span", { className: "tag closed" }, "غير نشط"), " ", p.both ? h("span", { className: "tag" }, kind === "customer" ? "يعامل كمورد" : "يعامل كعميل") : "", " ", p.no_credit ? h("span", { className: "tag partial" }, "البيع الآجل ممنوع") : ""))),
        tabbed([["العنوان", tabPage(["الدولة", v(p.country)], ["المدينة", v(p.city)], ["المنطقة", v(p.region)], ["الشارع", v(p.street)], ["هاتف", pairOf(v(p.phone), v(p.phone2))], ["جوال", pairOf(v(p.mobile), v(p.mobile2))], ["فاكس", v(p.fax)], ["صندوق البريد", v(p.pobox)], ["بريد إلكتروني", v(p.email)], ["موقع ويب", v(p.web)])],
          ["عنوان تفصيلي", h("p", { className: "longtext" }, p.address || "لا يوجد عنوان تفصيلي")], ["خيارات", tabPage(["الاسم اللاتيني", v(p.latin)], ["الرقم الضريبي", v(p.tax_number)], ["حد التنبيه", out(p.alert_limit ? fmt(p.alert_limit) : "بلا حد")], ["طريقة الدفع", out({ cash: "نقدي", credit: "آجل" }[p.pay] ?? "حسب الفاتورة")], ["معفى من الضرائب", out(p.tax_exempt ? "نعم" : "لا")], ["رسالة تنبيه", v(p.alert_msg)])], ["ملاحظة", h("p", { className: "longtext" }, p.notes || "لا توجد ملاحظات")]]),
        h("div", { className: "mute full" }, `بطاقة ${p.position} من ${p.total}`));
    };
    const find = accountBox({ kind, placeholder: "بحث عن بطاقة", clear: true, onpick: (a) => a && run(null, async () => { p = a; await load(); }) });
    const edit = can("parties");
    fill(page, h("div", { className: "bar" }, h("h2", {}, PARTY[kind][1]), find.el, edit && btn("جديد", () => partyDialog(kind, null, async (n) => { p = n; await load(); })), edit && btn("تعديل", need(() => partyDialog(kind, p, () => load()))),
      edit && action("حذف", async () => { if (!p || !confirm(`هل تريد حذف بطاقة «${p.name}»؟`)) return; await api(`parties/${p.id}/delete`, {}); toast("حُذفت البطاقة"); const gone = p; await load("prev"); if (p?.id === gone.id) { p = null; id = null; await load("first"); } }), can("reports") && btn("كشف حساب", need(() => statement(p))),
      nav("first", "الأولى", "first"), nav("back", "السابقة", "prev"), nav("fore", "التالية", "next"), nav("last", "الأخيرة", "last")), body);
    await load();
  }, `card-${kind}`);
}
const editParty = async (kind, id, done) => run(null, async () => partyDialog(kind, await api(`card?${query({ kind, id })}`), done));
/** The edit card: name on top, pages at the side. */
function partyDialog(kind, p, done) {
  kind = p?.kind ?? kind;
  const customer = kind === "customer", box = (k, over = {}) => h("input", { value: p?.[k] ?? "", autocomplete: "off", ...over }), num = (v) => h("input", { inputMode: "decimal", value: v, className: "num" }), area = (k) => h("textarea", { rows: 6, className: "note", value: p?.[k] ?? "" });
  const f = { name: box("name", { required: true }), latin: box("latin"), company: box("company"), work: box("work"), taxNumber: box("tax_number"), notes: area("notes"), country: box("country"), city: box("city"), region: box("region"), street: box("street"), address: area("address"),
    phone: box("phone", { inputMode: "tel" }), phone2: box("phone2", { inputMode: "tel", ariaLabel: "هاتف 2" }), mobile: box("mobile", { inputMode: "tel" }), mobile2: box("mobile2", { inputMode: "tel", ariaLabel: "جوال 2" }), fax: box("fax"), pobox: box("pobox"), email: box("email"), web: box("web"), alertMsg: box("alert_msg") };
  f.phone.ariaLabel = "هاتف"; f.mobile.ariaLabel = "جوال";
  const limit = num(plain(p?.credit_limit ?? 0)), alertAt = num(plain(p?.alert_limit ?? 0)), off = num(String((p?.discount_bp ?? 0) / 100)), idle = check("غير نشط", p ? !p.active : false), exempt = check("معفاة من الضرائب", !!p?.tax_exempt), both = check(customer ? "يعامل كمورد" : "يعامل كعميل", !!p?.both), noCredit = check("منع البيع الآجل", !!p?.no_credit);
  const level = select(B.levels.slice(1), p?.price_level_id, B.levels[0].name), pay = select([{ id: "cash", name: "نقدي" }, { id: "credit", name: "آجل" }], p?.pay, "حسب الفاتورة");
  // A group or salesperson can be added without leaving the card.
  const list = (type, rows, value) => { const s = select(rows, value, "<بلا>"), add = h("button", { type: "button", className: "dots", title: "إضافة", ariaLabel: `إضافة ${LISTS[type][1]}`, onclick: () => run(add, async () => { const name = prompt(`اسم ${LISTS[type][1]}`)?.trim(); if (!name) return; const r = await api("lists", { type, name }); await reboot(); s.append(h("option", { value: r.id, selected: true }, name)); }) }, "…"); return { s, el: h("span", { className: "withdots" }, s, add) }; };
  const group = list("group", B.groups, p?.group_id), agent = list("agent", B.agents, p?.agent_id);
  const general = h("div", { className: "cols2" },
    tabPage(idle.el, ["الشركة", f.company], ["المهنة", f.work], ["الرقم الضريبي", f.taxNumber], ["المجموعة", group.el], p && ["الحساب الأب", out(p.parent ?? "")], ["الحساب المقابل", out(p?.code ?? "تلقائي")], ["ملاحظات", f.notes]),
    tabPage(customer && ["نسبة الحسم %", off], customer && ["نمط التسعير", level], both.el, ["حد الأعلى للدين", limit], customer && ["حد التنبيه", alertAt], ["المندوب", agent.el], exempt.el, ["طريقة الدفع", pay], p?.balance !== undefined && ["الرصيد الحالي", out(fmt(p.balance))], h("p", { className: "mute" }, "0 في الحدود يعني بلا حد.")));
  const d = dialog(p ? `${PARTY[kind][1]}: ${p.name}` : PARTY[kind][2], [h("div", { className: "topname" }, rowsOf([["الاسم", f.name], ["الاسم اللاتيني", f.latin]])),
    tabbed([["عام", general], ["العنوان", h("div", { className: "cols2" }, tabPage(["الدولة", f.country], ["المدينة", f.city], ["المنطقة", f.region], ["الشارع", f.street], ["عنوان تفصيلي", f.address]), tabPage(["هاتف", pairOf(f.phone, f.phone2)], ["جوال", pairOf(f.mobile, f.mobile2)], ["فاكس", f.fax], ["صندوق البريد", f.pobox], ["بريد إلكتروني", f.email], ["موقع ويب", f.web]))],
      customer && ["خيارات", tabPage(noCredit.el, h("p", { className: "mute" }, "من له صلاحية «تجاوز سقف دين العميل» يستطيع البيع له آجلًا مع تنبيه."), ["رسالة تنبيه", f.alertMsg], h("p", { className: "mute" }, "تظهر الرسالة للبائع عند اختيار العميل في الفاتورة."))]], true)],
    async () => {
      const r = await api("parties", { id: p?.id, kind, ...Object.fromEntries(Object.entries(f).map(([k, x]) => [k, x.value])), creditLimit: parse(limit.value), alertLimit: parse(alertAt.value), discountBp: parse(off.value, 2), priceLevelId: Number(level.value) || null, groupId: Number(group.s.value) || null, agentId: Number(agent.s.value) || null, pay: pay.value, taxExempt: exempt.on, both: both.on, noCredit: noCredit.on, active: !idle.on });
      await done?.(r);
    }, "تطبيق");
  d.classList.add("cardform"); f.name.focus();
}
const LISTS = { group: ["مجموعات العملاء", "المجموعة", "groups"], agent: ["المندوبون", "المندوب", "agents"] };
function listsPage(type) {
  const [title, , key] = LISTS[type], edit = (r, t) => { const name = h("input", { value: r?.name ?? "", required: true }); dialog(r ? `تعديل: ${r.name}` : title, h("div", { className: "grid2" }, field("الاسم", name)), async () => { await api("lists", { type, id: r?.id, name: name.value }); await reboot(); await t.refresh(); }); };
  open(title, async (page, t) => {
    await reboot();
    fill(page, h("div", { className: "bar" }, h("h2", {}, title), can("parties") && btn("جديد", () => edit(null, t))),
      table([["#", (r) => String(B[key].indexOf(r) + 1)], ["الاسم", "name"], ["عدد البطاقات", (r) => String(r.used), 1], can("parties") && ["", (r) => h("span", {}, btn("تعديل", () => edit(r, t), "link"), " ", !r.used && action("حذف", async () => { if (confirm(`هل تريد حذف «${r.name}»؟`)) { await api("lists", { type, id: r.id, remove: true }); await t.refresh(); } }, "link"))]], B[key]));
  }, `lists-${type}`);
}

/** Rolls amounts up from accounts to their parents. */
function rollUp(rows, keys) {
  const by = new Map(rows.map((r) => [r.id, { ...r, kids: [] }]));
  for (const r of by.values()) by.get(r.parent_id)?.kids.push(r);
  const roots = [...by.values()].filter((r) => !by.has(r.parent_id));
  const walk = (r, level) => { r.level = level; for (const k of r.kids) { walk(k, level + 1); for (const x of keys) r[x] += k[x]; } };
  roots.forEach((r) => walk(r, 0));
  return roots;
}
function accountTree() {
  listPage("شجرة الحسابات", "accounts", null, async (q, t) => {
    const roots = rollUp(await api("accounts"), ["balance"]), rows = [], openIds = (t.openIds ??= new Set(roots.map((r) => r.id)));
    const visit = (r) => { if (q ? `${r.code} ${r.name}`.includes(q.trim()) : true) rows.push(r); if (q || openIds.has(r.id)) r.kids.forEach(visit); };
    roots.forEach(visit);
    const shown = rows.slice(0, 1500);
    return table([["الحساب", (r) => h("span", { style: `padding-inline-start:${q ? 0 : r.level * 22}px` }, r.kids.length && !q ? btn(openIds.has(r.id) ? "−" : "+", () => { openIds.has(r.id) ? openIds.delete(r.id) : openIds.add(r.id); run(null, t.go); }, "x") : "", ` ${r.code} — ${r.name}`)], ["الرصيد", (r) => fmt(r.balance), 1],
      ["", (r) => h("span", {}, !r.kids.length && btn("كشف حساب", () => statement(r), "link"), can("accounts") && !r.party && btn("حساب فرعي", () => accountDialog(r, null, t.go), "link"), can("accounts") && !r.party && btn("تعديل", () => accountDialog(null, r, t.go), "link"))]], shown, { cls: (r) => (r.active ? "" : "void") });
  });
}
function accountDialog(parent, a, done) {
  const name = h("input", { value: a?.name ?? "", required: true }), code = h("input", { placeholder: "تلقائي" }), active = check("فعّال", a?.active ?? true);
  dialog(a ? `تعديل: ${a.name}` : `حساب جديد تحت: ${parent.name}`, [h("div", { className: "grid2" }, field("اسم الحساب", name), !a && field("الرقم", code)), a && active.el].filter(Boolean), async () => { await api("accounts", { id: a?.id, parentId: parent?.id, name: name.value, code: code.value, active: active.on }); await done(); });
}

// ---------- reports ----------
const yearStart = () => `${localDay().slice(0, 4)}-01-01`;
function period(from = yearStart()) { const a = h("input", { type: "date", value: from }), b = h("input", { type: "date", value: localDay() }); return { els: [field("من", a), field("إلى", b)], values: () => ({ from: a.value, to: b.value }) }; }
const ENTRY = { cheque: "حركة شيك", closing: "إقفال", reversal: "إلغاء", invoice: "فاتورة" };
const entryName = (l) => l.type ?? VOUCHER[l.kind] ?? KIND[l.kind] ?? ENTRY[l.kind] ?? "قيد";
/** A folding section of the options at the side. */
const fold = (name, isOpen, ...body) => h("details", { className: "acc", open: isOpen }, h("summary", {}, name), h("div", { className: "fbox" }, rowsOf(body)));
/** Account statement: options and balances at the right, entries at the left. */
function statement(account) {
  open(account ? `كشف: ${account.name}` : "كشف حساب", (page, t) => {
    if (!t.sized) { t.sized = true; if (matchMedia("(min-width:761px)").matches) t.win.classList.add("max"); }
    let s = null, at = null, shown = [];
    const acc = accountBox({ value: account ?? null, onpick: (a) => a && run(null, go) }), other = accountBox({ placeholder: "الكل", onpick: () => acc.id && run(null, go) });
    const side = select([{ id: "debit", name: "مدين" }, { id: "credit", name: "دائن" }], undefined, "كلاهما"), before = check("إظهار الرصيد السابق", true), detail = check("كشف تفصيلي (مواد الفواتير)", false), always = check("بدون تحديد تاريخ", true), box = (c) => c.el.querySelector("input");
    const from = h("input", { type: "date", value: yearStart(), disabled: true }), to = h("input", { type: "date", value: localDay(), disabled: true }), prev = out("0.00", "gold"), move = out("0.00", "gold"), all = out("0.00", "gold");
    const pick = (rows, first) => select(rows, undefined, first), branch = pick(B.branches, "كل الفروع"), cur = pick(B.currencies.map((c) => ({ id: c.id, name: c.name || c.code })), "كل العملات"), user = h("select", {}, h("option", { value: "" }, "كل المستخدمين"));
    const kinds = { voucher: h("div", { className: "fbox" }), invoice: h("div", { className: "fbox" }) }, off = new Set(), grid = h("div", { className: "lines wrap" }), note = h("div", { className: "snote" }), head = h("div", { className: "printonly" });
    const isDoc = (l) => !!(l.invoice_id || l.old_id || l.kind === "invoice" || KIND[l.kind]);
    /** Lists only the kinds that this account really has. */
    const drawKinds = () => { for (const [k, list] of Object.entries(kinds)) { const names = [...new Set(s.lines.filter((l) => isDoc(l) === (k === "invoice")).map(entryName))].sort(); fill(list, names.map((n) => { const c = check(n, !off.has(n)); box(c).onchange = () => { c.on ? off.delete(n) : off.add(n); draw(); }; return c.el; }), !names.length && h("span", { className: "mute" }, "لا يوجد")); }
      const was = user.value; fill(user, h("option", { value: "" }, "كل المستخدمين"), [...new Set(s.lines.map((l) => l.user).filter(Boolean))].map((n) => h("option", { value: n, selected: n === was }, n))); };
    const source = (l) => { if (!l) return toast("اختر سطرًا من الكشف أولًا", true); if (l.invoice_id) return invoiceView(l.invoice_id); if (l.old_id) return oldView(l.old_id); if (VOUCHER[l.kind]) return voucherView(l.journal_id); toast("لا يوجد مستند مستقل لهذه الحركة. تفاصيلها في البيان", true); };
    function draw() {
      if (!s) return;
      const rows = s.lines.filter((l) => (!side.value || l[side.value]) && (!branch.value || l.branch_id == branch.value) && (!cur.value || l.currency_id == cur.value) && (!user.value || l.user === user.value) && !off.has(entryName(l))), sum = (k) => rows.reduce((a, l) => a + l[k], 0);
      // Very long statements show only the latest lines; the totals still cover the whole period.
      const MAX = 1000, cut = Math.max(0, rows.length - MAX), time = rows.some((l) => l.at), hidden = s.lines.length - rows.length, heads = ["#", "رقم السند", "النوع", "التاريخ", time && "الوقت", "مدين", "دائن", "الرصيد", "البيان"].filter(Boolean), num = new Set(["مدين", "دائن", "الرصيد"]);
      const tr = (cells, props = {}) => h("tr", props, cells.map((c, i) => h("td", { className: num.has(heads[i]) ? "n" : heads[i] === "#" ? "no" : "" }, c)));
      shown = []; at = null;
      const body = rows.slice(cut).flatMap((l, i) => {
        const linked = l.invoice_id || l.old_id || VOUCHER[l.kind], e = tr([String(cut + i + 1), linked ? btn(l.number || "عرض", () => source(l), "link") : l.number ?? "", entryName(l), l.date, ...(time ? [l.at ? new Date(l.at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) : ""] : []), l.debit ? fmt(l.debit) : "", l.credit ? fmt(l.credit) : "", fmt(l.balance), [l.memo, l.line_memo].filter(Boolean).join(" — ")], { ondblclick: () => source(l), onclick: () => { shown.forEach((x) => x.classList.remove("picked")); e.classList.add("picked"); at = l; } });
        shown.push(e);
        return [e, l.items?.length > 0 && h("tr", { className: "items" }, h("td", { colSpan: heads.length }, h("table", {}, h("tbody", {}, l.items.map((x) => h("tr", {}, h("td", {}, x.name), h("td", { className: "n" }, `${withGift(x)} ${x.unit_name}`), h("td", { className: "n" }, fmt(x.price)), h("td", { className: "n" }, fmt(x.amount))))))))];
      }).filter(Boolean);
      const first = cut ? rows[cut].balance - rows[cut].debit + rows[cut].credit : s.opening, gap = h("tr", { className: "new" }, h("td", { colSpan: heads.length }, !rows.length && "لا توجد حركات بهذه الخيارات"));
      fill(grid, h("table", {}, h("thead", {}, h("tr", {}, heads.map((x) => h("th", {}, x)))), h("tbody", {}, before.on && tr(heads.map((x) => (x === "البيان" ? "رصيد سابق" : x === "الرصيد" ? fmt(first) : "")), { className: "sum" }), body, gap), h("tfoot", {}, tr(heads.map((x) => (x === "مدين" ? fmt(sum("debit")) : x === "دائن" ? fmt(sum("credit")) : x === "الرصيد" ? fmt(s.closing) : x === "البيان" ? "المجموع" : x === "#" ? String(rows.length) : ""))))));
      prev.textContent = fmt(s.opening); move.textContent = fmt(s.closing - s.opening); all.textContent = fmt(s.closing);
      const last = s.matches[0], v = dates();
      fill(head, h("h2", {}, `كشف حساب: ${s.account.name}`), h("p", {}, `${B.company} — من ${v.from || "البداية"} إلى ${v.to || localDay()}`));
      fill(note, h("strong", {}, s.closing === 0 ? "الحساب مسدد" : `الرصيد النهائي ${fmt(Math.abs(s.closing))} ${s.closing > 0 ? "مدين (لنا عليه)" : "دائن (له علينا)"}`), hidden > 0 && h("span", { className: "warn" }, `أُخفيت ${hidden} حركة حسب الخيارات. عمود الرصيد يشمل كل الحركات.`), cut > 0 && h("span", { className: "warn" }, `تظهر آخر ${MAX} حركة من أصل ${rows.length}. المجاميع تشملها كلها.`),
        s.pendingCheques > 0 && h("span", { className: "mute" }, `خُصمت شيكات لم تُحصَّل بعد بقيمة ${fmt(s.pendingCheques)}. إذا رجعت عادت دينًا.`), last && h("span", { className: "mute" }, `آخر مطابقة ${last.date} على رصيد ${fmt(last.balance)}`));
      grid.scrollTop = grid.scrollHeight;
    }
    const dates = () => (always.on ? { from: "", to: "" } : { from: from.value, to: to.value });
    const go = async () => {
      if (!acc.id) throw Error("اختر الحساب");
      const id = acc.id, r = await api(`statement?${query({ accountId: id, ...dates(), opposite: other.id, detail: detail.on ? 1 : "" })}`);
      if (acc.id !== id) return;
      s = r; t.title = `كشف: ${s.account.name}`; drawTabs(); drawKinds(); draw();
    };
    for (const x of [side, branch, cur, user, box(before)]) x.onchange = draw;
    for (const x of [from, to, box(detail)]) x.onchange = () => acc.id && run(null, go);
    box(always).onchange = () => { from.disabled = to.disabled = always.on; if (acc.id) run(null, go); };
    const matched = (fn) => () => (s ? fn(always.on || !to.value ? localDay() : to.value) : toast("اختر الحساب أولًا", true));
    const agree = btn("مطابقة", matched((day) => { const n = h("input", {}); dialog(`مطابقة: ${s.account.name}`, [h("p", {}, "يُحفظ أن الحساب طوبق مع صاحبه على رصيده في هذا التاريخ. لا يتغير أي قيد."), h("div", { className: "grid2" }, field("التاريخ", out(day)), field("ملاحظة", n))], async () => { await api("matches", { accountId: s.account.id, date: day, note: n.value }); await go(); }); }));
    const lastOne = btn("آخر مطابقة", matched(() => { const m = s.matches[0]; if (!m) return toast("لم يُطابق هذا الحساب من قبل", true); const d = new Date(`${m.date}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); box(always).checked = false; from.disabled = to.disabled = false; from.value = d.toISOString().slice(0, 10); if (to.value < from.value) to.value = localDay(); run(null, go); }));
    lastOne.title = "يعرض ما بعد آخر مطابقة";
    const matches = btn("قائمة المطابقات", matched(() => { const list = h("div"), show_ = () => fill(list, table([["التاريخ", "date"], ["الرصيد", (m) => fmt(m.balance), 1], ["المستخدم", (m) => m.user ?? ""], ["ملاحظة", "note"], ["", (m) => btn("حذف", () => run(null, async () => { if (!confirm("هل تريد حذف هذه المطابقة؟")) return; await api("matches", { remove: m.id }); await go(); show_(); }), "link")]], s.matches, { empty: "لم يُطابق هذا الحساب من قبل" })); show_(); const d = dialog(`مطابقات: ${s.account.name}`, list, async () => {}, "موافق"); d.quiet = true; }));
    const exec = action("تنفيذ", go, "push");
    t.print = () => { if (!s) return toast("اختر الحساب أولًا", true); const v = dates(); run(null, () => onDesign.statement({ name: s.account.name, from: v.from, to: v.to || localDay(), opening: s.opening, closing: s.closing, rows: s.lines.map((l) => ({ ...l, type: entryName(l), memo: [l.memo, l.line_memo].filter(Boolean).join(" — ") })) }, () => print())); };
    fill(page, h("div", { className: "bar noprint" }, h("h2", {}, "كشف حساب"), can("parties") && null, agree, lastOne, matches, btn("PDF", () => print()), exec, btn("المصدر", () => source(at)), btn("طباعة", t.print, "noprint"), excel(() => active.title)), head,
      h("div", { className: "split" }, h("div", { className: "smain" }, grid, note), h("div", { className: "sopts noprint" },
        fold("الحساب", true, ["اسم الحساب", acc.el], ["نوع الحركة", side], before.el, detail.el), fold("تاريخ البداية والنهاية", true, ["تاريخ البدء", from], ["تاريخ الانتهاء", to], always.el), fold("الرصيد", true, ["الرصيد السابق", prev], ["رصيد الفترة", move], ["الرصيد الكلي", all]),
        fold("الحساب المقابل", false, ["الحساب", other.el]), B.branches.length > 1 && fold("فرع", false, ["الفرع", branch]), fold("المستخدم", false, ["المستخدم", user]), B.currencies.length > 1 && fold("العملة", false, ["العملة", cur]), fold("أنواع السندات", false, kinds.voucher), fold("أنواع الفواتير", false, kinds.invoice))));
    return account ? go() : acc.input.focus();
  }, account && `st${account.id}`);
}
/** The grid of a report beside its options. Clicking marks a line; two clicks open what it stands for. */
function sheet(grid, cols, rows, { first, foot, source, sub, skipped = 0, cls }) {
  cols = cols.filter(Boolean); let at = null, on = null;
  const line = (cells, className) => h("tr", { className }, h("td", { className: "no" }), cols.map(([name, , num]) => td(cells[name], num)));
  const body = rows.flatMap((r, i) => {
    const e = h("tr", { className: cls?.(r) ?? "", onclick: () => { on?.classList.remove("picked"); e.classList.add("picked"); on = e; at = r; }, ondblclick: () => source(r) }, h("td", { className: "no" }, String(skipped + i + 1)), cols.map(([, get, num]) => td(typeof get === "function" ? get(r) : /code$/.test(get) && r[get] ? h("bdi", {}, r[get]) : r[get], num))), more = sub?.(r);
    return [e, more && h("tr", { className: "items" }, h("td", { colSpan: cols.length + 1 }, more))].filter(Boolean);
  });
  fill(grid, h("table", {}, h("thead", {}, h("tr", {}, h("th", {}, "#"), cols.map(([n]) => h("th", {}, n)))), h("tbody", {}, first && line(first, "sum"), body, h("tr", { className: "new" }, h("td", { colSpan: cols.length + 1 }, !rows.length && "لا توجد بيانات بهذه الخيارات"))), h("tfoot", {}, line(foot))));
  return () => at;
}
const wide = (t) => { if (!t.sized) { t.sized = true; if (matchMedia("(min-width:761px)").matches) t.win.classList.add("max"); } };
/** Start and end dates with a box that lifts them. */
function span(from, all, go) {
  const a = h("input", { type: "date", value: from || `${localDay().slice(0, 7)}-01`, disabled: all }), b = h("input", { type: "date", value: localDay(), disabled: all }), box = check("بدون تحديد تاريخ", all);
  a.onchange = b.onchange = go; box.el.querySelector("input").onchange = () => { a.disabled = b.disabled = box.on; go(); };
  return { a, b, get all() { return box.on; }, lock: (off) => { box.el.querySelector("input").disabled = off; a.disabled = b.disabled = off || box.on; }, rows: [["تاريخ البدء", a], ["تاريخ الانتهاء", b], box.el], values: () => (box.on ? {} : { from: a.value, to: b.value }), get text() { return box.on ? "كل الفترات" : `من ${a.value || "البداية"} إلى ${b.value || localDay()}`; } };
}
const percent = (part, whole) => (whole ? `${(part / whole * 100).toFixed(1).replace("-", "\u200E-")}%` : "");
/** Crystal's names for the ways to work out an item's cost. */
const COST_BY = { general: "معدل كلفة عام", moving: "متوسط الكلفة", fifo: "الوارد أولا صادر أولا", last: "آخر تكلفة", lastbuy: "آخر شراء", card: "سعر الشراء" };
const PROFIT_BY = { invoice: "الفاتورة", customer: "العميل", agent: "المندوب", group: "المجموعة (الخط)", item: "المادة", type: "نوع الفاتورة", warehouse: "المستودع", day: "اليوم", month: "الشهر" };
/** The choices shared by the reports on sales. pre: what the report was opened on, when a line of another one was followed. */
function salesOptions(pre, go) {
  const pick = (rows, value, first = "الكل") => { const s = select(rows, value, first); s.onchange = go; return s; }, dates = span(pre.from, pre.all ?? false, go);
  if (pre.to) dates.b.value = pre.to;
  const kind = pick([{ id: "sale", name: "البيع" }, { id: "sale_return", name: "المرتجعات" }], pre.kind, "البيع ناقص المرتجعات"), type = pick(pre.type ? [{ id: pre.type, name: pre.type }] : [], pre.type), agent = pick(B.agents, pre.agent), group = pick(B.groups, pre.group), store = pick(B.warehouses, pre.warehouse ?? B.user.warehouseId); store.disabled = !!B.user.warehouseId;
  const who = accountBox({ kind: "customer", placeholder: "الكل", value: pre.account ?? null, onpick: go }), item = combo(() => "find/items?all=1&flat=1&", go, { placeholder: "الكل", value: pre.item ?? null });
  return {
    dates, kind,
    params: () => ({ ...dates.values(), kind: kind.value, type: type.value, agentId: agent.value, groupId: group.value, warehouseId: store.value, accountId: who.id, itemId: item.id }),
    types: (names) => { const was = type.value; fill(type, h("option", { value: "" }, "الكل"), [...new Set([...names, was].filter(Boolean))].map((n) => h("option", { value: n, selected: n === was }, n))); },
    filters: () => [who.id && who.input.value, item.id && item.input.value, ...[kind, type, agent, group, store].filter((s) => s.value).map((s) => s.selectedOptions[0].text)].filter(Boolean),
    text() { return [dates.text, this.filters().join("، ")].filter(Boolean).join(" — "); },
    /** Opens the document of a line, or the same report on what the line stands for. */
    follow(x, was, report) {
      if (!x) return toast("اختر سطرًا من التقرير أولًا", true);
      if (x.invoice_id) return invoiceView(x.invoice_id); if (x.old_id) return oldView(x.old_id);
      if (x.id === null) return toast("لا يوجد تفصيل لهذا السطر", true);
      const v = dates.values(), named = { id: x.id, name: x.name }, last = (m) => localDay(new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0));
      const next = { by: was === "item" ? "customer" : "invoice", from: v.from, to: v.to, all: !v.to, kind: kind.value, type: type.value, agent: Number(agent.value) || undefined, group: Number(group.value) || undefined, warehouse: Number(store.value) || undefined, account: who.id && { id: who.id, name: who.input.value }, item: item.id && { id: item.id, name: item.input.value } };
      if (was === "day") Object.assign(next, { from: x.id, to: x.id, all: false }); else if (was === "month") Object.assign(next, { from: `${x.id}-01`, to: last(x.id), all: false }); else next[was === "customer" ? "account" : was] = was === "customer" || was === "item" ? named : x.id;
      report(next);
    },
    folds: [fold("العميل", !!(pre.account || pre.agent || pre.group), ["العميل", who.el], ["المندوب", agent], ["المجموعة", group]), fold("المادة والمستودع", !!(pre.item || pre.warehouse), ["المادة", item.el], ["المستودع", store]), fold("نوع الفاتورة", !!pre.type, ["النوع", type])],
  };
}
function profits(pre = {}) {
  open("أرباح الفواتير", (page, t) => {
    wide(t);
    const cash = (v) => fmt(Math.round(v / 10) * 10);
    let r = null, picked = () => null, turn = 0;
    const go = () => run(null, load), o = salesOptions(pre, go), { dates } = o, by = select(Object.entries(PROFIT_BY).map(([id, name]) => ({ id, name })), pre.by ?? "invoice"), detail = check("تفصيل مواد كل فاتورة", false), box = detail.el.querySelector("input");
    by.onchange = () => { box.disabled = by.value !== "invoice"; go(); }; box.disabled = by.value !== "invoice"; box.onchange = go;
    const grid = h("div", { className: "lines wrap" }), note = h("div", { className: "snote" }), head = h("div", { className: "printonly" }), sums = Object.fromEntries(["sales", "unknown", "cost", "profit", "rate"].map((k) => [k, out("0.00", "gold")]));
    const source = (x) => o.follow(x, r?.by, profits);
    async function load() {
      const mine = ++turn, got = await api(`profits?${query({ ...o.params(), by: by.value, detail: detail.on && by.value === "invoice" ? 1 : "" })}`);
      if (mine !== turn) return; // a newer choice was made meanwhile
      r = { ...got, by: by.value };
      o.types(r.types);
      const g = r.total, inv = r.by === "invoice", money = (k) => (x) => h("span", { className: x[k] < 0 ? "bad" : "" }, x.cost === 0 && x.unknown !== 0 && x.profit === 0 && k !== "sales" && k !== "unknown" ? "غير معروف" : cash(x[k]));
      const rate = (x) => percent(x.profit, x.sales - x.unknown), lines = (x) => x.items?.length > 0 && h("table", {}, h("thead", {}, h("tr", {}, ["المادة", "الكمية", "المبيع", "الكلفة", "الربح"].map((n) => h("th", {}, n)))), h("tbody", {}, x.items.map((l) => h("tr", {}, h("td", {}, l.name), h("td", { className: "n" }, `${withGift(l)} ${l.unit_name ?? ""}`), h("td", { className: "n" }, cash(l.sales)), h("td", { className: "n" }, l.cost === null ? "غير معروفة" : `${cash(l.cost)}${l.estimated ? " ≈" : ""}`), h("td", { className: `n ${l.profit < 0 ? "bad" : ""}` }, l.profit === null ? "" : cash(l.profit))))));
      picked = sheet(grid, [...(inv ? [["رقم الفاتورة", (x) => btn(x.number || "عرض", () => source(x), "link")], ["النوع", "type"], ["التاريخ", "date"], ["العميل", "name"]] : [[PROFIT_BY[r.by], (x) => (x.id === null ? x.name : btn(x.name, () => source(x), "link"))], ["عدد الفواتير", (x) => String(x.docs), 1], r.by === "item" && ["الكمية", (x) => qty(x.qty), 1]]),
        ["صافي المبيع", money("sales"), 1], ["منه بلا كلفة", (x) => (x.unknown ? cash(x.unknown) : ""), 1], ["الكلفة", money("cost"), 1], ["الربح", money("profit"), 1], ["نسبة الربح", rate, 1]], r.rows, { source, sub: lines, skipped: inv ? r.count - r.rows.length : 0,
        foot: { [inv ? "رقم الفاتورة" : PROFIT_BY[r.by]]: "المجموع", "عدد الفواتير": String(g.docs), "صافي المبيع": cash(g.sales), "منه بلا كلفة": cash(g.unknown), "الكلفة": cash(g.cost), "الربح": cash(g.profit), "نسبة الربح": rate(g) } });
      for (const k of ["sales", "unknown", "cost", "profit"]) sums[k].textContent = cash(g[k]); sums.rate.textContent = rate(g) || "—";
      fill(head, h("h2", {}, `حسب ${PROFIT_BY[r.by]}`), h("p", {}, `${B.company} — ${o.text()}`));
      fill(note, h("strong", {}, `${g.profit < 0 ? "الخسارة" : "الربح"} ${cash(Math.abs(g.profit))} من ${g.docs} فاتورة`), g.estimated !== 0 && h("span", { className: "warn" }, `${percent(g.estimated, g.cost)} من الكلفة تقديرية (≈): مواد لم تُشترَ قبل بيعها، فأُخذ سعر الشراء من بطاقتها.`),
        g.unknown !== 0 && h("span", { className: "warn" }, `مبيعات بقيمة ${cash(g.unknown)} بلا كلفة معروفة، ولم تُحسب في الربح.`), r.count > r.rows.length && h("span", { className: "warn" }, `${r.by === "invoice" ? "تظهر آخر" : "تظهر أول"} ${r.rows.length} سطر من أصل ${r.count}. المجاميع تشملها كلها.`), h("span", { className: "mute" }, `${COST_BY[r.method] ? `الكلفة حسب «${COST_BY[r.method]}» بتاريخ كل فاتورة. ` : ""}المبالغ بعد الخصم وقبل الضريبة.`));
      grid.scrollTop = 0;
    }
    fill(page, h("div", { className: "bar noprint" }, h("h2", {}, "أرباح الفواتير"), btn("PDF", () => print()), action("تنفيذ", load, "push"), btn("المصدر", () => source(picked())), ...paperBtns()), head,
      h("div", { className: "split" }, h("div", { className: "smain" }, grid, note), h("div", { className: "sopts noprint" },
        fold("تاريخ البداية والنهاية", true, ...dates.rows), fold("عرض الأرباح", true, ["حسب", by], ["الحركة", o.kind], detail.el), fold("الخلاصة", true, ["صافي المبيع", sums.sales], ["منه بلا كلفة", sums.unknown], ["الكلفة", sums.cost], ["الربح", sums.profit], ["نسبة الربح", sums.rate]),
        ...o.folds)));
    return load();
  }, `profits${JSON.stringify(pre)}`);
}
const signed = (v, f = qty) => h("span", { className: v < 0 ? "bad" : "" }, f(v));
function salesReport(pre = {}) {
  open("تقارير المبيعات", (page, t) => {
    wide(t);
    const cash = (v) => fmt(Math.round(v / 10) * 10), whole = (v) => fmt(Math.round(v / 1000) * 1000, 0), VIEWS = { sum: "ملخص المبيعات", months: "مقارنة الأشهر", idle: "عملاء انقطعوا عن الشراء" };
    let r = null, picked = () => null, turn = 0;
    const go = () => run(null, load), o = salesOptions(pre, go), { dates } = o, by = select(Object.entries(PROFIT_BY).map(([id, name]) => ({ id, name })), pre.by ?? "customer"), view = select(Object.entries(VIEWS).map(([id, name]) => ({ id, name })), "sum"), days = h("input", { inputMode: "numeric", value: "30", onchange: go });
    const grid = h("div", { className: "lines wrap" }), note = h("div", { className: "snote" }), head = h("div", { className: "printonly" }), sums = Object.fromEntries(["sales", "returns", "net", "docs", "mean"].map((k) => [k, out("0.00", "gold")]));
    const ready = () => {
      const idle = view.value === "idle", months = view.value === "months";
      for (const x of by.options) x.disabled = months && ["invoice", "day", "month"].includes(x.value);
      if (by.selectedOptions[0].disabled) by.value = "customer";
      by.disabled = o.kind.disabled = idle; days.disabled = !idle; dates.lock(idle);
    };
    // A comparison needs more than the current month.
    view.onchange = () => { if (view.value === "months" && !dates.all && dates.a.value.slice(0, 7) === dates.b.value.slice(0, 7)) dates.a.value = `${dates.b.value.slice(0, 4)}-01-01`; ready(); go(); }; by.onchange = go;
    const source = (x) => (r?.view === "idle" && x ? salesReport({ by: "invoice", all: true, account: { id: x.id, name: x.name } }) : o.follow(x, r?.by, salesReport));
    async function load() {
      const mode = view.value, group = mode === "idle" ? "customer" : by.value, n = Number(parse(days.value, 0));
      if (mode === "idle" && !(n >= 1 && n <= 3650)) throw Error("اكتب عدد الأيام من 1 إلى 3650");
      const mine = ++turn, got = await api(`sales?${query({ ...o.params(), by: group, months: mode === "months" ? 1 : "", idle: mode === "idle" ? n : "" })}`);
      if (mine !== turn) return;
      r = { ...got, by: group, view: mode }; o.types(r.types);
      const g = r.total, inv = r.by === "invoice", name = [PROFIT_BY[r.by], (x) => (x.id === null ? x.name : btn(x.name, () => source(x), "link"))], shown = r.months.slice(-12), money = (k) => (x) => signed(x[k], cash);
      const cols = mode === "idle" ? [name, ["آخر شراء", "last"], ["منذ (يوم)", (x) => String(x.days), 1], ["فواتيره", (x) => String(x.docs), 1], ["صافي مشترياته", money("net"), 1], ["رصيده الآن", money("balance"), 1], ["الهاتف", (x) => x.mobile || x.phone || ""], ["المدينة", "city"]]
        : mode === "months" ? [name, ["الإجمالي", (x) => signed(x.net, whole), 1], ...shown.map((m) => [m, (x) => (x.months[m] ? signed(x.months[m], whole) : ""), 1])]
        : inv ? [["رقم الفاتورة", (x) => btn(x.number || "عرض", () => source(x), "link")], ["النوع", "type"], ["التاريخ", "date"], ["العميل", "name"], ["الصافي", money("net"), 1]]
        : [name, ["الفواتير", (x) => String(x.docs), 1], r.by === "item" && ["الكمية", (x) => signed(x.qty), 1], ["المبيعات", money("sales"), 1], ["المرتجعات", (x) => (x.returns ? cash(x.returns) : ""), 1], ["الصافي", money("net"), 1], ["من المجموع", (x) => percent(x.net, g.net), 1], r.by !== "item" && ["متوسط الفاتورة", (x) => (x.docs ? cash(x.sales / x.docs) : ""), 1], !["day", "month"].includes(r.by) && ["آخر بيع", "last"]];
      // Only complete lists are summed by month here; a cut one would show a wrong total.
      const monthSum = (m) => (r.count > r.rows.length ? "" : whole(r.rows.reduce((a, x) => a + (x.months[m] ?? 0), 0)));
      picked = sheet(grid, cols, r.rows, { source, skipped: inv ? r.count - r.rows.length : 0, foot: { [inv ? "رقم الفاتورة" : PROFIT_BY[r.by]]: "المجموع", "الفواتير": String(g.docs), "فواتيره": String(g.docs), "المبيعات": cash(g.sales), "المرتجعات": cash(g.returns), "الصافي": cash(g.net), "الإجمالي": whole(g.net), "صافي مشترياته": cash(g.net), ...(mode === "months" && Object.fromEntries(shown.map((m) => [m, monthSum(m)]))) } });
      for (const k of ["sales", "returns", "net"]) sums[k].textContent = cash(g[k]); sums.docs.textContent = String(g.docs); sums.mean.textContent = g.docs ? cash(g.sales / g.docs) : "—";
      fill(head, h("h2", {}, mode === "idle" ? `عملاء لم يشتروا منذ ${n} يومًا أو أكثر` : `${VIEWS[mode]} حسب ${PROFIT_BY[r.by]}`), h("p", {}, `${B.company} — ${mode === "idle" ? [localDay(), ...o.filters()].join(" — ") : o.text()}`));
      fill(note, h("strong", {}, mode === "idle" ? `${r.count} عميلًا لم يشتروا منذ ${n} يومًا أو أكثر` : `صافي المبيعات ${cash(g.net)} من ${g.docs} فاتورة بيع و${g.backs} مرتجع`), mode === "idle" && h("span", { className: "mute" }, "تُحسب على كل الفترات حتى اليوم. الأكبر شراءً أولًا."), mode === "idle" && B.importedAt && h("span", { className: "warn" }, `فواتير كريستال مستوردة حتى ${B.importedAt}، وما بيع فيه بعدها لا يظهر هنا.`),
        mode === "months" && h("span", { className: "mute" }, "الجدول مقرّب لأقرب عدد صحيح."), r.months.length > shown.length && h("span", { className: "warn" }, `تظهر آخر 12 شهرًا من أصل ${r.months.length}. عمود الإجمالي يشملها كلها.`), r.count > r.rows.length && h("span", { className: "warn" }, `${inv ? "تظهر آخر" : "تظهر أول"} ${r.rows.length} سطر من أصل ${r.count}. المجاميع تشملها كلها.`), h("span", { className: "mute" }, "المبالغ بعد الخصم وقبل الضريبة."));
      grid.scrollTop = 0;
    }
    ready();
    fill(page, h("div", { className: "bar noprint" }, h("h2", {}, "تقارير المبيعات"), btn("PDF", () => print()), action("تنفيذ", load, "push"), btn("المصدر", () => source(picked())), ...paperBtns()), head,
      h("div", { className: "split" }, h("div", { className: "smain" }, grid, note), h("div", { className: "sopts noprint" },
        fold("التقرير", true, ["العرض", view], ["حسب", by], ["الحركة", o.kind], ["أيام الانقطاع", days]), fold("تاريخ البداية والنهاية", true, ...dates.rows), fold("الخلاصة", true, ["المبيعات", sums.sales], ["المرتجعات", sums.returns], ["الصافي", sums.net], ["عدد الفواتير", sums.docs], ["متوسط الفاتورة", sums.mean]), ...o.folds)));
    return load();
  }, `sales${JSON.stringify(pre)}`);
}
function movements() {
  open("حركة إجمالي المواد", (page, t) => {
    wide(t);
    const cash = (v) => fmt(Math.round(v / 10) * 10);
    let r = null, picked = () => null, turn = 0, timer;
    const go = () => run(null, load), dates = span("", false, go), store = select(B.warehouses, B.user.warehouseId, "كل المستودعات"), name = h("input", { placeholder: "اسم أو رقم", oninput: () => { clearTimeout(timer); timer = setTimeout(go, 200); } });
    const SHOW = { all: ["كل المواد", () => true], moved: ["المتحركة فقط", (x) => x.moved], still: ["الراكدة: لها رصيد ولم تُبع", (x) => x.closing > 0 && x.sale <= 0], minus: ["السالبة", (x) => x.closing < 0] }, show = select(Object.entries(SHOW).map(([id, [n]]) => ({ id, name: n })), "all"), COLS = [["رصيد سابق", "opening"], ["شراء", "purchase"], ["مرتجع بيع", "sale_return"], ["إدخال آخر", "in"], ["بيع", "sale"], ["مرتجع شراء", "purchase_return"], ["إخراج آخر", "out"], ["الرصيد", "closing"]];
    store.disabled = !!B.user.warehouseId; store.onchange = go; show.onchange = () => draw();
    const grid = h("div", { className: "lines wrap" }), note = h("div", { className: "snote" }), head = h("div", { className: "printonly" }), sums = Object.fromEntries(["n", "moved", "value"].map((k) => [k, out("0", "gold")]));
    const source = (x) => { if (!x) return toast("اختر سطرًا من التقرير أولًا", true); movement({ id: x.id, name: x.name }, { ...dates.values(), warehouse: Number(store.value) || undefined }); };
    function draw() {
      if (!r) return;
      const rows = r.rows.filter(SHOW[show.value][1]), worth = rows.reduce((a, x) => a + (x.value ?? 0), 0), blind = rows.filter((x) => x.value === null && x.closing).length, odd = rows.filter((x) => x.unexplained).length;
      picked = sheet(grid, [["الرقم", "code"], ["المادة", (x) => btn(x.name, () => source(x), "link")], ["الوحدة", "unit"], ...COLS.map(([n, k]) => [n, (x) => (x[k] || k === "closing" ? signed(x[k]) : ""), 1]), r.cost && ["قيمة الرصيد", (x) => (x.value === null ? (x.closing ? "غير معروفة" : "") : signed(x.value, cash)), 1]], rows, { source, foot: { "الرقم": "المجموع", "المادة": `${rows.length} مادة`, ...(r.cost && { "قيمة الرصيد": cash(worth) }) } });
      sums.n.textContent = String(rows.length); sums.moved.textContent = String(rows.filter((x) => x.moved).length); sums.value.textContent = cash(worth);
      fill(head, h("h2", {}, show.value === "all" ? "" : SHOW[show.value][0]), h("p", {}, `${B.company} — ${dates.text}${store.value ? ` — ${store.selectedOptions[0].text}` : ""}`));
      fill(note, h("strong", {}, `${rows.length} مادة`), h("span", { className: "mute" }, "كل مادة بوحدتها الصغرى، لذلك لا تُجمع الكميات. نقرتان على المادة تفتحان حركتها."), r.cost && h("span", { className: "mute" }, COST_BY[B.file?.costMethod] ? `القيمة حسب «${COST_BY[B.file.costMethod]}» حاليًا.` : "القيمة بمتوسط التكلفة الحالي."), blind > 0 && h("span", { className: "warn" }, `${blind} مادة لها رصيد بلا تكلفة معروفة، ولم تدخل في القيمة.`), odd > 0 && h("span", { className: "warn" }, `${odd} مادة لا تفسّر مستندات كريستال رصيدها، والفرق داخل في «إدخال آخر» أو «إخراج آخر».`));
      grid.scrollTop = 0;
    }
    async function load() {
      const mine = ++turn, got = await api(`movements?${query({ ...dates.values(), warehouseId: store.value, q: name.value })}`);
      if (mine === turn) { r = got; draw(); }
    }
    fill(page, h("div", { className: "bar noprint" }, h("h2", {}, "حركة إجمالي المواد"), btn("PDF", () => print()), action("تنفيذ", load, "push"), btn("المصدر", () => source(picked())), ...paperBtns()), head,
      h("div", { className: "split" }, h("div", { className: "smain" }, grid, note), h("div", { className: "sopts noprint" },
        fold("المواد", true, ["المادة", name], ["المستودع", store], ["العرض", show]), fold("تاريخ البداية والنهاية", true, ...dates.rows), fold("الخلاصة", true, ["عدد المواد", sums.n], ["المتحركة منها", sums.moved], can("cost") && ["قيمة الرصيد", sums.value]))));
    return load();
  }, "movements");
}
/** How old the debts are: ageing.ts says how payments are matched. */
function ageing(kind = "customer") {
  open("أعمار الديون", (page, t) => {
    wide(t);
    const cash = (v) => fmt(Math.round(v / 10) * 10), BY = { party: "العميل", group: "المجموعة (الخط)", agent: "المندوب" }, SORT = { total: ["الأكبر دينًا", (a, b) => b.total - a.total], days: ["الأقدم دينًا", (a, b) => b.days - a.days], name: ["الاسم", (a, b) => a.name.localeCompare(b.name, "ar")] };
    let r = null, picked = () => null, turn = 0;
    const go = () => run(null, load), draw = () => paint(), list = (o) => Object.entries(o).map(([id, n]) => ({ id, name: Array.isArray(n) ? n[0] : n })), on = (el, fn) => { el.onchange = fn; return el; };
    const who = on(select([{ id: "customer", name: "العملاء" }, { id: "supplier", name: "الموردون" }], kind), go), date = on(h("input", { type: "date", value: localDay() }), go), step = on(h("input", { inputMode: "numeric", value: "30" }), go), agent = on(select(B.agents, undefined, "الكل"), go), group = on(select(B.groups, undefined, "الكل"), go);
    const SHOW = { due: ["عليهم دين", (x) => x.total > 0], late: ["دين أقدم من فترتين", (x) => x.buckets[2] + x.buckets[3] + x.buckets[4] > 0], last: ["دين في أقدم فترة", (x) => x.buckets[4] > 0], over: ["تجاوزوا سقف الدين", (x) => x.limit > 0 && x.total > x.limit], credit: ["أرصدة معكوسة (لهم عندنا)", (x) => x.total < 0] };
    const show = on(select(list(SHOW), "due"), draw), by = on(select(list(BY), "party"), draw), sort = on(select(list(SORT), "total"), draw), name = h("input", { placeholder: "اسم أو رقم أو مدينة", oninput: draw }), least = h("input", { inputMode: "decimal", value: "1", oninput: draw });
    const grid = h("div", { className: "lines wrap" }), note = h("div", { className: "snote" }), head = h("div", { className: "printonly" }), sums = Object.fromEntries(["total", "n", "old", "cheques"].map((k) => [k, out("0", "gold")]));
    const source = (x) => { if (!x) return toast("اختر سطرًا من التقرير أولًا", true); if (x.id) return x.total > 0 ? unpaid(x, r.kind, r.date, r.step) : statement(x); const box = by.value === "agent" ? agent : group, to = [...box.options].find((o) => o.text === x.name); if (!to) return toast("لا يوجد تفصيل لهذا السطر", true); box.value = to.value; by.value = "party"; go(); };
    function paint() {
      if (!r) return;
      let floor = 0; try { floor = parse(least.value); } catch { /* still typing */ }
      const asked = r.rows.filter((x) => SHOW[show.value][1](x) && (!name.value.trim() || `${x.name} ${x.code} ${x.city}`.includes(name.value.trim()))), seen = asked.filter((x) => Math.abs(x.total) >= floor), small = asked.filter((x) => Math.abs(x.total) < floor), add = (a, x) => { for (const k of ["total", "opening", "cheques"]) a[k] += x[k]; x.buckets.forEach((v, i) => { a.buckets[i] += v; }); a.days = Math.max(a.days, x.days); a.n++; return a; }, none = () => ({ total: 0, opening: 0, cheques: 0, buckets: [0, 0, 0, 0, 0], days: 0, n: 0 });
      const all = seen.reduce(add, none()), whole = by.value === "party", few = new Map(); let rows = seen;
      if (!whole) { for (const x of seen) { const n = x[by.value] ?? (by.value === "agent" ? "بلا مندوب" : "بلا مجموعة"); if (!few.has(n)) few.set(n, { name: n, ...none() }); add(few.get(n), x); } rows = [...few.values()]; }
      rows = rows.toSorted(SORT[sort.value][1]);
      const d = r.step, names = [0, 1, 2, 3].map((i) => `${i ? i * d + 1 : 0}–${(i + 1) * d}`).concat(`أكثر من ${4 * d}`), credit = show.value === "credit", sup = r.kind === "supplier", first = whole ? (sup ? "المورد" : "العميل") : BY[by.value];
      picked = sheet(grid, [[first, (x) => btn(x.name, () => source(x), "link")], !whole && [sup ? "الموردون" : "العملاء", (x) => String(x.n), 1], ["الرصيد", (x) => signed(x.total, cash), 1], ...(credit ? [] : names.map((n, i) => [n, (x) => (x.buckets[i] ? h("span", { className: i === 4 ? "bad" : "" }, cash(x.buckets[i])) : ""), 1])), !credit && ["أقدمه (يوم)", (x) => String(x.days), 1],
        whole && [sup ? "آخر دفعة" : "آخر قبض", "paid_on"], whole && ["قيمتها", (x) => (x.paid ? cash(x.paid) : ""), 1], all.cheques > 0 && ["شيكات معلّقة", (x) => (x.cheques ? cash(x.cheques) : ""), 1], whole && !group.value && ["المجموعة", (x) => x.group ?? ""], whole && rows.some((x) => x.mobile || x.phone) && ["الهاتف", (x) => x.mobile || x.phone || ""]], rows,
        { source, cls: (x) => (x.limit > 0 && x.total > x.limit ? "warn" : ""), foot: { [first]: "المجموع", "العملاء": String(all.n), "الموردون": String(all.n), "الرصيد": cash(all.total), "شيكات معلّقة": cash(all.cheques), ...Object.fromEntries(names.map((n, i) => [n, cash(all.buckets[i])])) } });
      sums.total.textContent = cash(all.total); sums.n.textContent = String(all.n); sums.old.textContent = `${cash(all.buckets[4])} (${percent(all.buckets[4], all.total) || "0%"})`; sums.cheques.textContent = cash(all.cheques);
      fill(head, h("h2", {}, `${sup ? "ديون الموردين علينا" : "ديون العملاء"} في ${r.date}`), h("p", {}, [B.company, ...[show, agent, group].filter((x) => x.value && x.value !== "due").map((x) => x.selectedOptions[0].text)].join(" — ")));
      const reverse = r.rows.filter((x) => x.total < 0);
      fill(note, h("strong", {}, `${cash(Math.abs(all.total))} على ${all.n} ${sup ? "موردًا" : "عميلًا"}`.replace("على", credit ? "لصالح" : sup ? "لصالح" : "على")), h("span", { className: "mute" }, "الفترات بالأيام. كل دفعة أو مرتجع يسدّد أقدم دين أولًا."), small.length > 0 && h("span", { className: "warn" }, `أُخفي ${small.length} حسابًا رصيده أقل من ${fmt(floor)}، ومجموعها ${cash(Math.abs(small.reduce((a, x) => a + x.total, 0)))}.`), all.opening > 0 && h("span", { className: "warn" }, `منها ${cash(all.opening)} من رصيد أول المدة، وعمره الحقيقي أكبر من الظاهر.`),
        !credit && reverse.length > 0 && h("span", { className: "mute" }, `لا يشمل ${reverse.length} حسابًا رصيده معكوس بمجموع ${cash(-reverse.reduce((a, x) => a + x.total, 0))}.`), B.importedAt && r.date > B.importedAt && h("span", { className: "warn" }, `بيانات كريستال مستوردة حتى ${B.importedAt}. ما بيع أو قُبض فيه بعدها لا يظهر هنا.`));
      grid.scrollTop = 0;
    }
    async function load() {
      const mine = ++turn, days = Number(parse(step.value, 0)), want = who.value;
      if (!(days >= 1 && days <= 365)) throw Error("اكتب عدد أيام الفترة من 1 إلى 365");
      const got = await api(`ageing?${query({ kind: want, date: date.value, step: days, agentId: agent.value, groupId: group.value })}`);
      if (mine === turn) { r = { ...got, kind: want }; paint(); }
    }
    fill(page, h("div", { className: "bar noprint" }, h("h2", {}, "أعمار الديون"), btn("كشف حساب", () => { const x = picked(); x?.id ? statement(x) : toast("اختر سطر عميل أو مورد أولًا", true); }), btn("PDF", () => print()), action("تنفيذ", load, "push"), btn("التفصيل", () => source(picked())), ...paperBtns()), head,
      h("div", { className: "split" }, h("div", { className: "smain" }, grid, note), h("div", { className: "sopts noprint" },
        fold("التقرير", true, ["الديون على", who], ["حتى تاريخ", date], ["أيام كل فترة", step], ["العرض", show], ["حسب", by], ["الترتيب", sort]), fold("تصفية", true, ["بحث", name], ["إخفاء أقل من", least], ["المندوب", agent], ["المجموعة", group]), fold("الخلاصة", true, ["مجموع الدين", sums.total], ["عدد الحسابات", sums.n], ["أقدم فترة", sums.old], ["شيكات معلّقة", sums.cheques]))));
    return load();
  }, `ageing${kind}`);
}
/** The documents that one party has not fully paid. */
function unpaid(x, kind, date, step) {
  open(`غير المسدد: ${x.name}`, async (page) => {
    const { rows } = await api(`ageing?${query({ kind, date, step, accountId: x.id })}`), grid = h("div", { className: "lines wrap" }), left = rows.reduce((a, d) => a + d.left, 0);
    const source = (d) => { if (!d) return toast("اختر سطرًا أولًا", true); if (d.invoice_id) return invoiceView(d.invoice_id); if (d.old_id) return oldView(d.old_id); if (VOUCHER[d.kind] && !d.opening) return voucherView(d.journal_id); toast("لا يوجد مستند مستقل لهذا السطر", true); };
    const picked = sheet(grid, [["التاريخ", "date"], ["النوع", (d) => (d.opening ? "رصيد أول المدة" : d.type ?? entryName(d))], ["الرقم", (d) => (d.opening ? "" : btn(d.doc_number || d.number || "عرض", () => source(d), "link"))], ["المبلغ", (d) => fmt(d.amount), 1], ["الباقي", (d) => fmt(d.left), 1], ["العمر (يوم)", (d) => String(d.days), 1], ["البيان", "memo"]], rows, { source, foot: { "التاريخ": "المجموع", "الباقي": fmt(left) } });
    fill(page, h("div", { className: "bar noprint" }, h("h2", {}, "المستندات غير المسددة"), btn("كشف حساب", () => statement(x)), btn("المصدر", () => source(picked()), "push"), ...paperBtns()), h("p", {}, h("strong", {}, x.name), ` — غير المسدد حتى ${date}: ${fmt(left)}`), grid);
  }, `unpaid${kind}${x.id}${date}`);
}
/** pre: the dates and warehouse of the report it was opened from. */
function movement(it, pre = {}) {
  open(it ? `حركة: ${it.name}` : "حركة مادة", (page, t) => {
    wide(t);
    let r = null, picked = () => null, turn = 0;
    const off = new Set(), go = () => item.id && run(null, load), item = combo(() => "find/items?all=1&flat=1&", (x) => x && (off.clear(), go()), { value: it ?? null }), dates = span(pre.from || `${localDay().slice(0, 4)}-01-01`, !pre.to, go);
    if (pre.to) dates.b.value = pre.to;
    const store = select(B.warehouses, pre.warehouse ?? B.user.warehouseId, "كل المستودعات"), before = check("إظهار الرصيد السابق", true); store.disabled = !!B.user.warehouseId; store.onchange = go; before.el.querySelector("input").onchange = () => draw();
    const grid = h("div", { className: "lines wrap" }), note = h("div", { className: "snote" }), head = h("div", { className: "printonly" }), kinds = h("div", { className: "fbox" }), sums = Object.fromEntries(["opening", "in", "out", "closing"].map((k) => [k, out("0", "gold")]));
    const source = (x) => { if (!x) return toast("اختر سطرًا من التقرير أولًا", true); if (x.invoice_id) return invoiceView(x.invoice_id); if (x.old_id) return oldView(x.old_id); toast(x.unexplained ? "هذا السطر فرق بين مستندات كريستال ورصيده، وليس مستندًا" : x.kind === "stock" || x.kind === "balance" ? "لا يوجد مستند مستقل لهذه الحركة" : "ليست لديك صلاحية عرض هذا المستند", true); };
    function draw() {
      if (!r) return;
      const rows = r.lines.filter((x) => !off.has(x.type)), MAX = 1000, cut = Math.max(0, rows.length - MAX), hidden = r.lines.length - rows.length, sum = (sign) => rows.reduce((a, x) => a + Math.max(sign * x.move, 0), 0), seen = rows.some((x) => x.price !== undefined);
      picked = sheet(grid, [["التاريخ", "date"], ["نوع الحركة", "type"], ["رقم المستند", (x) => (x.invoice_id || x.old_id ? btn(x.number || "عرض", () => source(x), "link") : x.number)], seen && ["الاسم", "party"], B.warehouses.length > 1 && !store.value && ["المستودع", "warehouse"], ["الكمية", (x) => (x.qty === undefined ? "" : `${withGift(x)} ${x.unit_name}`), 1], seen && ["السعر", (x) => (x.price === undefined ? "" : `${fmt(x.price)}${x.currency ? ` ${x.currency}` : ""}`), 1],
        ["داخل", (x) => (x.move > 0 ? qty(x.move) : ""), 1], ["خارج", (x) => (x.move < 0 ? qty(-x.move) : ""), 1], ["الرصيد", (x) => signed(x.balance), 1], rows.some((x) => x.memo) && ["البيان", "memo"]], rows.slice(cut), { source, skipped: cut, cls: (x) => (x.unexplained ? "warn" : ""),
        first: before.on && { "نوع الحركة": "رصيد سابق", "الرصيد": signed(cut ? rows[cut].balance - rows[cut].move : r.opening) }, foot: { "التاريخ": "المجموع", "داخل": qty(sum(1)), "خارج": qty(sum(-1)), "الرصيد": signed(r.closing) } });
      for (const k of Object.keys(sums)) sums[k].textContent = qty(r[k]);
      const gap = r.lines.filter((x) => x.unexplained).reduce((a, x) => a + x.move, 0), u = r.item.unit;
      fill(head, h("h2", {}, `حركة مادة: ${r.item.name}`), h("p", {}, `${B.company} — ${dates.text}${store.value ? ` — ${store.selectedOptions[0].text}` : ""} — الكميات بوحدة: ${u}`));
      fill(note, h("strong", {}, `رصيد نهاية الفترة ${qty(r.closing)} ${u}`), r.stock !== r.closing && h("span", { className: "mute" }, `الرصيد الحالي ${qty(r.stock)} ${u}`), h("span", { className: "mute" }, `داخل وخارج والرصيد بوحدة: ${u}`),
        r.lines.some((x) => x.unexplained) && h("span", { className: "warn" }, `مستندات كريستال لا تفسّر رصيده كاملًا: الفرق ${qty(gap)} ${u}، وهو ظاهر في سطر مستقل.`), hidden > 0 && h("span", { className: "warn" }, `أُخفيت ${hidden} حركة حسب الخيارات. عمود الرصيد يشمل كل الحركات.`), cut > 0 && h("span", { className: "warn" }, `تظهر آخر ${MAX} حركة من أصل ${rows.length}. المجاميع تشملها كلها.`));
      grid.scrollTop = grid.scrollHeight;
    }
    async function load() {
      if (!item.id) throw Error("اختر المادة");
      const mine = ++turn, got = await api(`movement?${query({ itemId: item.id, ...dates.values(), warehouseId: store.value })}`);
      if (mine !== turn) return;
      r = got; t.title = `حركة: ${r.item.name}`; drawTabs();
      const names = [...new Set(r.lines.map((x) => x.type))].sort();
      fill(kinds, names.map((n) => { const c = check(n, !off.has(n)); c.el.querySelector("input").onchange = () => { c.on ? off.delete(n) : off.add(n); draw(); }; return c.el; }), !names.length && h("span", { className: "mute" }, "لا يوجد"));
      draw();
    }
    fill(page, h("div", { className: "bar noprint" }, h("h2", {}, "حركة مادة"), btn("PDF", () => print()), action("تنفيذ", load, "push"), btn("المصدر", () => source(picked())), ...paperBtns()), head,
      h("div", { className: "split" }, h("div", { className: "smain" }, grid, note), h("div", { className: "sopts noprint" },
        fold("المادة", true, ["اسم المادة", item.el], ["المستودع", store], before.el), fold("تاريخ البداية والنهاية", true, ...dates.rows), fold("الكميات", true, ["الرصيد السابق", sums.opening], ["مجموع الداخل", sums.in], ["مجموع الخارج", sums.out], ["الرصيد", sums.closing]), fold("أنواع الحركات", true, kinds))));
    return it ? load() : item.input.focus();
  }, it && `move${it.id}${JSON.stringify(pre)}`);
}
function trial() {
  open("ميزان المراجعة", (page) => {
    const out = h("div"), p = period(), depth = select([1, 2, 3, 4, 9].map((n) => ({ id: n, name: n === 9 ? "كل المستويات" : `المستوى ${n}` })), 3);
    const go = async () => {
      const roots = rollUp(await api(`trial?${query(p.values())}`), ["opening", "debit", "credit"]), rows = [], max = Number(depth.value);
      const visit = (r) => { if (r.opening || r.debit || r.credit) { rows.push(r); if (r.level + 1 < max) r.kids.forEach(visit); } };
      roots.forEach(visit); const sum = (k) => roots.reduce((a, r) => a + r[k], 0);
      fill(out, table([["الحساب", (r) => h("span", { style: `padding-inline-start:${r.level * 20}px` }, `${r.code} — ${r.name}`)], ["رصيد سابق", (r) => fmt(r.opening), 1], ["مدين", (r) => fmt(r.debit), 1], ["دائن", (r) => fmt(r.credit), 1], ["الرصيد", (r) => fmt(r.opening + r.debit - r.credit), 1]], rows, { foot: ["المجموع", sum("opening"), sum("debit"), sum("credit"), sum("opening") + sum("debit") - sum("credit")] }));
    };
    fill(page, h("div", { className: "bar" }, h("h2", {}, "ميزان المراجعة"), p.els, field("التفصيل", depth), action("عرض", go, "go noprint"), ...paperBtns()), out);
    return go();
  }, "trial");
}
function daily() {
  open("ملخص يومي", (page) => {
    const out = h("div"), p = period(`${localDay().slice(0, 7)}-01`);
    const go = async () => { const rows = await api(`daily?${query(p.values())}`); fill(out, table([["التاريخ", "date"], ["النوع", (r) => KINDS[r.kind]], ["العدد", (r) => String(r.n), 1], ["الإجمالي", (r) => fmt(r.total), 1], can("cost") && ["الربح", (r) => (r.kind.startsWith("sale") ? fmt(r.profit) : ""), 1]], rows, { empty: "لا توجد فواتير محفوظة في هذا البرنامج خلال الفترة" })); };
    fill(page, h("div", { className: "bar" }, h("h2", {}, "ملخص يومي"), p.els, action("عرض", go, "go noprint"), ...paperBtns()), out);
    return go();
  }, "daily");
}
// ---------- invoice types, printing, tax ----------
const section = (name, on, ...kids) => h("details", { className: "part", name: "", open: on }, h("summary", {}, name), h("div", { className: "grid2" }, ...kids));
const PAPERS = [{ id: "A4", name: "A4" }, { id: "A5", name: "A5" }, { id: "80mm", name: "إيصال 80 مم" }];
const typeList = () => open("أنواع الفواتير", async (page, t) => {
  await reboot();
  fill(page, h("div", { className: "bar" }, h("h2", {}, "أنواع الفواتير"), btn("نوع جديد", () => typePage(null), "go")),
    h("p", { className: "mute" }, "لكل نوع اسمه وحساباته وقيمه الافتراضية وصلاحياته وطباعته. أضف نوعًا جديدًا إذا أردت مثلًا «كاش» أو «مبيع مندوبين»، وسيظهر في القائمة."),
    table([["الاسم", (x) => btn(x.name, () => typePage(x), "link")], ["التصنيف", (x) => KIND[x.kind]], ["طريقة الدفع", (x) => ({ cash: "نقدي", credit: "آجل" })[x.pay] ?? "حسب العميل"], ["العميل الافتراضي", (x) => x.account?.name], ["بداية الترقيم", (x) => (x.start ? String(x.start) : "مشترك"), 1], ["المستخدمون", (x) => (x.users.length ? `${x.users.length} مستخدم` : "الكل")], ["الحالة", (x) => h("span", { className: `tag ${x.active ? "" : "closed"}` }, x.active ? "فعّال" : "موقوف")], ["", (x) => btn("تعديل", () => typePage(x), "link")]], B.types));
}, "types");
function typePage(x) {
  open(x ? `نوع: ${x.name}` : "نوع فاتورة جديد", async (page, t) => {
    const users = B.user.admin ? (await api("users")).filter((u) => !u.admin && u.active) : [], text = (v = "") => h("input", { value: v }), acc = (v, placeholder, kind) => accountBox({ value: v ?? null, placeholder, kind });
    const name = text(x?.name), printName = text(x?.printName); printName.placeholder = "مثل اسم الفاتورة";
    const kind = select(Object.entries(KIND).map(([id, n]) => ({ id, name: n })), x?.kind ?? "sale"); kind.disabled = !!x;
    const party = acc(x?.account, "بلا"), cash = acc(x?.cash, "صندوق المستخدم أو الفرع"), main = acc(x?.main, "حساب الفرع أو الحساب العام");
    const wh = select(B.warehouses, x?.warehouseId, "مستودع المستخدم"), level = select(B.levels, x?.levelId, "حسب بطاقة العميل"), pay = select([{ id: "credit", name: "آجل" }, { id: "cash", name: "نقدي" }], x?.pay, "حسب العميل"), cur = select(B.currencies, x?.currencyId, "العملة الأساسية"), start = h("input", { inputMode: "numeric", value: String(x?.start ?? 0) });
    const flag = Object.fromEntries([["needParty", "يجب اختيار العميل أو المورد"], ["fixParty", "منع تغيير العميل"], ["fixDate", "منع تغيير التاريخ"], ["fixWarehouse", "منع تغيير المستودع"], ["fixPay", "منع تغيير طريقة الدفع"], ["auto", "طباعة تلقائية بعد الحفظ"], ["noTax", "بلا ضريبة لهذا النوع"]].map(([k, n]) => [k, check(n, !!x?.[k])]));
    const active_ = check("فعّال (يظهر في القائمة)", x?.active ?? true), who = users.map((u) => [u.id, check(u.name, x?.users.includes(u.id) ?? false)]);
    const cols = [["code", "رمز المادة"], ["stock", "الرصيد"], ["discount", "الخصم"], ["gift", "الهدية"], ["note", "ملاحظة"]].map(([k, n]) => [k, check(n, !x?.hide.includes(k))]);
    const paper_ = select(PAPERS, x?.paper, "الإعداد العام"), copies = select([1, 2, 3, 4, 5].map((n) => ({ id: n, name: String(n) })), x?.copies || undefined, "الإعداد العام");
    t.save = action("حفظ (F9)", async () => {
      await api("types", { id: x?.id, kind: kind.value, name: name.value, printName: printName.value, accountId: party.id, cashId: cash.id, mainId: main.id, warehouseId: Number(wh.value) || null, levelId: Number(level.value) || null, currencyId: Number(cur.value) || null, pay: pay.value, start: parse(start.value, 0),
        ...Object.fromEntries(Object.entries(flag).map(([k, c]) => [k, c.on])), active: active_.on, users: B.user.admin ? who.filter(([, c]) => c.on).map(([id]) => id) : x?.users ?? [], hide: cols.filter(([, c]) => !c.on).map(([k]) => k), paper: paper_.value, copies: Number(copies.value) || 0 });
      closeTab(t, true); await reboot(); drawMenu(); typeList(); toast("تم الحفظ");
    }, "go");
    fill(page, h("div", { className: "bar" }, h("h2", {}, t.title), active_.el, t.save), h("div", { className: "two" },
      h("div", {}, section("معلومات", true, field("اسم الفاتورة", name), field("الاسم الطباعي", printName)), section("التصنيف", true, field("نوع الفاتورة", kind)),
        section("الحسابات الافتراضية", true, field("حساب العميل", party.el), field("حساب النقدية", cash.el), field("حساب المواد", main.el)),
        section("قيم افتراضية", true, field("المستودع", wh), field("سياسة التسعير", level), field("طريقة الدفع", pay), B.currencies.length > 1 && field("العملة", cur), field("بداية الترقيم (0 = ترقيم مشترك)", start))),
      h("div", {}, section("صلاحيات الإدخال", true, ["needParty", "fixParty", "fixDate", "fixWarehouse", "fixPay"].map((k) => flag[k].el)),
        section("صلاحيات المستخدم", true, B.user.admin ? [who.length ? h("p", { className: "mute full" }, "إذا لم تختر أحدًا فالنوع متاح لكل من يملك صلاحية هذه الفواتير.") : h("p", { className: "mute full" }, "لا يوجد مستخدمون بعد غير المدير. أضفهم من «أدوات ← إدارة المستخدمين»."), who.map(([, c]) => c.el)] : h("p", { className: "mute" }, "يغيّرها مدير النظام فقط.")),
        section("الطباعة", true, field("حجم الورق", paper_), field("عدد النسخ", copies), flag.auto.el), section("الضرائب", true, flag.noTax.el), section("المظهر: أعمدة شاشة الإدخال", true, cols.map(([, c]) => c.el)))));
  }, x && `type${x.id}`);
}

/** Reads a picture and makes it small enough to keep with the settings. */
async function smallPicture(file, tall = 300) {
  const url = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => no(Error("تعذرت قراءة الملف")); r.readAsDataURL(file); });
  const img = new Image(); img.src = url;
  try { await img.decode(); } catch { throw Error("الملف ليس صورة صالحة"); }
  const f = Math.min(1, 600 / img.naturalWidth, tall / img.naturalHeight), c = h("canvas", { width: Math.max(1, Math.round(img.naturalWidth * f)), height: Math.max(1, Math.round(img.naturalHeight * f)) }), g = c.getContext("2d");
  g.drawImage(img, 0, 0, c.width, c.height);
  const png = c.toDataURL("image/png"); if (png.length < 390000) return png;
  g.globalCompositeOperation = "destination-over"; g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.85);
}
const SAMPLE = () => ({ title: typesOf("sale")[0]?.name ?? KIND.sale, number: 1250, date: localDay(), branch: B.branches[0]?.name, user: B.user.name, party: "اسم العميل", party_phone: "0599000000", party_address: "العنوان", memo: "", currency_id: 1, currency_name: B.currencies[0].name, discount: 10000, total: 0, paid: 100000, balance_before: 500000,
  lines: [{ code: "101", name: "مادة أولى", qty: 10000, gift: 1000, unit_name: "كرتونة", price: 55000, discount: 0, amount: 550000, tax_bp: B.tax.enabled ? B.tax.rate : 0, note: "" }, { code: "205", name: "مادة ثانية باسم أطول", qty: 3000, gift: 0, unit_name: "علبة", price: 12500, discount: 2500, amount: 35000, tax_bp: B.tax.enabled ? B.tax.rate : 0, note: "ملاحظة" }] });
function printPage() {
  open("إعدادات الطباعة", (page, t) => {
    const o = B.print; let logo = o.logo;
    const size = select(PAPERS, o.paper), font = h("input", { type: "number", min: 9, max: 24, value: String(o.font) }), copies = select([1, 2, 3, 4, 5].map((n) => ({ id: n, name: String(n) })), o.copies), header = h("input", { value: o.header, placeholder: "نص يظهر تحت اسم الشركة" });
    const file = h("input", { type: "file", accept: "image/*", onchange: () => run(null, async () => { if (file.files[0]) { logo = await smallPicture(file.files[0]); draw(); } }) });
    const flags = [["code", "رمز المادة"], ["unit", "الوحدة"], ["price", "الأسعار والمبالغ"], ["discount", "الخصم"], ["note", "ملاحظة السطر"], ["count", "عدد الأقلام ومجموع الكمية"], ["words", "المبلغ كتابة"], ["phone", "هاتف العميل وعنوانه"], ["branch", "الفرع"], ["seller", "منظم الفاتورة"], ["balance", "الرصيد السابق والحالي"], ["signatures", "الختم والتوقيع"], ["auto", "طباعة تلقائية بعد حفظ كل فاتورة"]].map(([k, n]) => [k, check(n, o[k])]);
    const titles = Object.keys(ORDER).map((k) => [k, h("input", { value: o.titles[k] ?? "", placeholder: ORDER[k] })]), view = h("div", { className: "preview" });
    const now = () => ({ paper: size.value, font: Math.min(24, Math.max(9, Math.round(Number(font.value)) || 14)), copies: Number(copies.value), header: header.value, logo, ...Object.fromEntries(flags.map(([k, c]) => [k, c.on])), titles: Object.fromEntries(titles.map(([k, i]) => [k, i.value])) });
    const sample = () => { const d = SAMPLE(), x = taxOf(d.lines.map((l) => ({ amount: l.amount, bp: l.tax_bp })), d.discount, B.tax.included); return { ...d, tax: x.tax, taxes: x.groups, total: x.total, tax_included: B.tax.included, balance_after: d.balance_before + x.total - d.paid }; };
    const draw = () => fill(view, paper(sample(), now()));
    const left = h("div", { oninput: draw, onchange: draw }, section("الورقة", true, field("حجم الورق", size), field("حجم الخط", font), field("عدد النسخ", copies), field("سطر تحت اسم الشركة", header)),
      section("الشعار", true, file, btn("إزالة الشعار", () => { logo = ""; file.value = ""; draw(); })), section("ما يظهر على الورقة", true, flags.map(([, c]) => c.el)), section("عناوين الطلبيات والعروض", false, titles.map(([k, i]) => field(ORDER[k], i))));
    t.save = action("حفظ (F9)", async () => { await api("settings", { print: now() }); await reboot(); toast("تم الحفظ"); }, "go");
    fill(page, h("div", { className: "bar" }, h("h2", {}, "إعدادات الطباعة"), btn("طباعة تجريبية", () => { const o = now(); printPaper(() => paper(sample(), o), { paper: o.paper, copies: 1 }); }), t.save), h("p", { className: "mute" }, "اسم الشركة وهاتفها وعنوانها وتذييل الورقة في «ملف ← خيارات الملف». وعنوان كل فاتورة وحجم ورقها في «تعاريف ← أنواع الفواتير»."), h("div", { className: "two" }, left, h("div", {}, h("h2", {}, "معاينة"), view)));
    draw();
  }, "print");
}
function taxSettings() {
  open("إعدادات الضريبة", (page, t) => {
    const on = check("تفعيل الضريبة في الفواتير والطلبيات", B.tax.enabled), rate = h("input", { inputMode: "decimal", value: String(B.tax.rate / 100) }), number = h("input", { value: B.tax.number }), kind = select([{ id: "", name: "الأسعار بدون الضريبة، وتُضاف في الفاتورة" }, { id: "1", name: "الأسعار شاملة الضريبة" }], B.tax.included ? "1" : ""), eg = h("p", { className: "mute" });
    const draw = () => { try { const x = taxOf([{ amount: 100000, bp: parse(rate.value, 2) }], 0, !!kind.value); eg.textContent = `مثال: مادة سعرها 100 ← صافٍ ${fmt(x.total - x.tax)} + ضريبة ${fmt(x.tax)} = ${fmt(x.total)}`; } catch { eg.textContent = ""; } };
    t.save = action("حفظ (F9)", async () => { await api("settings", { tax: { enabled: on.on, rate: parse(rate.value, 2), included: !!kind.value, number: number.value } }); await reboot(); toast("تم الحفظ. تُطبَّق على المستندات الجديدة فقط"); }, "go");
    fill(page, h("div", { className: "bar" }, h("h2", {}, "إعدادات الضريبة"), t.save), on.el, h("div", { className: "grid2", oninput: draw, onchange: draw }, field("النسبة العامة %", rate), field("طريقة الأسعار", kind), field("الرقم الضريبي لشركتك", number)), eg,
      h("ul", { className: "mute" }, ["نسبة خاصة لمادة: من بطاقة المادة.", "عميل معفى: من بطاقة العميل.", "نوع فاتورة بلا ضريبة: من «أنواع الفواتير».", "من يغيّر النسبة داخل المستند: صلاحية في «أدوات ← إدارة المستخدمين».", "المطلوب دفعه عن أي فترة: في «تقارير مالية ← الإقرار الضريبي»."].map((x) => h("li", {}, x))));
    draw();
  }, "tax");
}
function taxPage() {
  open("الإقرار الضريبي", (page) => {
    const out = h("div", { className: "page" }), p = period(`${localDay().slice(0, 7)}-01`);
    const go = async () => {
      const r = await api(`tax?${query(p.values())}`), line = (n, v, cls = "") => h("div", { className: cls }, `${n} `, h("b", {}, fmt(v)));
      fill(out, table([["البيان", (x) => KINDS[x.kind]], ["النسبة", (x) => `${x.bp / 100}%`, 1], ["المبلغ قبل الضريبة", (x) => fmt(x.net), 1], ["الضريبة", (x) => fmt(x.tax), 1]], r.rows, { empty: "لا توجد فواتير في هذه الفترة" }),
        h("div", { className: "totals" }, line("ضريبة المبيعات", r.output), line("ضريبة المشتريات", r.input), line(r.due < 0 ? "لصالحك" : "المطلوب دفعه", Math.abs(r.due))),
        r.other !== 0 && h("p", { className: "warn" }, `توجد حركات أخرى على حساب الضريبة في الفترة بقيمة ${fmt(r.other)}، مثل دفعات أو قيود يدوية.`), h("p", { className: "mute" }, `رصيد حساب الضريبة في نهاية الفترة: ${fmt(Math.abs(r.balance))}${r.balance > 0 ? " (علينا)" : r.balance < 0 ? " (لنا)" : ""}`));
    };
    fill(page, h("div", { className: "bar" }, h("h2", {}, "الإقرار الضريبي"), p.els, action("عرض", go, "go noprint"), ...paperBtns()), out);
    return go();
  }, "taxreport");
}

// ---------- users ----------
// Rows of the permissions table: name, then the permission to see, to add and to cancel
const PERM_ROWS = [["فواتير البيع", "view_sale", "sale", "void_sale"], ["مرتجع البيع", "view_sale_return", "sale_return", "void_sale_return"], ["فواتير الشراء وطلبياته", "view_purchase", "purchase", "void_purchase"], ["مرتجع الشراء", "view_purchase_return", "purchase_return", "void_purchase_return"], ["طلبيات البيع وعروض الأسعار", "view_order", "order"],
  ["سندات القبض", "view_receipt", "receipt", "void_receipt"], ["سندات الدفع", "view_payment", "payment", "void_payment"], ["سندات القيد", "view_journal", "journal", "void_journal"], ["الشيكات", null, "cheque", "void_cheque"], ["المناقلة والجرد", null, "stock"], ["نقطة البيع والمرتجع فيها", null, "pos", "pos_return"], ["ورديات نقاط البيع كلها", "pos_manage"], ["المواد والأسعار", null, "items"], ["العملاء والموردون", null, "parties"], ["شجرة الحسابات", null, "accounts"], ["التقارير المخزنية", "stock_reports"], ["كل التقارير", "reports"], ["الإعدادات وإقفال الفترات", null, "settings"]];
const PERM_GROUPS = [["تقييد المستخدم داخل المستند", ["price", "discount", "below_cost", "credit_over", "tax_edit", "back_date", "all_accounts"]], ["ما يراه المستخدم", ["balance", "quantity", "cost", "export"]]];
const DOCS = ["sale", "sale_return", "purchase", "purchase_return", "receipt", "payment", "journal"];
const ROLE_SETS = { "مندوب مبيعات": { perms: ["order", "sale", "sale_return", "receipt", "balance", "quantity"], own: true }, "كاشير": { perms: ["pos", "pos_return", "receipt", "quantity"] }, "أمين مستودع": { perms: ["stock", "items", "quantity", "stock_reports", "view_sale", "view_purchase", "view_order"] },
  "محاسب": { perms: [...DOCS, ...DOCS.map((k) => `void_${k}`), "order", "cheque", "void_cheque", "price", "discount", "tax_edit", "back_date", "all_accounts", "balance", "quantity", "stock_reports", "reports", "cost", "export", "parties", "accounts"] } };
/** Users on the right, the chosen one's details on the left; permissions and limits open in their own windows. */
function userList() {
  open("إدارة المستخدمين", async (page, t) => {
    let rows = await api("users"), now = null, form = null;
    const list = h("div", { className: "ulist" }), pane = h("div", { className: "upane" }), search = h("input", { type: "search", placeholder: "اكتب هنا للبحث", oninput: () => drawList() });
    const drawList = () => { const q = search.value.trim(); fill(list, h("div", { className: "ptitle2" }, "لائحة المستخدمين"), search, table([["#", (u) => String(rows.indexOf(u) + 1)], ["الاسم الكامل", (u) => btn(u.name, () => pick(u), "link")], ["اسم الدخول", "username"], ["نشط", (u) => (u.active ? h("span", { className: "yes" }, "✔") : h("span", { className: "no_" }, "✖"))]], rows.filter((u) => `${u.name} ${u.username}`.includes(q)), { cls: (u) => (now && u.id === now.id ? "picked" : "") })); };
    const pick = (u) => { now = u; form = userForm(u, async (id) => { rows = await api("users"); pick(rows.find((x) => x.id === id) ?? null); }); fill(pane, form.el); drawList(); };
    t.save = action("حفظ (F9)", async () => { await form.save(); toast("تم الحفظ"); }, "go");
    fill(page, h("div", { className: "bar" }, h("h2", {}, "إدارة المستخدمين"), btn("جديد", () => { pick(null); form.first.focus(); }), t.save, btn("صلاحيات", () => form.grants()), btn("تقييد المستخدم", () => form.limits())), h("div", { className: "users" }, list, pane));
    pick(rows[0] ?? null);
  }, "users");
}
function userForm(u, done) {
  const user = h("input", { value: u?.username ?? "", autocomplete: "off" }), name = h("input", { value: u?.name ?? "" }), pw = h("input", { type: "password", autocomplete: "new-password", placeholder: u ? "اتركها فارغة لتبقى كما هي" : "8 أحرف على الأقل" });
  const admin = check("صلاحيات كاملة (مدير النظام)", !!u?.admin), active = check("تمكين الدخول", u?.active ?? true), perms = Object.entries(B.permNames).filter(([k]) => k !== "void").map(([k, n]) => [k, check(n, !!u && (u.perms.includes(k) || (k.startsWith("void_") && u.perms.includes("void"))))]), byKey = new Map(perms), inputs = new Map(perms.map(([k, c]) => [k, c.el.querySelector("input")])), box = (k) => inputs.get(k);
  const br = select(B.branches, u?.branch_id, "كل الفروع"), wh = select(B.warehouses, u?.warehouse_id, "كل المستودعات"), cash = accountBox({ placeholder: "بلا صندوق خاص", value: u?.cash_account_id ? { id: u.cash_account_id, name: u.cash_name } : null });
  const max = h("input", { inputMode: "decimal", value: u?.max_discount == null ? "" : String(u.max_discount / 100), placeholder: "بلا حد" }), own = check("يرى مستنداته فقط", !!u?.own_docs), ownBox = own.el.querySelector("input");
  const cellOf = (k) => { const x = box(k); x.ariaLabel = B.permNames[k]; x.title = B.permNames[k]; return x; };
  // Adding needs seeing: tick it along, and the other way round when it is taken away.
  const follow = (e) => { const row = PERM_ROWS.find((r) => r.slice(1).some((k) => k && box(k) === e.target)); if (!row || !row[1]) return; const [, see, add, off] = row; if (e.target.checked) box(see).checked = true; else if (e.target === box(see)) for (const k of [add, off]) if (k) box(k).checked = false; };
  const all = (on) => { for (const [k] of perms) box(k).checked = on; };
  const grid = h("div", { className: "dgrid", onchange: follow }, h("div", { className: "bar" }, h("span", { className: "mute" }, "دور جاهز:"), Object.entries(ROLE_SETS).map(([n, r]) => btn(n, () => { for (const [k] of perms) box(k).checked = r.perms.includes(k) || (k.startsWith("view_") && r.perms.includes(k.slice(5))); ownBox.checked = !!r.own; })), btn("تمكين الكل", () => all(true)), btn("تعطيل الكل", () => all(false))),
    h("div", { className: "wrap" }, h("table", { className: "grants" }, h("thead", {}, h("tr", {}, ["اسم الصلاحية", "عرض", "إضافة وتعديل", "إلغاء"].map((x) => h("th", {}, x)))), h("tbody", {}, PERM_ROWS.map(([n, ...keys]) => h("tr", {}, h("td", {}, n), [0, 1, 2].map((i) => h("td", {}, keys[i] && cellOf(keys[i])))))))));
  const limits = h("div", { className: "dgrid" }, PERM_GROUPS.map(([n, keys]) => h("fieldset", {}, h("legend", {}, n), h("div", { className: "ticks" }, keys.map((k) => byKey.get(k).el)))), h("fieldset", {}, h("legend", {}, "حدود"), rowsOf([["أقصى خصم يعطيه %", max]]), own.el));
  const save = async () => { const r = await api("users", { id: u?.id, username: user.value, name: name.value, password: pw.value || undefined, admin: admin.on, active: active.on, branchId: Number(br.value) || null, warehouseId: Number(wh.value) || null, cashAccountId: cash.id, maxDiscount: max.value.trim() ? parse(max.value, 2) : null, ownDocs: own.on, perms: perms.filter(([, c]) => c.on).map(([k]) => k) }); await done(r.id); };
  // For a new user the choices wait for the user to be saved.
  const sub = (title, body) => () => (admin.on ? toast("مدير النظام له كل الصلاحيات. ألغِ «صلاحيات كاملة» أولًا", true) : dialog(`${title}: ${name.value || "مستخدم جديد"}`, body, async () => { if (u) await save(); }, "تطبيق"));
  return { save, first: name, grants: sub("صلاحيات المستخدم", grid), limits: sub("تقييد المستخدم", limits),
    el: h("div", {}, h("div", { className: "ptitle2" }, "معلومات المستخدم"), h("div", { className: "fbox" }, rowsOf([["الاسم الكامل", name], ["اسم الدخول", user], ["كلمة المرور", pw], ["الفرع", br], ["المستودع", wh], ["صندوقه الخاص", cash.el], admin.el, active.el])), h("p", { className: "mute" }, u ? "الصلاحيات من زر «صلاحيات»، والقيود مثل السعر والخصم من زر «تقييد المستخدم»." : "اكتب البيانات، ثم حدد «صلاحيات» و«تقييد المستخدم»، ثم احفظ.")) };
}
const audit = () => open("سجل المراقبة", async (page, t) => { const rows = await api("audit"); fill(page, h("div", { className: "bar" }, h("h2", {}, "سجل المراقبة"), btn("تحديث", t.refresh)), table([["الوقت", (r) => new Date(r.at).toLocaleString("en-GB")], ["المستخدم", "username"], ["العملية", "action"], ["التفاصيل", "detail"]], rows)); }, "audit");
function password() {
  const old = h("input", { type: "password", required: true, autocomplete: "current-password" }), a = h("input", { type: "password", required: true, minLength: 8, autocomplete: "new-password" }), b = h("input", { type: "password", required: true, autocomplete: "new-password" });
  dialog("تغيير كلمة المرور", [field("الحالية", old), field("الجديدة (8 أحرف على الأقل)", a), field("تأكيد الجديدة", b)], async () => { if (a.value !== b.value) throw Error("كلمتا المرور غير متطابقتين"); await api("password", { old: old.value, password: a.value }); });
}

const dist = distribution({ h, fill, btn, action, api, query, open, dialog, table, field, check, select, accountBox, period, toast, run, fmt, localDay, can, boot: () => B, paperBtns, excel, views: { invoice: invoiceView, order: orderView, voucher: voucherView } });

const onDesign = designs({ h, fill, table, select, field, labelled, api, dialog, toast, run, fmt, qty, words, boot: () => B });
const itemCard = itemCards({ h, fill, field, check, btn, action, run, api, query, open, closeTab, dialog, table, select, accountBox, combo, tabbed, rowsOf, pairOf, small, out, toast, fmt, qty, plain, parse, mul, can, boot: () => B, reboot, printPaper, movement, smallPicture, showTracked, decorate, drawTabs, COST_BY, variants: () => variants });
const variants = variantPages({ h, fill, field, check, btn, action, run, api, open, closeTab, dialog, table, select, tabbed, small, toast, fmt, qty, plain, parse, can, boot: () => B, printPaper, smallPicture, itemCard, drawTabs });
const pos = posPages({ h, fill, field, labelled, rowsOf, check, btn, action, run, api, query, open, closeTab, dialog, table, select, accountBox, combo, period, small, out, toast, fmt, qty, plain, parse, mul, uuid, localDay, can, boot: () => B, net, typesOf, taxOf, bestOffer, printPaper, tabbed, drawTabs, variants: () => variants, KEPT, views: { invoice: invoiceView, voucher: voucherView }, refreshPos: async () => { const t = tabs.find((x) => x.key === "pos"); await t?.refresh(); } });
window.chrome?.webview?.addEventListener("message", (e) => { if (typeof e.data !== "string" || !e.data.startsWith("printed:")) return; dispatchEvent(new Event("afterprint")); if (e.data !== "printed:ok") toast("لم تُطبع الورقة. تحقق من طابعة الإيصالات ثم أعد الطباعة", true); });
const room = crystal({ h, labelled, foldText, fill, field, check, btn, action, run, api, query, open, closeTab, dialog, table, select, accountBox, itemLines, docHead, docFrame, invoiceForm, orderForm, sheet, span, fold, wide, tabbed, COST_BY, out, toast, fmt, qty, parse, mul, uuid, localDay, can, listPage, capped, printPaper, paperBtns, movement, itemDialog, boot: () => B, reboot, drawMenu, drawStatus,
  pages: { backupNow, itemList, offerList, printPage, yearClose, oldList, userList, audit, password, chequeList, dist, typeList, taxSettings, taxPage } });

start().catch((e) => toast(e.message, true));
