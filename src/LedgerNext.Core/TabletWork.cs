namespace LedgerNext;

/// <summary>What tablets send: documents, vouchers and customers. Each is saved once, however often it is sent.</summary>
public static partial class Tablets
{
    /// <summary>A decimal from the app, in thousandths.</summary>
    static long Milli(object? v, string name, long min = 0)
    {
        var d = v switch { null => 0m, long l => l, double x when double.IsFinite(x) && Math.Abs(x) < 1e9 => (decimal)x, _ => throw new AppError($"قيمة غير صحيحة: {name}") };
        return Int((long)Math.Round(d * 1000, MidpointRounding.AwayFromZero), name, min);
    }
    static long Id(object? v, string name) => v is string s && long.TryParse(s, out var n) && n > 0 ? n : v is long l and > 0 ? l : throw new AppError($"قيمة غير صحيحة: {name}");
    /// <summary>The day it was written on the tablet, which may be days before it arrives. A clock that runs ahead counts as today.</summary>
    static string Written(Row d)
    {
        var day = d.S("documentDate") is { Length: 10 } chosen ? Day(chosen) : Time(d["createdAtDevice"]) is { } t ? DateTimeOffset.FromUnixTimeMilliseconds(t).LocalDateTime.ToString("yyyy-MM-dd") : Today();
        return string.CompareOrdinal(day, Today()) > 0 ? Today() : day;
    }
    /// <summary>
    /// The goods are already with the customer, so a price or a debt the salesperson was not allowed is saved and shown to the office, not refused.
    /// Being allowed to make this kind of document at all, and the warehouse, branch and cash box, still hold.
    /// </summary>
    static User Trusted(User u) => u with { Perms = [.. u.Perms, "price", "discount", "below_cost", "credit_over", "back_date", "tax_edit", "cost", "quantity"], MaxDiscount = null };

    static (string Kind, Row? Type) KindOf(Db db, Caller c, long type)
    {
        if (OTHER.FirstOrDefault(o => o.Id == type) is { Kind: not null } o) { if (!Picked(c.Device, "types", type)) throw new AppError($"«{o.Name}» غير مسموح على هذا الجهاز", 403); return (o.Kind, null); }
        var t = Types.For(db, c.User).FirstOrDefault(t => t.L("id") == type && t.B("active")) ?? throw new AppError("نوع الفاتورة غير متاح لهذا المستخدم", 403);
        if (!Picked(c.Device, "types", type)) throw new AppError($"«{t.S("name")}» غير مسموح على هذا الجهاز", 403);
        return (t.S("kind"), t);
    }
    /// <summary>A customer of this salesperson, or null for a cash sale.</summary>
    static long? Customer(Db db, Caller c, object? v, bool supplier)
    {
        var id = Id(v, "العميل"); if (id == CASH_CUSTOMER) return null;
        if (!db.Any($"SELECT 1 FROM parties p WHERE p.account_id = ? AND (p.kind = 'supplier' OR {Sees(db, c)})", id)) throw new AppError(supplier ? "المورد غير موجود" : "العميل غير موجود ضمن عملاء هذا المندوب");
        return id;
    }
    static (long Id, string Title, long Total, List<string> Notes) Document(Db db, Caller c, Row d, string key)
    {
        var (kind, type) = KindOf(db, c, Id(d["invoiceTypeId"], "نوع الفاتورة")); var date = Written(d); var u = Trusted(c.User); var notes = new List<string>(); var warehouse = WarehouseOf(db, c, type); var memo = d.S("note").Trim() is var m && m.Length > 255 ? m[..255] : m;
        c.User.Need(kind switch { "transfer" => "stock", "sale_order" or "quote" => "order", "purchase_order" => "purchase", _ => kind });
        var lines = Lst(d["lines"], "مواد").Select(l => new Row { ["itemId"] = Id(l["itemId"], "المادة"), ["unitId"] = Id(l["unitId"], "الوحدة"), ["qty"] = Milli(l["quantity"], "الكمية"), ["price"] = Milli(l["price"], "السعر"), ["discount"] = Milli(l["discount"], "الخصم"), ["gift"] = Milli(l["bonus"], "الهدية"), ["note"] = l.S("note").Length > 200 ? l.S("note")[..200] : l.S("note") }).ToList();
        var input = new Row { ["clientKey"] = key, ["kind"] = kind, ["date"] = date, ["memo"] = memo, ["warehouseId"] = warehouse, ["branchId"] = db.Val("SELECT branch_id FROM warehouses WHERE id = ?", warehouse), ["lines"] = lines.Cast<object?>().ToList(), ["discount"] = Milli(d["discount"], "الخصم") };
        if (kind == "transfer")
        {
            input.With(new Row { ["type"] = "transfer", ["toWarehouseId"] = Id(d["storeInId"], "المستودع المستلم") });
            notes.AddRange(((Row)Trade.StockDoc(db, u, input)).A("warnings").OfType<string>());
            return (0, $"مناقلة، {lines.Count} مادة", 0, notes);
        }
        var account = Customer(db, c, d["customerId"], kind.StartsWith("purchase")); input["accountId"] = account;
        // The tablet printed a total without adding tax to it, and that is what was agreed.
        if (Options.Tax(db).B("enabled")) input["taxIncluded"] = true;
        if (kind is "sale" or "sale_order" or "quote")
            try { Pricing.Check(db, c.User, lines.Select(l => DocLine.Read(db, l)).ToList(), input.L("discount"), account, date, null, type?.N("levelId")); } catch (AppError e) { notes.Add(e.Message); }
        if (kind is "sale_order" or "quote" or "purchase_order")
        {
            var o = (Row)Orders.Save(db, u, input); return (ORDER + o.L("id"), $"{OTHER.First(x => x.Kind == kind).Name} {o["number"]}", db.Num("SELECT total FROM orders WHERE id = ?", o["id"]), notes);
        }
        input["typeId"] = type!["id"];
        var pay = d.N("paymentType") ?? (account == null ? 1 : 2);
        if (pay != 2) input["pay"] = "cash"; else if (account != null) input["pay"] = "credit";
        if (pay == 3) input.With(new Row { ["pay"] = "credit", ["paid"] = Milli(d["paidAmount"], "المدفوع", 1) });
        var r = (Row)Trade.AddInvoice(db, u, input); if (r["warnings"] is IEnumerable<string> w) notes.AddRange(w);
        return (r.L("id"), $"فاتورة {type.S("name")} {r["number"]}", r.L("total"), notes);
    }
    static (long Id, string Title, long Total, List<string> Notes) Voucher(Db db, Caller c, Row v, string key)
    {
        var kind = OneOf(v["kind"], ["receipt", "payment"], "نوع السند"); var receipt = kind == "receipt"; c.User.Need(kind);
        if (!Picked(c.Device, "vouchers", receipt ? 1 : 2)) throw new AppError("هذا السند غير مسموح على هذا الجهاز", 403);
        var u = c.User with { Perms = [.. c.User.Perms, "back_date"] }; var date = Written(v); long amount = Milli(v["amount"], "المبلغ", 1), discount = Milli(v["discount"], "الحسم");
        var party = v.S("customerId") is not ("" or "0") ? Customer(db, c, v["customerId"], !receipt) ?? throw new AppError("الزبون النقدي ليس له حساب يُسجَّل عليه السند. اختر زبونًا باسمه") : Id(v["accountId"], "الحساب"); var name = db.Val("SELECT name FROM accounts WHERE id = ?", party) as string;
        var input = new Row { ["clientKey"] = key, ["kind"] = kind, ["date"] = date, ["memo"] = v.S("note").Trim() is var m && m.Length > 255 ? m[..255] : m, ["discount"] = discount, ["branchId"] = db.Val("SELECT branch_id FROM warehouses WHERE id = ?", WarehouseOf(db, c)), ["lines"] = new List<object?> { new Row { ["accountId"] = party, ["amount"] = amount } } };
        if (u.CashAccountId == null && u.Can("all_accounts") && v.S("cashAccountId") is not ("" or "0")) input["cashAccountId"] = Id(v["cashAccountId"], "الصندوق");
        if (v.S("paymentMethod") == "cheque")
            input["cheques"] = new List<object?> { new Row { ["number"] = v.S("chequeNumber"), ["bank"] = v.S("chequeBank"), ["owner"] = v.S("chequeOwner"), ["due"] = v.S("chequeDueDate"), ["amount"] = amount } };
        var r = (Row)Ledger.AddVoucher(db, u, input);
        return (r.L("id"), $"{(receipt ? "سند قبض" : "سند دفع")} {r["number"]} - {name}", amount, []);
    }
    static (long Id, string Title, long Total, List<string> Notes) Entry(Db db, Caller c, Row j, string key)
    {
        var lines = Lst(j["lines"], "أسطر").Select(l => new Row { ["accountId"] = Id(l["accountId"], "الحساب"), ["debit"] = Milli(l["debit"], "المدين"), ["credit"] = Milli(l["credit"], "الدائن"), ["memo"] = l.S("description") }).ToList();
        var r = (Row)Ledger.AddVoucher(db, c.User with { Perms = [.. c.User.Perms, "back_date"] }, new Row { ["clientKey"] = key, ["kind"] = "journal", ["date"] = Written(j), ["memo"] = j.S("notes"), ["lines"] = lines.Cast<object?>().ToList() });
        return (r.L("id"), $"سند قيد {r["number"]}", lines.Sum(l => l.L("debit")), []);
    }

    /// <summary>Saves a batch one by one. What is refused is kept with its reason, so the office sees it too.</summary>
    public static Row Push(Db db, Caller c, string what, Row input)
    {
        if (!c.Signed) throw new TabletError("سجّل الدخول لإرسال البيانات", 403, "sign_in_required");
        var list = input.A(what).OfType<Row>().ToList(); if (list.Count is 0 or > 100) throw new AppError("أرسل بين مستند واحد و100 مستند في الدفعة");
        var results = new List<Row>(); long saved = 0, again = 0, refused = 0;
        foreach (var d in list)
        {
            var given = d.S("clientKey"); if (given.Length is 0 or > 70) { refused++; results.Add(new Row { ["clientKey"] = given, ["status"] = "Rejected", ["error"] = "مفتاح المستند غير صحيح" }); continue; }
            var key = $"t:{given}"; string status; string? error = null;
            lock (db.Gate)
            {
                void Keep(string s, long? id, string note, string title, long total) => db.Run("""
                    INSERT INTO dist_docs (client_key, kind, ref, status, note, title, total, device_id, user_id, at, sent) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)
                    ON CONFLICT (client_key) DO UPDATE SET ref = ?3, status = ?4, note = ?5, title = ?6, total = ?7, device_id = ?8, user_id = ?9, at = ?10, sent = ?11, tries = tries + 1, seen = CASE WHEN note = ?5 AND status = ?4 THEN seen ELSE 0 END
                    """, key, what, id, s, note, title, total, c.DeviceId, c.User.Id, Now(), s == "saved" ? "" : Js.Stringify(d) is var sent && sent.Length > 100_000 ? "" : sent);
                if (db.Any("SELECT 1 FROM dist_docs WHERE client_key = ? AND status = 'saved'", key)) { status = "Duplicate"; again++; }
                else try
                {
                    db.Tx(() => { var r = what switch { "documents" => Document(db, c, d, key), "vouchers" => Voucher(db, c, d, key), _ => Entry(db, c, d, key) }; Keep("saved", r.Id, string.Join("\n", r.Notes.Distinct()), r.Title, r.Total); });
                    status = "Inserted"; saved++;
                }
                catch (AppError e)
                {
                    status = "Rejected"; error = e.Message; refused++;
                    var party = long.TryParse(d.S("customerId"), out var p) ? db.Val("SELECT name FROM accounts WHERE id = ?", p) as string : null;
                    Keep("refused", null, e.Message, $"{(what == "documents" ? "مستند" : what == "vouchers" ? "سند" : "قيد")}{(party == null ? "" : $" - {party}")}", 0);
                }
            }
            results.Add(new Row { ["clientKey"] = given, ["status"] = status, ["error"] = error });
        }
        return new Row { ["results"] = results, ["insertedCount"] = saved, ["duplicateCount"] = again, ["rejectedCount"] = refused };
    }

    // ---------- customers ----------

    public static Row NewParty(Db db, Caller c, string kind, Row input) => db.Tx(() =>
    {
        c.User.Need("parties"); var name = Text(input["name"], "الاسم");
        if (db.Val("SELECT a.id FROM accounts a JOIN parties p ON p.account_id = a.id WHERE a.name = ? AND p.kind = ? AND a.active = 1", name, kind) is long found) return new Row { ["id"] = Str(found), ["existing"] = true };
        var tier = long.TryParse(input.S("priceTierId"), out var t) && t - 100_000_000 is var level and > 0 && db.Any("SELECT 1 FROM price_levels WHERE id = ?", level) ? (long?)level : null;
        var card = new Row { ["kind"] = kind, ["name"] = name, ["latin"] = input.S("latinName"), ["mobile"] = input.S("mobile"), ["phone"] = input.S("phone"), ["address"] = input.S("address"), ["priceLevelId"] = tier };
        if (kind == "customer")
        {
            // The new customer goes where this salesperson's customers are, or he would not see him again.
            var links = PlanOf(db, c) is { } plan ? db.All("SELECT agent_id, group_id FROM dist_links WHERE plan_id = ?", plan) : [];
            card["groupId"] = long.TryParse(input.S("regionId"), out var g) && db.Any("SELECT 1 FROM party_groups WHERE id = ?", g) ? g : c.Device.N("group_id") ?? links.Select(l => l.N("group_id")).FirstOrDefault(x => x != null);
            card["agentId"] = c.Device.N("agent_id") ?? links.Select(l => l.N("agent_id")).FirstOrDefault(x => x != null);
        }
        var id = ((Row)Ledger.SaveParty(db, c.User, card)).L("id");
        if (kind == "customer" && PlanOf(db, c) is { } own && !db.Any($"SELECT 1 FROM parties p WHERE p.account_id = ? AND {Sees(db, c)}", id)) db.Run("INSERT INTO dist_links (plan_id, account_id) VALUES (?,?)", own, id);
        return new Row { ["id"] = Str(id), ["existing"] = false };
    });
    public static Row EditParty(Db db, Caller c, long id, Row input) => db.Tx(() =>
    {
        c.User.Need("parties"); Customer(db, c, Str(id), false);
        string name = Text(input["name"], "الاسم"), phone = Text(input["phone"], "الهاتف", false, 60), mobile = Text(input["mobile"], "الجوال", false, 60), address = Text(input["address"], "العنوان", false);
        db.Run("UPDATE accounts SET name = ?, search = ? WHERE id = ?", name, Fold($"{db.Val("SELECT code FROM accounts WHERE id = ?", id)} {name}"), id);
        db.Run("UPDATE parties SET phone = ?, mobile = ?, address = ? WHERE account_id = ?", phone, mobile, address, id); db.Log(c.User, "تعديل بطاقة من جهاز", name);
        return new Row { ["updated"] = true };
    });

    // ---------- live questions ----------

    static double Money(long v) => v / 1000.0;
    public static Row Statement(Db db, Caller c, long id, Row q, bool customer)
    {
        if (!SeesStatement(db, c.User)) throw new AppError("ليست لديك صلاحية على كشف الحساب", 403);
        if (!db.Any($"SELECT 1 FROM parties p WHERE p.account_id = ? AND (p.kind = 'supplier' OR {Sees(db, c)})", id) && (customer || !c.User.Can("reports"))) throw new AppError("الحساب غير موجود", 404);
        string from = Day(q["from"]), to = Day(q["to"]);
        var s = (Row)Ledger.Statement(db, c.User with { Perms = [.. c.User.Perms, "reports"] }, new Row { ["accountId"] = Str(id), ["from"] = from, ["to"] = to, ["detail"] = q.S("detailed") == "true" ? "1" : "" }); var lines = (List<Row>)s["lines"]!;
        return new Row
        {
            ["customerId"] = Str(id), ["customerName"] = ((Row)s["account"]!)["name"], ["from"] = from, ["to"] = to, ["openingBalance"] = Money(s.L("opening")), ["totalDebit"] = Money(lines.Sum(l => l.L("debit"))), ["totalCredit"] = Money(lines.Sum(l => l.L("credit"))), ["closingBalance"] = Money(s.L("closing")),
            ["lines"] = lines.Select(l => new Row
            {
                ["date"] = $"{l["date"]}T00:00:00", ["documentType"] = l["type"] ?? l.S("kind") switch { "receipt" => "سند قبض", "payment" => "سند دفع", "journal" => "سند قيد", "cheque" => "حركة شيك", "reversal" => "إلغاء", _ => "" }, ["documentNumber"] = $"{l["number"]}", ["description"] = l.S("line_memo") != "" ? l["line_memo"] : l["memo"],
                ["debit"] = Money(l.L("debit")), ["credit"] = Money(l.L("credit")), ["balance"] = Money(l.L("balance")), ["invoiceId"] = l.N("invoice_id") is { } i ? Str(i) : l.N("old_id") is { } o ? Str(OLD + o) : null, ["batchId"] = Str(l.L("journal_id")),
                ["items"] = (l["items"] as List<Row>)?.Select(x => new Row { ["itemName"] = x["name"], ["unitName"] = x["unit_name"], ["quantity"] = Money(x.L("qty")), ["price"] = Money(x.L("price")), ["total"] = Money(x.L("amount")), ["freeQuantity"] = Money(x.L("gift")) }).ToList(),
            }).ToList(),
        };
    }
    static readonly Dictionary<string, string> NAMES = new() { ["sale"] = "SalesInvoice", ["sale_return"] = "SalesReturn", ["purchase"] = "PurchaseInvoice", ["purchase_return"] = "PurchaseReturn", ["sale_order"] = "SalesOrder", ["quote"] = "SalesOrder", ["purchase_order"] = "SalesOrder" };
    static Row Gain(long cost, long profit, long net) => new() { ["cost"] = Money(cost), ["profit"] = Money(profit), ["marginPercent"] = net == 0 ? null : Math.Round(profit * 100.0 / net, 2), ["estimatedLines"] = 0L, ["unknownCostLines"] = 0L };
    static Row Operation(Row d, bool profit)
    {
        var kind = d.S("kind"); long net = d.L("net"), paid = d.L("paid"); var order = d.S("src") == "o" || kind == "sale_order";
        return new Row
        {
            ["id"] = Str(d.L("id")), ["number"] = $"{d["number"]}", ["kind"] = NAMES[kind], ["typeId"] = Str(d.L("type_id")), ["typeName"] = d["type_name"], ["partyName"] = d["party"], ["at"] = d["at"], ["total"] = Money(d.L("total")), ["discount"] = Money(d.L("discount")), ["net"] = Money(net),
            ["paymentStatus"] = order ? "NotApplicable" : paid >= net ? "Paid" : paid > 0 ? "Partial" : "Unpaid", ["paidAmount"] = Money(paid), ["syncStatus"] = d.B("from_tablet") ? "Synced" : "Desktop", ["posted"] = true, ["orderStatus"] = order ? "Pending" : null, ["crystalStatus"] = null, ["createdBy"] = d["user"] ?? "", ["profit"] = profit && !order ? Gain(d.L("cost"), d.L("profit"), net) : null,
        };
    }
    static List<Row> Found(Db db, Caller c, string from, string where, params object?[] more) => db.All($"SELECT d.*, COALESCE(a.name, 'زبون نقدي') AS party, s.name AS user FROM ({Documents(db, c)}) d LEFT JOIN accounts a ON a.id = d.account_id LEFT JOIN users s ON s.id = d.user_id WHERE {where} ORDER BY d.id DESC", Args(from, more));
    public static Row Daily(Db db, Caller c, Row q)
    {
        c.User.Need("stock_reports"); var date = q.B("date") ? Day(q["date"]) : Today(); var see = c.User.Can("cost"); var rows = Found(db, c, date, "substr(d.at, 1, 10) = ?2", date);
        long Sum(string kind, string key = "net") => rows.Where(r => r.S("kind") == kind && r.S("src") != "o").Sum(r => r.L(key)); long net = Sum("sale") - Sum("sale_return"), cost = Sum("sale", "cost") - Sum("sale_return", "cost");
        return new Row
        {
            ["date"] = date, ["rows"] = rows.Take(500).Select(r => Operation(r, see)).ToList(), ["profitVisible"] = see, ["truncated"] = rows.Count > 500,
            ["summary"] = new Row { ["invoiceCount"] = (long)rows.Count(r => r.S("kind") == "sale"), ["salesValue"] = Money(Sum("sale")), ["salesReturnsValue"] = Money(Sum("sale_return")), ["netSalesValue"] = Money(net), ["purchasesValue"] = Money(Sum("purchase")), ["purchaseReturnsValue"] = Money(Sum("purchase_return")), ["pendingOrdersCount"] = (long)rows.Count(r => r.S("kind") == "sale_order"), ["completedOrdersCount"] = 0L, ["pendingWriteCount"] = 0L, ["profit"] = see ? Gain(cost, Sum("sale", "profit") + Sum("sale_return", "profit"), net) : null },
        };
    }
    public static Row Invoice(Db db, Caller c, long id)
    {
        var d = Found(db, c, "0000-00-00", "d.id = ?2", id).FirstOrDefault() ?? throw new AppError("المستند غير موجود", 404); var see = c.User.Can("cost"); var n = 0L;
        var lines = db.All($"WITH d AS (SELECT * FROM ({Documents(db, c)}) WHERE id = ?2) {Lines()}", "0000-00-00", id);
        return new Row
        {
            ["header"] = Operation(d, see), ["overallDiscount"] = Money(d.L("discount")), ["note"] = d["memo"],
            ["lines"] = lines.Select(l => new Row { ["lineNo"] = ++n, ["itemId"] = $"{l["item_id"]}", ["itemName"] = l["item_name"], ["unitName"] = l["unit_name"], ["quantity"] = (Real(l["quantity"]) ?? 0) - (Real(l["free_quantity"]) ?? 0), ["freeQuantity"] = l["free_quantity"], ["price"] = l["price"], ["gross"] = l["line_gross"], ["lineDiscount"] = l["discount"], ["net"] = l["line_total"], ["note"] = l["note"], ["lineProfit"] = see ? (Real(l["line_total"]) ?? 0) - (Real(l["cost_total"]) ?? 0) : null }).ToList(),
        };
    }
    public static Row Movements(Db db, Caller c, long item, Row q)
    {
        c.User.Need("stock_reports"); string from = Day(q["from"]), to = Day(q["to"]); long? store = c.User.WarehouseId ?? (q.B("storeId") ? Id(q["storeId"], "المستودع") : null); var it = Trade.GetItem(db, item);
        const string WHERE = "m.item_id = ? AND (? IS NULL OR m.warehouse_id = ?)";
        long opening = db.Num($"SELECT COALESCE(SUM(m.qty), 0) FROM stock_moves m WHERE {WHERE} AND m.date < ?", item, store, store, from), balance = opening; var unit = db.Val("SELECT name FROM item_units WHERE item_id = ? AND factor = 1000", item);
        var rows = db.All($"SELECT m.*, w.name AS store, i.kind, i.number, t.name AS type, a.name AS party, s.name AS user FROM stock_moves m JOIN warehouses w ON w.id = m.warehouse_id LEFT JOIN invoices i ON i.id = m.invoice_id LEFT JOIN invoice_types t ON t.id = i.type_id LEFT JOIN accounts a ON a.id = i.account_id LEFT JOIN users s ON s.id = m.user_id WHERE {WHERE} AND m.date BETWEEN ? AND ? ORDER BY m.date, m.id", item, store, store, from, to);
        return new Row
        {
            ["itemId"] = Str(item), ["itemName"] = it["name"], ["baseUnitName"] = unit, ["storeId"] = store is { } st ? Str(st) : null, ["from"] = from, ["to"] = to, ["openingBalance"] = Money(opening), ["totalIn"] = Money(rows.Where(r => r.L("qty") > 0).Sum(r => r.L("qty"))), ["totalOut"] = Money(-rows.Where(r => r.L("qty") < 0).Sum(r => r.L("qty"))),
            ["movements"] = rows.Select(r =>
            {
                long v = r.L("qty"); balance += v; var (type, category) = r.S("kind") switch { "sale" => ("SalesInvoice", "Outflow"), "sale_return" => ("SalesReturn", "Return"), "purchase" => ("PurchaseReceipt", "Inflow"), "purchase_return" => ("PurchaseReturn", "Return"), _ => r.S("memo").StartsWith("مناقلة") ? ("Transfer", "Transfer") : (v > 0 ? "AdjustmentIn" : "AdjustmentOut", "Adjustment") };
                return new Row { ["at"] = $"{r["date"]}T00:00:00", ["type"] = type, ["category"] = category, ["documentId"] = $"{r["invoice_id"]}", ["typeName"] = r["type"] ?? r["memo"], ["referenceNo"] = $"{r["number"]}", ["partyName"] = r["party"] ?? "", ["storeId"] = $"{r["warehouse_id"]}", ["storeName"] = r["store"], ["unitName"] = unit, ["unitQuantity"] = Money(Math.Abs(v)), ["quantityIn"] = Money(Math.Max(v, 0)), ["quantityOut"] = Money(Math.Max(-v, 0)), ["balance"] = Money(balance), ["unitPrice"] = 0L, ["createdBy"] = r["user"] ?? "" };
            }).ToList(),
            ["closingBalance"] = Money(balance), ["costVisible"] = false, ["truncated"] = false,
        };
    }
    static readonly string[] STATUS = ["held", "deposited", "collected", "endorsed", "returned", "issued", "paid", "void"];
    static readonly string[] SAID = ["في الحافظة", "برسم التحصيل", "محصّل", "مجيّر", "مرتجع", "صادر", "مدفوع", "ملغى"];
    public static Row ChequeList(Db db, Caller c, string direction, Row q)
    {
        if (!c.User.Can("cheque") && !c.User.Can("reports")) c.User.Need("cheque");
        var rows = db.All($"SELECT h.*, a.name AS party, k.name AS currency, j.date AS date FROM cheques h JOIN accounts a ON a.id = h.party_id JOIN currencies k ON k.id = h.currency_id LEFT JOIN journal j ON j.id = h.journal_id JOIN parties p ON p.account_id = h.party_id WHERE h.dir = ? AND h.due BETWEEN ? AND ? AND (p.kind = 'supplier' OR {Sees(db, c)}) ORDER BY h.due LIMIT 1000", OneOf(direction, ["incoming", "outgoing"], "الاتجاه") == "incoming" ? "in" : "out", q.B("from") ? Day(q["from"]) : "0000-00-00", q.B("to") ? Day(q["to"]) : "9999-12-31").Where(r => Num(q["status"]) is not long s || Array.IndexOf(STATUS, r.S("status")) == s).ToList();
        return new Row { ["count"] = (long)rows.Count, ["total"] = Money(rows.Sum(r => r.L("amount"))), ["cheques"] = rows.Select(r => { var s = Array.IndexOf(STATUS, r.S("status")); return new Row { ["id"] = r["id"], ["number"] = r["number"], ["date"] = r["date"] ?? r["due"], ["dueDate"] = r["due"], ["holderName"] = r.S("owner") != "" ? r["owner"] : r["party"], ["customerAccount"] = r["party"], ["amount"] = Money(r.L("amount")), ["currency"] = r["currency"], ["status"] = (long)s, ["statusName"] = SAID[s], ["bankName"] = r["bank"] }; }).ToList() };
    }
    public static Row VoidDocument(Db db, Caller c, long id)
    {
        if (id > ORDER) throw new AppError(id > OLD ? "مستندات كريستال القديمة لا تُلغى" : "أغلق الطلبية بدل حذفها");
        Found(db, c, "0000-00-00", "d.id = ?2", id).FirstOrDefault(); Trade.VoidInvoice(db, c.User, id, new Row { ["date"] = Today() }); return new Row { ["deleted"] = true };
    }
    public static Row VoidVoucher(Db db, Caller c, long id) => db.Tx(() =>
    {
        var input = new Row { ["date"] = Today() }; Ledger.VoidVoucher(db, c.User, id, input);
        // Until 2026-12-29 the discount given with it was an entry of its own.
        if (db.Val("SELECT d.id FROM journal j JOIN journal d ON d.client_key = j.client_key || ':d' WHERE j.id = ? AND NOT EXISTS (SELECT 1 FROM journal r WHERE r.reverses = d.id)", id) is long d) Ledger.VoidVoucher(db, c.User with { Perms = [.. c.User.Perms, "void_journal"] }, d, input);
        return new Row { ["deleted"] = true };
    });
    public static Row CloseOrder(Db db, Caller c, Row input)
    {
        var id = Id(input["invoiceId"], "الطلبية"); if (id < ORDER || id >= OLD) throw new AppError("هذه الطلبية لا تُغلق من الجهاز"); id -= ORDER;
        var closed = db.Num("SELECT closed FROM orders WHERE id = ?", id) == 1; if (!closed) Orders.Close(db, c.User, id, new Row { ["closed"] = true });
        return new Row { ["closed"] = true, ["alreadyClosed"] = closed };
    }
}
