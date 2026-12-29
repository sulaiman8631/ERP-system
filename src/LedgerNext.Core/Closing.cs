namespace LedgerNext;

// Periodic inventory: during the year purchases and sales sit on their own accounts and the stock account
// keeps the opening value. Closing the year empties income and expense, sets the stock account to the
// closing value, and puts the difference, which is the profit, on an account for that year.
public static class Closing
{
    /// <summary>Finds the accounts these features need in an imported chart by their names, or adds them.</summary>
    public static void EnsureRoles(Db db) => db.Tx(() =>
    {
        foreach (var (r, kind, names) in new (string, string, string[])[] { ("bank", "asset", ["البنك"]), ("chq_in", "asset", ["حافظة الشيكات الواردة"]), ("chq_deposit", "asset", ["شيكات برسم التحصيل"]), ("chq_out", "liability", ["شيكات صادرة", "الشيكات الصادرة"]),
            ("stock", "asset", ["بضاعة اول مدة", "بضاعة أول المدة"]), ("profit", "liability", ["ارباح وخسائر"]) })
        {
            if (db.Setting($"acc_{r}") != "") continue;
            var id = db.All("SELECT a.id, a.name, a.kind, EXISTS (SELECT 1 FROM accounts c WHERE c.parent_id = a.id) AS parent FROM accounts a WHERE active = 1 ORDER BY code")
                .FirstOrDefault(a => r == "profit" ? Fold(a.S("name")) == Fold(names[0]) && !db.Any("SELECT 1 FROM journal_lines WHERE account_id = ? LIMIT 1", a["id"]) : !a.B("parent") && names.Any(n => Fold(a.S("name")).StartsWith(Fold(n), StringComparison.Ordinal)))?.N("id");
            if (id == null)
            {
                if (db.Val("SELECT id FROM accounts WHERE parent_id IS NULL AND kind = ? ORDER BY code LIMIT 1", kind) is not long root) continue;
                id = Company.InsertAccount(db, root, Ledger.NextCode(db, root), Company.ROLES[r].Split(" (")[0], kind);
            }
            db.Set($"acc_{r}", Str(id.Value));
        }
    });

    /// <summary>Stock on a date, by the cost method chosen for the file; without one, at the average of all purchases up to then.</summary>
    static Row StockValue(Db db, string date)
    {
        var rows = db.All("""
            SELECT i.id, s.q, i.cost_qty - COALESCE(p.q, 0) AS cq, i.cost_value - COALESCE(p.v, 0) AS cv FROM (SELECT item_id, SUM(qty) AS q FROM stock_moves WHERE date <= ? GROUP BY 1 HAVING q <> 0) s JOIN items i ON i.id = s.item_id
            LEFT JOIN (SELECT l.item_id, SUM(l.base_qty) AS q, SUM(l.cost) AS v FROM invoice_lines l JOIN invoices v ON v.id = l.invoice_id WHERE v.kind = 'purchase' AND v.void_journal_id IS NULL AND v.date > ? GROUP BY 1) p ON p.item_id = i.id
            """, date, date);
        var costs = Costs.Stock(db, date); long net = 0, positive = 0, negative = 0, unknown = 0;
        foreach (var r in rows)
        {
            if (r.L("q") < 0) negative++;
            var worth = costs != null ? Costs.Worth(costs, r.L("id"), r.L("q")) : r.L("cq") > 0 ? MulDiv(r.L("cv"), r.L("q"), r.L("cq")) : null;
            if (worth is not { } v) { unknown++; continue; }
            net += v; if (v > 0) positive += v;
        }
        return new Row { ["net"] = net, ["positive"] = positive, ["negative"] = negative, ["unknown"] = unknown, ["items"] = rows.Count }.With(costs == null ? [] : new Row { ["method"] = Costs.Method(db) });
    }
    const string ACTIVE = "reopened_by IS NULL";
    /// <summary>Income, expenses and stock from the last closing up to a date.</summary>
    public static Row Results(Db db, User u, Row q)
    {
        u.Need("reports"); u.Need("cost");
        var date = Day(q["date"]); var closed = db.Get($"SELECT * FROM closings WHERE date = ? AND {ACTIVE}", date);
        var from = db.Val($"SELECT MAX(date) AS d FROM closings WHERE date < ? AND {ACTIVE}", date);
        var rows = db.All("""
            SELECT a.id, a.code, a.name, a.kind, SUM(l.debit - l.credit) AS v FROM journal_lines l JOIN journal j ON j.id = l.journal_id JOIN accounts a ON a.id = l.account_id
            WHERE a.kind IN ('income','expense') AND j.kind <> 'closing' AND j.date <= ? AND (? IS NULL OR j.date > ?) GROUP BY a.id HAVING v <> 0 ORDER BY a.code
            """, date, from, from);
        long? stock = db.SettingId("acc_stock") is var s and not 0 ? s : null;
        var opening = closed != null ? closed.L("opening_stock") : stock != null ? db.Num("SELECT COALESCE(SUM(debit - credit), 0) AS v FROM journal_lines l JOIN journal j ON j.id = l.journal_id WHERE account_id = ? AND j.date <= ?", stock, date) : 0;
        return new Row { ["from"] = from, ["date"] = date, ["rows"] = rows, ["openingStock"] = opening, ["stockAccount"] = stock, ["closed"] = closed == null ? null : new Row { ["id"] = closed["id"], ["stock"] = closed["stock"], ["profit"] = closed["profit"] },
            ["stock"] = StockValue(db, date), ["importedAt"] = db.Setting("imported_at") };
    }
    public static object CloseYear(Db db, User u, Row input)
    {
        if (!u.Admin) throw new AppError("إقفال السنة لمدير النظام فقط", 403);
        var date = Day(input["date"]); var stock = Int(input["stock"], "قيمة بضاعة آخر المدة");
        if (string.CompareOrdinal(date, Day(input["today"])) > 0) throw new AppError("لا يمكن إقفال سنة لم تنتهِ بعد");
        return db.Tx(() =>
        {
            var last = db.Val($"SELECT MAX(date) AS d FROM closings WHERE {ACTIVE}") as string; var locked = db.Setting("lock_date");
            if (last != null && string.CompareOrdinal(date, last) <= 0) throw new AppError($"السنة مقفلة حتى {last}");
            if (string.CompareOrdinal(locked, date) >= 0) throw new AppError($"الفترة حتى {locked} مقفلة، فلا يمكن ترحيل قيد الإقفال");
            var r = Results(db, u, new Row { ["date"] = date }); long parent = Ledger.Role(db, "profit"), account = Ledger.Role(db, "stock"); var rows = (List<Row>)r["rows"]!;
            if (rows.Count == 0) throw new AppError("لا توجد إيرادات أو مصروفات لإقفالها");
            Line Side(long acc, long v) => new(acc, Math.Max(v, 0), Math.Max(-v, 0));
            var lines = rows.Select(x => Side(x.L("id"), -x.L("v"))).ToList();
            long change = stock - r.L("openingStock"), profit = change - rows.Sum(x => x.L("v"));
            if (change != 0) lines.Add(Side(account, change));
            string year = date[..4], name = $"أرباح وخسائر {year}";
            var target = db.Val("SELECT id FROM accounts WHERE parent_id = ? AND name = ?", parent, name) as long? ?? Company.InsertAccount(db, parent, Ledger.NextCode(db, parent), name, (string)db.Val("SELECT kind FROM accounts WHERE id = ?", parent)!);
            if (profit != 0) lines.Add(Side(target, -profit));
            var j = Ledger.Post(db, new(date, "closing", year, $"إقفال سنة {year}", null, 1, RATE, u), lines);
            var id = db.Insert("INSERT INTO closings (date, journal_id, opening_stock, stock, profit, previous_lock) VALUES (?,?,?,?,?,?)", date, j, r["openingStock"], stock, profit, locked);
            db.Set("lock_date", date);
            db.Log(u, "إقفال السنة", $"{date} | الربح {M(profit)}");
            return new Row { ["id"] = id, ["profit"] = profit };
        });
    }
    /// <summary>Opens the last closed year again, for late documents. The closing entry is reversed, not deleted.</summary>
    public static object Reopen(Db db, User u, long id, Row _)
    {
        if (!u.Admin) throw new AppError("إعادة فتح السنة لمدير النظام فقط", 403);
        return db.Tx(() =>
        {
            var c = db.Get($"SELECT * FROM closings WHERE id = ? AND {ACTIVE}", id) ?? throw new AppError("الإقفال غير موجود");
            if (db.Any($"SELECT 1 FROM closings WHERE date > ? AND {ACTIVE}", c["date"])) throw new AppError("أعد فتح السنة الأحدث أولًا");
            if (db.Setting("lock_date") != c.S("date")) throw new AppError("أُقفلت فترة بعد هذه السنة، فلا يمكن إعادة فتحها");
            db.Set("lock_date", c.S("previous_lock"));
            db.Run("UPDATE closings SET reopened_by = ? WHERE id = ?", Ledger.Reverse(db, u, c.L("journal_id"), c.S("date"), "closing"), id);
            db.Log(u, "إعادة فتح السنة", c.S("date"));
            return Ledger.OK;
        });
    }
    public static object List(Db db, User u, Row _)
    {
        u.Need("reports"); u.Need("cost");
        return db.All("SELECT id, date, stock, profit, reopened_by IS NOT NULL AS reopened FROM closings ORDER BY id DESC");
    }
}
