namespace LedgerNext;

/// <summary>What a browser keeps so that selling can go on while the server cannot be reached.</summary>
public static class Offline
{
    static bool installed;
    public static void AddOffice()
    {
        if (installed) return; installed = true;
        Api.Add("GET", "offline/pack", (Api.Handler)Pack); Api.Add("POST", "offline/known", (Api.Handler)Known);
    }

    /// <summary>All active items and accounts, as the search boxes show them and with the same things hidden from the user.</summary>
    static object Pack(Db db, User u, Row _)
    {
        bool cost = u.Can("cost"), buy = cost || u.Can("purchase"), see = u.Can("quantity"), owed = u.Can("reports"), some = owed || u.Can("balance");
        var prices = db.All("SELECT unit_id, level_id, price FROM unit_prices").ToLookup(r => r.L("unit_id"));
        var units = db.All("SELECT id, item_id, name, factor, price, barcode, main FROM item_units ORDER BY main DESC, factor").ToLookup(r => r.L("item_id"));
        var stock = db.All("SELECT item_id, warehouse_id, qty FROM stock WHERE qty <> 0 AND (? IS NULL OR warehouse_id = ?)", u.WarehouseId, u.WarehouseId).ToLookup(r => r.L("item_id"));
        var lots = db.All("SELECT item_id, warehouse_id, code, expiry, qty FROM lots WHERE qty > 0 AND (? IS NULL OR warehouse_id = ?) ORDER BY expiry, code", u.WarehouseId, u.WarehouseId).ToLookup(r => r.L("item_id"));
        var offers = db.All("""
            SELECT o.item_id, o.id, o.name, o.kind, o.min_qty, o.value, o.level_id, x.factor, o.date_from, o.date_to FROM offers o JOIN item_units x ON x.id = o.unit_id
            WHERE o.active = 1 AND o.date_to >= ? ORDER BY o.min_qty DESC, o.id
            """, Today()).ToLookup(r => r.L("item_id"));
        var held = db.All("SELECT DISTINCT l.item_id, o.warehouse_id FROM order_lines l JOIN orders o ON o.id = l.order_id WHERE o.reserve = 1 AND o.closed = 0 AND o.kind = 'sale_order' AND (? IS NULL OR o.warehouse_id = ?)", u.WarehouseId, u.WarehouseId).ToLookup(r => r.L("item_id"));
        Row Unit(Row x) { x.Remove("item_id"); return x.With("prices", new Row(prices[x.L("id")].ToDictionary(p => Str(p.L("level_id")), p => p["price"]))); }
        Row Plain(Row x) { x.Remove("item_id"); return x; }
        var costs = cost ? Costs.At(db) : []; var parents = db.All("SELECT v.item_id, v.parent_id FROM item_variants v JOIN items i ON i.id = v.item_id WHERE i.active = 1").ToDictionary(r => r.L("item_id"), r => r.L("parent_id")); var many = parents.Values.CountBy(x => x).ToDictionary(); var values = Variants.AllValues(db);
        var items = db.All("SELECT * FROM items WHERE active = 1 ORDER BY name").Select(r =>
        {
            var id = r.L("id");
            var x = new Row { ["id"] = id, ["code"] = r["code"], ["name"] = r["name"], ["active"] = 1L, ["reorder_qty"] = r["reorder_qty"], ["tax_bp"] = r["tax_bp"], ["track"] = r["track"], ["search"] = r["search"], ["units"] = units[id].Select(Unit).ToList() };
            if (many.TryGetValue(id, out var count)) x["variants"] = (long)count; if (parents.TryGetValue(id, out var up)) { x["parent_id"] = up; x["values"] = values[id].Select(Plain).ToList(); }
            if (see) { x["stocks"] = new Row(stock[id].ToDictionary(s => Str(s.L("warehouse_id")), s => s["qty"])); if (held[id].Any()) x["held"] = new Row(held[id].ToDictionary(s => Str(s.L("warehouse_id")), s => (object?)Trade.Reserved(db, id, s.L("warehouse_id")))); }
            if (r.S("track") != "none") x["lots"] = lots[id].GroupBy(l => l.L("warehouse_id")).SelectMany(g => g.Take(500)).Select(Plain).ToList();
            if (offers[id].Any()) x["offers"] = offers[id].Select(Plain).ToList();
            if (buy) x["buy_price"] = r["buy_price"];
            if (cost) x["avg_cost"] = r.L("cost_qty") > 0 ? costs.TryGetValue(id, out var each) ? (long)Math.Round(each * 1000) : Trade.CostOf(r, 1000) : null;
            return x;
        }).ToList();
        var accounts = db.All($"""
            SELECT {Ledger.PICK}, p.kind, p.both, a.search{(some ? ", CASE WHEN ? = 1 OR p.kind IS NOT NULL THEN COALESCE(b.v, 0) END AS balance" : "")} FROM accounts a LEFT JOIN parties p ON p.account_id = a.id
            {(some ? "LEFT JOIN (SELECT account_id, SUM(debit - credit) AS v FROM journal_lines GROUP BY account_id) b ON b.account_id = a.id" : "")}
            WHERE a.active = 1 AND NOT EXISTS (SELECT 1 FROM accounts c WHERE c.parent_id = a.id) AND (? = 1 OR p.kind IS NOT NULL) ORDER BY length(a.name), a.name
            """, some ? P(owed, u.Can("all_accounts")) : P(u.Can("all_accounts")));
        return new Row { ["at"] = Iso(DateTime.UtcNow), ["userId"] = u.Id, ["company"] = Tablets.DatabaseOf(db), ["items"] = items, ["accounts"] = accounts };
    }

    /// <summary>Whether a document was saved although its answer never reached the browser.</summary>
    static object? Known(Db db, User u, Row input)
    {
        var path = OneOf(input["path"], ["invoices", "orders", "vouchers", "pos/sale"], "النوع"); var key = Text(input["key"], "مفتاح النموذج", true, 80);
        var saved = path == "pos/sale" ? Pos.Known(db, key) : db.Get($"SELECT id, number FROM {(path == "vouchers" ? "journal" : path)} WHERE client_key = ?", key);
        return new Row { ["company"] = Tablets.DatabaseOf(db), ["saved"] = saved };
    }
}
