using LedgerNext;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Hosting.WindowsServices;

const string HELP = """
    LedgerNext.Server [options]              run the program; open it in any browser
      --port 4680       --lan                let other computers and phones in
      --data FILE       --hosts a.com,b.com  names it is reached by over the internet
      --tablet-port 5072                     the port of the salespeople's tablets
      --cert FILE --key FILE                 encrypt with this certificate (.pfx, or .pem with its key)
      --proxy                                IIS or another server in front does the encryption
    LedgerNext.Server backup                 make a checked copy now
    LedgerNext.Server import "D:\HPC Tech" db_account_XXXXXXXX [--replace | --history | --cards | --cheques]
    The same options can be kept in ledger.json beside the program.
    """;
if (!Console.IsOutputRedirected && !WindowsServiceHelpers.IsWindowsService()) Console.OutputEncoding = System.Text.Encoding.UTF8;
try
{
    if (args is ["--help" or "-h" or "/?", ..]) { Console.WriteLine(HELP); return 0; }
    var o = RunOptions.Read(args);
    if (args is ["backup", ..])
    {
        if (!File.Exists(o.Data)) throw new AppError($"No data at {o.Data}");
        using var db = new Db(o.Data); Console.WriteLine($"Backup verified: {Backups.Make(db).S("file")}"); return 0;
    }
    if (args is ["import", ..])
    {
        var rest = args.Skip(1).ToList(); var i = rest.IndexOf("--data"); if (i >= 0) rest.RemoveRange(i, 2);
        Directory.CreateDirectory(Path.GetDirectoryName(o.Data)!);
        return Importer.Main(o.Data, rest.ToArray(), Console.WriteLine);
    }
    await using var run = Running.Create(o, b => b.Services.AddWindowsService(s => s.ServiceName = "LedgerNext"));
    await run.Start();
    Console.WriteLine($"Open {o.Url}");
    if (o.Web.Lan) foreach (var a in Running.Addresses()) Console.WriteLine($"Other computers: {o.Scheme}://{a}:{o.Web.Port}");
    if (o.Web.Lan && o.Web.Certificate == null && !o.Web.Proxy) Console.WriteLine("Warning: traffic is not encrypted. Use only on a private, trusted network.");
    await run.App.WaitForShutdownAsync();
    return 0;
}
catch (AppError e) { Console.Error.WriteLine(e.Message); return 1; }
catch (IOException e) when (e.InnerException is Microsoft.AspNetCore.Connections.AddressInUseException) { Console.Error.WriteLine("The port is already in use. Close the other copy of the program first, or choose another with --port."); return 1; }
