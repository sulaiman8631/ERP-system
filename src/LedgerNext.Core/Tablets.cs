using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;

namespace LedgerNext;

/// <summary>Who is asking from a tablet: the device, and the user once signed in.</summary>
public record Caller(Row Device, User User, bool Signed)
{
    public string DeviceId => Device.S("id");
    public string DeviceName => Device.S("label") is { Length: > 0 } l ? l : Device.S("name");
}

/// <summary>A refusal the app tells apart by its code.</summary>
public class TabletError(string message, int status, string code) : AppError(message, status) { public string Code => code; }

/// <summary>Pairing, signing in and what each tablet may see.</summary>
public static partial class Tablets
{
    public const string SERVICE = "crystal-dist", ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
    public const long ORDER = 1_000_000_000, OLD = 2_000_000_000, CASH_CUSTOMER = 900_000_001, MINUTE = 60_000, DAY = 86_400_000;

    // ---------- the pairing code: exists only while the office is adding a tablet ----------

    static readonly object gate = new(); static string? code; static long until; static int wrong;
    public static (string Code, long Until) NewCode()
    {
        lock (gate) { code = new string(RandomNumberGenerator.GetItems<char>(ALPHABET, 6)); until = Now() + 10 * MINUTE; wrong = 0; return (code, until); }
    }
    public static (string? Code, long Until) CurrentCode() { lock (gate) return code != null && Now() < until ? (code, until) : (null, 0); }
    static void UseCode(string given)
    {
        given = new string(given.Where(char.IsAsciiLetterOrDigit).Select(char.ToUpperInvariant).ToArray());
        lock (gate)
        {
            if (code == null || Now() >= until) { code = null; throw new TabletError("انتهت صلاحية رمز الاقتران. اطلب رمزًا جديدًا من المكتب", 400, "pairing_code_expired"); }
            if (CryptographicOperations.FixedTimeEquals(Encoding.ASCII.GetBytes(given), Encoding.ASCII.GetBytes(code))) { code = null; return; }
            if (++wrong < 5) throw new TabletError("رمز الاقتران غير صحيح", 400, "invalid_pairing_code");
            code = null; throw new TabletError("محاولات كثيرة. اطلب رمزًا جديدًا من المكتب", 429, "pairing_locked");
        }
    }

    // ---------- pairing without a code: the tablet asks, the office accepts ----------

    public class Asking { public required string Name, Platform, Address; public long At; public bool Accepted; }
    static readonly Dictionary<string, Asking> asking = [];
    public static List<Row> Waiting() { lock (gate) return asking.Where(a => !a.Value.Accepted && Now() - a.Value.At < 2 * MINUTE).Select(a => new Row { ["code"] = a.Key, ["name"] = a.Value.Name, ["platform"] = a.Value.Platform, ["address"] = a.Value.Address, ["at"] = a.Value.At }).ToList(); }
    public static void Accept(string own, bool yes) { lock (gate) { if (!asking.TryGetValue(own, out var a)) throw new AppError("لم يعد هذا الجهاز يطلب الربط"); if (yes) { a.Accepted = true; a.At = Now(); } else asking.Remove(own); } }
    /// <summary>True once the office accepted. The tablet keeps asking until then.</summary>
    static bool Accepted(string own, string name, string platform, string address)
    {
        if (own.Length < 16) throw new TabletError("امسح رمز QR من المكتب أو اكتب رمز الاقتران", 400, "invalid_pairing_code");
        lock (gate)
        {
            foreach (var old in asking.Where(a => Now() - a.Value.At > 10 * MINUTE).Select(a => a.Key).ToList()) asking.Remove(old);
            if (asking.TryGetValue(own, out var a)) { if (a.Accepted) { asking.Remove(own); return true; } a.At = Now(); a.Name = name; }
            else if (asking.Count >= 50) throw new TabletError("طلبات ربط كثيرة. استعمل رمز QR", 429, "pairing_locked");
            else asking[own] = new() { Name = name, Platform = platform, Address = address, At = Now() };
            return false;
        }
    }
    static string Clean(object? v, int max) => v is string s ? new string(s.Trim().Where(c => !char.IsControl(c)).Take(max).ToArray()) : "";
    public static Row Pair(Db db, Row input, string address)
    {
        string name = Clean(input["deviceName"], 60), own = Clean(input["deviceCode"], 80), key = Auth.NewToken(); if (name == "") name = "جهاز مندوب";
        if (input.S("code").Trim() != "") UseCode(input.S("code"));
        else if (!Accepted(own, name, Clean(input["platform"], 60), address)) throw new TabletError("بانتظار موافقة المكتب على ربط هذا الجهاز", 403, "pairing_pending");
        return db.Tx(() =>
        {
            // The same tablet paired again keeps what the office chose for it.
            var id = own == "" ? null : db.Val("SELECT id FROM dist_devices WHERE code = ?", own) as string;
            if (id != null) { db.Run("UPDATE dist_devices SET key = ?, name = ?, platform = ?, active = 1, paired_at = ?, address = ? WHERE id = ?", Auth.Sha(key), name, Clean(input["platform"], 60), Now(), address, id); db.Run("DELETE FROM dist_tokens WHERE device_id = ?", id); }
            else db.Run("INSERT INTO dist_devices (id, key, name, platform, code, paired_at, address) VALUES (?,?,?,?,?,?,?)", id = Guid.NewGuid().ToString("N"), Auth.Sha(key), name, Clean(input["platform"], 60), own == "" ? null : own, Now(), address);
            Auth.Log(db, null, "جهاز", "اقتران جهاز مندوب", name);
            return new Row { ["deviceId"] = id, ["deviceKey"] = key, ["deviceName"] = name, ["licenseKey"] = null };
        });
    }
    /// <summary>The tablet these headers belong to, or null.</summary>
    public static Row? Device(Db db, string? id, string? key, string address)
    {
        if (string.IsNullOrEmpty(id) || string.IsNullOrEmpty(key) || db.Get("SELECT * FROM dist_devices WHERE id = ?", id) is not { } d) return null;
        if (!CryptographicOperations.FixedTimeEquals(Encoding.ASCII.GetBytes(Auth.Sha(key)), Encoding.ASCII.GetBytes(d.S("key")))) return null;
        if (!d.B("active")) throw new TabletError("أوقف المكتب هذا الجهاز", 403, "device_revoked");
        if (Now() - d.L("seen_at") > MINUTE || d.S("address") != address) db.Run("UPDATE dist_devices SET seen_at = ?, address = ? WHERE id = ?", Now(), address, id);
        return d;
    }

    // ---------- signing in ----------

    static bool Allowed(Row device, string username) => Js.Parse(device.S("users")) is not List<object?> { Count: > 0 } l || l.Contains(username);
    static Row Token(Db db, Row device, long? user)
    {
        string token = Auth.NewToken(); var expires = Now() + 7 * DAY;
        db.Run("DELETE FROM dist_tokens WHERE expires < ?", Now());
        db.Run("INSERT INTO dist_tokens VALUES (?,?,?,?)", Auth.Sha(token), device["id"], user, expires);
        return new Row { ["accessToken"] = token, ["expiresAtUtc"] = Iso(DateTimeOffset.FromUnixTimeMilliseconds(expires).UtcDateTime), ["tokenType"] = "Bearer", ["database"] = DatabaseOf(db), ["databaseTitle"] = db.Setting("company") };
    }
    /// <summary>This company's own name, so a tablet linked to another company never mixes the two.</summary>
    public static string DatabaseOf(Db db)
    {
        lock (db.Gate)
        {
            var name = db.Setting("dist_database");
            if (name == "") db.Set("dist_database", name = "ledger_" + Convert.ToHexString(RandomNumberGenerator.GetBytes(6)).ToLowerInvariant());
            return name;
        }
    }
    static void Known(Db db, Row input) { if (input.S("database").Trim() != DatabaseOf(db)) throw new AppError("ملف الشركة المختار غير متاح"); }
    /// <summary>Checking the password is slow, so this takes the database's gate only where it needs it.</summary>
    public static Row Login(Db db, Row device, Row input, string address)
    {
        Known(db, input);
        if (!Allowed(device, input.S("username").Trim().ToLowerInvariant())) throw new TabletError("هذا المستخدم غير مخصص لهذا الجهاز. اطلب ذلك من المكتب", 403, "user_not_assigned");
        var id = Auth.Check(db, new Row { ["username"] = input["username"], ["password"] = input["password"] }, address);
        lock (db.Gate)
        {
            var u = Auth.UserById(db, id)!;
            db.Run("UPDATE dist_devices SET last_user = ? WHERE id = ?", u.Name, device["id"]);
            return Token(db, device, id).With(new Row { ["userId"] = id, ["loginName"] = u.Username, ["fullName"] = u.Name });
        }
    }
    /// <summary>The names a salesperson picks from, so only the password is typed.</summary>
    public static List<Row> UsersOf(Db db, Row device) => db.All("SELECT username AS loginName, name AS fullName FROM users WHERE active = 1 ORDER BY name").Where(u => Allowed(device, u.S("loginName"))).ToList();
    /// <summary>Reading before anyone signs in: the lists only, without costs.</summary>
    public static Row Before(Db db, Row device, Row input) { Known(db, input); return Token(db, device, null); }
    public static Caller? Who(Db db, Row device, string token)
    {
        var t = token == "" ? null : db.Get("SELECT user_id FROM dist_tokens WHERE token = ? AND device_id = ? AND expires > ?", Auth.Sha(token), device["id"], Now());
        if (t == null) return null;
        if (t.N("user_id") is not { } id) return new(device, new User { Username = "tablet", Name = "جهاز", Perms = ["balance", "quantity", "view_sale", "view_sale_return", "view_order"], WarehouseId = null }, false);
        return Auth.UserById(db, id) is { } u && Allowed(device, u.Username) ? new(device, u, true) : null;
    }

    // ---------- what a tablet may do ----------

    static readonly (long Id, int Const, string Kind, string Name, string Latin, string Perm)[] OTHER =
    [
        (9001, 201, "sale_order", "طلبية بيع", "Sales order", "order"), (9002, 211, "quote", "عرض سعر", "Quotation", "order"), (9003, 202, "purchase_order", "طلبية شراء", "Purchase order", "purchase"), (9004, 108, "transfer", "مناقلة بين المستودعات", "Store transfer", "stock"),
    ];
    static readonly Dictionary<string, (int Const, string Wire)> CONST = new() { ["sale"] = (102, "invoice"), ["sale_return"] = (104, "return"), ["purchase"] = (105, "purchase"), ["purchase_return"] = (107, "purchase_return") };
    /// <summary>A list chosen by the office: null allows everything.</summary>
    static bool Picked(Row device, string column, long id) => device[column] is not string s || (Js.Parse(s) as List<object?> ?? []).Contains(id);

    public static bool SeesStatement(Db db, User u) => u.Can("reports") || (u.Can("balance") && db.Setting("dist_statement") != "0");
    public static Row Permissions(Db db, Caller c)
    {
        var u = c.User; var types = Types.For(db, u).Where(t => t.B("active")).ToList(); var kinds = types.ToLookup(t => t.S("kind"), t => t.L("id"));
        List<string> Ids(string prefix) => types.Where(t => u.Can(prefix + t.S("kind"))).Select(t => t.L("id")).Concat(OTHER.Where(o => prefix != "void_" && u.Can(prefix == "" || o.Kind == "transfer" ? o.Perm : $"view_{o.Perm}")).Select(o => o.Id)).Select(Str).ToList();
        List<string> Vouchers(string prefix) => new[] { ("receipt", 1L), ("payment", 2L) }.Where(v => u.Can(prefix + v.Item1) && (prefix != "" || Picked(c.Device, "vouchers", v.Item2))).Select(v => Str(v.Item2)).ToList();
        return new Row
        {
            ["isAdmin"] = false, // the lists below say everything, also for the administrator
            ["canViewCustomers"] = true, ["canCreateCustomer"] = u.Can("parties"), ["canEditCustomer"] = u.Can("parties"), ["canViewItems"] = true, ["canCreateItem"] = false, ["canEditItem"] = false, ["canDeleteItem"] = false,
            ["canViewStatement"] = SeesStatement(db, u), ["invoiceTypeIds"] = Ids("").Where(id => Picked(c.Device, "types", long.Parse(id))).ToList(), ["deletableInvoiceTypeIds"] = Ids("void_"), ["editableInvoiceTypeIds"] = new List<string>(), ["viewableInvoiceTypeIds"] = Ids("view_"),
            ["voucherTypeIds"] = Vouchers(""), ["viewableVoucherTypeIds"] = Vouchers("view_"), ["editableVoucherTypeIds"] = new List<string>(), ["deletableVoucherTypeIds"] = Vouchers("void_"), ["viewableChequeBookIds"] = u.Can("cheque") || u.Can("reports") ? ["21", "22"] : new List<string>(),
            ["canViewDailyReport"] = u.Can("stock_reports"), ["canViewProfit"] = u.Can("cost"), ["canViewItemMovement"] = u.Can("stock_reports"), ["canChangePrice"] = u.Can("price"), ["canChangeDocumentDate"] = u.Can("back_date"),
        };
    }
    /// <summary>The warehouse a tablet's documents of a type move: the type's if it is fixed there, the user's, the tablet's, then the defaults.</summary>
    public static long WarehouseOf(Db db, Caller c, Row? type = null) =>
        type is { } t && t.B("fixWarehouse") && t.N("warehouseId") is { } fixedTo ? fixedTo : c.User.WarehouseId ?? c.Device.N("warehouse_id") ?? type?.N("warehouseId") ?? db.Num("SELECT MIN(id) FROM warehouses");

    // ---------- the plan of a salesperson: customers, weekly route, dated visits ----------

    public static long? PlanOf(Db db, Caller c) => (c.Signed ? db.Val("SELECT id FROM dist_plans WHERE user_id = ?", c.User.Id) as long? : null) ?? db.Val("SELECT id FROM dist_plans WHERE device_id = ?", c.DeviceId) as long?;
    /// <summary>A condition on parties p: the customers this caller works with.</summary>
    public static string Sees(Db db, Caller c)
    {
        var links = PlanOf(db, c) is { } plan ? db.All("SELECT agent_id, group_id, account_id FROM dist_links WHERE plan_id = ?", plan) : [];
        if (links.Count == 0) return "1 = 1";
        string In(string column, string key) => string.Join(",", links.Select(l => l.N(key)).OfType<long>().Select(Str)) is { Length: > 0 } ids ? $"p.{column} IN ({ids})" : "0";
        return $"({In("agent_id", "agent_id")} OR {In("group_id", "group_id")} OR {In("account_id", "account_id")})";
    }
    /// <summary>The plan written out day by day. A dated visit takes the place of the same customer's weekly one.</summary>
    public static Row Visits(Db db, Caller c, long days)
    {
        days = Math.Clamp(days, 1, 62);
        var today = DateOnly.FromDateTime(DateTime.Now); var visits = new List<Row>();
        if (PlanOf(db, c) is { } plan)
        {
            var route = db.All("SELECT day, account_id FROM dist_route WHERE plan_id = ? ORDER BY day, pos", plan).ToLookup(r => r.L("day"), r => r.L("account_id"));
            var dated = db.All("SELECT date, account_id, note FROM dist_dated WHERE plan_id = ? ORDER BY date, id", plan).ToLookup(r => r.S("date"));
            for (var i = 0; i < days; i++)
            {
                var date = today.AddDays(i); string day = date.ToString("yyyy-MM-dd"); var own = dated[day].ToList(); var moved = own.Select(d => d.L("account_id")).ToHashSet(); var order = 0L;
                foreach (var d in own) visits.Add(new Row { ["day"] = day, ["customerId"] = Str(d.L("account_id")), ["order"] = ++order, ["note"] = d.S("note") == "" ? null : d["note"], ["source"] = "dated" });
                foreach (var a in route[(long)date.DayOfWeek].Where(a => !moved.Contains(a))) visits.Add(new Row { ["day"] = day, ["customerId"] = Str(a), ["order"] = ++order, ["note"] = null, ["source"] = "route" });
            }
        }
        return new Row { ["from"] = today.ToString("yyyy-MM-dd"), ["days"] = days, ["visits"] = visits };
    }

    // ---------- settings pushed to tablets ----------

    static Dictionary<string, (string Value, long Stamp)> PushedTo(Db db, string device)
    {
        var all = new Dictionary<string, (string, long)>();
        foreach (var r in db.All("SELECT key, value, stamp FROM dist_settings WHERE device_id IN ('', ?) ORDER BY stamp", device)) all[r.S("key")] = (r.S("value"), r.L("stamp"));
        return all;
    }
    public static Row Policy(Db db, Row device) => new()
    {
        ["passwordManaged"] = false, ["password"] = null, ["settings"] = new Row(), ["version"] = "", ["licenseKey"] = null,
        ["pushed"] = new Row(PushedTo(db, device.S("id")).ToDictionary(x => x.Key, x => (object?)new Row { ["value"] = Js.Parse(x.Value.Value), ["stamp"] = x.Value.Stamp })),
    };
    /// <summary>The tablet tells what it has now, so the office sees which values arrived.</summary>
    public static Row Report(Db db, Row device, Row input)
    {
        static Row Small(object? v) => v is Row { Count: <= 64 } r ? new(r.Where(x => x.Key.Length <= 40 && Js.Stringify(x.Value).Length <= 8000).ToDictionary()) : [];
        var values = Small(input["values"]); if (values.Has("settingsPassword")) values["settingsPassword"] = values.True("settingsPassword");
        // Values that belong to a user are missing before sign-in; the last known ones stay.
        db.Run("UPDATE dist_devices SET reported = ?, applied = ? WHERE id = ?", Js.Stringify(Js.ParseRow(device.S("reported")).With(values)), Js.Stringify(Small(input["applied"])), device["id"]);
        return new Row { ["ok"] = true };
    }
    public static Row Profile(Db db, Row device, Row input)
    {
        var p = Js.ParseRow(device.S("profile")); foreach (var (k, v) in input.Take(20)) if (k is not ("licenseKey" or "deviceName") && k.Length <= 40 && v is string or long or bool) p[k] = v is string s ? Clean(s, 120) : v;
        db.Run("UPDATE dist_devices SET profile = ?, name = CASE WHEN ?2 = '' THEN name ELSE ?2 END WHERE id = ?3", Js.Stringify(p), Clean(input["deviceName"], 60), device["id"]);
        return new Row { ["ok"] = true };
    }

    // ---------- visits ----------

    static byte[] StickerKey(Db db)
    {
        if (db.Setting("dist_sticker_key") == "") db.Set("dist_sticker_key", Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)));
        return Convert.FromBase64String(db.Setting("dist_sticker_key"));
    }
    /// <summary>The text of a customer's QR sticker. The signature is what stops anyone from printing their own.</summary>
    public static string Sticker(Db db, long customer)
    {
        var mac = HMACSHA256.HashData(StickerKey(db), Encoding.UTF8.GetBytes($"{DatabaseOf(db)}\n{customer}")); ulong bits = 0; for (var i = 0; i < 5; i++) bits = bits << 8 | mac[i];
        var sign = new char[8]; for (var i = 7; i >= 0; i--, bits >>= 5) sign[i] = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"[(int)(bits & 31)];
        return $"CDV1:{DatabaseOf(db)}:{customer}:{new string(sign)}";
    }
    static long? Time(object? v) => v is string s && DateTimeOffset.TryParse(s, System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.AssumeUniversal, out var t) ? t.ToUnixTimeMilliseconds() : null;
    static double? Real(object? v) => v switch { long l => l, double d when double.IsFinite(d) => d, _ => null };
    public static Row SaveVisits(Db db, Caller c, Row input)
    {
        var list = input.A("visits").OfType<Row>().ToList(); if (list.Count > 500) throw new AppError("أكثر من 500 زيارة في دفعة واحدة");
        var now = Now(); var skew = Time(input["sentAt"]) is { } sent ? now - sent : 0; List<string> accepted = [], rejected = [];
        return db.Tx(() =>
        {
            foreach (var v in list)
            {
                var uid = v.S("uid");
                if (uid.Length is < 8 or > 64 || !uid.All(x => char.IsAsciiLetterOrDigit(x) || x == '-') || Time(v["startedAt"]) is not { } started || v.S("customerId") is not { Length: > 0 and <= 40 } customer) { if (uid != "") rejected.Add(uid[..Math.Min(uid.Length, 64)]); continue; }
                long? id = long.TryParse(customer, out var n) && db.Any("SELECT 1 FROM parties WHERE account_id = ?", n) ? n : null;
                var spot = v["location"] as Row; double? lat = Real(spot?["latitude"]), lng = Real(spot?["longitude"]); var located = lat is >= -90 and <= 90 && lng is >= -180 and <= 180 && (lat != 0 || lng != 0);
                var method = v.S("method") is "qr" or "plan" ? v.S("method") : "list"; var good = method == "qr" && id != null && v.S("qrCode").Trim() == Sticker(db, id.Value); var accuracy = Math.Max(0, Real(spot?["accuracy"]) ?? 0); var mocked = spot?.True("mocked") == true;
                var added = db.Run("INSERT OR IGNORE INTO dist_visits VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", uid, id, Clean(v["customerName"], 200), c.User.Id, c.DeviceId, started, now, method, good, located ? "ok" : v.S("locationStatus") is "denied" or "off" ? v.S("locationStatus") : "unavailable", located ? lat : null, located ? lng : null, located ? accuracy : null, mocked, skew);
                // The first good scan with an accurate location tells where the customer is.
                if (added > 0 && good && located && !mocked && accuracy <= 100) db.Run("INSERT OR IGNORE INTO dist_places VALUES (?,?,?,?,?,0,?)", id, lat, lng, accuracy, uid, now);
                accepted.Add(uid);
            }
            return new Row { ["accepted"] = accepted, ["rejected"] = rejected };
        });
    }
    static double Meters(double lat1, double lng1, double lat2, double lng2)
    {
        static double R(double d) => d * Math.PI / 180;
        var a = Math.Pow(Math.Sin(R(lat2 - lat1) / 2), 2) + Math.Cos(R(lat1)) * Math.Cos(R(lat2)) * Math.Pow(Math.Sin(R(lng2 - lng1) / 2), 2);
        return 2 * 6_371_008.8 * Math.Asin(Math.Min(1, Math.Sqrt(a)));
    }
    /// <summary>How far a visit can be believed, and why.</summary>
    static (string Verdict, long? Distance, List<string> Problems) Judge(Row v, Row? place)
    {
        List<string> against = [], missing = []; long? distance = null;
        if (v.S("method") != "qr") against.Add("not_scanned"); else if (!v.B("code_ok")) against.Add("bad_code");
        if (v["lat"] is not double lat) missing.Add("no_location");
        else if (v.B("mocked")) against.Add("mocked");
        else if (Real(v["accuracy"]) > 300) missing.Add("weak_fix");
        else if (place == null) missing.Add("no_place");
        else
        {
            var m = Meters(lat, (double)v["lng"]!, (double)place["lat"]!, (double)place["lng"]!); distance = (long)Math.Round(m);
            if (place.S("visit") != v.S("uid") && m > 150 + (Real(v["accuracy"]) ?? 0) + (Real(place["accuracy"]) ?? 0)) against.Add("far");
        }
        if (Math.Abs(v.L("skew")) > 10 * MINUTE) missing.Add("clock");
        return (against.Count > 0 ? "unconfirmed" : missing.Count > 0 ? "partial" : "confirmed", distance, [.. against, .. missing]);
    }
}
