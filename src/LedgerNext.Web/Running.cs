using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Security.Cryptography.X509Certificates;
using Microsoft.AspNetCore.Builder;
using Microsoft.Extensions.Logging;

namespace LedgerNext;

/// <summary>Where the data is and how the program is reached. Read from ledger.json beside the program, then the environment, then the command line.</summary>
public record RunOptions
{
    public string Data { get; init; } = "";
    public WebOptions Web { get; init; } = new();
    public string Scheme => Web.Certificate != null ? "https" : "http";
    public string Url => $"{Scheme}://localhost:{Web.Port}";

    public static RunOptions Read(string[] args, string? folder = null)
    {
        folder ??= AppContext.BaseDirectory;
        var file = Path.Combine(folder, "ledger.json");
        var s = File.Exists(file) ? Js.Parse(File.ReadAllText(file)) as Row ?? throw new AppError($"{file}: not a JSON object") : [];
        string Pick(string key, string env)
        {
            var i = Array.IndexOf(args, $"--{key}");
            if (i >= 0) return i + 1 < args.Length && !args[i + 1].StartsWith("--") ? args[i + 1] : throw new AppError($"--{key} needs a value");
            return Environment.GetEnvironmentVariable(env) is { Length: > 0 } v ? v : s[key] switch { long l => Str(l), string t => t, _ => "" };
        }
        bool Has(string key) => args.Contains($"--{key}") || s.True(key);
        string At(string p) => p == "" ? "" : Path.GetFullPath(p, folder);
        string port = Pick("port", "PORT"), cert = At(Pick("cert", "TLS_CERT")), key = At(Pick("key", "TLS_KEY")), hosts = Pick("hosts", "LEDGER_HOSTS");
        if (port != "" && !(int.TryParse(port, out var n) && n is >= 0 and < 65536)) throw new AppError($"Not a port: {port}");
        var tablet = Pick("tablet-port", "TABLET_PORT"); if (tablet != "" && !(int.TryParse(tablet, out var t) && t is >= 0 and < 65536)) throw new AppError($"Not a port: {tablet}");
        return new RunOptions
        {
            Data = Pick("data", "LEDGER_DB") is { Length: > 0 } d ? At(d) : Path.Combine(folder, "data", "company.db"),
            Web = new WebOptions
            {
                Port = port == "" ? 4680 : int.Parse(port), TabletPort = tablet == "" ? null : int.Parse(tablet), Lan = Has("lan"), Proxy = Has("proxy"),
                Hosts = (hosts == "" ? s.A("hosts").OfType<string>() : hosts.Split(',')).Select(h => h.Trim().ToLowerInvariant()).Where(h => h != "").ToArray(),
                Certificate = cert == "" ? null : Load(cert, key, Pick("cert-password", "TLS_PASSWORD")),
            },
        };
    }
    /// <summary>A .pfx file, or a .pem certificate with its key.</summary>
    static X509Certificate2 Load(string cert, string key, string password)
    {
        if (key == "") return X509CertificateLoader.LoadPkcs12FromFile(cert, password);
        using var pem = X509Certificate2.CreateFromPemFile(cert, key);
        return X509CertificateLoader.LoadPkcs12(pem.Export(X509ContentType.Pfx), null); // Windows needs the key in this form
    }
}

/// <summary>The program at work: the company's file, the web server and the daily copy.</summary>
public sealed class Running : IAsyncDisposable
{
    public required Db Db { get; init; }
    public required WebApplication App { get; init; }
    public required RunOptions Options { get; init; }
    public required TabletServer Tablets { get; init; }
    Timer? daily;

    public static Running Create(RunOptions o, Action<WebApplicationBuilder>? more = null)
    {
        // Numbers and dates are written the same whatever the language of Windows.
        System.Globalization.CultureInfo.DefaultThreadCurrentCulture = System.Globalization.CultureInfo.CurrentCulture = System.Globalization.CultureInfo.InvariantCulture;
        Directory.CreateDirectory(Path.GetDirectoryName(o.Data)!);
        var db = Company.Open(o.Data);
        try
        {
            Company.Seed(db); Closing.EnsureRoles(db); LedgerNext.Tablets.AddOffice(); Offline.AddOffice(); StockRoom.AddOffice(); LedgerNext.FileOptions.AddOffice(); Designs.AddOffice(); ItemCards.AddOffice(); Variants.AddOffice(); Variants.Start(db); Pos.AddOffice(); Costs.Start(db);
            TabletServer? tablets = null; var app = Web.Build(db, o.Web, (x, method, path) => tablets!.Answer(x, method, path), more); tablets = new(db, o.Web, app.Logger);
            LedgerNext.Tablets.Door = tablets.State; LedgerNext.Tablets.Apply = () => _ = Task.Run(tablets.Apply);
            return new Running { Db = db, App = app, Options = o, Tablets = tablets };
        }
        catch { db.Dispose(); throw; }
    }
    public async Task Start()
    {
        await App.StartAsync(); await Tablets.Apply();
        daily = new Timer(_ =>
        {
            try { lock (Db.Gate) if (Backups.Daily(Db) is { } made) LedgerNext.FileOptions.Second(Db, made); } catch (Exception e) { App.Logger.LogError(e, "Automatic backup"); }
        }, null, TimeSpan.FromSeconds(20), TimeSpan.FromMinutes(30));
    }
    public async ValueTask DisposeAsync()
    {
        if (daily != null) await daily.DisposeAsync(); await Tablets.DisposeAsync();
        await App.StopAsync(); await App.DisposeAsync();
        lock (Db.Gate) Db.Dispose();
    }
    /// <summary>This computer's own addresses, those of a real network card first.</summary>
    public static List<string> Addresses() => NetworkInterface.GetAllNetworkInterfaces().Where(n => n.OperationalStatus == OperationalStatus.Up && n.NetworkInterfaceType != NetworkInterfaceType.Loopback)
        .Select(n => n.GetIPProperties()).OrderBy(p => p.GatewayAddresses.Count == 0)
        .SelectMany(p => p.UnicastAddresses).Where(a => a.Address.AddressFamily == AddressFamily.InterNetwork && !a.Address.ToString().StartsWith("169.254.")).Select(a => a.Address.ToString()).Distinct().ToList();
}
