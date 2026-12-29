// Lets the original tests, which are written in TypeScript, call the C# program one call at a time over a named pipe.
using System.IO.Pipes;
using System.Text;
using LedgerNext;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.AspNetCore.Builder;
using Microsoft.Extensions.DependencyInjection;

using var pipe = new NamedPipeServerStream(args[0], PipeDirection.InOut);
pipe.WaitForConnection();
var dbs = new Dictionary<long, Db>(); var nextId = 0L; Db? current = null;
static User Who(object? v) { var r = (Row)v!; return new User { Id = r.N("id"), Username = r.S("username"), Name = r.S("name"), Admin = r.B("admin"), Perms = r.A("perms").OfType<string>().ToHashSet(), BranchId = r.N("branchId"), WarehouseId = r.N("warehouseId"), CashAccountId = r.N("cashAccountId"), MaxDiscount = r.N("maxDiscount"), OwnDocs = r.B("ownDocs") }; }
static object? Counts((int Crystal, int Estimate, int Unknown) c) => new Row { ["crystal"] = c.Crystal, ["estimate"] = c.Estimate, ["unknown"] = c.Unknown };
var user = new Dictionary<string, Api.Handler>
{
    ["ledger.saveAccount"] = Ledger.SaveAccount, ["ledger.accountTree"] = Ledger.AccountTree, ["ledger.findAccounts"] = Ledger.FindAccounts, ["ledger.saveParty"] = Ledger.SaveParty, ["ledger.parties"] = Ledger.PartyList, ["ledger.addVoucher"] = Ledger.AddVoucher, ["ledger.vouchers"] = Ledger.Vouchers,
    ["ledger.statement"] = Ledger.Statement, ["ledger.trialBalance"] = Ledger.TrialBalance, ["ledger.saveSettings"] = Ledger.SaveSettings, ["ledger.saveCurrency"] = Ledger.SaveCurrency, ["ledger.savePlace"] = Ledger.SavePlace, ["ledger.balanceOf"] = Ledger.BalanceOf,
    ["trade.saveItem"] = Trade.SaveItem, ["trade.findItems"] = Trade.FindItems, ["trade.stockDoc"] = Trade.StockDoc, ["trade.stockReport"] = Trade.StockReport, ["trade.addInvoice"] = Trade.AddInvoice, ["trade.invoices"] = Trade.Invoices, ["trade.daily"] = Trade.Daily,
    ["orders.saveOrder"] = Orders.Save, ["orders.orders"] = Orders.List, ["orders.demand"] = Orders.Demand, ["orders.oldDocs"] = Orders.OldDocs, ["parties.card"] = Parties.Card, ["parties.saveList"] = Parties.SaveList, ["parties.saveMatch"] = Parties.SaveMatch,
    ["plans.savePlan"] = Plans.Save, ["plans.plans"] = Plans.List, ["cheques.chequeStep"] = Cheques.DoStep, ["cheques.cheques"] = Cheques.List, ["closing.results"] = Closing.Results, ["closing.closeYear"] = Closing.CloseYear, ["closing.closings"] = Closing.List,
    ["lots.expiryReport"] = Lots.ExpiryReport, ["lots.serialHistory"] = Lots.SerialHistory, ["offers.saveOffer"] = Offers.Save, ["offers.offers"] = Offers.List, ["types.saveType"] = Types.Save, ["types.typesFor"] = (d, u, _) => Types.For(d, u), ["tax.taxReport"] = Taxes.Report,
    ["analysis.profits"] = Analysis.Profits, ["analysis.sales"] = Analysis.Sales, ["analysis.movement"] = Analysis.Movement, ["analysis.movements"] = Analysis.Movements, ["ageing.ageing"] = Analysis.Ageing,
};
var byId = new Dictionary<string, Api.IdHandler>
{
    ["ledger.voidVoucher"] = Ledger.VoidVoucher, ["ledger.voucher"] = Ledger.Voucher, ["trade.voidInvoice"] = Trade.VoidInvoice, ["trade.invoice"] = Trade.Invoice, ["orders.order"] = Orders.Show, ["orders.closeOrder"] = Orders.Close, ["orders.oldDoc"] = Orders.OldDoc,
    ["parties.removeParty"] = Parties.Delete, ["plans.plan"] = Plans.Show, ["plans.closePlan"] = Plans.Close, ["cheques.undoStep"] = Cheques.Undo, ["cheques.cheque"] = Cheques.Show, ["closing.reopenYear"] = Closing.Reopen,
};
object? Call(Db db, string f, List<object?> a)
{
    Row In(int i) => a.ElementAtOrDefault(i) as Row ?? [];
    if (user.TryGetValue(f, out var h)) return h(db, Who(a[0]), In(1));
    if (byId.TryGetValue(f, out var g)) return g(db, Who(a[0]), (long)a[1]!, In(2));
    switch (f)
    {
        case "db.all": return db.All((string)a[0]!, a.Skip(1).ToArray());
        case "db.get": return db.Get((string)a[0]!, a.Skip(1).ToArray());
        case "db.run": var n = db.Run((string)a[0]!, a.Skip(1).ToArray()); return new Row { ["changes"] = n, ["lastInsertRowid"] = db.Val("SELECT last_insert_rowid()") };
        case "db.exec": db.Exec((string)a[0]!); return null;
        case "db.seed": Company.Seed(db); return null;
        case "db.setSetting": db.Set((string)a[0]!, (string)a[1]!); return null;
        case "ledger.role": return Ledger.Role(db, (string)a[0]!);
        case "ledger.integrity": return Ledger.Integrity(db);
        case "closing.ensureRoles": Closing.EnsureRoles(db); return null;
        case "backups.backup": return Backups.Make(db);
        case "backups.lastBackup": return Backups.Last(db);
        case "parties.lists": return Parties.Lists(db);
        case "parties.matchesOf": return Parties.MatchesOf(db, (long)a[0]!);
        case "lots.lotsOf": return Lots.Json(Lots.Of(db, (long)a[0]!, (long)a[1]!));
        case "options.printOptions": return Options.Print(db);
        case "options.taxOptions": return Options.Tax(db);
        case "analysis.estimateCosts": return Counts(Analysis.EstimateCosts(db));
        case "import.agentsByRoute": return Importer.AgentsByRoute(db);
        case "import.importCards": { var i = 0; var r = (List<object?>)a[0]!; return Importer.Cards(db, _ => ((List<object?>)r[i++]!).Cast<Row>().ToList()); }
        case "import.importHistory": { var i = 0; var r = (List<object?>)a[0]!; return Importer.History(db, _ => ((List<object?>)r[i++]!).Cast<Row>().ToList()); }
        case "util.today": return Today();
        case "tax.taxOf": var t = Taxes.Of(((List<object?>)a[0]!).Cast<Row>().Select(l => (l.L("amount"), l.L("bp"))).ToList(), (long)a[1]!, a[2] is true);
            return new Row { ["groups"] = t.Groups.Select(x => new Row { ["bp"] = x.Bp, ["net"] = x.Net, ["tax"] = x.Tax }).ToList(), ["tax"] = t.Tax, ["total"] = t.Total };
        case "scrypt.hash": return Convert.ToBase64String(Scrypt.Hash(Encoding.UTF8.GetBytes((string)a[0]!), Encoding.UTF8.GetBytes((string)a[1]!), 32768, 8, 2, 32));
        case "server.start":
            var app = Web.Build(db, new WebOptions { Port = 0 }); app.StartAsync().Wait();
            return (long)new Uri(app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.First()).Port;
        default: throw new NotSupportedException($"No C# function for {f}");
    }
}
using var reader = new StreamReader(pipe, new UTF8Encoding(false), false, 65536, true);
while (reader.ReadLine() is { } line)
{
    var m = Js.ParseRow(line); Row answer;
    try
    {
        var f = m.S("f"); var a = m.A("a");
        if (f == "db.open") { dbs[++nextId] = Company.Open((string)a[0]!); answer = new Row { ["v"] = nextId }; }
        else if (f == "db.close") { dbs[m.L("db")].Dispose(); dbs.Remove(m.L("db")); answer = new Row { ["v"] = null }; }
        else { current = m["db"] is long d ? dbs[d] : null; lock (current?.Gate ?? m) answer = new Row { ["v"] = Call(current!, f, a) }; }
    }
    catch (AppError e) { answer = new Row { ["error"] = e.Message, ["status"] = e.Status }; }
    catch (Exception e) { answer = new Row { ["error"] = e.Message, ["trace"] = e.ToString() }; }
    var bytes = Encoding.UTF8.GetBytes(Js.Stringify(answer));
    pipe.Write(BitConverter.GetBytes(bytes.Length)); pipe.Write(bytes); pipe.Flush();
}
