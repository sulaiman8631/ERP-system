using System.IO.Compression;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Server.Kestrel.Core;
using Microsoft.Extensions.Logging;

namespace LedgerNext;

public record WebOptions
{
    public int Port { get; init; } = 4680;
    /// <summary>Listen to other computers and phones, not only to this one.</summary>
    public bool Lan { get; init; }
    /// <summary>Names people type to reach the program over the internet. Addresses and this computer's name are always accepted.</summary>
    public string[] Hosts { get; init; } = [];
    public System.Security.Cryptography.X509Certificates.X509Certificate2? Certificate { get; init; }
    /// <summary>The port salespeople's tablets come in by; null picks a free one of the usual two, 0 stays on this computer (for tests).</summary>
    public int? TabletPort { get; init; }
    /// <summary>The program stands behind IIS or another server that does the encryption.</summary>
    public bool Proxy { get; init; }
}

/// <summary>The web server: the screens, their calls, and the sign-in around them.</summary>
public static partial class Web
{
    static readonly Dictionary<string, (byte[] Body, byte[]? Small, string Type)> FILES = Load();
    static Dictionary<string, (byte[], byte[]?, string)> Load()
    {
        var a = typeof(Web).Assembly; var files = new Dictionary<string, (byte[] Body, byte[]? Small, string Type)>();
        foreach (var name in a.GetManifestResourceNames().Where(n => n.StartsWith("public")))
        {
            using var m = new MemoryStream(); a.GetManifestResourceStream(name)!.CopyTo(m);
            var path = name["public".Length..].Replace('\\', '/');
            files[path == "/index.html" ? "/" : path] = (m.ToArray(), null, Path.GetExtension(path) switch { ".html" => "text/html; charset=utf-8", ".js" => "text/javascript; charset=utf-8", ".css" => "text/css; charset=utf-8", ".webmanifest" => "application/manifest+json", ".png" => "image/png", _ => "application/octet-stream" });
        }
        // The browser keeps a copy of every file, renewed when any of them changes, so that the program opens without the server.
        const string SW = "/sw.js"; var worker = files[SW]; files.Remove(SW);
        var version = Convert.ToHexString(SHA256.HashData(files.OrderBy(f => f.Key, StringComparer.Ordinal).SelectMany(f => SHA256.HashData(f.Value.Body)).ToArray()))[..16];
        files[SW] = (Encoding.UTF8.GetBytes($"const VERSION = \"{version}\", FILES = {JsonSerializer.Serialize(files.Keys.Order(StringComparer.Ordinal))};\n{Encoding.UTF8.GetString(worker.Body)}"), null, worker.Type);
        return files.ToDictionary(f => f.Key, f => (f.Value.Body, f.Value.Type.StartsWith("image/") ? null : Packed(f.Value.Body), f.Value.Type));
    }
    static byte[] Packed(byte[] body)
    {
        using var m = new MemoryStream(); using (var z = new GZipStream(m, CompressionLevel.Fastest)) z.Write(body);
        return m.ToArray();
    }
    static bool TakesGzip(HttpContext x) => x.Request.Headers.AcceptEncoding.ToString().Contains("gzip", StringComparison.OrdinalIgnoreCase);
    const string CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; manifest-src 'self'; worker-src 'self'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'";

    /// <summary>Addresses outside the screens, such as those of the salespeople's tablets. They sign in by their own means. Returns false when the address is not theirs.</summary>
    public delegate Task<bool> Extra(HttpContext x, string method, string path);

    public static WebApplication Build(Db db, WebOptions o, Extra? extra = null, Action<WebApplicationBuilder>? more = null)
    {
        var b = WebApplication.CreateSlimBuilder(new WebApplicationOptions { ContentRootPath = AppContext.BaseDirectory });
        b.Logging.SetMinimumLevel(LogLevel.Warning);
        b.WebHost.UseKestrelHttpsConfiguration().ConfigureKestrel(k =>
        {
            k.AddServerHeader = false; k.Limits.MaxRequestBodySize = 32_000_000;
            void Tls(ListenOptions l) { if (o.Certificate != null) l.UseHttps(o.Certificate); }
            if (o.Lan) k.ListenAnyIP(o.Port, Tls); else if (o.Port == 0) k.Listen(IPAddress.Loopback, 0, Tls); else k.ListenLocalhost(o.Port, Tls);
        });
        more?.Invoke(b);
        var app = b.Build();
        app.Run(x => Answer(db, o, extra, x, app.Logger));
        return app;
    }

    public static async Task Send(HttpContext x, int code, object? data)
    {
        x.Response.StatusCode = code;
        var h = x.Response.Headers; h.ContentType = "application/json; charset=utf-8"; h.CacheControl = "no-store"; h.XContentTypeOptions = "nosniff";
        var body = Encoding.UTF8.GetBytes(Js.Stringify(data));
        if (body.Length > 8192 && TakesGzip(x)) { body = Packed(body); h.ContentEncoding = "gzip"; } // long lists over a slow line
        await x.Response.Body.WriteAsync(body);
    }
    static Row Error(string message) => new() { ["error"] = message };

    public static async Task<object?> Body(HttpContext x, int most = 1_000_000)
    {
        if (!(x.Request.ContentType ?? "").StartsWith("application/json", StringComparison.OrdinalIgnoreCase)) throw new AppError("Send JSON");
        var m = new MemoryStream(); var buffer = new byte[65536];
        for (int n; (n = await x.Request.Body.ReadAsync(buffer)) > 0;) { m.Write(buffer, 0, n); if (m.Length > most) throw new AppError("Request too large", 413); }
        try { return Js.Parse(Encoding.UTF8.GetString(m.GetBuffer(), 0, (int)m.Length)); } catch (JsonException) { throw new AppError("Invalid JSON"); }
    }
    static async Task<Row> Input(HttpContext x) => await Body(x) as Row ?? throw new AppError("Send a JSON object");
    public static Row QueryOf(HttpContext x) => new(x.Request.Query.ToDictionary(q => q.Key, q => (object?)q.Value.LastOrDefault()));

    static bool Loopback(HttpContext x) => x.Connection.RemoteIpAddress is { } a && IPAddress.IsLoopback(a.IsIPv4MappedToIPv6 ? a.MapToIPv4() : a);
    /// <summary>Really this computer: a request passed on by another server on it comes from anywhere.</summary>
    static bool Local(HttpContext x, WebOptions o) => Loopback(x) && !o.Proxy && !x.Request.Headers.Keys.Any(k => k.StartsWith("X-Forwarded", StringComparison.OrdinalIgnoreCase) || k.Equals("Forwarded", StringComparison.OrdinalIgnoreCase) || k.StartsWith("CF-", StringComparison.OrdinalIgnoreCase))
        && (x.Request.Host.Host.Trim('[', ']') is "localhost" or "::1" || x.Request.Host.Host.StartsWith("127."));
    /// <summary>An address, localhost, this computer's name or a name from the settings. Any other name could be a hostile site pointed at us.</summary>
    static bool KnownHost(HttpContext x, WebOptions o)
    {
        var name = x.Request.Host.Host.Trim('[', ']').ToLowerInvariant();
        return IPAddress.TryParse(name, out _) || name == "localhost" || name == Dns.GetHostName().ToLowerInvariant() || o.Hosts.Contains(name, StringComparer.OrdinalIgnoreCase);
    }
    [GeneratedRegex(@"(?:^|;\s*)sid=([\w-]+)")] private static partial Regex Sid();
    /// <summary>Who is calling, for the count of wrong passwords. Behind another server that is the last address it added.</summary>
    static string Address(HttpContext x, WebOptions o) => o.Proxy && x.Request.Headers["X-Forwarded-For"].LastOrDefault() is { } f ? f.Split(',')[^1].Trim() : $"{x.Connection.RemoteIpAddress}";

    static async Task Answer(Db db, WebOptions o, Extra? extra, HttpContext x, ILogger log)
    {
        try
        {
            string method = x.Request.Method, path = x.Request.Path.Value ?? "/";
            // Tablets carry their own keys, so the name they reach us by does not matter.
            if (extra != null && await extra(x, method, path)) return;
            if (!KnownHost(x, o)) { await Send(x, 403, Error("Forbidden host")); return; }
            if (method == "GET" && FILES.TryGetValue(path, out var f))
            {
                var h = x.Response.Headers; h.ContentType = f.Type; h.CacheControl = "no-cache"; h.XContentTypeOptions = "nosniff"; h.ContentSecurityPolicy = CSP;
                h.Vary = "Accept-Encoding"; var small = f.Small != null && TakesGzip(x); if (small) h.ContentEncoding = "gzip";
                await x.Response.Body.WriteAsync(small ? f.Small! : f.Body); return;
            }
            if (!path.StartsWith("/api/") || method is not ("GET" or "POST")) { await Send(x, 404, Error("Not found")); return; }
            if (method == "POST" && x.Request.Headers.Origin.FirstOrDefault() is { } origin && !(Uri.TryCreate(origin, UriKind.Absolute, out var from) && from.Authority == x.Request.Host.Value)) { await Send(x, 403, Error("Forbidden origin")); return; }
            path = path[5..];
            string token = Sid().Match(x.Request.Headers.Cookie.ToString()).Groups[1].Value, address = Address(x, o);
            var secure = o.Certificate != null || (o.Proxy && x.Request.Headers["X-Forwarded-Proto"] == "https");
            void Cookie(string t, int age) => x.Response.Headers.SetCookie = $"sid={t}; HttpOnly; SameSite=Strict; Path=/; Max-Age={age}{(secure ? "; Secure" : "")}";

            switch (method, path)
            {
                case ("GET", "status"):
                    Row status; lock (db.Gate) status = new Row { ["setup"] = Auth.NeedsSetup(db), ["local"] = Local(x, o), ["company"] = db.Setting("company") };
                    await Send(x, 200, status); return;
                case ("POST", "setup"):
                    if (!Local(x, o)) { await Send(x, 403, Error("أنشئ مدير النظام من جهاز الخادم نفسه")); return; }
                    var first = await Input(x); string made; lock (db.Gate) made = Auth.Setup(db, first);
                    Cookie(made, 43200); await Send(x, 200, Ledger.OK); return;
                case ("POST", "login"):
                    Cookie(Auth.Login(db, await Input(x), address), 43200); await Send(x, 200, Ledger.OK); return;
            }
            User? user; lock (db.Gate) user = Auth.UserOf(db, token);
            if (user == null) { await Send(x, 401, Error("سجّل الدخول")); return; }
            if ((method, path) == ("POST", "logout")) { lock (db.Gate) Auth.Logout(db, token); Cookie("", 0); await Send(x, 200, Ledger.OK); return; }
            var input = method == "POST" ? await Input(x) : QueryOf(x); object? result; bool found;
            lock (db.Gate)
                if ((method, path) == ("POST", "password")) { result = Auth.ChangePassword(db, user, input, token); found = true; }
                else found = Api.Try(db, user, method, path, input, out result);
            await Send(x, found ? 200 : 404, found ? result : Error("Not found"));
        }
        catch (AppError e) { await Send(x, e.Status, Error(e.Message)); }
        catch (Microsoft.AspNetCore.Http.BadHttpRequestException e) { await Send(x, e.StatusCode, Error("Bad request")); }
        catch (Exception e) when (!x.RequestAborted.IsCancellationRequested) { log.LogError(e, "{Path}", x.Request.Path); if (!x.Response.HasStarted) await Send(x, 500, Error("خطأ داخلي في الخادم")); }
    }
}
