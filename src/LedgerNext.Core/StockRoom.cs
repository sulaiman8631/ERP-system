namespace LedgerNext;

/// <summary>The stock take report with its relatives, and transfers and counts as documents.</summary>
public static class StockRoom
{
    static bool installed;
    public static void AddOffice()
    {
        if (installed) return; installed = true;
        Api.Add("GET", "inventory", (Api.Handler)Inventory); Api.Add("GET", "stockdocs", (Api.Handler)List); Api.Add("POST", "stockdocs", (Api.Handler)Save);
        Api.Add("GET", "stockdocs", (Api.IdHandler)Show); Api.Add("POST", "stockdocs/void", (Api.IdHandler)Void);
    }

    /// <summary>The figures of «حركة إجمالي المواد» with prices, limits and the last sale and purchase of each item.</summary>
    static object Inventory(Db db, User u, Row q)
    {
        var all = (Row)Analysis.Movements(db, u, q); var cost = u.Can("cost"); var warehouse = u.WarehouseId ?? QueryId(q["warehouseId"], "المستودع"); string from = q.B("from") ? Day(q["from"]) : "", to = q.B("to") ? Day(q["to"]) : "9999";
        var more = db.All("""
            SELECT i.id, i.active, i.buy_price, i.cost_qty, i.cost_value, i.reorder_qty, m.qty AS max_qty, b.price AS sell, d.name AS main_unit, d.factor FROM items i LEFT JOIN item_max m ON m.item_id = i.id
            LEFT JOIN item_units b ON b.id = (SELECT id FROM item_units WHERE item_id = i.id ORDER BY factor <> 1000, factor LIMIT 1) LEFT JOIN item_units d ON d.id = (SELECT id FROM item_units WHERE item_id = i.id ORDER BY main DESC, factor LIMIT 1)
            """).ToDictionary(r => r.L("id"));
        var last = db.All("""
            SELECT item_id, MAX(CASE WHEN kind = 'sale' THEN date END) AS sold, MAX(CASE WHEN kind = 'purchase' THEN date END) AS bought, COUNT(DISTINCT CASE WHEN kind = 'sale' AND date >= ?2 AND date <= ?3 THEN doc END) AS docs FROM (
              SELECT l.item_id, d.kind, d.date, -d.id AS doc FROM old_lines l JOIN old_docs d ON d.id = l.doc_id WHERE l.item_id IS NOT NULL AND d.kind IN ('sale','purchase') AND (?1 IS NULL OR d.warehouse_id = ?1)
              UNION ALL SELECT l.item_id, i.kind, i.date, i.id FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id WHERE i.kind IN ('sale','purchase') AND i.void_journal_id IS NULL AND (?1 IS NULL OR i.warehouse_id = ?1)) GROUP BY item_id
            """, warehouse, from, to).ToDictionary(r => r.L("item_id"));
        var moving = cost ? Costs.At(db, method: "moving", sure: true) : [];
        // An item of many colours and sizes holds nothing itself; its colours and sizes are listed.
        var parents = db.All("SELECT DISTINCT parent_id FROM item_variants").Select(r => r.L("parent_id")).ToHashSet(); ((List<Row>)all["rows"]!).RemoveAll(r => parents.Contains(r.L("id")) && r.L("closing") == 0);
        foreach (var r in (List<Row>)all["rows"]!)
        {
            var i = more[r.L("id")]; var l = last.GetValueOrDefault(r.L("id"));
            r.With(new Row { ["active"] = i["active"], ["min"] = i["reorder_qty"], ["max"] = i["max_qty"], ["sell"] = i["sell"], ["main_unit"] = i["main_unit"], ["factor"] = i["factor"], ["sold"] = l?["sold"], ["bought"] = l?["bought"], ["docs"] = l?["docs"] ?? 0L });
            if (cost) r.With(new Row { ["value"] = i.L("cost_qty") > 0 ? Trade.CostOf(i, r.L("closing")) : null, ["avg"] = i.L("cost_qty") > 0 ? Trade.CostOf(i, 1000) : null, ["moving"] = moving.TryGetValue(r.L("id"), out var v) ? (long)Math.Round(v * 1_000_000) : null, ["buy"] = i["buy_price"] });
        }
        return all;
    }

    const string DOC = "SELECT d.*, w.name AS warehouse, t.name AS to_name, x.name AS user FROM stock_docs d JOIN warehouses w ON w.id = d.warehouse_id LEFT JOIN warehouses t ON t.id = d.to_id LEFT JOIN users x ON x.id = d.user_id";
    static object Save(Db db, User u, Row input)
    {
        u.Need("stock"); string key = Text(input["clientKey"], "مفتاح النموذج", true, 80), type = OneOf(input["type"], ["transfer", "count"], "النوع"), date = Day(input["date"]), memo = Text(input["memo"], "البيان", false);
        return db.Tx(() =>
        {
            if (db.Get("SELECT id, number FROM stock_docs WHERE client_key = ?", key) is { } seen) return seen.With("warnings", new List<string>());
            var from = Trade.WarehouseFor(db, u, input["warehouseId"]);
            var lines = Lst(input["lines"], "مواد").Select(l =>
            {
                var i = Trade.GetItem(db, l["itemId"]); var unit = Trade.UnitOf(db, i, l["unitId"]);
                return new Row { ["itemId"] = i["id"], ["unitId"] = unit["id"], ["qty"] = l["qty"], ["expiry"] = l["expiry"], ["serials"] = l["serials"], ["code"] = i["code"], ["name"] = i["name"], ["unit_name"] = unit["name"], ["factor"] = unit["factor"], ["before"] = Trade.StockOf(db, from, i.L("id")) };
            }).ToList();
            var r = (Row)Trade.StockDoc(db, u, input); var number = db.Num("SELECT COALESCE(MAX(number), 0) + 1 FROM stock_docs WHERE type = ?", type);
            var id = db.Insert("INSERT INTO stock_docs (client_key, type, number, date, warehouse_id, to_id, memo, lines, user_id, at) VALUES (?,?,?,?,?,?,?,?,?,?)", key, type, number, date, from, type == "transfer" ? Int(input["toWarehouseId"], "المستودع المستلم", 1) : null, memo, Js.Stringify(lines), u.Id, Now());
            return r.With(new Row { ["id"] = id, ["number"] = number });
        });
    }
    static void MaySee(User u) { if (!u.Can("stock_reports")) u.Need("stock"); }
    static object List(Db db, User u, Row q)
    {
        MaySee(u); string? type = q.B("type") ? OneOf(q["type"], ["transfer", "count"], "النوع") : null; var w = Words(q["q"]);
        return db.All($"{DOC} WHERE (?1 IS NULL OR d.type = ?1) AND (?2 IS NULL OR d.warehouse_id = ?2 OR d.to_id = ?2) ORDER BY d.date DESC, d.id DESC LIMIT 1000", type, u.WarehouseId)
            .Where(d => { var text = Fold($"{d["number"]} {d.S("memo")} {d.S("warehouse")} {d.S("to_name")} {d.S("lines")}"); return w.All(x => text.Contains(x.Trim('%').Replace(@"\", ""))); }).Take(200)
            .Select(d => { var n = ((List<object?>)Js.Parse(d.S("lines"))!).Count; d.Remove("lines"); d.Remove("client_key"); return d.With("count", (long)n); }).ToList();
    }
    static Row Get(Db db, User u, long id)
    {
        var d = db.Get($"{DOC} WHERE d.id = ? AND (? IS NULL OR d.warehouse_id = ? OR d.to_id = ?)", id, u.WarehouseId, u.WarehouseId, u.WarehouseId) ?? throw new AppError("المستند غير موجود", 404);
        d.Remove("client_key"); return d.With("lines", Js.Parse(d.S("lines")));
    }
    static object Show(Db db, User u, long id, Row _) { MaySee(u); return Get(db, u, id); }
    /// <summary>Sends the goods of a transfer back. A count is corrected by another count.</summary>
    static object Void(Db db, User u, long id, Row input)
    {
        u.Need("stock"); var date = Day(input["date"]);
        return db.Tx(() =>
        {
            var d = Get(db, u, id);
            if (d.S("type") != "transfer") throw new AppError("التسوية الجردية لا تُلغى. سجّل تسوية جديدة بالكميات الصحيحة");
            if (d["void_date"] != null) throw new AppError("المناقلة ملغاة من قبل"); if (u.WarehouseId != null && u.WarehouseId != d.N("warehouse_id")) throw new AppError("يلغي المناقلة مستودعها المرسِل");
            var r = (Row)Trade.StockDoc(db, u with { WarehouseId = null }, new Row { ["type"] = "transfer", ["date"] = date, ["warehouseId"] = d["to_id"], ["toWarehouseId"] = d["warehouse_id"], ["lines"] = d["lines"] });
            db.Run("UPDATE stock_docs SET void_date = ? WHERE id = ?", date, id); db.Log(u, "إلغاء مناقلة", Str(d.L("number")));
            return r;
        });
    }
}
