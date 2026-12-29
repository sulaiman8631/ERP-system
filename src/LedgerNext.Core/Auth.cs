using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;

namespace LedgerNext;

public record User
{
    public long? Id { get; init; }
    public string Username { get; init; } = "";
    public string Name { get; init; } = "";
    public bool Admin { get; init; }
    public HashSet<string> Perms { get; init; } = [];
    public long? BranchId { get; init; }
    public long? WarehouseId { get; init; }
    public long? CashAccountId { get; init; }
    /// <summary>Discount limit in basis points.</summary>
    public long? MaxDiscount { get; init; }
    /// <summary>Sees only own documents.</summary>
    public bool OwnDocs { get; init; }
    public long Own => OwnDocs ? 1 : 0;

    public bool Can(string p) => Admin || Perms.Contains(p) || (Auth.COVERS.TryGetValue(p, out var wider) && wider.Any(Perms.Contains));
    public void Need(string p) { if (!Can(p)) throw new AppError($"ليست لديك صلاحية: {Auth.PERMS[p]}", 403); }
    /// <summary>Refuses at once whoever may cancel none of these; the document's own kind is checked when it is read.</summary>
    public void NeedVoid(IEnumerable<string> kinds) { if (!kinds.Any(k => Can($"void_{k}"))) Need($"void_{kinds.First()}"); }
    /// <summary>Without the permission, documents carry today's date.</summary>
    public void CheckDate(string date) { if (!Can("back_date") && date != Today()) Need("back_date"); }
}

public static class Auth
{
    public static readonly Dictionary<string, string> PERMS = new()
    {
        ["order"] = "الطلبيات وعروض الأسعار", ["sale"] = "فواتير البيع", ["sale_return"] = "مرتجع البيع", ["purchase"] = "فواتير الشراء", ["purchase_return"] = "مرتجع الشراء",
        ["receipt"] = "سندات القبض", ["payment"] = "سندات الدفع", ["journal"] = "سندات القيد", ["cheque"] = "حركات الشيكات", ["void"] = "إلغاء كل المستندات",
        ["view_sale"] = "عرض فواتير البيع", ["view_sale_return"] = "عرض مرتجع البيع", ["view_purchase"] = "عرض فواتير الشراء", ["view_purchase_return"] = "عرض مرتجع الشراء", ["view_order"] = "عرض الطلبيات",
        ["view_receipt"] = "عرض سندات القبض", ["view_payment"] = "عرض سندات الدفع", ["view_journal"] = "عرض سندات القيد",
        ["void_sale"] = "إلغاء فواتير البيع", ["void_sale_return"] = "إلغاء مرتجع البيع", ["void_purchase"] = "إلغاء فواتير الشراء", ["void_purchase_return"] = "إلغاء مرتجع الشراء",
        ["void_receipt"] = "إلغاء سندات القبض", ["void_payment"] = "إلغاء سندات الدفع", ["void_journal"] = "إلغاء سندات القيد", ["void_cheque"] = "التراجع عن حركات الشيكات",
        ["items"] = "تعديل المواد والأسعار", ["parties"] = "تعديل العملاء والموردين", ["accounts"] = "تعديل شجرة الحسابات",
        ["stock"] = "المناقلة والجرد", ["stock_reports"] = "التقارير المخزنية والملخص اليومي", ["reports"] = "كل التقارير وكشوف الحسابات", ["cost"] = "رؤية التكلفة والأرباح", ["settings"] = "الإعدادات وإقفال الفترات",
        ["price"] = "تعديل سعر البيع", ["discount"] = "إعطاء خصم أو هدية", ["below_cost"] = "البيع بأقل من التكلفة", ["credit_over"] = "تجاوز سقف دين العميل",
        ["tax_edit"] = "تغيير نسبة الضريبة في المستند", ["back_date"] = "تغيير تاريخ المستند", ["balance"] = "رؤية أرصدة العملاء والموردين",
        ["quantity"] = "رؤية كميات المواد", ["all_accounts"] = "اختيار أي حساب، لا العملاء والموردين فقط", ["export"] = "تصدير البيانات إلى Excel",
        ["pos"] = "البيع من نقطة البيع", ["pos_return"] = "المرتجع من نقطة البيع", ["pos_manage"] = "ورديات كل المستخدمين وتقاريرها",
    };
    /// <summary>What a wider permission already covers.</summary>
    internal static readonly Dictionary<string, string[]> COVERS = new[] { "sale", "sale_return", "purchase", "purchase_return", "order", "receipt", "payment", "journal" }.Select(k => ($"view_{k}", new[] { k, "reports" }))
        .Concat(new[] { "sale", "sale_return", "purchase", "purchase_return", "receipt", "payment", "journal", "cheque" }.Select(k => ($"void_{k}", new[] { "void" })))
        .Append(("stock_reports", ["reports"])).Append(("quantity", ["reports", "stock_reports", "stock"])).Append(("all_accounts", ["reports", "accounts", "settings", "journal"])).ToDictionary(x => x.Item1, x => x.Item2);

    public static void Log(Db db, long? id, string username, string action, string detail = "") => db.Run("INSERT INTO audit (user_id, username, action, detail) VALUES (?,?,?,?)", id, username, action, detail);
    public static void Log(this Db db, User u, string action, string detail = "") => Log(db, u.Id, u.Username, action, detail);

    static byte[] Derive(string pw, byte[] salt) => Scrypt.Hash(Encoding.UTF8.GetBytes(pw), salt, 32768, 8, 2, 32);
    public static string HashPassword(object? pw)
    {
        if (pw is not string s || s.Length < 8 || s.Length > 200) throw new AppError("كلمة المرور يجب ألا تقل عن 8 أحرف");
        var salt = RandomNumberGenerator.GetBytes(16);
        return $"{Convert.ToBase64String(salt)}:{Convert.ToBase64String(Derive(s, salt))}";
    }
    public static bool Verify(string pw, string stored)
    {
        var p = stored.Split(':').Select(Convert.FromBase64String).ToArray();
        return CryptographicOperations.FixedTimeEquals(Derive(pw, p[0]), p[1]);
    }
    static readonly Lazy<string> DUMMY = new(() => HashPassword(Convert.ToHexString(RandomNumberGenerator.GetBytes(16))));
    public static string Sha(string t) => Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(t)));
    public static string NewToken() => Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)).TrimEnd('=').Replace('+', '-').Replace('/', '_');
    const long HOURS = 12;

    public static bool NeedsSetup(Db db) => !db.Any("SELECT 1 FROM users LIMIT 1");
    static string StartSession(Db db, long userId)
    {
        var token = NewToken();
        db.Run("DELETE FROM sessions WHERE expires < ?", Now());
        db.Run("INSERT INTO sessions VALUES (?,?,?)", Sha(token), userId, Now() + HOURS * 3600_000);
        return token;
    }
    static string UserName(object? v) => Text(v, "اسم المستخدم", true, 40).ToLowerInvariant();

    public static string Setup(Db db, Row input) => db.Tx(() =>
    {
        if (!NeedsSetup(db)) throw new AppError("تم إعداد النظام من قبل", 403);
        var u = UserName(input["username"]);
        var id = db.Insert("INSERT INTO users (username, name, password, admin) VALUES (?,?,?,1)", u, Text(input["name"], "الاسم"), HashPassword(input["password"]));
        Log(db, id, u, "إنشاء مدير النظام");
        return StartSession(db, id);
    });

    static readonly ConcurrentDictionary<string, (int N, long Until)> failures = [];
    /// <summary>Checks a name and password, slowing down whoever keeps guessing. The slow part runs outside the database's gate.</summary>
    public static long Check(Db db, Row input, string address)
    {
        string u = UserName(input["username"]); Text(input["password"], "كلمة المرور", true, 200);
        var key = $"{address} {u}";
        failures.TryGetValue(key, out var f);
        if (f.N >= 5 && Now() < f.Until) throw new AppError("محاولات كثيرة. انتظر دقيقة ثم حاول مجددًا", 429);
        Row? row; lock (db.Gate) row = db.Get("SELECT id, password, active FROM users WHERE username = ?", u);
        var ok = Verify((string)input["password"]!, row?.S("password") ?? DUMMY.Value) && row?.B("active") == true;
        lock (db.Gate)
        {
            if (!ok)
            {
                if (failures.Count > 10_000) failures.Clear();
                failures.AddOrUpdate(key, (1, Now() + 60_000), (_, x) => (Now() < x.Until ? x.N + 1 : 1, Now() + 60_000));
                Log(db, null, u, "محاولة دخول فاشلة", address);
                throw new AppError("اسم المستخدم أو كلمة المرور غير صحيحة", 401);
            }
            failures.TryRemove(key, out _);
            Log(db, row!.L("id"), u, "تسجيل دخول", address);
            return row.L("id");
        }
    }
    public static string Login(Db db, Row input, string address) { var id = Check(db, input, address); lock (db.Gate) return StartSession(db, id); }
    public static void Logout(Db db, string token) => db.Run("DELETE FROM sessions WHERE token = ?", Sha(token));

    public static User FromRow(Row r) => new()
    {
        Id = r.L("id"), Username = r.S("username"), Name = r.S("name"), Admin = r.B("admin"), Perms = ((List<object?>)Js.Parse(r.S("perms"))!).OfType<string>().ToHashSet(),
        BranchId = r.N("branch_id"), WarehouseId = r.N("warehouse_id"), CashAccountId = r.N("cash_account_id"), MaxDiscount = r.N("max_discount"), OwnDocs = r.B("own_docs"),
    };
    public static User? UserOf(Db db, string token) =>
        db.Get("SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ? AND s.expires > ? AND u.active = 1", Sha(token), Now()) is { } r ? FromRow(r) : null;
    public static User? UserById(Db db, long id) => db.Get("SELECT * FROM users WHERE id = ? AND active = 1", id) is { } r ? FromRow(r) : null;

    public static object ChangePassword(Db db, User u, Row input, string keepToken)
    {
        if (input["old"] is not string old || !Verify(old, db.Get("SELECT password FROM users WHERE id = ?", u.Id)!.S("password"))) throw new AppError("كلمة المرور الحالية غير صحيحة");
        var hash = HashPassword(input["password"]);
        db.Tx(() =>
        {
            db.Run("UPDATE users SET password = ? WHERE id = ?", hash, u.Id);
            db.Run("DELETE FROM sessions WHERE user_id = ? AND token <> ?", u.Id, Sha(keepToken));
            db.Log(u, "تغيير كلمة المرور");
        });
        return new Row { ["ok"] = true };
    }

    public static void NeedAdmin(User u) { if (!u.Admin) throw new AppError("هذه الصفحة لمدير النظام فقط", 403); }
    public static object Users(Db db, User u, Row _)
    {
        NeedAdmin(u);
        return db.All("""
            SELECT u.id, username, u.name, u.admin, u.active, u.perms, u.branch_id, warehouse_id, cash_account_id, max_discount, own_docs, a.name AS cash_name
            FROM users u LEFT JOIN accounts a ON a.id = u.cash_account_id ORDER BY u.id
            """).Select(r => r.With("perms", Js.Parse(r.S("perms")))).ToList();
    }
    public static object SaveUser(Db db, User u, Row input)
    {
        NeedAdmin(u);
        var id = OptId(input["id"], "المستخدم"); var name = UserName(input["username"]);
        var perms = input.A("perms").OfType<string>().Where(PERMS.ContainsKey).ToList();
        var hash = id != null && !input.B("password") ? null : HashPassword(input["password"]);
        object?[] row = [name, Text(input["name"], "الاسم"), input.B("admin") ? 1 : 0, input.False("active") ? 0 : 1, Js.Stringify(perms),
            OptId(input["branchId"], "الفرع"), OptId(input["warehouseId"], "المستودع"), OptId(input["cashAccountId"], "الصندوق"),
            input["maxDiscount"] is null ? null : Int(input["maxDiscount"], "حد الخصم", 0, 10_000), input.B("ownDocs") ? 1 : 0];
        return db.Tx(() =>
        {
            if (db.Any("SELECT 1 FROM users WHERE username = ? AND id <> ?", name, id ?? 0)) throw new AppError("اسم المستخدم مستعمل");
            var saved = id;
            if (id != null)
            {
                Int(db.Run("UPDATE users SET username=?, name=?, admin=?, active=?, perms=?, branch_id=?, warehouse_id=?, cash_account_id=?, max_discount=?, own_docs=? WHERE id=?", Args(row, id)), "المستخدم", 1);
                if (hash != null) db.Run("UPDATE users SET password = ? WHERE id = ?", hash, id);
                if (hash != null || input.False("active")) db.Run("DELETE FROM sessions WHERE user_id = ?", id);
            }
            else saved = db.Insert("INSERT INTO users (username, name, admin, active, perms, branch_id, warehouse_id, cash_account_id, max_discount, own_docs, password) VALUES (?,?,?,?,?,?,?,?,?,?,?)", Args(row, hash));
            if (!db.Any("SELECT 1 FROM users WHERE admin = 1 AND active = 1")) throw new AppError("يجب أن يبقى مدير نظام واحد فعّال على الأقل");
            db.Log(u, id != null ? "تعديل مستخدم" : "إضافة مستخدم", $"{name} | {(input.B("admin") ? "مدير" : string.Join("، ", perms.Select(p => PERMS[p])))}");
            return new Row { ["id"] = saved };
        });
    }
    public static object AuditLog(Db db, User u, Row _) { NeedAdmin(u); return db.All("SELECT at, username, action, detail FROM audit ORDER BY id DESC LIMIT 300"); }
}
