import { centralHtml } from "/central.js";

/** «اختيار التصميم قبل الطباعة», as in Crystal: every document asks which design it goes out on, and shows it first. */
export function designs({ h, fill, table, select, field, labelled, api, dialog, toast, run, fmt, qty, words, boot }) {
  const ORDER_KEY = { sale_order: "9001", quote: "9002", purchase_order: "9003" }, KIND_KEY = { sale: "1", sale_return: "2", purchase: "3", purchase_return: "4" };
  const spelled = (v, money) => words(v, money).replace(/^فقط | لا غير$/g, ""), kept = (k) => { try { return localStorage.getItem(`design.${k}`); } catch { return null; } }, keep = (k, v) => { try { localStorage.setItem(`design.${k}`, v); } catch { /* the choice is only a convenience */ } };

  // ---------- what goes on the paper ----------
  /** An invoice, an order or an archived document. */
  function goods(d) {
    const off = d.lines.reduce((a, l) => a + (l.discount || 0), 0), gross = d.lines.reduce((a, l) => a + l.amount, 0) + off, cut = off + (d.discount || 0), money = d.currency_name ?? "شيكل", has = d.paid !== undefined;
    return {
      title: d.title, party: d.party ?? "عميل نقدي", partyDetail: d.party_phone || null, dateText: d.date, rightToLeft: true, note: d.memo || null, columns: { quantity: "الكمية", price: "السعر", total: "الإجمالي" },
      rows: d.lines.map((l) => { const full = l.amount + (l.discount || 0); return { name: l.name ?? l.item_name, detail: l.unit_name, code: l.code ?? null, quantity: qty(l.qty), bonus: l.gift ? qty(l.gift) : null, note: l.note || null, price: fmt(l.price), total: fmt(full), net: fmt(l.amount), discount: l.discount ? fmt(l.discount) : null, discountPercent: l.discount && full ? String(Math.round((l.discount / full) * 10000) / 100) : null }; }),
      totals: [{ label: "الصافي", value: fmt(d.total), strong: true }],
      values: {
        companyName: boot().company, number: String(d.number), store: d.warehouse ?? null, paymentMethod: has ? (d.paid >= d.total ? "نقدي" : "آجل") : null, gross: fmt(gross), discount: fmt(cut), net: fmt(d.total), tax: fmt(d.tax || 0),
        paidCash: d.paid > 0 ? fmt(d.paid) : null, remaining: has && d.total > d.paid ? fmt(d.total - d.paid) : null, changeDue: has ? fmt(0) : null, createdBy: d.user ?? null, amount: fmt(d.total), totalQuantity: qty(d.lines.reduce((a, l) => a + l.qty + (l.gift || 0), 0)),
        previousBalance: d.balance_before === undefined ? null : fmt(d.balance_before), currentBalance: d.balance_after === undefined ? null : fmt(d.balance_after), amountInWords: spelled(d.total, money), currency: money, partyAddress: d.party_address || null, partyTaxNumber: d.party_tax || null,
      },
    };
  }
  function voucher(v, title, party, sum) {
    const debit = v.lines.reduce((a, l) => a + Math.max(l.v, 0), 0), money = v.currency === "ILS" ? "شيكل" : v.currency;
    return {
      title, party, dateText: v.date, rightToLeft: true, note: v.memo || null, columns: { quantity: "", price: "", total: "المبلغ" },
      rows: v.lines.map((l) => ({ name: l.name, detail: l.memo || null, code: l.code, quantity: "", total: fmt(Math.abs(l.v)) })),
      ledger: v.lines.map((l) => ({ account: l.name, debit: l.v > 0 ? fmt(l.v) : null, credit: l.v < 0 ? fmt(-l.v) : null, note: l.memo || null })),
      totals: [{ label: "المجموع", value: fmt(sum), strong: true }, ...(v.discount ? [{ label: "الحسم", value: fmt(v.discount) }] : [])],
      values: { companyName: boot().company, number: String(v.number), discount: v.discount ? fmt(v.discount) : null, amount: fmt(sum), net: fmt(sum), ledgerTotal: fmt(debit), createdBy: v.user ?? null, amountInWords: spelled(sum, money), currency: money, chequeNumber: v.cheques[0]?.number ?? null, chequeBank: v.cheques[0]?.bank ?? null, chequeDueDate: v.cheques[0]?.due ?? null },
    };
  }
  /** opening: what the first line stands on; rows: { date, type, number, memo, debit, credit, balance }. */
  function account({ name, from, to, opening, closing, rows }) {
    const side = (v) => `${fmt(Math.abs(v))}${v > 0 ? " لنا" : v < 0 ? " لهم" : ""}`, sum = (k) => rows.reduce((a, l) => a + l[k], 0);
    return {
      title: "كشف حساب", party: name, dateText: `${from || "البداية"} — ${to}`, rightToLeft: true, columns: { quantity: "", price: "مدين", total: "دائن" },
      rows: [...(opening ? [{ name: "رصيد سابق", quantity: "", dateText: from, balance: side(opening) }] : []), ...rows.map((l) => ({ name: l.memo, detail: l.type, code: String(l.number ?? ""), quantity: "", dateText: l.date, debit: l.debit ? fmt(l.debit) : null, credit: l.credit ? fmt(l.credit) : null, balance: side(l.balance) }))],
      totals: [{ label: "الرصيد", value: side(closing), strong: true }],
      values: { companyName: boot().company, previousBalance: side(opening), currentBalance: side(closing), totalDebit: fmt(sum("debit")), totalCredit: fmt(sum("credit")) },
    };
  }

  // ---------- drawing and printing ----------
  const page = (design, doc, copies = 1) => {
    const html = centralHtml(design, doc); if (copies < 2) return html;
    return html.replace(/<body>([\s\S]*)<\/body>/, (_, one) => `<body>${Array.from({ length: copies }, (_, i) => (i ? one.replace('<div class="sheet">', '<div class="sheet" style="break-before:page">') : one)).join("")}</body>`);
  };
  function send(html) {
    document.getElementById("designprint")?.remove();
    const f = h("iframe", { id: "designprint", className: "offpage", title: "طباعة" });
    f.onload = () => { f.contentWindow.focus(); f.contentWindow.print(); };
    f.srcdoc = html; document.body.append(f);
  }

  /**
   * Prints on the design of the document's type. A type with one design prints at once; one with more, such as an A4 and an 80 mm, asks first.
   * key: the type in «تصاميم الطباعة»; name: a type of its own, whose design in Crystal carries its name; own(copies, paper): prints on the
   * program's design, and look(paper) draws that one for the preview. ask false: a document printed by itself after saving goes out on
   * what was used for its type last.
   */
  async function choose({ use, key, name, title, make, own, look, copies = 1, ask = true }) {
    const paperOf = (id) => id.slice(4) || undefined, mine_ = (id) => id.startsWith("own:"), PAPER = { A4: "تصميم البرنامج A4", A5: "تصميم البرنامج A5", "80mm": "تصميم البرنامج 80 مم" };
    let r; try { r = await api(`print-designs?use=${use}`); } catch { return own(); } // not reachable, or none: the program's own
    const named = name && r.designs.find((d) => d.name === name)?.id, given = r.chosen[key] ?? [], ids = named && !given.includes(named) ? [named] : given;
    const some = ids.map((id) => (mine_(id) ? { id, name: PAPER[paperOf(id)] ?? "تصميم البرنامج" } : r.designs.find((d) => d.id === id))).filter(Boolean);
    if (!some.length) return own();
    const full = {}, load = async (id) => (full[id] ??= await api(`print-design?id=${id}`)), last = kept(`${use}.${key}`), usual = some[0].id; let at = some.some((d) => d.id === last) ? last : usual, turn = 0;
    const go = async (id, n) => (mine_(id) ? own(n, paperOf(id)) : send(page(await load(id), make(), n)));
    if (some.length === 1 || !ask) return go(at, copies);
    const list = h("div", { className: "dlist", role: "radiogroup", ariaLabel: "التصميم" }), view = h("div", { className: "dview" }), count = h("input", { type: "number", min: 1, max: 9, value: String(copies) });
    const show = async () => {
      const mine = ++turn, id = at;
      if (mine_(id)) return fill(view, look ? h("div", { className: "dpaper" }, look(paperOf(id))) : h("p", { className: "mute" }, "تصميم البرنامج، كما يظهر على الشاشة."));
      const design = await load(id); if (mine !== turn) return;
      const wide = (design.page.landscape ? design.page.heightMm : design.page.widthMm) * (96 / 25.4), f = h("iframe", { title: "معاينة", tabIndex: -1 }); f.srcdoc = page(design, make()); fill(view, f);
      const scale = Math.min(1, (view.clientWidth - 14) / wide), tall = Math.max(view.clientHeight - 14, 300) / scale; Object.assign(f.style, { width: `${wide}px`, height: `${tall}px`, transform: `scale(${scale})`, marginBottom: `${tall * (scale - 1)}px`, marginInlineEnd: `${wide * (scale - 1)}px` });
    };
    fill(list, some.map((d) => { const x = h("input", { type: "radio", name: "design", checked: d.id === at }); x.onchange = () => { at = d.id; run(null, show); }; return h("label", {}, x, h("span", {}, d.name), d.id === usual && h("small", {}, "المعتاد")); }));
    const d = dialog(`طباعة: ${title}`, h("div", { className: "dpick" }, h("div", { className: "dside" }, h("strong", {}, "اختر التصميم"), list, field("عدد النسخ", count)), view), async () => {
      const id = at, n = Math.min(9, Math.max(1, Math.round(Number(count.value)) || 1)); keep(`${use}.${key}`, id);
      if (mine_(id)) return void setTimeout(() => go(id, n)); // after the dialog has closed: it would be on the paper
      await go(id, n);
    }, "طباعة");
    d.quiet = true; d.classList.add("printpick"); await show();
  }
  return {
    invoice: (i, own, look, copies, ask) => choose({ use: "document", key: KIND_KEY[i.kind], name: i.type_id > 4 ? i.type : null, title: `${i.type} ${i.number}`, make: () => goods({ ...i, title: i.print.title }), own, look, copies, ask }),
    order: (o, title, own, look, copies) => choose({ use: "document", key: ORDER_KEY[o.kind], title: `${title} ${o.number}`, make: () => goods({ ...o, title }), own, look, copies }),
    old: (d, own) => choose({ use: "document", key: d.type_name, name: d.type_name, title: `${d.type_name} ${d.number}`, make: () => goods({ ...d, title: d.type_name }), own }),
    voucher: (v, title, party, sum, own) => choose({ use: "voucher", key: v.kind === "receipt" ? "v1" : "v2", title: `${title} ${v.number}`, make: () => voucher(v, title, party, sum), own }),
    statement: (s, own) => choose({ use: "statement", key: "statement", title: `كشف حساب ${s.name}`, make: () => account(s), own }),
  };
}
