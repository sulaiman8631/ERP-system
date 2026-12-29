namespace LedgerNext;

/// <summary>Sales, profit, item movement and debt ageing, over the new documents and Crystal's archive together.</summary>
public static class Analysis
{
    /// <summary>Shares a total over weights; the last one takes the rounding difference.</summary>
    static long[] Spread(long total, long[] weights)
    {
        var sum = weights.Sum(); var left = total;
        return weights.Select((w, i) => { var v = i == weights.Length - 1 ? left : sum != 0 ? MulDiv(total, w, sum) : 0; left -= v; return v; }).ToArray();
    }
    /// <summary>Rows that arrive ordered by document, one list for each document.</summary>
    static List<List<Row>> ByDoc(List<Row> rows)
    {
        var docs = new List<List<Row>>();
        foreach (var r in rows) if (docs.Count > 0 && Equals(docs[^1][0]["doc"], r["doc"])) docs[^1].Add(r); else docs.Add([r]);
        return docs;
    }

    /// <summary>
    /// Crystal saved no cost on most sale lines. Those get the last purchase price before the sale, or the first one after it.
    /// A cost of more than twice the sale comes from a purchase entered in the wrong unit, whoever worked it out, so it is not used.
    /// </summary>
    public static (int Crystal, int Estimate, int Unknown) EstimateCosts(Db db)
    {
        db.Exec("UPDATE old_lines SET cost = 0, cost_src = '' WHERE cost_src = 'estimate'");
        var buys = new Dictionary<long, List<(string Date, long Net, long Qty)>>();
        foreach (var doc in ByDoc(db.All("""
            SELECT d.id AS doc, d.date, d.total, l.item_id, l.amount, l.base_qty FROM old_docs d JOIN old_lines l ON l.doc_id = d.id
            WHERE d.kind IN ('purchase', 'opening') ORDER BY d.date, d.id, l.id
            """)))
        {
            var net = Spread(doc[0].L("total"), doc.Select(l => l.L("amount")).ToArray());
            for (var i = 0; i < doc.Count; i++)
            {
                var l = doc[i];
                if (l["item_id"] == null || net[i] <= 0 || l.L("base_qty") <= 0) continue;
                if (!buys.TryGetValue(l.L("item_id"), out var list)) buys[l.L("item_id")] = list = [];
                list.Add((l.S("date"), net[i], l.L("base_qty")));
            }
        }
        int crystal = 0, estimate = 0, unknown = 0;
        static bool Fits(long cost, Row l) => cost > 0 && (l.L("amount") <= 0 || cost <= 2 * l.L("amount"));
        void Save(long cost, string src, Row l) => db.Run("UPDATE old_lines SET cost = ?, cost_src = ? WHERE id = ?", cost, src, l["id"]);
        foreach (var l in db.All("SELECT l.id, l.item_id, l.amount, l.base_qty, l.cost, d.date FROM old_lines l JOIN old_docs d ON d.id = l.doc_id WHERE d.kind IN ('sale', 'sale_return')"))
        {
            if (Fits(l.L("cost"), l)) { crystal++; continue; }
            long cost = 0;
            if (buys.TryGetValue(l.L("item_id"), out var all) && l.L("base_qty") > 0)
            {
                var n = all.FindLastIndex(b => string.CompareOrdinal(b.Date, l.S("date")) <= 0); var at = all[Math.Max(n, 0)];
                cost = MulDiv(at.Net, l.L("base_qty"), at.Qty);
            }
            if (Fits(cost, l)) { Save(cost, "estimate", l); estimate++; } else { unknown++; if (l.L("cost") != 0) Save(0, "", l); }
        }
        return (crystal, estimate, unknown);
    }

    static readonly string[] BY = ["invoice", "customer", "agent", "group", "item", "type", "warehouse", "day", "month"];
    delegate void Seen(Row doc, Row line, int sign, long net, object? id, string name);
    /// <summary>Walks the lines of sales and returns that pass the filters, new and archived, each with its share of the document's total before tax. Returns the types met.</summary>
    static List<string> EachSale(Db db, User u, Row q, string by, Seen see)
    {
        string from = q.B("from") ? Day(q["from"]) : "", to = q.B("to") ? Day(q["to"]) : "9999";
        long? account = QueryId(q["accountId"], "الحساب"), item = QueryId(q["itemId"], "المادة"), agent = QueryId(q["agentId"], "المندوب"), group = QueryId(q["groupId"], "المجموعة"), warehouse = u.WarehouseId ?? QueryId(q["warehouseId"], "المستودع");
        string[] kinds = ["sale", "sale_return"]; if (q.B("kind")) kinds = [OneOf(q["kind"], kinds, "النوع")];
        var fresh = db.All("""
            SELECT 'n' || i.id AS doc, i.id AS invoice_id, i.kind, t.name AS type, i.number, i.date, i.account_id, i.warehouse_id, i.tax_included, CASE i.kind WHEN 'sale' THEN i.cost + i.profit ELSE i.cost - i.profit END AS total,
              l.item_id, n.name AS item, l.unit_name, l.qty, l.gift, l.base_qty, l.amount, l.tax_bp, l.cost, '' AS cost_src
            FROM invoices i JOIN invoice_types t ON t.id = i.type_id JOIN invoice_lines l ON l.invoice_id = i.id JOIN items n ON n.id = l.item_id
            WHERE i.kind IN ('sale', 'sale_return') AND i.void_journal_id IS NULL AND i.date BETWEEN ? AND ? AND (? IS NULL OR i.branch_id = ?) AND (? = 0 OR i.user_id = ?) ORDER BY i.date, i.id, l.id
            """, from, to, u.BranchId, u.BranchId, u.Own, u.Id);
        foreach (var l in fresh) l["amount"] = Taxes.Without(l.L("amount"), l.L("tax_bp"), l.B("tax_included"));
        // The archive has no branches or users, so whoever is limited to theirs does not see it.
        var old = u.BranchId != null || u.OwnDocs ? [] : db.All("""
            SELECT 'o' || d.id AS doc, d.id AS old_id, d.kind, d.type_name AS type, d.number, d.date, d.account_id, d.warehouse_id, d.total,
              l.item_id, l.item_name AS item, l.unit_name, l.qty, l.gift, l.base_qty, l.amount, COALESCE(c.cost, l.cost) AS cost, COALESCE(c.src, l.cost_src) AS cost_src
            FROM old_docs d LEFT JOIN old_lines l ON l.doc_id = d.id LEFT JOIN old_costs c ON c.line_id = l.id WHERE d.kind IN ('sale', 'sale_return') AND d.date BETWEEN ? AND ? ORDER BY d.date, d.id, l.id
            """, from, to);

        Dictionary<long, string> Names(string table) => db.All($"SELECT id, name FROM {table}").ToDictionary(x => x.L("id"), x => x.S("name"));
        var agents = Names("agents"); var groups = Names("party_groups"); var stores = Names("warehouses");
        static string Named(Dictionary<long, string> all, long? id, string none) => id != null && all.TryGetValue(id.Value, out var n) ? n : none;
        var people = db.All("SELECT a.id, a.name, p.agent_id, p.group_id FROM accounts a LEFT JOIN parties p ON p.account_id = a.id WHERE a.id IN (SELECT account_id FROM parties UNION SELECT account_id FROM invoices UNION SELECT account_id FROM old_docs)").ToDictionary(a => a.L("id"));
        var types = new HashSet<string>();
        foreach (var doc in ByDoc(old).Concat(ByDoc(fresh)))
        {
            var d = doc[0]; var p = d.N("account_id") is { } a ? people.GetValueOrDefault(a) : null; var sign = d.S("kind") == "sale" ? 1 : -1; long? pa = p?.N("agent_id"), pg = p?.N("group_id");
            types.Add(d.S("type"));
            if (!kinds.Contains(d.S("kind")) || (q.B("type") && d.S("type") != q["type"] as string) || (account != null && d.N("account_id") != account) || (warehouse != null && d.N("warehouse_id") != warehouse) || (agent != null && pa != agent) || (group != null && pg != group)) continue;
            var net = Spread(d.L("total"), doc.Select(l => l.L("amount")).ToArray()); var person = p?.S("name") ?? "نقدي";
            for (var i = 0; i < doc.Count; i++)
            {
                var l = doc[i];
                if (item != null && l.N("item_id") != item) continue;
                (object? id, string name) = by switch
                {
                    "invoice" => (d["doc"], person), "customer" => (d["account_id"], person), "agent" => (pa, Named(agents, pa, "بلا مندوب")), "group" => (pg, Named(groups, pg, "بلا مجموعة")),
                    "item" => (l["item_id"], l["item"] as string ?? "بلا مواد"), "type" => (d["type"], d.S("type")), "warehouse" => (d["warehouse_id"], Named(stores, d.N("warehouse_id"), "غير محدد")),
                    "day" => (d["date"], d.S("date")), _ => ((object?)d.S("date")[..7], d.S("date")[..7]),
                };
                see(d, l, sign, net[i], id, name);
            }
        }
        return types.Order(StringComparer.Ordinal).ToList();
    }
    static string KeyOf(string by, object? id, string name) => id?.ToString() ?? $"-{(by == "item" ? name : "")}";
    static void DocInfo(Row r, Row d) { r["number"] = $"{d["number"]}"; r["type"] = d["type"]; r["date"] = d["date"]; if (d.Has("invoice_id")) r["invoice_id"] = d["invoice_id"]; if (d.Has("old_id")) r["old_id"] = d["old_id"]; }
    /// <summary>The lines to show, in their natural order; more would only slow the browser down, and the totals cover everything.</summary>
    static List<Row> Arrange(string by, List<Row> list, string worth, int most = 1000) =>
        by == "invoice" ? list.OrderBy(r => r.S("date"), StringComparer.Ordinal).TakeLast(most).ToList()
        : by is "day" or "month" ? list.OrderBy(r => r.S("id"), StringComparer.Ordinal).Take(most).ToList() : list.OrderByDescending(r => r.L(worth)).Take(most).ToList();

    static readonly string[] MONEY = ["sales", "returns", "unknown", "cost", "estimated", "profit"];
    static Row Zero(string[] keys) => new(keys.ToDictionary(k => k, _ => (object?)0L));
    static void Plus(Row r, string k, long v) => r[k] = r.L(k) + v;

    /// <summary>Profit of sales less returns, before tax, in the base currency. Sales whose cost is unknown are shown apart and never counted as profit.</summary>
    public static object Profits(Db db, User u, Row q)
    {
        u.Need("reports"); u.Need("cost");
        var by = OneOf(q.B("by") ? q["by"] : "invoice", BY, "التجميع"); var rows = new Dictionary<string, (Row Row, HashSet<string> Docs)>(); var total = Zero(MONEY).With("docs", 0L); var seen = ""; var list = new List<Row>();
        var types = EachSale(db, u, q, by, (d, l, sign, net, id, name) =>
        {
            if (seen != d.S("doc")) { seen = d.S("doc"); Plus(total, "docs", 1); }
            var key = KeyOf(by, id, name); long sales = sign * net; var known = l.L("cost") > 0; long cost = known ? sign * l.L("cost") : 0; var guess = l.S("cost_src") == "estimate";
            if (!rows.TryGetValue(key, out var x))
            {
                var n = new Row { ["id"] = id, ["name"] = name }.With(Zero(MONEY)).With("docs", 0L);
                if (by == "invoice") { DocInfo(n, d); if (q.B("detail")) n["items"] = new List<Row>(); }
                if (by == "item") n["qty"] = 0L;
                rows[key] = x = (n, []); list.Add(n);
            }
            var r = x.Row;
            foreach (var (k, v) in new[] { ("sales", sales), ("returns", sign < 0 ? net : 0), ("unknown", known ? 0 : sales), ("cost", cost), ("estimated", guess ? cost : 0), ("profit", known ? sales - cost : 0) }) { Plus(r, k, v); Plus(total, k, v); }
            if (x.Docs.Add(d.S("doc"))) Plus(r, "docs", 1);
            if (by == "item") Plus(r, "qty", sign * l.L("base_qty"));
            (r["items"] as List<Row>)?.Add(new Row { ["name"] = l["item"] ?? "بلا مواد", ["unit_name"] = l["unit_name"], ["qty"] = l.L("qty"), ["gift"] = l.L("gift"), ["sales"] = sales, ["cost"] = known ? cost : null, ["profit"] = known ? sales - cost : null, ["estimated"] = guess });
        });
        var method = Costs.Method(db);
        return new Row { ["rows"] = Arrange(by, list, "profit", q.B("detail") && by == "invoice" ? 300 : 1000), ["count"] = list.Count, ["total"] = total, ["types"] = types }.With(method == "" ? [] : new Row { ["method"] = method });
    }

    /// <summary>
    /// Sales, returns and what is left, before tax. No costs, so the reports permission is enough.
    /// idle: only customers who bought nothing in that many days; it looks at all dates.
    /// </summary>
    public static object Sales(Db db, User u, Row q)
    {
        u.Need("reports");
        var idle = q.B("idle") ? Int(Num(q["idle"]), "عدد الأيام", 1, 3650) : 0; var by = idle != 0 ? "customer" : OneOf(q.B("by") ? q["by"] : "customer", BY, "التجميع"); var split = q.B("months") && by is not ("invoice" or "day" or "month");
        string[] money = ["sales", "returns", "net"]; var months = new SortedSet<string>(StringComparer.Ordinal); var rows = new Dictionary<string, (Row Row, HashSet<string> Docs, HashSet<string> Backs)>();
        var types = EachSale(db, u, idle != 0 ? new Row(q).With(new Row { ["from"] = "", ["to"] = "", ["kind"] = "" }) : q, by, (d, l, sign, net, id, name) =>
        {
            var key = KeyOf(by, id, name); var month = d.S("date")[..7];
            if (!rows.TryGetValue(key, out var x))
            {
                var n = new Row { ["id"] = id, ["name"] = name }.With(Zero(money)).With(new Row { ["docs"] = 0L, ["backs"] = 0L, ["last"] = "" });
                if (by == "invoice") DocInfo(n, d);
                if (by == "item") n["qty"] = 0L;
                if (split) n["months"] = new Row();
                rows[key] = x = (n, [], []);
            }
            var r = x.Row;
            Plus(r, sign > 0 ? "sales" : "returns", net); Plus(r, "net", sign * net); (sign > 0 ? x.Docs : x.Backs).Add(d.S("doc"));
            if (sign > 0 && string.CompareOrdinal(d.S("date"), r.S("last")) > 0) r["last"] = d["date"];
            if (by == "item") Plus(r, "qty", sign * l.L("base_qty"));
            if (split) { months.Add(month); Plus((Row)r["months"]!, month, sign * net); }
        });
        var list = rows.Values.ToList();
        if (idle != 0)
        {
            var now = Today();
            list = list.Where(x => x.Row["id"] != null && x.Row.S("last") != "" && DaysBetween(x.Row.S("last"), now) >= idle).ToList();
            foreach (var x in list)
                x.Row.With("days", DaysBetween(x.Row.S("last"), now)).With(db.Get("SELECT p.phone, p.mobile, p.city, a.active, (SELECT COALESCE(SUM(debit - credit), 0) FROM journal_lines WHERE account_id = a.id) AS balance FROM accounts a LEFT JOIN parties p ON p.account_id = a.id WHERE a.id = ?", x.Row["id"]));
        }
        var total = Zero(money); HashSet<string> docs = [], backs = [];
        foreach (var (r, d, b) in list) { foreach (var k in money) Plus(total, k, r.L(k)); docs.UnionWith(d); backs.UnionWith(b); r["docs"] = d.Count; r["backs"] = b.Count; }
        total["docs"] = docs.Count; total["backs"] = backs.Count;
        return new Row { ["rows"] = Arrange(by, list.Select(x => x.Row).ToList(), "net"), ["count"] = list.Count, ["total"] = total, ["types"] = types, ["months"] = months.ToList() };
    }

    static int SignOf(string kind) => kind switch { "opening" or "sale_return" or "purchase" or "stock_in" => 1, "sale" or "purchase_return" or "stock_out" => -1, _ => 0 };
    /// <summary>
    /// Every movement of one item with its running balance, in the base unit.
    /// Crystal's documents do not always add up to the balance it gave, so the difference is a line of its own and the end is always the real stock.
    /// </summary>
    public static object Movement(Db db, User u, Row q)
    {
        u.Need("stock_reports");
        var id = Int(Num(q["itemId"]), "المادة", 1); string from = q.B("from") ? Day(q["from"]) : "", to = q.B("to") ? Day(q["to"]) : "9999"; var warehouse = u.WarehouseId ?? QueryId(q["warehouseId"], "المستودع");
        var item = db.Get("SELECT i.id, i.code, i.name, (SELECT name FROM item_units WHERE item_id = i.id ORDER BY factor <> 1000, factor LIMIT 1) AS unit FROM items i WHERE i.id = ?", id) ?? throw new AppError("المادة غير موجودة", 404);
        var all = new List<(int Rank, Row Row)>(); var left = new Dictionary<long, long>(); var seeArchive = u.Can("reports"); // warehouse 0: unknown
        foreach (var l in db.All("""
            SELECT d.id AS old_id, d.kind, d.type_name AS type, d.number, d.date, d.memo, d.warehouse_id, d.warehouse, a.name AS party, l.unit_name, l.qty, l.gift, l.base_qty, l.price
            FROM old_lines l JOIN old_docs d ON d.id = l.doc_id LEFT JOIN accounts a ON a.id = d.account_id WHERE l.item_id = ? AND (? IS NULL OR d.warehouse_id = ?) ORDER BY d.date, d.id, l.id
            """, id, warehouse, warehouse))
        {
            var sign = SignOf(l.S("kind"));
            if (sign == 0) continue; // an order moves nothing
            var move = sign * l.L("base_qty"); var w = l.L("warehouse_id");
            left[w] = left.GetValueOrDefault(w) - move;
            var row = new Row { ["date"] = l["date"], ["kind"] = l["kind"], ["type"] = l["type"], ["number"] = l["number"], ["warehouse"] = l["warehouse"], ["move"] = move, ["unit_name"] = l["unit_name"], ["qty"] = l["qty"], ["gift"] = l["gift"] };
            if (seeArchive) row.With(new Row { ["old_id"] = l["old_id"], ["party"] = l["party"], ["price"] = l["price"], ["memo"] = l["memo"] });
            all.Add((0, row));
        }
        var archived = left.Keys.ToHashSet(); var imported = db.Setting("imported_at") is var s and not "" ? s : all.Count > 0 ? all[^1].Row.S("date") : "";
        var invoices = new Dictionary<long, (Row Info, List<Row> Lines)>(); var at = new Dictionary<long, int>();
        foreach (var m in db.All("""
            SELECT m.id, m.date, m.memo, m.qty, m.warehouse_id, m.invoice_id, m.user_id, w.name AS warehouse FROM stock_moves m JOIN warehouses w ON w.id = m.warehouse_id
            WHERE m.item_id = ? AND (? IS NULL OR m.warehouse_id = ?) ORDER BY m.id
            """, id, warehouse, warehouse))
        {
            if (m["user_id"] == null && m["invoice_id"] == null) { left[m.L("warehouse_id")] = left.GetValueOrDefault(m.L("warehouse_id")) + m.L("qty"); imported = m.S("date"); continue; }
            var row = new Row { ["date"] = m["date"], ["kind"] = "stock", ["type"] = m["memo"], ["number"] = "", ["warehouse"] = m["warehouse"], ["move"] = m["qty"] };
            if (m.N("invoice_id") is { } inv)
            {
                if (!invoices.TryGetValue(inv, out var i)) invoices[inv] = i = (db.Get("""
                    SELECT i.kind, i.number, i.memo, i.branch_id, i.user_id, t.name AS type, COALESCE(a.name, 'نقدي') AS party, c.code AS currency, c.id AS currency_id FROM invoices i JOIN invoice_types t ON t.id = i.type_id JOIN currencies c ON c.id = i.currency_id
                    LEFT JOIN accounts a ON a.id = i.account_id WHERE i.id = ?
                    """, inv)!, db.All("SELECT unit_name, qty, gift, price FROM invoice_lines WHERE invoice_id = ? AND item_id = ? ORDER BY id", inv, id));
                // The moves follow the invoice's lines; a second round is its cancellation.
                var n = at.GetValueOrDefault(inv); at[inv] = n + 1; var (info, lines) = i; var l = lines[n % lines.Count];
                row.With(new Row { ["kind"] = info["kind"], ["type"] = n >= lines.Count ? $"إلغاء {info.S("type")}" : info["type"], ["number"] = $"{info["number"]}", ["unit_name"] = l["unit_name"], ["qty"] = l["qty"], ["gift"] = l["gift"] });
                if (u.Can($"view_{info.S("kind")}") && (u.BranchId == null || info.N("branch_id") == u.BranchId) && (!u.OwnDocs || info.N("user_id") == u.Id))
                    row.With(new Row { ["invoice_id"] = inv, ["party"] = info["party"], ["price"] = l["price"], ["currency"] = info.L("currency_id") == 1 ? "" : info["currency"], ["memo"] = info["memo"] });
            }
            all.Add((2, row));
        }
        var stores = db.All("SELECT id, name FROM warehouses").ToDictionary(w => w.L("id"), w => w.S("name"));
        foreach (var (w, move) in left) if (move != 0) all.Add((1, new Row { ["date"] = imported, ["kind"] = "balance", ["type"] = archived.Contains(w) ? "فرق رصيد كريستال" : "رصيد مستورد من كريستال", ["number"] = "", ["warehouse"] = stores.GetValueOrDefault(w, ""), ["move"] = move, ["unexplained"] = archived.Contains(w) }));
        long balance = 0, opening = 0, into = 0, gone = 0; var shown = new List<Row>();
        foreach (var (_, r) in all.OrderBy(x => x.Row.S("date"), StringComparer.Ordinal).ThenBy(x => x.Rank))
        {
            var move = r.L("move"); balance += move;
            if (string.CompareOrdinal(r.S("date"), from) < 0) opening = balance;
            else if (string.CompareOrdinal(r.S("date"), to) <= 0) { shown.Add(r.With("balance", balance)); if (move > 0) into += move; else gone -= move; }
        }
        var stock = db.Num("SELECT COALESCE(SUM(qty), 0) AS v FROM stock WHERE item_id = ? AND (? IS NULL OR warehouse_id = ?)", id, warehouse, warehouse);
        return new Row { ["item"] = item, ["opening"] = opening, ["lines"] = shown, ["in"] = into, ["out"] = gone, ["closing"] = opening + into - gone, ["stock"] = stock };
    }

    /// <summary>
    /// One line for each item: what it began with, what came in and went out by kind, and what is left, in the base unit.
    /// Built from the same documents as Movement(), so each line ends where that report ends. A cancelled invoice is taken off its own column.
    /// </summary>
    public static object Movements(Db db, User u, Row q)
    {
        u.Need("stock_reports");
        string from = q.B("from") ? Day(q["from"]) : "", to = q.B("to") ? Day(q["to"]) : "9999"; var warehouse = u.WarehouseId ?? QueryId(q["warehouseId"], "المستودع"); var words = Words(q["q"]); var cost = u.Can("cost");
        var list = db.All($"""
            SELECT i.id, i.code, i.name, i.cost_qty, i.cost_value, (SELECT name FROM item_units WHERE item_id = i.id ORDER BY factor <> 1000, factor LIMIT 1) AS unit,
              (SELECT COALESCE(SUM(qty), 0) FROM stock WHERE item_id = i.id AND (?1 IS NULL OR warehouse_id = ?1)) AS stock FROM items i WHERE 1 {Match("i.search", words)} ORDER BY i.name
            """, Args(warehouse, words)).Select(i => (Cost: i, Row: new Row { ["id"] = i["id"], ["code"] = i["code"], ["name"] = i["name"], ["unit"] = i["unit"], ["stock"] = i["stock"] }
                .With(Zero(["opening", "purchase", "sale_return", "in", "sale", "purchase_return", "out", "unexplained"])).With("moved", false))).ToList();
        var items = list.ToDictionary(x => x.Row.L("id"), x => x.Row);
        void Place(long id, string kind, long move, string date)
        {
            if (!items.TryGetValue(id, out var r) || string.CompareOrdinal(date, to) > 0 || move == 0) return;
            if (string.CompareOrdinal(date, from) < 0 || kind == "opening") { Plus(r, "opening", move); return; }
            r["moved"] = true;
            if (kind is "sale" or "purchase_return") Plus(r, kind, -move); else if (kind is "purchase" or "sale_return") Plus(r, kind, move); else if (move > 0) Plus(r, "in", move); else Plus(r, "out", -move);
        }
        var left = new Dictionary<(long Item, long Store), (long Move, string Date, bool Archived)>();
        foreach (var l in db.All("""
            SELECT l.item_id, d.kind, d.warehouse_id, d.date, SUM(l.base_qty) AS qty FROM old_lines l JOIN old_docs d ON d.id = l.doc_id
            WHERE l.item_id IS NOT NULL AND d.kind <> 'sale_order' AND (?1 IS NULL OR d.warehouse_id = ?1) GROUP BY 1, 2, 3, 4
            """, warehouse))
        {
            var sign = SignOf(l.S("kind"));
            if (sign == 0) continue;
            var k = (l.L("item_id"), l.L("warehouse_id")); var move = sign * l.L("qty"); var g = left.GetValueOrDefault(k, (0, "", true));
            left[k] = (g.Move - move, string.CompareOrdinal(l.S("date"), g.Date) > 0 ? l.S("date") : g.Date, true);
            Place(l.L("item_id"), l.S("kind"), move, l.S("date"));
        }
        var imported = new Dictionary<long, string>(); var start = db.Setting("imported_at");
        foreach (var m in db.All("SELECT m.item_id, m.date, m.warehouse_id, m.qty, m.user_id, m.invoice_id, i.kind FROM stock_moves m LEFT JOIN invoices i ON i.id = m.invoice_id WHERE (?1 IS NULL OR m.warehouse_id = ?1)", warehouse))
        {
            var id = m.L("item_id");
            if (m["user_id"] == null && m["invoice_id"] == null) { var k = (id, m.L("warehouse_id")); var g = left.GetValueOrDefault(k, (0, "", false)); left[k] = (g.Move + m.L("qty"), g.Date, g.Archived); imported[id] = m.S("date"); }
            else Place(id, m["kind"] as string ?? "stock", m.L("qty"), m.S("date"));
        }
        foreach (var (k, g) in left) if (g.Move != 0)
        {
            var date = imported.GetValueOrDefault(k.Item) ?? (start != "" ? start : g.Date);
            Place(k.Item, g.Archived ? "gap" : "opening", g.Move, date);
            if (g.Archived && items.TryGetValue(k.Item, out var r) && string.CompareOrdinal(date, to) <= 0) Plus(r, "unexplained", g.Move);
        }
        var costs = cost ? Costs.Stock(db) : null;
        foreach (var (c, r) in list)
        {
            var closing = r.L("opening") + r.L("purchase") + r.L("sale_return") + r.L("in") - r.L("sale") - r.L("purchase_return") - r.L("out");
            r["closing"] = closing;
            if (cost) r["value"] = costs != null ? Costs.Worth(costs, c.L("id"), closing) : c.L("cost_qty") > 0 ? Trade.CostOf(c, closing) : null;
        }
        return new Row { ["cost"] = cost, ["rows"] = list.Select(x => x.Row).Where(r => r.B("moved") || r.L("opening") != 0 || r.L("closing") != 0 || r.L("stock") != 0).ToList() };
    }

    class Debt { public required Row Row; public long Settled; public List<Row> Docs = []; public long[] Buckets = new long[5]; }
    /// <summary>
    /// How old each party's debt is on a day. What was paid settles the oldest documents first, as no payment names its invoice.
    /// A document cancelled by that day is left out with its cancellation, so it does not settle someone's older debt.
    /// accountId: the unpaid documents of one party instead of one line for each.
    /// </summary>
    public static object Ageing(Db db, User u, Row q)
    {
        u.Need("reports");
        var customer = OneOf(q.B("kind") ? q["kind"] : "customer", ["customer", "supplier"], "النوع") == "customer"; var sign = customer ? 1 : -1; var date = q.B("date") ? Day(q["date"]) : Today();
        var step = q.B("step") ? Int(Num(q["step"]), "أيام الفترة", 1, 365) : 30; long? account = QueryId(q["accountId"], "الحساب"), agent = QueryId(q["agentId"], "المندوب"), group = QueryId(q["groupId"], "المجموعة");
        var list = db.All("""
            SELECT a.id, a.code, a.name, p.phone, p.mobile, p.city, p.credit_limit AS "limit", g.name AS "group", s.name AS agent FROM parties p JOIN accounts a ON a.id = p.account_id LEFT JOIN party_groups g ON g.id = p.group_id LEFT JOIN agents s ON s.id = p.agent_id
            WHERE (p.kind = ?1 OR p.both = 1) AND (?2 IS NULL OR a.id = ?2) AND (?3 IS NULL OR p.agent_id = ?3) AND (?4 IS NULL OR p.group_id = ?4) ORDER BY a.name
            """, customer ? "customer" : "supplier", account, agent, group).Select(r => new Debt { Row = r.With(new Row { ["total"] = 0L, ["buckets"] = null, ["opening"] = 0L, ["days"] = 0L, ["paid_on"] = "", ["paid"] = 0L, ["cheques"] = 0L }) }).ToList();
        var rows = list.ToDictionary(d => d.Row.L("id"));
        foreach (var l in db.All("""
            SELECT l.account_id, j.id AS journal_id, j.date, j.kind, j.number, j.memo, SUM(l.debit - l.credit) AS v, j.imported = 1 AND j.memo LIKE 'قيد افتتاحي%' AS opening
            FROM journal_lines l JOIN journal j ON j.id = l.journal_id JOIN parties p ON p.account_id = l.account_id LEFT JOIN journal r ON r.reverses = j.id
            WHERE j.date <= ?1 AND j.reverses IS NULL AND (r.id IS NULL OR r.date > ?1) AND (?2 IS NULL OR l.account_id = ?2) GROUP BY l.account_id, j.id HAVING v <> 0 ORDER BY j.date, j.id
            """, date, account))
        {
            if (!rows.TryGetValue(l.L("account_id"), out var d)) continue;
            var r = d.Row; var v = sign * l.L("v");
            Plus(r, "total", v);
            if (v > 0) d.Docs.Add(l.With("amount", v)); else d.Settled -= v;
            if (v < 0 && l.S("kind") == (customer ? "receipt" : "payment")) { r["paid"] = l.S("date") == r.S("paid_on") ? r.L("paid") - v : -v; r["paid_on"] = l["date"]; }
        }
        foreach (var d in list)
        {
            var open = new List<Row>();
            foreach (var x in d.Docs)
            {
                long paid = Math.Min(d.Settled, x.L("amount")), left = x.L("amount") - paid, days = DaysBetween(x.S("date"), date);
                d.Settled -= paid;
                if (left == 0) continue;
                d.Buckets[Math.Min(4, Math.Max(0, (days + step - 1) / step - 1))] += left; d.Row["days"] = Math.Max(d.Row.L("days"), days);
                if (x.B("opening")) Plus(d.Row, "opening", left);
                open.Add(new Row { ["journal_id"] = x["journal_id"], ["date"] = x["date"], ["kind"] = x["kind"], ["number"] = x["number"], ["memo"] = x["memo"], ["opening"] = x.B("opening"), ["amount"] = x["amount"], ["left"] = left, ["days"] = days });
            }
            d.Docs = open; d.Row["buckets"] = d.Buckets.ToList();
        }
        if (customer) foreach (var c in db.All("SELECT DISTINCT party_id FROM cheques WHERE dir = 'in'")) if (rows.TryGetValue(c.L("party_id"), out var d)) d.Row["cheques"] = Cheques.Pending(db, c.L("party_id"), date);
        if (account != null)
            return new Row { ["date"] = date, ["step"] = step, ["rows"] = (rows.GetValueOrDefault(account.Value)?.Docs ?? []).Select(d => d.With(db.Get("SELECT i.id AS invoice_id, o.id AS old_id, COALESCE(t.name, o.type_name) AS type, COALESCE(CAST(i.number AS TEXT), o.number) AS doc_number FROM journal j LEFT JOIN invoices i ON i.journal_id = j.id LEFT JOIN invoice_types t ON t.id = i.type_id LEFT JOIN old_docs o ON o.journal_id = j.id WHERE j.id = ?", d["journal_id"]))).ToList() };
        return new Row { ["date"] = date, ["step"] = step, ["rows"] = list.Where(d => d.Row.L("total") != 0).Select(d => d.Row.With("open", d.Docs.Count)).ToList() };
    }
}
