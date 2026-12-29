/** Screens laid out after Crystal's own: the stock take with its relatives, transfers, and the file options. */
export function crystal(k) {
  const { h, labelled, fill, field, check, btn, action, run, api, query, open, closeTab, dialog, table, select, accountBox, itemLines, docHead, docFrame, invoiceForm, orderForm, sheet, span, fold, wide, tabbed, COST_BY, out, toast, fmt, qty, plain, parse, mul, uuid, localDay, can, listPage, capped, printPaper, paperBtns, movement, itemDialog, boot, reboot, drawMenu, drawStatus, pages } = k;
  const cash = (v) => fmt(Math.round(v / 10) * 10), red = (v, f = qty) => h("span", { className: v < 0 ? "bad" : "" }, f(v));

  // ---------- stock take, idle items, best movers, limits ----------
  const MODES = { stock: "جرد المواد", idle: "المواد الراكدة", top: "المواد الأكثر حركة", limits: "الحد الأدنى والأعلى" };
  function inventory(mode = "stock") {
    open(MODES[mode], (page, t) => {
      const B = boot(); wide(t);
      let r = null, picked = () => null, turn = 0, timer;
      const go = () => run(null, load), later = () => { clearTimeout(timer); timer = setTimeout(draw, 150); }, dates = span(mode === "top" ? "" : `${localDay().slice(0, 4)}-01-01`, mode !== "top", go);
      const box = (more = {}) => h("input", { oninput: later, ...more }), name = box({ placeholder: "اسم المادة أو رمزها" }), codeA = box({ ariaLabel: "رمز المادة من" }), codeB = box({ ariaLabel: "رمز المادة إلى" }), qtyA = box({ inputMode: "decimal", ariaLabel: "الكمية من" }), qtyB = box({ inputMode: "decimal", ariaLabel: "الكمية إلى" });
      const pick = (list, v) => { const e = select(Object.entries(list).map(([id, n]) => ({ id, name: n })), v); e.onchange = () => draw(); return e; };
      const store = select(B.warehouses, B.user.warehouseId, "كل المستودعات"); store.disabled = !!B.user.warehouseId; store.onchange = go;
      const SIGN = { some: ["لا تساوي الصفر", (v) => v !== 0], all: ["الكل", () => true], plus: ["أكبر من الصفر", (v) => v > 0], minus: ["أصغر من الصفر", (v) => v < 0], zero: ["تساوي الصفر", (v) => v === 0] }, sign = pick(Object.fromEntries(Object.entries(SIGN).map(([id, [n]]) => [id, n])), mode === "limits" ? "all" : mode === "idle" ? "plus" : mode === "top" ? "all" : "some");
      const unit = pick({ main: "الوحدة الافتراضية", base: "الوحدة الصغرى" }, "main"), price = pick({ ...(can("cost") && { moving: "افتراضي", avg: "متوسط كل المشتريات", buy: "آخر سعر شراء" }), sell: "سعر البيع" }, can("cost") ? "moving" : "sell");
      const days = box({ inputMode: "numeric", value: "60" }), first = box({ inputMode: "numeric", value: "50" }), by = pick({ qty: "الكمية المباعة", docs: "عدد الفواتير", worth: "قيمة البيع بسعر البيع الحالي" }, "docs"), limit = pick({ out: "خارج الحدود فقط", set: "كل مادة لها حد", none: "بلا حد أدنى" }, "out"), stopped = check("إظهار المواد الموقوفة", false); stopped.el.onchange = () => draw();
      const sums = Object.fromEntries(["vin", "vout", "vnow", "qin", "qout", "qnow", "n"].map((x) => [x, out("0", "gold")])), grid = h("div", { className: "lines wrap" }), note = h("div", { className: "snote" }), head = h("div", { className: "printonly" });
      const source = (x) => { if (!x) return toast("اختر مادة من الجدول أولًا", true); movement({ id: x.id, name: x.name }, { ...dates.values(), warehouse: Number(store.value) || undefined }); };
      /** An item ready for the lines of a document. */
      const chosen = async () => { const x = picked(); if (!x) throw Error("اختر مادة من الجدول أولًا"); const it = (await api(`find/items?${query({ q: x.code, all: 1, warehouseId: store.value || B.warehouses[0].id, date: localDay() })}`)).find((i) => i.id === x.id); if (!it) throw Error("المادة موقوفة"); return it; };
      const line = (it) => ({ it, unit_id: it.units[0].id, qty: 1000, price: it.units[0].price, discount: 0 });
      const num = (b, none) => { try { return b.value.trim() ? parse(b.value) : none; } catch { return none; } };
      function draw() {
        if (!r) return;
        const base = unit.value === "base", text = k.foldText(name.value).split(" "), a = codeA.value.trim(), b = codeB.value.trim(), lo = num(qtyA, -Infinity), hi = num(qtyB, Infinity), today = Date.parse(localDay());
        const order = (x, y) => (/^\d+$/.test(x) && /^\d+$/.test(y) ? Number(x) - Number(y) : x < y ? -1 : x > y ? 1 : 0);
        let rows = r.rows.map((x) => {
          const f = base ? 1000 : x.factor || 1000, q = (v) => mul(Math.abs(v), 1000, f) * Math.sign(v), into = x.purchase + x.sale_return + x.in + Math.max(x.opening, 0), gone = x.sale + x.purchase_return + x.out - Math.min(x.opening, 0);
          const near = price.value === "moving", cost = near ? x.moving : price.value === "avg" ? x.avg : price.value === "buy" ? x.buy || null : x.sell, worth = (v) => (cost == null ? 0 : mul(Math.abs(v), cost, near ? 1e6 : 1000) * Math.sign(v));
          return { ...x, unit: base ? x.unit : x.main_unit, qin: q(into), qout: q(gone), qnow: q(x.closing), qsold: q(x.sale), qback: q(x.sale_return), least: q(x.min ?? 0), most: x.max ? q(x.max) : 0, each: cost == null ? null : mul(cost, f, near ? 1e6 : 1000), vin: worth(into), vout: worth(gone), vnow: price.value === "avg" && x.value != null ? x.value : worth(x.closing), still: x.sold ? Math.round((today - Date.parse(x.sold)) / 864e5) : null };
        }).filter((x) => (stopped.on || x.active) && text.every((w) => k.foldText(`${x.code} ${x.name}`).includes(w)) && (!a || order(x.code, a) >= 0) && (!b || order(x.code, b) <= 0) && SIGN[sign.value][1](x.closing) && x.qnow >= lo && x.qnow <= hi);
        const item = ["المادة", (x) => btn(x.name, () => source(x), "link")], code = ["رمز المادة", "code"], u = ["الوحدة", "unit"], now = ["كمية حالية", (x) => red(x.qnow, fmt), 1], each = ["سعر إفرادي", (x) => (x.each === null ? "" : fmt(x.each)), 1], total = ["سعر إجمالي", (x) => (x.each === null && x.closing ? h("span", { className: "warn" }, "بلا تكلفة") : red(x.vnow, cash)), 1];
        let cols = [code, item, u, ["كمية داخلة", (x) => (x.qin ? fmt(x.qin) : ""), 1], ["كمية خارجة", (x) => (x.qout ? fmt(x.qout) : ""), 1], now, each, total];
        if (mode === "idle") { const n = Number(days.value) || 0; rows = rows.filter((x) => x.still === null || x.still >= n).sort((x, y) => y.vnow - x.vnow); cols = [code, item, u, now, ["آخر بيع", (x) => x.sold ?? "لم تُبع"], ["أيام الركود", (x) => (x.still === null ? "—" : String(x.still)), 1], ["آخر شراء", (x) => x.bought ?? ""], each, total]; }
        if (mode === "top") { const by_ = { qty: (x) => x.qsold, docs: (x) => x.docs, worth: (x) => mul(Math.max(x.sale, 0), x.sell ?? 0, 1000) }[by.value]; rows = rows.filter((x) => x.sale > 0).sort((x, y) => by_(y) - by_(x)).slice(0, Number(first.value) || 50); cols = [code, item, u, ["الكمية المباعة", (x) => fmt(x.qsold), 1], ["عدد الفواتير", (x) => String(x.docs), 1], ["مرتجع", (x) => (x.qback ? fmt(x.qback) : ""), 1], ["كمية داخلة", (x) => (x.qin ? fmt(x.qin) : ""), 1], now, ["آخر بيع", "sold"]]; }
        if (mode === "limits") { const low = (x) => x.min > 0 && x.closing <= x.min, high = (x) => x.max > 0 && x.closing >= x.max; rows = rows.filter({ out: (x) => low(x) || high(x), set: (x) => x.min > 0 || x.max > 0, none: (x) => !x.min }[limit.value]); cols = [code, item, u, now, ["الحد الأدنى", (x) => (x.least ? fmt(x.least) : ""), 1], ["الحد الأعلى", (x) => (x.most ? fmt(x.most) : ""), 1], ["المطلوب", (x) => (low(x) ? fmt((x.most || x.least) - x.qnow) : ""), 1], ["الحالة", (x) => h("span", { className: low(x) || high(x) ? "bad" : "" }, low(x) ? "تحت الأدنى" : high(x) ? "فوق الأعلى" : "ضمن الحدود")], can("items") && ["", (x) => action("بطاقة المادة", async () => { const it = (await api(`find/items?${query({ q: x.code, all: 1 })}`)).find((i) => i.id === x.id); itemDialog(it, load); }, "link")]]; }
        const add = (key) => rows.reduce((s, x) => s + x[key], 0), blind = rows.filter((x) => x.each === null && x.closing).length, whole = mode === "stock";
        picked = sheet(grid, cols, rows, { source, foot: { "رمز المادة": "المجموع", "المادة": `${rows.length} مادة`, ...(whole && { "كمية داخلة": fmt(add("qin")), "كمية خارجة": fmt(add("qout")) }), ...(whole && { "كمية حالية": fmt(add("qnow")) }), ...((whole || mode === "idle") && { "سعر إجمالي": cash(add("vnow")) }), ...(mode === "top" && { "الكمية المباعة": fmt(add("qsold")) }) } });
        for (const key of ["vin", "vout", "vnow"]) sums[key].textContent = cash(add(key)); for (const key of ["qin", "qout", "qnow"]) sums[key].textContent = fmt(add(key)); sums.n.textContent = String(rows.length);
        fill(head, h("h2", {}, MODES[mode]), h("p", {}, `${B.company} — ${dates.text}${store.value ? ` — ${store.selectedOptions[0].text}` : ""}`));
        fill(note, h("strong", {}, `${rows.length} مادة`), h("span", { className: "mute" }, mode === "limits" ? "الحدود تُكتب في بطاقة المادة بوحدتها الصغرى." : "نقرتان على المادة تفتحان حركتها."), whole && blind > 0 && h("span", { className: "warn" }, `${blind} مادة بلا سعر معروف، ولم تدخل في القيمة.`));
        grid.scrollTop = 0;
      }
      async function load() { const mine = ++turn, got = await api(`inventory?${query({ ...dates.values(), warehouseId: store.value })}`); if (mine === turn) { r = got; draw(); } }
      const make = (label, ok, fn) => ok && action(label, async () => fn(await chosen()));
      fill(page, h("div", { className: "bar noprint" }, h("h2", {}, MODES[mode]), make("فاتورة", can("sale"), (it) => invoiceForm("sale", { lines: [line(it)] })), make("عرض سعر", can("order"), (it) => orderForm("quote", { lines: [line(it)] })), make("طلبية", can("order"), (it) => orderForm("sale_order", { lines: [line(it)] })), make("تسوية جردية", can("stock"), (it) => stockForm("count", { lines: [line(it)], warehouse: store.value })), btn("حركة المادة", () => source(picked())), action("تنفيذ", load, "push"), ...paperBtns()), head,
        h("div", { className: "split" }, h("div", { className: "smain" }, grid, note), h("div", { className: "sopts noprint" },
          mode === "idle" && fold("الركود", true, ["لم تُبع منذ (يوم)", days]), mode === "top" && fold("الترتيب", true, ["حسب", by], ["عدد المواد", first]), mode === "limits" && fold("الحدود", true, ["العرض", limit]),
          fold("خيارات البحث", true, ["بطاقة مادة", name], ["رمز المادة", h("div", { className: "duo" }, codeA, codeB)], ["فرق الكمية", sign], ["الكمية", h("div", { className: "duo" }, qtyA, qtyB)], ["تجميع الوحدة", unit]),
          fold("مجال البحث", mode === "top", ...dates.rows), fold("مستودع", true, ["المستودع", store]), fold("خيارات المادة", false, stopped.el),
          mode !== "limits" && mode !== "top" && fold("تقييم البضاعة", true, ["تسعير المواد", price], mode === "stock" && ["قيمة إدخال", sums.vin], mode === "stock" && ["قيمة إخراج", sums.vout], ["القيمة الإجمالية", sums.vnow]), fold("مجموع الكميات", false, ["كمية داخلة", sums.qin], ["كمية خارجة", sums.qout], ["كمية حالية", sums.qnow], ["عدد المواد", sums.n]))));
      return load();
    }, `inventory-${mode}`);
  }

  // ---------- transfers and counts ----------
  const STOCK = { transfer: "مناقلة", count: "تسوية جردية" };
  function stockForm(type, pre) {
    open(STOCK[type], (page, t) => {
      const B = boot(), key = uuid(), transfer = type === "transfer", head = docHead(); if (pre?.warehouse && !head.warehouse.disabled) head.warehouse.value = pre.warehouse;
      const to = select(B.warehouses, pre?.to ?? B.warehouses.find((w) => w.id != head.warehouse.value)?.id), memo = h("input", { className: "long", value: pre?.memo ?? "" }), n = h("b", {}, "0"), q = h("b", {}, "0");
      const lines = itemLines(t, head, { keepZero: !transfer, flow: transfer ? "out" : "count", lines: pre?.lines, onchange: (s) => { n.textContent = String(t.page.querySelectorAll(".lines tbody:first-of-type tr").length); q.textContent = qty(s.qty || 0); } });
      t.save = action("حفظ (F9)", async () => {
        if (transfer && to.value === head.warehouse.value) throw Error("اختر مستودعًا مستلمًا مختلفًا");
        const r = await api("stockdocs", { clientKey: key, type, date: head.date.value, memo: memo.value, warehouseId: Number(head.warehouse.value), toWarehouseId: transfer ? Number(to.value) : null, lines: lines.values() });
        closeTab(t, true); stockView(r.id); toast([`حُفظت ${STOCK[type]} رقم ${r.number}`, ...r.warnings].join("\n"));
      }, "go");
      fill(page, h("div", { className: "bar" }, h("h2", {}, STOCK[type]), btn("جديد", () => stockForm(type)), t.save, btn("بحث", () => stockDocs(type))), docFrame({
        right: [[transfer ? "من المستودع" : "المستودع", head.warehouse], transfer && ["إلى المستودع", to]], mid: [["منظم المستند", out(B.user.name)]], left: [["الرقم", out("تلقائي")], ["التاريخ", head.date]], memo,
        grid: lines.el, counts: [["عدد السجلات", out(n)]], sums: [["الكميات", out(q)]], nets: [],
        extra: !transfer && h("p", { className: "mute" }, "اكتب الكمية الموجودة فعلًا، وسيُسجَّل الفرق عن الرصيد. المواد المتتبَّعة: أضف سطرًا لكل تاريخ صلاحية، أو اكتب كل الأرقام التسلسلية الموجودة.") }));
      lines.draw(); lines.add.input.focus();
    });
  }
  function stockView(id) {
    open("مستند مخزني", async (page, t) => {
      const B = boot(), d = await api(`stockdocs/${id}`), transfer = d.type === "transfer"; t.title = `${STOCK[d.type]} ${d.number}`; t.name.textContent = t.title;
      const diff = (l) => mul(l.qty, l.factor, 1000) - l.before, cols = [["#", (l) => String(d.lines.indexOf(l) + 1)], ["رمز المادة", "code"], ["اسم المادة", (l) => [l.name, (l.serials?.length > 0 || l.expiry) && h("div", { className: "small" }, l.serials?.length ? `الأرقام: ${l.serials.join("، ")}` : `الصلاحية: ${l.expiry}`)].filter(Boolean)], ["الوحدة", "unit_name"], ["الكمية", (l) => qty(l.qty), 1], !transfer && ["الرصيد قبل الجرد", (l) => qty(l.before), 1], !transfer && ["الفرق", (l) => red(diff(l)), 1]];
      const paper = () => h("div", { className: "paper A4" }, h("div", { className: "ptop" }, B.print.logo && h("img", { src: B.print.logo, alt: "" }), h("div", {}, h("h1", {}, B.company))), h("h2", { className: "ptitle" }, STOCK[d.type], d.void_date ? " — ملغاة" : ""),
        h("div", { className: "pinfo" }, [["رقم المستند", d.number], ["التاريخ", d.date], [transfer ? "من المستودع" : "المستودع", d.warehouse], transfer && ["إلى المستودع", d.to_name], ["منظم المستند", d.user], d.memo && ["البيان", d.memo]].filter(Boolean).map(([a, b]) => h("div", { className: "pair" }, h("span", {}, `${a}:`), h("b", {}, String(b ?? ""))))), table(cols, d.lines), h("div", { className: "signs" }, h("span", {}, "المسلِّم: ................"), h("span", {}, "المستلم: ................")));
      t.print = () => printPaper(paper, { paper: "A4", copies: 1 });
      fill(page, h("div", { className: "bar noprint" }, h("h2", {}, t.title), can("stock") && btn("جديد", () => stockForm(d.type)), btn("طباعة / PDF", t.print),
        can("stock") && transfer && !d.void_date && action("إلغاء المناقلة", async () => { if (!confirm(`هل تريد إلغاء ${t.title}؟ ستعود المواد إلى «${d.warehouse}».`)) return; const r = await api(`stockdocs/${id}/void`, { date: localDay() < d.date ? d.date : localDay() }); await t.refresh(); toast(["أُلغيت المناقلة", ...r.warnings].join("\n")); })), docFrame({
        right: [[transfer ? "من المستودع" : "المستودع", out(d.warehouse)], transfer && ["إلى المستودع", out(d.to_name ?? "")]], mid: [["منظم المستند", out(d.user ?? "")]], left: [["الرقم", out(String(d.number), "num")], ["التاريخ", out(d.date)], d.void_date && h("p", { className: "bad stamp" }, "ملغاة")], memo: out(d.memo),
        grid: h("div", { className: "lines" }, table(cols, d.lines)), counts: [["عدد السجلات", out(String(d.lines.length))]], sums: [["الكميات", out(qty(d.lines.reduce((a, l) => a + l.qty, 0)))]], nets: [] }));
    }, `stockdoc${id}`);
  }
  const stockDocs = (type) => listPage("حركة المستودعات", "stockdocs", (t) => { t.kind ??= select(Object.entries(STOCK).map(([id, name]) => ({ id, name })), type, "الكل"); t.kind.onchange = () => run(null, t.go); return [t.kind, ...paperBtns(), can("stock") && btn("مناقلة جديدة", () => stockForm("transfer"), "go")]; }, async (q, t) => {
    const rows = await api(`stockdocs?${query({ q, type: t.kind.value })}`);
    return [table([["الرقم", (r) => btn(String(r.number), () => stockView(r.id), "link")], ["المستند", (r) => STOCK[r.type]], ["التاريخ", "date"], ["المستودع", "warehouse"], ["إلى المستودع", "to_name"], ["عدد المواد", (r) => String(r.count), 1], ["البيان", "memo"], ["المستخدم", "user"]], rows, { cls: (r) => (r.void_date ? "void" : ""), empty: "لا توجد مناقلات أو تسويات مسجلة في البرنامج الجديد." }), capped(rows, 200)].filter(Boolean);
  });

  // ---------- file options ----------
  function settings() {
    open("خيارات ملف", async (page, t) => {
      const B = boot(), o = B.file, again = async () => { await reboot(); await t.refresh(); }, text = (v = "", more = {}) => h("input", { value: v, ...more }), day = (v) => h("input", { type: "date", value: v }), part = (...rows) => h("div", { className: "opt" }, rows), link = (label, fn) => btn(label, fn, "wide"), group = (name, ...rows) => h("fieldset", {}, h("legend", {}, name), rows);
      const row = (name, el) => labelled(name, el, "r"), closings = can("reports") ? await api("closings").catch(() => []) : [];
      const company = text(B.company, { required: true }), phone = text(B.phone), address = text(B.address), footer = text(B.footer), from = day(o.periodFrom), to = day(o.periodTo), lock = day("");
      const digits = (v, least) => select([0, 1, 2, 3].filter((n) => n >= least).map((n) => ({ id: n, name: String(n) })), v), price = digits(o.priceDigits, 0), quantity = digits(o.qtyDigits, 0), folder = text(o.backupDir, { placeholder: "مثل E:\\LedgerBackup", dir: "ltr", disabled: !B.user.admin });
      const flags = Object.fromEntries(Object.entries({ parens: "الأرصدة السالبة بين قوسين", onlyWord: "إضافة عبارة (فقط - لا غير) إلى التفقيط", sameName: "منع تكرار اسم الحساب", inPeriod: "منع إدخال تاريخ قبل الفترة المحاسبية أو بعدها", noPast: "منع إدخال تاريخ قبل اليوم", noFuture: "منع إدخال تاريخ بعد اليوم", warnNegative: "تنبيه عند إخراج مواد بالسالب", warnMin: "تنبيه عند بلوغ الحد الأدنى للمواد", warnMax: "تنبيه عند بلوغ الحد الأعلى للمواد", needBarcode: "إلزام المستخدم بإدخال باركود لبطاقة المادة" }).map(([id, name]) => [id, check(name, o[id])]));
      const way = select(Object.entries(COST_BY).map(([id, name]) => ({ id, name })), o.costMethod), about = h("p", { className: "mute" });
      const WAYS = { general: "معدل كل المشتريات وبضاعة أول المدة حتى تاريخ البيع.", moving: "كل شراء يعدّل متوسط البضاعة الموجودة، ويبدأ المتوسط من جديد إذا نفدت.", fifo: "تُصرف أقدم بضاعة أولًا بكلفتها.", last: "كلفة آخر شراء قبل البيع، موزعة على الهدايا أيضًا.", lastbuy: "سعر آخر شراء قبل البيع، دون توزيعه على الهدايا.", card: "سعر الشراء المسجل حاليًا في بطاقة المادة." };
      (way.onchange = () => { about.textContent = WAYS[way.value] ?? ""; })();
      const stop = check("منع إخراج مواد بالسالب", !B.allowNegative), reserve = check("حجز كميات طلبيات البيع تلقائيًا", B.reserveOrders);
      const roles = Object.entries(B.roles).filter(([id]) => !["customers", "suppliers", "profit"].includes(id)).map(([id, name]) => [id, name, accountBox({ value: id === "cash" && B.user.cashAccountId ? null : B.accounts[id] })]);
      const place = (type, p) => {
        const name = text(p?.name, { required: true }), br = select(B.branches, p?.branch_id, "بلا فرع محدد");
        const own = [["salesAccountId", "حساب المبيعات", "sales"], ["saleReturnAccountId", "حساب المرتجعات", "sale_return"], ["cashAccountId", "الصندوق", "cash"]].map(([id, n, f]) => [id, n, accountBox({ placeholder: "الحساب العام", value: p?.[`${f}_account_id`] ? { id: p[`${f}_account_id`], name: p[`${f}_name`] } : null })]);
        dialog({ branch: "فرع", warehouse: "مستودع", level: "مستوى سعر" }[type], h("div", { className: "grid2" }, field("الاسم", name), type === "warehouse" ? field("الفرع", br) : type === "branch" && own.map(([, n, b]) => field(n, b.el))), async () => { await api("places", { type, id: p?.id, name: name.value, branchId: Number(br.value) || null, ...(type === "branch" && Object.fromEntries(own.map(([id, , b]) => [id, b.id]))) }); await again(); });
      };
      const money = (c) => {
        const code = text(c?.code, { required: true }), name = text(c?.name, { required: true }), rate = text(String((c?.rate ?? 1e6) / 1e6), { inputMode: "decimal", disabled: c?.id === 1 });
        dialog("عملة", h("div", { className: "grid2" }, field("الرمز", code), field("الاسم", name), field("قيمتها بالعملة الأساسية", rate)), async () => { await api("currencies", { id: c?.id, code: code.value, name: name.value, rate: parse(rate.value, 6) }); await again(); });
      };
      const last = B.lastBackup && new Date(B.lastBackup), titled = (name, add) => h("div", { className: "bar" }, h("h3", {}, name), add);
      async function save() {
        await api("options", { ...Object.fromEntries(Object.entries(flags).map(([id, c]) => [id, c.on])), priceDigits: Number(price.value), qtyDigits: Number(quantity.value), costMethod: way.value, periodFrom: from.value, periodTo: to.value, ...(B.user.admin && { backupDir: folder.value }) });
        await api("settings", { company: company.value, phone: phone.value, address: address.value, footer: footer.value, allowNegative: !stop.on, reserveOrders: reserve.on, accounts: Object.fromEntries(roles.filter((r) => r[2].id).map(([id, , b]) => [id, b.id])) });
        await reboot(); drawMenu(); drawStatus(); toast("تم الحفظ");
      }
      const tabs = tabbed([
        ["عام", part(row("اسم الملف", company), group("الفترة المحاسبية", row("تاريخ البدء", from), row("تاريخ النهاية", to)), group("إقفال الفترة", h("p", {}, B.lockDate ? `مقفلة حتى ${B.lockDate}` : "لا توجد فترة مقفلة"), row("إقفال حتى", lock), action("إقفال", async () => { if (!lock.value) throw Error("اختر التاريخ"); if (!confirm(`لن يمكن إضافة أو إلغاء أي مستند حتى تاريخ ${lock.value}، ولا يمكن التراجع. هل تريد المتابعة؟`)) return; await api("settings", { lockDate: lock.value }); await again(); drawStatus(); })))],
        ["تنسيق", part(row("أقل خانات عشرية - الأسعار", price), row("أقل خانات عشرية - الكميات", quantity), flags.parens.el, flags.onlyWord.el, h("p", { className: "mute" }, "الحساب دائمًا بثلاث خانات عشرية، وهذه الخيارات للعرض والطباعة فقط."))],
        ["نسخ احتياطي", part(h("p", {}, "ينسخ البرنامج الملف تلقائيًا كل يوم، ويفحص النسخة، ويحتفظ بآخر 30 يومًا."), h("p", {}, `آخر نسخة يدوية: ${last ? `${localDay(last)} ${last.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}` : "لا توجد"}`), B.user.admin && link("نسخ احتياطي فوري", pages.backupNow), group("نسخة ثانية على قرص آخر", row("المجلد", folder), h("p", { className: "mute" }, "مجلد على جهاز الخادم: قرص خارجي أو مجلد متزامن مع السحابة. اتركه فارغًا لإيقافها.")))],
        ["تحذيرات", part(flags.sameName.el, flags.inPeriod.el, flags.noPast.el, flags.noFuture.el, stop.el, flags.warnNegative.el, flags.warnMin.el, flags.warnMax.el, flags.needBarcode.el)],
        ["المواد", tabbed([["عام", part(reserve.el, link("دليل المواد", pages.itemList), link("عروض المواد", pages.offerList), link("الحد الأدنى والأعلى", () => inventory("limits")), titled("مستويات الأسعار", btn("إضافة مستوى", () => place("level"))), table([["المستوى", "name"], ["", (v) => btn("تعديل", () => place("level", v), "link")]], B.levels))], ["كلفة المواد", part(row("احتساب الكلفة", way), about, h("p", { className: "mute" }, "تغيير الطريقة يعيد حساب كلفة وأرباح كل فواتير البيع السابقة، وقيمة بضاعة آخر المدة للفترات غير المقفلة. لا يغيّر القيود ولا أرصدة الحسابات."))]])],
        ["محاسبة", part(group("الحسابات الافتراضية", roles.map(([, n, b]) => row(n, b.el))), titled("العملات", btn("إضافة عملة", () => money())), table([["الرمز", "code"], ["الاسم", "name"], ["القيمة", (c) => String(c.rate / 1e6), 1], ["", (c) => btn("تعديل", () => money(c), "link")]], B.currencies))],
        ["الطباعة", part(row("تذييل الفاتورة", footer), link("إعدادات الطباعة وتصميم الورقة", pages.printPage), link("تصاميم الطباعة", designs))],
        ["سنوات سابقة", part(table([["السنة المنتهية في", "date"], ["النتيجة", (c) => (c.profit === undefined ? "" : fmt(c.profit)), 1]], closings, { empty: "لم تُقفل أي سنة بعد." }), B.user.admin && link("إقفال السنة", pages.yearClose), B.hasOld && link("أرشيف كريستال", pages.oldList))],
        ["ذاتية الشركة", part(h("p", { className: "mute" }, "تظهر في رأس الفواتير والتقارير المطبوعة، مع اسم الملف من تبويب «عام»."), row("الهاتف", phone), row("العنوان", address), link("الشعار", pages.printPage))],
        ["ذاتية الفرع", part(titled("الفروع", btn("إضافة فرع", () => place("branch"))), table([["الفرع", "name"], ["حساب المبيعات", (b) => b.sales_name ?? "الحساب العام"], ["الصندوق", (b) => b.cash_name ?? "الحساب العام"], ["", (b) => btn("تعديل", () => place("branch", b), "link")]], B.branches), titled("المستودعات", btn("إضافة مستودع", () => place("warehouse"))), table([["المستودع", "name"], ["الفرع", (w) => B.branches.find((b) => b.id === w.branch_id)?.name], ["", (w) => btn("تعديل", () => place("warehouse", w), "link")]], B.warehouses))],
        ["الأمان", part(B.user.admin && link("إدارة المستخدمين والصلاحيات", pages.userList), B.user.admin && link("سجل المراقبة", pages.audit), link("تغيير كلمة المرور", pages.password))],
        ["الشيكات", part(link("الشيكات الواردة", () => pages.chequeList("in")), link("الشيكات الصادرة", () => pages.chequeList("out")), h("p", { className: "mute" }, "حسابات الحافظة والتحصيل والشيكات الصادرة في تبويب «محاسبة»."))],
        ["مزامنة", part(h("p", {}, "ربط أجهزة المندوبين وإعداداتها. لا حاجة إلى خادم وسيط أو كلمة مرور قاعدة بيانات."), link("إدارة الأجهزة والربط", pages.dist.devices), link("إعدادات الأجهزة", () => pages.dist.settings()), link("المندوبون وخطوط السير", pages.dist.routes), link("سجل المزامنة", pages.dist.arrived))],
        ["نظام الترقيم", part(table([["المستند", "name"], ["بداية الترقيم", (x) => (x.start ? String(x.start) : "مشترك"), 1]], B.types), link("أنواع الفواتير وترقيمها", pages.typeList))],
        ["الربط الضريبي", part(h("p", {}, B.tax.enabled ? `الضريبة مفعّلة بنسبة ${B.tax.rate / 100}%.` : "الضريبة غير مفعّلة."), link("إعدادات الضريبة", pages.taxSettings), link("الإقرار الضريبي", pages.taxPage))],
      ], true);
      if (!t.sized) { t.sized = true; Object.assign(t.win.style, { width: "min(780px, 98%)" }); }
      t.save = action("حفظ", async () => { await save(); closeTab(t, true); }, "go");
      fill(page, h("div", { className: "bar" }, h("h2", {}, "خيارات ملف"), t.save, btn("إلغاء", () => closeTab(t, true)), action("تطبيق", save)), tabs);
    }, "settings");
  }
  // ---------- the print designs of each document ----------
  function designs() {
    open("تصاميم الطباعة", async (page, t) => {
      let picks = {}; const body = h("div", { className: "opt" });
      const draw = (r) => {
        // Each document has its designs as buttons to take away, the usual one first, and a list to add from.
        const given = (x) => {
          const own = x.use === "document" ? [["own:A4", "تصميم البرنامج A4"], ["own:A5", "تصميم البرنامج A5"], ["own:80mm", "تصميم البرنامج 80 مم"]] : [["own:", "تصميم البرنامج"]];
          const all = [...own.map(([id, name]) => ({ id, name })), ...r.designs.filter((d) => d.use === x.use).map((d) => ({ id: d.id, name: `${d.name} — حُفظ ${d.saved}` }))], box = h("div", { className: "vchips" }), list = picks[x.key] = x.designs.filter((id) => all.some((d) => d.id === id));
          const show = () => {
            const add = select(all.filter((d) => !list.includes(d.id)), "", list.length ? "+ إضافة تصميم آخر" : "+ إضافة تصميم"); add.onchange = () => { if (add.value) { list.push(add.value); show(); } };
            fill(box, list.map((id, i) => h("span", { className: "vchip", title: i ? "اضغط الاسم ليصبح المعتاد" : "المعتاد" }, h("button", { type: "button", className: "link", onclick: () => { list.unshift(...list.splice(i, 1)); show(); } }, `${i || list.length < 2 ? "" : "★ "}${all.find((d) => d.id === id).name}`), h("button", { type: "button", className: "x", ariaLabel: "إزالة", onclick: () => { list.splice(i, 1); show(); } }, "×"))), add);
          };
          show(); return h("fieldset", {}, h("legend", {}, x.name), box);
        };
        picks = {};
        fill(body, h("p", { className: "mute" }, "المستند الذي له تصميم واحد يُطبع مباشرة. وإذا أضفت له أكثر من تصميم، مثل A4 و80 مم، يسألك البرنامج قبل الطباعة. والمستند بلا تصميم يُطبع على تصميم البرنامج."), h("div", { className: "grid2" }, r.types.map(given)), !r.found && h("p", { className: "warn" }, "لا يوجد كريستال على جهاز الخادم، فلا يمكن الاستيراد منه."));
      };
      t.save = action("حفظ", async () => { await api("designs", picks); toast("تم الحفظ. تصل التصاميم إلى الأجهزة مع المزامنة القادمة"); }, "go");
      fill(page, h("div", { className: "bar" }, h("h2", {}, "تصاميم الطباعة"), t.save, boot().user.admin && action("استيراد من كريستال", async () => { draw(await api("designs/import", {})); toast("تم استيراد التصاميم"); })), body);
      draw(await api("designs"));
    }, "designs");
  }
  return { inventory, stockForm, stockView, stockDocs, settings };
}
