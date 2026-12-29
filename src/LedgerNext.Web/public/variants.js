import { bars } from "/item.js";

/** «الألوان والمقاسات»: making them for an item with one press, their pictures, barcodes and prices, and choosing among them in a document. */
export function variantPages(k) {
  const { h, fill, field, check, btn, action, run, api, open, closeTab, dialog, table, select, tabbed, small, toast, fmt, qty, plain, parse, can, boot, printPaper, smallPicture, itemCard, drawTabs } = k;
  const KIND = { color: "لون", size: "مقاس", other: "غير ذلك" };
  const swatch = (v) => v.kind !== "size" && v.hex && h("i", { className: "swatch", style: `background:${v.hex}` });
  const label = (values) => values.map((v) => v.name).join(" / ");
  /** A hidden file box behind something to press. */
  const photo = (body, put, over = {}) => { const file = h("input", { type: "file", accept: "image/*", hidden: true, onchange: () => run(null, async () => { if (file.files[0]) { put(await smallPicture(file.files[0], 600)); file.value = ""; } }) }); return h("span", { className: "vphoto" }, h("button", { type: "button", onclick: () => file.click(), ...over }, body), file); };

  // ---------- the colours and sizes themselves ----------
  function define(done) {
    open("تعريف الألوان والمقاسات", async (page, t) => {
      const axes = await api("variants"), again = async () => { await t.refresh(); await done?.(); }, drop = (what, x) => action("حذف", async () => { if (!confirm(`هل تريد حذف «${x.name}»؟`)) return; await api("variants/delete", { what, id: x.id }); await again(); }, "link");
      const valueForm = (a, v) => {
        const name = h("input", { value: v?.name ?? "", required: true }), code = h("input", { value: v?.code ?? "", dir: "ltr", maxLength: 10, placeholder: "تلقائي" }), hex = h("input", { type: "color", value: v?.hex ?? "#888888" });
        dialog(v ? "تعديل" : `${a.name}: قيمة جديدة`, h("div", { className: "grid2" }, field("الاسم", name), field("الرمز المختصر في رقم المادة", code), a.kind === "color" && field("اللون", hex)), async () => { const more = { code: code.value, ...(a.kind === "color" && { hex: hex.value }) }; await api("variants/values", v ? { id: v.id, name: name.value, ...more } : { axisId: a.id, names: [name.value], ...more }); await again(); });
      };
      const many = (a) => { const box = h("textarea", { rows: 6, placeholder: "كل اسم في سطر، أو بفاصلة بينها" }); dialog(`${a.name}: إضافة عدة قيم`, box, async () => { await api("variants/values", { axisId: a.id, names: box.value.split(/[\n,،]+/).map((x) => x.trim()).filter(Boolean) }); await again(); }); };
      const setForm = (a, s) => {
        const name = h("input", { value: s?.name ?? "", required: true }), on = new Set(s?.values ?? []), chips = h("div", { className: "vchips" }, a.values.map((v) => { const b = h("button", { type: "button", className: "vchip", ariaPressed: String(on.has(v.id)), onclick() { if (!on.delete(v.id)) on.add(v.id); b.ariaPressed = String(on.has(v.id)); } }, swatch({ ...v, kind: a.kind }), v.name); return b; }));
        dialog(s ? "تعديل مجموعة" : "مجموعة جاهزة جديدة", [field("اسم المجموعة", name), chips], async () => { await api("variants/set", { id: s?.id, axisId: a.id, name: name.value, values: a.values.filter((v) => on.has(v.id)).map((v) => v.id) }); await again(); });
      };
      const axisForm = (a) => { const name = h("input", { value: a?.name ?? "", required: true }), kind = select(Object.entries(KIND).map(([id, n]) => ({ id, name: n })), a?.kind ?? "other"); dialog(a ? "تعديل خاصية" : "خاصية جديدة", h("div", { className: "grid2" }, field("الاسم، مثل: الخامة أو المقطع", name), !a && field("النوع", kind)), async () => { await api("variants/axis", { id: a?.id, name: name.value, kind: kind.value }); await again(); }); };
      fill(page, h("div", { className: "bar" }, h("h2", {}, "الألوان والمقاسات"), btn("خاصية جديدة", () => axisForm())), tabbed(axes.map((a) => [a.name, h("div", { className: "vdef" },
        h("div", { className: "fbox" }, h("div", { className: "bar" }, h("b", {}, "القيم"), btn("إضافة", () => valueForm(a)), btn("إضافة عدة قيم", () => many(a)), btn("تعديل الاسم", () => axisForm(a), "link"), a.values.length === 0 && drop("axis", a)),
          table([["الاسم", (v) => h("span", { className: "vname" }, swatch({ ...v, kind: a.kind }), v.name)], ["الرمز", "code"], ["مواد تستعمله", (v) => String(v.used || ""), 1], ["", (v) => h("span", {}, btn("تعديل", () => valueForm(a, v), "link"), !v.used && drop("value", v))]], a.values)),
        h("div", { className: "fbox" }, h("div", { className: "bar" }, h("b", {}, "المجموعات الجاهزة"), btn("إضافة", () => setForm(a))),
          table([["المجموعة", "name"], ["فيها", (s) => s.values.map((id) => a.values.find((v) => v.id === id)?.name).filter(Boolean).join("، ")], ["", (s) => h("span", {}, btn("تعديل", () => setForm(a, s), "link"), drop("set", s))]], a.sets, { empty: "لا توجد مجموعات" })))])));
    }, "variant-define");
  }

  // ---------- the variants of one item ----------
  function manage(id, done) {
    open("الألوان والمقاسات", async (page, t) => {
      if (!t.sized) { t.sized = true; t.win.style.width = "min(1120px, 98%)"; }
      const [axes, item] = await Promise.all([api("variants"), api(`item-variants?id=${id}`)]), rows = item.rows, has = rows.length > 0, B = boot();
      const taken = new Set(rows.flatMap((r) => r.values.map((v) => v.id))), using = new Set(rows[0]?.values.map((v) => v.axis)), on = t.keep ?? new Set(taken); t.keep = null; for (const v of taken) on.add(v);
      const picked = (a) => a.values.filter((v) => on.has(v.id)), there = new Set(rows.map((r) => r.values.map((v) => v.id).join()));
      const combos = () => { const lists = axes.map(picked).filter((x) => x.length); if (!lists.length) return []; const fresh = [...on].some((v) => !taken.has(v)); return lists.reduce((all, l) => all.flatMap((c) => l.map((v) => [...c, v.id])), [[]]).filter((c) => !there.has(c.join()) && (!has || !fresh || c.some((v) => !taken.has(v)))); };
      const auto = check("باركود تلقائي لكل واحد", true), pick = h("div", { className: "vpick" });
      const make = action("إضافة", async () => {
        const n = combos().length; if (!n) return toast(has ? "اختر لونًا أو مقاسًا جديدًا لإضافته" : "اختر الألوان والمقاسات أولًا", true);
        if (dirty() && !confirm("في الجدول تعديلات غير محفوظة. هل تريد المتابعة بدونها؟")) return;
        const r = await api("item-variants", { id: item.id, picks: axes.map((a) => ({ axisId: a.id, values: picked(a).map((v) => v.id) })).filter((p) => p.values.length), fresh: has ? [...on].filter((v) => !taken.has(v)) : [], barcodes: auto.on }); toast(`أُضيف ${r.made}`); await t.refresh(); await done?.();
      }, "go vmake");
      const draw = () => {
        const n = combos().length; make.textContent = n ? `إضافة ${n} دفعة واحدة` : "إضافة"; make.disabled = !n;
        fill(pick, axes.filter((a) => !has || using.has(a.id)).map((a) => {
          const seen = new Set(), chip = (v) => { seen.add(v.id); const b = h("button", { type: "button", className: "vchip", ariaPressed: String(on.has(v.id)), title: taken.has(v.id) ? "مضاف" : "", onclick() { if (taken.has(v.id)) return; if (!on.delete(v.id)) on.add(v.id); draw(); } }, swatch({ ...v, kind: a.kind }), v.name); if (taken.has(v.id)) b.classList.add("had"); return b; };
          const group = (name, list) => list.length > 0 && h("div", { className: "vrow" }, h("button", { type: "button", className: "link", title: "اختيار المجموعة كلها أو إلغاؤها", onclick() { const all = list.every((v) => on.has(v.id)); for (const v of list) if (!taken.has(v.id)) { if (all) on.delete(v.id); else on.add(v.id); } draw(); } }, name), h("div", { className: "vchips" }, list.map(chip)));
          const fresh = h("input", { placeholder: `${a.name} جديد`, ariaLabel: `${a.name} جديد`, maxLength: 40 }), tint = a.kind === "color" && h("input", { type: "color", value: "#888888", ariaLabel: "درجة اللون" });
          const add = action("إضافة", async () => { if (!fresh.value.trim()) return; const r = await api("variants/values", { axisId: a.id, names: [fresh.value.trim()], ...(tint && { hex: tint.value }) }); for (const v of r.ids) on.add(v); t.keep = on; await t.refresh(); }, "link"); fresh.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); add.click(); } };
          const sets = a.sets.map((s) => group(s.name, s.values.map((v) => a.values.find((x) => x.id === v)).filter(Boolean)));
          return h("fieldset", { className: "fbox" }, h("legend", {}, `${a.name} (${picked(a).length})`), sets, group(a.sets.length ? "غيرها" : "الكل", a.values.filter((v) => !seen.has(v.id))), h("div", { className: "vrow" }, h("span", {}), h("div", { className: "vnew" }, fresh, tint, add)));
        }));
      };
      draw();

      // ---------- pictures of the colours, and the list ----------
      const tone = axes.find((a) => a.kind === "color" && using.has(a.id)) ?? axes.find((a) => using.has(a.id)), pictures = {}, now = (v) => (v in pictures ? pictures[v] : item.pictures[v]) || null;
      const change = new Map(), edit = (r, key, value) => { const c = change.get(r.id) ?? {}; c[key] = value; change.set(r.id, c); }, dirty = () => change.size > 0 || Object.keys(pictures).length > 0; t.dirty = dirty;
      const strip = h("div", { className: "vstrip" }), thumbs = new Map(), marked = new Set(), all = h("input", { type: "checkbox", ariaLabel: "تحديد الكل" }), marks = [];
      const pictureOf = (r) => { const own = change.get(r.id)?.picture ?? r.picture; if (own) return own; const v = tone && r.values.find((x) => x.axis === tone.id); return (v && now(v.id)) || item.picture; };
      const paint = () => {
        fill(strip, tone && tone.values.filter((v) => taken.has(v.id)).map((v) => { const p = now(v.id); return h("div", { className: "vcolor" }, photo(p ? h("img", { src: p, alt: "" }) : h("span", { className: "vempty", style: v.hex ? `background:${v.hex}` : "" }, h("b", {}, "+ صورة")), (x) => { pictures[v.id] = x; paint(); }, { ariaLabel: `صورة ${v.name}` }), h("span", { className: "vname" }, v.name, p && btn("إزالة", () => { pictures[v.id] = ""; paint(); }, "link"))); }));
        for (const [r, el] of thumbs) { const p = pictureOf(r); fill(el, photo(p ? h("img", { src: p, alt: "" }) : "＋", (x) => { edit(r, "picture", x); paint(); }, { className: "vthumb", ariaLabel: `صورة ${r.name}`, title: "صورة لهذه وحدها" }), (change.get(r.id)?.picture ?? r.picture) && btn("×", () => { edit(r, "picture", ""); paint(); }, "link")); }
      };
      const boxes = new Map(), list = has && table([
        ["", (r) => { const c = h("input", { type: "checkbox", ariaLabel: `تحديد ${r.name}`, onchange() { if (c.checked) marked.add(r); else marked.delete(r); } }); marks.push([r, c]); return c; }], ["الصورة", (r) => { const el = h("span", { className: "vpic" }); thumbs.set(r, el); return el; }],
        ...axes.filter((a) => using.has(a.id)).map((a) => [a.name, (r) => { const v = r.values.find((x) => x.axis === a.id); return v && h("span", { className: "vname" }, swatch(v), v.name); }]), ["الرقم", (r) => h("bdi", {}, btn(r.code, () => itemCard(r.id, () => t.refresh()), "link"))],
        ["الباركود", (r) => h("input", { value: r.barcode ?? "", dir: "ltr", className: "vbar", ariaLabel: `باركود ${r.name}`, oninput() { edit(r, "barcode", this.value); } })], [`السعر / ${rows[0].unit}`, (r) => { const i = h("input", { value: plain(r.price), inputMode: "decimal", className: "num", ariaLabel: `سعر ${r.name}`, oninput() { edit(r, "price", this.value); } }); boxes.set(r, i); return i; }],
        can("quantity") && ["الرصيد", (r) => h("span", { className: r.stock < 0 ? "bad" : "" }, qty(r.stock)), 1], can("quantity") && ["المبيع", (r) => qty(r.sold), 1], ["فعّالة", (r) => h("input", { type: "checkbox", checked: !!r.active, ariaLabel: `${r.name} فعّالة`, onchange() { edit(r, "active", this.checked); } })],
      ], rows, { cls: (r) => (r.active ? "" : "void"), foot: can("quantity") && ["", "", ...[...using].map(() => ""), "المجموع", "", "", qty(rows.reduce((a, r) => a + r.stock, 0)), qty(rows.reduce((a, r) => a + r.sold, 0)), ""] });
      all.onchange = () => { for (const [r, c] of marks) { c.checked = all.checked; if (all.checked) marked.add(r); else marked.delete(r); } }; paint();
      const chosen = () => rows.filter((r) => marked.has(r)), need = () => { const x = chosen(); if (!x.length) throw Error("حدّد من الجدول أولًا"); return x; };
      t.save = has && action("حفظ", async () => {
        if (!dirty()) return toast("لا توجد تعديلات");
        await api("item-variants/save", { id: item.id, pictures, rows: [...change].map(([key, c]) => ({ id: key, ...c, ...("price" in c && { price: c.price.trim() ? parse(c.price) : 0 }) })) }); toast("تم الحفظ"); await t.refresh(); await done?.();
      }, "go");
      const priceAll = () => run(null, async () => { const x = need(), box = h("input", { inputMode: "decimal", required: true }); dialog(`سعر واحد لعدد ${x.length}`, field("السعر", box), async () => { parse(box.value); for (const r of x) { boxes.get(r).value = box.value; edit(r, "price", box.value); } }, "تطبيق").quiet = true; });
      const remove = action("حذف المحدد", async () => { const x = need(); if (!confirm(`هل تريد حذف ${x.length}؟ ما له حركات يُوقف ولا يُحذف.`)) return; const r = await api("item-variants/delete", { id: item.id, items: x.map((v) => v.id) }); toast([r.gone && `حُذف ${r.gone}`, r.kept && `أُوقف ${r.kept} لأن له حركات`].filter(Boolean).join("، ")); await t.refresh(); await done?.(); });
      const labels = () => {
        const from = (marked.size ? chosen() : rows).filter((r) => r.barcode); if (!from.length) return toast("لا يوجد باركود. اكتبه في الجدول واحفظ أولًا", true);
        const n = h("input", { type: "number", min: 1, max: 200, value: "1" }), byStock = check("بعدد الرصيد", false), price = check("إظهار السعر", true);
        dialog(`طباعة باركود: ${from.length}`, h("div", { className: "grid2" }, field("عدد الملصقات لكل واحد", n), can("quantity") && byStock.el, price.el), async () => {
          const each = Math.min(200, Math.max(1, Math.round(Number(n.value)) || 1)), withPrice = price.on, list = from.flatMap((r) => Array(byStock.on ? Math.max(0, Math.ceil(r.stock / 1000)) : each).fill(r)); if (!list.length) throw Error("لا يوجد رصيد"); if (list.length > 2000) throw Error("العدد كبير. حدّد جزءًا من الجدول"); from.forEach((r) => bars(r.barcode));
          setTimeout(() => printPaper(() => h("div", { className: "paper labels" }, list.map((r) => h("div", { className: "blabel" }, h("b", {}, item.name), h("span", {}, label(r.values)), bars(r.barcode), h("span", { dir: "ltr" }, r.barcode), withPrice && h("strong", {}, fmt(r.price))))), { paper: "A4", copies: 1 }));
        }, "طباعة").quiet = true;
      };
      t.title = `الألوان والمقاسات: ${item.name}`; drawTabs();
      fill(page, h("div", { className: "bar" }, h("h2", {}, item.name), h("span", { className: "mute" }, has ? `${rows.length} تشكيلة` : "اختر الألوان والمقاسات ثم اضغط زر الإضافة"), t.save, btn("تعريف الألوان والمقاسات", () => define(() => t.refresh()))),
        h(has ? "details" : "div", { className: "vadd" }, has && h("summary", {}, "إضافة ألوان أو مقاسات"), pick, h("div", { className: "bar" }, make, auto.el)),
        has && [h("b", {}, `صورة لكل ${tone?.kind === "color" ? "لون" : tone?.name ?? "قيمة"}`), h("p", { className: "mute" }, "تظهر على كل مقاسات اللون. لصورة تخص واحدة فقط اضغط صورتها في الجدول."), strip, h("div", { className: "bar" }, h("label", { className: "check" }, all, "تحديد الكل"), btn("سعر واحد للمحدد", priceAll), btn("طباعة باركود", labels), remove), list]);
    }, `variants${id}`);
  }

  // ---------- choosing in a document ----------
  /** Colours down, sizes across, and a quantity in each. add(item, unitName, quantity) is called for each one filled. */
  async function grid(parent, find, add, { sales = true, price = true } = {}) {
    const kids = await api(find({ parent: parent.id })); if (!kids.length) return toast("لا توجد ألوان أو مقاسات فعّالة لهذه المادة", true);
    const last = kids[0].values.at(-1), cross = kids[0].values.length > 1 ? last.axis : null, head = [], lines = new Map();
    for (const x of kids) { const c = cross && x.values.find((v) => v.axis === cross), rest = x.values.filter((v) => v !== c), key = rest.map((v) => v.id).join(); if (c && !head.some((v) => v.id === c.id)) head.push(c); if (!lines.has(key)) lines.set(key, { rest, cells: new Map() }); lines.get(key).cells.set(c?.id ?? 0, x); }
    head.sort((a, b) => a.sort - b.sort); const cols = cross ? head : [{ id: 0, name: "الكمية" }], rows = [...lines.values()].sort((a, b) => a.rest.reduce((n, v, i) => n || v.sort - b.rest[i].sort, 0));
    const unit = select(kids[0].units.map((u) => ({ id: u.name, name: u.name }))), sum = h("b", {}, "0"), boxes = [], count = () => { let n = 0; for (const [, i] of boxes) try { n += i.value.trim() ? parse(i.value) : 0; } catch { /* shown when added */ } sum.textContent = qty(n); };
    const cell = (x) => { if (!x) return h("td", {}, "—"); const i = h("input", { inputMode: "decimal", ariaLabel: x.name, oninput: count }), u = x.units[0], cost = price && fmt(sales ? u.price : x.buy_price ?? 0); boxes.push([x, i]); return h("td", {}, i, h("small", { className: x.stock <= 0 ? "bad" : "mute" }, [x.stock !== undefined && qty(x.stock), cost].filter(Boolean).join(" · "))); };
    const body = h("div", { className: "vgrid" }, h("table", {}, h("thead", {}, h("tr", {}, h("th", {}, ""), cols.map((c) => h("th", {}, c.name)))), h("tbody", {}, rows.map((r) => h("tr", {}, h("th", {}, h("span", { className: "vname" }, r.rest.map(swatch), label(r.rest))), cols.map((c) => cell(r.cells.get(c.id))))))));
    const d = dialog(parent.name, [h("div", { className: "bar" }, kids[0].units.length > 1 && field("الوحدة", unit), h("span", {}, "المجموع ", sum), h("small", { className: "mute" }, "تحت كل خانة الرصيد" + (price ? " والسعر" : ""))), body], async () => {
      const list = boxes.filter(([, i]) => i.value.trim()).map(([x, i]) => [x, parse(i.value)]).filter(([, n]) => n); if (!list.length) throw Error("اكتب كمية واحدة على الأقل"); for (const [x, n] of list) add(x, unit.value || kids[0].units[0].name, n);
    }, "إضافة"); d.quiet = true; d.classList.add("wide");
    // Enter and the arrows go from box to box.
    body.onkeydown = (e) => { const all = boxes.map(([, i]) => i), n = all.indexOf(e.target), td = e.target.closest("td"), up = { ArrowDown: "nextElementSibling", ArrowUp: "previousElementSibling" }[e.key]; if (n < 0) return; if (e.key === "Enter" && n < all.length - 1 && !e.ctrlKey) { e.preventDefault(); all[n + 1].focus(); } else if (up) { e.preventDefault(); td.parentElement[up]?.children[td.cellIndex]?.querySelector("input")?.focus(); } };
    boxes[0][1].focus();
  }
  return { manage, define, grid, closeTab };
}
