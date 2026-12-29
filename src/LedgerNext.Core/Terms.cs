using System.Text.RegularExpressions;

namespace LedgerNext;

/// <summary>Offers are suggested while a line is typed; the seller may change the line.</summary>
public static class Offers
{
    public static List<Row> For(Db db, long item, string date) => db.All("""
        SELECT o.id, o.name, o.kind, o.min_qty, o.value, o.level_id, x.factor FROM offers o JOIN item_units x ON x.id = o.unit_id
        WHERE o.item_id = ? AND o.active = 1 AND o.date_from <= ? AND o.date_to >= ? ORDER BY o.min_qty DESC, o.id
        """, item, date, date);
    public static object Save(Db db, User u, Row input)
    {
        u.Need("items");
        var id = OptId(input["id"], "العرض"); string name = Text(input["name"], "اسم العرض", true, 80), kind = OneOf(input["kind"], ["percent", "price", "gift"], "نوع العرض");
        string from = Day(input["dateFrom"], "بداية العرض"), to = Day(input["dateTo"], "نهاية العرض"); var level = OptId(input["levelId"], "مستوى السعر");
        if (string.CompareOrdinal(to, from) < 0) throw new AppError("نهاية العرض قبل بدايته");
        long min = Int(input["minQty"], "الكمية", 1), value = Int(input["value"], "قيمة العرض", 1, kind == "percent" ? 10_000 : LIMIT);
        return db.Tx(() =>
        {
            // An offer on an item of many colours and sizes is an offer on each of them.
            if (id == null && Variants.Kids(db, Int(input["itemId"], "المادة", 1)) is { Count: > 0 } kids)
            {
                var like = Trade.UnitOf(db, Trade.GetItem(db, input["itemId"]), input["unitId"]); object? made = null;
                foreach (var kid in kids) if (db.Val("SELECT id FROM item_units WHERE item_id = ? AND name = ? AND factor = ?", kid, like["name"], like["factor"]) is { } own) { var one = new Row(input); one["itemId"] = kid; one["unitId"] = own; made = Save(db, u, one); }
                return made ?? throw new AppError("الوحدة غير موجودة في ألوان المادة ومقاساتها");
            }
            var item = Trade.GetItem(db, input["itemId"]); var unit = Trade.UnitOf(db, item, input["unitId"]);
            if (level != null && !db.Any("SELECT 1 FROM price_levels WHERE id = ?", level)) throw new AppError("مستوى السعر غير موجود");
            object?[] row = [name, kind, item["id"], unit["id"], min, value, level, from, to, !input.False("active")];
            var offer = id;
            if (id != null) { if (db.Run("UPDATE offers SET name=?, kind=?, item_id=?, unit_id=?, min_qty=?, value=?, level_id=?, date_from=?, date_to=?, active=? WHERE id=?", Args(row, id)) == 0) throw new AppError("العرض غير موجود"); }
            else offer = db.Insert("INSERT INTO offers (name, kind, item_id, unit_id, min_qty, value, level_id, date_from, date_to, active) VALUES (?,?,?,?,?,?,?,?,?,?)", row);
            db.Log(u, id != null ? "تعديل عرض" : "إضافة عرض", $"{name} | {item.S("name")}");
            return new Row { ["id"] = offer };
        });
    }
    public static object List(Db db, User u, Row q)
    {
        u.Need("items");
        var w = Words(q["q"]); var today = Day(q["date"]);
        return db.All($"""
            SELECT o.*, i.name AS item, i.code AS item_code, x.name AS unit, v.name AS level, (SELECT COUNT(*) FROM invoice_lines l JOIN invoices n ON n.id = l.invoice_id WHERE l.offer_id = o.id AND n.void_journal_id IS NULL) AS used,
              CASE WHEN o.active = 0 THEN 'off' WHEN o.date_to < ?1 THEN 'ended' WHEN o.date_from > ?1 THEN 'soon' ELSE 'on' END AS status
            FROM offers o JOIN items i ON i.id = o.item_id JOIN item_units x ON x.id = o.unit_id LEFT JOIN price_levels v ON v.id = o.level_id
            WHERE 1 {Match("i.search", w)} ORDER BY status = 'on' DESC, o.date_to DESC, o.id DESC LIMIT 200
            """, Args(today, w));
    }
    /// <summary>Checks that a line names an offer for its own item.</summary>
    public static long? Of(Db db, Row item, object? v)
    {
        var id = OptId(v, "العرض");
        if (id != null && !db.Any("SELECT 1 FROM offers WHERE id = ? AND item_id = ?", id, item["id"])) throw new AppError($"العرض لا يخص المادة: {item.S("name")}");
        return id;
    }
}

/// <summary>Settings with several parts, each stored as one JSON value and completed from these defaults.</summary>
public static class Options
{
    static readonly string[] TITLES = ["sale_order", "quote", "purchase_order"];
    static Row PRINT() => new()
    {
        ["paper"] = "A4", ["font"] = 14L, ["copies"] = 1L, ["auto"] = false, ["logo"] = "", ["header"] = "",
        ["code"] = true, ["unit"] = true, ["price"] = true, ["discount"] = true, ["note"] = true, ["count"] = true, ["words"] = true,
        ["phone"] = true, ["seller"] = true, ["branch"] = true, ["balance"] = true, ["signatures"] = true,
        ["titles"] = new Row { ["sale_order"] = "", ["quote"] = "", ["purchase_order"] = "" },
    };
    static Row TAX() => new() { ["enabled"] = false, ["rate"] = 1600L, ["included"] = false, ["number"] = "" };
    static Row Read(Db db, string key, Row start) => db.Setting(key) is var v and not "" ? start.With(Js.ParseRow(v)) : start;
    public static Row Print(Db db) => Read(db, "opt_print", PRINT());
    public static Row Tax(Db db) => Read(db, "opt_tax", TAX());

    static Row Flags(Row v, Row start) => new(start.Where(x => x.Value is bool).ToDictionary(x => x.Key, x => v.Has(x.Key) ? v.True(x.Key) : x.Value));
    public static void Save(Db db, Row input)
    {
        static Row Part(object? v) => v as Row ?? throw new AppError("قيمة غير صحيحة: الإعدادات");
        if (input.Has("print"))
        {
            var v = Part(input["print"]); var logo = Text(v["logo"], "الشعار", false, 400_000);
            if (logo != "" && !Regex.IsMatch(logo, @"^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+\z")) throw new AppError("الشعار يجب أن يكون صورة PNG أو JPEG");
            db.Set("opt_print", Js.Stringify(Flags(v, PRINT()).With(new Row { ["logo"] = logo, ["paper"] = OneOf(v["paper"], ["A4", "A5", "80mm"], "حجم الورق"), ["font"] = Int(v["font"], "حجم الخط", 9, 24), ["copies"] = Int(v["copies"], "عدد النسخ", 1, 5),
                ["header"] = Text(v["header"], "سطر الترويسة", false), ["titles"] = new Row(TITLES.ToDictionary(k => k, k => (object?)Text((v["titles"] as Row)?[k], "عنوان المستند", false, 60))) })));
        }
        if (input.Has("tax"))
        {
            var v = Part(input["tax"]);
            db.Set("opt_tax", Js.Stringify(Flags(v, TAX()).With(new Row { ["rate"] = Int(v["rate"], "نسبة الضريبة", 0, 10_000), ["number"] = Text(v["number"], "الرقم الضريبي", false, 40) })));
        }
    }
}

/// <summary>A line of an invoice or order while it is being saved.</summary>
public class DocLine
{
    public required Row Item, Unit, Input;
    public long Qty, Price, Discount, Amount, Gift, Bp, BaseQty, Net, Cost;
    public long? Offer, OrderLine;
    public string Note = "";
    public long ItemId => Item.L("id");
    public long UnitId => Unit.L("id");
    public long Factor => Unit.L("factor");
    public string Name => Item.S("name");
    public long GiftBase => MulDiv(Gift, Factor, 1000);

    /// <summary>The parts that invoices and orders share.</summary>
    public static DocLine Read(Db db, Row l)
    {
        var item = Trade.GetItem(db, l["itemId"]); if (Variants.Whole(db, item.L("id"))) throw new AppError($"{item.S("name")}: اختر اللون والمقاس"); var unit = Trade.UnitOf(db, item, l["unitId"]);
        long qty = Int(l["qty"], "الكمية", 1), price = Int(l["price"], "السعر"), discount = Int(l["discount"] ?? 0L, "الخصم"), amount = Int(AmountOf(qty, price), "المبلغ") - discount;
        if (amount < 0) throw new AppError($"الخصم أكبر من مبلغ السطر: {item.S("name")}");
        var gift = Int(l["gift"] ?? 0L, "الهدية");
        return new() { Item = item, Unit = unit, Input = l, Qty = qty, Price = price, Discount = discount, Amount = amount, Gift = gift, BaseQty = Trade.ToBaseQty(qty + gift, unit.L("factor")), Offer = Offers.Of(db, item, l["offerId"]), Note = Text(l["note"], "ملاحظة السطر", false, 200) };
    }
}

public static class Pricing
{
    static AppError Refuse(string p, DocLine l) => new($"{l.Name}: ليست لديك صلاحية: {Auth.PERMS[p]}", 403);

    /// <summary>What an offer gives on a line, if it really applies to it.</summary>
    static (long Price, long Discount, long Gift) OfferTerms(Db db, DocLine l, long list, long level, string date)
    {
        var o = l.Offer == null ? null : db.Get("SELECT o.*, x.factor FROM offers o JOIN item_units x ON x.id = o.unit_id WHERE o.id = ? AND o.item_id = ? AND o.active = 1 AND o.date_from <= ? AND o.date_to >= ?", l.Offer, l.ItemId, date, date);
        if (o == null) return (list, 0, 0);
        long whole = MulDiv(l.Qty, l.Factor, 1000), f = o.L("factor"), min = MulDiv(o.L("min_qty"), f, 1000), value = o.L("value");
        if (whole < min || (o.N("level_id") is { } only && only != level)) return (list, 0, 0);
        return o.S("kind") switch
        {
            "price" => (MulDiv(value, l.Factor, f), 0, 0),
            "percent" => (list, MulDiv(AmountOf(l.Qty, list), value, 100_000) * 10, 0),
            _ => (list, 0, MulDiv(whole / min * MulDiv(value, f, 1000), 1000, l.Factor)),
        };
    }
    /// <summary>Whether a line is at the price written for this customer, or at the one an offer gives.</summary>
    public static bool Listed(Db db, DocLine l, long? account, string date, long? typeLevel)
    {
        var level = (account == null ? null : db.Get("SELECT price_level_id FROM parties WHERE account_id = ?", account))?.N("price_level_id") ?? typeLevel ?? 1;
        var list = db.Val("SELECT price FROM unit_prices WHERE unit_id = ? AND level_id = ?", l.UnitId, level) as long? ?? l.Unit.L("price");
        return l.Price == list || l.Price == OfferTerms(db, l, list, level, date).Price;
    }
    /// <summary>Holds a seller to the price list, the offers and the terms already agreed in the order, as far as their permissions go.</summary>
    public static void Check(Db db, User u, List<DocLine> lines, long discount, long? account, string date, Row? order = null, long? typeLevel = null)
    {
        if (u.Admin || (u.Can("price") && u.Can("discount") && u.MaxDiscount == null)) return;
        var party = account == null ? null : db.Get("SELECT price_level_id, discount_bp FROM parties WHERE account_id = ?", account);
        var level = party?.N("price_level_id") ?? typeLevel ?? 1;
        var agreed = order?.L("total") > 0 ? order.L("discount") : 0;
        // The discount written on the customer's card is agreed too; the last hundredth covers rounding.
        var own = party?.L("discount_bp") ?? 0; var given = own != 0 ? MulDiv(lines.Sum(l => l.Amount), own, 10_000) + 10 : 0;
        long full = 0, off = Math.Max(0, discount - Math.Max(agreed, given));
        if (off != 0) u.Need("discount");
        foreach (var l in lines)
        {
            var list = db.Val("SELECT price FROM unit_prices WHERE unit_id = ? AND level_id = ?", l.UnitId, level) as long? ?? l.Unit.L("price");
            var o = l.OrderLine == null ? null : db.Get("SELECT * FROM order_lines WHERE id = ? AND unit_id = ?", l.OrderLine, l.UnitId);
            full += AmountOf(l.Qty + l.Gift, list);
            if (o != null && l.Price == o.L("price") && l.Discount <= MulDiv(o.L("discount"), l.Qty, o.L("qty")) + 10 && l.Gift <= o.L("gift")) continue;
            if (list == 0 && l.Discount == 0 && l.Gift == 0) continue; // no list price to hold to
            var ok = OfferTerms(db, l, list, level, date);
            if (l.Price != list && l.Price != ok.Price && !u.Can("price")) throw Refuse("price", l);
            if ((l.Discount > ok.Discount || l.Gift > ok.Gift) && !u.Can("discount")) throw Refuse("discount", l);
            var allowed = AmountOf(l.Qty, list) - AmountOf(l.Qty, ok.Price) + ok.Discount + AmountOf(ok.Gift, list);
            off += Math.Max(0, AmountOf(l.Qty + l.Gift, list) - l.Amount - allowed);
        }
        if (u.MaxDiscount is { } max && (Int128)off * 10_000 > (Int128)max * full) throw new AppError($"الخصم أكبر من المسموح لك ({M(max * 10)}%)", 403);
    }
}

public record struct TaxGroup(long Bp, long Net, long Tax);
public static class Taxes
{
    /// <summary>Tax by rate. The document's discount is shared between the rates; amounts may already contain the tax.
    /// The form in public/app.js computes the same figures.</summary>
    public static (List<TaxGroup> Groups, long Tax, long Total) Of(IReadOnlyCollection<(long Amount, long Bp)> lines, long discount, bool included)
    {
        var gross = lines.Sum(l => l.Amount); var rates = lines.GroupBy(l => l.Bp).OrderBy(g => g.Key).Select(g => (Bp: g.Key, Sum: g.Sum(l => l.Amount))).ToList();
        var left = discount;
        var groups = rates.Select((r, i) =>
        {
            var off = i == rates.Count - 1 ? left : gross != 0 ? MulDiv(discount, r.Sum, gross) : 0;
            left -= off;
            long v = r.Sum - off, tax = included ? MulDiv(v, r.Bp, (10_000 + r.Bp) * 10) * 10 : MulDiv(v, r.Bp, 100_000) * 10;
            return new TaxGroup(r.Bp, included ? v - tax : v, tax);
        }).ToList();
        var all = groups.Sum(g => g.Tax);
        return (groups, all, gross - discount + (included ? 0 : all));
    }
    /// <summary>An amount without the tax it contains.</summary>
    public static long Without(long amount, long bp, bool included) => included ? MulDiv(amount, 10_000, 10_000 + bp) : amount;

    /// <summary>Tax on sales and purchases in a period. A void counts on the day it was voided, as in the ledger.</summary>
    public static object Report(Db db, User u, Row q)
    {
        u.Need("reports");
        string from = Day(q["from"]), to = Day(q["to"]);
        if (string.CompareOrdinal(to, from) < 0) throw new AppError("نهاية الفترة قبل بدايتها");
        var rows = db.All("""
            SELECT kind, bp, SUM(sign * base_net) AS net, SUM(sign * base_tax) AS tax, SUM(sign) AS n FROM (
              SELECT i.kind, t.bp, t.base_net, t.base_tax, 1 AS sign, i.date AS d FROM invoice_taxes t JOIN invoices i ON i.id = t.invoice_id
              UNION ALL SELECT i.kind, t.bp, t.base_net, t.base_tax, -1, j.date FROM invoice_taxes t JOIN invoices i ON i.id = t.invoice_id JOIN journal j ON j.id = i.void_journal_id)
            WHERE d BETWEEN ? AND ? GROUP BY 1, 2 HAVING net <> 0 OR tax <> 0 ORDER BY 1, 2 DESC
            """, from, to);
        long Sum(string kind) => rows.Where(r => r.S("kind") == kind).Sum(r => r.L("tax"));
        long output = Sum("sale") - Sum("sale_return"), input = Sum("purchase") - Sum("purchase_return"), account = db.SettingId("acc_tax");
        var ledger = -db.Num("SELECT COALESCE(SUM(l.debit - l.credit), 0) AS v FROM journal_lines l JOIN journal j ON j.id = l.journal_id WHERE l.account_id = ? AND j.date BETWEEN ? AND ?", account, from, to);
        var balance = -db.Num("SELECT COALESCE(SUM(l.debit - l.credit), 0) AS v FROM journal_lines l JOIN journal j ON j.id = l.journal_id WHERE l.account_id = ? AND j.date <= ?", account, to);
        return new Row { ["rows"] = rows, ["output"] = output, ["input"] = input, ["due"] = output - input, ["other"] = ledger - (output - input), ["balance"] = balance };
    }
}
