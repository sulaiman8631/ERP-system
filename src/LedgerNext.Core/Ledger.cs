using System.Text.RegularExpressions;

namespace LedgerNext;

/// <summary>One side of an entry. Foreign is signed, in the entry's own currency.</summary>
public record struct Line(long Account, long Debit, long Credit, long? Foreign = null, string Memo = "")
{
    /// <summary>A debit when v is positive, a credit when it is negative.</summary>
    public static Line Side(long account, long v, long foreign, string memo = "") => new(account, Math.Max(v, 0), Math.Max(-v, 0), foreign, memo);
}
public record Head(string Date, string Kind, string Number, string Memo, long? Branch, long Currency, long Rate, User User)
{
    public long? Reverses { get; init; }
    public string? Key { get; init; }
    public string? Hash { get; init; }
}
public record struct Cur(long Id, long Rate);

public static class Ledger
{
    public static readonly Row OK = new() { ["ok"] = true };

    // ---------- posting ----------

    public static long Role(Db db, string r) => db.SettingId($"acc_{r}") is var id and not 0 ? id : throw new AppError($"حدّد حساب «{Company.ROLES[r]}» في الإعدادات أولًا");
    public static Cur Currency(Db db, Row input)
    {
        var id = OptId(input["currencyId"], "العملة") ?? 1;
        var c = db.Get("SELECT rate FROM currencies WHERE id = ?", id) ?? throw new AppError("العملة غير موجودة");
        return new(id, id == 1 ? RATE : Int(input["rate"] ?? c["rate"], "سعر الصرف", 1));
    }
    public static long ToBase(long v, long rate) => rate == RATE ? v : MulDiv(v, rate, RATE);

    /// <summary>Accounts that take entries: active and without children.</summary>
    public static long Postable(Db db, object? v, string name = "الحساب")
    {
        var id = Int(v, name, 1);
        var a = db.Get("SELECT name, active, EXISTS (SELECT 1 FROM accounts c WHERE c.parent_id = a.id) AS parent FROM accounts a WHERE id = ?", id) ?? throw new AppError($"{name} غير موجود");
        if (!a.B("active")) throw new AppError($"الحساب موقوف: {a.S("name")}");
        if (a.B("parent") || new[] { "customers", "suppliers", "profit" }.Any(r => db.Setting($"acc_{r}") == Str(id))) throw new AppError($"لا يمكن الترحيل إلى حساب رئيسي: {a.S("name")}");
        return id;
    }
    public static long? BranchFor(Db db, User u, object? v)
    {
        var b = u.BranchId ?? OptId(v, "الفرع");
        if (b != null && !db.Any("SELECT 1 FROM branches WHERE id = ?", b)) throw new AppError("الفرع غير موجود");
        return b;
    }
    /// <summary>The branch's own account if it has one, otherwise the company-wide account.</summary>
    public static long RoleFor(Db db, string r, long? branch) =>
        branch != null && r is "sales" or "sale_return" or "cash" && db.Val($"SELECT {r}_account_id AS id FROM branches WHERE id = ?", branch) is long own ? own : Role(db, r);

    public static string RequestHash(params object?[] v) => Auth.Sha(Js.Stringify(v));
    /// <summary>Makes a retry safe: the same form saved twice returns the first document.</summary>
    public static Row? Repeated(Row? row, string hash) =>
        row == null ? null : row.S("request_hash") != hash ? throw new AppError($"حُفظ هذا النموذج من قبل برقم {row["number"]} بمحتوى مختلف") : new Row { ["id"] = row["id"], ["number"] = row["number"], ["repeated"] = true };

    /// <summary>Writes one balanced entry. Call inside Tx().</summary>
    public static long Post(Db db, Head h, IEnumerable<Line> lines)
    {
        var closed = db.Setting("lock_date");
        if (string.CompareOrdinal(h.Date, closed) <= 0) throw new AppError($"الفترة حتى {closed} مقفلة");
        var id = db.Insert("INSERT INTO journal (date, kind, number, memo, branch_id, currency_id, rate, user_id, reverses, client_key, request_hash) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
            h.Date, h.Kind, h.Number, h.Memo, h.Branch, h.Currency, h.Rate, h.User.Id, h.Reverses, h.Key, h.Hash);
        foreach (var l in lines)
            if (l.Debit != 0 || l.Credit != 0) db.Run("INSERT INTO journal_lines (journal_id, account_id, memo, debit, credit, foreign_amount) VALUES (?,?,?,?,?,?)", id, l.Account, l.Memo ?? "", l.Debit, l.Credit, l.Foreign ?? l.Debit - l.Credit);
        db.Run("UPDATE journal SET posted = 1 WHERE id = ?", id);
        return id;
    }
    public static long Reverse(Db db, User u, long journalId, string date, string kind = "reversal")
    {
        var j = db.Get("SELECT * FROM journal WHERE id = ?", journalId)!;
        if (string.CompareOrdinal(date, j.S("date")) < 0) throw new AppError("لا يمكن أن يسبق تاريخ الإلغاء تاريخ المستند");
        return Post(db, new(date, kind, j.S("number"), $"إلغاء: {j.S("memo")}", j.N("branch_id"), j.L("currency_id"), j.L("rate"), u) { Reverses = journalId },
            db.All("SELECT * FROM journal_lines WHERE journal_id = ?", journalId).Select(l => new Line(l.L("account_id"), l.L("credit"), l.L("debit"), -l.L("foreign_amount"), l.S("memo"))));
    }
    public static string NextNumber(Db db, string kind) => Str(db.Num("SELECT COALESCE(MAX(CAST(number AS INTEGER)), 0) AS n FROM journal WHERE kind = ? AND imported = 0", kind) + 1);

    static readonly Dictionary<string, string> KINDS = new() { ["receipt"] = "سند قبض", ["payment"] = "سند دفع", ["journal"] = "سند قيد" };

    /// <summary>Receipt, payment or general entry.</summary>
    public static object AddVoucher(Db db, User u, Row input)
    {
        var kind = OneOf(input["kind"], KINDS.Keys, "نوع السند");
        u.Need(kind); u.CheckDate(Day(input["date"]));
        string key = Text(input["clientKey"], "مفتاح النموذج", true, 80), date = Day(input["date"]), memo = Text(input["memo"], "البيان", false);
        var raw = Lst(input["lines"], "أسطر"); var cheques = kind == "journal" ? [] : Cheques.Read(input["cheques"]); var plan = OptId(input["planId"], "التقسيط"); long discount = kind == "journal" ? 0 : Int(input["discount"] ?? 0L, "الحسم");
        var hash = RequestHash(kind, date, memo, input["branchId"], input["currencyId"], input["rate"], input["cashAccountId"], raw.Select(l => P(l["accountId"], l["debit"], l["credit"], l["amount"], l["memo"])),
            cheques.Select(c => new Row { ["number"] = c.Number, ["bank"] = c.Bank, ["owner"] = c.Owner, ["due"] = c.Due, ["amount"] = c.Amount }), plan) + (discount > 0 ? $":{discount}" : "");
        return db.Tx(() =>
        {
            if (Repeated(db.Get("SELECT id, number, request_hash FROM journal WHERE client_key = ?", key), hash) is { } seen) return seen;
            var cur = Currency(db, input); var branch = BranchFor(db, u, input["branchId"]); var number = NextNumber(db, kind);
            var f = raw.Select(l =>
            {
                var account = Postable(db, l["accountId"]);
                if (!u.Can("all_accounts") && !db.Any("SELECT 1 FROM parties WHERE account_id = ?", account)) u.Need("all_accounts");
                var m = Text(l["memo"], "البيان", false);
                if (kind != "journal") return (Account: account, Amount: Int(l["amount"], "المبلغ", 1) * (kind == "receipt" ? -1 : 1), Memo: m);
                long d = Int(l["debit"] ?? 0L, "المدين"), c = Int(l["credit"] ?? 0L, "الدائن");
                if (d == 0 == (c == 0)) throw new AppError("كل سطر يحتاج مدينًا أو دائنًا فقط");
                return (Account: account, Amount: d - c, Memo: m);
            }).ToList();
            long paper = cheques.Sum(c => c.Amount), sum = Math.Abs(f.Sum(l => l.Amount)), party = f[0].Account;
            if ((paper != 0 || plan != null) && f.Count > 1) throw new AppError("سند الشيكات أو الأقساط يكون لحساب واحد");
            if (plan != null && (kind != "receipt" || cur.Id != 1)) throw new AppError("يُقبض القسط بسند قبض بالعملة الأساسية");
            if (discount > 0 && (f.Count > 1 || plan != null)) throw new AppError("الحسم يكون في سند لحساب واحد");
            if (paper > sum) throw new AppError("مجموع الشيكات أكبر من مبلغ السند");
            long? portfolio = paper != 0 ? Role(db, kind == "receipt" ? "chq_in" : "chq_out") : null; var sign = kind == "receipt" ? 1 : -1;
            if (portfolio == party) throw new AppError("اختر حساب الطرف وليس حساب الشيكات");
            // The party's line stays last, so that a rounding difference never lands on a cheque.
            if (portfolio != null) f.InsertRange(0, cheques.Select(c => (portfolio.Value, sign * c.Amount, $"شيك {c.Number} استحقاق {c.Due}")));
            if (kind != "journal" && sum > paper)
            {
                if (u.CashAccountId == null && input.B("cashAccountId")) u.Need("all_accounts");
                var cash = Postable(db, u.CashAccountId ?? OptId(input["cashAccountId"], "الصندوق") ?? RoleFor(db, "cash", branch), "الصندوق");
                if (f.Any(l => l.Account == cash)) throw new AppError("لا يمكن أن يكون الطرف هو الصندوق نفسه");
                var line = (cash, -f.Sum(l => l.Amount), memo);
                if (portfolio != null) f.Insert(0, line); else f.Add(line);
            }
            if (f.Count < 2 || f.Sum(l => l.Amount) != 0) throw new AppError("مجموع المدين لا يساوي مجموع الدائن");
            var worth = f.Select(l => ToBase(l.Amount, cur.Rate)).ToArray();
            worth[^1] -= worth.Sum(); // rounding from currency conversion
            // As Crystal writes it: the discount stands in the same voucher, beside the money, on both accounts.
            var entry = f.Select((l, i) => Line.Side(l.Account, worth[i], l.Amount, l.Memo)).ToList();
            if (discount > 0)
            {
                var other = DiscountAccount(db, kind == "receipt") is { } a ? Postable(db, a, "حساب الحسم") : throw new AppError("لا يوجد حساب للحسم. أضف حسابًا باسم «الحسم الممنوح» أو «الحسم المكتسب»");
                if (other == party) throw new AppError("لا يمكن أن يكون الطرف هو حساب الحسم نفسه"); long v = sign * discount, b = ToBase(v, cur.Rate);
                entry.Add(Line.Side(other, b, v, "حسم")); entry.Add(Line.Side(party, -b, -v, "حسم"));
            }
            var id = Post(db, new(date, kind, number, memo != "" ? memo : $"{KINDS[kind]} {number}", branch, cur.Id, cur.Rate, u) { Key = key, Hash = hash }, entry);
            if (portfolio != null) Cheques.Add(db, kind == "receipt" ? "in" : "out", cheques, id, branch, party, portfolio.Value, cur);
            if (plan != null) Plans.Pay(db, u, plan.Value, party, id, sum);
            db.Log(u, $"إضافة {KINDS[kind]}", number);
            return new Row { ["id"] = id, ["number"] = number, ["repeated"] = false };
        });
    }
    /// <summary>Where a discount given with a receipt, or taken with a payment, is posted: the one chosen, else Crystal's own account.</summary>
    public static long? DiscountAccount(Db db, bool receipt) => db.SettingId(receipt ? "dist_discount_given" : "dist_discount_taken") is var id and > 0 ? id
        : db.Val("SELECT id FROM accounts WHERE name = ? AND active = 1 ORDER BY id", receipt ? "الحسم الممنوح" : "الحسم المكتسب") as long?;
    /// <summary>The discount inside a voucher «j», in the column asked for.</summary>
    public static string DiscountOf(Db db, string column = "debit + credit") => $"COALESCE((SELECT SUM({column}) FROM journal_lines WHERE journal_id = j.id AND ((j.kind = 'receipt' AND debit > 0 AND account_id = {DiscountAccount(db, true) ?? -1}) OR (j.kind = 'payment' AND credit > 0 AND account_id = {DiscountAccount(db, false) ?? -1}))), 0)";

    public static object VoidVoucher(Db db, User u, long id, Row input)
    {
        u.NeedVoid(KINDS.Keys);
        var date = Day(input["date"]);
        return db.Tx(() =>
        {
            var j = db.Get("SELECT * FROM journal WHERE id = ?", id);
            if (j == null || !KINDS.ContainsKey(j.S("kind"))) throw new AppError("السند غير موجود");
            u.Need($"void_{j.S("kind")}");
            if (j.B("imported")) throw new AppError("السندات المستوردة من كريستال لا تُلغى. أضف سندًا معاكسًا");
            if (u.BranchId != null && j.N("branch_id") != u.BranchId) throw new AppError("السند يتبع فرعًا آخر", 403);
            if (db.Any("SELECT 1 FROM journal WHERE reverses = ?", id)) throw new AppError("السند ملغى من قبل");
            Cheques.Void(db, id);
            var r = Reverse(db, u, id, date);
            db.Log(u, $"إلغاء {KINDS[j.S("kind")]}", j.S("number"));
            return new Row { ["id"] = r };
        });
    }
    public static object Voucher(Db db, User u, long id, Row _)
    {
        var j = db.Get($"""
            SELECT j.id, j.date, j.kind, j.number, j.memo, j.branch_id, j.user_id, j.imported, b.name AS branch, us.name AS user, c.code AS currency, {DiscountOf(db, "ABS(foreign_amount)")} AS discount, EXISTS (SELECT 1 FROM journal r WHERE r.reverses = j.id) AS void
            FROM journal j LEFT JOIN branches b ON b.id = j.branch_id LEFT JOIN users us ON us.id = j.user_id JOIN currencies c ON c.id = j.currency_id WHERE j.id = ?
            """, id);
        if (j == null || !KINDS.ContainsKey(j.S("kind")) || (u.BranchId != null && j.N("branch_id") != u.BranchId) || (u.OwnDocs && j.N("user_id") != u.Id)) throw new AppError("السند غير موجود", 404);
        u.Need($"view_{j.S("kind")}");
        j["lines"] = db.All("SELECT a.code, a.name, l.memo, l.foreign_amount AS v FROM journal_lines l JOIN accounts a ON a.id = l.account_id WHERE l.journal_id = ? ORDER BY l.id", id);
        j["cheques"] = db.All("SELECT id, number, bank, owner, due, amount FROM cheques WHERE journal_id = ? ORDER BY id", id);
        return j;
    }
    public static object Vouchers(Db db, User u, Row q)
    {
        var kind = OneOf(q["kind"], KINDS.Keys, "نوع السند");
        u.Need($"view_{kind}");
        var w = Words(q["q"]);
        return db.All($"""
            SELECT j.id, j.date, j.number, j.memo, j.imported, b.name AS branch,
              (SELECT SUM(debit) FROM journal_lines WHERE journal_id = j.id) AS total, {DiscountOf(db)} AS discount,
              (SELECT group_concat(a.name, '، ') FROM journal_lines l JOIN accounts a ON a.id = l.account_id WHERE l.journal_id = j.id) AS accounts,
              EXISTS (SELECT 1 FROM journal r WHERE r.reverses = j.id) AS void
            FROM journal j LEFT JOIN branches b ON b.id = j.branch_id
            WHERE j.kind = ? AND (? IS NULL OR j.branch_id = ?) AND (? = 0 OR j.user_id = ?)
              {Match("(j.number || ' ' || j.memo || ' ' || (SELECT group_concat(a.search, ' ') FROM journal_lines l JOIN accounts a ON a.id = l.account_id WHERE l.journal_id = j.id))", w)} ORDER BY j.date DESC, j.id DESC LIMIT 200
            """, Args(kind, u.BranchId, u.BranchId, u.Own, u.Id, w));
    }

    // ---------- accounts and parties ----------

    public static object AccountTree(Db db, User u, Row _)
    {
        u.Need("reports");
        return db.All("""
            SELECT a.id, a.parent_id, a.code, a.name, a.kind, a.active, COALESCE(b.v, 0) AS balance, p.kind AS party
            FROM accounts a LEFT JOIN parties p ON p.account_id = a.id
            LEFT JOIN (SELECT account_id, SUM(debit - credit) AS v FROM journal_lines GROUP BY account_id) b ON b.account_id = a.id ORDER BY a.code
            """);
    }
    /// <summary>What a form needs to know about the account chosen in it.</summary>
    public const string PICK = "a.id, a.code, a.name, p.price_level_id AS level, p.tax_exempt, p.discount_bp, p.pay, p.alert_msg";
    static readonly string[] PARTY = ["customer", "supplier"];
    public static object FindAccounts(Db db, User u, Row q)
    {
        var w = Words(q["q"]); var kind = q.B("kind") ? OneOf(q["kind"], PARTY, "النوع") : null;
        return db.All($"""
            SELECT {PICK} FROM accounts a LEFT JOIN parties p ON p.account_id = a.id
            WHERE a.active = 1 AND NOT EXISTS (SELECT 1 FROM accounts c WHERE c.parent_id = a.id) AND (? IS NULL OR p.kind = ? OR p.both = 1) AND (? = 1 OR p.kind IS NOT NULL)
            {Match("a.search", w)} ORDER BY length(a.name), a.name LIMIT 30
            """, Args(kind, kind, u.Can("all_accounts"), w));
    }
    public static string NextCode(Db db, long parentId)
    {
        var p = (string)db.Val("SELECT code FROM accounts WHERE id = ?", parentId)!;
        var codes = db.All("SELECT code FROM accounts WHERE parent_id = ?", parentId).Select(r => r.S("code")).Where(c => c.StartsWith(p, StringComparison.Ordinal) && c.Length > p.Length && c.All(char.IsAsciiDigit)).ToList();
        var width = codes.Count > 0 ? codes.Max(c => c.Length - p.Length) : 2;
        for (var n = codes.Select(c => long.Parse(c[p.Length..])).DefaultIfEmpty(0).Max() + 1; ; n++)
        {
            var code = p + Str(n).PadLeft(width, '0');
            if (!db.Any("SELECT 1 FROM accounts WHERE code = ?", code)) return code;
        }
    }
    public static object SaveAccount(Db db, User u, Row input)
    {
        u.Need("accounts");
        var id = OptId(input["id"], "الحساب"); var name = Text(input["name"], "اسم الحساب");
        return db.Tx(() =>
        {
            if (id != null)
            {
                var a = db.Get("SELECT code FROM accounts WHERE id = ?", id) ?? throw new AppError("الحساب غير موجود");
                if (input.False("active") && Company.ROLES.Keys.Any(r => db.Setting($"acc_{r}") == Str(id.Value))) throw new AppError("هذا الحساب مستعمل في الإعدادات");
                db.Run("UPDATE accounts SET name = ?, active = ?, search = ? WHERE id = ?", name, !input.False("active"), Fold($"{a.S("code")} {name}"), id);
                db.Log(u, "تعديل حساب", name);
                return new Row { ["id"] = id };
            }
            var parent = db.Get("SELECT id, kind, name FROM accounts WHERE id = ?", Int(input["parentId"], "الحساب الأب", 1)) ?? throw new AppError("الحساب الأب غير موجود");
            if (db.Any("SELECT 1 FROM journal_lines WHERE account_id = ? LIMIT 1", parent["id"])) throw new AppError($"على «{parent.S("name")}» حركات، فلا يمكن إضافة حسابات تحته");
            var code = Text(input["code"], "رقم الحساب", false, 20); if (code == "") code = NextCode(db, parent.L("id"));
            if (db.Any("SELECT 1 FROM accounts WHERE code = ?", code)) throw new AppError("رقم الحساب مستعمل");
            var n = Company.InsertAccount(db, parent.L("id"), code, name, parent.S("kind"));
            db.Log(u, "إضافة حساب", $"{code} {name}");
            return new Row { ["id"] = n, ["code"] = code };
        });
    }
    public static object PartyList(Db db, User u, Row q)
    {
        var kind = OneOf(q["kind"], PARTY, "النوع"); var w = Words(q["q"]); long? group = QueryId(q["group"], "المجموعة"), agent = QueryId(q["agent"], "المندوب");
        var rows = db.All($"""
            SELECT a.id, a.code, a.name, a.active, p.phone, p.address, p.tax_number, p.notes, p.credit_limit, p.price_level_id, p.tax_exempt, p.city, p.region, p.mobile, g.name AS group_name, s.name AS agent_name,
              COALESCE((SELECT SUM(debit - credit) FROM journal_lines WHERE account_id = a.id), 0) AS balance
            FROM parties p JOIN accounts a ON a.id = p.account_id LEFT JOIN party_groups g ON g.id = p.group_id LEFT JOIN agents s ON s.id = p.agent_id
            WHERE (p.kind = ? OR p.both = 1) AND (? IS NULL OR p.group_id = ?) AND (? IS NULL OR p.agent_id = ?)
            {Match($"(a.search || ' ' || p.phone || ' ' || p.mobile || ' ' || {FoldSql("p.city || ' ' || p.region")})", w)} ORDER BY a.name LIMIT 300
            """, Args(kind, group, group, agent, agent, w));
        if (!u.Can("reports") && !u.Can("balance")) foreach (var r in rows) r.Remove("balance");
        return rows;
    }
    public static object SaveParty(Db db, User u, Row input)
    {
        u.Need("parties");
        var id = OptId(input["id"], "الحساب"); var name = Text(input["name"], "الاسم"); var level = OptId(input["priceLevelId"], "مستوى السعر");
        object?[] info = [Text(input["phone"], "الهاتف", false, 60), Text(input["address"], "العنوان", false), Text(input["taxNumber"], "الرقم الضريبي", false, 40), Text(input["notes"], "ملاحظات", false), Int(input["creditLimit"] ?? 0L, "سقف الدين"), level, input.B("taxExempt")];
        if (level != null && !db.Any("SELECT 1 FROM price_levels WHERE id = ?", level)) throw new AppError("مستوى السعر غير موجود");
        return db.Tx(() =>
        {
            if (id != null)
            {
                var a = db.Get("SELECT code FROM accounts JOIN parties ON account_id = id WHERE id = ?", id) ?? throw new AppError("الحساب غير موجود");
                db.Run("UPDATE accounts SET name = ?, active = ?, search = ? WHERE id = ?", name, !input.False("active"), Fold($"{a.S("code")} {name}"), id);
                db.Run("UPDATE parties SET phone=?, address=?, tax_number=?, notes=?, credit_limit=?, price_level_id=?, tax_exempt=? WHERE account_id=?", Args(info, id));
                Parties.SaveDetails(db, id.Value, input);
                db.Log(u, "تعديل بطاقة", name);
                return new Row { ["id"] = id, ["name"] = name };
            }
            var customer = OneOf(input["kind"], PARTY, "النوع") == "customer";
            var parent = Role(db, customer ? "customers" : "suppliers");
            var n = Company.InsertAccount(db, parent, NextCode(db, parent), name, customer ? "asset" : "liability");
            db.Run("INSERT INTO parties (account_id, kind, phone, address, tax_number, notes, credit_limit, price_level_id, tax_exempt) VALUES (?,?,?,?,?,?,?,?,?)", Args(n, input["kind"], info));
            Parties.SaveDetails(db, n, input);
            if (input.False("active")) db.Run("UPDATE accounts SET active = 0 WHERE id = ?", n);
            db.Log(u, customer ? "إضافة عميل" : "إضافة مورد", name);
            return new Row { ["id"] = n, ["name"] = name };
        });
    }

    // ---------- reports: always computed from the entries, never from stored balances ----------

    public static long Balance(Db db, long account) => db.Num("SELECT COALESCE(SUM(debit - credit), 0) AS v FROM journal_lines WHERE account_id = ?", account);
    public static object Statement(Db db, User u, Row q)
    {
        u.Need("reports");
        var id = Int(Num(q["accountId"]), "الحساب", 1); string from = q.B("from") ? Day(q["from"]) : "0000-00-00", to = q.B("to") ? Day(q["to"]) : "9999-12-31";
        var account = db.Get("SELECT id, code, name FROM accounts WHERE id = ?", id) ?? throw new AppError("الحساب غير موجود");
        long opening = db.Num("SELECT COALESCE(SUM(debit - credit), 0) AS v FROM journal_lines l JOIN journal j ON j.id = l.journal_id WHERE account_id = ? AND date < ?", id, from), balance = opening;
        var lines = db.All("""
            SELECT j.id AS journal_id, j.date, j.kind, j.number, j.memo, l.memo AS line_memo, l.debit, l.credit, l.foreign_amount, j.currency_id, j.branch_id, i.id AS invoice_id, o.id AS old_id,
              COALESCE(t.name, o.type_name) AS type, s.name AS user, CASE WHEN j.imported = 0 THEN j.created_at END AS at
            FROM journal_lines l JOIN journal j ON j.id = l.journal_id LEFT JOIN invoices i ON i.journal_id = j.id LEFT JOIN invoice_types t ON t.id = i.type_id LEFT JOIN old_docs o ON o.journal_id = j.id LEFT JOIN users s ON s.id = j.user_id
            WHERE l.account_id = ? AND j.date BETWEEN ? AND ? ORDER BY j.date, l.id
            """, id, from, to);
        foreach (var l in lines) l["balance"] = balance += l.L("debit") - l.L("credit");
        // The running balance always covers every entry; choosing the other account only hides rows.
        if (QueryId(q["opposite"], "الحساب المقابل") is { } opposite)
        {
            var has = db.All("SELECT DISTINCT journal_id AS id FROM journal_lines WHERE account_id = ?", opposite).Select(r => r.L("id")).ToHashSet();
            lines = lines.Where(l => has.Contains(l.L("journal_id"))).ToList();
        }
        if (q.B("detail"))
            foreach (var l in lines)
                if (l["invoice_id"] != null) l["items"] = db.All("SELECT i.name, l.unit_name, l.qty, l.gift, l.price, l.amount FROM invoice_lines l JOIN items i ON i.id = l.item_id WHERE l.invoice_id = ? ORDER BY l.id", l["invoice_id"]);
                else if (l["old_id"] != null) l["items"] = db.All("SELECT item_name AS name, unit_name, qty, gift, price, amount FROM old_lines WHERE doc_id = ? ORDER BY id", l["old_id"]);
        return new Row { ["account"] = account, ["opening"] = opening, ["lines"] = lines, ["closing"] = balance, ["matches"] = Parties.MatchesOf(db, id), ["pendingCheques"] = Cheques.Pending(db, id, Today()) };
    }
    /// <summary>One party's balance, for sellers who may not open the reports.</summary>
    public static object BalanceOf(Db db, User u, Row q)
    {
        if (!u.Can("reports")) u.Need("balance");
        var id = Int(Num(q["accountId"]), "الحساب", 1);
        if (!u.Can("reports") && !db.Any("SELECT 1 FROM parties WHERE account_id = ?", id)) throw new AppError("الحساب غير موجود", 404);
        return new Row { ["balance"] = Balance(db, id), ["limit"] = db.Num("SELECT credit_limit AS v FROM parties WHERE account_id = ?", id) };
    }
    public static object TrialBalance(Db db, User u, Row q)
    {
        u.Need("reports");
        string from = q.B("from") ? Day(q["from"]) : "0000-00-00", to = q.B("to") ? Day(q["to"]) : "9999-12-31";
        return db.All("""
            SELECT a.id, a.parent_id, a.code, a.name, a.kind, COALESCE(s.o, 0) AS opening, COALESCE(s.d, 0) AS debit, COALESCE(s.c, 0) AS credit
            FROM accounts a LEFT JOIN (SELECT l.account_id,
                SUM(CASE WHEN j.date < ? THEN l.debit - l.credit ELSE 0 END) AS o,
                SUM(CASE WHEN j.date >= ? THEN l.debit ELSE 0 END) AS d, SUM(CASE WHEN j.date >= ? THEN l.credit ELSE 0 END) AS c
              FROM journal_lines l JOIN journal j ON j.id = l.journal_id WHERE j.date <= ? GROUP BY l.account_id) s ON s.account_id = a.id
            ORDER BY a.code
            """, from, from, from, to);
    }
    /// <summary>Recomputes the totals from scratch.</summary>
    public static Row Integrity(Db db)
    {
        var t = db.Get("SELECT COALESCE(SUM(debit), 0) AS d, COALESCE(SUM(credit), 0) AS c FROM journal_lines")!;
        var s = db.Num("SELECT COUNT(*) AS n FROM (SELECT warehouse_id, item_id, SUM(qty) AS q FROM stock_moves GROUP BY 1, 2) m LEFT JOIN stock s USING (warehouse_id, item_id) WHERE s.qty IS NOT m.q");
        var lots = db.Num("SELECT COUNT(*) AS n FROM lots l WHERE qty <> (SELECT COALESCE(SUM(qty), 0) FROM lot_moves m WHERE m.item_id = l.item_id AND m.warehouse_id = l.warehouse_id AND m.code = l.code AND m.expiry = l.expiry)");
        return new Row { ["ok"] = t.L("d") == t.L("c") && s == 0 && lots == 0, ["debit"] = t["d"], ["credit"] = t["c"], ["stockDifferences"] = s };
    }

    // ---------- settings ----------

    public static object SaveSettings(Db db, User u, Row input)
    {
        u.Need("settings");
        return db.Tx(() =>
        {
            if (input.Has("company")) db.Set("company", Text(input["company"], "اسم الشركة"));
            foreach (var (k, name) in new[] { ("phone", "الهاتف"), ("address", "العنوان"), ("footer", "تذييل الفاتورة") }) if (input.Has(k)) db.Set(k, Text(input[k], name, false));
            Options.Save(db, input);
            if (input.Has("allowNegative")) db.Set("allow_negative", input.B("allowNegative") ? "1" : "0");
            if (input.Has("reserveOrders")) db.Set("reserve_orders", input.B("reserveOrders") ? "1" : "0");
            foreach (var (r, label) in Company.ROLES)
            {
                if ((input["accounts"] as Row)?[r] is not { } v) continue;
                var id = Int(v, label, 1);
                if (r is "customers" or "suppliers" or "profit")
                {
                    if (db.Any("SELECT 1 FROM journal_lines WHERE account_id = ? LIMIT 1", id)) throw new AppError($"«{label}» يجب أن يكون حسابًا رئيسيًا بلا حركات");
                    if (!db.Any("SELECT 1 FROM accounts WHERE id = ?", id)) throw new AppError("الحساب غير موجود");
                }
                else Postable(db, id, label);
                db.Set($"acc_{r}", Str(id));
            }
            if (input.B("lockDate"))
            {
                var d = Day(input["lockDate"]);
                if (string.CompareOrdinal(d, db.Setting("lock_date")) < 0) throw new AppError("لا يمكن إرجاع تاريخ الإقفال إلى الوراء");
                db.Set("lock_date", d);
            }
            db.Log(u, "تعديل الإعدادات", input.B("lockDate") ? $"إقفال حتى {input["lockDate"]}" : "");
            return OK;
        });
    }
    public static object SaveCurrency(Db db, User u, Row input)
    {
        u.Need("settings");
        var id = OptId(input["id"], "العملة"); string code = Text(input["code"], "رمز العملة", true, 10), name = Text(input["name"], "اسم العملة", true, 60); var rate = id == 1 ? RATE : Int(input["rate"], "سعر الصرف", 1, LIMIT);
        return Unique("العملة", () =>
        {
            if (id != null) db.Run("UPDATE currencies SET code = ?, name = ?, rate = ? WHERE id = ?", code, name, rate, id);
            else db.Run("INSERT INTO currencies (code, name, rate) VALUES (?,?,?)", code, name, rate);
            db.Log(u, "حفظ عملة", $"{code} {(rate / 1_000_000m).ToString("0.######", System.Globalization.CultureInfo.InvariantCulture)}");
            return OK;
        });
    }
    public static object SavePlace(Db db, User u, Row input)
    {
        u.Need("settings");
        var id = OptId(input["id"], "المعرّف"); var name = Text(input["name"], "الاسم", true, 100); var type = input.S("type");
        var branch = type == "warehouse" ? OptId(input["branchId"], "الفرع") : null;
        if (branch != null && !db.Any("SELECT 1 FROM branches WHERE id = ?", branch)) throw new AppError("الفرع غير موجود");
        return Unique("الاسم", () =>
        {
            if (type == "warehouse")
            {
                if (id != null) db.Run("UPDATE warehouses SET name = ?, branch_id = ? WHERE id = ?", name, branch, id);
                else db.Run("INSERT INTO warehouses (name, branch_id) VALUES (?,?)", name, branch);
            }
            else if (type == "level")
            {
                if (id != null) db.Run("UPDATE price_levels SET name = ? WHERE id = ?", name, id);
                else db.Run("INSERT INTO price_levels (name) VALUES (?)", name);
            }
            else
            {
                var own = new[] { "salesAccountId", "saleReturnAccountId", "cashAccountId" }.Select(k => input.B(k) ? (object?)Postable(db, input[k]) : null).ToArray();
                if (id != null) db.Run("UPDATE branches SET name=?, sales_account_id=?, sale_return_account_id=?, cash_account_id=? WHERE id=?", Args(name, own, id));
                else db.Run("INSERT INTO branches (name, sales_account_id, sale_return_account_id, cash_account_id) VALUES (?,?,?,?)", Args(name, own));
            }
            db.Log(u, type == "warehouse" ? "حفظ مستودع" : type == "level" ? "حفظ مستوى سعر" : "حفظ فرع", name);
            return OK;
        });
    }
}
