namespace LedgerNext;

/// <summary>
/// «بطاقة مادة» as Crystal has it: what is written about an item beside its name and units, its extra barcodes and picture,
/// and the limits a sale of it is held to.
/// </summary>
public static class ItemCards
{
    static bool installed;
    static readonly string[] TEXTS = ["latin", "class", "group", "source", "company", "spec", "note", "measure", "color", "weight", "size", "length", "width", "height", "pieces", "activity", "warranty", "warrantyTime"];
    static readonly string[] FLAGS = ["stopSale", "noNegative", "lockPrice"];
    const string FROM = "2000-01-01", TO = "2099-12-31";

    public static void AddOffice()
    {
        if (installed) return; installed = true;
        Api.Add("GET", "item-card", (Api.Handler)Card); Api.Add("POST", "item-delete", (Api.Handler)Delete);
        Api.Wrap("POST", "items", h => (db, u, input) => db.Tx(() =>
        {
            if (!input.Has("card")) return h(db, u, input);
            u.Need("items"); Free(db, input); var r = (Row)h(db, u, input)!; Save(db, u, r.L("id"), input); return r;
        }));
    }

    /// <summary>A card in the form the office saves it, to be written again on this item or another.</summary>
    public static Row Form(Db db, long id)
    {
        var i = db.Get("SELECT i.*, m.qty AS max_qty FROM items i LEFT JOIN item_max m ON m.item_id = i.id WHERE i.id = ?", id) ?? throw new AppError("المادة غير موجودة", 404);
        return new Row
        {
            ["id"] = id, ["code"] = i["code"], ["name"] = i["name"], ["active"] = i.L("active") == 1, ["reorderQty"] = i["reorder_qty"], ["maxQty"] = i["max_qty"] ?? 0L, ["track"] = i["track"], ["taxBp"] = i["tax_bp"], ["buyPrice"] = i["buy_price"], ["card"] = Read(db, id),
            ["units"] = db.All("SELECT x.id, x.name, x.factor, x.price, x.barcode, COALESCE(c.cost, 0) AS cost, COALESCE(c.min_price, 0) AS minPrice, COALESCE(o.min_qty, 0) AS giftEvery, COALESCE(o.value, 0) AS giftQty FROM item_units x LEFT JOIN unit_cards c ON c.unit_id = x.id LEFT JOIN offers o ON o.id = c.offer_id AND o.active = 1 WHERE x.item_id = ? ORDER BY x.main DESC, x.factor", id)
                .Select(x => { x["barcode"] ??= ""; x["prices"] = new Row(db.All("SELECT level_id, price FROM unit_prices WHERE unit_id = ? ORDER BY level_id", x["id"]).ToDictionary(p => Str(p.L("level_id")), p => p["price"])); x["barcodes"] = db.All("SELECT barcode FROM item_barcodes WHERE unit_id = ? ORDER BY barcode", x["id"]).Select(b => b["barcode"]).ToList(); return (object?)x; }).ToList(),
        };
    }
    /// <summary>Writes a card made by Form(), costs included whoever asks, since they come from a card already saved.</summary>
    public static long Put(Db db, User u, Row form)
    {
        Free(db, form); var r = (Row)Trade.SaveItem(db, u, form); var id = r.L("id"); Save(db, u, id, form, true);
        db.Run("DELETE FROM item_max WHERE item_id = ?", id); if (form.L("maxQty") > 0) db.Run("INSERT INTO item_max VALUES (?,?)", id, form["maxQty"]);
        return id;
    }

    public static Row Read(Db db, long item) => db.Val("SELECT data FROM item_cards WHERE item_id = ?", item) is string s ? Js.ParseRow(s) : [];

    /// <summary>One card: the one asked for, the one beside it, or an empty one with the lists a new card chooses from.</summary>
    static object Card(Db db, User u, Row q)
    {
        u.Need("items"); var id = QueryId(q["id"], "المادة"); var go = q.S("go");
        List<object?> Known(string key) => db.All("SELECT DISTINCT json_extract(data, '$.' || ?) AS v FROM item_cards ORDER BY 1", key).Select(x => x["v"]).Where(v => v is string and not "").ToList();
        var lists = new Row { ["class"] = Known("class"), ["group"] = Known("group"), ["company"] = Known("company"), ["source"] = Known("source"), ["unit"] = db.All("SELECT name AS v, COUNT(*) AS n FROM item_units GROUP BY 1 ORDER BY 2 DESC LIMIT 60").Select(x => x["v"]).ToList() };
        if (go != "")
            id = db.Val(go switch
            {
                "first" => "SELECT MIN(id) FROM items WHERE ? IS NULL OR 1", "last" => "SELECT MAX(id) FROM items WHERE ? IS NULL OR 1",
                "prev" => "SELECT COALESCE((SELECT MAX(id) FROM items WHERE id < ?1), (SELECT MIN(id) FROM items))", _ => "SELECT COALESCE((SELECT MIN(id) FROM items WHERE id > ?1), (SELECT MAX(id) FROM items))",
            }, id) as long?;
        if (id == null) return new Row { ["lists"] = lists };
        var i = db.Get("SELECT i.*, m.qty AS max_qty FROM items i LEFT JOIN item_max m ON m.item_id = i.id WHERE i.id = ?", id) ?? throw new AppError("المادة غير موجودة", 404);
        var card = Read(db, id.Value); var cost = u.Can("cost"); var buy = cost || u.Can("purchase");
        var units = db.All("SELECT x.id, x.name, x.factor, x.price, x.barcode, x.main, c.cost, c.min_price, o.min_qty AS gift_every, o.value AS gift_qty FROM item_units x LEFT JOIN unit_cards c ON c.unit_id = x.id LEFT JOIN offers o ON o.id = c.offer_id AND o.active = 1 WHERE x.item_id = ? ORDER BY x.main DESC, x.factor", id);
        foreach (var x in units)
        {
            x["prices"] = new Row(db.All("SELECT level_id, price FROM unit_prices WHERE unit_id = ?", x["id"]).ToDictionary(p => Str(p.L("level_id")), p => p["price"]));
            x["barcodes"] = db.All("SELECT barcode FROM item_barcodes WHERE unit_id = ? ORDER BY barcode", x["id"]).Select(b => b["barcode"]).ToList(); if (!cost) x.Remove("cost");
        }
        var r = new Row
        {
            ["id"] = id, ["code"] = i["code"], ["name"] = i["name"], ["active"] = i["active"], ["reorder_qty"] = i["reorder_qty"], ["max_qty"] = i["max_qty"], ["tax_bp"] = i["tax_bp"], ["track"] = i["track"], ["units"] = units, ["card"] = card, ["lists"] = lists,
            ["picture"] = db.Val("SELECT data FROM item_pictures WHERE item_id = ?", id), ["used"] = Used(db, id.Value),
            ["alternatives"] = card.A("alternatives").Select(a => db.Get("SELECT id, code, name FROM items WHERE id = ?", a)).OfType<Row>().ToList(),
            ["vendor"] = card.N("vendorId") is { } v ? db.Get("SELECT id, name FROM accounts WHERE id = ?", v) : null,
            ["variants"] = db.Num("SELECT COUNT(*) FROM item_variants WHERE parent_id = ?", id), ["parent"] = Variants.Parent(db, id.Value) is { } up ? db.Get("SELECT id, name FROM items WHERE id = ?", up) : null,
            ["position"] = db.Num("SELECT COUNT(*) FROM items WHERE id <= ?", id), ["total"] = db.Num("SELECT COUNT(*) FROM items"),
        };
        if (buy)
        {
            r["buy_price"] = i["buy_price"];
            r["last_buy"] = db.Get("""
                SELECT date, party, price, unit FROM (SELECT i.date, a.name AS party, l.price, l.unit_name AS unit, 1 AS fresh, l.id FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id LEFT JOIN accounts a ON a.id = i.account_id WHERE l.item_id = ?1 AND i.kind = 'purchase' AND i.void_journal_id IS NULL
                  UNION ALL SELECT d.date, a.name, l.price, l.unit_name, 0, l.id FROM old_lines l JOIN old_docs d ON d.id = l.doc_id LEFT JOIN accounts a ON a.id = d.account_id WHERE l.item_id = ?1 AND d.kind = 'purchase') ORDER BY date DESC, fresh DESC, id DESC LIMIT 1
                """, id);
        }
        if (cost) r["avg_cost"] = Costs.At(db, [id.Value]).TryGetValue(id.Value, out var each) ? (long)Math.Round(each * 1000) : null;
        if (u.Can("quantity")) r["stores"] = db.All("SELECT w.id, w.name, COALESCE(s.qty, 0) AS qty FROM warehouses w LEFT JOIN stock s ON s.warehouse_id = w.id AND s.item_id = ?1 WHERE ?2 IS NULL OR w.id = ?2 ORDER BY w.id", id, u.WarehouseId);
        if (u.Can("stock_reports")) r["moves"] = db.All("""
            SELECT kind, COUNT(DISTINCT doc) AS docs, SUM(qty) AS qty, MAX(date) AS last FROM (
              SELECT i.kind, 'n' || i.id AS doc, l.base_qty AS qty, i.date FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id WHERE l.item_id = ?1 AND i.void_journal_id IS NULL
              UNION ALL SELECT d.kind, 'o' || d.id, l.base_qty, d.date FROM old_lines l JOIN old_docs d ON d.id = l.doc_id WHERE l.item_id = ?1 AND d.kind IN ('sale', 'sale_return', 'purchase', 'purchase_return')) GROUP BY kind
            """, id);
        return r;
    }

    public static bool Used(Db db, long item) => db.Any("""
        SELECT 1 FROM invoice_lines WHERE item_id = ?1 UNION ALL SELECT 1 FROM order_lines WHERE item_id = ?1 UNION ALL SELECT 1 FROM old_lines WHERE item_id = ?1
        UNION ALL SELECT 1 FROM stock_moves WHERE item_id = ?1 LIMIT 1
        """, item);
    static object Delete(Db db, User u, Row input)
    {
        u.Need("items"); var id = Int(input["id"], "المادة", 1);
        return db.Tx(() =>
        {
            var i = db.Get("SELECT code, name FROM items WHERE id = ?", id) ?? throw new AppError("المادة غير موجودة", 404);
            var kids = Variants.Kids(db, id);
            if (kids.Append(id).Any(x => Used(db, x))) throw new AppError(kids.Count > 0 ? "للمادة أو لأحد ألوانها ومقاساتها حركات، فلا يمكن حذفها. ضع علامة «مادة غير نشطة» بدل ذلك" : "للمادة حركات أو مستندات، فلا يمكن حذفها. ضع علامة «مادة غير نشطة» بدل ذلك");
            foreach (var k in kids) Erase(db, k); Erase(db, id);
            db.Log(u, "حذف مادة", $"{i["code"]} {i["name"]}"); return Ledger.OK;
        });
    }
    public static void Erase(Db db, long id) { foreach (var t in new[] { "unit_cards WHERE unit_id IN (SELECT id FROM item_units WHERE item_id = ?1)", "offers WHERE item_id = ?1", "stock WHERE item_id = ?1", "lots WHERE item_id = ?1", "item_units WHERE item_id = ?1", "items WHERE id = ?1" }) db.Run($"DELETE FROM {t}", id); }

    /// <summary>Lets go of a unit about to be taken off the card when only its own gift offer, never sold on, still holds it.</summary>
    static void Free(Db db, Row input)
    {
        if (OptId(input["id"], "المادة") is not { } item) return;
        var kept = input.A("units").OfType<Row>().Select(x => x.N("id")).ToHashSet();
        foreach (var c in db.All("SELECT c.unit_id, c.offer_id FROM unit_cards c JOIN item_units x ON x.id = c.unit_id WHERE x.item_id = ? AND c.offer_id IS NOT NULL", item))
            if (!kept.Contains(c.L("unit_id")) && !db.Any("SELECT 1 FROM invoice_lines WHERE offer_id = ?1 UNION ALL SELECT 1 FROM order_lines WHERE offer_id = ?1", c["offer_id"])) { db.Run("DELETE FROM unit_cards WHERE unit_id = ?", c["unit_id"]); db.Run("DELETE FROM offers WHERE id = ?", c["offer_id"]); }
    }

    static void Save(Db db, User u, long item, Row input, bool trusted = false)
    {
        var given = input["card"] as Row ?? throw new AppError("قيمة غير صحيحة: البطاقة"); var card = Read(db, item);
        foreach (var k in TEXTS) if (given.Has(k)) card[k] = Text(given[k], "البطاقة", false, k is "note" or "spec" ? 1000 : 120);
        foreach (var k in FLAGS) if (given.Has(k)) card[k] = given.True(k);
        foreach (var (k, table, name) in new[] { ("vendorId", "accounts", "المورد"), ("agentId", "agents", "المندوب"), ("warehouseId", "warehouses", "المستودع") }) if (given.Has(k))
        {
            var v = OptId(given[k], name); if (v != null && !db.Any($"SELECT 1 FROM {table} WHERE id = ?", v)) throw new AppError($"{name} غير موجود"); card[k] = v;
        }
        if (given.Has("alternatives")) card["alternatives"] = given.A("alternatives").Select(a => (object?)Int(a, "المادة البديلة", 1)).Where(a => (long)a! != item && db.Any("SELECT 1 FROM items WHERE id = ?", a)).Distinct().Take(50).ToList();
        if (given["places"] is Row places) card["places"] = new Row(places.Where(p => p.Value is string and not "").ToDictionary(p => Str(Int(Num(p.Key), "المستودع", 1)), p => (object?)Text(p.Value, "الموقع", false, 60)));
        db.Run("INSERT INTO item_cards VALUES (?,?) ON CONFLICT (item_id) DO UPDATE SET data = excluded.data", item, Js.Stringify(card));
        db.Run("UPDATE items SET search = ? WHERE id = ?", Fold($"{db.Val("SELECT code || ' ' || name FROM items WHERE id = ?", item)} {card.S("latin")}".Trim()), item);
        if (input.Has("picture"))
        {
            var p = input.S("picture"); if (p != "" && (p.Length > 700_000 || !p.StartsWith("data:image/", StringComparison.Ordinal))) throw new AppError("الصورة غير صالحة أو كبيرة");
            db.Run("DELETE FROM item_pictures WHERE item_id = ?", item); if (p != "") db.Run("INSERT INTO item_pictures (item_id, data, at) VALUES (?,?,?)", item, p, Now());
        }
        if (input.Has("buyPrice") && (trusted || u.Can("cost") || u.Can("purchase"))) db.Run("UPDATE items SET buy_price = ? WHERE id = ?", Int(input["buyPrice"], "سعر الشراء"), item);

        var units = db.All("SELECT id, name, factor, barcode FROM item_units WHERE item_id = ?", item);
        db.Run("DELETE FROM item_barcodes WHERE unit_id IN (SELECT id FROM item_units WHERE item_id = ?)", item);
        foreach (var x in units) if (x["barcode"] is string own && db.Any("SELECT 1 FROM item_barcodes WHERE barcode = ?", own)) throw new AppError($"الباركود {own} مستعمل باركودًا بديلًا لمادة أخرى");
        foreach (var g in input.A("units").OfType<Row>())
        {
            var x = units.FirstOrDefault(n => n.S("name") == g.S("name").Trim() && n.L("factor") == g.L("factor")) ?? throw new AppError("الوحدة لا تتبع هذه المادة"); var id = x.L("id");
            foreach (var b in g.A("barcodes").Select(b => Text(b, "الباركود البديل", true, 60)).Distinct())
            {
                if (db.Any("SELECT 1 FROM item_units WHERE barcode = ?1 UNION ALL SELECT 1 FROM item_barcodes WHERE barcode = ?1", b)) throw new AppError($"الباركود {b} مستعمل من قبل");
                db.Run("INSERT INTO item_barcodes VALUES (?,?)", b, id);
            }
            var was = db.Get("SELECT * FROM unit_cards WHERE unit_id = ?", id); long? offer = was?.N("offer_id");
            long every = Int(g["giftEvery"] ?? 0L, "هدية لكل"), gift = Int(g["giftQty"] ?? 0L, "هدية عدد"); if ((every > 0) != (gift > 0)) throw new AppError($"{x["name"]}: اكتب «هدية لكل» و«هدية عدد» معًا");
            // The gift is an offer like the others, so that invoices and tablets suggest it by themselves.
            if (every > 0)
            {
                object?[] row = [$"هدية: {db.Val("SELECT name FROM items WHERE id = ?", item)}", item, id, every, gift];
                if (offer != null) db.Run("UPDATE offers SET name = ?1, unit_id = ?3, min_qty = ?4, value = ?5, active = 1 WHERE id = ?6 AND item_id = ?2", Args(row, offer));
                else offer = db.Insert($"INSERT INTO offers (name, kind, item_id, unit_id, min_qty, value, level_id, date_from, date_to, active) VALUES (?,'gift',?,?,?,?,NULL,'{FROM}','{TO}',1)", row);
            }
            else if (offer != null) db.Run("UPDATE offers SET active = 0 WHERE id = ?", offer);
            var cost = (trusted || u.Can("cost")) && g.Has("cost") ? Int(g["cost"] ?? 0L, "سعر التكلفة") : was?.L("cost") ?? 0;
            db.Run("INSERT INTO unit_cards VALUES (?,?,?,?) ON CONFLICT (unit_id) DO UPDATE SET cost = excluded.cost, min_price = excluded.min_price, offer_id = excluded.offer_id", id, cost, Int(g["minPrice"] ?? 0L, "حد المبيع"), offer);
        }
        Costs.Follow(db, [item]);
    }

    /// <summary>Holds a document to what the cards say: selling stopped, no more than there is, the card's price, and the lowest price.</summary>
    public static void Check(Db db, string kind, List<DocLine> lines, long discount, long warehouse, long? account, string date, long? level)
    {
        if (kind is not ("sale" or "purchase_return")) return;
        var gross = lines.Sum(l => l.Amount);
        foreach (var g in lines.GroupBy(l => l.ItemId))
        {
            var card = Read(db, g.Key); var name = g.First().Name;
            if (card.B("noNegative") && g.Sum(l => l.BaseQty) is var need && Trade.StockOf(db, warehouse, g.Key) is var have && need > have) throw new AppError($"{name}: المادة ممنوع سحبها فوق الرصيد. المتوفر {M(have)}");
            if (kind != "sale") continue;
            if (card.B("stopSale")) throw new AppError($"{name}: بيع هذه المادة موقوف من بطاقتها");
            foreach (var l in g)
            {
                if (card.B("lockPrice") && l.OrderLine == null && !Pricing.Listed(db, l, account, date, level)) throw new AppError($"{name}: تعديل سعر هذه المادة ممنوع من بطاقتها");
                var least = db.Num("SELECT COALESCE((SELECT min_price FROM unit_cards WHERE unit_id = ?), 0)", l.UnitId); if (least == 0 || l.Qty == 0) continue;
                var net = l.Amount - (gross > 0 ? MulDiv(l.Amount, discount, gross) : 0);
                if (net < AmountOf(l.Qty, least) - 10) throw new AppError($"{name}: السعر أقل من حد المبيع {M(least)}");
            }
        }
    }
}
