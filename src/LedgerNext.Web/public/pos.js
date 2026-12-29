import { bars } from "/item.js";

/** «نقطة البيع»: selling at a counter. The barcode box always listens; everything else is a big button or a key. */
export function posPages(k) {
  const { h, fill, field, labelled, rowsOf, check, btn, action, run, api, query, open, closeTab, dialog, table, select, accountBox, combo, period, small, out, toast, fmt, qty, plain, parse, mul, uuid, localDay, can, boot, net, typesOf, taxOf, bestOffer, printPaper, variants, views, KEPT } = k;
  const store = { get(key, or = null) { try { return JSON.parse(localStorage.getItem(`pos.${key}`)) ?? or; } catch { return or; } }, set(key, v) { try { v === null ? localStorage.removeItem(`pos.${key}`) : localStorage.setItem(`pos.${key}`, JSON.stringify(v)); } catch { /* kept in memory only */ } } };
  /** Numbers with a sign or a dash between them, kept in their own order inside Arabic text. */
  const ltr = (s) => `\u2066${s}\u2069`, less = (v) => ltr(`−${fmt(v)}`);
  const clock = (at) => ltr(new Date(at).toLocaleString("en-GB", { dateStyle: "short", timeStyle: "short" }).replace(",", "")), host = window.chrome?.webview, company = () => boot().company;
  const amountOf = (q, p) => mul(q, p, 10000) * 10, NOTES = [200, 100, 50, 20, 10, 5, 2, 1, 0.5];

  // ---------- the receipt ----------
  /** A receipt number as a barcode: digits only, so a scanner reads it whatever the keyboard's language. */
  const codeOf = (n) => { const s = `99${String(n).padStart(10, "0")}`; return s + ((10 - ([...s].reduce((a, d, i) => a + d * (i % 2 ? 3 : 1), 0) % 10)) % 10); };
  const numberIn = (s) => (/^99\d{11}$/.test(s) && codeOf(Number(s.slice(2, 12))) === s ? Number(s.slice(2, 12)) : null);
  const pair = (name, v, cls = "") => h("div", { className: `pair ${cls}` }, h("span", {}, name), h("b", {}, v));
  const head = (title) => { const B = boot(), o = B.print; return [h("div", { className: "ptop" }, o.logo && h("img", { src: o.logo, alt: "" }), h("div", {}, h("h1", {}, B.company), o.header && h("p", {}, o.header), (B.phone || B.address) && h("p", {}, [B.address, B.phone && `هاتف: ${B.phone}`].filter(Boolean).join(" — ")), B.tax.enabled && B.tax.number && h("p", {}, `الرقم الضريبي: ${B.tax.number}`))), h("h2", { className: "ptitle" }, title)]; };
  function slip(d) {
    const B = boot(), rows = (list) => h("div", { className: "slip" }, list.map((l) => h("div", { className: "item" }, h("div", {}, l.name), h("div", { className: "pair" }, h("span", {}, `${qty(l.qty)} ${l.unit_name} × ${ltr(`${fmt(l.price)}${l.discount ? ` − ${fmt(l.discount)}` : ""}`)}${l.gift ? ` + ${qty(l.gift)} هدية` : ""}`), h("b", {}, fmt(l.amount))))));
    const both = d.lines.length > 0 && d.backs.length > 0, gave = d.total < 0, n = Number(d.number ?? d.back);
    return h("div", { className: "paper p80 receipt" }, head(both ? "إيصال استبدال" : d.backs.length ? "إيصال مرتجع" : "إيصال بيع"),
      d.void && h("h2", { className: "ptitle" }, "ملغى"), d.copy && h("p", { className: "center" }, "نسخة"),
      h("div", { className: "pinfo" }, d.number != null && pair("رقم الفاتورة:", String(d.number), "docno"), d.back != null && pair("رقم المرتجع:", String(d.back), "docno"), pair("التاريخ:", clock(d.at)), pair("الكاشير:", d.user ?? ""), pair("نقطة البيع:", d.point), d.party && pair("الزبون:", d.party)),
      d.lines.length > 0 && rows(d.lines), d.backs.length > 0 && [h("h3", {}, "مرتجع"), rows(d.backs)],
      h("div", { className: "psum" }, h("div", {}, both && [pair("المبيع", fmt(d.sold + d.discount)), pair("المرتجع", less(d.returned))], !both && (d.discount > 0 || d.tax !== 0) && d.lines.length > 0 && pair("المجموع", fmt(d.lines.reduce((a, l) => a + l.amount, 0))), d.discount > 0 && pair("الخصم", less(d.discount)), d.tax !== 0 && pair("منها ضريبة", fmt(Math.abs(d.tax))), pair(gave ? "دُفع للزبون" : "الصافي", fmt(Math.abs(d.total)), "net"),
        d.cash !== 0 && pair(gave ? "نقدًا" : "المدفوع نقدًا", fmt(gave ? -d.cash : d.given || d.cash)), d.card !== 0 && pair("بطاقة", fmt(Math.abs(d.card))), d.credit !== 0 && pair(gave ? "إلى حساب الزبون" : "على الحساب", fmt(Math.abs(d.credit))), d.given > d.cash && d.cash > 0 && pair("الباقي للزبون", fmt(d.given - d.cash)))),
      h("p", { className: "center" }, `عدد القطع: ${qty([...d.lines, ...d.backs].reduce((a, l) => a + l.qty + (l.gift || 0), 0))}`), Number.isInteger(n) && d.number != null && h("div", { className: "pcode" }, bars(codeOf(n))), B.footer && h("p", { className: "pfoot" }, B.footer));
  }
  const printer = () => store.get("printer", ""), print = (make, copies = 1) => printPaper(make, { paper: "80mm", copies, printer: host && printer() });
  const again = (sale) => run(null, async () => { const d = await api(`pos/slip?sale=${sale}`); print(() => slip(d)); });

  /** What a shift took, on the same paper: a look while it is open, the closing when it is not. */
  function reportSlip(s) {
    const T = s.totals, line = (n, v) => pair(n, typeof v === "number" ? fmt(v) : v);
    return h("div", { className: "paper p80 receipt" }, head(s.closed ? "تقرير إغلاق وردية (Z)" : "تقرير وردية مفتوحة (X)"), h("div", { className: "pinfo" }, line("نقطة البيع:", s.point), line("الوردية:", String(s.number)), line("الكاشير:", s.user ?? ""), line("فُتحت:", clock(s.opened)), s.closed && line("أُغلقت:", clock(s.closed))),
      h("h3", {}, "المبيعات"), h("div", { className: "psum" }, h("div", {}, line("عدد الفواتير", String(T.sales.n)), line("المبيعات", T.sales.total), T.sales.discount > 0 && line("منها خصومات معطاة", T.sales.discount), line(`المرتجعات (${T.backs.n})`, -T.backs.total), pair("صافي المبيعات", fmt(T.net), "net"))),
      h("h3", {}, "طرق الدفع"), h("div", { className: "psum" }, h("div", {}, line("نقدًا", T.sales.cash - T.backs.cash), line("بطاقة", T.card), line("على الحساب", T.sales.credit - T.backs.credit))),
      h("h3", {}, "الصندوق"), h("div", { className: "psum" }, h("div", {}, line("أول الوردية", s.float), line("مبيعات نقدية بعد المرتجع", T.sales.cash - T.backs.cash), T.in > 0 && line("إيداع", T.in), T.out > 0 && line("سحب", -T.out), pair("المتوقع في الصندوق", fmt(T.expected), "net"), s.closed && [line("المعدود", s.counted), line(s.counted < T.expected ? "عجز" : "زيادة", s.counted - T.expected), s.handover > 0 && line("وُرّد", s.handover), line("بقي في الصندوق", s.counted - s.handover)])),
      s.moves.filter((m) => !m.void).length > 0 && [h("h3", {}, "سحب وإيداع"), h("div", { className: "slip" }, s.moves.filter((m) => !m.void).map((m) => line(`${m.kind === "in" ? "+" : "−"} ${m.account}${m.memo ? ` (${m.memo})` : ""}`, m.amount)))], s.note && h("p", {}, `ملاحظة: ${s.note}`), h("div", { className: "signs" }, h("span", {}, "توقيع الكاشير: ............"), h("span", {}, "توقيع المستلم: ............")));
  }

  // ---------- the screen ----------
  const sale = () => open("نقطة البيع", async (page, t) => {
    if (!t.sized) { t.sized = true; t.win.classList.add("max", "poswin"); }
    const P = await api("pos"), points = P.points.filter((x) => x.active); t.leave?.(); t.leave = null;
    if (!points.length) return fill(page, h("div", { className: "posgate" }, h("h2", {}, "لا توجد نقطة بيع بعد"), can("settings") ? [h("p", {}, "عرّف نقطة البيع: مستودعها وصندوقها وحساب البطاقات، ثم افتح أول وردية."), btn("تعريف نقطة بيع", () => pointCard(null, null, () => t.refresh()), "go")] : h("p", {}, "اطلب من مدير النظام تعريف نقطة بيع لك.")));
    let point = points.find((x) => x.id === store.get("point")) ?? points.find((x) => x.shift?.user_id === boot().user.id) ?? points[0];
    const pick = points.length > 1 && select(points, point.id); if (pick) pick.onchange = () => { store.set("point", Number(pick.value)); t.refresh(); };
    const held = point.shift && point.shift.user_id !== boot().user.id && !can("pos_manage");
    if (!point.shift || held || !can("pos")) {
      const cash = h("input", { inputMode: "decimal", value: plain(point.left ?? 0), className: "bigbox" }), key = uuid();
      const go = action("فتح الوردية", async () => { await api("pos/open", { clientKey: key, pointId: point.id, float: parse(cash.value) }); await t.refresh(); }, "go"); t.save = null; cash.onkeydown = (e) => { if (e.key === "Enter") go.click(); };
      fill(page, h("div", { className: "posgate" }, h("h2", {}, point.name), pick && field("نقطة البيع", pick), held ? h("p", { className: "warn" }, `توجد وردية مفتوحة باسم ${point.shift.user}. تُغلق أولًا ثم تُفتح وردية جديدة.`) : !can("pos") ? h("p", { className: "warn" }, "ليست لديك صلاحية البيع من نقطة البيع.") : [h("p", {}, "عُدّ النقد الموجود في الصندوق الآن واكتبه، ثم ابدأ البيع."), field("رصيد أول الوردية", cash), point.left != null && h("p", { className: "mute" }, `تركت الوردية السابقة ${fmt(point.left)}`), go], h("div", { className: "bar" }, btn("الورديات السابقة", shiftList), can("settings") && btn("إعدادات نقطة البيع", points_))));
      if (!held) cash.select(); return;
    }
    t.leave = counter(page, t, P, point, pick);
  }, "pos");

  function counter(page, t, P, point, pick) {
    const B = boot(), shift = point.shift, type = typesOf("sale").find((x) => x.id === point.saleType) ?? typesOf("sale")[0] ?? {}, cartKey = `cart.${point.id}`, heldKey = `held.${point.id}`;
    const blank = () => ({ lines: [], party: point.customer ?? null, disc: point.customer?.discount_bp ? { bp: point.customer.discount_bp, card: true } : null, back: null, key: uuid() });
    let S = store.get(cartKey) ?? blank(), at = S.lines.length - 1, mode = "qty", typed = "", returning = false, shown = null, group = P.groups.length ? 0 : -1, turn = 0, timer, chain = Promise.resolve(), last = null;
    const pics = new Map(), box = h("input", { className: "scan", placeholder: "امسح الباركود، أو اكتب اسم المادة أو رقمها (F2)", autocomplete: "off", ariaLabel: "بحث" }), cart = h("div", { className: "pcart" }), sums = h("div", { className: "psums" }), tiles = h("div", { className: "ptiles" }), tabs = h("div", { className: "pgroups" }), state = h("span", { className: "pstate" });
    const find = (q) => `find/items?${query({ warehouseId: point.warehouseId, date: localDay(), accountId: S.party?.id, for: "sale", ...q })}`, level = () => S.party?.level ?? type.levelId;
    const priceOf = (l) => l.unit.prices[level()] ?? l.unit.price, unitName = (l) => l.unit.name;
    const beep = () => { try { const a = new AudioContext(), o = a.createOscillator(); o.frequency.value = 220; o.connect(a.destination); o.start(); o.stop(a.currentTime + 0.25); setTimeout(() => a.close(), 500); } catch { /* no sound */ } };

    // ---- what the basket comes to
    const offOf = (l) => mul(l.off, l.done + l.qty, l.sold) - mul(l.off, l.done, l.sold);
    const worth = (l) => amountOf(l.qty, l.price) - (l.lineId ? offOf(l) : l.disc);
    const rate = (l) => (l.lineId ? l.bp : !B.tax.enabled || type.noTax || S.party?.tax_exempt ? 0 : l.it.tax_bp ?? B.tax.rate);
    function sum() {
      const out_ = S.lines.filter((l) => !l.back), back = S.lines.filter((l) => l.back), rows = (x) => x.map((l) => ({ amount: worth(l), bp: rate(l) })), gross = out_.reduce((a, l) => a + worth(l), 0), discount = Math.min(gross, !S.disc ? 0 : S.disc.bp ? mul(gross, S.disc.bp, 100000) * 10 : S.disc.v);
      const a = taxOf(rows(out_), discount, B.tax.included), b = taxOf(rows(back), 0, S.back ? S.back.tax_included : B.tax.included); return { out: out_, back, gross, discount, sold: a.total, returned: b.total, tax: a.tax - b.tax, due: a.total - b.total, n: S.lines.reduce((x, l) => x + l.qty + (l.gift || 0), 0) };
    }
    /** The price for this customer and the best offer, until someone types a price or a discount. */
    function price(l) {
      if (l.lineId || l.manual) return; const p = priceOf(l), best = l.back ? null : bestOffer(l.it, l.unit, l.qty, p, level()); l.price = best?.price ?? p; l.disc = best?.disc ?? 0; l.gift = best?.gift ?? 0; l.offerId = best?.o.id ?? null; l.offer = best?.o.name;
    }

    // ---- filling it
    function add(it, { unit, n = 1000, serial } = {}) {
      const u = it.units.find((x) => (unit ? x.name === unit : x.id === it.unitId)) ?? (it.track === "serial" ? it.units.find((x) => x.factor === 1000) : null) ?? it.units[0], back = returning;
      if (it.track === "serial" && !serial) return back ? toast(`${it.name}: أرجعها برقم الفاتورة`, true) : serials(it);
      if (serial && S.lines.some((l) => l.serial === serial)) return toast(`الرقم ${serial} مضاف من قبل`, true);
      let l = !serial && S.lines.find((x) => x.it.id === it.id && x.unit.id === u.id && !!x.back === back && !x.lineId && !x.serial);
      if (l) l.qty += n; else { const { lots, ...rest } = it; S.lines.push((l = { it: rest, unit: u, qty: n, price: 0, disc: 0, gift: 0, back, serial, manual: false })); }
      at = S.lines.indexOf(l); typed = ""; mode = "qty"; last = null; price(l); draw();
    }
    function serials(it) {
      const free = (it.lots ?? []).filter((x) => !S.lines.some((l) => l.serial === x.code)); if (!free.length) return toast(`لا يوجد رقم تسلسلي من «${it.name}» في هذا المستودع`, true);
      const s = select(free.map((x) => ({ id: x.code, name: x.code }))), d = dialog(it.name, field("الرقم التسلسلي", s), async () => add(it, { serial: s.value }), "إضافة"); d.quiet = true;
    }
    const enqueue = (fn) => { chain = chain.then(() => run(null, fn)); return chain; };
    const choose = (it) => (it.variants ? variants().grid(it, find, (x, unit, n) => add(x, { unit, n }), { sales: true, price: true }) : add(it, { serial: it.serial }));
    const press = (x) => enqueue(async () => { const it = (await api(find({ q: x.code }))).find((i) => i.id === x.id); if (!it) throw Error(`«${x.name}» غير موجودة أو موقوفة`); await choose(it); box.focus(); });
    /** Enter: a barcode, a receipt's barcode, «5*code» for a quantity, or the only item found. */
    const enter = () => {
      let text = box.value.trim(), n = 1000; clearTimeout(timer); turn++; if (!text) return; box.value = ""; shown = null;
      const many = text.match(/^([\d٠-٩.]+)\s*[*×xX]\s*(.+)$/); if (many) { try { n = parse(many[1]) || 1000; } catch { /* not a number */ } text = many[2]; } const paper = numberIn(text);
      enqueue(async () => {
        if (paper) return receipt(paper); const r = await api(find({ q: text })), hit = r.length === 1 ? r[0] : r.find((x) => x.unitId || x.serial || x.code === text);
        if (!hit) { beep(); if (!r.length) { drawTiles(); throw Error(`لا توجد مادة: ${text}`); } shown = r; return drawTiles(); }
        drawTiles(); return hit.variants ? choose(hit) : add(hit, { n, serial: hit.serial });
      });
    };
    box.oninput = () => { clearTimeout(timer); const mine = ++turn; timer = setTimeout(() => run(null, async () => { const text = box.value.trim(); if (!text || /^[\d.]+\s*[*×]/.test(text)) { shown = null; return drawTiles(); } const r = await api(find({ q: text })); if (mine !== turn) return; shown = r; drawTiles(); }), 180); };

    // ---- returns
    async function receipt(number) {
      const r = await api(`pos/receipt?number=${number}`); if (S.lines.some((l) => l.back) && S.back?.id !== r.id) throw Error("أنهِ المرتجع الحالي أولًا: كل مرتجع من فاتورة واحدة");
      const boxes = r.lines.map((l) => { const was = S.lines.find((x) => x.lineId === l.lineId && (x.serial ?? "") === l.serial), i = l.track === "serial" ? h("input", { type: "checkbox", checked: !!was }) : h("input", { inputMode: "decimal", value: was ? plain(was.qty) : "", placeholder: "0", size: 6 }); return [l, i]; });
      const all = btn("إرجاع كل المواد", () => { for (const [l, i] of boxes) i.type === "checkbox" ? (i.checked = true) : (i.value = plain(l.left)); });
      const d = dialog(`مرتجع من الفاتورة ${r.number}`, [h("div", { className: "bar" }, h("span", {}, `بتاريخ ${r.date} — ${r.account?.name ?? "زبون نقدي"}`), r.unpaid > 0 && h("b", { className: "bad" }, `بقي عليها عند البيع ${fmt(r.unpaid)}`), all), table([["المادة", (x) => h("span", {}, x[0].name, x[0].serial && h("bdi", { className: "mute" }, ` ${x[0].serial}`))], ["السعر", (x) => fmt(x[0].price), 1], ["يمكن إرجاعه", (x) => `${qty(x[0].left)} ${x[0].unit_name}`, 1], ["المرتجع", (x) => x[1]]], boxes)], async () => {
        const rows = boxes.map(([l, i]) => [l, i.type === "checkbox" ? (i.checked ? 1000 : 0) : parse(i.value)]); for (const [l, n] of rows) if (n > l.left) throw Error(`${l.name}: يمكن إرجاع ${qty(l.left)} فقط`); if (!rows.some(([, n]) => n)) throw Error("حدد كمية مرتجعة واحدة على الأقل");
        S.lines = [...S.lines.filter((l) => !l.back), ...rows.filter(([, n]) => n).map(([l, n]) => ({ it: { id: l.itemId, name: l.name, code: l.code, units: [], tax_bp: l.tax_bp }, unit: { id: l.unitId, name: l.unit_name, prices: {}, price: l.price }, qty: n, price: l.price, disc: 0, gift: 0, back: true, lineId: l.lineId, left: l.left, done: l.done, sold: l.qty, off: l.off, bp: l.tax_bp, serial: l.serial || undefined, manual: true }))];
        S.back = { id: r.id, number: r.number, tax_included: r.tax_included }; if (r.account) S.party = r.account; returning = false; at = S.lines.length - 1; last = null; redraw();
      }, "إضافة إلى السلة"); d.quiet = true; d.classList.add("wide"); (boxes[0]?.[1])?.focus();
    }
    function giveBack() {
      if (returning) { returning = false; return redraw(); }
      const n = h("input", { inputMode: "numeric", className: "bigbox", placeholder: "امسح باركود الإيصال أو اكتب رقم الفاتورة" }), free = !(point.needReceipt && !can("pos_manage"));
      const d = dialog("مرتجع أو استبدال", [field("رقم الفاتورة", n), free && h("p", {}, btn("مرتجع بلا فاتورة: امسح المواد المرتجعة", () => { d.close(); if (S.back) return toast("في السلة مرتجع من فاتورة. أنهه أولًا", true); returning = true; redraw(); })), h("p", { className: "mute" }, "للاستبدال: أضف المرتجع أولًا، ثم المواد الجديدة في السلة نفسها، ويُحسب الفرق وحده.")], async () => { const text = n.value.trim(), v = numberIn(text) ?? Math.round(parse(text) / 1000); if (!v) throw Error("اكتب رقم الفاتورة"); setTimeout(() => run(null, () => receipt(v))); }, "متابعة"); d.quiet = true;
    }

    // ---- changing a line
    const now = () => S.lines[at];
    const lockedPrice = (l) => !can("price") && priceOf(l) > 0;
    function key(c) {
      const l = now(); if (!l) return toast("اختر سطرًا من السلة", true); if (l.serial) return toast("مادة برقم تسلسلي: كميتها واحدة", true); if (l.lineId && mode !== "qty") return toast("سعر المرتجع من الفاتورة الأصلية", true);
      if (mode === "price" && lockedPrice(l)) return toast("ليست لديك صلاحية: تعديل سعر البيع", true); if (mode === "disc" && !can("discount")) return toast("ليست لديك صلاحية: إعطاء خصم أو هدية", true);
      const next = c === "⌫" ? typed.slice(0, -1) : typed + c; let v; try { v = parse(next); } catch { return; } typed = next;
      if (mode === "qty") { if (l.lineId && v > l.left) { typed = ""; return toast(`يمكن إرجاع ${qty(l.left)} فقط`, true); } l.qty = v; } else { l.manual = true; l.offerId = null; l.offer = null; l.gift = 0; if (mode === "price") l.price = v; else l.disc = Math.min(v, amountOf(l.qty, l.price)); }
      price(l); draw();
    }
    function step_(l, by) { if (l.serial) return; const n = l.qty + by; if (n <= 0) return drop(l); if (l.lineId && n > l.left) return toast(`يمكن إرجاع ${qty(l.left)} فقط`, true); l.qty = n; typed = ""; at = S.lines.indexOf(l); price(l); draw(); }
    function drop(l) { S.lines.splice(S.lines.indexOf(l), 1); if (!S.lines.some((x) => x.lineId)) S.back = null; at = Math.min(at, S.lines.length - 1); typed = ""; draw(); }
    function discount() {
      if (!can("discount")) return toast("ليست لديك صلاحية: إعطاء خصم أو هدية", true); const v = h("input", { inputMode: "decimal", className: "bigbox", value: S.disc && !S.disc.bp ? plain(S.disc.v) : "" }), p = h("input", { inputMode: "decimal", className: "bigbox", value: S.disc?.bp ? String(S.disc.bp / 100) : "" }), g = sum().gross; v.oninput = () => { p.value = ""; }; p.oninput = () => { v.value = ""; };
      const d = dialog("خصم على الفاتورة", [h("p", {}, "المجموع ", h("b", {}, fmt(g))), h("div", { className: "pquick" }, [5, 10, 15, 20, 25, 50].map((x) => btn(`${x}%`, () => { p.value = String(x); v.value = ""; }))), field("نسبة %", p), field("أو مبلغ", v)], async () => { const bp = parse(p.value, 2), m = parse(v.value); if (bp > 10000 || m > g) throw Error("الخصم أكبر من المجموع"); S.disc = bp ? { bp } : m ? { v: m } : null; draw(); }, "تطبيق"); d.quiet = true; (S.disc?.v ? v : p).focus();
    }

    // ---- aside and back again
    function hold() {
      if (!S.lines.length) return toast("السلة فارغة", true); const name = h("input", { placeholder: "اسم الزبون أو أي علامة", value: S.party?.name ?? "" });
      const d = dialog("تعليق الفاتورة", field("العلامة", name), async () => { store.set(heldKey, [...store.get(heldKey, []), { at: Date.now(), name: name.value.trim(), total: sum().due, n: S.lines.length, S }]); fresh(); toast("عُلّقت الفاتورة. تجدها في «استرجاع»"); }, "تعليق"); d.quiet = true;
    }
    function recall() {
      const list = store.get(heldKey, []); if (!list.length) return toast("لا توجد فواتير معلّقة", true);
      const take = (x) => { const rest = list.filter((y) => y !== x); if (S.lines.length) rest.push({ at: Date.now(), name: S.party?.name ?? "", total: sum().due, n: S.lines.length, S }); store.set(heldKey, rest); S = x.S; at = S.lines.length - 1; last = null; d.close(); redraw(); };
      const d = dialog("الفواتير المعلّقة", table([["الوقت", (x) => clock(x.at)], ["العلامة", (x) => x.name || "—"], ["المواد", (x) => String(x.n), 1], ["المبلغ", (x) => fmt(x.total), 1], ["", (x) => h("span", { className: "bar" }, btn("استرجاع", () => take(x), "go"), btn("حذف", () => { if (!confirm("هل تريد حذف هذه الفاتورة المعلّقة؟")) return; store.set(heldKey, list.filter((y) => y !== x)); d.close(); redraw(); }))]], list), async () => {}, "تم"); d.quiet = true;
    }
    const fresh = () => { S = blank(); at = -1; typed = ""; mode = "qty"; returning = false; shown = null; box.value = ""; redraw(); };
    const clear = () => { if (S.lines.length && !confirm("هل تريد إفراغ السلة؟")) return; last = null; fresh(); };

    // ---- the money
    function pay() {
      const T = sum(); if (!S.lines.length) return toast("السلة فارغة", true); if (S.lines.some((l) => !l.qty)) return toast("في السلة سطر بلا كمية", true); if (T.out.some((l) => worth(l) < 0)) return toast("الخصم أكبر من مبلغ السطر", true); if ((T.out.length && !T.sold) || (T.back.length && !T.returned)) return toast("مبلغ الفاتورة صفر", true);
      if (!T.due) return run(t.save, () => save(T, { cash: 0, card: 0, credit: 0, given: 0 }));
      const gave = T.due < 0, due = Math.abs(T.due), big = (v = "") => h("input", { inputMode: "decimal", className: "bigbox", value: v, oninput: () => count() }), cash = big(), card = big(), credit = big(), rest = h("div", { className: "pchange" });
      let into = cash; for (const i of [cash, card, credit]) i.onfocus = () => { into = i; };
      const read = () => { const c = parse(card.value), r = parse(credit.value), left = due - c - r; if (left < 0) throw Error("المبلغ أكبر من المطلوب"); const g = cash.value.trim() ? parse(cash.value) : left; if (g < left) throw Error(`بقي ${fmt(left - g)}`); if (gave && g > left) throw Error("المبلغ أكبر من المطلوب"); return { c, r, left, g }; };
      const count = () => { try { const x = read(); cash.placeholder = fmt(x.left); fill(rest, x.g > x.left ? ["الباقي للزبون ", h("b", {}, fmt(x.g - x.left))] : !gave && h("span", { className: "mute" }, "لا باقي")); rest.className = "pchange"; } catch (e) { rest.textContent = e.message; rest.className = "pchange bad"; } };
      const whole = (i) => { cash.value = card.value = credit.value = ""; if (i !== cash) i.value = plain(due); count(); }, notes = gave ? [] : [...new Set([...[10, 20, 50, 100, 200].map((n) => Math.ceil(due / (n * 1000)) * n * 1000)])].filter((v) => v > due).slice(0, 4);
      const pad = h("div", { className: "ppad" }, ["7", "8", "9", "4", "5", "6", "1", "2", "3", ".", "0", "⌫"].map((c) => btn(c, () => { into.value = c === "⌫" ? into.value.slice(0, -1) : into.value + c; count(); into.focus(); })));
      const d = dialog(gave ? "إرجاع المبلغ إلى الزبون" : "الدفع", h("div", { className: "ppay" }, h("div", {}, h("div", { className: "pdue" }, gave ? "يُدفع للزبون" : "المطلوب", h("b", {}, fmt(due))), h("div", { className: "pquick" }, btn("نقدًا بالكامل", () => { whole(cash); cash.focus(); }), point.cardId && btn("بطاقة بالكامل", () => { whole(card); card.focus(); }), S.party && btn("على الحساب", () => { whole(credit); credit.focus(); })),
        field(gave ? "نقدًا" : "المستلم نقدًا", cash), notes.length > 0 && h("div", { className: "pquick" }, notes.map((v) => btn(fmt(v, 0), () => { cash.value = plain(v); count(); cash.focus(); }))), point.cardId && field("بطاقة", card), S.party ? field(gave ? `إلى حساب ${S.party.name}` : `على حساب ${S.party.name}`, credit) : !gave && h("p", { className: "mute" }, "للبيع على الحساب اختر الزبون في أعلى الشاشة."), rest), pad), async () => {
        const x = read(), sign = gave ? -1 : 1; await save(T, { cash: sign * x.left, card: sign * x.c, credit: sign * x.r, given: gave ? 0 : x.g });
      }, gave ? "إتمام المرتجع" : "إتمام البيع"); d.quiet = true; d.classList.add("wide"); count(); cash.focus();
    }
    async function save(T, m) {
      const line = (l) => ({ itemId: l.it.id, unitId: l.unit.id, qty: l.qty, price: l.price, discount: l.disc, gift: l.gift || 0, offerId: l.offerId ?? null, ...(l.serial && { serials: [l.serial] }) }), date = localDay(), at_ = Date.now();
      const data = { clientKey: S.key, shiftId: shift.id, date, accountId: S.party?.id ?? null, lines: T.out.map(line), backs: T.back.map((l) => (l.lineId ? { lineId: l.lineId, qty: l.qty, serial: l.serial ?? "" } : line(l))), returnOf: S.back?.id ?? null, discount: T.discount, taxIncluded: B.tax.included, ...m };
      const show = (l) => ({ code: l.it.code, name: l.serial ? `${l.it.name} (${l.serial})` : l.it.name, unit_name: unitName(l), qty: l.qty, gift: l.gift || 0, price: l.price, discount: l.lineId ? offOf(l) : l.disc, amount: worth(l) });
      const d = { number: null, back: null, date, at: at_, user: B.user.name, point: point.name, party: S.party?.name ?? null, lines: T.out.map(show), backs: T.back.map(show), discount: T.discount, tax: T.tax, sold: T.sold, returned: T.returned, total: T.due, ...m }, moved = (l, sign) => ({ item: l.it.id, warehouse: point.warehouseId, qty: sign * mul(l.qty + (l.gift || 0), l.unit.factor ?? 1000, 1000) });
      const r = await api("pos/sale", data, () => ({ kind: "sale", title: "نقطة البيع", number: "مؤقت", date, party: S.party?.name ?? null, account_id: S.party?.id, total: T.due, lines: d.lines, slip: { ...d, number: T.out.length ? "مؤقت" : null, back: T.back.length ? "مؤقت" : null }, cart: S, point: point.id, moves: [...T.out.map((l) => moved(l, -1)), ...T.back.map((l) => moved(l, 1))], owed: S.party && m.credit ? { [S.party.id]: m.credit } : {} }));
      if (r.queued) { d.number = T.out.length ? "مؤقت" : null; d.back = T.back.length ? "مؤقت" : null; toast(KEPT); } else { d.number = r.backId === r.id ? null : r.number; d.back = r.backNumber; if (r.warnings?.length) toast(r.warnings.join("\n")); }
      last = { d, sale: r.sale }; fresh(); if (point.auto) print(() => slip(d), point.copies);
    }

    // ---- the rest of a shift
    const move = () => {
      const kind = select([{ id: "out", name: "سحب من الصندوق" }, { id: "in", name: "إيداع في الصندوق" }], "out"), amount = h("input", { inputMode: "decimal", className: "bigbox" }), memo = h("input", { maxLength: 200 }), key = uuid(), box_ = h("div"); let who;
      const draw_ = () => { const wide = kind.value === "in" ? can("receipt") : can("payment"); who = wide ? accountBox({ placeholder: "الحساب أو الزبون" }) : (() => { const s = select(point.outAccounts, point.outAccounts[0]?.id, point.outAccounts.length ? undefined : "لا توجد حسابات محددة لهذه النقطة"); return { el: s, get id() { return Number(s.value) || null; } }; })(); fill(box_, field("الحساب", who.el), wide && point.outAccounts.length > 0 && h("div", { className: "pquick" }, point.outAccounts.map((a) => btn(a.name, () => { chosen = a; who.input.value = a.name; })))); }; let chosen = null; kind.onchange = () => { chosen = null; draw_(); }; draw_();
      const d = dialog("سحب وإيداع نقدي", [field("النوع", kind), field("المبلغ", amount), box_, field("البيان", memo), h("p", { className: "mute" }, "يُكتب سند دفع أو سند قبض عادي على صندوق نقطة البيع.")], async () => { const id = (chosen && who.input?.value === chosen.name ? chosen.id : who.id); if (!id) throw Error("اختر الحساب"); const r = await api("pos/move", { clientKey: key, shiftId: shift.id, kind: kind.value, accountId: id, amount: parse(amount.value), memo: memo.value }); toast(`حُفظ ${kind.value === "in" ? "سند القبض" : "سند الدفع"} رقم ${r.number}`); }); d.quiet = true; amount.focus();
    };
    async function close() {
      if (S.lines.length) throw Error("السلة ليست فارغة. أتمم البيع أو علّقه أو أفرغها أولًا"); await net.go(); const mine = net.mine.filter((e) => e.path === "pos/sale"); if (mine.length) throw Error(`${mine.length} من فواتير نقطة البيع لم تصل إلى الخادم. افتح «بانتظار الإرسال» قبل إغلاق الوردية`);
      if (store.get(heldKey, []).length && !confirm("توجد فواتير معلّقة. هل تريد إغلاق الوردية وإبقاءها معلّقة؟")) return;
      const s = await api(`pos/shift?id=${shift.id}`), counted = h("input", { inputMode: "decimal", className: "bigbox" }), over = h("input", { inputMode: "decimal", className: "bigbox" }), note = h("input", { maxLength: 250 }), diff = h("div", { className: "pchange" }), T = s.totals; let touched = false;
      const count = () => { try { const c = parse(counted.value); if (point.mainId && !touched) over.value = c > s.float ? plain(c - s.float) : "0"; if (!T || !counted.value.trim()) return fill(diff); const v = c - T.expected; fill(diff, v ? [v < 0 ? "عجز " : "زيادة ", h("b", {}, fmt(Math.abs(v)))] : "مطابق"); diff.className = `pchange ${v < 0 ? "bad" : ""}`; } catch { diff.textContent = "رقم غير صحيح"; } };
      const coins = NOTES.map((n) => [n, h("input", { inputMode: "numeric", size: 4, placeholder: "0", oninput: () => { counted.value = plain(coins.reduce((a, [v, i]) => a + v * 1000 * (Math.max(0, Math.round(Number(i.value))) || 0), 0)); count(); } })]); counted.oninput = count; over.oninput = () => { touched = true; };
      const d = dialog(`إغلاق الوردية ${s.number} — ${s.point}`, h("div", { className: "ppay" }, h("div", {}, T ? h("div", { className: "fbox" }, rowsOf([["أول الوردية", out(fmt(s.float))], ["صافي المبيعات", out(fmt(T.net))], ["بطاقة", out(fmt(T.card))], ["على الحساب", out(fmt(T.sales.credit - T.backs.credit))], ["إيداع − سحب", out(fmt(T.in - T.out))], ["المتوقع نقدًا", out(fmt(T.expected), "net")]])) : h("p", { className: "mute" }, "عُدّ النقد واكتبه. يظهر الفرق بعد الإغلاق."), field("النقد المعدود", counted), diff, point.mainId && field(`يُورَّد إلى ${point.main?.name ?? "الصندوق الرئيسي"}`, over), field("ملاحظة", note)),
        h("div", { className: "pcoins" }, h("strong", {}, "عدّ الفئات"), coins.map(([n, i]) => h("label", {}, h("span", {}, String(n)), i)))), async () => {
        if (!counted.value.trim()) throw Error("اكتب النقد المعدود"); if (!confirm("بعد الإغلاق لا تُضاف فواتير إلى هذه الوردية. هل تريد المتابعة؟")) throw Error("لم تُغلق الوردية");
        const z = await api("pos/close", { shiftId: shift.id, counted: parse(counted.value), handover: point.mainId ? parse(over.value) : 0, note: note.value }); store.set(cartKey, null); await t.refresh(); shiftPage(z.id); print(() => reportSlip(z));
      }, "إغلاق الوردية"); d.quiet = true; d.classList.add("wide"); counted.focus();
    }
    const device = () => {
      const ask = (e) => { if (typeof e.data !== "string" || !e.data.startsWith("printers:")) return; host.removeEventListener("message", ask); const s = select(JSON.parse(e.data.slice(9)).map((n) => ({ id: n, name: n })), printer(), "اسأل في كل مرة"); const d = dialog("طابعة الإيصالات على هذا الجهاز", [field("الطابعة", s), h("p", { className: "mute" }, "عند اختيار طابعة يخرج الإيصال مباشرة بلا نافذة طباعة.")], async () => store.set("printer", s.value)); d.quiet = true; }; host.addEventListener("message", ask); host.postMessage("printers");
    };

    // ---- drawing
    function draw() {
      store.set(cartKey, S.lines.length ? S : null); const T = sum();
      fill(cart, S.lines.length ? S.lines.map((l, i) => h("div", { className: `pline${i === at ? " on" : ""}${l.back ? " back" : ""}`, onclick: () => { at = i; typed = ""; draw(); } }, h("div", { className: "pname" }, l.back && h("b", { className: "bad" }, "مرتجع "), l.it.name, l.serial && h("bdi", { className: "mute" }, ` ${l.serial}`), l.offer && h("span", { className: "tag" }, l.offer), l.gift > 0 && h("small", {}, ` + ${qty(l.gift)} هدية`), !l.back && l.it.stock !== undefined && l.it.stock < mul(l.qty, l.unit.factor, 1000) && h("small", { className: "bad" }, ` الرصيد ${qty(l.it.stock)}`)),
        h("div", { className: "pqty" }, btn("−", (e) => { e.stopPropagation(); step_(l, -1000); }), h("b", { className: i === at && mode === "qty" ? "edit" : "" }, qty(l.qty)), btn("+", (e) => { e.stopPropagation(); step_(l, 1000); })),
        l.it.units.length > 1 && !l.lineId && !l.serial ? h("select", { ariaLabel: "الوحدة", onclick: (e) => e.stopPropagation(), onchange() { l.unit = l.it.units.find((u) => u.id == this.value); l.manual = false; price(l); draw(); } }, l.it.units.map((u) => h("option", { value: u.id, selected: u.id === l.unit.id }, u.name))) : h("span", { className: "punit" }, unitName(l)),
        h("span", { className: `pprice${i === at && mode === "price" ? " edit" : ""}` }, fmt(l.price), l.disc > 0 && h("small", { className: i === at && mode === "disc" ? "edit" : "" }, ` ${less(l.disc)}`)), h("b", { className: "pamount" }, l.back ? less(worth(l)) : fmt(worth(l))), h("button", { type: "button", className: "x", ariaLabel: `حذف ${l.it.name}`, onclick: (e) => { e.stopPropagation(); drop(l); } }, "×")))
        : last ? h("div", { className: "plast" }, h("p", {}, last.d.number === "مؤقت" || last.d.back === "مؤقت" ? "حُفظت على هذا الجهاز" : `تمت العملية ${last.d.number ?? last.d.back}`), last.d.given > last.d.cash && last.d.cash > 0 ? [h("p", {}, "الباقي للزبون"), h("strong", {}, fmt(last.d.given - last.d.cash))] : last.d.total < 0 ? [h("p", {}, "دُفع للزبون"), h("strong", {}, fmt(-last.d.total))] : h("strong", {}, fmt(last.d.total)), btn("طباعة الإيصال", () => print(() => slip(last.d)))) : h("p", { className: "pempty" }, "امسح الباركود أو اضغط على مادة"));
      cart.querySelector(".pline.on")?.scrollIntoView({ block: "nearest" });
      fill(sums, h("div", {}, `${S.lines.length} مادة · ${qty(T.n)} قطعة`), T.discount > 0 && h("div", {}, "الخصم ", h("b", {}, fmt(T.discount)), S.disc?.bp ? ` (${S.disc.bp / 100}%)` : ""), T.back.length > 0 && T.out.length > 0 && h("div", {}, "المرتجع ", h("b", { className: "bad" }, fmt(T.returned))), T.tax !== 0 && h("div", {}, "الضريبة ", h("b", {}, fmt(T.tax))), h("div", { className: `ptotal${T.due < 0 ? " bad" : ""}` }, h("span", {}, T.due < 0 ? "للزبون" : "الصافي"), h("b", {}, fmt(Math.abs(T.due)))));
      fill(t.save, T.due < 0 ? "إرجاع المبلغ (F9)" : "دفع (F9)"); for (const [m, b] of modes) b.ariaPressed = String(m === mode); for (const b of page.querySelectorAll(".needcart")) b.disabled = !S.lines.length;
      const n = store.get(heldKey, []).length; recallB.textContent = `استرجاع${n ? ` (${n})` : ""} F6`;
    }
    function drawTiles() {
      const groups = [...P.groups.map((g, i) => [i, g.name, g.color]), [-1, "الأكثر مبيعًا", "#0f3d8c"]]; fill(tabs, groups.map(([i, n, c]) => h("button", { type: "button", ariaPressed: String(!shown && i === group), style: `--c:${c}`, onclick: () => { group = i; shown = null; box.value = ""; drawTiles(); box.focus(); } }, n)));
      const list = shown ?? (group < 0 ? P.top : P.groups[group].items), color = shown || group < 0 ? "#0f3d8c" : P.groups[group].color;
      fill(tiles, list.length ? list.map((x) => { const u = x.units?.[0], pic = h("span", { className: "ppic" }); if (x.pic) picture(x, pic); return h("button", { type: "button", className: x.pic ? "ptile pic" : "ptile", style: `--c:${color}`, onclick: () => (shown ? enqueue(async () => { box.value = ""; shown = null; drawTiles(); await choose(x); box.focus(); }) : press(x)) }, x.pic > 0 && pic, h("span", { className: "tname" }, x.name), h("span", { className: "tfoot" }, h("b", {}, fmt(u ? priceOf({ unit: u }) : x.price)), x.variants > 0 && h("small", {}, `${x.variants} لون ومقاس`), x.stock !== undefined && h("small", { className: x.stock <= 0 ? "bad" : "" }, `رصيد ${qty(x.stock)}`))); }) : h("p", { className: "pempty" }, shown ? "لا توجد نتائج" : "لا توجد مواد في هذه المجموعة"));
    }
    const picture = async (x, el) => { const id = `${x.id}-${x.pic}`; try { if (!pics.has(id)) pics.set(id, api(`pos/picture?id=${x.id}&at=${x.pic}`)); const { data } = await pics.get(id); if (data) el.append(h("img", { src: data, alt: "" })); } catch { pics.delete(id); } };
    const who = h("div", { className: "pwho" });
    function drawWho() {
      const c = accountBox({ kind: "customer", value: S.party, placeholder: "زبون نقدي", onpick: (a) => { S.party = a; if (!S.disc || S.disc.card) S.disc = a?.discount_bp ? { bp: a.discount_bp, card: true } : null; if (a?.alert_msg) toast(`${a.name}: ${a.alert_msg}`, true); for (const l of S.lines) price(l); draw(); } }); fill(who, field("الزبون", c.el));
    }
    const line = () => { if (!page.isConnected) return; fill(state, h("i", { className: net.down ? "dot off" : "dot" }), net.down ? "دون اتصال: البيع مستمر ويُرسل لاحقًا" : "متصل", net.mine.length > 0 && ` · بانتظار الإرسال ${net.mine.length}`); };
    const redraw = () => { drawWho(); draw(); drawTiles(); returnB.ariaPressed = String(returning); returnB.textContent = returning ? "إنهاء المرتجع F8" : "مرتجع / استبدال F8"; page.firstElementChild.classList.toggle("returning", returning); box.focus(); };
    const modes = [["qty", "الكمية"], ["price", "السعر"], ["disc", "حسم"]].map(([m, n]) => [m, btn(n, () => { mode = m; typed = ""; draw(); })]), recallB = btn("استرجاع", recall), returnB = btn("مرتجع", giveBack);
    t.save = btn("دفع (F9)", pay, "go ppaybtn needcart"); const full = () => { const p = page.firstElementChild; p.classList.toggle("full"); store.set("full", p.classList.contains("full")); box.focus(); };
    const more = h("details", { className: "pmore" }, h("summary", {}, "الوردية ▾"), h("div", { className: "drop", onclick: () => { more.open = false; } }, btn("سحب وإيداع نقدي", move), btn("تقرير الوردية (X)", () => shiftPage(shift.id)), btn("إيصالات الوردية", () => shiftPage(shift.id, 1)), host && btn("طابعة الإيصالات", device), btn("ملء الشاشة أو الخروج منه", full), can("settings") && btn("إعدادات نقطة البيع", points_), can("settings") && btn("أزرار المواد", groupsPage), h("hr"), btn("إغلاق الوردية (Z)", () => run(null, close))));
    fill(page, h("div", { className: `pos${store.get("full") ? " full" : ""}` },
      h("div", { className: "ptopbar" }, h("strong", {}, point.name), pick, h("span", {}, `وردية ${shift.number} · ${shift.user ?? ""}`), who, state, more, btn("خروج", () => closeTab(t), "out")),
      h("div", { className: "pleft" }, cart, sums, h("div", { className: "pkeys" }, h("div", { className: "ppad" }, ["7", "8", "9", "4", "5", "6", "1", "2", "3", ".", "0", "⌫"].map((c) => btn(c, () => { key(c); box.focus(); }))), h("div", { className: "pmodes" }, modes.map(([, b]) => b), btn("حذف السطر", () => { if (now()) drop(now()); })),
        h("div", { className: "pacts" }, btn("خصم الفاتورة F7", discount, "needcart"), btn("تعليق F4", hold, "needcart"), recallB, can("pos_return") && returnB, btn("إفراغ السلة", clear, "needcart"))), t.save),
      h("div", { className: "pright" }, h("div", { className: "pscan" }, small("find"), box), h("p", { className: "pback" }, "وضع المرتجع: كل مادة تمسحها الآن تُضاف مرتجعة. اضغط F8 للعودة إلى البيع."), tabs, tiles)));
    line(); redraw(); document.addEventListener("line", line);

    /** The barcode box hears everything typed while this window is in front. */
    const onkey = (e) => {
      if (!t.win.classList.contains("on") || document.querySelector("dialog[open]") || e.ctrlKey || e.altKey || e.metaKey) return; const el = document.activeElement, free = el === box ? !box.value : !/^(INPUT|SELECT|TEXTAREA)$/.test(el?.tagName ?? ""), act = { F2: () => { box.focus(); box.select(); }, F4: hold, F6: recall, F7: discount, F8: () => can("pos_return") && giveBack() }[e.key];
      if (act) { e.preventDefault(); return act(); } if (e.key === "Enter" && el === box) { e.preventDefault(); return enter(); } if (e.key === "Escape" && el === box) { box.value = ""; shown = null; turn++; return drawTiles(); }
      if (free && now() && ["ArrowUp", "ArrowDown", "Delete", "+", "-"].includes(e.key)) { e.preventDefault(); if (e.key === "Delete") return drop(now()); if (e.key === "+" || e.key === "-") return step_(now(), e.key === "+" ? 1000 : -1000); at = Math.max(0, Math.min(S.lines.length - 1, at + (e.key === "ArrowDown" ? 1 : -1))); typed = ""; return draw(); }
      if (free && el !== box && e.key.length === 1 && e.key !== " ") box.focus();
    };
    addEventListener("keydown", onkey); const gone = new MutationObserver(() => { if (!page.isConnected) stop(); }); gone.observe(document.getElementById("pages"), { childList: true });
    function stop() { removeEventListener("keydown", onkey); document.removeEventListener("line", line); gone.disconnect(); clearTimeout(timer); }
    return stop;
  }
  /** A sale the server refused goes back into the basket; one already there is put aside. */
  const restore = (e) => run(null, async () => {
    const id = e.doc.point, now = store.get(`cart.${id}`); if (now?.lines?.length) store.set(`held.${id}`, [...store.get(`held.${id}`, []), { at: Date.now(), name: now.party?.name ?? "", total: 0, n: now.lines.length, S: now }]);
    store.set(`cart.${id}`, { ...e.doc.cart, key: uuid() }); store.set("point", id); await net.drop(e.key); sale();
  });

  // ---------- shifts ----------
  const shiftList = () => open("ورديات نقاط البيع", async (page, t) => {
    const P = await api("pos"), when = period(`${localDay().slice(0, 8)}01`), point = select(P.points, null, "كل النقاط"), body = h("div");
    const go = async () => { const r = await api(`pos/shifts?${query({ ...when.values(), pointId: point.value })}`), done = r.filter((x) => x.totals), sum = (f) => done.reduce((a, x) => a + f(x), 0);
      fill(body, table([["الوردية", (x) => btn(`${x.point} / ${x.number}`, () => shiftPage(x.id), "link")], ["الكاشير", (x) => x.user ?? ""], ["فُتحت", (x) => clock(x.opened)], ["أُغلقت", (x) => (x.closed ? clock(x.closed) : h("b", { className: "yes" }, "مفتوحة"))], ["الفواتير", (x) => (x.totals ? String(x.totals.sales.n) : ""), 1], ["المبيعات", (x) => (x.totals ? fmt(x.totals.sales.total) : ""), 1], ["المرتجعات", (x) => (x.totals ? fmt(x.totals.backs.total) : ""), 1], ["الصافي", (x) => (x.totals ? fmt(x.totals.net) : ""), 1], ["بطاقة", (x) => (x.totals ? fmt(x.totals.card) : ""), 1], ["الفرق", (x) => (x.closed ? h("span", { className: x.counted < x.totals.expected ? "bad" : "" }, fmt(x.counted - x.totals.expected)) : ""), 1]], r,
        { foot: ["المجموع", "", "", "", "", sum((x) => x.totals.sales.total), sum((x) => x.totals.backs.total), sum((x) => x.totals.net), sum((x) => x.totals.card), sum((x) => (x.closed ? x.counted - x.totals.expected : 0))], empty: "لا توجد ورديات في هذه الفترة" })); };
    fill(page, h("div", { className: "bar" }, h("h2", {}, t.title), when.els, P.points.length > 1 && field("نقطة البيع", point), action("عرض", go), can("pos") && btn("فتح نقطة البيع", sale, "go")), body); await go();
  }, "posshifts");
  const shiftPage = (id, tab = 0) => open("وردية", async (page, t) => {
    const s = await api(`pos/shift?id=${id}`); t.title = `وردية ${s.number} — ${s.point}`; k.drawTabs(); const T = s.totals;
    if (s.blind) return fill(page, h("div", { className: "bar" }, h("h2", {}, t.title)), h("p", { className: "mute" }, "تظهر أرقام الوردية بعد إغلاقها."));
    t.print = () => print(() => reportSlip(s)); const see = (r) => (can(r.kind === "sale" ? "view_sale" : "view_sale_return") ? btn(String(r.number), () => views.invoice(r.id), "link") : String(r.number));
    fill(page, h("div", { className: "bar" }, h("h2", {}, t.title), btn("طباعة التقرير", t.print), btn("تحديث", () => t.refresh()), s.journalId && can("view_journal") && btn("السند", () => views.voucher(s.journalId))), k.tabbed([
      ["الملخص", h("div", { className: "grid3" }, h("div", { className: "fbox" }, rowsOf([["الكاشير", out(s.user ?? "")], ["فُتحت", out(clock(s.opened))], ["أُغلقت", out(s.closed ? clock(s.closed) : "مفتوحة")], ["عدد الفواتير", out(String(T.sales.n))], ["المبيعات", out(fmt(T.sales.total))], ["المرتجعات", out(fmt(T.backs.total))], ["الخصومات", out(fmt(T.sales.discount))], ["صافي المبيعات", out(fmt(T.net), "net")]])), h("div", { className: "fbox" }, rowsOf([["نقدًا", out(fmt(T.sales.cash - T.backs.cash))], ["بطاقة", out(fmt(T.card))], ["على الحساب", out(fmt(T.sales.credit - T.backs.credit))]])),
        h("div", { className: "fbox" }, rowsOf([["أول الوردية", out(fmt(s.float))], ["إيداع", out(fmt(T.in))], ["سحب", out(fmt(T.out))], ["المتوقع نقدًا", out(fmt(T.expected), "net")], s.closed && ["المعدود", out(fmt(s.counted))], s.closed && ["الفرق", out(fmt(s.counted - T.expected), s.counted < T.expected ? "bad" : "")], s.closed && ["وُرّد", out(fmt(s.handover))], s.note && ["ملاحظة", out(s.note)]])))],
      ["الإيصالات", table([["الوقت", (r) => clock(r.at)], ["المستند", (r) => (r.kind === "sale" ? "مبيع" : "مرتجع")], ["الرقم", see], ["الزبون", (r) => r.party ?? "نقدي"], ["الإجمالي", (r) => fmt(r.total), 1], ["نقدًا", (r) => fmt(r.paid - r.card), 1], ["بطاقة", (r) => fmt(r.card), 1], ["على الحساب", (r) => fmt(r.total - r.paid), 1], ["", (r) => btn("طباعة الإيصال", () => again(r.sale), "link")]], [...s.docs].reverse(), { cls: (r) => (r.void ? "void" : "") })],
      ["المواد", table([["رمز المادة", "code"], ["اسم المادة", "name"], ["الوحدة", "unit_name"], ["المبيع", (r) => qty(r.sold), 1], ["المرتجع", (r) => (r.back ? qty(r.back) : ""), 1], ["الصافي", (r) => fmt(r.amount), 1]], s.items)],
      ["سحب وإيداع", table([["الوقت", (r) => clock(r.at)], ["النوع", (r) => (r.kind === "in" ? "إيداع" : "سحب")], ["السند", (r) => (can(`view_${r.voucher}`) ? btn(String(r.number), () => views.voucher(r.id), "link") : String(r.number))], ["الحساب", "account"], ["البيان", "memo"], ["المبلغ", (r) => fmt(r.amount), 1]], s.moves, { cls: (r) => (r.void ? "void" : "") })],
    ], false, tab));
  }, `posshift${id}`);

  // ---------- setting it up ----------
  const points_ = () => open("إعدادات نقطة البيع", async (page, t) => {
    const P = await api("pos"), again_ = async () => { await t.refresh(); await k.refreshPos?.(); };
    fill(page, h("div", { className: "bar" }, h("h2", {}, t.title), btn("نقطة بيع جديدة", () => pointCard(null, P, again_), "go"), btn("أزرار المواد", groupsPage)), table([["الاسم", (x) => btn(x.name, () => pointCard(x, P, again_), "link")], ["المستودع", (x) => boot().warehouses.find((w) => w.id === x.warehouseId)?.name], ["الصندوق", (x) => x.cash?.name], ["حساب البطاقات", (x) => x.card?.name ?? "—"], ["الوردية", (x) => (x.shift ? `مفتوحة: ${x.shift.user}` : "لا توجد")], ["الحالة", (x) => (x.active ? "فعّالة" : "موقوفة")]], P.points, { empty: "لا توجد نقاط بيع. أضف أول نقطة." }));
  }, "pospoints");
  async function pointCard(x, P, done) {
    await run(null, async () => {
      P ??= await api("pos"); const B = boot(), name = h("input", { value: x?.name ?? (P.points.length ? "" : "نقطة البيع"), required: true }), acc = (v, placeholder) => accountBox({ value: v, placeholder }), wh = select(B.warehouses, x?.warehouseId ?? B.warehouses[0]?.id), br = select(B.branches, x?.branchId, "بلا فرع محدد");
      const cash = acc(x ? x.cash : B.accounts.cash, "اختر الصندوق"), card = acc(x ? x.card : B.accounts.bank, "بلا بطاقات"), main = acc(x?.main, "بلا توريد"), diff = acc(x?.diff, "حساب «فروقات الصندوق» تلقائيًا"), customer = accountBox({ kind: "customer", value: x?.customer, placeholder: "زبون نقدي" });
      const kind = (k_, v) => select(typesOf(k_), v ?? typesOf(k_)[0]?.id), sold = kind("sale", x?.saleType), back = kind("sale_return", x?.returnType), copies = select([1, 2, 3].map((n) => ({ id: n, name: String(n) })), x?.copies ?? 1), active = check("فعّالة", x?.active ?? true), auto = check("طباعة الإيصال تلقائيًا بعد كل بيع", x?.auto ?? true), need = check("المرتجع برقم الفاتورة فقط", !!x?.needReceipt), blind = check("إخفاء المبلغ المتوقع عن الكاشير عند الإغلاق", !!x?.blind);
      const outs = [...(x?.outAccounts ?? [])], chips = h("div", { className: "vchips" }), more = accountBox({ placeholder: "+ إضافة حساب", clear: true, onpick: (a) => { if (a && !outs.some((o) => o.id === a.id)) outs.push(a); show(); } }), show = () => fill(chips, outs.map((a, i) => h("span", { className: "vchip" }, a.name, h("button", { type: "button", className: "x", ariaLabel: "إزالة", onclick: () => { outs.splice(i, 1); show(); } }, "×"))), more.el); show();
      const users = (P.users ?? []).map((u) => [u.id, check(u.name, !!x?.users?.includes(u.id))]);
      const d = dialog(x ? `نقطة البيع: ${x.name}` : "نقطة بيع جديدة", h("div", { className: "cols2" }, h("div", { className: "opt" }, rowsOf([["الاسم", name], ["المستودع", wh], B.branches.length > 1 && ["الفرع", br], ["صندوق النقطة", cash.el], ["حساب البطاقات", card.el], ["التوريد إلى", main.el], ["فروقات الصندوق", diff.el], ["الزبون المعتاد", customer.el]])),
        h("div", { className: "opt" }, rowsOf([["فاتورة البيع", sold], ["فاتورة المرتجع", back], ["عدد نسخ الإيصال", copies]]), auto.el, need.el, blind.el, active.el, h("fieldset", {}, h("legend", {}, "حسابات يسحب منها الكاشير"), chips), users.length > 0 && h("fieldset", {}, h("legend", {}, "المستخدمون (بلا تحديد = الجميع)"), h("div", { className: "ticks" }, users.map(([, c]) => c.el))))), async () => {
        await api("pos/point", { id: x?.id, name: name.value, warehouseId: Number(wh.value), branchId: Number(br.value) || null, cashId: cash.id, cardId: card.id, mainId: main.id, diffId: diff.id, customerId: customer.id, saleType: Number(sold.value) || null, returnType: Number(back.value) || null, copies: Number(copies.value), auto: auto.on, needReceipt: need.on, blind: blind.on, active: active.on, outs: outs.map((a) => a.id), users: users.filter(([, c]) => c.on).map(([id]) => id) }); await done?.();
      }); d.classList.add("cardform");
    });
  }
  /** The buttons of the sale screen: groups with a colour, and the items in each. */
  const groupsPage = () => open("أزرار المواد في نقطة البيع", async (page, t) => {
    const P = await api("pos"), G = P.groups.map((g) => ({ ...g, items: [...g.items] })); let at = 0; const list = h("div", { className: "ulist" }), pane = h("div", { className: "upane" }); let dirty = false; t.dirty = () => dirty;
    const swap = (a, i, by) => { const j = i + by; if (j >= 0 && j < a.length) [a[i], a[j]] = [a[j], a[i]]; dirty = true; draw(); }, arrows = (a, x) => h("span", {}, btn("▲", () => swap(a, a.indexOf(x), -1), "link"), btn("▼", () => swap(a, a.indexOf(x), 1), "link"));
    const draw = () => {
      const g = G[at]; fill(list, h("div", { className: "ptitle2" }, "المجموعات"), btn("مجموعة جديدة", () => { G.push({ name: `مجموعة ${G.length + 1}`, color: ["#1f5fae", "#b3261e", "#2e7d32", "#8a5a00", "#6a3fa0", "#00707a"][G.length % 6], items: [] }); at = G.length - 1; dirty = true; draw(); }), table([["المجموعة", (x) => btn(x.name, () => { at = G.indexOf(x); draw(); }, "link")], ["المواد", (x) => String(x.items.length), 1], ["", (x) => arrows(G, x)]], G, { cls: (x) => (x === g ? "picked" : ""), empty: "لا توجد مجموعات. تظهر على الشاشة المواد الأكثر مبيعًا." }));
      if (!g) return fill(pane); const name = h("input", { value: g.name, maxLength: 40, oninput: () => { g.name = name.value; dirty = true; } }), color = h("input", { type: "color", value: g.color, oninput: () => { g.color = color.value; dirty = true; } });
      const add = combo(() => "find/items?", (it) => { if (!it) return; if (!g.items.some((x) => x.id === it.id)) g.items.push({ id: it.id, code: it.code, name: it.name, price: it.units[0].price, variants: it.variants }); dirty = true; draw(); pane.querySelector(".combo input").focus(); }, { clear: true, placeholder: "أضف مادة: اسم أو رقم أو باركود" });
      fill(pane, h("div", { className: "bar" }, field("اسم المجموعة", name), h("label", {}, "اللون", color), btn("حذف المجموعة", () => { if (confirm(`هل تريد حذف مجموعة «${g.name}»؟ لا تُحذف المواد نفسها.`)) { G.splice(at, 1); at = 0; dirty = true; draw(); } })), add.el, table([["رمز المادة", "code"], ["اسم المادة", "name"], ["السعر", (x) => fmt(x.price), 1], ["", (x) => h("span", {}, arrows(g.items, x), btn("×", () => { g.items.splice(g.items.indexOf(x), 1); dirty = true; draw(); }, "link"))]], g.items, { empty: "أضف المواد التي تريد أزرارها في هذه المجموعة." }));
    };
    t.save = action("حفظ (F9)", async () => { await api("pos/groups", { groups: G.map((g) => ({ name: g.name, color: g.color, items: g.items.map((x) => x.id) })) }); dirty = false; toast("تم الحفظ"); await k.refreshPos?.(); }, "go");
    fill(page, h("div", { className: "bar" }, h("h2", {}, t.title), t.save), h("div", { className: "users" }, list, pane)); draw();
  }, "posgroups");

  return { sale, shiftList, points: points_, groups: groupsPage, printKept: (e) => print(() => slip(e.doc.slip)), restore };
}
