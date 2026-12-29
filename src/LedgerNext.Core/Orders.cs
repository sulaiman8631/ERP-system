namespace LedgerNext;

/// <summary>Orders and quotations, and Crystal's archive.</summary>
public static class Orders
{
    static readonly Dictionary<string, string> KINDS = new() { ["sale_order"] = "طلبية بيع", ["quote"] = "عرض سعر", ["purchase_order"] = "طلبية شراء" };
    static string KindOf(object? v) => OneOf(v, KINDS.Keys, "نوع الطلبية");
    static string PermOf(string k) => k == "purchase_order" ? "purchase" : "order";

    // Quantity invoiced so far, ignoring void invoices
    const string DELIVERED = """
        SELECT l.order_line_id, SUM(l.base_qty) AS done, SUM(l.base_qty * l.gift / (l.qty + l.gift)) AS gift_done FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
        WHERE l.order_line_id IS NOT NULL AND i.void_journal_id IS NULL GROUP BY l.order_line_id
        """;
    const string STATUS = "CASE WHEN o.closed = 1 THEN 'closed' WHEN s.missing = 0 THEN 'done' WHEN s.done > 0 THEN 'partial' ELSE 'open' END";
    const string PROGRESS = $"""
        SELECT l.order_id, SUM(COALESCE(d.done, 0) < l.base_qty) AS missing, SUM(COALESCE(d.done, 0)) AS done
        FROM order_lines l LEFT JOIN ({DELIVERED}) d ON d.order_line_id = l.id GROUP BY l.order_id
        """;

    /// <summary>Adds an order, or replaces one that has not been invoiced yet.</summary>
    public static object Save(Db db, User u, Row input)
    {
        var kind = KindOf(input["kind"]);
        u.Need(PermOf(kind));
        var id = OptId(input["id"], "الطلبية"); string key = Text(input["clientKey"], "مفتاح النموذج", true, 80), date = Day(input["date"]), memo = Text(input["memo"], "البيان", false);
        var raw = Lst(input["lines"], "مواد");
        if (id == null || date != db.Val("SELECT date FROM orders WHERE id = ?", id) as string) u.CheckDate(date);
        var reserve = kind == "sale_order" && input.B("reserve");
        var hash = Ledger.RequestHash(kind, date, memo, input["branchId"], input["warehouseId"], input["accountId"], input["currencyId"], input["rate"], input["discount"], input["taxBp"],
            raw.Select(l => P(l["itemId"], l["unitId"], l["qty"], l["price"], l["discount"], l["gift"], l["offerId"], l["taxBp"], l["note"])), input["taxIncluded"], input.B("reserve"));
        return db.Tx(() =>
        {
            if (id == null && Ledger.Repeated(db.Get("SELECT id, number, request_hash FROM orders WHERE client_key = ?", key), hash) is { } seen) return seen;
            var cur = Ledger.Currency(db, input); var branch = Ledger.BranchFor(db, u, input["branchId"]); var warehouse = Trade.WarehouseFor(db, u, input["warehouseId"]);
            long? account = input.B("accountId") ? Ledger.Postable(db, input["accountId"], "الطرف") : null;
            if (account == null && kind != "quote") throw new AppError(kind == "purchase_order" ? "اختر المورد" : "اختر الزبون");
            var included = input.Has("taxIncluded") ? input.True("taxIncluded") : Options.Tax(db).B("included");
            var lines = raw.Select(r => { var l = DocLine.Read(db, r); l.Bp = Trade.TaxRate(db, u, l.Item, r["taxBp"], input["taxBp"], account); return l; }).ToList();
            long gross = Int(lines.Sum(l => l.Amount), "المجموع"), discount = Int(input["discount"] ?? 0L, "الخصم", 0, gross), taxBp = lines.All(l => l.Bp == lines[0].Bp) ? lines[0].Bp : 0;
            if (kind != "purchase_order") Pricing.Check(db, u, lines, discount, account, date);
            var total = Taxes.Of(lines.Select(l => (l.Amount, l.Bp)).ToList(), discount, included).Total;
            long order, number;
            if (id != null)
            {
                var o = Mine(db, u, id.Value);
                if (o.S("status") != "open") throw new AppError("لا يمكن تعديل طلبية مغلقة أو صدرت لها فاتورة");
                if (o.S("kind") != kind) throw new AppError("لا يمكن تغيير نوع الطلبية");
                if (o.N("version") != input.N("version")) throw new AppError("عدّل مستخدم آخر هذه الطلبية. افتحها من جديد");
                db.Run("UPDATE orders SET date=?, branch_id=?, warehouse_id=?, account_id=?, currency_id=?, rate=?, discount=?, tax_bp=?, total=?, memo=?, reserve=?, tax_included=?, version=version+1 WHERE id=?",
                    date, branch, warehouse, account, cur.Id, cur.Rate, discount, taxBp, total, memo, reserve, included, id);
                // Void invoices may still point at the old lines; they keep their own copy of the details.
                db.Run("UPDATE invoice_lines SET order_line_id = NULL WHERE order_line_id IN (SELECT id FROM order_lines WHERE order_id = ?)", id);
                db.Run("DELETE FROM order_lines WHERE order_id = ?", id);
                order = id.Value; number = o.L("number");
            }
            else
            {
                number = db.Num("SELECT COALESCE(MAX(number), 0) + 1 AS n FROM orders WHERE kind = ?", kind);
                order = db.Insert("""
                    INSERT INTO orders (client_key, request_hash, kind, number, date, branch_id, warehouse_id, account_id, currency_id, rate, discount, tax_bp, total, memo, user_id, reserve, tax_included)
                    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                    """, key, hash, kind, number, date, branch, warehouse, account, cur.Id, cur.Rate, discount, taxBp, total, memo, u.Id, reserve, included);
            }
            foreach (var l in lines) db.Run("INSERT INTO order_lines (order_id, item_id, unit_id, unit_name, qty, base_qty, price, discount, amount, gift, offer_id, tax_bp, note) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
                order, l.ItemId, l.UnitId, l.Unit["name"], l.Qty, l.BaseQty, l.Price, l.Discount, l.Amount, l.Gift, l.Offer, l.Bp, l.Note);
            db.Log(u, $"{(id != null ? "تعديل" : "إضافة")} {KINDS[kind]}", Str(number));
            // Say what the reservation cannot cover, but take the order: goods may still arrive.
            var warnings = new List<string>();
            if (reserve) foreach (var g in lines.GroupBy(l => l.ItemId))
            {
                long free = Trade.StockOf(db, warehouse, g.Key) - Trade.Reserved(db, g.Key, warehouse, order), want = g.Sum(l => l.BaseQty);
                if (want > free) warnings.Add($"«{g.First().Name}»: المطلوب {M(want)}، والمتاح للحجز {M(Math.Max(0, free))}");
            }
            return new Row { ["id"] = order, ["number"] = number, ["warnings"] = warnings, ["repeated"] = false };
        });
    }
    static Row Mine(Db db, User u, long id)
    {
        var o = db.Get($"""
            SELECT o.*, {STATUS} AS status, a.name AS party, a.code AS party_code, p.phone AS party_phone, p.address AS party_address, p.tax_number AS party_tax, p.tax_exempt, p.price_level_id AS level, b.name AS branch, w.name AS warehouse, c.code AS currency, c.name AS currency_name, us.name AS user
            FROM orders o JOIN ({PROGRESS}) s ON s.order_id = o.id LEFT JOIN accounts a ON a.id = o.account_id LEFT JOIN parties p ON p.account_id = o.account_id LEFT JOIN branches b ON b.id = o.branch_id
            JOIN warehouses w ON w.id = o.warehouse_id JOIN currencies c ON c.id = o.currency_id LEFT JOIN users us ON us.id = o.user_id WHERE o.id = ?
            """, id);
        return o == null || (u.BranchId != null && o.N("branch_id") != u.BranchId) || (u.OwnDocs && o.N("user_id") != u.Id) ? throw new AppError("الطلبية غير موجودة", 404) : o;
    }
    public static object Show(Db db, User u, long id, Row _)
    {
        var o = Mine(db, u, id);
        u.Need(o.S("kind") == "purchase_order" ? "view_purchase" : "view_order");
        o.Without("client_key", "request_hash");
        var lines = db.All($"""
            SELECT l.*, t.name, t.code, x.factor, COALESCE(d.done, 0) AS done, COALESCE(d.gift_done, 0) AS gift_done, f.name AS offer FROM order_lines l LEFT JOIN offers f ON f.id = l.offer_id JOIN items t ON t.id = l.item_id JOIN item_units x ON x.id = l.unit_id
            LEFT JOIN ({DELIVERED}) d ON d.order_line_id = l.id WHERE l.order_id = ? ORDER BY l.id
            """, id);
        foreach (var l in lines)
        {
            long all = Math.Max(0, l.L("base_qty") - l.L("done")), gift = Math.Min(all, Math.Max(0, MulDiv(l.L("gift"), l.L("factor"), 1000) - l.L("gift_done")));
            l["left"] = MulDiv(all - gift, 1000, l.L("factor")); l["left_gift"] = MulDiv(gift, 1000, l.L("factor"));
        }
        o["lines"] = lines;
        var taxes = Taxes.Of(lines.Select(l => (l.L("amount"), l.N("tax_bp") ?? o.L("tax_bp"))).ToList(), o.L("discount"), o.B("tax_included"));
        o["taxes"] = Enumerable.Reverse(taxes.Groups).Select(g => new Row { ["bp"] = g.Bp, ["net"] = g.Net, ["tax"] = g.Tax }).ToList(); o["tax"] = taxes.Tax;
        o["invoices"] = db.All("SELECT id, number, date, total, void_journal_id IS NOT NULL AS void FROM invoices WHERE order_id = ? ORDER BY id", id);
        return o;
    }
    /// <summary>Closes an order that will not be completed, or opens it again.</summary>
    public static object Close(Db db, User u, long id, Row input)
    {
        var o = Mine(db, u, id);
        u.Need(PermOf(o.S("kind")));
        db.Run("UPDATE orders SET closed = ?, version = version + 1 WHERE id = ?", !input.False("closed"), id);
        db.Log(u, $"{(input.False("closed") ? "إعادة فتح" : "إغلاق")} {KINDS[o.S("kind")]}", $"{o["number"]}");
        return Ledger.OK;
    }
    public static object List(Db db, User u, Row q)
    {
        var kind = KindOf(q["kind"]); var w = Words(q["q"]);
        u.Need(kind == "purchase_order" ? "view_purchase" : "view_order");
        return db.All($"""
            SELECT * FROM (SELECT o.id, o.number, o.date, o.total, o.memo, a.name AS party, a.search, b.name AS branch, us.name AS user, {STATUS} AS status
              FROM orders o JOIN ({PROGRESS}) s ON s.order_id = o.id LEFT JOIN accounts a ON a.id = o.account_id LEFT JOIN branches b ON b.id = o.branch_id LEFT JOIN users us ON us.id = o.user_id
              WHERE o.kind = ? AND (? IS NULL OR o.branch_id = ?) AND (? = 0 OR o.user_id = ?))
            WHERE (? = 1 OR status IN ('open', 'partial')) {Match("(number || ' ' || COALESCE(search, ''))", w)} ORDER BY date DESC, id DESC LIMIT 200
            """, Args(kind, u.BranchId, u.BranchId, u.Own, u.Id, q.B("all"), w)).Select(r => r.Without("search")).ToList();
    }
    /// <summary>What open sale orders still need, against the stock and what is on order from suppliers.</summary>
    public static object Demand(Db db, User u, Row _)
    {
        u.Need("order");
        static string Need(string kind) => $"""
            SELECT l.item_id, o.warehouse_id, SUM(MAX(0, l.base_qty - COALESCE(d.done, 0))) AS q FROM order_lines l JOIN orders o ON o.id = l.order_id
            LEFT JOIN ({DELIVERED}) d ON d.order_line_id = l.id WHERE o.kind = '{kind}' AND o.closed = 0 GROUP BY 1, 2
            """;
        return db.All($"""
            SELECT i.code, i.name, w.name AS warehouse, n.q AS needed, COALESCE(s.qty, 0) AS stock, COALESCE(p.q, 0) AS coming,
              (SELECT name FROM item_units WHERE item_id = i.id AND factor = 1000 LIMIT 1) AS unit
            FROM ({Need("sale_order")}) n JOIN items i ON i.id = n.item_id JOIN warehouses w ON w.id = n.warehouse_id
            LEFT JOIN stock s ON s.item_id = n.item_id AND s.warehouse_id = n.warehouse_id LEFT JOIN ({Need("purchase_order")}) p ON p.item_id = n.item_id AND p.warehouse_id = n.warehouse_id
            WHERE n.q > 0 AND (? IS NULL OR n.warehouse_id = ?) ORDER BY (COALESCE(s.qty, 0) - n.q), i.name
            """, u.WarehouseId, u.WarehouseId);
    }

    // ---------- Crystal's archive ----------

    public static object OldDocs(Db db, User u, Row q)
    {
        u.Need("reports");
        var w = Words(q["q"]);
        return db.All($"""
            SELECT d.id, d.type_name, d.number, d.date, d.total, d.memo, d.uninvoiced, a.name AS party FROM old_docs d LEFT JOIN accounts a ON a.id = d.account_id
            WHERE d.kind = ? AND (? = 0 OR d.uninvoiced = 1) {Match("(d.number || ' ' || COALESCE(a.search, ''))", w)} ORDER BY d.date DESC, d.id DESC LIMIT 200
            """, Args(OneOf(q["kind"], ["sale", "sale_return", "purchase", "purchase_return", "sale_order", "stock_in", "stock_out", "opening"], "النوع"), q.B("open"), w));
    }
    public static object OldDoc(Db db, User u, long id, Row _)
    {
        u.Need("reports");
        var d = db.Get("SELECT d.*, a.name AS party, p.price_level_id AS level FROM old_docs d LEFT JOIN accounts a ON a.id = d.account_id LEFT JOIN parties p ON p.account_id = d.account_id WHERE d.id = ?", id) ?? throw new AppError("المستند غير موجود", 404);
        d["lines"] = db.All("SELECT l.*, i.code FROM old_lines l LEFT JOIN items i ON i.id = l.item_id WHERE doc_id = ? ORDER BY l.id", id);
        return d;
    }
}
