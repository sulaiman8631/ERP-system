namespace LedgerNext;

// Items may be tracked by expiry date or by serial number. "lots" holds the known part of the stock:
// one row for each date or serial in a warehouse. Stock whose date is not known is the difference
// between the stock balance and these rows, so tracking can be switched on at any time.
public record struct Lot(string Code, string Expiry, long Qty);

public static class Lots
{
    public static readonly Dictionary<string, string> TRACK = new() { ["none"] = "بلا تتبع", ["expiry"] = "تاريخ صلاحية", ["serial"] = "رقم تسلسلي" };
    static string Units(long q) => $"\u200E{M(q)}";
    public static List<Lot> Of(Db db, long warehouse, long item) =>
        db.All("SELECT code, expiry, qty FROM lots WHERE warehouse_id = ? AND item_id = ? AND qty > 0 ORDER BY expiry, code", warehouse, item).Select(r => new Lot(r.S("code"), r.S("expiry"), r.L("qty"))).ToList();
    public static List<Row> Json(IEnumerable<Lot> lots) => lots.Select(l => new Row { ["code"] = l.Code, ["expiry"] = l.Expiry, ["qty"] = l.Qty }).ToList();
    public static void Save(Db db, long? move, long? line, long warehouse, long item, IEnumerable<Lot> lots, int sign)
    {
        foreach (var l in lots) if (l.Qty != 0) db.Run("INSERT INTO lot_moves (move_id, line_id, warehouse_id, item_id, code, expiry, qty) VALUES (?,?,?,?,?,?,?)", move, line, warehouse, item, l.Code, l.Expiry, sign * l.Qty);
    }
    public static List<Lot> SerialList(Row item, object? v, long qty)
    {
        if (v is not (null or List<object?>)) throw new AppError("قيمة غير صحيحة: الأرقام التسلسلية");
        var all = (v as List<object?> ?? []).Select(s => Text(s, "الرقم التسلسلي", true, 80)).ToList();
        if (all.Distinct().Count() != all.Count) throw new AppError($"رقم تسلسلي مكرر: {item.S("name")}");
        if (all.Count * 1000L != qty) throw new AppError($"{item.S("name")}: الكمية {Units(qty)} وعدد الأرقام التسلسلية {all.Count}");
        return all.Select(c => new Lot(c, "", 1000)).ToList();
    }
    public static void SerialsAreNew(Db db, Row item, IEnumerable<Lot> lots)
    {
        foreach (var l in lots)
            if (db.Val("SELECT w.name FROM lots l JOIN warehouses w ON w.id = l.warehouse_id WHERE l.item_id = ? AND l.code = ? AND l.qty > 0", item["id"], l.Code) is string w) throw new AppError($"الرقم التسلسلي {l.Code} موجود في {w} من قبل");
    }
    /// <summary>The lots received by a line.</summary>
    public static List<Lot> In(Db db, Row item, long qty, Row input, bool needExpiry)
    {
        if (item.S("track") == "serial") { var lots = SerialList(item, input["serials"], qty); SerialsAreNew(db, item, lots); return lots; }
        if (item.S("track") != "expiry") return [];
        if (!input.B("expiry") && needExpiry) throw new AppError($"أدخل تاريخ صلاحية {item.S("name")}");
        return input.B("expiry") ? [new("", Day(input["expiry"], "تاريخ الصلاحية"), qty)] : [];
    }
    /// <summary>The lots a line takes from: those chosen, or the earliest to expire.</summary>
    public static (List<Lot> Lots, string? Warning) Out(Db db, Row item, long warehouse, long qty, Row input, string date, bool selling)
    {
        string name = item.S("name"), track = item.S("track"); var id = item.L("id");
        if (track == "serial")
        {
            var chosen = SerialList(item, input["serials"], qty); var here = Of(db, warehouse, id).Select(l => l.Code).ToHashSet();
            foreach (var l in chosen) if (!here.Contains(l.Code)) throw new AppError($"الرقم التسلسلي {l.Code} غير موجود في هذا المستودع: {name}");
            return (chosen, null);
        }
        if (track != "expiry") return ([], null);
        var have = Of(db, warehouse, id);
        bool Gone(string expiry) => selling && string.CompareOrdinal(expiry, date) < 0;
        if (input.B("expiry"))
        {
            var expiry = Day(input["expiry"], "تاريخ الصلاحية"); var l = have.FirstOrDefault(x => x.Expiry == expiry);
            if (Gone(expiry)) throw new AppError($"{name}: انتهت الصلاحية في {expiry}، فلا يمكن بيعها");
            if (l.Qty < qty) throw new AppError($"{name}: المتوفر بصلاحية {expiry} هو {Units(l.Qty)} فقط");
            return ([l with { Qty = qty }], null);
        }
        var lots = new List<Lot>(); var left = qty;
        foreach (var l in have)
        {
            if (left == 0) break;
            if (Gone(l.Expiry)) continue;
            var take = Math.Min(left, l.Qty);
            lots.Add(l with { Qty = take }); left -= take;
        }
        if (left == 0) return (lots, null);
        var undated = Math.Max(0, Trade.StockOf(db, warehouse, id) - have.Sum(l => l.Qty));
        if (left > undated && have.Any(l => Gone(l.Expiry)))
        {
            if (db.Setting("allow_negative") != "1") throw new AppError($"{name}: الباقي منتهي الصلاحية");
            return (lots, $"{name}: {Units(left - undated)} بلا رصيد صالح، والموجود منتهي الصلاحية");
        }
        return (lots, null);
    }
    /// <summary>Undoes the lots of an invoice. Goods already gone cannot be taken back out.</summary>
    public static List<Lot> Reverse(Db db, long invoiceLine, Row item, long warehouse)
    {
        var id = item.L("id"); var serial = item.S("track") == "serial";
        return db.All("SELECT code, expiry, SUM(qty) AS qty FROM lot_moves WHERE line_id = ? AND item_id = ? GROUP BY 1, 2", invoiceLine, id).Select(r => new Lot(r.S("code"), r.S("expiry"), r.L("qty")))
            // Lots recorded under another kind of tracking no longer exist.
            .Where(l => serial ? l.Code != "" : item.S("track") == "expiry" && l.Expiry != "").Select(l =>
            {
                if (serial)
                {
                    if (l.Qty < 0) SerialsAreNew(db, item, [l]);
                    else if (!Of(db, warehouse, id).Any(x => x.Code == l.Code)) throw new AppError($"لا يمكن الإلغاء: الرقم التسلسلي {l.Code} خرج من المستودع");
                    return l with { Qty = -l.Qty };
                }
                return l with { Qty = -Math.Min(l.Qty, Of(db, warehouse, id).FirstOrDefault(x => x.Expiry == l.Expiry).Qty) };
            }).ToList();
    }
    /// <summary>Changing how an item is tracked forgets the lots recorded so far. The stock balance stays.</summary>
    public static void ChangeTrack(Db db, long item, string track)
    {
        foreach (var l in db.All("SELECT * FROM lots WHERE item_id = ? AND qty > 0", item)) Save(db, null, null, l.L("warehouse_id"), item, [new(l.S("code"), l.S("expiry"), l.L("qty"))], -1);
        db.Run("UPDATE items SET track = ? WHERE id = ?", track, item);
    }

    /// <summary>Stock by expiry date up to a number of days ahead, then stock whose date is unknown.</summary>
    public static object ExpiryReport(Db db, User u, Row q)
    {
        u.Need("stock_reports");
        var w = Words(q["q"]); var wh = u.WarehouseId ?? QueryId(q["warehouseId"], "المستودع"); var until = Day(q["until"]);
        string like = Match("i.search", w), unit = "(SELECT name FROM item_units WHERE item_id = i.id AND factor = 1000 LIMIT 1) AS unit";
        return db.All($"""
            SELECT * FROM (SELECT i.code, i.name, w.name AS warehouse, l.expiry, l.qty, {unit} FROM lots l JOIN items i ON i.id = l.item_id JOIN warehouses w ON w.id = l.warehouse_id
              WHERE i.track = 'expiry' AND l.qty > 0 AND l.expiry <= ? AND (? IS NULL OR w.id = ?) {like}
            UNION ALL SELECT i.code, i.name, w.name, NULL, s.qty - COALESCE((SELECT SUM(qty) FROM lots WHERE item_id = i.id AND warehouse_id = w.id), 0) AS left_, {unit}
              FROM stock s JOIN items i ON i.id = s.item_id JOIN warehouses w ON w.id = s.warehouse_id WHERE i.track = 'expiry' AND left_ > 0 AND (? IS NULL OR w.id = ?) {like})
            ORDER BY expiry IS NULL, expiry, name LIMIT 1000
            """, Args(until, wh, wh, w, wh, wh, w));
    }
    /// <summary>Where a serial number came from and where it went.</summary>
    public static object SerialHistory(Db db, User u, Row q)
    {
        u.Need("stock_reports");
        var code = Text(q["q"], "الرقم التسلسلي", false, 80);
        return code == "" ? [] : db.All("""
            SELECT l.code, i.name, i.code AS item_code, m.date, m.memo, l.qty, w.name AS warehouse, a.name AS party, m.invoice_id FROM lot_moves l JOIN stock_moves m ON m.id = l.move_id
            JOIN items i ON i.id = l.item_id JOIN warehouses w ON w.id = l.warehouse_id LEFT JOIN invoices v ON v.id = m.invoice_id LEFT JOIN accounts a ON a.id = v.account_id
            WHERE l.code LIKE ? ESCAPE '\' AND l.code <> '' AND (? IS NULL OR w.id = ?) ORDER BY l.code, l.id DESC LIMIT 200
            """, Like(code), u.WarehouseId, u.WarehouseId);
    }
}
