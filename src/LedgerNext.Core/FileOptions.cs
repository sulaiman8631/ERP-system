namespace LedgerNext;

/// <summary>
/// Crystal's «خيارات ملف»: number formats, the accounting period and the warnings.
/// They stand around the documents' own code, so with everything off nothing changes.
/// </summary>
public static class FileOptions
{
    static readonly string[] FLAGS = ["parens", "inPeriod", "noPast", "noFuture", "sameName", "warnMin", "warnMax", "needBarcode"], ON = ["onlyWord", "warnNegative"];
    static bool installed;
    public static void AddOffice()
    {
        if (installed) return; installed = true;
        Api.Wrap("GET", "boot", h => (db, u, q) => ((Row)h(db, u, q)!).With("file", Read(db)));
        Api.Add("POST", "options", (Api.Handler)Save);
        foreach (var path in new[] { "invoices", "vouchers", "orders", "stockdocs" }) Api.Wrap("POST", path, h => (db, u, input) => { CheckDate(db, input); return h(db, u, input); });
        Api.Wrap("POST", "invoices", h => (db, u, input) => Notes(db, input, h(db, u, input)));
        Api.Wrap("POST", "stockdocs", h => (db, u, input) => Notes(db, input, h(db, u, input)));
        foreach (var path in new[] { "accounts", "parties" }) Api.Wrap("POST", path, h => (db, u, input) => { OneName(db, input); return h(db, u, input); });
        Api.Wrap("POST", "items", h => (db, u, input) => db.Tx(() =>
        {
            if (Read(db).B("needBarcode") && !input.A("units").OfType<Row>().Any(x => x.S("barcode").Trim() != "")) throw new AppError("أدخل باركودًا واحدًا على الأقل لهذه المادة");
            var r = (Row)h(db, u, input)!;
            if (input.Has("maxQty")) { db.Run("DELETE FROM item_max WHERE item_id = ?", r["id"]); if (Int(input["maxQty"] ?? 0L, "الحد الأعلى") is > 0 and var most) db.Run("INSERT INTO item_max VALUES (?,?)", r["id"], most); }
            Costs.Follow(db, [r.L("id")]); // the card's price stands for a cost not known
            return (object?)r;
        }));
        Api.Wrap("GET", "find/items", h => (db, u, q) =>
        {
            var rows = h(db, u, q);
            if (rows is List<Row> list && db.Any("SELECT 1 FROM item_max LIMIT 1")) foreach (var r in list) if (db.Val("SELECT qty FROM item_max WHERE item_id = ?", r["id"]) is { } most) r["max_qty"] = most;
            return rows;
        });
        Api.Wrap("POST", "backup", h => (db, u, input) => { var r = (Row)h(db, u, input)!; Second(db, Path.Combine(Backups.Folder(db.Path), r.S("file"))); return r; });
    }

    public static Row Read(Db db)
    {
        var v = db.Setting("opt_file") is var s and not "" ? Js.ParseRow(s) : []; var r = new Row { ["priceDigits"] = v.Has("priceDigits") ? v["priceDigits"] : 2L, ["qtyDigits"] = v.Has("qtyDigits") ? v["qtyDigits"] : 0L };
        foreach (var k in FLAGS) r[k] = v.True(k); r["costMethod"] = Costs.Method(db);
        foreach (var k in ON) r[k] = !v.Has(k) || v.True(k);
        foreach (var k in new[] { "periodFrom", "periodTo", "backupDir" }) r[k] = v.S(k);
        return r;
    }
    static object? Save(Db db, User u, Row input)
    {
        u.Need("settings"); var old = Read(db); var r = new Row(old);
        foreach (var k in FLAGS.Concat(ON)) if (input.Has(k)) r[k] = input.True(k);
        foreach (var k in new[] { "priceDigits", "qtyDigits" }) if (input.Has(k)) r[k] = Int(input[k], "عدد الخانات", 0, 3);
        foreach (var k in new[] { "periodFrom", "periodTo" }) if (input.Has(k)) r[k] = input.B(k) ? Day(input[k], "الفترة المحاسبية") : "";
        if (r.S("periodFrom") != "" && r.S("periodTo") != "" && string.CompareOrdinal(r.S("periodTo"), r.S("periodFrom")) < 0) throw new AppError("نهاية الفترة المحاسبية قبل بدايتها");
        if (r.B("inPeriod") && r.S("periodFrom") == "" && r.S("periodTo") == "") throw new AppError("حدد الفترة المحاسبية أولًا");
        if (input.Has("backupDir") && input.S("backupDir").Trim() is var dir && dir != old.S("backupDir"))
        {
            Auth.NeedAdmin(u);
            if (dir != "" && !(Path.IsPathFullyQualified(dir) && Directory.Exists(dir))) throw new AppError("مجلد النسخة الثانية غير موجود على جهاز الخادم");
            r["backupDir"] = dir;
        }
        if (input.B("costMethod") && input.S("costMethod") != old.S("costMethod")) { r["costMethod"] = input.S("costMethod"); db.Tx(() => Costs.Choose(db, input.S("costMethod"))); }
        db.Set("opt_file", Js.Stringify(r)); db.Log(u, "تعديل خيارات الملف", string.Join("، ", r.Where(x => !Equals(x.Value, old[x.Key])).Select(x => $"{x.Key}: {x.Value}")));
        return Ledger.OK;
    }

    static void CheckDate(Db db, Row input)
    {
        var o = Read(db); if (!(o.B("inPeriod") || o.B("noPast") || o.B("noFuture"))) return;
        string date = Day(input["date"]), from = o.S("periodFrom"), to = o.S("periodTo"), today = Today();
        if (o.B("inPeriod") && ((from != "" && string.CompareOrdinal(date, from) < 0) || (to != "" && string.CompareOrdinal(date, to) > 0))) throw new AppError($"التاريخ {date} خارج الفترة المحاسبية");
        if (o.B("noPast") && string.CompareOrdinal(date, today) < 0) throw new AppError("لا يُسمح بتاريخ قبل اليوم");
        if (o.B("noFuture") && string.CompareOrdinal(date, today) > 0) throw new AppError("لا يُسمح بتاريخ بعد اليوم");
    }
    static void OneName(Db db, Row input)
    {
        if (!Read(db).B("sameName")) return;
        var name = Fold(input.S("name")); var id = OptId(input["id"], "الحساب") ?? 0;
        if (db.All("SELECT name FROM accounts WHERE id <> ?", id).Any(a => Fold(a.S("name")) == name)) throw new AppError("يوجد حساب بهذا الاسم");
    }
    /// <summary>Adds or removes what is said after a document is saved.</summary>
    static object? Notes(Db db, Row input, object? result)
    {
        var o = Read(db); if (result is not Row r || r["warnings"] is not List<string> said) return result;
        if (!o.B("warnNegative")) said.RemoveAll(w => w.StartsWith("أصبح رصيد"));
        if (o.B("warnMin") || o.B("warnMax"))
            foreach (var id in input.A("lines").OfType<Row>().Select(l => l["itemId"]).Distinct())
            {
                var i = db.Get("SELECT i.name, i.reorder_qty AS least, COALESCE(m.qty, 0) AS most, COALESCE((SELECT SUM(qty) FROM stock WHERE item_id = i.id), 0) AS now FROM items i LEFT JOIN item_max m ON m.item_id = i.id WHERE i.id = ?", id); if (i == null) continue;
                if (o.B("warnMin") && i.L("least") > 0 && i.L("now") <= i.L("least")) said.Add($"بلغت «{i.S("name")}» الحد الأدنى: الرصيد {M(i.L("now"))}");
                if (o.B("warnMax") && i.L("most") > 0 && i.L("now") >= i.L("most")) said.Add($"بلغت «{i.S("name")}» الحد الأعلى: الرصيد {M(i.L("now"))}");
            }
        return r;
    }
    /// <summary>Puts a copy on another disk or a synchronised folder, for the day the first disk fails.</summary>
    public static void Second(Db db, string file)
    {
        var dir = Read(db).S("backupDir"); if (dir == "") return;
        try
        {
            var target = Path.Combine(dir, Path.GetFileName(file)); File.Copy(file, target + ".part", true); File.Move(target + ".part", target, true);
            foreach (var f in Directory.GetFiles(dir, "auto-????-??-??.db").Order(StringComparer.Ordinal).SkipLast(30)) File.Delete(f);
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { throw new AppError($"تمت النسخة على جهاز الخادم، لكن تعذر وضع نسخة ثانية في {dir}"); }
    }
}
