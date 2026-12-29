using SQLitePCL;
using static SQLitePCL.raw;

namespace LedgerNext;

public class DbError(string message, int code) : Exception(message) { public int Code => code; }

/// <summary>
/// One SQLite connection. Parameters are given in order and may be written ? or ?1 in the SQL.
/// The connection is used by one caller at a time: hold Gate around everything that belongs together.
/// </summary>
public sealed class Db : IDisposable
{
    readonly sqlite3 h;
    readonly Dictionary<string, sqlite3_stmt> cache = [];
    public readonly object Gate = new();
    public string Path { get; }

    static Db() => Batteries_V2.Init();
    public Db(string path, bool readOnly = false)
    {
        Path = path;
        Check(sqlite3_open_v2(path, out h, readOnly ? SQLITE_OPEN_READONLY : SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE, null));
        sqlite3_busy_timeout(h, 5000);
    }
    void Check(int rc) { if (rc != SQLITE_OK && rc != SQLITE_ROW && rc != SQLITE_DONE) throw new DbError(h is null ? "cannot open the database" : sqlite3_errmsg(h).utf8_to_string(), rc); }

    public void Exec(string sql)
    {
        var rc = sqlite3_exec(h, sql, null, IntPtr.Zero, out var err);
        if (rc != SQLITE_OK) throw new DbError(err ?? sqlite3_errmsg(h).utf8_to_string(), rc);
    }
    sqlite3_stmt Bind(string sql, object?[] args)
    {
        if (!cache.TryGetValue(sql, out var s))
        {
            Check(sqlite3_prepare_v2(h, sql, out s));
            if (cache.Count > 500) { foreach (var x in cache.Values) x.Dispose(); cache.Clear(); }
            cache[sql] = s;
        }
        var n = sqlite3_bind_parameter_count(s);
        if (args.Length > n) throw new ArgumentException($"{args.Length} values for {n} parameters: {sql}");
        sqlite3_clear_bindings(s);
        for (var i = 0; i < args.Length; i++)
            Check(args[i] switch
            {
                null => sqlite3_bind_null(s, i + 1), string t => sqlite3_bind_text(s, i + 1, t), long l => sqlite3_bind_int64(s, i + 1, l), int l => sqlite3_bind_int64(s, i + 1, l),
                bool b => sqlite3_bind_int64(s, i + 1, b ? 1 : 0), double d => sqlite3_bind_double(s, i + 1, d), byte[] b => sqlite3_bind_blob(s, i + 1, b),
                _ => throw new ArgumentException($"Cannot store a {args[i]!.GetType()}"),
            });
        return s;
    }
    List<Row> Read(string sql, object?[] args, bool one)
    {
        var s = Bind(sql, args); var rows = new List<Row>();
        try
        {
            string[]? names = null;
            for (int rc; (rc = sqlite3_step(s)) != SQLITE_DONE;)
            {
                Check(rc);
                names ??= Enumerable.Range(0, sqlite3_column_count(s)).Select(i => sqlite3_column_name(s, i).utf8_to_string()).ToArray();
                var r = new Row(names.Length + 2);
                for (var i = 0; i < names.Length; i++)
                    r[names[i]] = sqlite3_column_type(s, i) switch
                    {
                        SQLITE_INTEGER => sqlite3_column_int64(s, i), SQLITE_FLOAT => sqlite3_column_double(s, i), SQLITE_TEXT => sqlite3_column_text(s, i).utf8_to_string(),
                        SQLITE_BLOB => sqlite3_column_blob(s, i).ToArray(), _ => null,
                    };
                rows.Add(r);
                if (one) break;
            }
        }
        finally { sqlite3_reset(s); }
        return rows;
    }
    public List<Row> All(string sql, params object?[] args) => Read(sql, args, false);
    public Row? Get(string sql, params object?[] args) => Read(sql, args, true).FirstOrDefault();
    /// <summary>The first column of the first row.</summary>
    public object? Val(string sql, params object?[] args) => Get(sql, args)?.Values.First();
    public long Num(string sql, params object?[] args) => Val(sql, args) is long v ? v : 0;
    public bool Any(string sql, params object?[] args) => Get(sql, args) != null;
    /// <summary>Runs a change and returns how many rows it touched.</summary>
    public int Run(string sql, params object?[] args)
    {
        var s = Bind(sql, args);
        try { Check(sqlite3_step(s)); return sqlite3_changes(h); } finally { sqlite3_reset(s); }
    }
    public long Insert(string sql, params object?[] args) { Run(sql, args); return sqlite3_last_insert_rowid(h); }

    int depth;
    /// <summary>Runs fn so that either everything it writes is saved or nothing is. Inside another Tx it undoes only its own part.</summary>
    public T Tx<T>(Func<T> fn)
    {
        var point = depth == 0 ? null : $"p{depth}";
        Exec(point == null ? "BEGIN IMMEDIATE" : $"SAVEPOINT {point}");
        depth++;
        try { var r = fn(); Exec(point == null ? "COMMIT" : $"RELEASE {point}"); return r; }
        catch { try { Exec(point == null ? "ROLLBACK" : $"ROLLBACK TO {point}; RELEASE {point}"); } catch (DbError) { } throw; }
        finally { depth--; }
    }
    public void Tx(Action fn) => Tx(() => { fn(); return 0; });
    public void Dispose() { foreach (var s in cache.Values) s.Dispose(); cache.Clear(); sqlite3_close_v2(h); h.Dispose(); }
}
