using System.Globalization;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace LedgerNext;

/// <summary>A problem the user can fix. The server reports these with the given HTTP status.</summary>
public class AppError(string message, int status = 400) : Exception(message) { public int Status => status; }

/// <summary>A database row or a JSON object. A missing key reads as null; use Has() to tell the two apart.</summary>
public class Row : Dictionary<string, object?>
{
    public Row() { }
    public Row(int room) : base(room) { }
    public Row(IDictionary<string, object?> from) : base(from) { }
    public new object? this[string k] { get => TryGetValue(k, out var v) ? v : null; set => base[k] = value; }
    public bool Has(string k) => ContainsKey(k);
    public long L(string k) => this[k] is long v ? v : 0;
    public long? N(string k) => this[k] as long?;
    public string S(string k) => this[k] as string ?? "";
    public bool B(string k) => Truthy(this[k]);
    public bool True(string k) => this[k] is true;
    public bool False(string k) => this[k] is false;
    public List<object?> A(string k) => this[k] as List<object?> ?? [];
    public Row With(string k, object? v) { this[k] = v; return this; }
    public Row With(Row? more) { if (more != null) foreach (var (k, v) in more) this[k] = v; return this; }
    /// <summary>Starts again without the keys, because a plain Remove would let the next key take the freed place in the order.</summary>
    public Row Without(params string[] keys) { var kept = this.Where(x => !keys.Contains(x.Key)).ToList(); Clear(); foreach (var (k, v) in kept) this[k] = v; return this; }
}

public static class U
{
    // Money, prices, quantities and unit factors are integers in thousandths (1.5 = 1500).
    // Exchange rates are integers in millionths. Nothing is stored as floating point.
    public const long LIMIT = 1_000_000_000_000, RATE = 1_000_000;

    /// <summary>a * b / d, rounded half away from zero, without floating point.</summary>
    public static long MulDiv(long a, long b, long d)
    {
        Int128 n = (Int128)a * b, abs = n < 0 ? -n : n, q = (abs * 2 + d) / (2 * (Int128)d);
        return checked((long)(n < 0 ? -q : q));
    }
    /// <summary>A line amount from quantity and price, rounded to two decimals.</summary>
    public static long AmountOf(long qty, long price) => MulDiv(qty, price, 10_000) * 10;

    public static bool Truthy(object? v) => v switch { null => false, bool b => b, long l => l != 0, int i => i != 0, double d => d != 0 && !double.IsNaN(d), string s => s != "", _ => true };
    public static long Int(object? v, string name, long min = 0, long max = LIMIT)
    {
        long n = v switch { long l => l, int i => i, _ => throw new AppError($"قيمة غير صحيحة: {name}") };
        return n < min || n > max ? throw new AppError($"قيمة غير صحيحة: {name}") : n;
    }
    /// <summary>A number that arrived as text in an address.</summary>
    public static object? Num(object? v) => v is not string s ? v : double.TryParse(s, NumberStyles.Float, CultureInfo.InvariantCulture, out var d) && d == Math.Floor(d) && Math.Abs(d) < 9e15 ? (object)(long)d : double.NaN;
    public static long? OptId(object? v, string name) => v is null or "" ? null : Int(v, name, 1);
    public static long? QueryId(object? v, string name) => Truthy(v) ? Int(Num(v), name, 1) : null;
    public static string Text(object? v, string name, bool required = true, int max = 255)
    {
        if ((v ?? "") is not string s || s.Length > max || (required && s.Trim() == "")) throw new AppError($"قيمة غير صحيحة: {name}");
        return s.Trim();
    }
    public static string Day(object? v, string name = "التاريخ")
    {
        var s = Text(v, name);
        return DateOnly.TryParseExact(s, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out _) ? s : throw new AppError($"قيمة غير صحيحة: {name}");
    }
    /// <summary>Today on this computer's calendar.</summary>
    public static string Today() => DateTime.Now.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
    public static long Now() => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
    public static string Iso(DateTime utc) => utc.ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture);
    public static long DaysBetween(string from, string to) => DateOnly.ParseExact(to, "yyyy-MM-dd").DayNumber - DateOnly.ParseExact(from, "yyyy-MM-dd").DayNumber;
    public static List<Row> Lst(object? v, string name) =>
        v is List<object?> { Count: > 0 and <= 1000 } l && l.All(x => x is Row) ? l.Cast<Row>().ToList() : throw new AppError($"لا توجد {name}");
    public static string OneOf(object? v, IEnumerable<string> all, string name) => v is string s && all.Contains(s) ? s : throw new AppError($"قيمة غير صحيحة: {name}");
    /// <summary>Folds Arabic spelling variants and digits so that a search finds all of them.</summary>
    public static string Fold(string s)
    {
        var b = new StringBuilder(s.Length);
        foreach (var c in s.ToLowerInvariant())
            if (c is (>= '\u064B' and <= '\u0652') or '\u0640') continue;
            else b.Append(c switch { 'أ' or 'إ' or 'آ' or 'ٱ' => 'ا', 'ة' => 'ه', 'ى' => 'ي', >= '٠' and <= '٩' => (char)('0' + c - '٠'), _ => c });
        return Regex.Replace(b.ToString(), @"\s+", " ").Trim();
    }
    /// <summary>The spelling part of Fold() in SQL, for columns kept as they were typed.</summary>
    public static string FoldSql(string expr) => new[] { ("أ", "ا"), ("إ", "ا"), ("آ", "ا"), ("ة", "ه"), ("ى", "ي") }.Aggregate($"lower({expr})", (s, x) => $"replace({s}, '{x.Item1}', '{x.Item2}')");
    public static string Like(string s) => "%" + Regex.Replace(s, @"[\\%_]", @"\$&") + "%";
    /// <summary>SQL LIKE patterns, one for each word typed.</summary>
    public static string[] Words(object? q) => Fold(Text(q, "البحث", false)).Split(' ', StringSplitOptions.RemoveEmptyEntries).Take(6).Select(Like).ToArray();
    /// <summary>The conditions that go with Words().</summary>
    public static string Match(string expr, string[] words) => string.Join(" ", words.Select(_ => $@"AND {expr} LIKE ? ESCAPE '\'"));
    /// <summary>Thousandths as people write them.</summary>
    public static string M(long v) => (v / 1000m).ToString("0.######", CultureInfo.InvariantCulture);
    public static string Str(long v) => v.ToString(CultureInfo.InvariantCulture);
    public static object?[] P(params object?[] v) => v;
    /// <summary>Joins single values and lists into one parameter list.</summary>
    public static object?[] Args(params object?[] v) => v.SelectMany(x => x is object?[] a ? a : [x]).ToArray();
    public static T Unique<T>(string name, Func<T> fn)
    {
        try { return fn(); } catch (DbError e) when (e.Message.Contains("UNIQUE constraint")) { throw new AppError($"{name}: القيمة مستعملة من قبل"); }
    }
}

/// <summary>JSON written exactly as JavaScript's JSON.stringify does, so fingerprints of requests stay the same in both programs.</summary>
public static class Js
{
    public static object? Parse(string s) { using var d = JsonDocument.Parse(s); return From(d.RootElement); }
    public static Row ParseRow(string s) => Parse(s) as Row ?? [];
    static object? From(JsonElement e)
    {
        switch (e.ValueKind)
        {
            case JsonValueKind.Object: var r = new Row(); foreach (var p in e.EnumerateObject()) r[p.Name] = From(p.Value); return r;
            case JsonValueKind.Array: return e.EnumerateArray().Select(From).ToList();
            case JsonValueKind.String: return e.GetString();
            case JsonValueKind.True: return true;
            case JsonValueKind.False: return false;
            case JsonValueKind.Number:
                if (e.TryGetInt64(out var l)) return l;
                var d = e.GetDouble(); return d == Math.Floor(d) && Math.Abs(d) < 9e15 ? (object)(long)d : d;
            default: return null;
        }
    }
    public static string Stringify(object? v) { var b = new StringBuilder(); Write(b, v); return b.ToString(); }
    static void Write(StringBuilder b, object? v)
    {
        switch (v)
        {
            case null: b.Append("null"); break;
            case string s: Quote(b, s); break;
            case bool t: b.Append(t ? "true" : "false"); break;
            case long or int: b.Append(Convert.ToInt64(v).ToString(CultureInfo.InvariantCulture)); break;
            case decimal m: b.Append(m.ToString("0.############", CultureInfo.InvariantCulture)); break;
            case double d: b.Append(double.IsFinite(d) ? d.ToString("R", CultureInfo.InvariantCulture) : "null"); break;
            case System.Collections.IDictionary o:
                b.Append('{'); var first = true;
                foreach (System.Collections.DictionaryEntry e in o) { if (!first) b.Append(','); first = false; Quote(b, e.Key.ToString()!); b.Append(':'); Write(b, e.Value); }
                b.Append('}'); break;
            case System.Collections.IEnumerable l:
                b.Append('['); var one = true;
                foreach (var x in l) { if (!one) b.Append(','); one = false; Write(b, x); }
                b.Append(']'); break;
            default: throw new InvalidOperationException($"No JSON for {v.GetType()}");
        }
    }
    static void Quote(StringBuilder b, string s)
    {
        b.Append('"');
        for (var i = 0; i < s.Length; i++)
        {
            var c = s[i];
            switch (c)
            {
                case '"': b.Append("\\\""); break;
                case '\\': b.Append("\\\\"); break;
                case '\n': b.Append("\\n"); break;
                case '\r': b.Append("\\r"); break;
                case '\t': b.Append("\\t"); break;
                case '\b': b.Append("\\b"); break;
                case '\f': b.Append("\\f"); break;
                default:
                    if (char.IsHighSurrogate(c) && i + 1 < s.Length && char.IsLowSurrogate(s[i + 1])) b.Append(c).Append(s[++i]);
                    else if (c < ' ' || char.IsSurrogate(c)) b.Append($"\\u{(int)c:x4}");
                    else b.Append(c);
                    break;
            }
        }
        b.Append('"');
    }
}
