namespace LedgerNext;

/// <summary>
/// «نقطة البيع»: selling at a counter, in shifts. What is sold is an ordinary invoice and what moves cash an ordinary voucher, so every report
/// already counts them; this only decides on whose account they are written, and remembers in which shift.
/// </summary>
public static class Pos
{
    static bool installed;
    public static void AddOffice()
    {
        if (installed) return; installed = true;
        Api.Add("GET", "pos", (Api.Handler)Start); Api.Add("GET", "pos/picture", (Api.Handler)Picture); Api.Add("GET", "pos/receipt", (Api.Handler)Receipt); Api.Add("GET", "pos/slip", (Api.Handler)Slip);
        Api.Add("GET", "pos/shift", (Api.Handler)Shift); Api.Add("GET", "pos/shifts", (Api.Handler)Shifts);
        Api.Add("POST", "pos/point", (Api.Handler)SavePoint); Api.Add("POST", "pos/groups", (Api.Handler)SaveGroups);
        Api.Add("POST", "pos/open", (Api.Handler)Open); Api.Add("POST", "pos/sale", (Api.Handler)Sale); Api.Add("POST", "pos/move", (Api.Handler)Move); Api.Add("POST", "pos/close", (Api.Handler)Close);
    }

    // ---------- the points ----------

    static readonly string[] FLAGS = ["auto", "needReceipt", "blind"];
    static Row Point(Db db, long id)
    {
        var p = db.Get("SELECT * FROM pos_points WHERE id = ?", id) ?? throw new AppError("نقطة البيع غير موجودة");
        return Js.ParseRow(p.S("options")).With(new Row { ["id"] = p["id"], ["name"] = p["name"], ["active"] = p.L("active") != 0 });
    }
    static bool Mine(User u, Row p) => u.Admin || p.A("users") is var l && (l.Count == 0 || l.Contains(u.Id));
    static Row PointFor(Db db, User u, object? id)
    {
        u.Need("pos"); var p = Point(db, Int(id, "نقطة البيع", 1));
        if (!p.B("active")) throw new AppError("نقطة البيع موقوفة"); if (!Mine(u, p)) throw new AppError($"ليست لديك صلاحية على «{p.S("name")}»", 403);
        return p;
    }
    /// <summary>The cashier writing on the point's own drawer and stock, with just the rights this one paper needs.</summary>
    static User At(User u, Row p, params string[] rights) => u with { Perms = [.. u.Perms, .. rights], CashAccountId = p.L("cashId"), WarehouseId = p.L("warehouseId"), BranchId = p.N("branchId") ?? u.BranchId };
    static Row? Account(Db db, long? id) => id == null ? null : db.Get($"SELECT {Ledger.PICK} FROM accounts a LEFT JOIN parties p ON p.account_id = a.id WHERE a.id = ?", id);

    static object Start(Db db, User u, Row _)
    {
        if (!u.Can("pos_manage") && !u.Can("settings")) u.Need("pos");
        var points = db.All("SELECT id FROM pos_points ORDER BY id").Select(x => Point(db, x.L("id"))).Where(p => u.Can("settings") || (p.B("active") && Mine(u, p))).Select(p =>
        {
            var id = p["id"]; var open = db.Get("SELECT s.id, s.number, s.user_id, s.opened, s.date, s.float, us.name AS user FROM pos_shifts s LEFT JOIN users us ON us.id = s.user_id WHERE s.point_id = ? AND s.closed IS NULL", id);
            var last = db.Get("SELECT counted - handover AS v FROM pos_shifts WHERE point_id = ? AND closed IS NOT NULL ORDER BY id DESC LIMIT 1", id);
            return p.With(new Row
            {
                ["shift"] = open, ["left"] = last?["v"], ["cash"] = Account(db, p.N("cashId")), ["card"] = Account(db, p.N("cardId")), ["main"] = Account(db, p.N("mainId")), ["diff"] = Account(db, p.N("diffId")), ["customer"] = Account(db, p.N("customerId")),
                ["outAccounts"] = p.A("outs").Select(x => Account(db, x as long?)).OfType<Row>().ToList(),
            });
        }).ToList();
        var groups = Groups(db).Select(g => new Row { ["name"] = g["name"], ["color"] = g["color"], ["items"] = Tiles(db, g.A("items").OfType<long>()) }).ToList();
        return new Row { ["points"] = points, ["groups"] = groups, ["top"] = Tiles(db, Top(db)), ["users"] = u.Can("settings") ? db.All("SELECT id, name FROM users WHERE active = 1 ORDER BY id") : null };
    }
    static object SavePoint(Db db, User u, Row q)
    {
        u.Need("settings"); var id = OptId(q["id"], "نقطة البيع");
        long? Acc(string k, string name) => OptId(q[k], name) is { } a ? Ledger.Postable(db, a, name) : null;
        long? Type(string k, string kind) { var t = OptId(q[k], "نوع الفاتورة"); return t == null || db.Any("SELECT 1 FROM invoice_types WHERE id = ? AND kind = ?", t, kind) ? t : throw new AppError("نوع الفاتورة غير موجود"); }
        return db.Tx(() => Unique("اسم نقطة البيع", () =>
        {
            var name = Text(q["name"], "اسم نقطة البيع", true, 60); var active = !q.False("active");
            if (id != null && db.Any("SELECT 1 FROM pos_shifts WHERE point_id = ? AND closed IS NULL", id) && (!active || Point(db, id.Value) is var was && (was.N("cashId") != OptId(q["cashId"], "الصندوق") || was.N("warehouseId") != OptId(q["warehouseId"], "المستودع"))))
                throw new AppError("توجد وردية مفتوحة. أغلقها قبل إيقاف نقطة البيع أو تغيير صندوقها أو مستودعها");
            long cash = Acc("cashId", "الصندوق") ?? throw new AppError("اختر صندوق نقطة البيع"); long? main = Acc("mainId", "حساب التوريد"), card = Acc("cardId", "حساب البطاقات"), diff = Acc("diffId", "حساب فروقات الصندوق");
            if (cash == card || cash == main || cash == diff) throw new AppError("اختر حسابًا مختلفًا عن صندوق نقطة البيع");
            var customer = OptId(q["customerId"], "الزبون"); if (customer != null && !db.Any("SELECT 1 FROM parties WHERE account_id = ?", customer)) throw new AppError("الزبون غير موجود");
            var o = new Row
            {
                ["warehouseId"] = Trade.WarehouseFor(db, u with { WarehouseId = null }, q["warehouseId"]), ["branchId"] = Ledger.BranchFor(db, u with { BranchId = null }, q["branchId"]), ["cashId"] = cash, ["cardId"] = card, ["mainId"] = main, ["diffId"] = diff,
                ["saleType"] = Type("saleType", "sale"), ["returnType"] = Type("returnType", "sale_return"), ["customerId"] = customer, ["copies"] = Int(q["copies"] ?? 1L, "عدد النسخ", 1, 5),
                ["outs"] = q.A("outs").Select(a => (object?)Ledger.Postable(db, a)).Distinct().ToList(), ["users"] = q.A("users").Select(x => (object?)Int(x, "المستخدم", 1)).ToList(),
            };
            foreach (var f in FLAGS) o[f] = q.True(f);
            if (id == null) id = db.Insert("INSERT INTO pos_points (name, active, options) VALUES (?,?,?)", name, active, Js.Stringify(o));
            else Int(db.Run("UPDATE pos_points SET name = ?, active = ?, options = ? WHERE id = ?", name, active, Js.Stringify(o), id), "نقطة البيع", 1);
            db.Log(u, "حفظ نقطة بيع", name); return new Row { ["id"] = id };
        }));
    }

    // ---------- the item buttons ----------

    static List<Row> Groups(Db db) => db.Setting("opt_pos_groups") is var s and not "" && Js.Parse(s) is List<object?> l ? l.OfType<Row>().ToList() : [];
    static object SaveGroups(Db db, User u, Row q)
    {
        u.Need("settings");
        var all = q.A("groups").OfType<Row>().Take(60).Select(g => (object?)new Row
        {
            ["name"] = Text(g["name"], "اسم المجموعة", true, 40), ["color"] = System.Text.RegularExpressions.Regex.IsMatch(g.S("color"), "^#[0-9a-fA-F]{6}$") ? g.S("color") : "#1f5fae",
            ["items"] = g.A("items").Take(300).Select(x => (object?)Int(x, "المادة", 1)).Distinct().ToList(),
        }).ToList();
        db.Set("opt_pos_groups", Js.Stringify(all)); db.Log(u, "تعديل مجموعات نقطة البيع", $"{all.Count}"); return Ledger.OK;
    }
    /// <summary>What sold on most invoices lately, colours and sizes counted for their item, so the screen has buttons before anyone arranges any.</summary>
    static List<long> Top(Db db) => db.All("""
        SELECT COALESCE(v.parent_id, x.item_id) AS id, COUNT(*) AS n FROM (
          SELECT l.item_id FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id WHERE i.kind = 'sale' AND i.void_journal_id IS NULL AND i.date >= date(?1, '-90 days')
          UNION ALL SELECT l.item_id FROM old_lines l JOIN old_docs d ON d.id = l.doc_id WHERE d.kind = 'sale' AND d.date >= date(?1, '-90 days')) x
        JOIN items i ON i.id = x.item_id LEFT JOIN item_variants v ON v.item_id = x.item_id WHERE i.active = 1 GROUP BY 1 ORDER BY n DESC, 1 LIMIT 48
        """, Today()).Select(r => r.L("id")).ToList();
    static List<Row> Tiles(Db db, IEnumerable<long> ids) => ids.Select(id => db.Get("""
        SELECT i.id, i.code, i.name, (SELECT price FROM item_units WHERE item_id = i.id ORDER BY main DESC, factor LIMIT 1) AS price, (SELECT COUNT(*) FROM item_variants v JOIN items k ON k.id = v.item_id WHERE v.parent_id = i.id AND k.active = 1) AS variants,
          COALESCE((SELECT at + 1 FROM item_pictures WHERE item_id = i.id), (SELECT MAX(at) + 1 FROM variant_pictures WHERE parent_id = i.id), 0) AS pic FROM items i WHERE i.id = ? AND i.active = 1
        """, id)).OfType<Row>().ToList();
    static object Picture(Db db, User u, Row q)
    {
        var id = QueryId(q["id"], "المادة");
        return new Row { ["data"] = db.Val("SELECT data FROM item_pictures WHERE item_id = ?", id) ?? db.Val("SELECT data FROM variant_pictures WHERE parent_id = ? ORDER BY value_id LIMIT 1", id) ?? "" };
    }

    // ---------- shifts ----------

    static Row ShiftRow(Db db, object? id) => db.Get("SELECT * FROM pos_shifts WHERE id = ?", Int(id, "الوردية", 1)) ?? throw new AppError("الوردية غير موجودة", 404);
    static (Row Shift, Row Point) Working(Db db, User u, object? id)
    {
        u.Need("pos"); var s = ShiftRow(db, id); if (s["closed"] != null) throw new AppError($"الوردية {s["number"]} مغلقة. افتح وردية جديدة"); var p = PointFor(db, u, s["point_id"]);
        if (s.N("user_id") != u.Id && !u.Can("pos_manage")) throw new AppError("هذه الوردية لمستخدم آخر", 403);
        return (s, p);
    }
    static object Open(Db db, User u, Row q)
    {
        var p = PointFor(db, u, q["pointId"]); var key = Text(q["clientKey"], "مفتاح النموذج", true, 80); var cash = Int(q["float"], "رصيد أول الوردية");
        return db.Tx(() =>
        {
            if (db.Get("SELECT id, number FROM pos_shifts WHERE client_key = ?", key) is { } seen) return seen;
            if (db.Get("SELECT us.name FROM pos_shifts s LEFT JOIN users us ON us.id = s.user_id WHERE s.point_id = ? AND s.closed IS NULL", p["id"]) is { } open) throw new AppError($"توجد وردية مفتوحة على «{p.S("name")}» باسم {open.S("name")}");
            var n = db.Num("SELECT COALESCE(MAX(number), 0) + 1 AS n FROM pos_shifts WHERE point_id = ?", p["id"]);
            var id = db.Insert("INSERT INTO pos_shifts (client_key, point_id, number, user_id, opened, date, float) VALUES (?,?,?,?,?,?,?)", key, p["id"], n, u.Id, Now(), Today(), cash);
            db.Log(u, "فتح وردية", $"{p.S("name")} {n}: {M(cash)}"); return new Row { ["id"] = id, ["number"] = n };
        });
    }

    const string DOCS = """
        SELECT p.id AS sale, p.at, p.given, i.id, i.kind, i.number, i.date, i.gross, i.discount + (SELECT COALESCE(SUM(discount), 0) FROM invoice_lines WHERE invoice_id = i.id) AS discount, i.tax, i.total, i.paid, i.void_journal_id IS NOT NULL AS void,
          CASE WHEN i.id = p.sale_id THEN p.sale_card ELSE p.back_card END AS card, a.name AS party, us.name AS user
        FROM pos_sales p JOIN invoices i ON i.id = p.sale_id OR i.id = p.back_id LEFT JOIN accounts a ON a.id = i.account_id LEFT JOIN users us ON us.id = i.user_id WHERE p.shift_id = ? ORDER BY p.id, i.id
        """;
    const string MOVES = """
        SELECT m.kind, m.amount, m.memo, m.at, a.name AS account, j.id, j.kind AS voucher, j.number, EXISTS (SELECT 1 FROM journal r WHERE r.reverses = j.id) AS void
        FROM pos_moves m JOIN journal j ON j.id = m.journal_id JOIN accounts a ON a.id = m.account_id WHERE m.shift_id = ? ORDER BY m.journal_id
        """;
    /// <summary>What a shift took and gave. Cancelled papers do not count.</summary>
    static Row Totals(Db db, Row s)
    {
        var docs = db.All(DOCS, s["id"]).Where(d => !d.B("void")).ToList(); var moves = db.All(MOVES, s["id"]).Where(m => !m.B("void")).ToList();
        Row Sum(string kind)
        {
            var l = docs.Where(d => d.S("kind") == kind).ToList(); long S(string k) => l.Sum(d => d.L(k));
            return new Row { ["n"] = (long)l.Count, ["total"] = S("total"), ["cash"] = S("paid") - S("card"), ["card"] = S("card"), ["credit"] = S("total") - S("paid"), ["discount"] = S("discount"), ["tax"] = S("tax") };
        }
        Row sales = Sum("sale"), backs = Sum("sale_return"); long given = moves.Where(m => m.S("kind") == "in").Sum(m => m.L("amount")), taken = moves.Where(m => m.S("kind") == "out").Sum(m => m.L("amount"));
        return new Row { ["sales"] = sales, ["backs"] = backs, ["net"] = sales.L("total") - backs.L("total"), ["card"] = sales.L("card") - backs.L("card"), ["in"] = given, ["out"] = taken, ["expected"] = s.L("float") + sales.L("cash") - backs.L("cash") + given - taken };
    }
    static object Shift(Db db, User u, Row q)
    {
        var s = ShiftRow(db, QueryId(q["id"], "الوردية")); if (!u.Can("pos_manage") && s.N("user_id") != u.Id) throw new AppError("الوردية غير موجودة", 404);
        var p = Point(db, s.L("point_id")); var open = s["closed"] == null; string? Name(object? id) => db.Val("SELECT name FROM users WHERE id = ?", id) as string;
        var r = new Row
        {
            ["id"] = s["id"], ["number"] = s["number"], ["point"] = p["name"], ["pointId"] = p["id"], ["mainId"] = p["mainId"], ["user"] = Name(s["user_id"]), ["opened"] = s["opened"], ["closed"] = s["closed"], ["closedBy"] = Name(s["closed_by"]), ["float"] = s["float"],
            ["counted"] = s["counted"], ["handover"] = s["handover"], ["note"] = s["note"], ["journalId"] = s["journal_id"],
        };
        // A blind drawer: whoever counts it is not told what should be in it.
        if (open && p.B("blind") && !u.Can("pos_manage")) return r.With("blind", true);
        return r.With("totals", open ? Totals(db, s) : Js.ParseRow(s.S("totals"))).With("docs", db.All(DOCS, s["id"])).With("moves", db.All(MOVES, s["id"])).With("items", db.All("""
            SELECT t.code, t.name, l.unit_name, SUM(CASE WHEN i.kind = 'sale' THEN l.qty + l.gift ELSE 0 END) AS sold, SUM(CASE WHEN i.kind = 'sale' THEN 0 ELSE l.qty END) AS back, SUM(CASE WHEN i.kind = 'sale' THEN l.amount ELSE -l.amount END) AS amount
            FROM pos_sales p JOIN invoices i ON i.id = p.sale_id OR i.id = p.back_id JOIN invoice_lines l ON l.invoice_id = i.id JOIN items t ON t.id = l.item_id WHERE p.shift_id = ? AND i.void_journal_id IS NULL GROUP BY t.id, l.unit_name ORDER BY amount DESC
            """, s["id"]));
    }
    static object Shifts(Db db, User u, Row q)
    {
        if (!u.Can("pos_manage")) u.Need("pos"); var point = QueryId(q["pointId"], "نقطة البيع");
        return db.All("""
            SELECT s.*, p.name AS point, p.options, us.name AS user FROM pos_shifts s JOIN pos_points p ON p.id = s.point_id LEFT JOIN users us ON us.id = s.user_id
            WHERE s.date BETWEEN ? AND ? AND (? IS NULL OR s.point_id = ?) AND (? = 1 OR s.user_id = ?) ORDER BY s.id DESC LIMIT 500
            """, Day(q["from"]), Day(q["to"]), point, point, u.Can("pos_manage"), u.Id).Select(s =>
        {
            var blind = s["closed"] == null && !u.Can("pos_manage") && Js.ParseRow(s.S("options")).B("blind");
            return new Row { ["id"] = s["id"], ["number"] = s["number"], ["point"] = s["point"], ["user"] = s["user"], ["opened"] = s["opened"], ["closed"] = s["closed"], ["float"] = s["float"], ["counted"] = s["counted"], ["handover"] = s["handover"], ["totals"] = blind ? null : s["closed"] == null ? Totals(db, s) : Js.ParseRow(s.S("totals")) };
        }).ToList();
    }
    /// <summary>Cash put in or taken out without a sale: an ordinary receipt or payment voucher on the drawer.</summary>
    static object Move(Db db, User u, Row q)
    {
        var (s, p) = Working(db, u, q["shiftId"]); var kind = OneOf(q["kind"], ["in", "out"], "النوع"); var account = Int(q["accountId"], "الحساب", 1); var amount = Int(q["amount"], "المبلغ", 1); var memo = Text(q["memo"], "البيان", false);
        // What the office listed for this point needs no right of its own.
        var listed = p.A("outs").Contains(account) || account == p.N("mainId"); string right = kind == "in" ? "receipt" : "payment"; if (!listed) u.Need(right);
        return db.Tx(() =>
        {
            var r = (Row)Ledger.AddVoucher(db, listed ? At(u, p, right, "all_accounts") : At(u, p), new Row { ["kind"] = right, ["clientKey"] = q["clientKey"], ["date"] = Today(), ["memo"] = memo, ["lines"] = new List<object?> { new Row { ["accountId"] = account, ["amount"] = amount, ["memo"] = memo } } });
            if (!r.True("repeated")) db.Run("INSERT INTO pos_moves (journal_id, shift_id, kind, amount, account_id, memo, at) VALUES (?,?,?,?,?,?,?)", r["id"], s["id"], kind, amount, account, memo, Now());
            return r;
        });
    }
    static long Differences(Db db, Row p)
    {
        const string NAME = "فروقات الصندوق"; if (p.N("diffId") is { } own) return own;
        if (db.Val("SELECT id FROM accounts a WHERE name = ? AND active = 1 AND NOT EXISTS (SELECT 1 FROM accounts c WHERE c.parent_id = a.id) ORDER BY id LIMIT 1", NAME) is long id) return id;
        var root = db.Val("SELECT id FROM accounts WHERE parent_id IS NULL AND kind = 'expense' ORDER BY code LIMIT 1") as long? ?? throw new AppError("اختر حساب فروقات الصندوق في بطاقة نقطة البيع");
        return Company.InsertAccount(db, root, Ledger.NextCode(db, root), NAME, "expense");
    }
    static object Close(Db db, User u, Row q)
    {
        var id = Int(q["shiftId"], "الوردية", 1); long counted = Int(q["counted"], "المبلغ المعدود"), over = Int(q["handover"] ?? 0L, "المبلغ المورد", 0, counted); var note = Text(q["note"], "ملاحظة", false);
        return db.Tx(() =>
        {
            var was = ShiftRow(db, id); if (was["closed"] != null && was.L("counted") == counted && was.L("handover") == over && was.N("closed_by") == u.Id) return Shift(db, u, new Row { ["id"] = id }); // the answer to the first try was lost
            var (s, p) = Working(db, u, id); var t = Totals(db, s); long expected = t.L("expected"), off = counted - expected, cash = p.L("cashId"); long? journal = null; var lines = new List<object?>();
            void Add(long account, long v, string memo) { if (v != 0) lines.Add(new Row { ["accountId"] = account, ["debit"] = Math.Max(v, 0), ["credit"] = Math.Max(-v, 0), ["memo"] = memo }); }
            if (off != 0) { var word = off > 0 ? "زيادة في الصندوق" : "عجز في الصندوق"; Add(cash, off, word); Add(Differences(db, p), -off, word); }
            if (over > 0) { Add(p.N("mainId") ?? throw new AppError("حدد حساب التوريد في بطاقة نقطة البيع"), over, "توريد من نقطة البيع"); Add(cash, -over, "توريد إلى الصندوق الرئيسي"); }
            if (lines.Count > 0) journal = ((Row)Ledger.AddVoucher(db, At(u, p, "journal"), new Row { ["kind"] = "journal", ["clientKey"] = $"pos-close-{id}", ["date"] = Today(), ["memo"] = $"إغلاق وردية {s["number"]} - {p.S("name")}", ["lines"] = lines })).N("id");
            db.Run("UPDATE pos_shifts SET closed = ?, closed_by = ?, counted = ?, expected = ?, handover = ?, note = ?, journal_id = ?, totals = ? WHERE id = ?", Now(), u.Id, counted, expected, over, note, journal, Js.Stringify(t), id);
            db.Log(u, "إغلاق وردية", $"{p.S("name")} {s["number"]}: المتوقع {M(expected)}، المعدود {M(counted)}"); return Shift(db, u, new Row { ["id"] = id });
        });
    }

    // ---------- selling ----------

    public static Row? Known(Db db, string key) => db.Get("SELECT i.id, i.number FROM pos_sales p JOIN invoices i ON i.id = COALESCE(p.sale_id, p.back_id) WHERE p.client_key = ?", key);

    /// <summary>The lines of a sold invoice that can still come back, each serial number by itself.</summary>
    static List<Row> Left(Db db, Row i)
    {
        var all = new List<Row>();
        foreach (var l in db.All("SELECT l.*, t.name, t.code, t.track FROM invoice_lines l JOIN items t ON t.id = l.item_id WHERE l.invoice_id = ? ORDER BY l.id", i["id"]))
        {
            // What was really paid for the line: its own discount, and its share of the invoice's.
            var own = l.L("amount") - (i.L("gross") > 0 ? MulDiv(i.L("discount"), l.L("amount"), i.L("gross")) : 0);
            var back = db.All("SELECT r.qty, r.serial FROM pos_returns r JOIN invoices v ON v.id = r.invoice_id WHERE r.line_id = ? AND v.void_journal_id IS NULL", l["id"]); long done = back.Sum(b => b.L("qty")), qty = l.L("qty");
            if (done >= qty) continue;
            Row Part(long left, string serial) => new() { ["lineId"] = l["id"], ["itemId"] = l["item_id"], ["name"] = l["name"], ["code"] = l["code"], ["unitId"] = l["unit_id"], ["unit_name"] = l["unit_name"], ["price"] = l["price"], ["tax_bp"] = l["tax_bp"], ["qty"] = qty, ["done"] = done, ["left"] = left, ["off"] = AmountOf(qty, l.L("price")) - own, ["serial"] = serial, ["track"] = l["track"] };
            if (l.S("track") == "serial") foreach (var x in db.All("SELECT code FROM lot_moves WHERE line_id = ? ORDER BY id", l["id"]).Select(x => x.S("code")).Where(c => c != "" && !back.Any(b => b.S("serial") == c)).Take((int)Math.Min(1000, (qty - done) / 1000))) all.Add(Part(1000, x));
            else all.Add(Part(qty - done, ""));
        }
        return all;
    }
    static Row Sold(Db db, User u, string where, object? v)
    {
        var i = db.Get($"SELECT i.*, a.name AS party FROM invoices i LEFT JOIN accounts a ON a.id = i.account_id WHERE i.kind = 'sale' AND {where}", v); if (i == null || (u.BranchId != null && i.N("branch_id") != u.BranchId)) throw new AppError("لا توجد فاتورة مبيع بهذا الرقم", 404);
        if (i["void_journal_id"] != null) throw new AppError($"الفاتورة {i["number"]} ملغاة"); if (i.L("currency_id") != 1) throw new AppError("المرتجع من نقطة البيع للفواتير بالعملة الأساسية فقط"); return i;
    }
    static object Receipt(Db db, User u, Row q)
    {
        u.Need("pos_return"); var i = Sold(db, u, "i.number = ?", QueryId(q["number"], "رقم الفاتورة")); var left = Left(db, i); if (left.Count == 0) throw new AppError($"كل مواد الفاتورة {i["number"]} مرتجعة من قبل");
        return new Row { ["id"] = i["id"], ["number"] = i["number"], ["date"] = i["date"], ["account"] = Account(db, i.N("account_id")), ["unpaid"] = i.L("total") - i.L("paid"), ["tax_included"] = i.L("tax_included") != 0, ["lines"] = left };
    }

    /// <summary>One basket: what is sold, what comes back, and how the difference is paid. Written as a sale invoice, a return, or both together.</summary>
    static object Sale(Db db, User u, Row q)
    {
        u.Need("pos"); var key = Text(q["clientKey"], "مفتاح النموذج", true, 70); var hash = Ledger.RequestHash(q);
        return db.Tx(() =>
        {
            if (db.Get("SELECT id, request_hash FROM pos_sales WHERE client_key = ?", key) is { } seen)
            {
                if (seen.S("request_hash") != hash) throw new AppError("حُفظت هذه الفاتورة من قبل بمحتوى مختلف");
                return ((Row)Answer(db, seen.L("id"))).With("repeated", true);
            }
            var (s, p) = Working(db, u, q["shiftId"]); var date = Day(q["date"]); var account = OptId(q["accountId"], "الزبون");
            // A sale kept while the server was away carries the day it was made on, within its shift.
            if (date != Today() && (string.CompareOrdinal(date, s.S("date")) < 0 || string.CompareOrdinal(date, Today()) > 0)) throw new AppError("تاريخ الفاتورة خارج الوردية");
            long cash = Signed(q["cash"]), card = Signed(q["card"]), credit = Signed(q["credit"]), due = cash + card + credit, given = Int(q["given"] ?? 0L, "المبلغ المستلم");
            if (new[] { cash, card, credit }.Any(v => v != 0 && Math.Sign(v) != Math.Sign(due))) throw new AppError("طرق الدفع متعارضة"); if (credit != 0 && account == null) throw new AppError("اختر الزبون للبيع على الحساب");
            var lines = q.A("lines").OfType<Row>().ToList(); var backs = q.A("backs").OfType<Row>().ToList(); if (lines.Count + backs.Count == 0) throw new AppError("أضف مادة واحدة على الأقل");
            if (backs.Count > 0) u.Need("pos_return");
            var warnings = new List<object?>(); long? sale = null, back = null; long total = 0;
            Row Save(string kind, List<Row> rows, Row more, Trade.Split split, params string[] rights)
            {
                var input = new Row { ["kind"] = kind, ["clientKey"] = $"{key}:{kind}", ["date"] = date, ["typeId"] = p[kind == "sale" ? "saleType" : "returnType"], ["pay"] = split.Paid(1_000_000_000) < 1_000_000_000 ? "credit" : "cash", ["accountId"] = account, ["branchId"] = p["branchId"], ["warehouseId"] = p["warehouseId"], ["memo"] = q["memo"], ["split"] = split, ["lines"] = rows.Cast<object?>().ToList() }.With(more);
                if (!Api.Try(db, At(u, p, [kind, "back_date", .. rights]), "POST", "invoices", input, out var r) || r is not Row saved) throw new AppError("تعذر حفظ الفاتورة");
                warnings.AddRange(saved["warnings"] is System.Collections.IEnumerable w ? w.Cast<object?>() : []); return saved;
            }
            if (backs.Count > 0)
            {
                var more = new Row { ["taxIncluded"] = q["taxIncluded"] }; var from = new List<(long Line, long Qty, string Serial)>(); List<Row> rows; string[] rights = [];
                if (OptId(q["returnOf"], "الفاتورة") is { } of)
                {
                    var i = Sold(db, u, "i.id = ?", of); var left = Left(db, i); more = new Row { ["taxIncluded"] = i.L("tax_included") != 0, ["memo"] = $"مرتجع من فاتورة {i["number"]}" }; rights = ["tax_edit"]; // at the rate it was sold with
                    rows = backs.Select(b =>
                    {
                        var qty = Int(b["qty"], "الكمية", 1); var serial = b.S("serial"); var l = left.FirstOrDefault(x => Equals(x["lineId"], b["lineId"]) && x.S("serial") == serial) ?? throw new AppError("المادة ليست في الفاتورة أو أُرجعت من قبل");
                        if (qty > l.L("left")) throw new AppError($"{l.S("name")}: الباقي للإرجاع {M(l.L("left"))} فقط"); from.Add((l.L("lineId"), qty, serial)); long done = l.L("done"), all = l.L("qty"); l["left"] = l.L("left") - qty; if (serial == "") l["done"] = done + qty;
                        var lots = db.All("SELECT DISTINCT expiry FROM lot_moves WHERE line_id = ? AND expiry <> ''", l["lineId"]);
                        return new Row { ["itemId"] = l["itemId"], ["unitId"] = l["unitId"], ["qty"] = qty, ["price"] = l["price"], ["discount"] = Math.Clamp(MulDiv(l.L("off"), done + qty, all) - MulDiv(l.L("off"), done, all), 0, AmountOf(qty, l.L("price"))), ["taxBp"] = l["tax_bp"], ["serials"] = serial != "" ? new List<object?> { serial } : null, ["expiry"] = lots.Count > 0 ? lots[0]["expiry"] : null };
                    }).ToList();
                }
                else
                {
                    if (p.B("needReceipt") && !u.Can("pos_manage")) throw new AppError("المرتجع في هذه النقطة برقم الفاتورة فقط");
                    var type = Types.Of(db, u, "sale_return", p["returnType"]);
                    rows = backs.Select(b => new Row { ["itemId"] = b["itemId"], ["unitId"] = b["unitId"], ["qty"] = b["qty"], ["price"] = b["price"], ["discount"] = b["discount"], ["taxBp"] = b["taxBp"] }).ToList();
                    foreach (var r in rows)
                    {
                        var l = DocLine.Read(db, r); if (l.Item.S("track") != "none") throw new AppError($"{l.Name}: أرجعها برقم الفاتورة لأن لها صلاحية أو رقمًا تسلسليًا");
                        if (!u.Can("price") && !Pricing.Listed(db, l, account, date, type.N("levelId"))) throw new AppError($"{l.Name}: ليست لديك صلاحية لإرجاعها بغير سعرها", 403);
                    }
                }
                var r0 = Save("sale_return", rows, more, due < 0 ? new(t => t + credit, -card, p.N("cardId")) : new(t => t, 0, null), rights); back = r0.N("id"); total -= r0.L("total");
                foreach (var (line, qty, serial) in from) db.Run("INSERT INTO pos_returns (line_id, invoice_id, qty, serial) VALUES (?,?,?,?)", line, back, qty, serial);
            }
            if (lines.Count > 0)
            {
                var r = Save("sale", lines.Select(l => new Row(l).Without("orderLineId")).ToList(), new Row { ["discount"] = q["discount"], ["taxIncluded"] = q["taxIncluded"] }, due >= 0 ? new(t => t - credit, card, p.N("cardId")) : new(t => t, 0, null)); sale = r.N("id"); total += r.L("total");
            }
            if (total != due) throw new AppError($"المبلغ المدفوع لا يساوي الصافي {M(total)}. راجع الأسعار ثم أعد الدفع");
            var id = db.Insert("INSERT INTO pos_sales (client_key, request_hash, shift_id, sale_id, back_id, sale_card, back_card, given, user_id, at) VALUES (?,?,?,?,?,?,?,?,?,?)", key, hash, s["id"], sale, back, due > 0 ? card : 0, due < 0 ? -card : 0, given, u.Id, Now());
            return ((Row)Answer(db, id)).With("warnings", warnings).With("repeated", false);
        });
    }
    static long Signed(object? v) => Int(v ?? 0L, "المبلغ", -LIMIT);
    static object Answer(Db db, long id)
    {
        var r = db.Get("SELECT p.id AS sale, a.id, a.number, b.id AS backId, b.number AS backNumber FROM pos_sales p LEFT JOIN invoices a ON a.id = p.sale_id LEFT JOIN invoices b ON b.id = p.back_id WHERE p.id = ?", id)!;
        // The waiting list opens a paper by its number: the sale's, or the return's when nothing was sold.
        return r["id"] != null ? r.With("warnings", new List<object?>()) : new Row { ["sale"] = r["sale"], ["id"] = r["backId"], ["number"] = r["backNumber"], ["backId"] = r["backId"], ["backNumber"] = r["backNumber"], ["warnings"] = new List<object?>() };
    }
    /// <summary>A receipt again, as it was printed.</summary>
    static object Slip(Db db, User u, Row q)
    {
        u.Need("pos"); var p = db.Get("SELECT p.*, s.user_id AS cashier, t.name AS point, us.name AS user FROM pos_sales p JOIN pos_shifts s ON s.id = p.shift_id JOIN pos_points t ON t.id = s.point_id LEFT JOIN users us ON us.id = p.user_id WHERE p.id = ?", QueryId(q["sale"], "الإيصال")) ?? throw new AppError("الإيصال غير موجود", 404);
        if (!u.Can("pos_manage") && p.N("cashier") != u.Id) throw new AppError("الإيصال غير موجود", 404);
        Row? Doc(object? id) => id == null ? null : db.Get("SELECT i.*, a.name AS party FROM invoices i LEFT JOIN accounts a ON a.id = i.account_id WHERE i.id = ?", id);
        List<Row> Lines(Row? d) => d == null ? [] : db.All("SELECT t.code, t.name, l.unit_name, l.qty, l.gift, l.price, l.discount, l.amount FROM invoice_lines l JOIN items t ON t.id = l.item_id WHERE l.invoice_id = ? ORDER BY l.id", d["id"]);
        Row? a = Doc(p["sale_id"]), b = Doc(p["back_id"]); long Of(Row? d, string k) => d?.L(k) ?? 0; long due = Of(a, "total") - Of(b, "total"), card = p.L("sale_card") - p.L("back_card"), credit = Of(a, "total") - Of(a, "paid") - (Of(b, "total") - Of(b, "paid"));
        return new Row
        {
            ["number"] = a?["number"], ["back"] = b?["number"], ["date"] = (a ?? b)!["date"], ["at"] = p["at"], ["user"] = p["user"], ["point"] = p["point"], ["party"] = (a ?? b)!["party"], ["lines"] = Lines(a), ["backs"] = Lines(b), ["discount"] = Of(a, "discount"), ["tax"] = Of(a, "tax") - Of(b, "tax"),
            ["sold"] = Of(a, "total"), ["returned"] = Of(b, "total"), ["total"] = due, ["cash"] = due - card - credit, ["card"] = card, ["credit"] = credit, ["given"] = p["given"], ["void"] = (a ?? b)!["void_journal_id"] != null, ["copy"] = true,
        };
    }
}
