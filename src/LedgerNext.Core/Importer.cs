using System.Diagnostics;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.RegularExpressions;

namespace LedgerNext;

/// <summary>
/// Builds the company's database from a Crystal company. Crystal's files are only copied, never opened in place.
/// The copy is read by a private, temporary database engine that listens on this computer only, and is deleted afterwards.
/// </summary>
public static class Importer
{
    static readonly string[] TABLES = ["account", "cust", "cust_group", "agent", "branch_list", "currency", "item", "item_store", "item_balance", "item_cost_avg", "invoice_type", "batch_type", "invoice_list", "invoice_det", "batch_list", "gl", "cheque_list", "cheque_det", "cheque_process"];
    public delegate List<Row> Query(string sql);

    /// <summary>Copies the needed tables and runs fn with a query function over the copy.</summary>
    public static T WithCopy<T>(string root, string name, Func<Query, T> fn, string[]? tables = null)
    {
        if (!Regex.IsMatch(name, @"^[A-Za-z0-9_]+\z")) throw new ArgumentException("Invalid company name");
        string engine = Path.Combine(root, "MariaDB", "Engine"), source = Path.Combine(root, "MariaDB", "data", name), work = Directory.CreateTempSubdirectory("crystal-import-").FullName, data = Path.Combine(work, "data"), copy = Path.Combine(data, "crystal");
        Directory.CreateDirectory(copy);
        var files = (tables ?? TABLES).SelectMany(t => new[] { "frm", "MYD", "MYI" }.Select(e => $"tbl_{t}.{e}")).ToList();
        string Stamp() => string.Join(",", files.Select(f => { var i = new FileInfo(Path.Combine(source, f)); return $"{i.Length}/{i.LastWriteTimeUtc.Ticks}"; }));
        Process? child = null;
        try
        {
            var before = Stamp();
            foreach (var f in files) File.Copy(Path.Combine(source, f), Path.Combine(copy, f));
            if (Stamp() != before) throw new InvalidOperationException("Crystal was saving data during the copy. Close Crystal on all computers and try again.");
            var probe = new TcpListener(IPAddress.Loopback, 0); probe.Start(); var port = ((IPEndPoint)probe.LocalEndpoint).Port; probe.Stop();
            static string S(string p) => p.Replace('\\', '/');
            var ini = Path.Combine(work, "my.ini");
            File.WriteAllText(ini, $"[mysqld]\nbasedir=\"{S(engine)}\"\ndatadir=\"{S(data)}\"\ntmpdir=\"{S(work)}\"\nport={port}\nbind-address=127.0.0.1\nskip-grant-tables\nskip-innodb\ndefault_storage_engine=myisam\ncharacter-set-server=utf8mb4\nevent_scheduler=OFF\nlog-error=\"{S(Path.Combine(work, "err.log"))}\"\n");
            child = Process.Start(new ProcessStartInfo(Path.Combine(engine, "bin", "mariadbd.exe"), [$"--defaults-file={ini}"]) { CreateNoWindow = true, UseShellExecute = false })!;
            List<Row> Run(string sql)
            {
                var utf8 = new UTF8Encoding(false);
                using var p = Process.Start(new ProcessStartInfo(Path.Combine(engine, "bin", "mariadb.exe"), ["--no-defaults", "--default-character-set=utf8mb4", "-h127.0.0.1", $"-P{port}", "-uroot", "--batch", "--raw", "--skip-column-names", "crystal"])
                { CreateNoWindow = true, UseShellExecute = false, RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true, StandardInputEncoding = utf8, StandardOutputEncoding = utf8, StandardErrorEncoding = utf8 })!;
                var error = p.StandardError.ReadToEndAsync();
                p.StandardInput.Write(sql); p.StandardInput.Close();
                var rows = new List<Row>();
                while (p.StandardOutput.ReadLine() is { } line) if (line != "") rows.Add(Js.ParseRow(line));
                p.WaitForExit();
                return p.ExitCode == 0 ? rows : throw new InvalidOperationException(error.Result);
            }
            for (var i = 0; ; i++)
                try { Run("SELECT JSON_OBJECT('a', 1);"); break; }
                catch (InvalidOperationException) when (i <= 60 && !child.HasExited) { Thread.Sleep(250); }
            return fn(Run);
        }
        finally
        {
            if (child is { HasExited: false }) { child.Kill(); child.WaitForExit(); }
            for (var i = 0; ; i++) try { Directory.Delete(work, true); break; } catch (IOException) when (i < 10) { Thread.Sleep(200); } catch (UnauthorizedAccessException) when (i < 10) { Thread.Sleep(200); }
        }
    }

    static string Id(string c) => $"CAST({c} AS CHAR)";
    static string Milli(string c) => $"CAST(ROUND(({c}) * 1000) AS SIGNED)";
    static string Date(string c) => $"DATE_FORMAT({c}, '%Y-%m-%d')";
    static string One(object? name) => Regex.Replace($"{name}".Trim(), @"\s+", " ");

    public static Row Company(Db db, Query q)
    {
        var notes = new List<string>(); var accountIds = new Dictionary<string, long>(); var branchOf = new Dictionary<string, long>();
        var today = q($"SELECT JSON_OBJECT('d', GREATEST({Date("MAX(gl_datetime)")}, COALESCE((SELECT {Date("MAX(in_list_datetime)")} FROM tbl_invoice_list), ''))) FROM tbl_gl;")[0].S("d");
        long? Acc(object? x) => x is string s && accountIds.TryGetValue(s, out var v) ? v : null;

        db.Tx(() =>
        {
            // Accounts, parents first
            foreach (var a in q($"SELECT JSON_OBJECT('id', {Id("ac_id")}, 'parent', {Id("ac_id_parent")}, 'code', ac_code, 'name', ac_name, 'off', ac_disactive) FROM tbl_account WHERE ac_xe_delete = 0 ORDER BY ac_level, ac_code;"))
            {
                var parent = Acc(a["parent"]); var code = a.S("code");
                if (a.S("parent") != "0" && parent == null) throw new InvalidOperationException($"Account {code} has no parent");
                var id = LedgerNext.Company.InsertAccount(db, parent, code, a.S("name") is var n and not "" ? n : code, code[0] switch { '1' => "asset", '2' => "liability", '3' => "expense", '4' => "income", _ => "equity" });
                accountIds[a.S("id")] = id;
                if (a.B("off")) db.Run("UPDATE accounts SET active = 0 WHERE id = ?", id);
            }
            foreach (var p in q($"SELECT JSON_OBJECT('acc', {Id("cu_acc_id")}, 'type', cu_type, 'phone', CONCAT_WS(' - ', NULLIF(cu_mobile1, ''), NULLIF(cu_phone1, '')), 'address', cu_address, 'tax', cu_tax_number, 'notes', cu_notes, 'lim', {Milli("cu_debit_limit")}) FROM tbl_cust WHERE cu_xe_delete = 0;"))
                db.Run("INSERT INTO parties (account_id, kind, phone, address, tax_number, notes, credit_limit) VALUES (?,?,?,?,?,?,?)", Acc(p["acc"]), p.L("type") == 1 ? "supplier" : "customer", p.S("phone"), p.S("address"), p.S("tax"), p.S("notes"), Math.Max(0, p.L("lim")));
            Cards(db, q);

            // Currencies, branches, warehouses
            foreach (var c in q("SELECT JSON_OBJECT('id', cur_lst_id, 'code', cur_lst_code, 'name', cur_lst_name, 'rate', CAST(ROUND(cur_lst_equal * 1000000) AS SIGNED)) FROM tbl_currency WHERE cur_lst_xe_delete = 0 ORDER BY cur_lst_id;"))
                db.Run("INSERT INTO currencies VALUES (?,?,?,?)", c["id"], c.B("code") ? c["code"] : $"#{c["id"]}", c["name"], c.L("id") == 1 ? RATE : c["rate"]);
            var branches = q("SELECT JSON_OBJECT('id', br_list_id, 'name', br_list_name) FROM tbl_branch_list WHERE br_list_xe_delete = 0 ORDER BY br_list_id;");
            if (branches.Count == 0) branches.Add(new Row { ["id"] = 1L, ["name"] = "الفرع الرئيسي" });
            foreach (var b in branches) db.Run("INSERT INTO branches (id, name) VALUES (?,?)", b["id"], b["name"]);
            var stores = q($"SELECT JSON_OBJECT('id', {Id("it_st_id")}, 'name', it_st_name) FROM tbl_item_store WHERE it_st_xe_delete = 0 ORDER BY it_st_id;").ToDictionary(s => s.S("id"), s => db.Insert("INSERT INTO warehouses (name) VALUES (?)", Regex.Replace(s.S("name"), @"\s+", " ")));

            // Document types. Crystal models each salesperson as document types with their own accounts;
            // here that becomes a branch with its own accounts.
            var types = q($"SELECT JSON_OBJECT('id', {Id("in_type_id")}, 'c', in_type_const, 'name', in_type_name, 'acc', {Id("in_type_ac_move")}, 'cash', {Id("in_type_ac_cash")}) FROM tbl_invoice_type WHERE in_type_xe_delete = 0 ORDER BY in_type_id;");
            var roles = new Dictionary<long, string> { [102] = "sales", [104] = "sale_return", [105] = "purchase", [107] = "purchase_return" }; var main = new HashSet<long>();
            foreach (var t in types) if (roles.TryGetValue(t.L("c"), out var role) && Acc(t["acc"]) is { } acc && main.Add(t.L("c")))
            {
                db.Set($"acc_{role}", Str(acc));
                if (t.L("c") == 102 && Acc(t["cash"]) is { } cash) db.Set("acc_cash", Str(cash));
            }
            long? BranchNamed(string name) => db.All("SELECT id, name FROM branches").FirstOrDefault(b => Fold(b.S("name")).Split(' ').Contains(Fold(name).Split(' ')[^1]))?.N("id");
            foreach (var t in types)
            {
                if (t.L("c") is not (102 or 104) || Acc(t["acc"]) is not { } a || a == db.SettingId($"acc_{roles[t.L("c")]}")) continue;
                var b = BranchNamed(t.S("name"));
                if (b == null)
                {
                    var name = Regex.Split(t.S("name").Trim(), @"\s+")[^1];
                    b = db.Insert("INSERT INTO branches (name) VALUES (?)", name);
                    notes.Add($"أُنشئ فرع باسم «{name}» لأن له حسابات مبيعات خاصة في كريستال");
                }
                db.Run($"UPDATE branches SET {(t.L("c") == 102 ? "sales" : "sale_return")}_account_id = ? WHERE id = ?", a, b);
            }
            var custom = db.All("SELECT id FROM branches WHERE sales_account_id IS NOT NULL").Select(b => b.L("id")).ToHashSet();
            foreach (var t in types) if (BranchNamed(t.S("name")) is { } b && custom.Contains(b)) branchOf[$"i{t["id"]}"] = b;
            foreach (var t in q($"SELECT JSON_OBJECT('id', {Id("ba_type_id")}, 'name', ba_type_name, 'cash', {Id("ba_type_ac_main")}) FROM tbl_batch_type WHERE ba_type_xe_delete = 0;"))
            {
                if (BranchNamed(t.S("name")) is not { } b || !custom.Contains(b)) continue;
                branchOf[$"v{t["id"]}"] = b;
                if (Acc(t["cash"]) is { } cash && cash != db.SettingId("acc_cash")) db.Run("UPDATE branches SET cash_account_id = ? WHERE id = ? AND cash_account_id IS NULL", cash, b);
            }
            // The parents that hold most customers and suppliers, and the tax account
            object? ParentOf(string kind) => db.Val("SELECT a.parent_id AS id FROM parties p JOIN accounts a ON a.id = p.account_id WHERE p.kind = ? GROUP BY 1 ORDER BY COUNT(*) DESC LIMIT 1", kind);
            foreach (var (r, v) in new[] { ("customers", ParentOf("customer")), ("suppliers", ParentOf("supplier")), ("tax", db.Val("SELECT id FROM accounts a WHERE name LIKE '%ضريبة القيمة المضافة%' AND NOT EXISTS (SELECT 1 FROM accounts c WHERE c.parent_id = a.id) ORDER BY code LIMIT 1")) })
                if (v is long id) db.Set($"acc_{r}", Str(id)); else notes.Add($"لم يُعثر على حساب ({r}). حدّده في الإعدادات");

            // Items: Crystal stores one row for each unit
            var items = new Dictionary<string, long>(); var suspicious = new List<string>(); var first = new Dictionary<string, Row>();
            foreach (var x in q($"SELECT JSON_OBJECT('item', {Id("it_item_id")}, 'code', it_code, 'name', it_name, 'unit', it_unit_name, 'eq', {Milli("it_unit_equal")}, 'def', it_unit_default, 'price', {Milli("it_un_price_sell_a")}, 'b', {Milli("it_un_price_sell_b")}, 'c', {Milli("it_un_price_sell_c")}, 'buy', {Milli("it_un_price_buy")}, 'bc', it_barcode) FROM tbl_item WHERE it_xe_delete = 0 ORDER BY it_item_id, it_unit_default DESC, it_unit_equal;"))
            {
                string key = x.S("item"), unit = x.B("unit") ? x.S("unit") : "وحدة"; var eq = x.L("eq");
                if (!items.TryGetValue(key, out var item)) { items[key] = item = db.Insert("INSERT INTO items (code, name, buy_price, search) VALUES (?,?,?,?)", x["code"], x["name"], 0, Fold($"{x["code"]} {x["name"]}")); first[key] = x; }
                if (eq <= 0) throw new InvalidOperationException($"Item {x["code"]} has a unit without a factor");
                db.Run("INSERT OR IGNORE INTO item_units (item_id, name, factor, price, barcode, main) VALUES (?,?,?,?,?,?)", item, unit, eq, Math.Max(0, x.L("price")), x.B("bc") ? x["bc"] : null, first[key] == x);
                foreach (var (level, price) in new[] { (2, x.L("b")), (3, x.L("c")) }) if (price > 0) db.Run("INSERT OR IGNORE INTO unit_prices SELECT id, ?, ? FROM item_units WHERE item_id = ? AND name = ? AND factor = ?", level, price, item, unit, eq);
                if (eq == 1000) db.Run("UPDATE items SET buy_price = ? WHERE id = ?", Math.Max(0, x.L("buy")), item);
                var small = first[key];
                if (eq > small.L("eq") && x.L("price") > 0 && x.L("price") < small.L("price")) suspicious.Add($"{x["code"]} {x["name"]}: {x["unit"]} = {M(eq)} {small["unit"]}");
            }
            if (suspicious.Count > 0) { notes.Add($"{suspicious.Count} مادة يبدو أن تعادل وحدتها معكوس في كريستال، لأن الوحدة الأكبر أرخص من الأصغر:"); notes.AddRange(suspicious.Select(s => $"   {s}")); }

            foreach (var c in q($"SELECT JSON_OBJECT('item', {Id("it_avg_item_id")}, 'q', {Milli("SUM(it_avg_buy_count)")}, 'v', {Milli("SUM(it_avg_buy_count * it_avg_buy_cost)")}) FROM tbl_item_cost_avg WHERE it_avg_effect_cost = 1 AND it_avg_const1 = 1 GROUP BY it_avg_item_id;"))
                if (items.TryGetValue(c.S("item"), out var item)) db.Run("UPDATE items SET cost_qty = ?, cost_value = ? WHERE id = ?", c["q"], c["v"], item);
            foreach (var s in q($"SELECT JSON_OBJECT('item', {Id("it_balance_item_id")}, 'st', {Id("it_balance_store_id")}, 'q', {Milli("SUM(it_balance_qty * it_balance_unit_equal)")}) FROM tbl_item_balance GROUP BY it_balance_item_id, it_balance_store_id;"))
            {
                if (s.L("q") == 0) continue;
                if (items.TryGetValue(s.S("item"), out var item) && stores.TryGetValue(s.S("st"), out var st)) db.Run("INSERT INTO stock_moves (date, warehouse_id, item_id, qty, memo) VALUES (?,?,?,?,'رصيد مستورد من كريستال')", today, st, item, s["q"]);
                else notes.Add($"رصيد لمادة أو مستودع محذوف لم يُستورد: {M(s.L("q"))}");
            }

            // The whole ledger, entry by entry
            var heads = q($"""
                SELECT JSON_OBJECT('id', {Id("ba_list_id")}, 'n', IFNULL(in_list_number, ba_list_number), 'd', {Date("ba_list_datetime")}, 'memo', IFNULL(NULLIF(ba_list_desc, ''), in_list_desc), 'cur', ba_list_currency_id, 'rate', CAST(ROUND(ba_list_currency_val * 1000000) AS SIGNED),
                  'type', ba_type_name, 'const', CAST(ba_type_const AS CHAR), 'sub', ba_type_kind, 'vt', {Id("ba_list_type_id")}, 'it', IF(ba_type_id IS NULL, {Id("in_list_type_id")}, NULL), 'iname', IF(ba_type_id IS NULL, in_type_name, NULL))
                FROM tbl_batch_list LEFT JOIN tbl_batch_type ON ba_type_id = ba_list_type_id
                LEFT JOIN tbl_invoice_list ON ba_type_id IS NULL AND in_list_id = ba_list_source_id LEFT JOIN tbl_invoice_type ON in_type_id = in_list_type_id;
                """).ToDictionary(h => h.S("id"));
            foreach (var g in q($"SELECT JSON_OBJECT('b', {Id("gl_batch_id")}, 'a', {Id("gl_ac_id")}, 'd', {Milli("gl_debit * gl_currency_val")}, 'c', {Milli("gl_credit * gl_currency_val")}, 'f', {Milli("gl_debit - gl_credit")}, 'm', gl_desc, 'dt', {Date("gl_datetime")}) FROM tbl_gl WHERE gl_post = 1 ORDER BY gl_datetime, gl_batch_id, gl_sort, gl_id;").GroupBy(l => l.S("b")))
            {
                var ls = g.ToList(); var h = heads.GetValueOrDefault(g.Key) ?? throw new InvalidOperationException($"Ledger entry {g.Key} has no header");
                var invoice = h.B("iname"); var kind = invoice ? "invoice" : h.S("type").Contains("قبض") ? "receipt" : h.S("type").Contains("دفع") ? "payment" : "journal";
                var title = $"{(invoice ? $"فاتورة {h["iname"]}" : h["type"] ?? "قيد")} {h["n"]}".Trim();
                // Keep every line on its own date: a balanced group per date, as Crystal's reports do.
                var j = db.Insert("INSERT INTO journal (date, kind, number, memo, branch_id, currency_id, rate, imported) VALUES (?,?,?,?,?,?,?,1)", ls[0]["dt"], kind, $"{h["n"]}", h.B("memo") ? $"{title} - {h["memo"]}" : title,
                    branchOf.TryGetValue(invoice ? $"i{h["it"]}" : $"v{h["vt"]}", out var b) ? b : null, h.B("cur") ? h["cur"] : 1, h.B("rate") ? h["rate"] : RATE);
                if (ls.Any(l => l.S("dt") != ls[0].S("dt"))) notes.Add($"قيد بتواريخ مختلفة وُحّد تاريخه: {title}");
                var diff = ls.Sum(l => l.L("d") - l.L("c"));
                if (Math.Abs(diff) > ls.Count) throw new InvalidOperationException($"Entry does not balance: {title}");
                if (diff != 0) { var side = diff > 0 ? "c" : "d"; var l = ls.First(x => x.L(side) > 0); l[side] = l.L(side) + Math.Abs(diff); notes.Add($"فرق تقريب {M(Math.Abs(diff))} عولج في: {title}"); }
                foreach (var l in ls) if (l.L("d") != 0 || l.L("c") != 0) db.Run("INSERT INTO journal_lines (journal_id, account_id, memo, debit, credit, foreign_amount) VALUES (?,?,?,?,?,?)", j, Acc(l["a"]), l.S("m"), l["d"], l["c"], l["f"]);
                db.Run("UPDATE journal SET posted = 1 WHERE id = ?", j);
            }
            db.Set("company", "شركتي"); db.Set("allow_negative", "1"); db.Set("imported_at", today);
        });
        notes.Add(History(db, q)); notes.AddRange(OpenCheques(db, q));

        // Compare every balance with what Crystal itself stores
        var ours = db.All("SELECT account_id, SUM(debit - credit) AS v FROM journal_lines GROUP BY 1").ToDictionary(r => r.L("account_id"), r => r.L("v")); int checkedCount = 0, differences = 0;
        foreach (var a in q($"SELECT JSON_OBJECT('id', {Id("ac_id")}, 'v', {Milli("ac_current_debit - ac_current_credit")}) FROM tbl_account a WHERE ac_xe_delete = 0 AND NOT EXISTS (SELECT 1 FROM tbl_account c WHERE c.ac_id_parent = a.ac_id);"))
        { checkedCount++; if (Math.Abs(ours.GetValueOrDefault(accountIds[a.S("id")]) - a.L("v")) > 1) differences++; }
        long stock = q($"SELECT JSON_OBJECT('q', {Milli("SUM(it_balance_qty * it_balance_unit_equal)")}) FROM tbl_item_balance;")[0].L("q"), stockOurs = db.Num("SELECT COALESCE(SUM(qty), 0) AS q FROM stock");
        var books = Ledger.Integrity(db);
        var wrongForeign = db.Num("SELECT COUNT(*) AS n FROM journal_lines l JOIN journal j ON j.id = l.journal_id WHERE j.rate = ? AND ABS(foreign_amount - (debit - credit)) > 1", RATE);
        return new Row { ["ok"] = books.B("ok") && wrongForeign == 0 && differences == 0 && Math.Abs(stock - stockOurs) <= 1, ["books"] = books, ["accountsChecked"] = checkedCount, ["accountDifferences"] = differences, ["stockCrystal"] = stock / 1000m, ["stockHere"] = stockOurs / 1000m,
            ["counts"] = new Row(new[] { "accounts", "parties", "items", "item_units", "warehouses", "branches", "journal", "journal_lines" }.ToDictionary(t => t, t => db.Val($"SELECT COUNT(*) AS n FROM {t}"))), ["date"] = today, ["notes"] = notes };
    }

    /// <summary>Fills the cards with what Crystal keeps about each party: group, salesperson, town and so on.
    /// Only empty fields are filled, so it is safe to repeat over cards edited here.</summary>
    public static string Cards(Db db, Query q)
    {
        Dictionary<string, long> Lookup(string table, List<Row> rows)
        {
            var ids = new Dictionary<string, long>();
            foreach (var r in rows) { var name = One(r["name"]); if (name == "") continue; db.Run($"INSERT OR IGNORE INTO {table} (name) VALUES (?)", name); ids[r.S("id")] = db.Num($"SELECT id FROM {table} WHERE name = ?", name); }
            return ids;
        }
        var groups = Lookup("party_groups", q($"SELECT JSON_OBJECT('id', {Id("cu_gr_id")}, 'name', cu_gr_name) FROM tbl_cust_group WHERE cu_gr_xe_delete = 0;"));
        var agents = Lookup("agents", q($"SELECT JSON_OBJECT('id', {Id("ag_id")}, 'name', CONCAT_WS(' ', ag_name, NULLIF(ag_lastname, ''))) FROM tbl_agent WHERE ag_xe_delete = 0;"));
        var text = new (string K, string C)[] { ("latin", "cu_latin"), ("company", "cu_company"), ("work", "cu_work"), ("country", "cu_country"), ("city", "cu_city"), ("region", "cu_district"), ("street", "cu_street"), ("mobile2", "cu_mobile2"), ("phone2", "cu_phone2"), ("fax", "cu_fax"), ("pobox", "cu_box"), ("email", "cu_email"), ("web", "cu_web"), ("alert_msg", "cu_alert_msg") };
        int n = 0, withGroup = 0, withAgent = 0;
        foreach (var r in q($"""
            SELECT JSON_OBJECT('code', ac_code, 'g', {Id("cu_group_id")}, 's', {Id("cu_agent_id")}, 'type', cu_type, 'both', cu_vendor, 'disc', CAST(ROUND(cu_discount * 100) AS SIGNED), 'alert', {Milli("cu_debit_alert")}, 'free', cu_tax_free, 'later', cu_opt_prevent_sell_later,
            {string.Join(", ", text.Select(t => $"'{t.K}', {t.C}"))}) FROM tbl_cust JOIN tbl_account ON ac_id = cu_acc_id WHERE cu_xe_delete = 0;
            """))
        {
            long? g = groups.TryGetValue(r.S("g"), out var gv) ? gv : null, s = agents.TryGetValue(r.S("s"), out var sv) ? sv : null;
            if (db.Run($"""
                UPDATE parties SET {string.Join(", ", text.Select(t => $"{t.K} = CASE WHEN {t.K} = '' THEN ? ELSE {t.K} END"))}, group_id = COALESCE(group_id, ?), agent_id = COALESCE(agent_id, ?), both = MAX(both, ?),
                discount_bp = CASE WHEN discount_bp = 0 THEN ? ELSE discount_bp END, alert_limit = CASE WHEN alert_limit = 0 THEN ? ELSE alert_limit END, tax_exempt = MAX(tax_exempt, ?), no_credit = MAX(no_credit, ?)
                WHERE account_id = (SELECT id FROM accounts WHERE code = ?)
                """, Args(text.Select(t => (object?)$"{r[t.K]}".Trim()).ToArray(), g, s, r.L("type") != 1 && r.B("both"), Math.Clamp(r.L("disc"), 0, 10_000), Math.Max(0, r.L("alert")), r.B("free"), r.B("later"), r["code"])) == 0) continue;
            n++; if (g != null) withGroup++; if (s != null) withAgent++;
        }
        return $"البطاقات: {n}، منها {withGroup} لها مجموعة و{withAgent} لها مندوب. المجموعات {groups.Count}، والمندوبون {agents.Count}";
    }

    /// <summary>Gives every card in a route the salesperson the route is named after. Routes that match no one, or more than one, are left alone, and so are cards without a route.</summary>
    public static List<string> AgentsByRoute(Db db)
    {
        static string First(Row r) => Fold(r.S("name")).Split(' ')[0];
        var agents = db.All("SELECT id, name FROM agents"); var result = new List<string>();
        foreach (var g in db.All("SELECT id, name FROM party_groups ORDER BY name"))
        {
            var who = agents.Where(a => First(a) == First(g)).ToList();
            if (who.Count != 1) { result.Add($"{g["name"]}: لم يتغير، لا يوجد مندوب واحد بهذا الاسم"); continue; }
            var n = db.Run("UPDATE parties SET agent_id = ?1 WHERE group_id = ?2 AND agent_id IS NOT ?1", who[0]["id"], g["id"]);
            result.Add($"{g["name"]} ← {who[0]["name"]}: تغيرت {n} بطاقة");
        }
        db.Run("INSERT INTO audit (user_id, username, action, detail) VALUES (NULL, 'النظام', 'ضبط المندوب حسب الخط', ?)", string.Join("، ", result));
        return result;
    }

    /// <summary>
    /// Some of Crystal's invoice types share their number with a voucher type, so their entries came in under a voucher's name and
    /// the invoice was left without its entry. The line itself says which invoice it is: joined only where the customer, the day,
    /// the number and the amount all agree on one entry. The entries themselves are not touched.
    /// </summary>
    public static int LinkOld(Db db)
    {
        // Two invoices of one number on one day were both given the same entry: it stays with the one whose customer it names.
        db.Exec("""
            UPDATE old_docs SET journal_id = NULL WHERE journal_id IN (SELECT journal_id FROM old_docs WHERE journal_id IS NOT NULL GROUP BY 1 HAVING COUNT(*) > 1)
              AND NOT EXISTS (SELECT 1 FROM journal_lines l WHERE l.journal_id = old_docs.journal_id AND l.account_id = old_docs.account_id)
            """);
        var n = 0;
        foreach (var d in db.All("SELECT id, type_name, number, account_id, date, total FROM old_docs WHERE journal_id IS NULL AND account_id IS NOT NULL AND kind IN ('sale', 'sale_return', 'purchase', 'purchase_return')"))
        {
            var title = $"فاتورة {d["type_name"]} - رقم ({d["number"]})";
            var found = db.All("SELECT DISTINCT j.id FROM journal_lines l JOIN journal j ON j.id = l.journal_id WHERE l.account_id = ?1 AND j.imported = 1 AND j.date = ?2 AND l.debit + l.credit = ?3 AND substr(l.memo, 1, length(?4)) = ?4 AND NOT EXISTS (SELECT 1 FROM old_docs o WHERE o.journal_id = j.id)", d["account_id"], d["date"], d["total"], title);
            if (found.Count == 1) n += (int)db.Run("UPDATE old_docs SET journal_id = ? WHERE id = ?", found[0]["id"], d["id"]);
        }
        return n;
    }

    /// <summary>Adds Crystal's invoices and orders as a read-only archive. Safe to repeat; touches nothing else.</summary>
    public static string History(Db db, Query q)
    {
        var accounts = db.All("SELECT code, id FROM accounts").ToDictionary(a => a.S("code"), a => a.L("id")); var items = db.All("SELECT code, id FROM items").ToDictionary(a => a.S("code"), a => a.L("id"));
        var units = db.All("SELECT item_id, factor, id, name FROM item_units").ToDictionary(x => $"{x["item_id"]}/{x["factor"]}/{x["name"]}", x => x.L("id"));
        var journals = new Dictionary<string, long>(); foreach (var j in db.All("SELECT date || memo AS k, id FROM journal WHERE imported = 1 AND kind = 'invoice'")) journals[j.S("k")] = j.L("id");
        // Orders that no sale refers to
        var docs = q($"""
            CREATE TEMPORARY TABLE src (PRIMARY KEY (id)) SELECT DISTINCT in_list_source_id AS id FROM tbl_invoice_list WHERE in_list_source_id > 0 AND in_list_type_const < 200;
            CREATE TEMPORARY TABLE bat (PRIMARY KEY (id)) SELECT ba_list_source_id AS id, MIN(NULLIF(ba_list_desc, '')) AS memo, DATE_FORMAT(MIN(ba_list_datetime), '%Y-%m-%d') AS d FROM tbl_batch_list WHERE ba_list_source_id > 0 GROUP BY 1;
            SELECT JSON_OBJECT('id', {Id("in_list_id")}, 'c', in_list_type_const, 'type', in_type_name, 'n', in_list_number, 'd', {Date("in_list_datetime")}, 'acc', ac_code, 'st', it_st_name, 'memo', in_list_desc, 'v', {Milli("in_list_net")},
              'open', in_list_type_const = 201 AND src.id IS NULL, 'jm', COALESCE(bat.memo, in_list_desc), 'jd', bat.d)
            FROM tbl_invoice_list LEFT JOIN tbl_invoice_type ON in_type_id = in_list_type_id LEFT JOIN tbl_account ON ac_id = in_list_acc_cust LEFT JOIN tbl_item_store ON it_st_id = in_list_store_id
            LEFT JOIN src ON src.id = in_list_id LEFT JOIN bat ON bat.id = in_list_id WHERE in_list_xe_delete = 0 ORDER BY in_list_datetime, in_list_id;
            """);
        var lines = q($"""
            SELECT JSON_OBJECT('doc', {Id("in_det_list_id")}, 'code', b.it_code, 'name', b.it_name, 'unit', x.it_unit_name, 'eq', {Milli("in_det_qty_equal")}, 'q', {Milli("in_det_qty_rec")}, 'p', {Milli("in_det_price")}, 'v', {Milli("in_det_total_val")}, 'g', {Milli("in_det_gift")}, 'b', {Milli("in_det_qty")}, 'c', {Milli("in_det_cost * (in_det_qty_rec + in_det_gift)")})
            FROM tbl_invoice_det LEFT JOIN tbl_item b ON b.it_id = in_det_item_id LEFT JOIN tbl_item x ON x.it_item_id = in_det_item_id AND x.it_unit_id = in_det_unit_id ORDER BY in_det_list_id, in_det_order, in_det_id;
            """);
        var stores = new Dictionary<string, long>(); foreach (var w in db.All("SELECT name, id FROM warehouses")) stores[One(w["name"])] = w.L("id");
        int linked = 0, saved = 0; (int Crystal, int Estimate, int Unknown) costs = default;
        db.Tx(() =>
        {
            db.Exec("DELETE FROM old_lines; DELETE FROM old_docs;");
            var ids = new Dictionary<string, long>();
            foreach (var d in docs)
            {
                var title = $"فاتورة {d["type"]} {d["n"]}".Trim(); object? journal = journals.TryGetValue($"{d["jd"]}{(d.B("jm") ? $"{title} - {d["jm"]}" : title)}", out var j) ? j : null;
                if (journal != null) linked++;
                var kind = d.L("c") switch { 101 => "opening", 102 => "sale", 104 => "sale_return", 105 => "purchase", 107 => "purchase_return", 109 => "stock_in", 110 => "stock_out", 201 => "sale_order", _ => "other" };
                ids[d.S("id")] = db.Insert("INSERT INTO old_docs (kind, type_name, number, date, account_id, warehouse, memo, total, uninvoiced, journal_id, warehouse_id) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                    kind, d.S("type"), $"{d["n"]}", d["d"], accounts.TryGetValue(d.S("acc"), out var a) ? a : null, One(d["st"]), d.S("memo"), d["v"], d.B("open"), journal, stores.TryGetValue(One(d["st"]), out var st) ? st : null);
            }
            foreach (var l in lines)
            {
                if (!ids.TryGetValue(l.S("doc"), out var doc)) continue;
                object? item = items.TryGetValue(l.S("code"), out var i) ? i : null; object? unit = item != null && units.TryGetValue($"{item}/{l["eq"]}/{l["unit"]}", out var x) ? x : null;
                saved++;
                db.Run("INSERT INTO old_lines (doc_id, item_id, unit_id, item_name, unit_name, qty, price, amount, gift, base_qty, cost, cost_src) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
                    doc, item, unit, l["name"] ?? "مادة محذوفة", l.S("unit"), l["q"], l["p"], l["v"], l.L("g"), l.L("b"), Math.Max(l.L("c"), 0), l.L("c") > 0 ? "crystal" : "");
            }
            linked += LinkOld(db);
            costs = Analysis.EstimateCosts(db);
        });
        return $"الأرشيف: {docs.Count} مستندًا و{saved} سطرًا، منها {linked} مرتبطة بقيودها، و{docs.Count(d => d.B("open"))} طلبية بلا فاتورة\nكلفة أسطر البيع: {costs.Crystal} من كريستال، و{costs.Estimate} مقدّرة من آخر سعر شراء، و{costs.Unknown} غير معروفة";
    }

    /// <summary>Adds the cheques Crystal still holds as open. Their entries are already in the opening balances.</summary>
    public static List<string> OpenCheques(Db db, Query q)
    {
        Closing.EnsureRoles(db);
        if (db.Any("SELECT 1 FROM cheques WHERE journal_id IS NULL LIMIT 1")) return ["الشيكات مستوردة من قبل"];
        if (q("SELECT JSON_OBJECT('n', COUNT(*)) FROM tbl_cheque_process;")[0].L("n") > 0) return ["في كريستال حركات على الشيكات لا يعرف الاستيراد قراءتها، فلم تُستورد الشيكات. أدخل المفتوح منها يدويًا"];
        var accounts = db.All("SELECT code, id, kind FROM accounts").ToDictionary(a => a.S("code")); var notes = new List<string>();
        var rows = q($"""
            SELECT JSON_OBJECT('n', cheque_det_number, 'acc', cheque_det_acc_number, 'owner', cheque_det_owner, 'due', {Date("cheque_det_date_deposit")}, 'v', {Milli("cheque_det_value")}, 'cur', cheque_det_curr_id, 'rate', CAST(ROUND(cheque_det_curr_val * 1000000) AS SIGNED), 'party', p.ac_code, 'at', b.ac_code)
            FROM tbl_cheque_det JOIN tbl_cheque_list ON cheque_list_id = cheque_det_list_id LEFT JOIN tbl_account p ON p.ac_id = cheque_det_acc_id LEFT JOIN tbl_account b ON b.ac_id = cheque_det_acc_id2 WHERE cheque_list_xe_delete = 0 ORDER BY cheque_det_date_deposit;
            """);
        db.Tx(() =>
        {
            foreach (var c in rows)
            {
                Row? party = accounts.GetValueOrDefault(c.S("party")), at = accounts.GetValueOrDefault(c.S("at"));
                if (party == null || at == null || c.L("v") <= 0) { notes.Add($"شيك لم يُستورد لأن حسابه غير موجود: {c["n"]}"); continue; }
                var into = at.S("kind") == "asset";
                db.Run("INSERT INTO cheques (dir, number, bank, owner, due, amount, currency_id, rate, party_id, account_id, status) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                    into ? "in" : "out", c.B("n") ? $"{c["n"]}" : "؟", c.B("acc") ? $"حساب {c["acc"]}" : "", c.S("owner"), c["due"], c["v"], c.B("cur") ? c["cur"] : 1, c.B("rate") ? c["rate"] : RATE, party["id"], at["id"], into ? "held" : "issued");
            }
        });
        foreach (var g in db.All("SELECT account_id, SUM(amount) AS v, COUNT(*) AS n FROM cheques WHERE journal_id IS NULL GROUP BY 1"))
        {
            var v = Math.Abs(Ledger.Balance(db, g.L("account_id")));
            notes.Add($"الشيكات المفتوحة: {g["n"]} بمجموع {M(g.L("v"))}، ورصيد حسابها {M(v)}{(v == g.L("v") ? "" : " — يوجد فرق")}");
        }
        return notes;
    }

    /// <summary>import "D:\HPC Tech" db_account_XXXXXXXX [--replace | --history | --cards | --cheques | --designs], or import --routes</summary>
    public static int Main(string target, string[] args, Action<string> say)
    {
        bool Has(string f) => args.Contains(f);
        if (Has("--routes")) { using var db = LedgerNext.Company.Open(target); foreach (var n in db.Tx(() => AgentsByRoute(db))) say(n); return 0; }
        var names = args.Where(a => !a.StartsWith("--")).ToArray();
        if (names.Length < 2) { say("Usage: import \"D:\\HPC Tech\" db_account_XXXXXXXX [--replace]"); return 1; }
        var (root, company) = (names[0], names[1]);
        if (Has("--designs")) { using var db = LedgerNext.Company.Open(target); say($"{Designs.Import(db, root, company)} designs"); return 0; }
        if (Has("--history") || Has("--cards") || Has("--cheques"))
        {
            using var db = LedgerNext.Company.Open(target);
            foreach (var n in WithCopy(root, company, q => Has("--history") ? [History(db, q)] : Has("--cards") ? [db.Tx(() => Cards(db, q))] : OpenCheques(db, q))) say(n);
            return 0;
        }
        var fresh = $"{target}.new";
        if (File.Exists(target) && !Has("--replace")) { say($"{target} already exists. Add --replace to archive it and import again. Users are kept; documents entered here are not."); return 1; }
        void Clear() { foreach (var s in new[] { "", "-wal", "-shm" }) File.Delete(fresh + s); }
        Clear();
        var made = LedgerNext.Company.Open(fresh); Row result;
        try { result = WithCopy(root, company, q => Company(made, q)); } catch { made.Dispose(); Clear(); throw; }
        var notes = (List<string>)result["notes"]!; result.Remove("notes");
        say(Js.Stringify(result)); notes.ForEach(say);
        if (!result.B("ok")) { made.Dispose(); say($"The result does not match Crystal, so it was not put into use: {fresh}"); return 1; }
        if (File.Exists(target))
        {
            List<Row> users;
            using (var old = new Db(target))
            {
                users = old.All("SELECT * FROM users ORDER BY id");
                foreach (var s in old.All("SELECT key, value FROM settings WHERE key IN ('opt_print', 'opt_tax', 'company', 'phone', 'address', 'footer')")) made.Set(s.S("key"), s.S("value"));
                old.Exec("PRAGMA wal_checkpoint(TRUNCATE)");
            }
            foreach (var x in users) made.Run("INSERT INTO users (username, name, password, admin, active, perms, max_discount, own_docs) VALUES (?,?,?,?,?,?,?,?)", x["username"], x["name"], x["password"], x["admin"], x["active"], x["perms"], x["max_discount"], x.L("own_docs"));
            var archive = Path.Combine(Path.GetDirectoryName(target)!, $"{Path.GetFileNameWithoutExtension(target)}-before-import-{Now()}.db");
            File.Move(target, archive); // fails if the program is still running
            say($"Previous data kept in {archive}");
            if (users.Count > 0) say("Users were kept. Set their branch, warehouse and cash account again, and any invoice types you had added.");
        }
        made.Exec("PRAGMA wal_checkpoint(TRUNCATE)");
        made.Dispose();
        File.Move(fresh, target);
        say($"Ready: {target}");
        return 0;
    }
}
