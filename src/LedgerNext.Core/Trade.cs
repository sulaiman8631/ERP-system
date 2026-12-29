namespace LedgerNext;

/// <summary>Items, stock and invoices.</summary>
public static class Trade
{
    public static readonly Dictionary<string, string> KINDS = new() { ["sale"] = "بيع", ["sale_return"] = "مرتجع بيع", ["purchase"] = "شراء", ["purchase_return"] = "مرتجع شراء" };
    static string KindOf(object? v) => OneOf(v, KINDS.Keys, "نوع الفاتورة");

    // ---------- items ----------

    /// <summary>Average cost of a base quantity; 0 while nothing has been purchased.</summary>
    public static long CostOf(Row it, long baseQty) => it.L("cost_qty") > 0 ? MulDiv(it.L("cost_value"), baseQty, it.L("cost_qty")) : 0;
    public static long StockOf(Db db, long warehouse, long item) => db.Num("SELECT qty FROM stock WHERE warehouse_id = ? AND item_id = ?", warehouse, item);

    /// <summary>The last price given to this party for each unit of the item, from new and archived invoices.</summary>
    static Row? LastPrice(Db db, long item, long account, bool sales) => db.Get("""
        SELECT unit_id, price, date FROM (
          SELECT l.unit_id, l.price, i.date, 1 AS fresh, l.id FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
            WHERE l.item_id = ?1 AND i.account_id = ?2 AND i.kind = ?3 AND i.void_journal_id IS NULL AND i.currency_id = 1
          UNION ALL SELECT l.unit_id, l.price, d.date, 0, l.id FROM old_lines l JOIN old_docs d ON d.id = l.doc_id
            WHERE l.item_id = ?1 AND d.account_id = ?2 AND d.kind = ?3)
        ORDER BY date DESC, fresh DESC, id DESC LIMIT 1
        """, item, account, sales ? "sale" : "purchase");
    public static object FindItems(Db db, User u, Row q)
    {
        var w = Words(q["q"]); var warehouse = u.WarehouseId ?? QueryId(q["warehouseId"], "المستودع");
        var barcode = Text(q["q"], "البحث", false); var parent = QueryId(q["parent"], "المادة");
        var exact = parent != null || barcode == "" ? null : db.Get("SELECT item_id, id FROM item_units WHERE barcode = ?1 UNION ALL SELECT x.item_id, x.id FROM item_barcodes b JOIN item_units x ON x.id = b.unit_id WHERE b.barcode = ?1 LIMIT 1", barcode);
        var serial = barcode == "" || exact != null ? null : db.Get("SELECT item_id FROM lots WHERE code = ? AND qty > 0 AND (? IS NULL OR warehouse_id = ?)", barcode, warehouse, warehouse);
        var only = exact ?? serial; var date = q.B("date") ? Day(q["date"]) : null; var all = q.B("all");
        // Colours and sizes stand behind their parent, unless what was typed names one of them. Reports ask for them flat, without the parents.
        var flat = q.B("flat") ? " AND NOT EXISTS (SELECT 1 FROM item_variants v WHERE v.parent_id = i.id)" : $" AND NOT EXISTS (SELECT 1 FROM item_variants v JOIN items p ON p.id = v.parent_id WHERE v.item_id = i.id AND p.active = 1 {Match("p.search", w)})";
        var rows = db.All($"""
            SELECT i.*, (SELECT COUNT(*) FROM item_variants v JOIN items k ON k.id = v.item_id WHERE v.parent_id = i.id AND k.active = 1) AS variants, COALESCE((SELECT SUM(qty) FROM stock WHERE item_id = i.id AND (? IS NULL OR warehouse_id = ?)), 0) AS stock
            FROM items i WHERE (? = 1 OR i.active = 1) {(parent != null ? "AND i.id IN (SELECT item_id FROM item_variants WHERE parent_id = ?)" : only != null ? "AND i.id = ?" : Match("i.search", w) + flat)} ORDER BY i.name LIMIT ?
            """, Args(warehouse, warehouse, all, parent != null ? P(parent) : only != null ? P(only["item_id"]) : q.B("flat") ? w : Args(w, w), parent != null ? 1000 : all ? 300 : 30));
        var account = QueryId(q["accountId"], "الحساب"); var sales = q["for"] as string != "purchase";
        var showLast = account != null && (sales ? u.Can("sale") || u.Can("order") || u.Can("sale_return") : u.Can("purchase"));
        var costs = u.Can("cost") ? Costs.At(db, rows.Select(r => r.L("id")).ToList()) : [];
        return rows.Select(r =>
        {
            var id = r.L("id");
            var x = new Row { ["id"] = id, ["code"] = r["code"], ["name"] = r["name"], ["active"] = r["active"], ["reorder_qty"] = r["reorder_qty"], ["tax_bp"] = r["tax_bp"], ["units"] = Units(db, id) };
            if (showLast && LastPrice(db, id, account!.Value, sales) is { } last) x["last"] = last;
            if (exact != null) x["unitId"] = exact["id"];
            if (serial != null) x["serial"] = barcode;
            x["track"] = r["track"]; if (parent != null) x["values"] = Variants.Values(db, id);
            if (r.L("variants") > 0) { x["variants"] = r["variants"]; r["stock"] = db.Num("SELECT COALESCE(SUM(s.qty), 0) FROM stock s JOIN item_variants v ON v.item_id = s.item_id WHERE v.parent_id = ? AND (? IS NULL OR s.warehouse_id = ?)", id, warehouse, warehouse); }
            if (r.S("track") != "none" && warehouse != null) x["lots"] = Lots.Json(Lots.Of(db, warehouse.Value, id).Take(500));
            if (date != null && sales) x["offers"] = Offers.For(db, id, date);
            if (u.Can("quantity")) { x["stock"] = r["stock"]; if (warehouse != null) x["reserved"] = Reserved(db, id, warehouse.Value); }
            if (u.Can("cost") || u.Can("purchase")) x["buy_price"] = r["buy_price"];
            if (u.Can("cost")) x["avg_cost"] = r.L("cost_qty") > 0 ? costs.TryGetValue(id, out var each) ? (long)Math.Round(each * 1000) : CostOf(r, 1000) : null;
            return x;
        }).ToList();
    }
    static List<Row> Units(Db db, long item) => db.All("SELECT id, name, factor, price, barcode, main FROM item_units WHERE item_id = ? ORDER BY main DESC, factor", item)
        .Select(x => x.With("prices", new Row(db.All("SELECT level_id, price FROM unit_prices WHERE unit_id = ?", x["id"]).ToDictionary(p => Str(p.L("level_id")), p => p["price"])))).ToList();

    record UnitInput(long? Id, string Name, long Factor, long Price, string? Barcode, Row? Prices, int Main);
    public static object SaveItem(Db db, User u, Row input)
    {
        u.Need("items");
        var id = OptId(input["id"], "المادة"); var name = Text(input["name"], "اسم المادة"); var reorder = Int(input["reorderQty"] ?? 0L, "حد الطلب");
        var units = Lst(input["units"], "وحدات").Select((x, i) => new UnitInput(OptId(x["id"], "الوحدة"), Text(x["name"], "اسم الوحدة", true, 60), Int(x["factor"], "التعادل", 1), Int(x["price"], "السعر"),
            Text(x["barcode"], "الباركود", false, 60) is var b and not "" ? b : null, x["prices"] as Row, i == 0 ? 1 : 0)).ToList();
        var track = input.Has("track") ? OneOf(input["track"], Lots.TRACK.Keys, "طريقة التتبع") : null;
        if (!units.Any(x => x.Factor == 1000)) throw new AppError("يجب أن تكون إحدى الوحدات أساسية بتعادل 1");
        return db.Tx(() => Unique("رقم المادة أو الباركود أو الوحدة", () =>
        {
            var code = Text(input["code"], "رقم المادة", false, 40);
            if (code == "") code = id != null ? db.Val("SELECT code FROM items WHERE id = ?", id) as string ?? "" : Str(db.Num("SELECT COALESCE(MAX(CAST(code AS INTEGER)), 0) AS n FROM items WHERE code NOT GLOB '*[^0-9]*'") + 1);
            var search = Fold($"{code} {name}"); long item;
            if (id != null)
            {
                item = id.Value;
                if (db.Run("UPDATE items SET code=?, name=?, reorder_qty=?, active=?, search=? WHERE id=?", code, name, reorder, !input.False("active"), search, id) == 0) throw new AppError("المادة غير موجودة");
            }
            else item = db.Insert("INSERT INTO items (code, name, reorder_qty, search) VALUES (?,?,?,?)", code, name, reorder, search);
            var old = db.All("SELECT id, name, factor FROM item_units WHERE item_id = ?", item);
            foreach (var o in old)
            {
                var n = units.FirstOrDefault(x => x.Id == o.L("id"));
                if (n != null && n.Factor == o.L("factor")) continue;
                if (db.Any("SELECT 1 FROM invoice_lines WHERE unit_id = ?1 UNION ALL SELECT 1 FROM order_lines WHERE unit_id = ?1 UNION ALL SELECT 1 FROM offers WHERE unit_id = ?1 LIMIT 1", o["id"])) throw new AppError($"الوحدة «{o.S("name")}» مستعملة في مستندات أو عروض، فلا يمكن حذفها أو تغيير تعادلها");
                if (n == null) db.Run("DELETE FROM item_units WHERE id = ?", o["id"]);
            }
            foreach (var x in units)
            {
                long unit;
                if (x.Id != null)
                {
                    unit = x.Id.Value;
                    if (!old.Any(o => o.L("id") == unit)) throw new AppError("الوحدة لا تتبع هذه المادة");
                    db.Run("UPDATE item_units SET name=?, factor=?, price=?, barcode=?, main=? WHERE id=?", x.Name, x.Factor, x.Price, x.Barcode, x.Main, unit);
                }
                else unit = db.Insert("INSERT INTO item_units (item_id, name, factor, price, barcode, main) VALUES (?,?,?,?,?,?)", item, x.Name, x.Factor, x.Price, x.Barcode, x.Main);
                if (x.Prices == null) continue;
                db.Run("DELETE FROM unit_prices WHERE unit_id = ?", unit);
                foreach (var (l, price) in x.Prices) if (price != null)
                {
                    var level = Int(Num(l), "مستوى السعر", 1);
                    if (level == 1 || !db.Any("SELECT 1 FROM price_levels WHERE id = ?", level)) throw new AppError("مستوى السعر غير موجود");
                    db.Run("INSERT INTO unit_prices VALUES (?,?,?)", unit, level, Int(price, "السعر"));
                }
            }
            if (input.Has("taxBp")) db.Run("UPDATE items SET tax_bp = ? WHERE id = ?", input["taxBp"] == null ? null : Int(input["taxBp"], "نسبة الضريبة", 0, 10_000), item);
            var before = (string)db.Val("SELECT track FROM items WHERE id = ?", item)!;
            if (track != null && track != before) { Lots.ChangeTrack(db, item, track); db.Log(u, "تغيير تتبع مادة", $"{code} {name}: {Lots.TRACK[before]} ← {Lots.TRACK[track]}"); }
            db.Log(u, id != null ? "تعديل مادة" : "إضافة مادة", $"{code} {name} | {string.Join("، ", units.Select(x => $"{x.Name}: {M(x.Price)}"))}");
            return new Row { ["id"] = item, ["code"] = code };
        }));
    }

    /// <summary>The tax rate of a line. Only those allowed to may depart from the item's own rate.</summary>
    public static long TaxRate(Db db, User u, Row item, object? given, object? whole, long? account, long? agreed = null, bool off = false)
    {
        var t = Options.Tax(db); var exempt = account != null && db.Num("SELECT tax_exempt AS v FROM parties WHERE account_id = ?", account) != 0;
        var usual = off || !t.B("enabled") || exempt ? 0 : item.N("tax_bp") ?? t.L("rate"); var bp = Int(given ?? whole ?? usual, "نسبة الضريبة", 0, 10_000);
        if (bp != usual && bp != agreed) u.Need("tax_edit");
        return bp;
    }

    // ---------- stock ----------

    public static long WarehouseFor(Db db, User u, object? v, string name = "المستودع")
    {
        var id = u.WarehouseId ?? Int(v, name, 1);
        return db.Any("SELECT 1 FROM warehouses WHERE id = ?", id) ? id : throw new AppError($"{name} غير موجود");
    }
    /// <summary>What open sale orders hold back in a warehouse, in base units.</summary>
    public static long Reserved(Db db, long item, long warehouse, long? exceptOrder = null) => db.Num("""
        SELECT COALESCE(SUM(MAX(0, l.base_qty - COALESCE((SELECT SUM(x.base_qty) FROM invoice_lines x JOIN invoices i ON i.id = x.invoice_id WHERE x.order_line_id = l.id AND i.void_journal_id IS NULL), 0))), 0) AS q
        FROM order_lines l JOIN orders o ON o.id = l.order_id WHERE l.item_id = ? AND o.warehouse_id = ? AND o.reserve = 1 AND o.closed = 0 AND o.kind = 'sale_order' AND o.id IS NOT ?
        """, item, warehouse, exceptOrder);
    /// <summary>Records a stock move and its lots, and returns what the user should know about it.</summary>
    static string? Move(Db db, string date, long warehouse, Row item, long qty, string memo, User u, long? invoice = null, long? line = null, long? order = null, IEnumerable<Lot>? lots = null, bool check = true)
    {
        if (string.CompareOrdinal(date, db.Setting("lock_date")) <= 0) throw new AppError("الفترة مقفلة");
        long id = item.L("id"); var name = item.S("name"); var free = db.Setting("allow_negative") == "1";
        var move = db.Insert("INSERT INTO stock_moves (date, warehouse_id, item_id, qty, memo, invoice_id, user_id) VALUES (?,?,?,?,?,?,?)", date, warehouse, id, qty, memo, invoice, u.Id);
        Lots.Save(db, move, line, warehouse, id, lots ?? [], 1);
        var now = StockOf(db, warehouse, id);
        if (qty >= 0) return null;
        if (now >= 0)
        {
            var held = check ? Reserved(db, id, warehouse, order) : 0;
            if (held <= now) return null;
            if (!free) throw new AppError($"الكمية محجوزة لطلبيات: {name}");
            return !u.Can("quantity") ? $"«{name}»: جزء من الكمية محجوز لطلبيات" : $"«{name}»: المحجوز للطلبيات {M(held)}، والباقي بعد هذه الحركة {M(now)}";
        }
        if (!free) throw new AppError($"الكمية غير كافية: {name}");
        return $"أصبح رصيد «{name}» سالبًا{(u.Can("quantity") ? $": \u200E{M(now)}" : "")}";
    }
    public static Row GetItem(Db db, object? id) => db.Get("SELECT * FROM items WHERE id = ?", Int(id, "المادة", 1)) ?? throw new AppError("المادة غير موجودة");
    public static Row UnitOf(Db db, Row item, object? unitId) => db.Get("SELECT * FROM item_units WHERE id = ? AND item_id = ?", Int(unitId, "الوحدة", 1), item["id"]) ?? throw new AppError($"اختر وحدة المادة: {item.S("name")}");
    public static long ToBaseQty(long qty, long factor) => Int(MulDiv(qty, factor, 1000), "الكمية", 1);
    static List<Lot> Negate(IEnumerable<Lot> lots) => lots.Select(l => l with { Qty = -l.Qty }).ToList();

    /// <summary>Moves goods between warehouses, or sets the counted quantity.</summary>
    public static object StockDoc(Db db, User u, Row input)
    {
        u.Need("stock");
        string type = OneOf(input["type"], ["transfer", "count"], "النوع"), date = Day(input["date"]); var raw = Lst(input["lines"], "مواد");
        u.CheckDate(date);
        return db.Tx(() =>
        {
            var from = WarehouseFor(db, u, input["warehouseId"]); var warnings = new List<string>(); var transfer = type == "transfer";
            var to = transfer ? Int(input["toWarehouseId"], "المستودع المستلم", 1) : from;
            string? NameOf(long w) => db.Val("SELECT name FROM warehouses WHERE id = ?", w) as string;
            if (transfer && (to == from || NameOf(to) == null)) throw new AppError("اختر مستودعًا مستلمًا مختلفًا");
            var counts = new Dictionary<long, (Row Item, List<(Row Input, long Base)> Lines)>();
            foreach (var l in raw)
            {
                var it = GetItem(db, l["itemId"]); var id = it.L("id"); var factor = UnitOf(db, it, l["unitId"]).L("factor");
                if (!transfer && it.S("track") != "none")
                {
                    if (!counts.TryGetValue(id, out var c)) counts[id] = c = (it, []);
                    c.Lines.Add((l, MulDiv(Int(l["qty"], "الكمية"), factor, 1000)));
                }
                else if (transfer)
                {
                    var qty = ToBaseQty(Int(l["qty"], "الكمية", 1), factor);
                    var lots = Lots.Out(db, it, from, qty, l, date, false).Lots;
                    if (Move(db, date, from, it, -qty, $"مناقلة إلى {NameOf(to)}", u, lots: Negate(lots)) is { } w) warnings.Add(w);
                    Move(db, date, to, it, qty, $"مناقلة من {NameOf(from)}", u, lots: lots);
                }
                else
                {
                    long counted = MulDiv(Int(l["qty"], "الكمية"), factor, 1000), now = StockOf(db, from, id);
                    if (counted != now) Move(db, date, from, it, counted - now, "تسوية جرد", u);
                }
            }
            // For a tracked item the lines together are the whole count: dates or serials left out are gone.
            foreach (var (item, lines) in counts.Values)
            {
                var total = lines.Sum(l => l.Base); var serial = item.S("track") == "serial";
                var found = serial ? Lots.SerialList(item, lines.SelectMany(l => l.Input.A("serials")).ToList(), total) : lines.Where(l => l.Input.B("expiry")).Select(l => new Lot("", Day(l.Input["expiry"], "تاريخ الصلاحية"), l.Base)).ToList();
                var lots = Negate(Lots.Of(db, from, item.L("id"))).Concat(found).GroupBy(l => (l.Code, l.Expiry)).Select(g => new Lot(g.Key.Code, g.Key.Expiry, g.Sum(l => l.Qty))).Where(l => l.Qty != 0).ToList();
                if (serial) Lots.SerialsAreNew(db, item, lots.Where(l => l.Qty > 0));
                var now = StockOf(db, from, item.L("id"));
                if (total != now || lots.Count > 0) Move(db, date, from, item, total - now, "تسوية جرد", u, lots: lots);
            }
            Costs.Follow(db, raw.Select(l => GetItem(db, l["itemId"]).L("id")).Distinct().ToList());
            db.Log(u, transfer ? "مناقلة" : "تسوية جرد", $"{raw.Count} مادة");
            return new Row { ["warnings"] = warnings };
        });
    }
    public static object StockReport(Db db, User u, Row q)
    {
        u.Need("stock_reports");
        var w = Words(q["q"]); var wh = u.WarehouseId ?? QueryId(q["warehouseId"], "المستودع"); var costs = u.Can("cost") ? Costs.Stock(db) : null;
        return db.All($"""
            SELECT i.id, i.code, i.name, w.name AS warehouse, s.qty, i.cost_qty, i.cost_value, i.reorder_qty,
              (SELECT name FROM item_units WHERE item_id = i.id AND factor = 1000 LIMIT 1) AS unit
            FROM stock s JOIN items i ON i.id = s.item_id JOIN warehouses w ON w.id = s.warehouse_id
            WHERE (? IS NULL OR s.warehouse_id = ?) {(q.B("negative") ? "AND s.qty < 0" : "AND s.qty <> 0")} {Match("i.search", w)} ORDER BY i.name, w.id
            """, Args(wh, wh, w)).Select(r =>
        {
            var x = new Row(r.Where(c => c.Key is not ("cost_qty" or "cost_value")).ToDictionary());
            return u.Can("cost") ? x.With("value", costs != null ? Costs.Worth(costs, r.L("id"), r.L("qty")) : r.L("cost_qty") > 0 ? CostOf(r, r.L("qty")) : null) : x;
        }).ToList();
    }

    // ---------- invoices ----------

    /// <summary>How a point of sale was paid: what is paid now of a total, and how much of that went on a card. Never comes from a request.</summary>
    public sealed record Split(Func<long, long> Paid, long Card, long? CardAccount);

    /// <summary>Saves the invoice, stock, average cost and ledger entry in one transaction.</summary>
    public static object AddInvoice(Db db, User u, Row input)
    {
        var kind = KindOf(input["kind"]);
        u.Need(kind); u.CheckDate(Day(input["date"]));
        string key = Text(input["clientKey"], "مفتاح النموذج", true, 80), date = Day(input["date"]), memo; var raw = Lst(input["lines"], "مواد"); memo = Text(input["memo"], "البيان", false);
        var hash = Ledger.RequestHash(kind, date, memo, input["branchId"], input["warehouseId"], input["accountId"], input["cashAccountId"], input["currencyId"], input["rate"], input["discount"], input["taxBp"], input["paid"],
            input["orderId"], raw.Select(l => P(l["itemId"], l["unitId"], l["qty"], l["price"], l["discount"], l["orderLineId"], l["gift"], l["offerId"], l["expiry"], l["serials"], l["taxBp"], l["note"])), input["taxIncluded"], input["typeId"], input["pay"]);
        bool sales = kind is "sale" or "sale_return"; var stockSign = kind is "sale" or "purchase_return" ? -1 : 1;

        return db.Tx(() =>
        {
            if (Ledger.Repeated(db.Get("SELECT id, number, request_hash FROM invoices WHERE client_key = ?", key), hash) is { } seen) return seen.With("warnings", new List<string>());
            var cur = Ledger.Currency(db, input); var branch = Ledger.BranchFor(db, u, input["branchId"]); var warehouse = WarehouseFor(db, u, input["warehouseId"]);
            long? account = input.B("accountId") ? Ledger.Postable(db, input["accountId"], "الطرف") : null;
            var type = Types.Of(db, u, kind, input["typeId"]); var pay = OneOf(input.B("pay") ? input["pay"] : type.S("pay") != "" ? type["pay"] : account != null ? "credit" : "cash", ["cash", "credit"], "طريقة الدفع");
            var included = input.Has("taxIncluded") ? input.True("taxIncluded") : Options.Tax(db).B("included");
            var orderId = OptId(input["orderId"], "الطلبية"); Row? o = null;
            if (orderId != null)
            {
                o = db.Get("SELECT * FROM orders WHERE id = ?", orderId);
                if (o == null || (u.BranchId != null && o.N("branch_id") != u.BranchId)) throw new AppError("الطلبية غير موجودة");
                if (kind != (o.S("kind") == "purchase_order" ? "purchase" : "sale")) throw new AppError("نوع الفاتورة لا يناسب الطلبية");
                if (o.B("closed")) throw new AppError("الطلبية مغلقة");
            }
            var costs = new Dictionary<long, double>(); long Cost(DocLine l, long qty) => costs.TryGetValue(l.ItemId, out var each) ? (long)Math.Round(each * qty) : CostOf(l.Item, qty);
            var lines = raw.Select(r =>
            {
                var l = DocLine.Read(db, r);
                l.OrderLine = OptId(r["orderLineId"], "سطر الطلبية");
                long? agreed = l.OrderLine != null && db.Val("SELECT COALESCE(l.tax_bp, o.tax_bp) AS v FROM order_lines l JOIN orders o ON o.id = l.order_id WHERE l.id = ?", l.OrderLine) is long and not 0 and var v ? (long)v : null;
                l.Bp = TaxRate(db, u, l.Item, r["taxBp"], input["taxBp"], account, agreed, type.B("noTax"));
                if (l.OrderLine != null && !db.Any("SELECT 1 FROM order_lines WHERE id = ? AND order_id = ? AND item_id = ?", l.OrderLine, orderId, l.ItemId)) throw new AppError("السطر لا يتبع الطلبية");
                l.Net = Taxes.Without(l.Amount, l.Bp, included);
                return l;
            }).ToList();
            if (sales) { costs = Costs.At(db, lines.Select(l => l.ItemId).ToList(), date); foreach (var l in lines) l.Cost = Cost(l, l.BaseQty); }
            long gross = Int(lines.Sum(l => l.Amount), "المجموع"), discount = Int(input["discount"] ?? 0L, "الخصم", 0, gross);
            if (kind == "sale") Pricing.Check(db, u, lines, discount, account, date, o, type.N("levelId"));
            ItemCards.Check(db, kind, lines, discount, warehouse, account, date, type.N("levelId"));
            var taxes = Taxes.Of(lines.Select(l => (l.Amount, l.Bp)).ToList(), discount, included); long tax = taxes.Tax, total = Int(taxes.Total, "الإجمالي", 1), net = total - tax;
            var taxBp = lines.All(l => l.Bp == lines[0].Bp) ? lines[0].Bp : 0;
            var split = input["split"] as Split; var card = split?.Card ?? 0; var paid = split != null ? Int(split.Paid(total), "المدفوع", card, total) : Int(input["paid"] ?? (account != null && pay == "credit" ? 0 : total), "المدفوع", 0, total);
            Types.Check(type, date, warehouse, account, paid, total);
            if (account == null && paid < total) throw new AppError("اختر الزبون أو المورد لأن الفاتورة غير مدفوعة بالكامل");
            if (u.CashAccountId == null && input.B("cashAccountId")) u.Need("all_accounts");
            var cards = card > 0 ? Ledger.Postable(db, split!.CardAccount ?? throw new AppError("لا يوجد حساب للبطاقات في نقطة البيع"), "حساب البطاقات") : 0;
            long? cash = card > 0 && card == paid ? cards : paid != 0 ? Ledger.Postable(db, u.CashAccountId ?? OptId(input["cashAccountId"], "الصندوق") ?? type.N("cashId") ?? Ledger.RoleFor(db, "cash", branch), "الصندوق") : null;

            long bTotal = Ledger.ToBase(total, cur.Rate), bTax = Ledger.ToBase(tax, cur.Rate), bPaid = Ledger.ToBase(paid, cur.Rate), bNet = bTotal - bTax;
            if (!sales)
            {
                // Spread the invoice discount over the lines; the last line takes the rounding difference.
                var left = bNet; var worth = lines.Sum(l => l.Net);
                foreach (var l in lines) { l.Cost = l == lines[^1] ? left : worth != 0 ? MulDiv(bNet, l.Net, worth) : 0; left -= l.Cost; }
            }
            long cost = lines.Sum(l => l.Cost), profit = !sales ? 0 : kind == "sale" ? bNet - cost : cost - bNet, number = Types.NextNumber(db, type);

            // sign > 0: the party owes us (sale, purchase return)
            var sign = -stockSign;
            var entry = new List<Line> { Line.Side(type["mainId"] != null ? Ledger.Postable(db, type["mainId"], "حساب المواد") : Ledger.RoleFor(db, kind == "sale" ? "sales" : kind, branch), -sign * bNet, -sign * net) };
            if (tax != 0) entry.Add(Line.Side(Ledger.Role(db, "tax"), -sign * bTax, -sign * tax));
            if (account != null) entry.Add(Line.Side(account.Value, sign * bTotal, sign * total));
            if (cash != null)
            {
                // Part on a card, which only a point of sale does, and always in the base currency.
                if (card > 0 && card < paid) { entry.Add(Line.Side(cash.Value, sign * (paid - card), sign * (paid - card))); entry.Add(Line.Side(cards, sign * card, sign * card)); }
                else entry.Add(Line.Side(cash.Value, sign * bPaid, sign * paid));
                if (account != null) entry.Add(Line.Side(account.Value, -sign * bPaid, -sign * paid));
            }
            var title = $"فاتورة {KINDS[kind]} {number}";
            var j = Ledger.Post(db, new(date, kind, Str(number), memo != "" ? $"{title} - {memo}" : title, branch, cur.Id, cur.Rate, u), entry);
            var id = db.Insert("""
                INSERT INTO invoices (client_key, request_hash, kind, number, date, branch_id, warehouse_id, account_id, cash_account_id, currency_id, rate,
                  gross, discount, tax_bp, tax, total, paid, cost, profit, memo, user_id, journal_id, order_id, tax_included, type_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                """, key, hash, kind, number, date, branch, warehouse, account, cash, cur.Id, cur.Rate, gross, discount, taxBp, tax, total, paid, cost, profit, memo, u.Id, j, orderId, included, type["id"]);
            long leftNet = bNet, leftTax = bTax;
            foreach (var g in taxes.Groups)
            {
                var last = g == taxes.Groups[^1]; long n = last ? leftNet : Ledger.ToBase(g.Net, cur.Rate), t = last ? leftTax : Ledger.ToBase(g.Tax, cur.Rate);
                leftNet -= n; leftTax -= t;
                db.Run("INSERT INTO invoice_taxes VALUES (?,?,?,?,?,?)", id, g.Bp, g.Net, g.Tax, n, t);
            }
            var warnings = new List<string>();
            foreach (var l in lines)
            {
                var line = db.Insert("INSERT INTO invoice_lines (invoice_id, item_id, unit_id, unit_name, qty, base_qty, price, discount, amount, cost, order_line_id, gift, offer_id, tax_bp, note) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                    id, l.ItemId, l.UnitId, l.Unit["name"], l.Qty, l.BaseQty, l.Price, l.Discount, l.Amount, l.Cost, l.OrderLine, l.Gift, l.Offer, l.Bp, l.Note);
                var taken = stockSign < 0 ? Lots.Out(db, l.Item, warehouse, l.BaseQty, l.Input, date, kind == "sale") : (Lots: Lots.In(db, l.Item, l.BaseQty, l.Input, kind == "purchase"), Warning: null);
                if (Move(db, date, warehouse, l.Item, stockSign * l.BaseQty, title, u, id, line, orderId, stockSign < 0 ? Negate(taken.Lots) : taken.Lots) is { } w) warnings.Add(w);
                if (taken.Warning != null) warnings.Add(taken.Warning);
                if (kind == "purchase") db.Run("UPDATE items SET cost_qty = cost_qty + ?1, cost_value = cost_value + ?2, buy_price = CASE WHEN ?3 > 0 THEN ?3 ELSE buy_price END WHERE id = ?4", l.BaseQty, l.Cost, MulDiv(l.Cost, 1000, l.BaseQty - l.GiftBase), l.ItemId);
                if (kind == "sale" && l.Item.L("cost_qty") > 0)
                {
                    // A gift is a separate permission, so the price is held against the goods that were paid for.
                    var sold = Ledger.ToBase(l.Net, cur.Rate);
                    if (!u.Can("below_cost") && sold < Cost(l, l.BaseQty - l.GiftBase)) throw new AppError($"{l.Name}: السعر أقل من المسموح لك", 403);
                    if (u.Can("cost") && sold < l.Cost) warnings.Add($"بيع بأقل من التكلفة: {l.Name}");
                }
            }
            if (account != null && sign > 0 && db.Get("SELECT credit_limit, alert_limit, no_credit FROM parties WHERE account_id = ?", account) is { } p)
            {
                var balance = Ledger.Balance(db, account.Value); long limit = p.L("credit_limit"); var over = limit > 0 && balance > limit; var later = kind == "sale" && total > paid;
                if (later && over && !u.Can("credit_over")) throw new AppError($"الفاتورة تتجاوز سقف دين العميل ({M(limit)})", 403);
                if (later && p.B("no_credit"))
                {
                    if (!u.Can("credit_over")) throw new AppError("بطاقة هذا العميل تمنع البيع الآجل", 403);
                    warnings.Add("بطاقة هذا العميل تمنع البيع الآجل");
                }
                if (over) warnings.Add("تجاوز العميل سقف الدين");
                else if (p.L("alert_limit") > 0 && balance > p.L("alert_limit")) warnings.Add($"رصيد العميل {M(balance)}، وتجاوز حد التنبيه");
            }
            Costs.Follow(db, lines.Select(l => l.ItemId).Distinct().ToList());
            db.Log(u, $"إضافة فاتورة {KINDS[kind]}", Str(number));
            return new Row { ["id"] = id, ["number"] = number, ["total"] = total, ["warnings"] = warnings, ["repeated"] = false };
        });
    }

    public static object VoidInvoice(Db db, User u, long id, Row input)
    {
        u.NeedVoid(KINDS.Keys);
        var date = Day(input["date"]);
        return db.Tx(() =>
        {
            var inv = db.Get("SELECT * FROM invoices WHERE id = ?", id) ?? throw new AppError("الفاتورة غير موجودة"); var kind = inv.S("kind"); var warehouse = inv.L("warehouse_id");
            u.Need($"void_{kind}");
            if (u.BranchId != null && inv.N("branch_id") != u.BranchId) throw new AppError("الفاتورة تتبع فرعًا آخر", 403);
            if (inv["void_journal_id"] != null) throw new AppError("الفاتورة ملغاة من قبل");
            var warnings = new List<string>(); var back = kind is "sale" or "purchase_return" ? 1 : -1;
            foreach (var l in db.All("SELECT * FROM invoice_lines WHERE invoice_id = ?", id))
            {
                var item = GetItem(db, l["item_id"]); var lots = Lots.Reverse(db, l.L("id"), item, warehouse);
                if (Move(db, date, warehouse, item, back * l.L("base_qty"), $"إلغاء فاتورة {KINDS[kind]} {inv["number"]}", u, id, lots: lots, check: false) is { } w) warnings.Add(w);
                if (kind == "purchase") db.Run("UPDATE items SET cost_qty = cost_qty - ?, cost_value = cost_value - ? WHERE id = ?", l["base_qty"], l["cost"], l["item_id"]);
            }
            db.Run("UPDATE plans SET closed = 1 WHERE invoice_id = ?", id);
            db.Run("UPDATE invoices SET void_journal_id = ? WHERE id = ?", Ledger.Reverse(db, u, inv.L("journal_id"), date), id);
            Costs.Follow(db, db.All("SELECT DISTINCT item_id FROM invoice_lines WHERE invoice_id = ?", id).Select(l => l.L("item_id")).ToList());
            db.Log(u, $"إلغاء فاتورة {KINDS[kind]}", $"{inv["number"]}");
            return new Row { ["id"] = id, ["warnings"] = warnings };
        });
    }

    static Row HideCost(User u, Row r) => u.Can("cost") ? r : r.Without("cost", "profit");
    public static object Invoices(Db db, User u, Row q)
    {
        var kind = KindOf(q["kind"]);
        u.Need($"view_{kind}");
        var w = Words(q["q"]);
        return db.All($"""
            SELECT i.id, i.number, i.date, i.total, i.paid, i.profit, c.code AS currency, i.memo, b.name AS branch, t.name AS type,
              COALESCE(a.name, 'نقدي') AS party, i.void_journal_id IS NOT NULL AS void
            FROM invoices i JOIN invoice_types t ON t.id = i.type_id LEFT JOIN accounts a ON a.id = i.account_id LEFT JOIN branches b ON b.id = i.branch_id JOIN currencies c ON c.id = i.currency_id
            WHERE i.kind = ? AND (? IS NULL OR i.branch_id = ?) AND (? = 0 OR i.user_id = ?) {Match("(i.number || ' ' || COALESCE(a.search, ''))", w)}
            ORDER BY i.id DESC LIMIT 200
            """, Args(kind, u.BranchId, u.BranchId, u.Own, u.Id, w)).Select(r => HideCost(u, r)).ToList();
    }
    public static object Invoice(Db db, User u, long id, Row _)
    {
        var i = db.Get("""
            SELECT i.*, a.name AS party, a.code AS party_code, p.phone AS party_phone, p.address AS party_address, p.tax_number AS party_tax, p.tax_exempt, p.price_level_id AS level, b.name AS branch, w.name AS warehouse, c.code AS currency, c.name AS currency_name, t.name AS type, t.options AS type_options, us.name AS user, o.number AS order_number, o.kind AS order_kind
            FROM invoices i JOIN invoice_types t ON t.id = i.type_id LEFT JOIN orders o ON o.id = i.order_id LEFT JOIN accounts a ON a.id = i.account_id LEFT JOIN parties p ON p.account_id = a.id LEFT JOIN branches b ON b.id = i.branch_id JOIN warehouses w ON w.id = i.warehouse_id
            JOIN currencies c ON c.id = i.currency_id LEFT JOIN users us ON us.id = i.user_id WHERE i.id = ?
            """, id);
        if (i == null || (u.BranchId != null && i.N("branch_id") != u.BranchId) || (u.OwnDocs && i.N("user_id") != u.Id)) throw new AppError("الفاتورة غير موجودة", 404);
        u.Need($"view_{i.S("kind")}");
        var type = Js.ParseRow(i.S("type_options"));
        i["print"] = new Row { ["title"] = type.S("printName") != "" ? type.S("printName") : i.S("type"), ["paper"] = type.S("paper"), ["copies"] = type.L("copies") };
        i.Without("client_key", "request_hash", "type_options");
        object? Near(string sign, string order) => db.Val($"SELECT id FROM invoices WHERE kind = ? AND id {sign} ? AND (? IS NULL OR branch_id = ?) AND (? = 0 OR user_id = ?) ORDER BY id {order} LIMIT 1", i["kind"], id, u.BranchId, u.BranchId, u.Own, u.Id);
        i["previous"] = Near("<", "DESC"); i["next"] = Near(">", "ASC");
        if (u.Can("reports")) i["entry"] = db.All("SELECT a.code, a.name, l.debit, l.credit FROM journal_lines l JOIN accounts a ON a.id = l.account_id WHERE l.journal_id = ? ORDER BY l.id", i["journal_id"]);
        i["taxes"] = db.All("SELECT bp, net, tax FROM invoice_taxes WHERE invoice_id = ? ORDER BY bp DESC", id);
        if (i["account_id"] != null && (u.Can("reports") || u.Can("balance")))
        {
            long Sum(string where, params object?[] v) => db.Num($"SELECT COALESCE(SUM(l.debit - l.credit), 0) AS v FROM journal_lines l JOIN journal j ON j.id = l.journal_id WHERE l.account_id = ? AND {where}", Args(i["account_id"], v));
            var before = Sum("(j.date < ? OR (j.date = ? AND j.id < ?))", i["date"], i["date"], i["journal_id"]);
            i["balance_before"] = before; i["balance_after"] = before + Sum("j.id = ?", i["journal_id"]);
        }
        i["lines"] = db.All("SELECT l.*, t.name, t.code, o.name AS offer FROM invoice_lines l JOIN items t ON t.id = l.item_id LEFT JOIN offers o ON o.id = l.offer_id WHERE invoice_id = ? ORDER BY l.id", id)
            .Select(l => HideCost(u, l.With("lots", db.All("SELECT code, expiry, ABS(qty) AS qty FROM lot_moves WHERE line_id = ? ORDER BY id", l["id"])))).ToList();
        return HideCost(u, i);
    }
    /// <summary>Totals per day and invoice type, in the base currency.</summary>
    public static object Daily(Db db, User u, Row q)
    {
        u.Need("stock_reports");
        return db.All("""
            SELECT i.date, i.kind, COUNT(*) AS n, SUM(l.v) AS total, SUM(i.profit) AS profit FROM invoices i
            JOIN (SELECT journal_id, MAX(debit + credit) AS v FROM journal_lines GROUP BY journal_id) l ON l.journal_id = i.journal_id
            WHERE i.void_journal_id IS NULL AND i.date BETWEEN ? AND ? AND (? IS NULL OR i.branch_id = ?) GROUP BY 1, 2 ORDER BY 1 DESC, 2
            """, Day(q["from"]), Day(q["to"]), u.BranchId, u.BranchId).Select(r => HideCost(u, r)).ToList();
    }
}
