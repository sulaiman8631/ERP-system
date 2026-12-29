using System.IO.Compression;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Logging;

namespace LedgerNext;

/// <summary>
/// The addresses salespeople's tablets call. They have a port of their own that is open to the network while the office's screens are not,
/// and also answer on the program's own port, for a server on the internet.
/// </summary>
public sealed class TabletServer(Db db, WebOptions web, ILogger log) : IAsyncDisposable
{
    public const int PORT = 5072, OTHER = 5074, ASK = 5073;
    WebApplication? app; UdpClient? udp; CancellationTokenSource? stop; int port; string error = "";
    readonly SemaphoreSlim turn = new(1, 1);
    static string Version => typeof(TabletServer).Assembly.GetName().Version?.ToString(3) ?? "1.0.0";
    bool On { get { lock (db.Gate) return db.Setting("dist_on") == "1"; } }

    public Row State() => new() { ["on"] = app != null, ["port"] = (long)(port == 0 ? PORT : port), ["error"] = error, ["lan"] = Running.Addresses().Take(3).ToList(), ["computer"] = Environment.MachineName, ["blocked"] = app != null && port != 0 && web.TabletPort != 0 && !Firewall.Allowed(port) };

    public int Port => app == null ? 0 : port;
    /// <summary>Opens or closes the tablets' port as the office chose.</summary>
    public async Task Apply()
    {
        await turn.WaitAsync();
        try
        {
            var on = On; if (on == (app != null)) return;
            if (!on) { await Close(); return; }
            error = "";
            foreach (var p in web.TabletPort is { } own ? [own] : new[] { PORT, OTHER })
            {
                if (p != 0 && Taken(p)) continue;
                var b = WebApplication.CreateSlimBuilder(new WebApplicationOptions { ContentRootPath = AppContext.BaseDirectory }); b.Logging.SetMinimumLevel(LogLevel.Warning);
                b.WebHost.ConfigureKestrel(k => { k.AddServerHeader = false; k.Limits.MaxRequestBodySize = 32_000_000; if (p == 0) k.Listen(IPAddress.Loopback, 0); else k.ListenAnyIP(p); });
                var made = b.Build(); made.Run(async x => { if (!await Answer(x, x.Request.Method, x.Request.Path.Value ?? "/")) await Fail(x, 404, "Not found"); });
                try { await made.StartAsync(); app = made; port = new Uri(made.Urls.First().Replace("[::]", "localhost").Replace("0.0.0.0", "localhost")).Port; break; }
                catch (IOException) { await made.DisposeAsync(); } // taken, for one by Crystal's own distribution service
            }
            if (app == null) { error = web.TabletPort is { } busy ? $"المنفذ {busy} مشغول ببرنامج آخر" : $"المنفذان {PORT} و{OTHER} مشغولان ببرنامج آخر"; return; }
            if (port != 0 && web.TabletPort != 0) Listen();
        }
        finally { turn.Release(); }
    }
    /// <summary>Windows lets two programs hold one port, one for IPv4 and one for both, and then a tablet may reach either. So it is asked first.</summary>
    static bool Taken(int port) => System.Net.NetworkInformation.IPGlobalProperties.GetIPGlobalProperties().GetActiveTcpListeners().Any(e => e.Port == port && !IPAddress.IsLoopback(e.Address));
    async Task Close()
    {
        stop?.Cancel(); udp?.Dispose(); udp = null;
        if (app != null) { await app.StopAsync(); await app.DisposeAsync(); app = null; }
    }
    public async ValueTask DisposeAsync() => await Close();

    /// <summary>Answers a tablet that asks the whole network where the program is.</summary>
    void Listen()
    {
        try { udp = new UdpClient(new IPEndPoint(IPAddress.Any, ASK)); } catch (SocketException) { return; } // tablets also look through the network by themselves
        stop = new(); var (socket, token) = (udp, stop.Token);
        _ = Task.Run(async () =>
        {
            while (!token.IsCancellationRequested)
                try
                {
                    var r = await socket.ReceiveAsync(token);
                    if (r.Buffer.Length > 64 || Encoding.ASCII.GetString(r.Buffer).Trim() != "CRYSTALDIST_DISCOVER_V1") continue;
                    await socket.SendAsync(Encoding.UTF8.GetBytes(Js.Stringify(new Row { ["service"] = Tablets.SERVICE, ["serviceName"] = Company(), ["hostName"] = Environment.MachineName, ["port"] = (long)port, ["pairingRequired"] = true, ["lan"] = Running.Addresses(), ["zerotier"] = new List<string>(), ["publicHost"] = Host() })), r.RemoteEndPoint, token);
                }
                catch (SocketException) { }
                catch (Exception e) when (e is OperationCanceledException or ObjectDisposedException) { return; }
        });
    }
    string Company() { lock (db.Gate) return db.Setting("company"); }
    string? Host() { lock (db.Gate) return db.Setting("dist_host") is { Length: > 0 } h ? h : null; }

    static async Task Reply(HttpContext x, int code, string json)
    {
        x.Response.StatusCode = code; var h = x.Response.Headers; h.ContentType = "application/json; charset=utf-8"; h.CacheControl = "no-store"; h.XContentTypeOptions = "nosniff";
        var bytes = Encoding.UTF8.GetBytes(json);
        if (bytes.Length > 4096 && x.Request.Headers.AcceptEncoding.ToString().Contains("gzip"))
        {
            h.ContentEncoding = "gzip"; await using var z = new GZipStream(x.Response.Body, CompressionLevel.Fastest, true); await z.WriteAsync(bytes); return;
        }
        await x.Response.Body.WriteAsync(bytes);
    }
    static Task Send(HttpContext x, object? data) => Reply(x, 200, Js.Stringify(data));
    static Task Fail(HttpContext x, int code, string message, string? why = null) => Reply(x, code, Js.Stringify(why == null ? new Row { ["error"] = message } : new Row { ["error"] = message, ["code"] = why }));

    bool Passed(HttpContext x) => web.Proxy || x.Request.Headers.Keys.Any(k => k.StartsWith("X-Forwarded", StringComparison.OrdinalIgnoreCase) || k.Equals("Forwarded", StringComparison.OrdinalIgnoreCase) || k.StartsWith("CF-", StringComparison.OrdinalIgnoreCase));
    /// <summary>On the office's own network, not passed on from the internet.</summary>
    bool Near(HttpContext x)
    {
        if (Passed(x) || x.Connection.RemoteIpAddress is not { } a) return false;
        if (a.IsIPv4MappedToIPv6) a = a.MapToIPv4();
        if (IPAddress.IsLoopback(a) || a.IsIPv6LinkLocal || a.IsIPv6UniqueLocal) return true;
        return a.GetAddressBytes() is [10, ..] or [192, 168, ..] or [172, >= 16 and <= 31, ..] or [169, 254, ..];
    }
    Row Addresses(bool known) => new() { ["lan"] = known ? Running.Addresses() : [], ["zeroTier"] = new List<string>(), ["publicHost"] = Host() };

    static readonly HashSet<string> FIRST = ["sync", "documents", "vouchers", "journals", "visits", "customers", "vendors", "accounts", "items", "operations", "cheques", "auth", "dist", "health", "report-designs", "shelf-labels"];
    /// <summary>Answers a tablet's call. False when the address is not one of theirs, or when the office has not opened them.</summary>
    public async Task<bool> Answer(HttpContext x, string method, string path)
    {
        var p = path.Trim('/').Split('/');
        if (!FIRST.Contains(p[0]) || !On) return false;
        try { await Do(x, method, p); }
        catch (TabletError e) { await Fail(x, e.Status, e.Message, e.Code); }
        catch (AppError e) { await Fail(x, e.Status, e.Message); }
        catch (Microsoft.AspNetCore.Http.BadHttpRequestException e) { await Fail(x, e.StatusCode, "Bad request"); }
        catch (Exception e) when (!x.RequestAborted.IsCancellationRequested) { log.LogError(e, "{Path}", path); if (!x.Response.HasStarted) await Fail(x, 500, "خطأ داخلي في الخادم"); }
        return true;
    }
    async Task Do(HttpContext x, string method, string[] p)
    {
        var address = web.Proxy && x.Request.Headers["X-Forwarded-For"].LastOrDefault() is { } f ? f.Split(',')[^1].Trim() : $"{x.Connection.RemoteIpAddress}".Replace("::ffff:", "");
        var call = $"{method} {string.Join('/', p)}"; var near = Near(x);
        async Task<Row> Input() => await Web.Body(x, 16_000_000) as Row ?? throw new AppError("Send a JSON object");
        if (call == "GET health") { await Send(x, new Row { ["status"] = "ok" }); return; }

        Row? device; TabletError? refused = null;
        lock (db.Gate) try { device = Tablets.Device(db, x.Request.Headers["X-Dist-Device-Id"], x.Request.Headers["X-Dist-Device-Key"], address); } catch (TabletError e) { device = null; refused = e; }
        if (call == "GET dist/ping")
        {
            await Send(x, new Row { ["service"] = Tablets.SERVICE, ["protocolVersion"] = 1L, ["serviceName"] = Company(), ["hostName"] = near || device != null ? Environment.MachineName : "", ["version"] = "2.0.0", ["port"] = (long)port, ["serverTimeUtc"] = Iso(DateTime.UtcNow), ["mode"] = near ? "lan" : "router", ["pairingRequired"] = true, ["paired"] = device != null, ["addresses"] = Addresses(near || device != null), ["autoPair"] = near, ["product"] = "ledger-next" });
            return;
        }
        if (call == "POST dist/pair")
        {
            var input = await Input(); if (!near && input.S("code").Trim() == "") throw new TabletError("من خارج شبكة المكتب استعمل رمز QR أو رمز الاقتران", 400, "invalid_pairing_code");
            Row made; lock (db.Gate) made = Tablets.Pair(db, input, address);
            await Send(x, made.With(new Row { ["hostName"] = Environment.MachineName, ["serviceName"] = Company(), ["port"] = (long)port, ["addresses"] = Addresses(true) })); return;
        }
        if (refused != null) throw refused;
        if (device == null) throw new TabletError("هذا الجهاز غير مربوط. اربطه من المكتب", 403, "device_not_paired");
        object? Locked(Func<object?> fn) { lock (db.Gate) return fn(); }
        switch (call)
        {
            case "GET dist/device": await Send(x, new Row { ["deviceId"] = device["id"], ["name"] = device["name"], ["pairedAtUtc"] = Iso(DateTimeOffset.FromUnixTimeMilliseconds(device.L("paired_at")).UtcDateTime) }); return;
            case "GET dist/device/policy": await Send(x, Locked(() => Tablets.Policy(db, device))); return;
            case "PUT dist/device/settings": { var i = await Input(); await Send(x, Locked(() => Tablets.Report(db, device, i))); return; }
            case "POST dist/license": { var i = await Input(); await Send(x, Locked(() => Tablets.Profile(db, device, i))); return; }
            case "GET auth/databases": await Send(x, new List<Row> { new() { ["name"] = Tablets.DatabaseOf(db), ["title"] = Company() } }); return;
            case "GET dist/users": await Send(x, Locked(() => Tablets.UsersOf(db, device))); return;
            case "POST auth/login": await Send(x, Tablets.Login(db, device, await Input(), address)); return;
            case "POST auth/tablet-sync": { var i = await Input(); await Send(x, Locked(() => Tablets.Before(db, device, i))); return; }
        }
        var bearer = x.Request.Headers.Authorization.ToString() is var a && a.StartsWith("Bearer ") ? a[7..] : "";
        if (Locked(() => Tablets.Who(db, device, bearer)) is not Caller c) { await Fail(x, 401, "سجّل الدخول من جديد"); return; }
        var q = Web.QueryOf(x);
        if (method == "GET" && p[0] == "sync")
        {
            if (p is ["sync", "images", "manifest"]) { await Send(x, Locked(() => Variants.Manifest(db))); return; }
            if (p is ["sync", "images", var image])
            {
                (string Type, byte[] Bytes)? found; lock (db.Gate) found = Variants.Image(db, image);
                if (found is not { } image_) { await Fail(x, 404, "Not found"); return; }
                x.Response.ContentType = image_.Type; x.Response.Headers.CacheControl = "private, max-age=604800"; x.Response.Headers.XContentTypeOptions = "nosniff"; await x.Response.Body.WriteAsync(image_.Bytes); return;
            }
            if (p is ["sync", var feed]) { await Reply(x, 200, Tablets.Page(db, c, feed, q)); return; }
            if (p is ["sync", var of, "fingerprint"]) { await Send(x, Tablets.Fingerprint(db, c, of)); return; }
            await Fail(x, 404, "Not found"); return;
        }
        if (!c.Signed) throw new TabletError("سجّل الدخول أولًا", 403, "sign_in_required");
        static long Number(string s) => long.TryParse(s, out var n) && n > 0 ? n : throw new AppError("رقم غير صحيح", 404);
        switch (method, p)
        {
            case ("GET", ["auth", "permissions"]): await Send(x, Locked(() => Tablets.Permissions(db, c))); return;
            case ("GET", ["auth", "offline-users"]): await Send(x, new List<Row>()); return;
            case ("POST", ["documents" or "vouchers" or "journals", "batch"]): await Send(x, Tablets.Push(db, c, p[0], await Input())); return;
            case ("POST", ["documents" or "vouchers", "complete"]): await Send(x, new Row { ["written"] = 0L, ["failed"] = 0L }); return;
            case ("POST", ["documents", "close-order"]): { var i = await Input(); await Send(x, Locked(() => Tablets.CloseOrder(db, c, i))); return; }
            case ("POST", ["visits", "batch"]): { var i = await Input(); await Send(x, Locked(() => Tablets.SaveVisits(db, c, i))); return; }
            case ("GET", ["visits", "plan"]): await Send(x, Locked(() => Tablets.Visits(db, c, Num(q["days"]) is long d ? d : 14))); return;
            case ("POST", ["customers" or "vendors"]): { var i = await Input(); await Send(x, Locked(() => Tablets.NewParty(db, c, p[0] == "customers" ? "customer" : "supplier", i))); return; }
            case ("PUT", ["customers", var id]): { var i = await Input(); await Send(x, Locked(() => Tablets.EditParty(db, c, Number(id), i))); return; }
            case ("GET", ["customers" or "accounts", var id, "statement"]): await Send(x, Locked(() => Tablets.Statement(db, c, Number(id), q, p[0] == "customers"))); return;
            case ("GET", ["operations", "daily"]): await Send(x, Locked(() => Tablets.Daily(db, c, q))); return;
            case ("GET", ["operations", "invoices", var id]): await Send(x, Locked(() => Tablets.Invoice(db, c, Number(id)))); return;
            case ("DELETE", ["operations", "invoices", var id]): await Send(x, Locked(() => Tablets.VoidDocument(db, c, Number(id)))); return;
            case ("DELETE", ["operations", "vouchers", var id]): await Send(x, Locked(() => Tablets.VoidVoucher(db, c, Number(id)))); return;
            case ("GET", ["items", var id, "movements"]): await Send(x, Locked(() => Tablets.Movements(db, c, Number(id), q))); return;
            case ("GET", ["report-designs"]): await Send(x, Locked(() => Designs.ForTablets(db))); return;
            case ("GET", ["report-designs", var id]): await Send(x, Locked(() => Designs.ForTablet(db, id))); return;
            case ("GET", ["cheques", var way]): await Send(x, Locked(() => Tablets.ChequeList(db, c, way, q))); return;
        }
        await Fail(x, 404, "غير متاح في هذا البرنامج");
    }
}
