/**
 * Calls to the server, and what happens when it does not answer: search from a copy kept in this browser,
 * show pages seen before, and keep new documents until they can be sent. Each document carries its own key,
 * so sending it twice never saves it twice.
 */
const HALF_DAY = 12 * 36e5, NONE = Symbol("none"), LOST = "تعذر الاتصال بالخادم";

// ---------- storage ----------
let opened = null;
const base = () => (opened ??= new Promise((yes, no) => {
  const r = indexedDB.open("ledger-next", 1);
  r.onupgradeneeded = () => { r.result.createObjectStore("kv"); r.result.createObjectStore("seen"); r.result.createObjectStore("queue", { keyPath: "key" }); };
  r.onsuccess = () => yes(r.result); r.onerror = () => no(r.error);
}));
/** Runs one request and waits until it is safely on the disk. */
const on = async (store, mode, fn) => { const t = (await base()).transaction(store, mode, { durability: "strict" }), r = fn(t.objectStore(store)); return new Promise((yes, no) => { t.oncomplete = () => yes(r?.result); t.onerror = t.onabort = () => no(t.error); }); };
const get = (store, key) => on(store, "readonly", (s) => s.get(key)).catch(() => undefined);
const put = (store, value, key) => on(store, "readwrite", (s) => s.put(value, key));
const wipe = (store) => on(store, "readwrite", (s) => s.clear()).catch(() => {});

/** The same folding of Arabic spelling as the server's search. */
export const foldText = (s) => s.toLowerCase().replace(/[\u064B-\u0652\u0640]/g, "").replace(/[أإآٱ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").replace(/[٠-٩]/g, (d) => "٠١٢٣٤٥٦٧٨٩".indexOf(d)).replace(/\s+/g, " ").trim();

export function network({ user, expired, changed, toast }) {
  let down = false, pack = null, queue = [], probe = null, busy = false, late = null;
  const me = {
    get down() { return down; }, get queue() { return queue; },
    get mine() { return queue.filter((e) => e.state !== "sent"); },
  };
  const post = (path, data, signal) => fetch(`/api/${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data), signal });
  /** Answers of a server in front of ours, when ours is stopped. */
  const gone = (r) => r.status === 502 || r.status === 503 || r.status === 504;

  // ---------- the state of the line ----------
  function lost() { if (!down) { down = true; changed(); } clearTimeout(probe); probe = setTimeout(knock, 4000); }
  async function knock() {
    try { const r = await fetch("/api/status", { signal: AbortSignal.timeout(4000) }); if (gone(r)) throw 0; await r.json(); } catch { return lost(); }
    await back();
  }
  async function back() {
    clearTimeout(probe); if (!down) return;
    down = false; changed(); await left();
    if (user()) { try { await me.onback?.(); } catch { return; } await me.go(); }
  }
  addEventListener("online", () => down && knock());

  // ---------- calls ----------
  me.call = async (path, data, doc) => {
    const answer = async () => (data ? (path === "login" ? signIn(data) : path === "logout" ? signOut() : doc ? keep(path, data, doc()) : NONE) : local(path));
    if (down && (!data || doc)) { const r = await answer(); if (r !== NONE) return r; }
    let r, text, j;
    try {
      const wait = data ? (doc || path === "login" ? 20000 : 0) : /^(status|boot|find\/|balance)/.test(path) ? 6000 : 0;
      const signal = wait ? AbortSignal.timeout(wait) : undefined;
      r = data ? await post(path, data, signal) : await fetch(`/api/${path}`, { signal });
      if (gone(r)) throw 0;
      text = await r.text(); j = JSON.parse(text);
    } catch {
      lost();
      const kept = await answer(); if (kept !== NONE) return kept;
      throw Error(data ? LOST : `${LOST}. هذه الصفحة لم تُفتح من قبل على هذا الجهاز`);
    }
    if (down) back();
    if (r.status === 401) { if (path === "boot") await lock(); if (path !== "login") expired(); }
    if (!r.ok) throw Error(j.error);
    if (path === "login") await remember(data);
    else if (path === "logout") await clear();
    else if (path === "boot") await booted(j);
    else if (!data && text.length < 400000 && !/^(status|find\/|balance|offline\/|dist|users|audit|integrity|pos\/(shift|slip|receipt))/.test(path)) put("seen", { at: Date.now(), data: j }, path).catch(() => {});
    return j;
  };

  // ---------- who may open the kept copy ----------
  async function derive(password, salt) { const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]); return new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 600000 }, k, 256)); }
  async function remember({ username, password }) {
    if (!crypto.subtle) return; // only a page over https or on this computer can be opened again without the server
    const salt = crypto.getRandomValues(new Uint8Array(16));
    await put("kv", { username: username.trim().toLowerCase(), salt, hash: await derive(password, salt), until: Date.now() + HALF_DAY }, "door").catch(() => {});
  }
  async function signIn({ username, password }) {
    const d = await get("kv", "door");
    if (!d || !(await get("kv", "boot")) || d.username !== username.trim().toLowerCase()) throw Error(`${LOST}. الدخول دون اتصال متاح لآخر مستخدم دخل من هذا الجهاز فقط`);
    const h = await derive(password, d.salt);
    if (!h.every((x, i) => x === d.hash[i])) throw Error("اسم المستخدم أو كلمة المرور غير صحيحة");
    await put("kv", { ...d, until: Date.now() + HALF_DAY }, "door"); await put("kv", false, "leaving"); return { ok: true };
  }
  async function lock() { for (const k of ["door", "boot"]) { const v = await get("kv", k); if (v) await put("kv", { ...v, until: 0 }, k); } }
  async function signOut() { await lock(); await put("kv", true, "leaving"); return { ok: true }; }
  /** Finishes a sign-out that was asked for while the server was away. */
  async function left() { if (await get("kv", "leaving")) try { await post("logout", {}); await put("kv", false, "leaving"); } catch { /* next time */ } }
  /** A signed-out browser keeps no company data, except documents not sent yet. */
  async function clear() { pack = null; await wipe("kv"); await wipe("seen"); }

  // ---------- the kept copy ----------
  async function booted(b) {
    const old = await get("kv", "boot");
    if (old && old.data.user.id !== b.user.id) { pack = null; await wipe("seen"); await on("kv", "readwrite", (s) => s.delete("pack")).catch(() => {}); }
    await put("kv", { data: b, until: Date.now() + HALF_DAY }, "boot").catch(() => {});
  }
  const saved = async () => (pack ??= (await get("kv", "pack")) ?? null);
  async function refresh() {
    clearTimeout(late); late = setTimeout(() => me.go(), 10 * 60000);
    if (down || !user()) return;
    try { const p = await me.call("offline/pack"); if (p.userId !== user()?.id) return; pack = p; await put("kv", p, "pack"); } catch { /* the older copy stays */ }
  }
  const waiting = () => queue.filter((e) => e.state === "waiting" && e.company === pack?.company);
  async function local(path) {
    const [name, rest] = path.split("?"), q = Object.fromEntries(new URLSearchParams(rest));
    if (name === "status") return (await get("kv", "boot")) ? { setup: false } : NONE;
    if (name === "boot") {
      const b = await get("kv", "boot"), d = await get("kv", "door");
      if (!b) return NONE;
      if (Math.max(b.until, d?.until ?? 0) < Date.now()) throw Error("سجّل الدخول");
      return b.data;
    }
    const p = await saved();
    if (name === "find/items" && p) return items(p, q);
    if (name === "find/accounts" && p) { const w = foldText(q.q ?? "").split(" "); return p.accounts.filter((a) => (!q.kind || a.kind === q.kind || a.both) && w.every((x) => a.search.includes(x))).slice(0, 30).map((a) => ({ ...a })); }
    if (name === "balance" && p) { const a = p.accounts.find((x) => x.id == q.accountId); return typeof a?.balance === "number" ? { balance: waiting().reduce((s, e) => s + (e.doc.owed?.[a.id] ?? 0), a.balance) } : NONE; }
    const s = await get("seen", path);
    if (!s) return NONE;
    if (!name.startsWith("pos")) toast(`بلا اتصال: هذه آخر نسخة محفوظة، من ${new Date(s.at).toLocaleString("en-GB", { dateStyle: "short", timeStyle: "short" })}`);
    return s.data;
  }
  function items(p, q) {
    const text = (q.q ?? "").trim(), w = foldText(text).split(" "), wh = user()?.warehouseId ?? (q.warehouseId ? Number(q.warehouseId) : null), here = (x) => wh === null || x.warehouse_id === wh; let unitId, serial, found = null;
    if (text) for (const x of p.items) { const u = x.units.find((v) => v.barcode === text); if (u) { found = x; unitId = u.id; break; } }
    if (text && !found) { found = p.items.find((x) => x.lots?.some((l) => l.code === text && here(l))) ?? null; if (found) serial = text; }
    // As on the server: colours and sizes stand behind their parent unless one of them is named.
    const tops = new Map(p.items.filter((x) => x.variants).map((x) => [x.id, w.map((y) => x.search.includes(y))]));
    const list = found ? [found] : p.items.filter((x) => (q.parent ? x.parent_id == q.parent : w.every((y) => x.search.includes(y)) && (q.flat ? !x.variants : !(x.parent_id && tops.get(x.parent_id)?.every((y) => y))))).slice(0, q.parent ? 1000 : q.all ? 300 : 30);
    const moved = (id) => waiting().reduce((s, e) => s + (e.doc.moves ?? []).reduce((a, m) => a + (m.item === id && (wh === null || m.warehouse === wh) ? m.qty : 0), 0), 0);
    return list.map(({ stocks, held, lots, offers, search, ...x }) => ({
      ...x, ...(unitId && { unitId }), ...(serial && { serial }),
      ...(stocks && { stock: (wh === null ? Object.values(stocks).reduce((a, v) => a + v, 0) : stocks[wh] ?? 0) + moved(x.id) }), ...(stocks && wh !== null && { reserved: held?.[wh] ?? 0 }),
      ...(lots && wh !== null && { lots: lots.filter(here) }), ...(q.date && q.for !== "purchase" && { offers: (offers ?? []).filter((o) => o.date_from <= q.date && o.date_to >= q.date) }),
    }));
  }

  // ---------- documents waiting to be sent ----------
  async function load() { queue = ((await on("queue", "readonly", (s) => s.getAll()).catch(() => [])) ?? []).sort((a, b) => a.at - b.at); changed(); }
  async function keep(path, data, doc) {
    const p = await saved(); if (!p || !user()) return NONE;
    const e = { key: data.clientKey, path, data, doc, at: Date.now(), userId: user().id, user: user().name, company: p.company, state: "waiting" };
    // Never say it is kept before it is on the disk.
    try { await put("queue", e); } catch { throw Error(`${LOST}، ولا يسمح المتصفح بحفظ المستند على هذا الجهاز. أبقِ النافذة مفتوحة`); }
    navigator.storage?.persist?.().catch(() => {});
    await load(); return { queued: true, key: e.key };
  }
  async function update(e, more) { await put("queue", { ...e, ...more }); await load(); }
  me.drop = async (key) => { await on("queue", "readwrite", (s) => s.delete(key)); await load(); };
  me.retry = async (e, data) => { await update(e, { state: "waiting", error: "", ...(data && { data }) }); await send(); };
  /** Sends one document: "sent", "refused", or null when it has to wait. */
  async function deliver(e) {
    const ask = async (path, data) => { const r = await post(path, data, AbortSignal.timeout(30000)); if (gone(r)) throw 0; const j = await r.json(); if (r.status === 401) { expired(); return null; } return { r, j }; };
    // The answer to an earlier try may have been lost on the way.
    const known = await ask("offline/known", { path: e.path, key: e.key }); if (!known?.r.ok) return null;
    if (known.j.company !== e.company) { if (e.state !== "other") await update(e, { state: "other", error: "يخص شركة أخرى غير المفتوحة الآن" }); return null; }
    let saved = known.j.saved;
    if (!saved) {
      const a = await ask(e.path, e.data); if (!a || a.r.status >= 500 || a.r.status === 429) return null;
      if (!a.r.ok) { await update(e, { state: "refused", error: a.j.error }); return "refused"; }
      saved = a.j;
    }
    await update(e, { state: "sent", error: "", id: saved.id, number: saved.number, sentAt: Date.now(), warnings: saved.warnings ?? [] }); return "sent";
  }
  async function send() {
    if (busy || down || !user()) return; busy = true; let sent = 0, refused = 0;
    try {
      for (const e of queue.filter((x) => (x.state === "waiting" || x.state === "other") && x.userId === user().id)) {
        const was = e.state, r = await deliver(e); if (r === "sent") sent++; else if (r === "refused") refused++; else if (was !== "other" && queue.find((x) => x.key === e.key)?.state !== "other") break;
      }
    } catch { lost(); } finally { busy = false; }
    if (sent) toast(`وصل إلى الخادم ${sent === 1 ? "مستند واحد" : `${sent} مستندات`} كانت بانتظار الإرسال`);
    if (refused) toast(`لم يقبل الخادم ${refused === 1 ? "مستندًا واحدًا" : `${refused} مستندات`}. افتح «بانتظار الإرسال» لمعرفة السبب`, true);
    return sent;
  }
  /** Sends what waits, then renews the kept copy. */
  me.go = async () => { await send(); await refresh(); };
  me.start = async () => {
    await load();
    for (const e of queue) if (e.state === "sent" && Date.now() - e.sentAt > 3 * 864e5) await me.drop(e.key);
    await left();
    // Pages seen long ago only take room.
    on("seen", "readwrite", (s) => { const r = s.openCursor(); r.onsuccess = () => { const c = r.result; if (!c) return; if (Date.now() - c.value.at > 7 * 864e5) c.delete(); c.continue(); }; }).catch(() => {});
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
  };
  return me;
}
