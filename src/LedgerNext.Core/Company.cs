using System.Text.RegularExpressions;

namespace LedgerNext;

/// <summary>The company's database: opening, starting data, settings and the accounts the program posts to.</summary>
public static class Company
{
    /// <summary>Accounts the program posts to by itself. Stored in settings as acc_&lt;role&gt;.</summary>
    public static readonly Dictionary<string, string> ROLES = new()
    {
        ["cash"] = "الصندوق", ["customers"] = "العملاء (حساب أب)", ["suppliers"] = "الموردون (حساب أب)", ["sales"] = "المبيعات",
        ["sale_return"] = "مرتجع المبيعات", ["purchase"] = "المشتريات", ["purchase_return"] = "مرتجع المشتريات", ["tax"] = "الضريبة",
        ["bank"] = "البنك", ["chq_in"] = "حافظة الشيكات الواردة", ["chq_deposit"] = "شيكات برسم التحصيل", ["chq_out"] = "الشيكات الصادرة", ["stock"] = "المخزون (بضاعة أول المدة)", ["profit"] = "الأرباح والخسائر (حساب أب)",
    };
    static string Resource(string name) { using var r = new StreamReader(typeof(Company).Assembly.GetManifestResourceStream(name)!); return r.ReadToEnd(); }

    public static Db Open(string path)
    {
        if (path != ":memory:") Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(path))!);
        var db = new Db(path);
        db.Exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
        db.Exec(Resource("Schema.sql"));
        // Columns added after the first release
        var columns = new List<(string, string, string)> {
            ("parties", "price_level_id", "INTEGER REFERENCES price_levels(id)"),
            ("invoices", "order_id", "INTEGER REFERENCES orders(id)"),
            ("invoice_lines", "order_line_id", "INTEGER REFERENCES order_lines(id)"),
            ("items", "track", "TEXT NOT NULL DEFAULT 'none' CHECK (track IN ('none','expiry','serial'))"),
            ("orders", "reserve", "INTEGER NOT NULL DEFAULT 0"),
            // Free quantity in the line's unit. base_qty includes it.
            ("invoice_lines", "gift", "INTEGER NOT NULL DEFAULT 0 CHECK (gift >= 0)"), ("order_lines", "gift", "INTEGER NOT NULL DEFAULT 0 CHECK (gift >= 0)"),
            ("invoice_lines", "offer_id", "INTEGER REFERENCES offers(id)"), ("order_lines", "offer_id", "INTEGER REFERENCES offers(id)"),
            // No value: the rate of the whole document (lines) or the general rate (items)
            ("invoice_lines", "tax_bp", "INTEGER"), ("order_lines", "tax_bp", "INTEGER"), ("items", "tax_bp", "INTEGER"),
            ("invoices", "tax_included", "INTEGER NOT NULL DEFAULT 0"), ("orders", "tax_included", "INTEGER NOT NULL DEFAULT 0"), ("parties", "tax_exempt", "INTEGER NOT NULL DEFAULT 0"),
            ("users", "max_discount", "INTEGER"), ("users", "own_docs", "INTEGER NOT NULL DEFAULT 0"),
            ("invoices", "type_id", "INTEGER REFERENCES invoice_types(id)"), ("invoice_lines", "note", "TEXT NOT NULL DEFAULT ''"), ("order_lines", "note", "TEXT NOT NULL DEFAULT ''"),
            ("old_lines", "gift", "INTEGER NOT NULL DEFAULT 0"), ("old_docs", "warehouse_id", "INTEGER REFERENCES warehouses(id)"), ("old_lines", "base_qty", "INTEGER NOT NULL DEFAULT 0"),
            // Cost of the whole line; 0 is unknown. cost_src: crystal, estimate or nothing.
            ("old_lines", "cost", "INTEGER NOT NULL DEFAULT 0"), ("old_lines", "cost_src", "TEXT NOT NULL DEFAULT ''"),
        };
        foreach (var c in "latin company work country city region street phone2 mobile mobile2 fax pobox email web alert_msg pay".Split(' ')) columns.Add(("parties", c, "TEXT NOT NULL DEFAULT ''"));
        columns.AddRange([
            ("parties", "group_id", "INTEGER REFERENCES party_groups(id)"), ("parties", "agent_id", "INTEGER REFERENCES agents(id)"), ("parties", "discount_bp", "INTEGER NOT NULL DEFAULT 0"),
            // both: a customer who is also a supplier, or the other way round. no_credit: pays in full.
            ("parties", "alert_limit", "INTEGER NOT NULL DEFAULT 0"), ("parties", "both", "INTEGER NOT NULL DEFAULT 0"), ("parties", "no_credit", "INTEGER NOT NULL DEFAULT 0")]);
        foreach (var (table, column, type) in columns) AddColumn(db, table, column, type);
        db.Exec("""
            CREATE INDEX IF NOT EXISTS ix_invoice_order_lines ON invoice_lines(order_line_id);
            CREATE INDEX IF NOT EXISTS ix_order_lines_item ON order_lines(item_id);
            INSERT OR IGNORE INTO price_levels VALUES (1, 'سعر المبيع')
            """);
        foreach (var (id, kind, name) in new[] { (1, "sale", "فاتورة بيع"), (2, "sale_return", "مرتجع بيع"), (3, "purchase", "فاتورة شراء"), (4, "purchase_return", "مرتجع شراء") })
            db.Run("INSERT INTO invoice_types (id, kind, name) SELECT ?1, ?2, ?3 WHERE NOT EXISTS (SELECT 1 FROM invoice_types WHERE id = ?1)", id, kind, name);
        if (db.Setting("types_named") == "")
        {
            // The short names used in the trade; the paper keeps the full one.
            foreach (var (id, name, old) in new[] { (1, "مبيع", "فاتورة بيع"), (2, "مرتجع مبيع", "مرتجع بيع"), (3, "شراء", "فاتورة شراء"), (4, "مرتجع شراء", "مرتجع شراء") })
                db.Run("UPDATE OR IGNORE invoice_types SET name = ?, options = ? WHERE id = ? AND name = ? AND options = '{}'", name, Js.Stringify(new Row { ["printName"] = old }), id, old);
            db.Set("types_named", "1");
        }
        db.Exec("UPDATE invoices SET type_id = (SELECT MIN(id) FROM invoice_types t WHERE t.kind = invoices.kind) WHERE type_id IS NULL");
        if (db.Setting("levels_ready") == "")
        {
            db.Exec("INSERT OR IGNORE INTO price_levels VALUES (2, 'سعر الجملة'), (3, 'سعر نصف الجملة')");
            db.Set("levels_ready", "1");
        }
        if (db.Setting("levels_more") == "")
        {
            db.Exec("INSERT OR IGNORE INTO price_levels VALUES (4, 'سعر التصدير'), (5, 'سعر المستهلك')");
            db.Set("levels_more", "1");
        }
        db.Exec(Resource("Dist.sql")); AddColumn(db, "item_pictures", "at", "INTEGER NOT NULL DEFAULT 0");
        if (db.Setting("old_linked") == "" && db.Any("SELECT 1 FROM old_docs LIMIT 1")) db.Tx(() => { Importer.LinkOld(db); db.Set("old_linked", "1"); });
        return db;
    }
    public static void AddColumn(Db db, string table, string column, string type)
    {
        if (!db.Any("SELECT 1 FROM pragma_table_info(?) WHERE name = ?", table, column)) db.Exec($"ALTER TABLE {table} ADD COLUMN {column} {type}");
    }

    public static string Setting(this Db db, string key) => db.Val("SELECT value FROM settings WHERE key = ?", key) as string ?? "";
    public static void Set(this Db db, string key, string value) => db.Run("INSERT INTO settings VALUES (?,?) ON CONFLICT (key) DO UPDATE SET value = excluded.value", key, value);
    public static long SettingId(this Db db, string key) => long.TryParse(db.Setting(key), out var v) ? v : 0;

    public static long InsertAccount(Db db, long? parent, string code, string name, string kind) =>
        db.Insert("INSERT INTO accounts (parent_id, code, name, kind, search) VALUES (?,?,?,?,?)", parent, code, name, kind, Fold($"{code} {name}"));

    /// <summary>The starting data of a company that is not imported from Crystal.</summary>
    public static void Seed(Db db)
    {
        if (db.Any("SELECT 1 FROM accounts LIMIT 1")) return;
        db.Tx(() =>
        {
            db.Exec("""
                INSERT INTO branches (id, name) VALUES (1, 'الفرع الرئيسي'); INSERT INTO warehouses VALUES (1, 'المستودع الرئيسي', 1);
                INSERT INTO currencies VALUES (1, 'ILS', 'شيكل', 1000000)
                """);
            long A(long? p, string c, string n, string k, string? role = null) { var id = InsertAccount(db, p, c, n, k); if (role != null) db.Set($"acc_{role}", Str(id)); return id; }
            long assets = A(null, "1", "الموجودات", "asset"), debts = A(null, "2", "المطاليب", "liability"), uses = A(null, "3", "الاستخدامات", "expense"), income = A(null, "4", "الموارد", "income");
            A(assets, "11", "الصندوق", "asset", "cash"); A(assets, "12", "العملاء", "asset", "customers"); A(assets, "13", "البنك", "asset", "bank");
            A(assets, "14", "حافظة الشيكات الواردة", "asset", "chq_in"); A(assets, "15", "شيكات برسم التحصيل", "asset", "chq_deposit"); A(assets, "16", "المخزون", "asset", "stock");
            A(debts, "21", "رأس المال", "equity"); A(debts, "22", "الموردون", "liability", "suppliers"); A(debts, "23", "الضريبة", "liability", "tax");
            A(debts, "24", "الشيكات الصادرة", "liability", "chq_out"); A(debts, "25", "الأرباح والخسائر", "equity", "profit");
            A(uses, "31", "المشتريات", "expense", "purchase"); A(uses, "32", "مرتجع المبيعات", "expense", "sale_return"); A(uses, "33", "المصروفات العامة", "expense");
            A(income, "41", "المبيعات", "income", "sales"); A(income, "42", "مرتجع المشتريات", "income", "purchase_return");
            db.Set("company", "شركتي");
            db.Set("allow_negative", "1");
        });
    }
}

/// <summary>Copies are kept in a folder beside the data folder.</summary>
public static partial class Backups
{
    public static string Folder(string path) => Path.Combine(Path.GetDirectoryName(Path.GetDirectoryName(Path.GetFullPath(path))!)!, "backups");
    [GeneratedRegex(@"^company-(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)-(\d{3})Z\.db$")] private static partial Regex Name();

    /// <summary>A consistent and checked copy, safe to take while the program is running.</summary>
    public static Row Make(Db db)
    {
        if (db.Path == ":memory:") throw new AppError("لا يوجد ملف بيانات لنسخه");
        string dir = Folder(db.Path), at = Iso(DateTime.UtcNow), file = $"company-{at.Replace(':', '-').Replace('.', '-')}.db", target = Path.Combine(dir, file);
        Directory.CreateDirectory(dir);
        db.Run("VACUUM INTO ?", target);
        using var copy = new Db(target, readOnly: true);
        if (copy.Val("PRAGMA integrity_check") as string != "ok") throw new AppError("النسخة الاحتياطية تالفة. أعد المحاولة", 500);
        return new Row { ["file"] = file, ["at"] = at };
    }
    public static string? Last(Db db) => db.Path == ":memory:" || !Directory.Exists(Folder(db.Path)) ? null
        : Directory.GetFiles(Folder(db.Path)).Select(f => Name().Match(Path.GetFileName(f))).Where(m => m.Success)
            .Select(m => $"{m.Groups[1]}T{m.Groups[2]}:{m.Groups[3]}:{m.Groups[4]}.{m.Groups[5]}Z").Order(StringComparer.Ordinal).LastOrDefault();

    /// <summary>One copy a day while the program runs. Automatic copies are named after the day; the oldest beyond `keep` are removed, never those made by hand.</summary>
    public static string? Daily(Db db, int keep = 30)
    {
        if (db.Path == ":memory:") return null;
        string dir = Folder(db.Path), target = Path.Combine(dir, $"auto-{Today()}.db"), part = target + ".part";
        if (File.Exists(target)) return null;
        Directory.CreateDirectory(dir);
        File.Delete(part);
        db.Run("VACUUM INTO ?", part);
        using (var copy = new Db(part, readOnly: true)) if (copy.Val("PRAGMA integrity_check") as string != "ok") throw new InvalidOperationException("The automatic backup is damaged");
        File.Move(part, target);
        foreach (var f in Directory.GetFiles(dir, "auto-????-??-??.db").Order(StringComparer.Ordinal).SkipLast(keep)) File.Delete(f);
        return target;
    }
}
