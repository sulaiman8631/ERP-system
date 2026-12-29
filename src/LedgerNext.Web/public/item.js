import { code128Modules } from "/central.js";

/** The bars of a barcode label. */
export function bars(text) {
  const runs = code128Modules(text); if (!runs.length) throw Error(`لا يمكن طباعة الباركود «${text}»: يقبل الأرقام والأحرف الإنجليزية فقط`);
  const NS = "http://www.w3.org/2000/svg", svg = document.createElementNS(NS, "svg"), wide = runs.reduce((a, b) => a + b, 0); let x = 0;
  svg.setAttribute("viewBox", `0 0 ${wide} 40`); svg.setAttribute("preserveAspectRatio", "none");
  runs.forEach((w, i) => { if (i % 2 === 0) { const r = document.createElementNS(NS, "rect"); for (const [n, v] of Object.entries({ x, y: 0, width: w, height: 40 })) r.setAttribute(n, v); svg.append(r); } x += w; });
  return svg;
}

/** «بطاقة مادة», laid out as in Crystal: the item at the top, what is written about it at the right, its units and prices at the left. */
export function itemCards(k) {
  const { h, fill, check, btn, action, run, api, query, open, closeTab, table, select, accountBox, combo, tabbed, rowsOf, pairOf, small, out, toast, fmt, qty, plain, parse, mul, can, boot, reboot, printPaper, movement, smallPicture, showTracked } = k;
  const KIND = { purchase: "مشتريات", purchase_return: "مرتجع مشتريات", sale: "مبيعات", sale_return: "مرتجع مبيعات" };
  const read = (v) => { try { return v.trim() ? parse(v) : 0; } catch { return 0; } }, lots = Object.entries;
  let lists = 0;

  /** A box that also offers what other cards hold. */
  const known = (value, list) => { const el = h("input", { value: value ?? "", autocomplete: "off" }); el.setAttribute("list", list); return el; };
  const shown = (value) => h("input", { value, disabled: true });

  function itemCard(id, done) {
    open("بطاقة مادة", async (page, t) => {
      if (!t.sized) { t.sized = true; t.win.style.width = "min(1010px, 98%)"; }
      const B = boot(), levels = B.levels.slice(1), body = h("div", { className: "icard" });
      const own = ++lists, names = Object.fromEntries(["class", "group", "company", "source", "unit"].map((key) => [key, `known-${own}-${key}`]));
      let it = null, units = [], at = null, picture, changed = false, get = () => ({});
      t.dirty = () => changed; body.oninput = body.onchange = () => { changed = true; };
      const leave = () => !changed || confirm("هذه البطاقة غير محفوظة. هل تريد المتابعة بدون حفظ؟");
      const load = async (q) => { it = await api(`item-card?${query(q)}`); units = (it.units ?? [null]).map(unit); at = units[0]; picture = undefined; changed = false; draw(); };
      /** A unit as it is typed; it becomes figures when the card is saved. */
      function unit(u) {
        return { id: u?.id, name: u?.name ?? "", factor: plain(u?.factor ?? 1000), price: plain(u?.price ?? 0), prices: Object.fromEntries(levels.map((l) => [l.id, u?.prices?.[l.id] === undefined ? "" : plain(u.prices[l.id])])), barcode: u?.barcode ?? "", barcodes: u?.barcodes ?? [],
          cost: plain(u?.cost ?? 0), min: plain(u?.min_price ?? 0), every: u?.gift_every ? plain(u.gift_every) : "0", gift: u?.gift_qty ? plain(u.gift_qty) : "0" };
      }

      function draw() {
        const c = it.card ?? {}, offers = lots(it.lists ?? {}).map(([key, all]) => h("datalist", { id: names[key] }, all.map((v) => h("option", { value: v })))), text = (key, over = {}) => h("input", { value: c[key] ?? "", autocomplete: "off", ...over }), num = (key) => text(key, { className: "num", inputMode: "decimal", placeholder: "0.00" });
        const f = { name: h("input", { value: it.name ?? "", required: true }), code: h("input", { value: it.code ?? "", placeholder: "تلقائي" }), latin: text("latin"), class: known(c.class, names.class), idle: check("مادة غير نشطة", it.id ? !it.active : false) };
        const g = { spec: text("spec"), source: known(c.source, names.source), company: known(c.company, names.company), group: known(c.group, names.group), measure: text("measure"), color: text("color"), weight: num("weight"), size: num("size"), length: num("length"), width: num("width"), height: num("height"), pieces: num("pieces"),
          activity: text("activity"), warranty: text("warranty"), warrantyTime: text("warrantyTime"), note: h("textarea", { rows: 3, className: "note", value: c.note ?? "" }) };
        const vendor = accountBox({ kind: "supplier", value: it.vendor ?? null, placeholder: "—", clear: true }), agent = select(B.agents, c.agentId, "—"), store = select(B.warehouses, c.warehouseId, "—");
        const flags = { expiry: null, noNegative: check("منع السحب", !!c.noNegative), stopSale: check("إيقاف البيع", !!c.stopSale), lockPrice: check("منع تعديل", !!c.lockPrice) };
        flags.noNegative.el.title = "لا يُباع منها أكثر من الموجود في المستودع"; flags.stopSale.el.title = "لا تُقبل في أي فاتورة بيع"; flags.lockPrice.el.title = "تُباع بسعرها المسجل فقط";
        const track = select(lots(B.track).map(([v, n]) => ({ id: v, name: n })), it.track ?? "none"), free = check("معفاة من الضرائب", it.tax_bp === 0), vat = h("input", { className: "num", inputMode: "decimal", value: it.tax_bp ? String(it.tax_bp / 100) : "", placeholder: `العامة ${B.tax.rate / 100}%` });
        const freeBox = free.el.querySelector("input"), lock = () => { vat.disabled = free.on; }; freeBox.onchange = lock; lock();

        // ---------- units and prices ----------
        const grid = h("div", { className: "lines ugrid" }), form = h("div", { className: "uform" }), basic = () => units.find((u) => read(u.factor) === 1000);
        const buyOf = (u) => mul(it.buy_price ?? 0, read(u.factor) || 1000, 1000);
        const list = () => fill(grid, h("table", {}, h("thead", {}, h("tr", {}, ["#", "اسم الوحدة", "التعادل"].map((x) => h("th", {}, x)))), h("tbody", {}, units.map((u, i) => h("tr", { className: u === at ? "picked" : "", onclick: () => { at = u; list(); show(); } }, h("td", { className: "no" }, String(i + 1)), h("td", {}, u.name || "—", i === 0 && h("small", { className: "mute" }, " افتراضية")), h("td", { className: "n" }, u.factor))))));
        const show = () => {
          const u = at, bind = (key, over = {}) => h("input", { value: u[key], className: "num", inputMode: "decimal", oninput() { u[key] = this.value; }, ...over }), refresh = [];
          const base = () => read(u.cost) || buyOf(u);
          const priced = (name, value, put) => {
            const price = h("input", { value: value(), className: "num", inputMode: "decimal", ariaLabel: name }), gain = h("input", { className: "num", inputMode: "decimal", ariaLabel: `نسبة الربح: ${name}`, title: "نسبة الربح %" });
            const tell = () => { const b = base(), v = read(price.value); gain.value = b && v ? String(Math.round(((v - b) * 10000) / b) / 100) : ""; gain.disabled = !b; };
            price.oninput = () => { put(price.value); tell(); }; gain.oninput = () => { const b = base(), p = Number(gain.value); if (b && gain.value.trim() && Number.isFinite(p)) { price.value = plain(Math.round((b * (100 + p)) / 1000) * 10); put(price.value); } };
            tell(); refresh.push(tell); return [name, h("span", { className: "gain" }, price, seen && h("span", {}, "نسبة الربح"), seen && gain)];
          };
          const seen = it.buy_price !== undefined || (!it.id && can("cost")), change = () => refresh.forEach((x) => x());
          const buy = h("input", { value: plain(buyOf(u)), className: "num", inputMode: "decimal", oninput() { const v = read(this.value); it.buy_price = mul(v, 1000, read(u.factor) || 1000); it.bought = true; change(); } });
          const cost = bind("cost", { oninput() { u.cost = this.value; change(); } }), last = it.last_buy;
          const duo = (a, name, b) => h("span", { className: "gain" }, a, h("span", {}, name), b), nameBox = known(u.name, names.unit); nameBox.required = true; nameBox.oninput = () => { u.name = nameBox.value; list(); };
          fill(form, rowsOf([
            ["اسم الوحدة", duo(nameBox, "تعادل الكمية", bind("factor", { oninput() { u.factor = this.value; list(); } }))],
            ["حد المبيع", duo(bind("min", { title: "أقل سعر يُقبل في البيع. 0 بلا حد" }), "", h("span"))],
            seen && ["سعر الشراء", duo(buy, "آخر شراء", out(last ? fmt(last.price) : "0.00", "gold"))],
            can("cost") && ["سعر التكلفة", duo(cost, "آخر كلفة", out(it.avg_cost == null ? "0.00" : fmt(mul(it.avg_cost, read(u.factor) || 1000, 1000)), "gold"))],
            priced(B.levels[0].name, () => u.price, (v) => { u.price = v; }), ...levels.map((l) => priced(l.name, () => u.prices[l.id], (v) => { u.prices[l.id] = v; })),
            ["العملة", out(B.currencies[0]?.name || "شيكل")], ["باركود", h("span", { className: "wide" }, h("input", { value: u.barcode, dir: "ltr", oninput() { u.barcode = this.value; } }))],
            ["هدية لكل", duo(bind("every"), "هدية عدد", bind("gift"))],
          ]));
        };
        const add = btn("إضافة وحدة", () => { units.push(at = unit(units.length ? { factor: 1000 } : null)); at.factor = units.length > 1 ? "" : "1"; changed = true; list(); show(); form.querySelector("input").focus(); });
        const drop = btn("حذف الوحدة", () => { if (units.length < 2) return toast("للمادة وحدة واحدة على الأقل", true); units.splice(units.indexOf(at), 1); at = units[0]; changed = true; list(); show(); });
        const main = btn("وحدة افتراضية", () => { units.splice(units.indexOf(at), 1); units.unshift(at); changed = true; list(); }); main.title = "تُقترح أولًا في الفواتير";
        list(); show();

        // ---------- the other pages ----------
        const others = [...(it.alternatives ?? [])], otherList = h("div"), drawOthers = () => fill(otherList, table([["الرمز", "code"], ["المادة", (x) => btn(x.name, () => itemCard(x.id), "link")], ["", (x) => btn("إزالة", () => { others.splice(others.indexOf(x), 1); changed = true; drawOthers(); }, "link")]], others, { empty: "لا توجد مواد بديلة" }));
        const other = combo(() => "find/items?", (x) => { if (!x || x.id === it.id || others.some((o) => o.id === x.id)) return; others.push({ id: x.id, code: x.code, name: x.name }); changed = true; drawOthers(); }, { placeholder: "أضف مادة بديلة بالاسم أو الرقم", clear: true }); drawOthers();
        const frame = h("div", { className: "ipic" }), drawPic = () => { const p = picture ?? it.picture; fill(frame, p ? h("img", { src: p, alt: "" }) : h("p", { className: "mute" }, "لا توجد صورة")); };
        const file = h("input", { type: "file", accept: "image/*", onchange: () => run(null, async () => { if (file.files[0]) { picture = await smallPicture(file.files[0], 600); changed = true; drawPic(); } }) }); drawPic();
        const codes = h("div"), codeBox = h("input", { dir: "ltr", ariaLabel: "الباركود البديل" }), codeUnit = h("select"), drawCodes = () => { fill(codeUnit, units.map((u, i) => h("option", { value: String(i) }, u.name || "—"))); fill(codes, table([["الباركود", (x) => x.b], ["الوحدة", (x) => x.u.name], ["", (x) => btn("إزالة", () => { x.u.barcodes = x.u.barcodes.filter((b) => b !== x.b); changed = true; drawCodes(); }, "link")]], units.flatMap((u) => u.barcodes.map((b) => ({ u, b }))), { empty: "لا يوجد باركود بديل" })); };
        const addCode = () => { const b = codeBox.value.trim(); if (!b) return; if (units.some((u) => u.barcode === b || u.barcodes.includes(b))) return toast("هذا الباركود مضاف من قبل", true); const u = units[Number(codeUnit.value)]; u.barcodes = [...u.barcodes, b]; codeBox.value = ""; changed = true; drawCodes(); codeBox.focus(); };
        codeBox.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); addCode(); } }; codeUnit.onfocus = () => { const v = codeUnit.value; drawCodes(); codeUnit.value = v; }; drawCodes();
        const reorder = h("input", { className: "num", value: plain(it.reorder_qty ?? 0), inputMode: "decimal" }), most = h("input", { className: "num", value: plain(it.max_qty ?? 0), inputMode: "decimal" }), places = B.warehouses.map((w) => [w, h("input", { value: c.places?.[w.id] ?? "", placeholder: "الرف أو الموقع" })]);
        const total = (it.stores ?? []).reduce((a, s) => a + s.qty, 0), figure = (v) => (v == null ? "—" : v);
        const pages = [
          ["عام", h("div", { className: "igen" }, h("div", { className: "fbox" }, rowsOf([["المواصفات", g.spec]]), h("div", { className: "cols2" },
            h("div", { className: "fbox" }, rowsOf([["المصدر", g.source], ["الشركة الأم", g.company], ["المورد", vendor.el], ["المورد/آخر شراء", shown(it.last_buy?.party ?? "")], ["المجموعة", g.group], ["المستودع", store], ["المندوب", agent], ["احتساب الكلفة", shown(k.COST_BY?.[B.file?.costMethod] ?? "")], ["ملاحظة", g.note], h("div", { className: "iflags" }, flags.noNegative.el, flags.stopSale.el, flags.lockPrice.el)])),
            h("div", { className: "fbox" }, rowsOf([["القياس/الوحدة", g.measure], ["اللون", g.color], ["الوزن/الوحدة", g.weight], ["الحجم/الوحدة", g.size], ["الطول/الوحدة", g.length], ["العرض/الوحدة", g.width], ["الارتفاع/الوحدة", g.height], ["عدد القطع", g.pieces], ["تدقيق التاريخ", track], ["نوع الكفالة", g.warranty], ["مدة الكفالة", g.warrantyTime], ["النشاط", g.activity], ["الضريبة %", vat], free.el])))),
            h("div", { className: "iunits" }, h("div", { className: "utop" }, h("div", { className: "ubtns" }, add, drop, main), grid), form))],
          ["المواد البديلة", h("div", { className: "fbox" }, other.el, otherList)],
          ["صورة المادة", h("div", { className: "fbox" }, file, btn("إزالة الصورة", () => { picture = ""; file.value = ""; changed = true; drawPic(); }), frame)],
          ["الباركود البديل", h("div", { className: "fbox" }, h("div", { className: "bar" }, codeBox, codeUnit, btn("إضافة", addCode)), codes)],
          it.id && ["إحصائيات", h("div", { className: "fbox" }, it.stores && table([["المستودع", "name"], ["الرصيد", (s) => h("span", { className: s.qty < 0 ? "bad" : "" }, qty(s.qty)), 1]], [...it.stores, { name: "المجموع", qty: total }]),
            it.moves && table([["الحركة", (m) => KIND[m.kind] ?? m.kind], ["عدد المستندات", (m) => String(m.docs), 1], ["الكمية", (m) => qty(m.qty), 1], ["آخر تاريخ", "last"]], it.moves, { empty: "لا توجد حركات" }), it.last_buy && h("p", {}, `آخر شراء: ${it.last_buy.date} من ${it.last_buy.party ?? "—"} بسعر ${fmt(it.last_buy.price)} لكل ${figure(it.last_buy.unit)}`))],
          ["تقييد الكمية/الموقع", h("div", { className: "fbox" }, rowsOf([["الحد الأدنى", reorder], ["الحد الأعلى", most]]), h("p", { className: "mute" }, "0 يعني بلا حد. الكميات بالوحدة الأساسية."), table([["المستودع", (p) => p[0].name], ["الموقع", (p) => p[1]]], places))],
        ];
        fill(body, h("div", { className: "itop" }, rowsOf([["التصنيف", f.class], ["الرمز", f.code], f.idle.el, ["الاسم", f.name], ["الاسم اللاتيني", f.latin]])), ...offers, tabbed(pages), h("div", { className: "mute" }, it.id ? `بطاقة ${it.position} من ${it.total}` : "بطاقة جديدة", it.variants > 0 && [" · ", btn(`${it.variants} لون ومقاس`, () => colours(), "link")], it.parent && [" · من ", btn(it.parent.name, () => itemCard(it.parent.id), "link")]));
        body.querySelectorAll(".ubtns button").forEach(k.decorate);
        t.title = it.id ? `بطاقة مادة: ${it.name}` : "بطاقة مادة"; k.drawTabs(); if (!it.id) f.name.focus();

        get = () => {
          if (!f.name.value.trim()) { f.name.focus(); throw Error("أدخل اسم المادة"); }
          const bad = units.find((u) => !u.name.trim() || !read(u.factor)); if (bad) { at = bad; list(); show(); throw Error("أكمل اسم الوحدة وتعادلها"); }
          if (!basic()) throw Error("يجب أن تكون إحدى الوحدات أساسية بتعادل 1");
          const amount = (v) => (String(v).trim() ? parse(String(v)) : 0);
          return { id: it.id, name: f.name.value, code: f.code.value, active: !f.idle.on, reorderQty: amount(reorder.value), maxQty: amount(most.value), track: track.value, taxBp: free.on ? 0 : vat.value.trim() ? parse(vat.value, 2) : null, ...(it.bought && { buyPrice: it.buy_price }), ...(picture !== undefined && { picture }),
            card: { latin: f.latin.value, class: f.class.value, ...Object.fromEntries(lots(g).map(([key, el]) => [key, el.value])), vendorId: vendor.id ?? null, agentId: Number(agent.value) || null, warehouseId: Number(store.value) || null, ...Object.fromEntries(["noNegative", "stopSale", "lockPrice"].map((key) => [key, flags[key].on])), alternatives: others.map((o) => o.id), places: Object.fromEntries(places.map(([w, i]) => [w.id, i.value.trim()])) },
            units: units.map((u) => ({ id: u.id, name: u.name.trim(), factor: parse(u.factor), price: amount(u.price), barcode: u.barcode, prices: Object.fromEntries(levels.map((l) => [l.id, u.prices[l.id].trim() ? parse(u.prices[l.id]) : null])), barcodes: u.barcodes, ...(can("cost") && { cost: amount(u.cost) }), minPrice: amount(u.min), giftEvery: amount(u.every), giftQty: amount(u.gift) })) };
        };
      }

      t.save = action("حفظ", async () => {
        const v = get(), was = it.track ?? "none", change = v.track !== was;
        if (change && it.id && was !== "none" && !confirm("تغيير التتبع يمسح التواريخ أو الأرقام المسجلة لهذه المادة. يبقى رصيدها كما هو. هل تريد المتابعة؟")) return;
        const r = await api("items", v); if (change) { await reboot(); showTracked(); }
        await load({ id: r.id }); toast("تم الحفظ"); await done?.();
        if (change && v.track !== "none" && (it.stores ?? []).some((s) => s.qty > 0)) toast("للمادة رصيد سابق. سجّل تواريخه أو أرقامه من «فواتير ← تسوية جردية»");
      }, "go");
      const save = t.save, colours = () => run(null, async () => {
        // One press from a card just typed: it is saved, and its colours and sizes open.
        if (!it?.id || changed) { if (!it?.id) get(); save.click(); for (let i = 0; i < 100 && (changed || !it?.id || save.disabled); i++) await new Promise((r) => setTimeout(r, 100)); if (changed || !it?.id) return; }
        k.variants().manage(it.parent?.id ?? it.id, async () => { if (!changed) await load({ id: it.id }); await done?.(); });
      });
      const saved = (fn) => () => (it?.id ? fn() : toast("احفظ البطاقة أولًا", true));
      const labels = () => {
        const all = units.filter((u) => u.barcode.trim()); if (!all.length) return toast("لا يوجد باركود لهذه المادة. اكتبه في خانة «باركود» أولًا", true);
        const which = h("select", {}, all.map((u, i) => h("option", { value: String(i) }, `${u.name} — ${u.barcode}`))), n = h("input", { type: "number", min: 1, max: 200, value: "1" }), price = check("إظهار السعر", true);
        k.dialog("طباعة باركود", h("div", { className: "grid2" }, k.field("الوحدة", which), k.field("عدد الملصقات", n), price.el), async () => {
          const u = all[Number(which.value)], count = Math.min(200, Math.max(1, Math.round(Number(n.value)) || 1)), withPrice = price.on; bars(u.barcode.trim());
          setTimeout(() => printPaper(() => h("div", { className: "paper labels" }, Array.from({ length: count }, () => h("div", { className: "blabel" }, h("b", {}, it.name), bars(u.barcode.trim()), h("span", { dir: "ltr" }, u.barcode.trim()), withPrice && h("strong", {}, `${fmt(read(u.price))} / ${u.name}`)))), { paper: "A4", copies: 1 }));
        }, "طباعة").quiet = true;
      };
      const sheet = () => printPaper(() => { const c = it.card, line = (n, v) => v && h("div", { className: "pair" }, h("span", {}, `${n}:`), h("b", {}, v));
        return h("div", { className: "paper A4" }, h("div", { className: "ptop" }, h("div", {}, h("h1", {}, B.company))), h("h2", { className: "ptitle" }, `بطاقة مادة: ${it.name}`), h("div", { className: "pinfo" }, line("الرمز", it.code), line("الاسم اللاتيني", c.latin), line("التصنيف", c.class), line("المجموعة", c.group), line("الشركة الأم", c.company), line("المصدر", c.source), line("المورد", it.vendor?.name), line("المواصفات", c.spec), line("ملاحظة", c.note)),
          table([["الوحدة", "name"], ["التعادل", "factor", 1], [B.levels[0].name, "price", 1], ...levels.filter((l) => units.some((u) => u.prices[l.id])).map((l) => [l.name, (u) => u.prices[l.id], 1]), ["باركود", "barcode"]], units)); }, { paper: "A4", copies: 1 });
      const nav = (pic, name, go) => h("button", { type: "button", className: "nav", title: name, ariaLabel: name, onclick: () => leave() && run(null, () => load({ id: it?.id, go })) }, small(pic));
      const find = combo(() => "find/items?all=1&", (x) => x && x.id !== it?.id && leave() && run(null, () => load({ id: x.id })), { placeholder: "بحث عن مادة", clear: true });
      fill(page, h("div", { className: "bar" }, h("h2", {}, "بطاقة مادة"), find.el, btn("جديد", () => leave() && run(null, () => load({}))), t.save, btn("إلغاء", () => leave() && run(null, () => load(it?.id ? { id: it.id } : {}))),
        action("حذف", async () => { if (!it?.id) return toast("لا توجد بطاقة محفوظة لحذفها", true); if (!confirm(`هل تريد حذف المادة «${it.name}»؟`)) return; await api("item-delete", { id: it.id }); toast("حُذفت المادة"); await load({}); await done?.(); }),
        btn("الألوان والمقاسات", colours), can("stock_reports") && btn("حركة مادة", saved(() => movement({ id: it.id, name: it.name }))), btn("طباعة باركود", saved(labels)), btn("طباعة", saved(sheet)),
        nav("first", "الأولى", "first"), nav("back", "السابقة", "prev"), nav("fore", "التالية", "next"), nav("last", "الأخيرة", "last")), body);
      await load(id ? { id } : {});
    }, id ? `item${id}` : "item-new");
  }
  return itemCard;
}
