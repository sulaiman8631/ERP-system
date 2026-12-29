import { qrPicture } from "/qr.js";

/** The distribution screens: linking tablets, their settings, routes, visits and what they sent. */
export function distribution({ h, fill, btn, action, api, query, open, dialog, table, field, check, select, accountBox, period, toast, run, fmt, localDay, can, boot, paperBtns, excel, views }) {
  const DAYS = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
  const when = (ms) => { if (!ms) return "—"; const d = new Date(ms); return `${localDay(d) === localDay() ? "اليوم" : localDay(d)} ${d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`; };
  const nameOf = (d) => d.label || d.name;
  const day = (v) => { const i = h("input", { type: "date", value: v }); return i; };

  // ---------- linking ----------
  /** Windows keeps the tablets out until it is allowed; only the program's own window can ask it to. */
  const blockedBox = (o, done) => o.on && o.blocked && h("div", { className: "asking", role: "alert" }, h("b", {}, "جدار حماية ويندوز قد يمنع الأجهزة من الوصول إلى البرنامج"),
    window.chrome?.webview ? h("div", { className: "bar" }, h("span", { className: "who" }, "اضغط «السماح»، ثم «نعم» في رسالة ويندوز. يُفتح منفذ الأجهزة لشبكتك فقط."), action("السماح", async () => {
      const said = new Promise((yes) => window.chrome.webview.addEventListener("message", (e) => yes(e.data), { once: true })); window.chrome.webview.postMessage("firewall");
      if (await said !== "firewall:ok") throw Error("لم يُسمح بالاتصال. جرّب مرة أخرى ووافق على رسالة ويندوز"); toast("تم السماح. تستطيع الأجهزة الاتصال الآن"); await done(); }, "go"))
      : h("p", {}, "افتح هذه الشاشة من نافذة البرنامج على الجهاز الرئيسي، واضغط «السماح»."));
  const waitingBox = (list, done) => list.length > 0 && h("div", { className: "asking", role: "alert" }, h("b", {}, "أجهزة تطلب الربط الآن"), list.map((w) => h("div", { className: "bar" }, h("span", { className: "who" }, w.name), h("span", { className: "mute" }, w.platform),
    action("قبول", async () => { await api("dist/accept", { code: w.code, yes: true }); toast(`قُبل «${w.name}». سيكتمل الربط على الجهاز خلال ثوانٍ`); await done(); }, "go"), action("رفض", async () => { await api("dist/accept", { code: w.code, yes: false }); await done(); }))));

  function linkDialog(done) {
    const body = h("div", { className: "link" }); let known = null, drawn = "", timer;
    const draw = async (o) => {
      const fresh = known && o.devices.find((d) => d.active && known.get(d.id) !== d.paired); known = new Map(o.devices.map((d) => [d.id, d.paired]));
      if (fresh) { d.close(); toast(`تم ربط «${nameOf(fresh)}»`); await done(); return deviceDialog(fresh, o, done); }
      const now = `${o.code}|${o.on}|${o.error}|${o.blocked}|${o.waiting.map((w) => w.code)}`; if (now === drawn) return; drawn = now;
      if (!o.on) return fill(body, h("p", {}, o.error || "ربط الأجهزة متوقف."), action("تفعيل الربط", async () => { await turnOn(); await draw(await api("dist/code", {})); }, "go"));
      fill(body, blockedBox(o, async () => draw(await api("dist"))) || "", waitingBox(o.waiting, async () => draw(await api("dist"))) || "",
        h("div", { className: "linkgrid" }, h("div", { className: "qr" }, o.qr ? qrPicture(o.qr, "رمز ربط الجهاز") : action("رمز جديد", async () => draw(await api("dist/code", {})), "go")),
          h("ol", {}, h("li", {}, "افتح تطبيق المندوب على الجهاز، واضغط «ربط مع البرنامج»."), h("li", {}, "وجّه الكاميرا إلى هذا الرمز، ويتم الربط وحده."), h("li", {}, "يكتب المندوب اسم المستخدم وكلمة المرور."))),
        o.users.length < 2 && h("p", { className: "warn" }, "لا يوجد في البرنامج مستخدم غيرك. أضف لكل مندوب حسابًا وكلمة مرور من «إدارة المستخدمين»، واختر له الدور الجاهز «مندوب مبيعات»."),
        h("p", { className: "mute" }, "بلا كاميرا: على شبكة المكتب نفسها يجد التطبيق البرنامج وحده، ويظهر الطلب هنا لتضغط «قبول»."),
        o.code && h("p", {}, "أو اكتب هذا الرمز في التطبيق: ", h("b", { className: "code" }, o.code), h("span", { className: "mute" }, ` صالح حتى ${new Date(o.until).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`)));
    };
    const d = dialog("ربط جهاز مندوب", body, async () => {}, "تم"); d.quiet = true; d.classList.add("linkform");
    run(null, async () => { await draw(await api("dist/code", {})); });
    timer = setInterval(async () => { if (!d.isConnected) return clearInterval(timer); try { await draw(await api("dist")); } catch { /* asked again in a moment */ } }, 2500);
  }
  async function turnOn() {
    await api("dist/open", { on: true });
    for (let i = 0; i < 20; i++) { const o = await api("dist"); if (o.on) return; if (o.error) throw Error(o.error); await new Promise((r) => setTimeout(r, 200)); }
  }

  const picks = (rows, chosen, name) => { const all = check(name, chosen === null), boxes = rows.map((r) => [r.id, check(r.name, chosen === null || chosen.includes(r.id))]), list = h("div", { className: "picks", hidden: chosen === null }, boxes.map(([, c]) => c.el)); all.el.firstChild.onchange = () => { list.hidden = all.on; }; return { el: h("div", {}, all.el, list), get value() { return all.on ? null : boxes.filter(([, c]) => c.on).map(([id]) => id); } }; };
  function deviceDialog(d, o, done) {
    const B = boot(), label = h("input", { value: d.label, placeholder: d.name }), warehouse = select(B.warehouses, d.warehouseId, "حسب المستخدم"), active = check("مسموح له بالاتصال", d.active);
    const users = picks(o.users.map((u) => ({ id: u.username, name: u.name })), d.users.length ? d.users : null, "كل المستخدمين يدخلون من هذا الجهاز");
    const types = picks([...B.types.filter((t) => t.active !== 0).map((t) => ({ id: t.id, name: t.name })), { id: 9001, name: "طلبية بيع" }, { id: 9002, name: "عرض سعر" }, { id: 9003, name: "طلبية شراء" }, { id: 9004, name: "مناقلة" }], d.types, "كل المستندات المسموحة للمستخدم"), vouchers = picks([{ id: 1, name: "سند قبض" }, { id: 2, name: "سند دفع" }], d.vouchers, "كل السندات المسموحة للمستخدم");
    dialog(`جهاز: ${nameOf(d)}`, h("div", { className: "devform" }, h("div", { className: "grid2" }, field("اسم الجهاز", label), field("المستودع", warehouse)), h("fieldset", {}, h("legend", {}, "من يستعمله"), users.el), h("fieldset", {}, h("legend", {}, "المستندات"), types.el), h("fieldset", {}, h("legend", {}, "السندات"), vouchers.el), active.el),
      async () => { if (users.value?.length === 0) throw Error("اختر مستخدمًا واحدًا على الأقل"); await api("dist/device", { id: d.id, label: label.value, warehouseId: Number(warehouse.value) || null, agentId: d.agentId, groupId: d.groupId, users: users.value ?? [], types: types.value, vouchers: vouchers.value, active: active.on }); await done(); });
  }

  const devices = () => open("الأجهزة والربط", async (page, t) => {
    let shown = "";
    const out = h("div", { className: "devs" }), host = h("input", { dir: "ltr", placeholder: "sales.example.com" });
    const draw = (o) => {
      const now = JSON.stringify([o.on, o.error, o.blocked, o.waiting.map((w) => w.code), o.devices.map((d) => [d.id, d.paired, d.active, d.label, Math.floor((d.seen ?? 0) / 60000), d.synced, d.user])]); if (now === shown) return; shown = now; if (document.activeElement !== host) host.value = o.host;
      const again = async () => { shown = ""; draw(await api("dist")); };
      fill(out, blockedBox(o, again) || "", waitingBox(o.waiting, again) || "",
        !o.on && h("div", { className: "asking" }, h("p", {}, o.error || "ربط الأجهزة متوقف. فعّله ليتصل المندوبون بالبرنامج من شبكة المكتب."), action("تفعيل الربط", async () => { await turnOn(); await again(); }, "go")),
        table([["الجهاز", (d) => h("span", {}, h("b", {}, nameOf(d)), d.platform && h("small", { className: "mute" }, ` ${d.platform}`))], ["آخر مستخدم", (d) => d.user || "—"], ["آخر اتصال", (d) => (o.now - d.seen < 150000 ? h("span", { className: "yes" }, "متصل الآن") : when(d.seen))], ["آخر مزامنة", (d) => when(d.synced)], ["المستودع", (d) => boot().warehouses.find((w) => w.id === d.warehouseId)?.name ?? "حسب المستخدم"], ["الحالة", (d) => (d.active ? "مسموح" : h("span", { className: "bad" }, "موقوف"))],
          ["", (d) => h("span", {}, btn("تعديل", () => deviceDialog(d, o, again), "link"), " ", btn("الإعدادات", () => settings(d.id), "link"), " ", action("حذف", async () => { if (confirm(`هل تريد حذف «${nameOf(d)}»؟ لن يتصل بالبرنامج حتى يُربط من جديد. ما لم يُرسل منه يبقى محفوظًا عليه.`)) { await api("dist/device", { id: d.id, remove: true }); await again(); } }, "link"))]], o.devices, { empty: "لا توجد أجهزة مربوطة. اضغط «ربط جهاز جديد».", cls: (d) => (d.active ? "" : "off") }),
        o.on && h("details", { className: "part" }, h("summary", {}, "الاتصال"), h("div", { className: "conn" }, h("p", {}, "عنوان البرنامج على شبكة المكتب: ", h("bdi", { dir: "ltr" }, o.lan.map((a) => `${a}:${o.port}`).join("  ,  ") || "—")),
          h("div", { className: "bar" }, field("اسم الموقع للعمل من خارج المكتب", host), action("حفظ", async () => { await api("dist/open", { host: host.value }); toast("تم الحفظ. يصل الاسم إلى الأجهزة عند ربطها"); await again(); })),
          action("إيقاف الربط", async () => { if (confirm("لن تتصل الأجهزة حتى تفعّل الربط من جديد. هل تريد الإيقاف؟")) { await api("dist/open", { on: false }); await new Promise((r) => setTimeout(r, 400)); await again(); } }))));
    };
    const again = async () => { shown = ""; draw(await api("dist")); };
    fill(page, h("div", { className: "bar" }, h("h2", {}, "الأجهزة والربط"), btn("ربط جهاز جديد", () => linkDialog(again), "go"), action("تحديث", again)), out);
    await again();
    clearInterval(t.timer); t.timer = setInterval(async () => { if (!t.win.isConnected) return clearInterval(t.timer); if (!t.min && !document.querySelector("dialog")) try { draw(await api("dist")); } catch { /* asked again in a moment */ } }, 4000);
  }, "dist");

  // ---------- settings ----------
  const settings = (device = "") => { const t = open("إعدادات الأجهزة", async (page, t) => {
    t.device ??= device; const o = await api("dist"), r = await api(`dist/settings?${query({ device: t.device })}`), edits = new Map();
    const choose = h("select", { onchange: () => { t.device = choose.value; t.refresh(); } }, h("option", { value: "" }, "كل الأجهزة"), o.devices.map((d) => h("option", { value: d.id, selected: d.id === t.device }, nameOf(d))));
    const words = (x) => (x.kind.includes("=") ? Object.fromEntries(x.kind.split("|").map((p) => p.split("="))) : { true: "مفعّل", false: "غير مفعّل" });
    const say = (x, v) => (v === undefined || v === null ? "—" : x.kind === "password" ? (v ? "موجودة" : "لا توجد") : words(x)[v] ?? "—");
    const editor = (x) => {
      if (x.kind === "password") { const i = h("input", { type: "password", autocomplete: "new-password", placeholder: x.value ? "موجودة. اكتب لتغييرها" : "بلا كلمة مرور", oninput: () => (i.value ? edits.set(x.key, i.value) : edits.delete(x.key)) }); return h("span", { className: "withclear" }, i, x.value && btn("إزالة", () => { edits.set(x.key, ""); i.value = ""; i.placeholder = "ستُزال عند الحفظ"; }, "link")); }
      const w = words(x), s = h("select", { ariaLabel: x.label, onchange: () => { edits.set(x.key, x.kind === "flag" ? s.value === "true" : s.value); } }, !x.sent && h("option", { value: "", selected: true, disabled: true }, "كما هو على الجهاز"), Object.entries(w).map(([v, name]) => h("option", { value: v, selected: x.sent && String(x.value) === v }, name)));
      return s;
    };
    const STATE = { waiting: ["بانتظار الجهاز", "warn"], changed: ["غيّرها المندوب", "warn"], done: ["وصلت", "yes"] };
    const statement = check("المندوب يرى كشف حساب عملائه", r.statement), days = h("input", { type: "number", min: 7, max: 400, value: r.days }), sdays = h("input", { type: "number", min: 30, max: 2000, value: r.statementDays }), given = accountBox({ value: r.given }), taken = accountBox({ value: r.taken }), general = !t.device;
    t.save = action("حفظ (F9)", async () => {
      await api("dist/settings", { device: t.device, values: Object.fromEntries(edits), ...(general && { general: { statement: statement.on, days: Number(days.value), statementDays: Number(sdays.value), givenId: given.id, takenId: taken.id } }) });
      toast("تم الحفظ. يأخذها الجهاز عند أول اتصال"); await t.refresh();
    }, "go");
    const groups = [...new Set(r.items.map((x) => x.group))];
    fill(page, h("div", { className: "bar" }, h("h2", {}, "إعدادات الأجهزة"), field("الجهاز", choose), t.save), h("p", { className: "mute" }, general ? "تصل هذه الإعدادات إلى كل الأجهزة، وتحل محل ما أُرسل لجهاز واحد." : "تصل إلى هذا الجهاز وحده."),
      groups.map((g) => h("fieldset", { className: "setgroup" }, h("legend", {}, g), table([["الإعداد", "label"], ["القيمة", editor], !general && ["على الجهاز الآن", (x) => say(x, x.has)], !general && ["الحالة", (x) => (x.state ? h("span", { className: STATE[x.state][1] }, STATE[x.state][0]) : "")]], r.items.filter((x) => x.group === g)))),
      general && h("fieldset", { className: "setgroup" }, h("legend", {}, "البيانات والسندات"), h("div", { className: "fbox" }, statement.el, h("label", { className: "r" }, h("span", {}, "مستندات آخر (يوم)"), days), h("label", { className: "r" }, h("span", {}, "كشف الحساب آخر (يوم)"), sdays), h("label", { className: "r" }, h("span", {}, "حساب الحسم في سند القبض"), given.el), h("label", { className: "r" }, h("span", {}, "حساب الحسم في سند الدفع"), taken.el))));
  }, "dist-settings"); if (t.device !== device && device !== "") { t.device = device; t.refresh(); } };

  // ---------- routes ----------
  const routes = () => open("المندوبون وخطوط السير", async (page, t) => {
    let rows = await api("dist/plans"), now = null, save = null; const B = boot(), list = h("div", { className: "ulist" }), pane = h("div", { className: "upane" });
    const drawList = () => fill(list, h("div", { className: "ptitle2" }, "المندوبون"), table([["الاسم", (u) => btn(u.name, () => run(null, () => pick(u)), "link")], ["يرى عملاء", (u) => u.sees ?? (u.plan_id ? "الكل" : "—")], ["أيام الجولات", (u) => (u.days ? u.days.split(",").map((d) => DAYS[d]).join("، ") : "—")], ["عملاء الجولات", (u) => (u.customers ? String(u.customers) : "—"), 1]], rows, { cls: (u) => (now?.id === u.id ? "picked" : "") }));
    const pick = async (u) => {
      if (t.changed && !confirm("لم تحفظ التعديلات على هذا المندوب. هل تريد تركها؟")) return;
      now = u; t.changed = false; drawList(); const p = await api(`dist/plan?user=${u.id}`); let at = new Date().getDay(); const touch = () => { t.changed = true; };
      const week = DAYS.map((_, d) => p.route.filter((r) => r.day === d).map((r) => ({ id: r.account_id, name: r.name, line: r.group_name }))); let dated = p.dated.map((r) => ({ date: r.date, id: r.account_id, name: r.name, note: r.note }));
      const chosen = (all, ids) => { const boxes = all.map((x) => [x.id, check(x.name, ids.includes(x.id))]); boxes.forEach(([, c]) => { c.el.firstChild.onchange = touch; }); return { el: h("div", { className: "picks" }, boxes.map(([, c]) => c.el)), get ids() { return boxes.filter(([, c]) => c.on).map(([id]) => id); } }; };
      const agents = chosen(B.agents, p.agents), groups = chosen(B.groups, p.groups), days = h("div", { className: "theads", role: "tablist" }), stops = h("div", {}), future = h("div", {});
      const move = (i, by) => { const l = week[at], x = l.splice(i, 1)[0]; l.splice(i + by, 0, x); touch(); drawDay(); };
      const drawDay = () => {
        fill(days, DAYS.map((d, i) => h("button", { type: "button", role: "tab", "aria-selected": i === at, onclick: () => { at = i; drawDay(); } }, `${d}${week[i].length ? ` (${week[i].length})` : ""}`)));
        const add = accountBox({ kind: "customer", placeholder: "أضف عميلًا إلى هذا اليوم", clear: true, onpick: (a) => { if (!a) return; if (week[at].some((x) => x.id === a.id)) return toast("العميل موجود في هذا اليوم", true); week[at].push({ id: a.id, name: a.name }); touch(); drawDay(); stops.querySelector(".combo input").focus(); } });
        fill(stops, h("div", { className: "bar" }, add.el, week[at].length > 0 && btn("مسح اليوم", () => { week[at].length = 0; touch(); drawDay(); }, "link")), h("div", { className: "stops" }, table([["#", (r) => String(week[at].indexOf(r) + 1)], ["العميل", "name"], ["الخط", (r) => r.line ?? ""], ["", (r) => { const i = week[at].indexOf(r); return h("span", { className: "acts" }, h("button", { type: "button", className: "x", ariaLabel: `تقديم ${r.name}`, disabled: i === 0, onclick: () => move(i, -1) }, "▲"), h("button", { type: "button", className: "x", ariaLabel: `تأخير ${r.name}`, disabled: i === week[at].length - 1, onclick: () => move(i, 1) }, "▼"), h("button", { type: "button", className: "x", ariaLabel: `إزالة ${r.name}`, onclick: () => { week[at].splice(i, 1); touch(); drawDay(); } }, "×")); }]], week[at], { empty: "لا زيارات في هذا اليوم" })));
      };
      const drawDated = () => {
        const d = day(localDay()), note = h("input", { placeholder: "ملاحظة" }), who = accountBox({ kind: "customer" });
        fill(future, h("div", { className: "bar" }, d, who.el, note, btn("إضافة زيارة", () => { if (!who.id) return toast("اختر العميل", true); dated = [...dated.filter((x) => !(x.date === d.value && x.id === who.id)), { date: d.value, id: who.id, name: who.input.value, note: note.value }].sort((a, b) => a.date.localeCompare(b.date)); touch(); drawDated(); })),
          dated.length > 0 && table([["التاريخ", "date"], ["العميل", "name"], ["ملاحظة", "note"], ["", (r) => h("button", { type: "button", className: "x", ariaLabel: `إزالة زيارة ${r.name}`, onclick: () => { dated = dated.filter((x) => x !== r); touch(); drawDated(); } }, "×")]], dated));
      };
      save = async () => {
        await api("dist/plan", { user: u.id, agents: agents.ids, groups: groups.ids, accounts: p.accounts.map((a) => a.id), route: Object.fromEntries(week.map((l, i) => [i, l.map((x) => x.id)])), dated: dated.map((x) => ({ date: x.date, accountId: x.id, note: x.note })) });
        t.changed = false; toast("تم الحفظ. يصل إلى الجهاز عند المزامنة"); rows = await api("dist/plans"); drawList();
      };
      fill(pane, h("div", { className: "ptitle2" }, u.name), h("div", { className: "planbody" },
        h("fieldset", {}, h("legend", {}, "العملاء الذين يراهم"), h("p", { className: "mute" }, "إذا لم تختر شيئًا يرى كل العملاء."), h("b", {}, "عملاء المندوب"), agents.el, h("details", { open: groups.ids.length > 0 }, h("summary", {}, "وعملاء خطوط أخرى"), groups.el)),
        h("fieldset", {}, h("legend", {}, "الجولة الأسبوعية"), action("تعبئة من أسماء الخطوط", async () => {
          const l = await api(`dist/suggest?${query({ agents: agents.ids.join(","), groups: groups.ids.join(",") })}`); if (!l.length) throw Error("اختر المندوب أو الخط أولًا. تُقرأ الأيام من أسماء الخطوط، مثل: أحمد الأحد");
          if (week.some((x) => x.length) && !confirm("ستُستبدل الجولة الحالية. هل تريد المتابعة؟")) return; week.forEach((x) => { x.length = 0; }); for (const r of l) week[r.day].push({ id: r.account_id, name: r.name, line: r.group_name }); touch(); drawDay(); toast(`وُزّع ${l.length} عميلًا على أيامهم. راجعها ثم احفظ`);
        }), h("div", { className: "toptabs" }, days, h("div", { className: "tbody" }, stops))),
        h("fieldset", {}, h("legend", {}, "زيارات بتاريخ محدد"), future)));
      drawDay(); drawDated();
    };
    t.dirty = () => t.changed; t.save = action("حفظ (F9)", () => save?.(), "go"); fill(page, h("div", { className: "bar bare" }, h("h2", {}, "المندوبون وخطوط السير"), t.save), h("div", { className: "users plans" }, list, pane));
    drawList(); if (rows[0]) await pick(rows[0]);
  }, "dist-routes");

  // ---------- visits ----------
  const VERDICT = { confirmed: ["مؤكدة", "yes"], partial: ["ينقصها إثبات", "warn"], unconfirmed: ["غير مؤكدة", "bad"] }, METHOD = { qr: "مسح الملصق", plan: "من الجولة", list: "من القائمة" };
  const visits = () => open("زيارات المندوبين", async (page) => {
    const p = period(localDay()), o = await api("dist/plans"), who = select(o, null, "كل المندوبين"), out = h("div", {}), sums = h("span", { className: "mute" });
    const go = async () => {
      const rows = await api(`dist/visits?${query({ ...p.values(), user: who.value })}`); sums.textContent = rows.length ? `${rows.length} زيارة، المؤكد منها ${rows.filter((r) => r.verdict === "confirmed").length}` : "";
      fill(out, table([["الوقت", (r) => when(r.at)], ["المندوب", "user"], ["العميل", "name"], ["الطريقة", (r) => METHOD[r.method]], ["النتيجة", (r) => h("span", { className: VERDICT[r.verdict][1] }, VERDICT[r.verdict][0])], ["السبب", (r) => r.why.join("، ")], ["البعد عن العميل", (r) => (r.distance === null ? "—" : `${r.distance} م`), 1],
        ["", (r) => r.lat !== null && h("span", {}, h("a", { href: `https://www.google.com/maps?q=${r.lat},${r.lng}`, target: "_blank", rel: "noopener noreferrer" }, "الخريطة"), " ", can("settings") && r.accountId && action("هذا موقع العميل", async () => { if (confirm(`هل تريد اعتماد موقع هذه الزيارة موقعًا للعميل «${r.name}»؟`)) { await api("dist/place", { visit: r.uid }); await go(); } }, "link")) || ""]], rows, { empty: "لا توجد زيارات في هذه الفترة" }));
    };
    fill(page, h("div", { className: "bar" }, h("h2", {}, "زيارات المندوبين"), p.els, field("المندوب", who), action("عرض", go, "go"), can("settings") && btn("ملصقات العملاء", stickers), paperBtns(), sums), out); await go();
  }, "dist-visits");
  const stickers = () => open("ملصقات العملاء", async (page) => {
    const B = boot(), group = select(B.groups, null, "اختر الخط"), one = accountBox({ kind: "customer", placeholder: "أو عميل واحد", onpick: (a) => a && (group.value = "", run(null, go)) }), out = h("div", {});
    const go = async () => { if (!group.value && !one.id) return; const l = await api(`dist/stickers?${query(one.id ? { account: one.id } : { group: group.value })}`); fill(out, h("div", { className: "stickers" }, l.map((s) => h("div", { className: "sticker" }, qrPicture(s.text, `ملصق ${s.name}`), h("b", {}, s.name), h("small", {}, B.company))))); };
    group.onchange = () => { one.input.value = ""; one.input.dispatchEvent(new Event("input")); run(null, go); };
    fill(page, h("div", { className: "bar" }, h("h2", {}, "ملصقات العملاء"), field("الخط", group), one.el, btn("طباعة", () => print(), "noprint")), h("p", { className: "mute noprint" }, "يُلصق عند العميل ويمسحه المندوب عند الزيارة، فتثبت الزيارة."), out);
  }, "dist-stickers");

  // ---------- what arrived ----------
  const arrived = () => open("سجل المزامنة", async (page) => {
    const p = period(localDay()), only = h("select", {}, h("option", { value: "" }, "الكل"), h("option", { value: "notes" }, "يحتاج مراجعة"), h("option", { value: "refused" }, "لم يُحفظ")), out = h("div", {});
    const show = (r) => r.ref && (r.kind === "documents" ? (r.order ? views.order : views.invoice) : views.voucher)(r.ref);
    const go = async () => fill(out, table([["وصل", (r) => when(r.at)], ["المندوب", (r) => r.user ?? ""], ["الجهاز", (r) => r.device ?? ""], ["المستند", (r) => (r.status === "saved" && r.ref ? btn(r.title, () => show(r), "link") : r.title)], ["المبلغ", (r) => (r.total ? fmt(r.total) : ""), 1], ["الحالة", (r) => (r.status === "saved" ? h("span", { className: "yes" }, "حُفظ") : h("span", { className: "bad" }, `لم يُحفظ${r.tries > 1 ? ` (${r.tries} محاولات)` : ""}`))], ["ملاحظة", (r) => h("span", { className: r.status === "saved" ? "warn" : "bad" }, r.note)],
      ["", (r) => (r.note && !r.seen ? action("تمت المراجعة", async () => { await api("dist/seen", { key: r.key }); await go(); }, "link") : "")]], await api(`dist/docs?${query({ ...p.values(), only: only.value })}`), { empty: "لم يصل شيء من الأجهزة في هذه الفترة" }));
    fill(page, h("div", { className: "bar" }, h("h2", {}, "سجل المزامنة"), p.els, field("العرض", only), action("عرض", go, "go"), action("مراجعة الكل", async () => { await api("dist/seen", { all: true }); await go(); }), excel(() => "سجل المزامنة")), h("p", { className: "mute" }, "ما لم يُحفظ يبقى على جهاز المندوب ويُرسل من جديد عند كل مزامنة. صحّح السبب المكتوب بجانبه، فيُحفظ في المرة التالية."), out);
    only.onchange = () => run(null, go); await go();
  }, "dist-docs");

  return { devices, settings, routes, visits, stickers, arrived, linkDialog };
}
