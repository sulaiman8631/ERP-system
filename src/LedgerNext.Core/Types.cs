namespace LedgerNext;

/// <summary>Invoice types: several of one kind may exist, each with its own accounts, defaults, limits and printing.
/// Types 1 to 4 are the plain ones, one for each kind. The options stay a JSON object, as the forms read them.</summary>
public static class Types
{
    public static readonly string[] KINDS = ["sale", "sale_return", "purchase", "purchase_return"]; // type 1 to 4
    static readonly string[] COLUMNS = ["code", "stock", "discount", "gift", "note"]; // columns of the form that a type may hide
    static readonly string[] FLAGS = ["needParty", "fixDate", "fixWarehouse", "fixPay", "fixParty", "auto", "noTax"];
    static Row Full(Row r)
    {
        var t = new Row
        {
            ["printName"] = "", ["accountId"] = null, ["cashId"] = null, ["mainId"] = null, ["warehouseId"] = null, ["levelId"] = null, ["currencyId"] = null, ["pay"] = "", ["start"] = 0L,
            ["needParty"] = false, ["fixDate"] = false, ["fixWarehouse"] = false, ["fixPay"] = false, ["fixParty"] = false, ["users"] = new List<object?>(),
            ["paper"] = "", ["copies"] = 0L, ["auto"] = false, ["noTax"] = false, ["hide"] = new List<object?>(),
        };
        return t.With(Js.ParseRow(r.S("options"))).With(new Row { ["id"] = r["id"], ["kind"] = r["kind"], ["name"] = r["name"], ["active"] = r["active"] });
    }
    static bool Allowed(User u, Row t) => u.Admin || t.A("users") is var l && (l.Count == 0 || l.Contains(u.Id));

    /// <summary>The types this user may work with, with the names their forms need.</summary>
    public static List<Row> For(Db db, User u)
    {
        Row? Name(long? id) => id == null ? null : db.Get($"SELECT {Ledger.PICK} FROM accounts a LEFT JOIN parties p ON p.account_id = a.id WHERE a.id = ?", id);
        return db.All("SELECT t.*, EXISTS (SELECT 1 FROM invoices WHERE type_id = t.id) AS used FROM invoice_types t ORDER BY id").Select(r => Full(r).With("used", r["used"]))
            .Where(t => Allowed(u, t)).OrderBy(t => Array.IndexOf(KINDS, t.S("kind"))).ThenBy(t => t.L("id"))
            .Select(t => t.With("account", Name(t.N("accountId"))).With("cash", Name(t.N("cashId"))).With("main", Name(t.N("mainId")))).ToList();
    }
    public static Row Of(Db db, User u, string kind, object? given)
    {
        var r = db.Get("SELECT * FROM invoice_types WHERE id = ?", OptId(given, "نوع الفاتورة") ?? Array.IndexOf(KINDS, kind) + 1);
        if (r == null || r.S("kind") != kind) throw new AppError("نوع الفاتورة غير موجود");
        var t = Full(r);
        if (!t.B("active")) throw new AppError($"نوع الفاتورة «{t.S("name")}» موقوف");
        if (!Allowed(u, t)) throw new AppError($"ليست لديك صلاحية على «{t.S("name")}»", 403);
        return t;
    }
    /// <summary>Refuses what the type does not let anyone change.</summary>
    public static void Check(Row t, string date, long warehouse, long? account, long paid, long total)
    {
        void No(bool bad, string what) { if (bad) throw new AppError($"«{t.S("name")}»: {what}"); }
        No(t.B("needParty") && account == null, "اختر العميل أو المورد");
        No(t.B("fixParty") && account != t.N("accountId"), "لا يمكن تغيير الحساب");
        No(t.B("fixDate") && date != Today(), "لا يمكن تغيير التاريخ");
        No(t.B("fixWarehouse") && warehouse != t.N("warehouseId"), "لا يمكن تغيير المستودع");
        No(t.B("fixPay") && t.S("pay") == "cash" && paid != total, "الدفع نقدي بالكامل");
        No(t.B("fixPay") && t.S("pay") == "credit" && paid == total, "الدفع آجل");
    }
    /// <summary>Numbers are never repeated within a kind. A type with a starting number has a series of its own; the others share one.</summary>
    public static long NextNumber(Db db, Row t)
    {
        string kind = t.S("kind"); var start = t.L("start");
        var last = start > 0 ? db.Num("SELECT MAX(number) AS n FROM invoices WHERE kind = ? AND type_id = ? AND number >= ?", kind, t["id"], start)
            : db.Num("SELECT MAX(number) AS n FROM invoices WHERE kind = ? AND type_id NOT IN (SELECT id FROM invoice_types WHERE kind = ? AND json_extract(options, '$.start') > 0)", kind, kind);
        var n = Math.Max(Math.Max(start, 1), last + 1);
        while (db.Any("SELECT 1 FROM invoices WHERE kind = ? AND number = ?", kind, n)) n++;
        return n;
    }
    public static object Save(Db db, User u, Row input)
    {
        u.Need("settings");
        var id = OptId(input["id"], "نوع الفاتورة"); var old = id == null ? null : db.Get("SELECT * FROM invoice_types WHERE id = ?", id) ?? throw new AppError("نوع الفاتورة غير موجود");
        string kind = old?.S("kind") ?? OneOf(input["kind"], KINDS, "التصنيف"), name = Text(input["name"], "اسم الفاتورة", true, 60);
        long? Existing(string table, object? v, string label) { var x = OptId(v, label); return x != null && !db.Any($"SELECT 1 FROM {table} WHERE id = ?", x) ? throw new AppError($"{label}: غير موجود") : x; }
        long? Account(string key, string label) => input.B(key) ? Ledger.Postable(db, input[key], label) : null;
        var o = new Row
        {
            ["printName"] = Text(input["printName"], "الاسم الطباعي", false, 60), ["accountId"] = Account("accountId", "حساب العميل"), ["cashId"] = Account("cashId", "حساب النقدية"), ["mainId"] = Account("mainId", "حساب المواد"),
            ["warehouseId"] = Existing("warehouses", input["warehouseId"], "المستودع"), ["levelId"] = Existing("price_levels", input["levelId"], "سياسة التسعير"), ["currencyId"] = Existing("currencies", input["currencyId"], "العملة"),
            ["pay"] = OneOf(input["pay"] ?? "", ["", "cash", "credit"], "طريقة الدفع"), ["start"] = Int(input["start"] ?? 0L, "بداية الترقيم", 0, 1_000_000_000),
            ["paper"] = OneOf(input["paper"] ?? "", ["", "A4", "A5", "80mm"], "حجم الورق"), ["copies"] = Int(input["copies"] ?? 0L, "عدد النسخ", 0, 5),
            ["users"] = input.A("users").Select(x => (object?)Existing("users", x, "المستخدم")).ToList(), ["hide"] = COLUMNS.Where(c => input.A("hide").Contains(c)).ToList(),
        };
        foreach (var k in FLAGS) o[k] = input.True(k);
        // Profit is worked out from the income and expense accounts, so goods may not be posted elsewhere.
        if (o["mainId"] != null && db.Val("SELECT kind FROM accounts WHERE id = ?", o["mainId"]) is not ("income" or "expense")) throw new AppError("حساب المواد يجب أن يكون من حسابات الإيرادات أو المصروفات");
        if (o.B("fixParty") && o["accountId"] == null) throw new AppError("اختر حساب العميل الافتراضي قبل تثبيته");
        if (o.B("fixWarehouse") && o["warehouseId"] == null) throw new AppError("اختر المستودع الافتراضي قبل تثبيته");
        if (o.B("fixPay") && o.S("pay") == "") throw new AppError("اختر طريقة الدفع الافتراضية قبل تثبيتها");
        return Unique("اسم الفاتورة", () =>
        {
            var saved = id;
            if (id != null) db.Run("UPDATE invoice_types SET name = ?, options = ?, active = ? WHERE id = ?", name, Js.Stringify(o), !input.False("active"), id);
            else saved = db.Insert("INSERT INTO invoice_types (kind, name, options, active) VALUES (?,?,?,?)", kind, name, Js.Stringify(o), !input.False("active"));
            db.Log(u, id != null ? "تعديل نوع فاتورة" : "إضافة نوع فاتورة", name);
            return new Row { ["id"] = saved };
        });
    }
}
