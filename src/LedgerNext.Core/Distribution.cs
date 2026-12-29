using System.Text.RegularExpressions;

namespace LedgerNext;

/// <summary>What the office does with the salespeople's tablets: linking, settings, routes, visits and what arrived.</summary>
public static partial class Tablets
{
    /// <summary>The door tablets come in by. The web server fills it in, for it alone knows the network.</summary>
    public static Func<Row> Door = () => new Row { ["on"] = false, ["port"] = 0L, ["error"] = "", ["lan"] = new List<string>() };
    public static Action Apply = () => { };

    static readonly (string Key, string Label, string Group, string Kind)[] SETTINGS =
    [
        ("accountantMode", "وضع المحاسب", "وضع العمل", "flag"), ("warehouseMode", "وضع أمين المستودع", "وضع العمل", "flag"),
        ("showQuantities", "إظهار كميات المواد", "المواد", "flag"), ("showZeroStock", "إظهار المواد التي نفدت", "المواد", "flag"), ("showStockBadge", "إظهار علامة الكمية على المادة", "المواد", "flag"), ("showAllPrices", "إظهار كل الأسعار", "المواد", "flag"), ("cameraScan", "قراءة الباركود بالكاميرا", "المواد", "flag"),
        ("bonusEnabled", "إدخال الهدايا", "الفاتورة", "flag"), ("decimalQuantities", "كميات بكسور", "الفاتورة", "flag"), ("changeDocumentDate", "تغيير تاريخ الفاتورة", "الفاتورة", "flag"), ("showCardTotal", "إدخال السعر الإجمالي على البطاقة", "الفاتورة", "flag"), ("showCardNote", "الملاحظات على البطاقة", "الفاتورة", "flag"), ("plusOnRight", "زر الزيادة على اليمين", "الفاتورة", "flag"),
        ("balanceStyle", "عرض الرصيد", "العرض", "words=لنا / علينا|signed=موجب وسالب|swapped=موجب وسالب معكوس"), ("typeListView", "عرض أنواع الفواتير", "العرض", "cards=بطاقات|list=قائمة"), ("settingsPassword", "كلمة مرور الإعدادات", "الحماية", "password"),
    ];

    static void Office(User u) => u.Need("settings");
    static Row? Bare(object? v) => v is string s ? Js.Parse(s) as Row : null;
    static Row DeviceRow(Row d) => new()
    {
        ["id"] = d["id"], ["name"] = d["name"], ["label"] = d["label"], ["platform"] = d["platform"], ["active"] = d.B("active"), ["paired"] = d["paired_at"], ["seen"] = d["seen_at"], ["synced"] = d["synced_at"], ["address"] = d["address"], ["user"] = d["last_user"],
        ["warehouseId"] = d["warehouse_id"], ["agentId"] = d["agent_id"], ["groupId"] = d["group_id"], ["users"] = Js.Parse(d.S("users")), ["types"] = d["types"] is string t ? Js.Parse(t) : null, ["vouchers"] = d["vouchers"] is string v ? Js.Parse(v) : null, ["profile"] = Bare(d["profile"]),
    };
    /// <summary>What the QR code says. Short, so that it scans at once.</summary>
    static string PairingText(Db db, string code)
    {
        var door = Door(); var pub = db.Setting("dist_host");
        return Js.Stringify(new Row { ["t"] = SERVICE, ["port"] = door["port"], ["code"] = code, ["lan"] = door["lan"] }.With(pub == "" ? [] : new Row { ["pub"] = pub }));
    }
    /// <summary>Everything the linking window shows; asked again every few seconds while it is open.</summary>
    static object? Overview(Db db, User u, Row q)
    {
        Office(u); var (now, end) = CurrentCode();
        return Door().With(new Row
        {
            ["host"] = db.Setting("dist_host"), ["code"] = now, ["until"] = now == null ? null : end, ["qr"] = now == null ? null : PairingText(db, now), ["waiting"] = Waiting(), ["now"] = Now(),
            ["devices"] = db.All("SELECT * FROM dist_devices ORDER BY active DESC, paired_at DESC").Select(DeviceRow).ToList(), ["users"] = db.All("SELECT id, username, name FROM users WHERE active = 1 ORDER BY name"),
            ["alerts"] = db.Num("SELECT COUNT(*) FROM dist_docs WHERE seen = 0 AND note <> ''"),
        });
    }
    static object? Open(Db db, User u, Row q)
    {
        Office(u);
        if (q.Has("host"))
        {
            var host = Regex.Replace(q.S("host").Trim().ToLowerInvariant(), "^https?://|/+$", ""); if (host != "" && !Regex.IsMatch(host, @"^[a-z0-9.-]{1,253}$")) throw new AppError("اكتب اسم الموقع فقط، مثل: sales.example.com");
            db.Set("dist_host", host);
        }
        if (q.Has("on")) { db.Set("dist_on", q.True("on") ? "1" : "0"); db.Log(u, q.True("on") ? "تشغيل ربط الأجهزة" : "إيقاف ربط الأجهزة"); }
        Apply();
        return Overview(db, u, q);
    }
    static object? SaveDevice(Db db, User u, Row q)
    {
        Office(u); var d = db.Get("SELECT * FROM dist_devices WHERE id = ?", q.S("id")) ?? throw new AppError("الجهاز غير موجود", 404); var name = d.S("label") != "" ? d.S("label") : d.S("name");
        if (q.True("remove")) { db.Run("DELETE FROM dist_settings WHERE device_id = ?", d["id"]); db.Run("DELETE FROM dist_devices WHERE id = ?", d["id"]); db.Log(u, "حذف جهاز مندوب", name); return Ledger.OK; }
        long? Ref(string key, string table) => !q.B(key) ? null : Int(Num(q[key]), "الاختيار", 1) is var id && db.Any($"SELECT 1 FROM {table} WHERE id = ?", id) ? id : throw new AppError("الاختيار غير موجود");
        string? Chosen(string key) => q[key] is List<object?> l ? Js.Stringify(l.Select(x => (object?)Int(x, "النوع", 1)).ToList()) : null;
        var users = q.A("users").OfType<string>().Where(x => db.Any("SELECT 1 FROM users WHERE username = ?", x)).ToList();
        db.Tx(() =>
        {
            db.Run("UPDATE dist_devices SET label = ?, warehouse_id = ?, agent_id = ?, group_id = ?, users = ?, types = ?, vouchers = ?, active = ? WHERE id = ?", Text(q["label"], "اسم الجهاز", false, 60), Ref("warehouseId", "warehouses"), Ref("agentId", "agents"), Ref("groupId", "party_groups"), Js.Stringify(users), Chosen("types"), Chosen("vouchers"), q.True("active"), d["id"]);
            if (!q.True("active")) db.Run("DELETE FROM dist_tokens WHERE device_id = ?", d["id"]);
        });
        db.Log(u, "تعديل جهاز مندوب", name); return Ledger.OK;
    }

    // ---------- settings ----------

    static object? Settings(Db db, User u, Row q)
    {
        Office(u); var id = q.S("device"); var d = id == "" ? null : db.Get("SELECT * FROM dist_devices WHERE id = ?", id) ?? throw new AppError("الجهاز غير موجود", 404);
        var pushed = PushedTo(db, id); var own = db.All("SELECT key FROM dist_settings WHERE device_id = ?", id).Select(r => r.S("key")).ToHashSet(); Row has = d == null ? [] : Js.ParseRow(d.S("reported")), applied = d == null ? [] : Js.ParseRow(d.S("applied"));
        return new Row
        {
            ["items"] = SETTINGS.Select(s =>
            {
                var sent = pushed.TryGetValue(s.Key, out var p); var secret = s.Kind == "password"; var value = sent ? Js.Parse(p.Value) : null;
                return new Row
                {
                    ["key"] = s.Key, ["label"] = s.Label, ["group"] = s.Group, ["kind"] = s.Kind, ["sent"] = sent, ["own"] = own.Contains(s.Key), ["value"] = secret ? value != null : value, ["has"] = has[s.Key],
                    // Waiting: the tablet has not taken it yet. Changed: it did, and the salesperson chose otherwise since.
                    ["state"] = d == null || !sent ? "" : applied.L(s.Key) < p.Stamp ? "waiting" : has.Has(s.Key) && Js.Stringify(has[s.Key]) != Js.Stringify(secret ? value != null : value) ? "changed" : "done",
                };
            }).ToList(),
            ["statement"] = db.Setting("dist_statement") != "0", ["days"] = Days(db, "dist_days", 90), ["statementDays"] = Days(db, "dist_statement_days", 365), ["given"] = Account(db, true), ["taken"] = Account(db, false),
        };
    }
    static Row? Account(Db db, bool receipt) => Ledger.DiscountAccount(db, receipt) is { } id ? db.Get("SELECT id, code, name FROM accounts WHERE id = ?", id) : null;
    static object? SaveSettings(Db db, User u, Row q)
    {
        Office(u); var device = q.S("device"); if (device != "" && !db.Any("SELECT 1 FROM dist_devices WHERE id = ?", device)) throw new AppError("الجهاز غير موجود", 404);
        return db.Tx(() =>
        {
            // Stamps only grow, also when the clock is set back.
            var stamp = Math.Max(Now(), db.Num("SELECT COALESCE(MAX(stamp), 0) FROM dist_settings") + 1);
            foreach (var (key, v) in q["values"] as Row ?? [])
            {
                var s = SETTINGS.FirstOrDefault(s => s.Key == key); if (s.Key == null) throw new AppError($"إعداد غير معروف: {key}"); object? value = v;
                if (s.Kind == "flag") { if (v is not bool) throw new AppError($"قيمة غير صحيحة: {s.Label}"); }
                else if (s.Kind == "password")
                {
                    if (v is not string pw || pw.Length is 0) value = null;
                    else { if (pw.Length < 4) throw new AppError("كلمة مرور الإعدادات 4 أحرف على الأقل"); var salt = Convert.ToHexString(System.Security.Cryptography.RandomNumberGenerator.GetBytes(16)).ToLowerInvariant(); value = new Row { ["salt"] = salt, ["hash"] = Auth.Sha($"crystaldist-settings-v1|{salt}|{pw}") }; }
                }
                else if (v is not string c || !s.Kind.Split('|').Any(x => x.StartsWith(c + "="))) throw new AppError($"قيمة غير صحيحة: {s.Label}");
                // A value for everyone replaces what was sent to one tablet before it.
                if (device == "") db.Run("DELETE FROM dist_settings WHERE key = ?", key);
                db.Run("INSERT OR REPLACE INTO dist_settings VALUES (?,?,?,?)", device, key, Js.Stringify(value), stamp++);
            }
            if (q["general"] is Row g)
            {
                db.Set("dist_statement", g.True("statement") ? "1" : "0"); db.Set("dist_days", Str(Range(g["days"], "أيام المستندات", 7, 400))); db.Set("dist_statement_days", Str(Range(g["statementDays"], "أيام كشف الحساب", 30, 2000)));
                foreach (var (from, to) in new[] { ("givenId", "dist_discount_given"), ("takenId", "dist_discount_taken") }) if (g.B(from)) db.Set(to, Str(Ledger.Postable(db, Int(g[from], "الحساب", 1), "حساب الحسم")));
            }
            db.Log(u, "إعدادات التوزيع"); return Ledger.OK;
        });
    }
    static long Range(object? v, string name, long min, long max) => Num(v) is long n && n >= min && n <= max ? n : throw new AppError($"{name}: بين {min} و{max}");

    // ---------- routes ----------

    static readonly string[][] WEEK = [["الاحد"], ["الاثنين", "الاتنين"], ["الثلاثاء", "الثلاثا", "التلاتا"], ["الاربعاء", "الاربعا"], ["الخميس"], ["الجمعه", "الجمعة"], ["السبت"]];
    static int DayIn(string name) { var words = Fold(name).Split(' ', StringSplitOptions.RemoveEmptyEntries); return Array.FindIndex(WEEK, w => w.Any(x => words.Contains(Fold(x)))); }
    static object? PlanList(Db db, User u, Row q)
    {
        Office(u);
        return db.All("""
            SELECT u.id, u.name, u.username, p.id AS plan_id, (SELECT COUNT(DISTINCT account_id) FROM dist_route WHERE plan_id = p.id) AS customers, (SELECT group_concat(day, ',') FROM (SELECT DISTINCT day FROM dist_route WHERE plan_id = p.id ORDER BY day)) AS days,
              (SELECT group_concat(COALESCE(a.name, g.name), '، ') FROM dist_links l LEFT JOIN agents a ON a.id = l.agent_id LEFT JOIN party_groups g ON g.id = l.group_id WHERE l.plan_id = p.id AND l.account_id IS NULL) AS sees
            FROM users u LEFT JOIN dist_plans p ON p.user_id = u.id WHERE u.active = 1 ORDER BY p.id IS NULL, u.name
            """);
    }
    static object? Plan(Db db, User u, Row q)
    {
        Office(u); var user = Int(Num(q["user"]), "المستخدم", 1); var plan = db.Val("SELECT id FROM dist_plans WHERE user_id = ?", user) as long?; const string NAME = "SELECT x.*, a.name, g.name AS group_name FROM {0} x JOIN accounts a ON a.id = x.account_id JOIN parties p ON p.account_id = a.id LEFT JOIN party_groups g ON g.id = p.group_id WHERE x.plan_id = ? ORDER BY {1}";
        return new Row
        {
            ["agents"] = db.All("SELECT agent_id AS id FROM dist_links WHERE plan_id = ? AND agent_id IS NOT NULL", plan).Select(r => r["id"]).ToList(), ["groups"] = db.All("SELECT group_id AS id FROM dist_links WHERE plan_id = ? AND group_id IS NOT NULL", plan).Select(r => r["id"]).ToList(),
            ["accounts"] = db.All("SELECT a.id, a.name FROM dist_links l JOIN accounts a ON a.id = l.account_id WHERE l.plan_id = ? ORDER BY a.name", plan), ["route"] = db.All(string.Format(NAME, "dist_route", "x.day, x.pos"), plan), ["dated"] = db.All(string.Format(NAME, "dist_dated", "x.date, x.id"), plan),
        };
    }
    static object? SavePlan(Db db, User u, Row q)
    {
        Office(u); var user = Int(Num(q["user"]), "المستخدم", 1); var who = db.Val("SELECT name FROM users WHERE id = ?", user) as string ?? throw new AppError("المستخدم غير موجود", 404);
        List<long> Ids(Row from, string key) => from.A(key).Select(x => Int(x, "الاختيار", 1)).Distinct().ToList();
        return db.Tx(() =>
        {
            var plan = db.Val("SELECT id FROM dist_plans WHERE user_id = ?", user) as long? ?? db.Insert("INSERT INTO dist_plans (user_id) VALUES (?)", user);
            foreach (var t in new[] { "dist_links", "dist_route", "dist_dated" }) db.Run($"DELETE FROM {t} WHERE plan_id = ?", plan);
            foreach (var (key, column) in new[] { ("agents", "agent_id"), ("groups", "group_id"), ("accounts", "account_id") }) foreach (var id in Ids(q, key)) db.Run($"INSERT INTO dist_links (plan_id, {column}) VALUES (?,?)", plan, id);
            var route = q["route"] as Row ?? []; for (var day = 0; day < 7; day++) { var pos = 0L; foreach (var a in Ids(route, Str(day))) db.Run("INSERT INTO dist_route VALUES (?,?,?,?)", plan, (long)day, ++pos, a); }
            foreach (var v in q.A("dated").OfType<Row>()) db.Run("INSERT OR REPLACE INTO dist_dated (plan_id, date, account_id, note) VALUES (?,?,?,?)", plan, Day(v["date"]), Int(v["accountId"], "العميل", 1), Text(v["note"], "ملاحظة", false, 200));
            db.Log(u, "خط سير مندوب", who); return Ledger.OK;
        });
    }
    /// <summary>The week read from the names of the lines, such as «أحمد الاحد وسط البلد».</summary>
    static object? Suggest(Db db, User u, Row q)
    {
        Office(u); var agents = q.S("agents").Split(',').Select(Num).OfType<long>().ToHashSet(); var groups = q.S("groups").Split(',').Select(Num).OfType<long>().ToHashSet();
        return db.All("SELECT p.account_id, a.name, g.id AS group_id, g.name AS group_name, p.agent_id FROM parties p JOIN accounts a ON a.id = p.account_id JOIN party_groups g ON g.id = p.group_id WHERE a.active = 1 AND p.kind = 'customer' ORDER BY g.name, a.name")
            .Where(r => (r.N("agent_id") is { } a && agents.Contains(a)) || groups.Contains(r.L("group_id"))).Select(r => r.With(new Row { ["day"] = (long)DayIn(r.S("group_name")) })).Where(r => r.L("day") >= 0).ToList();
    }

    // ---------- visits ----------

    static (long From, long To) Span(Row q)
    {
        static long At(string day, int add) => new DateTimeOffset(DateTime.Parse(day).AddDays(add)).ToUnixTimeMilliseconds();
        return (At(Day(q["from"]), 0), At(Day(q["to"]), 1));
    }
    static readonly Dictionary<string, string> WHY = new() { ["not_scanned"] = "لم يمسح ملصق العميل", ["bad_code"] = "الملصق غير صحيح", ["mocked"] = "موقع وهمي", ["far"] = "بعيد عن موقع العميل", ["no_location"] = "بلا موقع", ["weak_fix"] = "الموقع غير دقيق", ["no_place"] = "موقع العميل غير معروف بعد", ["clock"] = "ساعة الجهاز غير مضبوطة" };
    static object? VisitReport(Db db, User u, Row q)
    {
        u.Need("reports"); var (from, to) = Span(q);
        var rows = db.All("""
            SELECT v.*, COALESCE(a.name, v.customer) AS name, u.name AS user, COALESCE(NULLIF(d.label, ''), d.name) AS device FROM dist_visits v LEFT JOIN accounts a ON a.id = v.account_id LEFT JOIN users u ON u.id = v.user_id LEFT JOIN dist_devices d ON d.id = v.device_id
            WHERE v.started >= ? AND v.started < ? AND (?3 IS NULL OR v.user_id = ?3) ORDER BY v.started DESC LIMIT 3000
            """.Replace("v.started >= ? AND v.started < ?", "v.started >= ?1 AND v.started < ?2"), from, to, q.B("user") ? Int(Num(q["user"]), "المستخدم", 1) : null);
        var places = db.All("SELECT * FROM dist_places").ToDictionary(p => p.L("account_id"));
        return rows.Select(v =>
        {
            var (verdict, distance, problems) = Judge(v, v.N("account_id") is { } a ? places.GetValueOrDefault(a) : null);
            return new Row { ["uid"] = v["uid"], ["accountId"] = v["account_id"], ["name"] = v["name"], ["user"] = v["user"] ?? "", ["device"] = v["device"] ?? "", ["at"] = v["started"], ["method"] = v["method"], ["verdict"] = verdict, ["distance"] = distance, ["why"] = problems.Select(p => WHY[p]).ToList(), ["lat"] = v["lat"], ["lng"] = v["lng"] };
        }).ToList();
    }
    /// <summary>The office says that a visit's location is the customer's, or forgets the one it has.</summary>
    static object? Place(Db db, User u, Row q)
    {
        Office(u);
        if (q.B("forget")) db.Run("DELETE FROM dist_places WHERE account_id = ?", Int(Num(q["forget"]), "العميل", 1));
        else
        {
            var v = db.Get("SELECT * FROM dist_visits WHERE uid = ? AND lat IS NOT NULL AND account_id IS NOT NULL", q.S("visit")) ?? throw new AppError("لا يوجد موقع في هذه الزيارة");
            db.Run("INSERT OR REPLACE INTO dist_places VALUES (?,?,?,?,?,1,?)", v["account_id"], v["lat"], v["lng"], v["accuracy"], v["uid"], Now());
        }
        return Ledger.OK;
    }
    static object? Stickers(Db db, User u, Row q)
    {
        Office(u); var group = q.B("group") ? Int(Num(q["group"]), "الخط", 1) : (long?)null; var one = q.B("account") ? Int(Num(q["account"]), "العميل", 1) : (long?)null; if (group == null && one == null) throw new AppError("اختر خطًا أو عميلًا");
        return db.All("SELECT a.id, a.name, a.code FROM parties p JOIN accounts a ON a.id = p.account_id WHERE a.active = 1 AND p.kind = 'customer' AND (?1 IS NULL OR p.group_id = ?1) AND (?2 IS NULL OR a.id = ?2) ORDER BY a.name LIMIT 500", group, one).Select(r => r.With(new Row { ["text"] = Sticker(db, r.L("id")) })).ToList();
    }

    // ---------- what arrived ----------

    static object? Arrived(Db db, User u, Row q)
    {
        u.Need("reports"); var (from, to) = Span(q);
        return db.All($"""
            SELECT x.client_key AS key, x.kind, x.ref, x.status, x.note, x.title, x.total, x.at, x.tries, x.seen, u.name AS user, COALESCE(NULLIF(d.label, ''), d.name) AS device FROM dist_docs x LEFT JOIN users u ON u.id = x.user_id LEFT JOIN dist_devices d ON d.id = x.device_id
            WHERE ((x.at >= ?1 AND x.at < ?2) OR (x.status = 'refused' AND x.seen = 0)) {q.S("only") switch { "refused" => "AND x.status = 'refused'", "notes" => "AND x.note <> '' AND x.seen = 0", _ => "" }} ORDER BY x.at DESC LIMIT 2000
            """, from, to).Select(r => r.With(new Row { ["ref"] = r.N("ref") is { } id && id > ORDER ? id - ORDER : r["ref"], ["order"] = r.N("ref") > ORDER })).ToList();
    }
    static object? Seen(Db db, User u, Row q) { u.Need("reports"); if (q.True("all")) db.Run("UPDATE dist_docs SET seen = 1 WHERE seen = 0"); else db.Run("UPDATE dist_docs SET seen = 1 WHERE client_key = ?", q.S("key")); return Ledger.OK; }

    static bool added;
    /// <summary>Gives the screens their addresses, once.</summary>
    public static void AddOffice()
    {
        if (added) return; added = true;
        void Get(string p, Api.Handler h) => Api.Add("GET", p, h); void Post(string p, Api.Handler h) => Api.Add("POST", p, h);
        Get("dist", Overview); Post("dist/open", Open); Post("dist/device", SaveDevice); Get("dist/settings", Settings); Post("dist/settings", SaveSettings);
        Post("dist/code", (db, u, _) => { Office(u); NewCode(); return Overview(db, u, []); });
        Post("dist/accept", (db, u, q) =>
        {
            Office(u); var name = Waiting().FirstOrDefault(w => w.S("code") == q.S("code"))?.S("name"); Accept(q.S("code"), q.True("yes")); db.Log(u, q.True("yes") ? "قبول ربط جهاز" : "رفض ربط جهاز", name ?? ""); return Ledger.OK;
        });
        Get("dist/plans", PlanList); Get("dist/plan", Plan); Post("dist/plan", SavePlan); Get("dist/suggest", Suggest);
        Get("dist/visits", VisitReport); Post("dist/place", Place); Get("dist/stickers", Stickers); Get("dist/docs", Arrived); Post("dist/seen", Seen);
        Get("dist/alerts", (db, u, _) => { u.Need("reports"); return new Row { ["count"] = db.Num("SELECT COUNT(*) FROM dist_docs WHERE seen = 0 AND note <> ''"), ["waiting"] = (long)Waiting().Count }; });
    }
}
