namespace LedgerNext;

// A cheque always sits on one account: the cheque portfolio, the bank, or whoever holds it now.
// Every step moves its amount from that account to the next one with a normal entry.
public record NewCheque(string Number, string Bank, string Owner, string Due, long Amount);

public static class Cheques
{
    record Step(string Id, string Dir, string[] From, string To, string Name);
    static readonly Step[] STEPS = [
        new("deposit", "in", ["held"], "deposited", "إيداع للتحصيل"),
        new("withdraw", "in", ["deposited"], "held", "سحب من البنك إلى الحافظة"),
        new("collect", "in", ["held", "deposited"], "collected", "تحصيل"),
        new("endorse", "in", ["held"], "endorsed", "تظهير"),
        new("bounce", "in", ["held", "deposited", "collected", "endorsed"], "returned", "إرجاع"),
        new("pay", "out", ["issued"], "paid", "صرف"),
        new("cancel", "out", ["issued", "paid"], "returned", "إرجاع")];
    const string OPEN = "('held','deposited','issued')";

    public static List<NewCheque> Read(object? v)
    {
        if (v == null) return [];
        if (v is not List<object?> { Count: <= 100 } l || l.Any(x => x is not Row)) throw new AppError("قيمة غير صحيحة: الشيكات");
        return l.Cast<Row>().Select(c => new NewCheque(Text(c["number"], "رقم الشيك", true, 40), Text(c["bank"], "البنك", false, 80), Text(c["owner"], "صاحب الشيك", false, 80), Day(c["due"], "تاريخ الاستحقاق"), Int(c["amount"], "مبلغ الشيك", 1))).ToList();
    }
    /// <summary>Stores the cheques of a voucher whose entry has just been posted.</summary>
    public static void Add(Db db, string dir, List<NewCheque> list, long journal, long? branch, long party, long account, Cur cur)
    {
        foreach (var c in list)
        {
            if (db.Any("SELECT 1 FROM cheques WHERE dir = ? AND number = ? AND bank = ? AND party_id = ? AND amount = ? AND status NOT IN ('void','returned')", dir, c.Number, c.Bank, party, c.Amount)) throw new AppError($"الشيك {c.Number} مسجل من قبل");
            db.Run("INSERT INTO cheques (dir, number, bank, owner, due, amount, currency_id, rate, party_id, account_id, status, branch_id, journal_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
                dir, c.Number, c.Bank, c.Owner, c.Due, c.Amount, cur.Id, cur.Rate, party, account, dir == "in" ? "held" : "issued", branch, journal);
        }
    }
    /// <summary>A voucher can be voided only while its cheques have not moved.</summary>
    public static void Void(Db db, long journal)
    {
        foreach (var c in db.All("SELECT number, status FROM cheques WHERE journal_id = ?", journal)) if (c.S("status") is not ("held" or "issued")) throw new AppError($"الشيك {c.S("number")} تحرّك بعد السند. تراجع عن حركاته أولًا");
        db.Run("UPDATE cheques SET status = 'void' WHERE journal_id = ?", journal);
    }
    static Row One(Db db, User u, object? id)
    {
        var c = db.Get("SELECT c.*, a.name AS party FROM cheques c JOIN accounts a ON a.id = c.party_id WHERE c.id = ?", Int(id, "الشيك", 1));
        return c == null || (u.BranchId != null && c.N("branch_id") != u.BranchId) ? throw new AppError("الشيك غير موجود", 404) : c;
    }
    static Row? LastEvent(Db db, long id) => db.Get("SELECT * FROM cheque_events WHERE cheque_id = ? AND undone_by IS NULL ORDER BY id DESC LIMIT 1", id);

    /// <summary>Moves one or more cheques to their next state.</summary>
    public static object DoStep(Db db, User u, Row input)
    {
        u.Need("cheque");
        var step = OneOf(input["step"], STEPS.Select(x => x.Id), "الحركة"); var s = STEPS.First(x => x.Id == step); var date = Day(input["date"]); var ids = input.A("ids");
        if (ids.Count is 0 or > 200 || ids.Distinct().Count() != ids.Count) throw new AppError("اختر شيكًا واحدًا على الأقل");
        return db.Tx(() =>
        {
            long? chosen = step is "collect" or "pay" or "endorse" ? Ledger.Postable(db, OptId(input["accountId"], "الحساب") ?? (step == "endorse" ? 0 : Ledger.Role(db, "bank")), step == "endorse" ? "المستفيد" : "حساب البنك أو الصندوق") : null;
            foreach (var id in ids)
            {
                var c = One(db, u, id);
                if (c.S("dir") != s.Dir || !s.From.Contains(c.S("status"))) throw new AppError($"لا يمكن {s.Name} الشيك {c.S("number")} في حالته الحالية");
                var to = chosen ?? (step == "deposit" ? Ledger.Role(db, "chq_deposit") : step == "withdraw" ? Ledger.Role(db, "chq_in") : c.L("party_id"));
                if (to == c.L("account_id")) throw new AppError("اختر حسابًا مختلفًا");
                var before = LastEvent(db, c.L("id"))?.S("date") ?? db.Val("SELECT date FROM journal WHERE id = ?", c["journal_id"]) as string ?? "";
                if (string.CompareOrdinal(date, before) < 0) throw new AppError($"التاريخ قبل آخر حركة للشيك {c.S("number")} ({before})");
                long sign = c.S("dir") == "in" ? 1 : -1, amount = c.L("amount"), worth = Ledger.ToBase(amount, c.L("rate"));
                var j = Ledger.Post(db, new(date, "cheque", Ledger.NextNumber(db, "cheque"), $"{s.Name} شيك {c.S("number")}{(c.S("bank") != "" ? $" {c.S("bank")}" : "")} - {c.S("party")}", c.N("branch_id"), c.L("currency_id"), c.L("rate"), u),
                    [Line.Side(to, sign * worth, sign * amount), Line.Side(c.L("account_id"), -sign * worth, -sign * amount)]);
                db.Run("INSERT INTO cheque_events (cheque_id, step, date, from_status, from_account, journal_id, user_id) VALUES (?,?,?,?,?,?,?)", c["id"], step, date, c["status"], c["account_id"], j, u.Id);
                db.Run("UPDATE cheques SET status = ?, account_id = ? WHERE id = ?", s.To, to, c["id"]);
                db.Log(u, $"{s.Name} شيك", $"{c.S("number")} {c.S("party")}");
            }
            return Ledger.OK;
        });
    }
    /// <summary>Takes back the last step with a reversing entry.</summary>
    public static object Undo(Db db, User u, long id, Row input)
    {
        u.Need("cheque"); u.Need("void_cheque");
        return db.Tx(() =>
        {
            var c = One(db, u, id); var e = LastEvent(db, id) ?? throw new AppError("لا توجد حركة للتراجع عنها");
            var j = Ledger.Reverse(db, u, e.L("journal_id"), Day(input["date"]));
            db.Run("UPDATE cheque_events SET undone_by = ? WHERE id = ?", j, e["id"]);
            db.Run("UPDATE cheques SET status = ?, account_id = ? WHERE id = ?", e["from_status"], e["from_account"], id);
            db.Log(u, "تراجع عن حركة شيك", $"{c.S("number")} {c.S("party")}");
            return Ledger.OK;
        });
    }
    static void Viewer(User u) { if (!u.Can("cheque")) u.Need("reports"); }
    public static object List(Db db, User u, Row q)
    {
        Viewer(u);
        string dir = OneOf(q["dir"], ["in", "out"], "النوع"), status = q.B("status") ? Text(q["status"], "الحالة") : "open"; var w = Words(q["q"]); var until = q.B("until") ? Day(q["until"]) : null;
        var rows = db.All($"""
            SELECT c.id, c.number, c.bank, c.owner, c.due, c.amount, c.status, a.name AS party, h.name AS holder, m.code AS currency FROM cheques c JOIN accounts a ON a.id = c.party_id JOIN accounts h ON h.id = c.account_id JOIN currencies m ON m.id = c.currency_id
            WHERE c.dir = ? AND (? IS NULL OR c.branch_id = ?) AND {(status == "open" ? $"c.status IN {OPEN}" : status == "all" ? "?4 = 'all'" : "c.status = ?4")} AND (?5 IS NULL OR c.due <= ?5)
            {Match("(c.number || ' ' || c.bank || ' ' || c.owner || ' ' || a.search)", w)} ORDER BY c.due, c.id LIMIT 300
            """, Args(dir, u.BranchId, u.BranchId, status, until, w));
        // The cheques on a portfolio account should add up to its balance.
        string[] roles = u.BranchId != null ? [] : dir == "in" ? ["chq_in", "chq_deposit"] : ["chq_out"];
        var accounts = roles.Select(r => db.SettingId($"acc_{r}")).Where(id => id != 0).Select(id => new Row
        {
            ["name"] = db.Val("SELECT name FROM accounts WHERE id = ?", id), ["ledger"] = Math.Abs(Ledger.Balance(db, id)),
            ["cheques"] = db.All($"SELECT amount, rate FROM cheques WHERE account_id = ? AND status IN {OPEN}", id).Sum(c => Ledger.ToBase(c.L("amount"), c.L("rate"))),
        }).ToList();
        return new Row { ["rows"] = rows, ["accounts"] = accounts };
    }
    public static object Show(Db db, User u, long id, Row _)
    {
        Viewer(u);
        var c = One(db, u, id);
        c["holder"] = db.Val("SELECT name FROM accounts WHERE id = ?", c["account_id"]);
        c["received"] = db.Get("SELECT date, memo FROM journal WHERE id = ?", c["journal_id"]);
        c["events"] = db.All("SELECT e.id, e.step, e.date, e.undone_by IS NOT NULL AS undone, u.name AS user FROM cheque_events e LEFT JOIN users u ON u.id = e.user_id WHERE cheque_id = ? ORDER BY e.id", id)
            .Select(e => e.With("step", STEPS.First(s => s.Id == e.S("step")).Name)).ToList();
        c["steps"] = u.Can("cheque") ? STEPS.Where(s => s.Dir == c.S("dir") && s.From.Contains(c.S("status"))).Select(s => new Row { ["id"] = s.Id, ["name"] = s.Name }).ToList() : [];
        return c;
    }
    /// <summary>Cheques a party gave that may still come back.</summary>
    public static long Pending(Db db, long party, string today) =>
        db.All("SELECT amount, rate FROM cheques WHERE dir = 'in' AND party_id = ? AND (status IN ('held','deposited') OR (status = 'endorsed' AND due >= ?))", party, today).Sum(c => Ledger.ToBase(c.L("amount"), c.L("rate")));
}
