namespace LedgerNext;

/// <summary>Cards of customers and suppliers, their groups and salespeople, and the balances agreed with them.</summary>
public static class Parties
{
    /// <summary>Card fields beyond the basic ones: input name, column, label, longest.</summary>
    static readonly (string, string, string, int)[] TEXTS = [
        ("latin", "latin", "الاسم اللاتيني", 200), ("company", "company", "الشركة", 200), ("work", "work", "المهنة", 100), ("country", "country", "الدولة", 100), ("city", "city", "المدينة", 100),
        ("region", "region", "المنطقة", 100), ("street", "street", "الشارع", 200), ("phone2", "phone2", "الهاتف", 60), ("mobile", "mobile", "الجوال", 60), ("mobile2", "mobile2", "الجوال", 60),
        ("fax", "fax", "الفاكس", 60), ("pobox", "pobox", "صندوق البريد", 60), ("email", "email", "البريد الإلكتروني", 200), ("web", "web", "موقع الويب", 200), ("alertMsg", "alert_msg", "رسالة التنبيه", 300)];

    /// <summary>Saves the fields that were sent and leaves the others as they are.</summary>
    public static void SaveDetails(Db db, long id, Row input)
    {
        var set = new List<(string Column, object? Value)>();
        foreach (var (key, column, label, max) in TEXTS) if (input.Has(key)) set.Add((column, Text(input[key], label, false, max)));
        if (input.Has("discountBp")) set.Add(("discount_bp", Int(input["discountBp"], "نسبة الحسم", 0, 10_000)));
        if (input.Has("alertLimit")) set.Add(("alert_limit", Int(input["alertLimit"], "حد التنبيه")));
        if (input.Has("pay")) set.Add(("pay", OneOf(input["pay"], ["", "cash", "credit"], "طريقة الدفع")));
        if (input.Has("both")) set.Add(("both", input.B("both")));
        if (input.Has("noCredit")) set.Add(("no_credit", input.B("noCredit")));
        foreach (var (key, table, column, label) in new[] { ("groupId", "party_groups", "group_id", "المجموعة"), ("agentId", "agents", "agent_id", "المندوب") })
            if (input.Has(key))
            {
                var v = OptId(input[key], label);
                if (v != null && !db.Any($"SELECT 1 FROM {table} WHERE id = ?", v)) throw new AppError($"غير موجود: {label}");
                set.Add((column, v));
            }
        if (set.Count > 0) db.Run($"UPDATE parties SET {string.Join(", ", set.Select(x => $"{x.Column} = ?"))} WHERE account_id = ?", [.. set.Select(x => x.Value), id]);
    }

    const string ORDER = "length(a.code), a.code", LAST = "length(a.code) DESC, a.code DESC", FROM = "FROM parties p JOIN accounts a ON a.id = p.account_id WHERE (p.kind = ? OR p.both = 1)";
    /// <summary>One card, or its neighbour in the order of the account codes.</summary>
    public static object? Card(Db db, User u, Row q)
    {
        var kind = OneOf(q["kind"], ["customer", "supplier"], "النوع"); var go = q.B("go") ? OneOf(q["go"], ["first", "prev", "next", "last"], "الاتجاه") : null; var id = QueryId(q["id"], "الحساب");
        var at = id == null ? null : db.Val("SELECT code FROM accounts WHERE id = ?", id) as string;
        if (id != null && at == null && go == null) throw new AppError("البطاقة غير موجودة", 404);
        var target = id;
        if (go is "first" or "last" || at == null) target = db.Val($"SELECT a.id {FROM} ORDER BY {(go == "last" ? LAST : ORDER)} LIMIT 1", kind) as long?;
        else if (go != null) target = db.Val($"SELECT a.id {FROM} AND (length(a.code), a.code) {(go == "next" ? ">" : "<")} (length(?2), ?2) ORDER BY {(go == "next" ? ORDER : LAST)} LIMIT 1", kind, at) as long? ?? id;
        if (target == null) return null;
        var r = db.Get($"""
            SELECT a.id, a.code, a.name, a.active, p.*, g.name AS group_name, s.name AS agent_name, l.name AS level_name, x.code || ' - ' || x.name AS parent,
              (SELECT COUNT(*) {FROM} AND (length(a.code), a.code) <= (length(y.code), y.code)) AS position, (SELECT COUNT(*) {FROM}) AS total,
              COALESCE((SELECT SUM(debit - credit) FROM journal_lines WHERE account_id = y.id), 0) AS balance
            FROM accounts y JOIN accounts a ON a.id = y.id JOIN parties p ON p.account_id = a.id LEFT JOIN accounts x ON x.id = a.parent_id LEFT JOIN party_groups g ON g.id = p.group_id
              LEFT JOIN agents s ON s.id = p.agent_id LEFT JOIN price_levels l ON l.id = p.price_level_id WHERE y.id = ?
            """, kind, kind, target) ?? throw new AppError("البطاقة غير موجودة", 404);
        if (!u.Can("reports") && !u.Can("balance")) r.Remove("balance");
        return r;
    }
    public static object Delete(Db db, User u, long id, Row _)
    {
        u.Need("parties");
        return db.Tx(() =>
        {
            var a = db.Get("SELECT a.code, a.name FROM accounts a JOIN parties p ON p.account_id = a.id WHERE a.id = ?", id) ?? throw new AppError("البطاقة غير موجودة", 404);
            if (Company.ROLES.Keys.Any(r => db.Setting($"acc_{r}") == Str(id)) || db.Any("SELECT 1 FROM invoice_types WHERE json_extract(options, '$.accountId') = ?", id)) throw new AppError("هذه البطاقة مستعملة في الإعدادات أو أنواع الفواتير");
            try
            {
                db.Run("DELETE FROM parties WHERE account_id = ?", id);
                db.Run("DELETE FROM accounts WHERE id = ?", id);
            }
            catch (DbError e) when (e.Message.Contains("FOREIGN KEY")) { throw new AppError($"على «{a.S("name")}» حركات أو مستندات، فلا يمكن حذفه. افتح «تعديل» واختر «غير نشط»"); }
            db.Log(u, "حذف بطاقة", $"{a.S("code")} {a.S("name")}");
            return Ledger.OK;
        });
    }

    // ---------- groups and salespeople ----------

    public static Row Lists(Db db) => new()
    {
        ["groups"] = db.All("SELECT g.*, (SELECT COUNT(*) FROM parties WHERE group_id = g.id) AS used FROM party_groups g ORDER BY name"),
        ["agents"] = db.All("SELECT g.*, (SELECT COUNT(*) FROM parties WHERE agent_id = g.id) AS used FROM agents g ORDER BY name"),
    };
    public static object SaveList(Db db, User u, Row input)
    {
        u.Need("parties");
        var (table, column, label) = OneOf(input["type"], ["group", "agent"], "النوع") == "group" ? ("party_groups", "group_id", "مجموعة") : ("agents", "agent_id", "مندوب"); var id = OptId(input["id"], "المعرّف");
        if (input.B("remove"))
        {
            if (id == null || db.Any($"SELECT 1 FROM parties WHERE {column} = ?", id)) throw new AppError($"لا يمكن حذف {label} مرتبط ببطاقات");
            try { db.Run($"DELETE FROM {table} WHERE id = ?", id); } catch (DbError e) when (e.Message.Contains("FOREIGN KEY")) { throw new AppError($"لا يمكن حذف {label} مستعمل في إعدادات التوزيع"); }
            db.Log(u, $"حذف {label}", Str(id.Value));
            return new Row { ["id"] = id };
        }
        var name = Text(input["name"], "الاسم", true, 100);
        return Unique("الاسم", () =>
        {
            if (id != null) db.Run($"UPDATE {table} SET name = ? WHERE id = ?", name, id); else id = db.Insert($"INSERT INTO {table} (name) VALUES (?)", name);
            db.Log(u, $"حفظ {label}", name);
            return new Row { ["id"] = id };
        });
    }

    // ---------- balances agreed with a party ----------

    public static List<Row> MatchesOf(Db db, long account) => db.All("SELECT m.id, m.date, m.balance, m.note, m.at, u.name AS user FROM matches m LEFT JOIN users u ON u.id = m.user_id WHERE m.account_id = ? ORDER BY m.date DESC, m.id DESC", account);
    public static object SaveMatch(Db db, User u, Row input)
    {
        u.Need("reports");
        if (input.B("remove"))
        {
            var id = Int(input["remove"], "المطابقة", 1);
            var m = db.Get("SELECT m.date, m.balance, a.name FROM matches m JOIN accounts a ON a.id = m.account_id WHERE m.id = ?", id) ?? throw new AppError("المطابقة غير موجودة", 404);
            db.Run("DELETE FROM matches WHERE id = ?", id);
            db.Log(u, "حذف مطابقة", $"{m.S("name")} {m.S("date")}: {M(m.L("balance"))}");
            return Ledger.OK;
        }
        var account = Int(input["accountId"], "الحساب", 1); var date = Day(input["date"]); var name = db.Val("SELECT name FROM accounts WHERE id = ?", account) ?? throw new AppError("الحساب غير موجود", 404);
        var balance = db.Num("SELECT COALESCE(SUM(l.debit - l.credit), 0) AS v FROM journal_lines l JOIN journal j ON j.id = l.journal_id WHERE l.account_id = ? AND j.date <= ?", account, date);
        db.Run("INSERT INTO matches (account_id, date, balance, note, user_id) VALUES (?,?,?,?,?)", account, date, balance, Text(input["note"], "ملاحظة", false, 200), u.Id);
        db.Log(u, "مطابقة حساب", $"{name} {date}: {M(balance)}");
        return new Row { ["balance"] = balance };
    }
}
