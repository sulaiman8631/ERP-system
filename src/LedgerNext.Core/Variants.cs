namespace LedgerNext;

/// <summary>
/// «الألوان والمقاسات»: one item that comes in many colours and sizes. Every combination is an item of its own, with its own stock,
/// barcode, price and picture, so documents, stock and reports treat it like any other; the parent only gathers them and is not sold itself.
/// </summary>
public static class Variants
{
    static bool installed;
    const int MOST = 400;

    public static void AddOffice()
    {
        if (installed) return; installed = true;
        Api.Add("GET", "variants", (Api.Handler)Setup); Api.Add("POST", "variants/axis", (Api.Handler)SaveAxis); Api.Add("POST", "variants/values", (Api.Handler)SaveValues); Api.Add("POST", "variants/set", (Api.Handler)SaveSet); Api.Add("POST", "variants/delete", (Api.Handler)Drop);
        Api.Add("GET", "item-variants", (Api.Handler)Of); Api.Add("POST", "item-variants", (Api.Handler)Make); Api.Add("POST", "item-variants/save", (Api.Handler)SaveRows); Api.Add("POST", "item-variants/delete", (Api.Handler)Remove);
        // What is changed on the parent's card reaches its variants, except where a variant was given something of its own.
        Api.Wrap("POST", "items", h => (db, u, input) => db.Tx(() =>
        {
            u.Need("items"); var id = OptId(input["id"], "المادة"); var kids = id is { } p ? Kids(db, p) : [];
            if (kids.Count == 0) return h(db, u, input);
            var before = ItemCards.Form(db, id!.Value); var r = h(db, u, input); Spread(db, u, before, ItemCards.Form(db, id.Value), kids); return r;
        }));
    }

    /// <summary>The colours and sizes most shops use, once; the company then changes them as it likes.</summary>
    public static void Start(Db db)
    {
        if (db.Setting("variants_ready") != "") return;
        db.Tx(() =>
        {
            long color = db.Insert("INSERT INTO variant_axes (name, kind) VALUES ('اللون', 'color')"), size = db.Insert("INSERT INTO variant_axes (name, kind) VALUES ('المقاس', 'size')");
            var ids = new Dictionary<string, long>(); long sort = 0;
            void Value(long axis, string name, string code, string? hex) { if (!ids.ContainsKey(name)) ids[name] = db.Insert("INSERT INTO variant_values (axis_id, name, code, hex, sort) VALUES (?,?,?,?,?)", axis, name, code, hex, ++sort); }
            void Set(long axis, string name, IEnumerable<string> values) { var all = values.ToList(); foreach (var v in all) if (axis == size) Value(axis, v, v.Replace(" سنة", "Y").Replace(" شهر", "M"), null); db.Run("INSERT INTO variant_sets (axis_id, name, data) VALUES (?,?,?)", axis, name, Js.Stringify(all.Select(v => (object?)ids[v]).ToList())); }
            IEnumerable<string> To(int from, int to, int step = 1) => Enumerable.Range(0, (to - from) / step + 1).Select(n => Str(from + n * step));
            foreach (var (n, c, x) in new[] { ("أسود", "BK", "#1c1c1c"), ("أبيض", "WH", "#ffffff"), ("رمادي", "GY", "#8b8f94"), ("كحلي", "NV", "#1b2a4e"), ("أزرق", "BL", "#1f6fd1"), ("سماوي", "SK", "#7cc4ee"), ("أحمر", "RD", "#cf2027"), ("خمري", "MR", "#6d1a2d"), ("زهري", "PK", "#f29bb6"), ("برتقالي", "OR", "#f0812a"), ("أصفر", "YL", "#f5cf2f"), ("أخضر", "GN", "#2f8f46"), ("زيتي", "OL", "#5d6334"), ("بني", "BR", "#6b4327"), ("بيج", "BG", "#dcc7a1"), ("بنفسجي", "PR", "#76439b") }) Value(color, n, c, x);
            Set(color, "الألوان الأساسية", ["أسود", "أبيض", "رمادي", "كحلي", "أزرق", "أحمر"]);
            Set(size, "ملابس", ["S", "M", "L", "XL", "2XL", "3XL"]); Set(size, "ملابس كبيرة", ["XL", "2XL", "3XL", "4XL", "5XL", "6XL"]); Set(size, "ملابس أطفال", ["0-3 شهر", "3-6 شهر", "6-12 شهر", "1-2 سنة", "2-3 سنة", "3-4 سنة", "5-6 سنة", "7-8 سنة", "9-10 سنة", "11-12 سنة"]);
            Set(size, "أحذية رجالي", To(39, 46)); Set(size, "أحذية نسائي", To(35, 41)); Set(size, "أحذية أطفال", To(22, 35)); Set(size, "بناطيل", To(28, 44, 2));
            db.Set("variants_ready", "1");
        });
    }

    // ---------- colours, sizes and ready groups ----------

    static object Setup(Db db, User u, Row _)
    {
        u.Need("items");
        var values = db.All("SELECT v.id, v.axis_id, v.name, v.code, v.hex, (SELECT COUNT(*) FROM item_variant_values x WHERE x.value_id = v.id) AS used FROM variant_values v ORDER BY v.sort, v.id").ToLookup(v => v.L("axis_id"));
        var sets = db.All("SELECT id, axis_id, name, data FROM variant_sets ORDER BY id").ToLookup(s => s.L("axis_id"));
        return db.All("SELECT id, name, kind FROM variant_axes ORDER BY id").Select(a => a.With(new Row { ["values"] = values[a.L("id")].ToList(), ["sets"] = sets[a.L("id")].Select(s => new Row { ["id"] = s["id"], ["name"] = s["name"], ["values"] = Js.Parse(s.S("data")) }).ToList() })).ToList();
    }
    static Row Axis(Db db, object? id) => db.Get("SELECT id, name, kind FROM variant_axes WHERE id = ?", Int(id, "الخاصية", 1)) ?? throw new AppError("الخاصية غير موجودة", 404);
    static object SaveAxis(Db db, User u, Row input)
    {
        u.Need("items"); var name = Text(input["name"], "الاسم", true, 40);
        return db.Tx(() => Unique("الاسم", () =>
        {
            if (OptId(input["id"], "الخاصية") is { } id) { Axis(db, id); db.Run("UPDATE variant_axes SET name = ? WHERE id = ?", name, id); return new Row { ["id"] = id }; }
            if (db.Num("SELECT COUNT(*) FROM variant_axes") >= 12) throw new AppError("عدد الخصائص كبير");
            return new Row { ["id"] = db.Insert("INSERT INTO variant_axes (name, kind) VALUES (?,?)", name, OneOf(input["kind"], ["color", "size", "other"], "النوع")) };
        }));
    }
    static string CodeFor(Db db, long axis, string name, string given)
    {
        given = given.Trim().ToUpperInvariant(); if (given == "") given = name.Length <= 8 && name.All(c => char.IsAsciiLetterOrDigit(c) || c is '-' or '.' or '/') ? name.ToUpperInvariant() : "";
        if (given.Length > 10 || given.Any(c => !char.IsAsciiLetterOrDigit(c) && c is not ('-' or '.' or '/'))) throw new AppError("الرمز المختصر بالأرقام والأحرف الإنجليزية فقط، وحتى 10 خانات");
        return given != "" ? given : Str(db.Num("SELECT COUNT(*) + 1 FROM variant_values WHERE axis_id = ?", axis));
    }
    /// <summary>Adds the names given, or changes one value. A new name is written on the variants that carry the old one.</summary>
    static object SaveValues(Db db, User u, Row input)
    {
        u.Need("items");
        return db.Tx(() => Unique("الاسم", () =>
        {
            var hex = Text(input["hex"], "اللون", false, 7); if (hex != "" && !System.Text.RegularExpressions.Regex.IsMatch(hex, "^#[0-9a-fA-F]{6}$")) throw new AppError("اللون غير صحيح"); object? tint = hex == "" ? null : hex;
            if (OptId(input["id"], "القيمة") is { } id)
            {
                var was = db.Get("SELECT * FROM variant_values WHERE id = ?", id) ?? throw new AppError("القيمة غير موجودة", 404); var name = Text(input["name"], "الاسم", true, 40);
                var on = db.All("SELECT v.item_id, v.parent_id FROM item_variant_values x JOIN item_variants v ON v.item_id = x.item_id WHERE x.value_id = ?", id).Select(r => (Item: r.L("item_id"), Name: Title(db, r.L("parent_id"), r.L("item_id")))).ToList();
                db.Run("UPDATE variant_values SET name = ?, code = ?, hex = ? WHERE id = ?", name, CodeFor(db, was.L("axis_id"), name, Text(input["code"], "الرمز", false, 10)), tint, id);
                if (name != was.S("name")) foreach (var (item, old) in on) { if (db.Val("SELECT name FROM items WHERE id = ?", item) as string == old) Rename(db, item, Title(db, Parent(db, item)!.Value, item)); Mark(db, item); }
                return Ledger.OK;
            }
            var axis = Axis(db, input["axisId"]).L("id"); var made = new List<object?>(); var sort = db.Num("SELECT COALESCE(MAX(sort), 0) FROM variant_values");
            var names = input.A("names").Select(n => Text(n, "الاسم", true, 40)).Distinct().ToList(); if (names.Count is 0 or > 100) throw new AppError("اكتب اسمًا واحدًا على الأقل");
            foreach (var n in names) made.Add(db.Val("SELECT id FROM variant_values WHERE axis_id = ? AND name = ?", axis, n) ?? db.Insert("INSERT INTO variant_values (axis_id, name, code, hex, sort) VALUES (?,?,?,?,?)", axis, n, CodeFor(db, axis, n, names.Count == 1 ? Text(input["code"], "الرمز", false, 10) : ""), tint, ++sort));
            return new Row { ["ids"] = made };
        }));
    }
    static object SaveSet(Db db, User u, Row input)
    {
        u.Need("items"); var axis = Axis(db, input["axisId"]).L("id"); var name = Text(input["name"], "اسم المجموعة", true, 60);
        var values = input.A("values").Select(v => Int(v, "القيمة", 1)).Distinct().Where(v => db.Any("SELECT 1 FROM variant_values WHERE id = ? AND axis_id = ?", v, axis)).ToList(); if (values.Count == 0) throw new AppError("اختر قيمة واحدة على الأقل");
        var data = Js.Stringify(values.Select(v => (object?)v).ToList());
        return Unique("اسم المجموعة", () =>
        {
            if (OptId(input["id"], "المجموعة") is { } id) { db.Run("UPDATE variant_sets SET name = ?, data = ? WHERE id = ? AND axis_id = ?", name, data, id, axis); return new Row { ["id"] = id }; }
            return new Row { ["id"] = db.Insert("INSERT INTO variant_sets (axis_id, name, data) VALUES (?,?,?)", axis, name, data) };
        });
    }
    static object Drop(Db db, User u, Row input)
    {
        u.Need("items"); var id = Int(input["id"], "الرقم", 1);
        return db.Tx(() =>
        {
            switch (OneOf(input["what"], ["axis", "value", "set"], "النوع"))
            {
                case "set": db.Run("DELETE FROM variant_sets WHERE id = ?", id); break;
                case "value":
                    if (db.Any("SELECT 1 FROM item_variant_values WHERE value_id = ?", id)) throw new AppError("هذه القيمة مستعملة في مواد، فلا يمكن حذفها");
                    foreach (var s in db.All("SELECT id, data FROM variant_sets")) { var all = Js.Parse(s.S("data")) as List<object?> ?? []; if (all.Remove(id)) db.Run("UPDATE variant_sets SET data = ? WHERE id = ?", Js.Stringify(all), s["id"]); }
                    db.Run("DELETE FROM variant_pictures WHERE value_id = ?", id); db.Run("DELETE FROM variant_values WHERE id = ?", id); break;
                default:
                    if (db.Any("SELECT 1 FROM item_variant_values WHERE axis_id = ?", id)) throw new AppError("هذه الخاصية مستعملة في مواد، فلا يمكن حذفها");
                    db.Run("DELETE FROM variant_pictures WHERE value_id IN (SELECT id FROM variant_values WHERE axis_id = ?)", id); foreach (var t in new[] { "variant_sets", "variant_values" }) db.Run($"DELETE FROM {t} WHERE axis_id = ?", id); db.Run("DELETE FROM variant_axes WHERE id = ?", id); break;
            }
            return Ledger.OK;
        });
    }

    // ---------- the variants of an item ----------

    public static bool Whole(Db db, long item) => db.Any("SELECT 1 FROM item_variants WHERE parent_id = ? LIMIT 1", item);
    public static long? Parent(Db db, long item) => db.Val("SELECT parent_id FROM item_variants WHERE item_id = ?", item) as long?;
    public static List<long> Kids(Db db, long parent) => db.All("SELECT item_id FROM item_variants WHERE parent_id = ? ORDER BY item_id", parent).Select(r => r.L("item_id")).ToList();
    /// <summary>What a variant is: its colour, its size and so on, in the order of the axes.</summary>
    public static List<Row> Values(Db db, long item) => db.All("SELECT v.id, a.id AS axis, a.name AS axis_name, a.kind, v.name, v.code, v.hex, v.sort FROM item_variant_values x JOIN variant_values v ON v.id = x.value_id JOIN variant_axes a ON a.id = x.axis_id WHERE x.item_id = ? ORDER BY a.id", item);
    /// <summary>The same for all variants together: item → values.</summary>
    public static ILookup<long, Row> AllValues(Db db) => db.All("SELECT x.item_id, v.id, a.id AS axis, a.name AS axis_name, a.kind, v.name, v.code, v.hex, v.sort FROM item_variant_values x JOIN variant_values v ON v.id = x.value_id JOIN variant_axes a ON a.id = x.axis_id ORDER BY a.id").ToLookup(r => r.L("item_id"));
    static string Title(string parent, IEnumerable<Row> values) => $"{parent} - {string.Join(" - ", values.Select(v => v.S("name")))}";
    static string Title(Db db, long parent, long item) => Title(db.Val("SELECT name FROM items WHERE id = ?", parent) as string ?? "", Values(db, item));
    static void Rename(Db db, long item, string name) => db.Run("UPDATE items SET name = ?, search = ? WHERE id = ?", name, Fold($"{db.Val("SELECT code FROM items WHERE id = ?", item)} {name} {db.Val("SELECT json_extract(data, '$.latin') FROM item_cards WHERE item_id = ?", item)}".Trim()), item);
    /// <summary>Writes the colour and size on the variant's own card, where reports read them.</summary>
    static void Mark(Db db, long item) { var card = ItemCards.Read(db, item); foreach (var v in Values(db, item)) if (v.S("kind") is var k and not "other") card[k == "color" ? "color" : "measure"] = v["name"]; db.Run("INSERT INTO item_cards VALUES (?,?) ON CONFLICT (item_id) DO UPDATE SET data = excluded.data", item, Js.Stringify(card)); }

    static object Of(Db db, User u, Row q)
    {
        u.Need("items"); var id = QueryId(q["id"], "المادة") ?? throw new AppError("المادة غير موجودة", 404); id = Parent(db, id) ?? id;
        var i = db.Get("SELECT i.id, i.code, i.name, i.active, p.data AS picture FROM items i LEFT JOIN item_pictures p ON p.item_id = i.id WHERE i.id = ?", id) ?? throw new AppError("المادة غير موجودة", 404); var see = u.Can("quantity");
        var rows = Kids(db, id).Select(k =>
        {
            var x = db.Get("SELECT i.id, i.code, i.name, i.active, p.data AS picture FROM items i LEFT JOIN item_pictures p ON p.item_id = i.id WHERE i.id = ?", k)!; var unit = db.Get("SELECT id, name, price, barcode FROM item_units WHERE item_id = ? ORDER BY main DESC, factor LIMIT 1", k)!;
            x["values"] = Values(db, k); x["unit"] = unit["name"]; x["price"] = unit["price"]; x["barcode"] = unit["barcode"]; x["used"] = ItemCards.Used(db, k);
            if (see) { x["stock"] = db.Num("SELECT COALESCE(SUM(qty), 0) FROM stock WHERE item_id = ? AND (? IS NULL OR warehouse_id = ?)", k, u.WarehouseId, u.WarehouseId); x["sold"] = db.Num("SELECT COALESCE(SUM(CASE i.kind WHEN 'sale' THEN l.base_qty ELSE -l.base_qty END), 0) FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id WHERE l.item_id = ? AND i.kind IN ('sale', 'sale_return') AND i.void_journal_id IS NULL", k); }
            return x;
        }).ToList();
        i["pictures"] = new Row(db.All("SELECT value_id, data FROM variant_pictures WHERE parent_id = ?", id).ToDictionary(p => Str(p.L("value_id")), p => p["data"])); i["rows"] = rows; return i;
    }

    /// <summary>Adds every combination of the chosen values that the item does not have yet.</summary>
    static object Make(Db db, User u, Row input)
    {
        u.Need("items"); var id = Int(input["id"], "المادة", 1);
        return db.Tx(() =>
        {
            var parent = db.Get("SELECT id, code, name FROM items WHERE id = ?", id) ?? throw new AppError("المادة غير موجودة", 404);
            if (Parent(db, id) != null) throw new AppError("هذه المادة نفسها لون أو مقاس من مادة أخرى");
            var picks = input.A("picks").OfType<Row>().Select(p => (Axis: Axis(db, p["axisId"]).L("id"), Values: p.A("values").Select(v => db.Get("SELECT id, name, code FROM variant_values WHERE id = ? AND axis_id = ?", Int(v, "القيمة", 1), p["axisId"]) ?? throw new AppError("القيمة غير موجودة")).DistinctBy(v => v.L("id")).ToList())).Where(p => p.Values.Count > 0).OrderBy(p => p.Axis).ToList();
            if (picks.Count == 0) throw new AppError("اختر لونًا أو مقاسًا واحدًا على الأقل"); if (picks.Select(p => p.Axis).Distinct().Count() != picks.Count) throw new AppError("الخاصية مكررة");
            var kids = Kids(db, id); var axes = picks.Select(p => p.Axis).ToList();
            if (kids.Count == 0)
            {
                if (db.Any("SELECT 1 FROM stock WHERE item_id = ? AND qty <> 0", id)) throw new AppError("لهذه المادة رصيد في المستودع. صفّره بتسوية جردية أو عرّف مادة جديدة، ثم أضف الألوان والمقاسات");
                if (db.Any("SELECT 1 FROM order_lines l JOIN orders o ON o.id = l.order_id WHERE l.item_id = ? AND o.closed = 0", id)) throw new AppError("لهذه المادة طلبيات مفتوحة. أغلقها أولًا");
            }
            else if (!Values(db, kids[0]).Select(v => v.L("axis")).SequenceEqual(axes)) throw new AppError($"تشكيلات هذه المادة مبنية على: {string.Join(" و", Values(db, kids[0]).Select(v => v.S("axis_name")))}. اختر من كل واحدة منها");
            var total = picks.Aggregate(1L, (n, p) => n * p.Values.Count); if (total + kids.Count > MOST) throw new AppError($"العدد كبير: {total}. الحد {MOST} لكل مادة");
            var have = kids.Select(k => string.Join(",", Values(db, k).Select(v => v.L("id")))).ToHashSet(); var form = ItemCards.Form(db, id); var bars = input.True("barcodes"); var made = 0L; var fresh = input.A("fresh").OfType<long>().ToHashSet();
            IEnumerable<List<Row>> all = [[]]; foreach (var p in picks) all = all.SelectMany(done => p.Values.Select(v => done.Append(v).ToList()));
            foreach (var values in all.ToList())
            {
                if (fresh.Count > 0 && !values.Any(v => fresh.Contains(v.L("id")))) continue;
                if (have.Contains(string.Join(",", values.Select(v => v.L("id"))))) continue;
                var code = $"{parent.S("code")}-{string.Join("-", values.Select(v => v.S("code")))}"; if (code.Length > 36) code = code[..36]; var free = code; for (var n = 2; db.Any("SELECT 1 FROM items WHERE code = ?", free); n++) free = $"{code}.{n}";
                var x = Copy(form); x["id"] = null; x["code"] = free; x["name"] = Title(parent.S("name"), values);
                foreach (var unit in x.A("units").OfType<Row>()) { unit["id"] = null; unit["barcode"] = ""; unit["barcodes"] = new List<object?>(); }
                var item = ItemCards.Put(db, u, x); db.Run("INSERT INTO item_variants VALUES (?,?)", item, id);
                foreach (var (axis, value) in axes.Zip(values)) db.Run("INSERT INTO item_variant_values VALUES (?,?,?)", item, axis, value["id"]);
                if (bars) foreach (var unit in db.All("SELECT id FROM item_units WHERE item_id = ?", item)) db.Run("UPDATE item_units SET barcode = ? WHERE id = ?", Barcode(unit.L("id")), unit["id"]);
                Mark(db, item); made++;
            }
            if (made == 0) throw new AppError("كل هذه الألوان والمقاسات مضافة من قبل");
            db.Log(u, "ألوان ومقاسات", $"{parent["code"]} {parent["name"]}: إضافة {made}"); return new Row { ["made"] = made };
        });
    }
    static Row Copy(Row r) => Js.ParseRow(Js.Stringify(r));
    /// <summary>A barcode for use inside the shop (EAN-13 beginning with 2), never the same for two units.</summary>
    static string Barcode(long unit) { var s = "2" + unit.ToString("D11", System.Globalization.CultureInfo.InvariantCulture); var sum = s.Select((c, i) => (c - '0') * (i % 2 == 0 ? 1 : 3)).Sum(); return s + (char)('0' + (10 - sum % 10) % 10); }

    static string Picture(object? v)
    {
        var p = v as string ?? ""; if (p != "" && (p.Length > 700_000 || !p.StartsWith("data:image/", StringComparison.Ordinal) || !p.Contains(";base64,"))) throw new AppError("الصورة غير صالحة أو كبيرة"); return p;
    }
    static object SaveRows(Db db, User u, Row input)
    {
        u.Need("items"); var id = Int(input["id"], "المادة", 1);
        return db.Tx(() => Unique("الباركود أو الرقم", () =>
        {
            if (!db.Any("SELECT 1 FROM items WHERE id = ?", id)) throw new AppError("المادة غير موجودة", 404); var changed = 0;
            foreach (var r in input.A("rows").OfType<Row>())
            {
                var item = Int(r["id"], "المادة", 1); if (Parent(db, item) != id) throw new AppError("اللون أو المقاس لا يتبع هذه المادة"); changed++;
                var unit = db.Get("SELECT id FROM item_units WHERE item_id = ? ORDER BY main DESC, factor LIMIT 1", item)!["id"];
                if (r.Has("price")) db.Run("UPDATE item_units SET price = ? WHERE id = ?", Int(r["price"], "السعر"), unit);
                if (r.Has("barcode"))
                {
                    var b = Text(r["barcode"], "الباركود", false, 60); if (b != "" && db.Any("SELECT 1 FROM item_barcodes WHERE barcode = ?", b)) throw new AppError($"الباركود {b} مستعمل باركودًا بديلًا لمادة أخرى");
                    db.Run("UPDATE item_units SET barcode = ? WHERE id = ?", b == "" ? null : b, unit);
                }
                if (r.Has("active")) db.Run("UPDATE items SET active = ? WHERE id = ?", r.True("active"), item);
                if (r.Has("picture")) { var p = Picture(r["picture"]); db.Run("DELETE FROM item_pictures WHERE item_id = ?", item); if (p != "") db.Run("INSERT INTO item_pictures (item_id, data, at) VALUES (?,?,?)", item, p, Now()); }
            }
            if (input["pictures"] is Row pictures) foreach (var (key, v) in pictures)
            {
                var value = Int(Num(key), "اللون", 1); var p = Picture(v); db.Run("DELETE FROM variant_pictures WHERE parent_id = ? AND value_id = ?", id, value);
                if (p != "") db.Run("INSERT INTO variant_pictures VALUES (?,?,?,?)", id, value, p, Now()); changed++;
            }
            if (changed > 0) db.Log(u, "ألوان ومقاسات", $"{db.Val("SELECT code || ' ' || name FROM items WHERE id = ?", id)}: تعديل {changed}"); return Ledger.OK;
        }));
    }
    /// <summary>Takes variants off: those never used are deleted, the others are kept for their history and no longer offered.</summary>
    static object Remove(Db db, User u, Row input)
    {
        u.Need("items"); var id = Int(input["id"], "المادة", 1);
        return db.Tx(() =>
        {
            long gone = 0, kept = 0;
            foreach (var v in input.A("items"))
            {
                var item = Int(v, "المادة", 1); if (Parent(db, item) != id) throw new AppError("اللون أو المقاس لا يتبع هذه المادة");
                if (ItemCards.Used(db, item)) { db.Run("UPDATE items SET active = 0 WHERE id = ?", item); kept++; } else { ItemCards.Erase(db, item); gone++; }
            }
            db.Log(u, "ألوان ومقاسات", $"{db.Val("SELECT code || ' ' || name FROM items WHERE id = ?", id)}: حذف {gone}، إيقاف {kept}"); return new Row { ["gone"] = gone, ["kept"] = kept };
        });
    }

    /// <summary>Carries a change of the parent's card to its variants. What a variant already had different stays its own.</summary>
    static void Spread(Db db, User u, Row before, Row after, List<long> kids)
    {
        static bool Same(object? a, object? b) => Js.Stringify(a) == Js.Stringify(b);
        if (Same(before, after)) return;
        List<Row> was = before.A("units").OfType<Row>().ToList(), now = after.A("units").OfType<Row>().ToList(); string old = before.S("name"), name = after.S("name");
        foreach (var kid in kids)
        {
            var x = ItemCards.Form(db, kid); var text = Js.Stringify(x); var values = Values(db, kid);
            void Follow(Row to, Row from, Row then, IEnumerable<string> keys) { foreach (var k in keys) if (Same(to[k], from[k]) && !Same(from[k], then[k])) to[k] = then[k]; }
            if (x.S("name") == Title(old, values)) x["name"] = Title(name, values);
            Follow(x, before, after, ["active", "reorderQty", "maxQty", "track", "taxBp", "buyPrice"]);
            var card = (Row)x["card"]!; Follow(card, (Row)before["card"]!, (Row)after["card"]!, ((Row)after["card"]!).Keys.Where(k => k is not ("color" or "measure" or "alternatives")).ToList());
            var units = new List<object?>();
            foreach (var n in now)
            {
                var o = was.FirstOrDefault(w => w["id"] is { } known && Same(known, n["id"])); var mine = o == null ? null : x.A("units").OfType<Row>().FirstOrDefault(m => Same(m["name"], o["name"]) && Same(m["factor"], o["factor"]));
                if (mine == null) { mine = x.A("units").OfType<Row>().FirstOrDefault(m => Same(m["name"], n["name"]) && Same(m["factor"], n["factor"])); if (mine == null) { mine = Copy(n); mine["id"] = null; mine["barcode"] = ""; mine["barcodes"] = new List<object?>(); } }
                else
                {
                    Follow(mine, o!, n, ["name", "factor", "price", "cost", "minPrice"]); if (Same(mine["giftEvery"], o!["giftEvery"]) && Same(mine["giftQty"], o["giftQty"])) { mine["giftEvery"] = n["giftEvery"]; mine["giftQty"] = n["giftQty"]; }
                    var prices = (Row)mine["prices"]!; Row p0 = (Row)o["prices"]!, p1 = (Row)n["prices"]!; foreach (var k in p0.Keys.Union(p1.Keys).ToList()) if (Same(prices[k], p0[k])) { if (p1[k] == null) prices.Remove(k); else prices[k] = p1[k]; }
                }
                units.Add(mine);
            }
            // A unit only the variant has, or one its documents still name, is left as it is.
            foreach (var m in x.A("units").OfType<Row>().Where(m => !units.Contains(m))) if (!was.Any(w => Same(w["name"], m["name"]) && Same(w["factor"], m["factor"])) || db.Any("SELECT 1 FROM invoice_lines WHERE unit_id = ?1 UNION ALL SELECT 1 FROM order_lines WHERE unit_id = ?1 LIMIT 1", m["id"])) units.Add(m);
            x["units"] = units; if (Js.Stringify(x) != text) ItemCards.Put(db, u, x);
        }
    }

    // ---------- pictures for the tablets ----------

    const string PICS = """
        SELECT CASE WHEN own.item_id IS NOT NULL THEN 'i' || i.id || '-' || own.at WHEN tint.value_id IS NOT NULL THEN 'v' || i.id || '-' || tint.value_id || '-' || tint.at ELSE 'p' || i.id || '-' || top.at END AS id, i.id AS item_id, COALESCE(own.at, tint.at, top.at) AS at
        FROM items i LEFT JOIN item_variants v ON v.item_id = i.id LEFT JOIN item_pictures own ON own.item_id = i.id LEFT JOIN item_pictures top ON top.item_id = v.parent_id
          LEFT JOIN variant_pictures tint ON tint.parent_id = v.parent_id AND tint.value_id = (SELECT MIN(p.value_id) FROM variant_pictures p JOIN item_variant_values x ON x.value_id = p.value_id WHERE p.parent_id = v.parent_id AND x.item_id = i.id)
        WHERE i.active = 1 AND NOT EXISTS (SELECT 1 FROM item_variants k WHERE k.parent_id = i.id) AND (own.item_id IS NOT NULL OR tint.value_id IS NOT NULL OR top.item_id IS NOT NULL)
        """;
    /// <summary>The picture of every item: its own, else its colour's, else its parent's. A changed picture gets a new number, so tablets fetch it again.</summary>
    public static List<Row> Manifest(Db db) => db.All($"{PICS} ORDER BY i.id").Select(p => new Row { ["id"] = p["id"], ["itemId"] = Str(p.L("item_id")), ["modifiedAtUtc"] = Iso(DateTimeOffset.FromUnixTimeMilliseconds(p.L("at")).UtcDateTime) }).ToList();
    public static (string Type, byte[] Bytes)? Image(Db db, string id)
    {
        var p = id.Length > 1 ? id[1..].Split('-') : []; if (p.Length < 2 || p.Any(x => !long.TryParse(x, out _))) return null; var n = p.Select(long.Parse).ToArray();
        var data = (id[0], n.Length) switch
        {
            ('i', 2) => db.Val("SELECT data FROM item_pictures WHERE item_id = ? AND at = ?", n[0], n[1]),
            ('p', 2) => db.Val("SELECT data FROM item_pictures WHERE item_id = (SELECT parent_id FROM item_variants WHERE item_id = ?) AND at = ?", n[0], n[1]),
            ('v', 3) => db.Val("SELECT data FROM variant_pictures WHERE parent_id = (SELECT parent_id FROM item_variants WHERE item_id = ?) AND value_id = ? AND at = ?", n[0], n[1], n[2]), _ => null,
        } as string;
        var cut = data?.IndexOf(";base64,", StringComparison.Ordinal) ?? -1; if (cut < 0) return null;
        try { return (data![5..cut], Convert.FromBase64String(data[(cut + 8)..])); } catch (FormatException) { return null; }
    }
}
