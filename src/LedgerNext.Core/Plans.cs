namespace LedgerNext;

// An instalment plan is only a schedule over a customer's debt; it posts nothing.
// Receipts are linked to it and fill the instalments from the earliest on.
public static class Plans
{
    const string PAID = """
        SELECT p.plan_id, SUM(p.amount - COALESCE((SELECT SUM(c.amount) FROM cheques c WHERE c.journal_id = p.journal_id AND c.status = 'returned'), 0)) AS paid
        FROM plan_payments p WHERE NOT EXISTS (SELECT 1 FROM journal r WHERE r.reverses = p.journal_id) GROUP BY p.plan_id
        """;
    public static object Save(Db db, User u, Row input)
    {
        u.Need("receipt");
        string key = Text(input["clientKey"], "مفتاح النموذج", true, 80), date = Day(input["date"]), memo = Text(input["memo"], "البيان", false);
        var lines = Lst(input["lines"], "أقساط").Select(l => new Row { ["due"] = Day(l["due"], "تاريخ القسط"), ["amount"] = Int(l["amount"], "مبلغ القسط", 1) }).OrderBy(l => l.S("due"), StringComparer.Ordinal).ToList();
        var total = Int(lines.Sum(l => l.L("amount")), "المجموع");
        if (total != input.N("total")) throw new AppError($"مجموع الأقساط {M(total)} لا يساوي المبلغ المقسط");
        var hash = Ledger.RequestHash(date, memo, input["accountId"], input["invoiceId"], input["branchId"], lines);
        return db.Tx(() =>
        {
            if (Ledger.Repeated(db.Get("SELECT id, id AS number, request_hash FROM plans WHERE client_key = ?", key), hash) is { } seen) return seen;
            var account = Ledger.Postable(db, input["accountId"], "العميل"); var invoice = OptId(input["invoiceId"], "الفاتورة"); var branch = Ledger.BranchFor(db, u, input["branchId"]);
            if (invoice != null && !db.Any("SELECT 1 FROM invoices WHERE id = ? AND kind = 'sale' AND account_id = ? AND void_journal_id IS NULL", invoice, account)) throw new AppError("الفاتورة لا تخص هذا العميل");
            if (invoice != null && db.Any("SELECT 1 FROM plans WHERE invoice_id = ? AND closed = 0", invoice)) throw new AppError("الفاتورة مقسطة من قبل");
            var id = db.Insert("INSERT INTO plans (client_key, request_hash, date, account_id, invoice_id, branch_id, total, memo, user_id) VALUES (?,?,?,?,?,?,?,?,?)", key, hash, date, account, invoice, branch, total, memo, u.Id);
            foreach (var l in lines) db.Run("INSERT INTO plan_lines (plan_id, due, amount) VALUES (?,?,?)", id, l["due"], l["amount"]);
            db.Log(u, "إضافة تقسيط", Str(id));
            return new Row { ["id"] = id, ["number"] = id, ["repeated"] = false };
        });
    }
    static List<Row> Load(Db db, User u, string where, object?[] v)
    {
        if (!u.Can("receipt")) u.Need("reports");
        var rows = db.All($"""
            SELECT p.id, p.date, p.account_id, p.invoice_id, p.total, p.memo, p.closed, a.name AS party, i.number AS invoice, x.phone, MAX(0, COALESCE(s.paid, 0)) AS paid
            FROM plans p JOIN accounts a ON a.id = p.account_id LEFT JOIN parties x ON x.account_id = a.id LEFT JOIN invoices i ON i.id = p.invoice_id LEFT JOIN ({PAID}) s ON s.plan_id = p.id
            WHERE (? IS NULL OR p.branch_id = ?) {where}
            """, Args(u.BranchId, u.BranchId, v));
        foreach (var p in rows)
        {
            var left = p.L("paid");
            var all = db.All("SELECT due, amount FROM plan_lines WHERE plan_id = ? ORDER BY due, id", p["id"]);
            foreach (var l in all) { var paid = Math.Min(left, l.L("amount")); left -= paid; l["paid"] = paid; }
            p["lines"] = all; p["next"] = all.FirstOrDefault(l => l.L("paid") < l.L("amount"));
        }
        return rows;
    }
    public static object List(Db db, User u, Row q)
    {
        var w = Words(q["q"]); var today = Day(q["date"]);
        return Load(db, u, $"{(q.B("all") ? "" : "AND p.closed = 0")} {Match("a.search", w)}", w).Where(p => q.B("all") || p["next"] != null).Select(p =>
        {
            p["late"] = p.B("closed") ? 0 : ((List<Row>)p["lines"]!).Where(l => string.CompareOrdinal(l.S("due"), today) < 0).Sum(l => l.L("amount") - l.L("paid"));
            return p.Without("lines");
        }).OrderBy(p => (p["next"] as Row)?.S("due") ?? "9", StringComparer.Ordinal).Take(300).ToList();
    }
    static Row One(Db db, User u, long id) => Load(db, u, "AND p.id = ?", [id]).FirstOrDefault() ?? throw new AppError("التقسيط غير موجود", 404);
    public static object Show(Db db, User u, long id, Row _)
    {
        var p = One(db, u, id);
        p["payments"] = db.All("SELECT j.id, j.date, j.number, j.memo, p.amount, EXISTS (SELECT 1 FROM journal r WHERE r.reverses = j.id) AS void FROM plan_payments p JOIN journal j ON j.id = p.journal_id WHERE p.plan_id = ? ORDER BY j.id", id);
        return p;
    }
    public static object Close(Db db, User u, long id, Row input)
    {
        u.Need("receipt");
        One(db, u, id);
        db.Run("UPDATE plans SET closed = ? WHERE id = ?", !input.False("closed"), id);
        db.Log(u, input.False("closed") ? "إعادة فتح تقسيط" : "إيقاف تقسيط", Str(id));
        return Ledger.OK;
    }
    /// <summary>Links a receipt that has just been posted.</summary>
    public static void Pay(Db db, User u, long id, long account, long journal, long amount)
    {
        var p = One(db, u, id); var left = p.L("total") - p.L("paid");
        if (p.B("closed")) throw new AppError("التقسيط موقوف");
        if (p.L("account_id") != account) throw new AppError("السند لا يخص عميل التقسيط");
        if (amount > left) throw new AppError($"المبلغ أكبر من الباقي من التقسيط: {M(left)}");
        db.Run("INSERT INTO plan_payments (plan_id, journal_id, amount) VALUES (?,?,?)", id, journal, amount);
    }
}
