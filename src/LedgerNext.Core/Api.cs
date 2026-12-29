namespace LedgerNext;

/// <summary>The addresses the screens call, without the web server around them.</summary>
public static class Api
{
    public delegate object? Handler(Db db, User u, Row input);
    public delegate object? IdHandler(Db db, User u, long id, Row input);

    /// <summary>What the interface needs to start.</summary>
    static object Boot(Db db, User u, Row _)
    {
        Row? Name(long id) => db.Get("SELECT id, code, name FROM accounts WHERE id = ?", id);
        var accounts = new Row(Company.ROLES.Keys.ToDictionary(r => r, r => (object?)Name(db.SettingId($"acc_{r}"))));
        if (u.CashAccountId != null) accounts["cash"] = Name(u.CashAccountId.Value);
        return new Row
        {
            ["user"] = new Row { ["id"] = u.Id, ["username"] = u.Username, ["name"] = u.Name, ["admin"] = u.Admin, ["perms"] = Auth.PERMS.Keys.Where(u.Can).ToList(), ["branchId"] = u.BranchId, ["warehouseId"] = u.WarehouseId, ["cashAccountId"] = u.CashAccountId, ["maxDiscount"] = u.MaxDiscount, ["ownDocs"] = u.OwnDocs },
            ["permNames"] = Auth.PERMS, ["roles"] = Company.ROLES, ["accounts"] = accounts,
            ["company"] = db.Setting("company"), ["phone"] = db.Setting("phone"), ["address"] = db.Setting("address"), ["footer"] = db.Setting("footer"), ["hasOld"] = db.Any("SELECT 1 FROM old_docs LIMIT 1"),
            ["levels"] = db.All("SELECT * FROM price_levels ORDER BY id"), ["allowNegative"] = db.Setting("allow_negative") == "1", ["reserveOrders"] = db.Setting("reserve_orders") == "1",
            ["print"] = Options.Print(db), ["tax"] = Options.Tax(db), ["types"] = Types.For(db, u),
            ["track"] = Lots.TRACK, ["tracked"] = new Row { ["expiry"] = db.Any("SELECT 1 FROM items WHERE track = 'expiry' LIMIT 1"), ["serial"] = db.Any("SELECT 1 FROM items WHERE track = 'serial' LIMIT 1") }, ["lockDate"] = db.Setting("lock_date"), ["importedAt"] = db.Setting("imported_at"), ["lastBackup"] = Backups.Last(db),
            ["branches"] = db.All("""
                SELECT b.*, s.name AS sales_name, r.name AS sale_return_name, c.name AS cash_name FROM branches b
                LEFT JOIN accounts s ON s.id = b.sales_account_id LEFT JOIN accounts r ON r.id = b.sale_return_account_id LEFT JOIN accounts c ON c.id = b.cash_account_id ORDER BY b.id
                """), ["warehouses"] = db.All("SELECT * FROM warehouses ORDER BY id"),
            ["currencies"] = db.All("SELECT * FROM currencies ORDER BY id"),
        }.With(Parties.Lists(db));
    }
    static readonly Dictionary<string, Handler> GET = new()
    {
        ["boot"] = Boot, ["accounts"] = Ledger.AccountTree, ["find/accounts"] = Ledger.FindAccounts, ["find/items"] = Trade.FindItems, ["parties"] = Ledger.PartyList, ["card"] = Parties.Card,
        ["vouchers"] = Ledger.Vouchers, ["statement"] = Ledger.Statement, ["trial"] = Ledger.TrialBalance, ["invoices"] = Trade.Invoices, ["stock"] = Trade.StockReport, ["daily"] = Trade.Daily, ["profits"] = Analysis.Profits, ["movement"] = Analysis.Movement, ["movements"] = Analysis.Movements, ["sales"] = Analysis.Sales, ["ageing"] = Analysis.Ageing,
        ["orders"] = Orders.List, ["demand"] = Orders.Demand, ["old"] = Orders.OldDocs, ["offers"] = Offers.List, ["expiry"] = Lots.ExpiryReport, ["serials"] = Lots.SerialHistory, ["cheques"] = Cheques.List, ["plans"] = Plans.List, ["results"] = Closing.Results, ["tax"] = Taxes.Report, ["balance"] = Ledger.BalanceOf, ["closings"] = Closing.List,
        ["users"] = Auth.Users, ["audit"] = Auth.AuditLog,
        ["integrity"] = (db, u, _) => { u.Need("reports"); return Ledger.Integrity(db); },
    };
    static readonly Dictionary<string, Handler> POST = new()
    {
        ["accounts"] = Ledger.SaveAccount, ["parties"] = Ledger.SaveParty, ["vouchers"] = Ledger.AddVoucher, ["items"] = Trade.SaveItem, ["invoices"] = Trade.AddInvoice, ["stock"] = Trade.StockDoc, ["orders"] = Orders.Save, ["offers"] = Offers.Save, ["cheques"] = Cheques.DoStep, ["plans"] = Plans.Save, ["closings"] = Closing.CloseYear,
        ["settings"] = Ledger.SaveSettings, ["currencies"] = Ledger.SaveCurrency, ["places"] = Ledger.SavePlace, ["lists"] = Parties.SaveList, ["matches"] = Parties.SaveMatch, ["types"] = Types.Save, ["users"] = Auth.SaveUser,
        ["backup"] = (db, u, _) => { if (!u.Admin) throw new AppError("النسخ الاحتياطي لمدير النظام فقط", 403); var r = Backups.Make(db); db.Log(u, "نسخة احتياطية", r.S("file")); return r; },
    };
    static readonly Dictionary<string, IdHandler> BY_ID = new()
    {
        ["GET vouchers"] = Ledger.Voucher, ["GET cheques"] = Cheques.Show, ["POST cheques/undo"] = Cheques.Undo, ["GET plans"] = Plans.Show, ["POST plans/close"] = Plans.Close, ["POST closings/reopen"] = Closing.Reopen,
        ["POST parties/delete"] = Parties.Delete, ["GET invoices"] = Trade.Invoice, ["GET orders"] = Orders.Show, ["POST orders/close"] = Orders.Close, ["GET old"] = Orders.OldDoc, ["POST invoices/void"] = Trade.VoidInvoice, ["POST vouchers/void"] = Ledger.VoidVoucher,
    };
    /// <summary>Lets another module add its own addresses at startup.</summary>
    public static void Add(string method, string path, Handler h) => (method == "GET" ? GET : POST).Add(path, h);
    public static void Add(string method, string path, IdHandler h) => BY_ID.Add($"{method} {path}", h);

    /// <summary>Lets another module stand around an address: it gets the old handler and gives the new one.</summary>
    public static void Wrap(string method, string path, Func<Handler, Handler> with) { var all = method == "GET" ? GET : POST; all[path] = with(all[path]); }

    /// <summary>Answers one call, or reports that the address does not exist.</summary>
    public static bool Try(Db db, User u, string method, string path, Row input, out object? result)
    {
        result = null;
        if ((method == "POST" ? POST : GET).TryGetValue(path, out var h)) { result = h(db, u, input); return true; }
        var p = path.Split('/');
        if (p.Length is 2 or 3 && p[1] != "" && p[1].All(char.IsAsciiDigit) && p[1].Length < 13 && BY_ID.TryGetValue($"{method} {p[0]}{(p.Length == 3 ? $"/{p[2]}" : "")}", out var b)) { result = b(db, u, Int(Num(p[1]), "الرقم", 1), input); return true; }
        return false;
    }
}
