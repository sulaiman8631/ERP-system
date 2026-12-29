using System.Security.Cryptography;
using System.Text;

namespace LedgerNext;

/// <summary>The lists a tablet copies, in the shape the app expects. Ids go out as text and amounts as plain numbers.</summary>
public static partial class Tablets
{
    // The time of day is known only for entries made here on their own date.
    const string AT = "j.date || 'T' || CASE WHEN j.imported = 0 AND date(j.created_at, 'localtime') = j.date THEN time(j.created_at, 'localtime') ELSE '00:00:00' END";
    static string Ago(long days) => DateTime.Now.Date.AddDays(-days).ToString("yyyy-MM-dd");
    static long Days(Db db, string key, long usual) => long.TryParse(db.Setting(key), out var v) && v is > 0 and <= 3650 ? v : usual;
    static string Kinds(User u, params (string Kind, string Perm)[] all) => string.Join(",", all.Where(k => u.Can($"view_{k.Perm}")).Select(k => $"'{k.Kind}'").DefaultIfEmpty("''"));
    static string InvoiceKinds(User u) => Kinds(u, ("sale", "sale"), ("sale_return", "sale_return"), ("purchase", "purchase"), ("purchase_return", "purchase_return"));
    static string OrderKinds(User u) => Kinds(u, ("sale_order", "order"), ("quote", "order"), ("purchase_order", "purchase"));

    /// <summary>Every document this caller may open since a day: ours, orders and Crystal's archive, with one numbering.</summary>
    static string Documents(Db db, Caller c)
    {
        var u = c.User; var sees = $"(d.account_id IS NULL OR EXISTS (SELECT 1 FROM parties p WHERE p.account_id = d.account_id AND {Sees(db, c)}))"; var branch = u.BranchId is { } b ? $"AND d.branch_id = {b}" : ""; var own = u.OwnDocs ? $"AND d.user_id = {u.Id}" : "";
        return $"""
            SELECT d.id AS doc, 'i' AS src, d.id AS id, d.number, d.kind, d.type_id, t.name AS type_name, {AT} AS at, d.account_id, d.gross AS total, d.discount, d.tax, d.total AS net, d.paid, d.memo, d.warehouse_id, d.user_id, d.client_key LIKE 't:%' AS from_tablet, d.cost, d.profit
              FROM invoices d JOIN invoice_types t ON t.id = d.type_id JOIN journal j ON j.id = d.journal_id WHERE d.void_journal_id IS NULL AND d.date >= ?1 AND d.kind IN ({InvoiceKinds(u)}) AND {sees} {branch} {own}
            UNION ALL SELECT d.id, 'o', {ORDER} + d.id, d.number, d.kind, CASE d.kind WHEN 'sale_order' THEN 9001 WHEN 'quote' THEN 9002 ELSE 9003 END, CASE d.kind WHEN 'sale_order' THEN 'طلبية بيع' WHEN 'quote' THEN 'عرض سعر' ELSE 'طلبية شراء' END, d.date || 'T00:00:00', d.account_id,
              (SELECT SUM(amount) FROM order_lines WHERE order_id = d.id), d.discount, 0, d.total, 0, d.memo, d.warehouse_id, d.user_id, d.client_key LIKE 't:%', 0, 0
              FROM orders d WHERE d.date >= ?1 AND d.kind IN ({OrderKinds(u)}) AND {sees} {branch} {own}
            {(u.OwnDocs || u.BranchId != null ? "" : $"""
            UNION ALL SELECT d.id, 'a', {OLD} + d.id, d.number, d.kind, CASE d.kind WHEN 'sale' THEN 1 WHEN 'sale_return' THEN 2 WHEN 'purchase' THEN 3 WHEN 'purchase_return' THEN 4 ELSE 9001 END, d.type_name, d.date || 'T00:00:00', d.account_id,
              d.total, 0, 0, d.total, 0, d.memo, d.warehouse_id, NULL, 0, 0, 0
              FROM old_docs d WHERE d.date >= ?1 AND d.kind IN ({Kinds(u, ("sale", "sale"), ("sale_return", "sale_return"), ("purchase", "purchase"), ("purchase_return", "purchase_return"), ("sale_order", "order"))}) AND {sees}
            """)}
            """;
    }
    const string WIRE = "CASE d.kind WHEN 'sale' THEN 'sale' WHEN 'sale_return' THEN 'return' WHEN 'sale_order' THEN 'order' WHEN 'quote' THEN 'sales_quote' ELSE d.kind END";
    /// <summary>The lines of those documents. The document's own discount is shared over them by value.</summary>
    static string Lines(string where = "") => $"""
        SELECT l.id AS line_id, d.id AS invoice_id, l.item_id, l.unit_id, i.name AS item_name, l.unit_name, (l.qty + l.gift) / 1000.0 AS quantity, l.price / 1000.0 AS price,
          (l.discount + CASE WHEN d.total > 0 THEN ROUND(l.amount * d.discount * 1.0 / d.total) ELSE 0 END) / 1000.0 AS discount, (l.amount - CASE WHEN d.total > 0 THEN ROUND(l.amount * d.discount * 1.0 / d.total) ELSE 0 END) / 1000.0 AS line_total,
          (l.amount + l.discount) / 1000.0 AS line_gross, l.cost / 1000.0 AS cost_total, l.base_qty, l.gift / 1000.0 AS free_quantity, l.note, d.discount / 1000.0 AS invoice_discount, d.account_id
          FROM d JOIN invoice_lines l ON d.src = 'i' AND l.invoice_id = d.doc JOIN items i ON i.id = l.item_id {where}
        UNION ALL SELECT {ORDER} + l.id, d.id, l.item_id, l.unit_id, i.name, l.unit_name, (l.qty + l.gift) / 1000.0, l.price / 1000.0,
          (l.discount + CASE WHEN d.total > 0 THEN ROUND(l.amount * d.discount * 1.0 / d.total) ELSE 0 END) / 1000.0, (l.amount - CASE WHEN d.total > 0 THEN ROUND(l.amount * d.discount * 1.0 / d.total) ELSE 0 END) / 1000.0, (l.amount + l.discount) / 1000.0, 0, l.base_qty, l.gift / 1000.0, l.note, d.discount / 1000.0, d.account_id
          FROM d JOIN order_lines l ON d.src = 'o' AND l.order_id = d.doc JOIN items i ON i.id = l.item_id {where}
        UNION ALL SELECT {OLD} + l.id, d.id, l.item_id, l.unit_id, l.item_name, l.unit_name, (l.qty + l.gift) / 1000.0, l.price / 1000.0, 0, l.amount / 1000.0, l.amount / 1000.0, COALESCE(l.cost, 0) / 1000.0, COALESCE(l.base_qty, l.qty), l.gift / 1000.0, '', 0, d.account_id
          FROM d JOIN old_lines l ON d.src = 'a' AND l.doc_id = d.doc {where}
        """;

    static List<Row> Feed(Db db, Caller c, string feed, string since, long? customer)
    {
        var u = c.User; var cost = u.Can("cost"); var stock = u.Can("quantity"); var sees = Sees(db, c); var from = Ago(Days(db, "dist_days", 90)); var statement = Ago(Days(db, "dist_statement_days", 365));
        var balance = u.Can("reports") || u.Can("balance"); var sums = "LEFT JOIN (SELECT account_id, SUM(debit - credit) AS v FROM journal_lines GROUP BY account_id) b ON b.account_id = a.id";
        List<Row> People(string kind, long vendor) => db.All($"""
            SELECT a.id AS customer_id, a.name, p.latin AS latin_name, a.code, CASE WHEN p.mobile <> '' THEN p.mobile ELSE p.phone END AS mobile, CASE WHEN p.mobile <> '' THEN p.phone ELSE p.phone2 END AS phone, p.address, COALESCE(p.group_id, 0) AS region_id, COALESCE(g.name, p.region) AS region_name,
              CASE WHEN p.price_level_id IS NULL THEN '' ELSE CAST(100000000 + p.price_level_id AS TEXT) END AS price_tier_id, p.discount_bp / 100.0 AS discount, p.credit_limit / 1000.0 AS credit_limit, {(balance ? "COALESCE(b.v, 0) / 1000.0" : "NULL")} AS balance, p.no_credit AS prevent_credit_sale, {vendor} AS is_vendor, 0 AS is_cash
            FROM parties p JOIN accounts a ON a.id = p.account_id LEFT JOIN party_groups g ON g.id = p.group_id {sums} WHERE a.active = 1 AND (p.kind = ? OR p.both = 1) {(vendor == 0 ? $"AND {sees}" : "")} ORDER BY a.id
            """, kind);
        long Cash(long? branch) => u.CashAccountId ?? Ledger.RoleFor(db, "cash", u.BranchId ?? branch);
        const string TITLES = "CASE j.kind WHEN 'receipt' THEN 'سند قبض' WHEN 'payment' THEN 'سند دفع' WHEN 'journal' THEN 'سند قيد' WHEN 'cheque' THEN 'حركة شيك' WHEN 'reversal' THEN 'إلغاء' WHEN 'opening' THEN 'رصيد افتتاحي' ELSE j.memo END";
        switch (feed)
        {
            case "catalog_price_tiers": return db.All("SELECT 100000000 + id AS id, name, '' AS latin_name, id = 1 AS is_default FROM price_levels WHERE id <= 5 ORDER BY id");
            case "catalog_categories": case "catalog_banks": return [];
            case "catalog_customers":
                var people = People("customer", 0);
                people.Add(new Row { ["customer_id"] = CASH_CUSTOMER, ["name"] = "زبون نقدي", ["latin_name"] = "Cash customer", ["code"] = "0", ["mobile"] = "", ["phone"] = "", ["address"] = "", ["region_id"] = 0L, ["region_name"] = "", ["price_tier_id"] = "", ["discount"] = 0L, ["credit_limit"] = 0L, ["balance"] = 0L, ["prevent_credit_sale"] = 1L, ["is_vendor"] = 0L, ["is_cash"] = 1L });
                return people;
            case "catalog_vendors": return u.Can("purchase") || u.Can("view_purchase") || u.Can("payment") ? People("supplier", 1) : [];
            case "catalog_items":
                string Level(int n) => $"COALESCE((SELECT price FROM unit_prices WHERE unit_id = x.id AND level_id = {n}), x.price) / 1000.0";
                var unit = cost ? Costs.At(db) : []; var goods = db.All($"""
                    SELECT x.id AS row_id, i.id AS item_id, x.id AS unit_id, x.name AS unit_name, x.factor / 1000.0 AS unit_factor, x.id = m.base AS is_base_unit, i.name, '' AS latin_name, i.code, COALESCE(x.barcode, '') AS barcode, COALESCE(x.barcode, '') AS all_barcodes, 0 AS class_id,
                      x.price / 1000.0 AS price_a, {Level(2)} AS price_b, {Level(3)} AS price_c, {Level(4)} AS price_d, {Level(5)} AS price_e, {(cost ? "i.buy_price * x.factor / 1000 / 1000.0" : "0")} AS buy_price, {(cost ? "CASE WHEN i.cost_qty > 0 THEN ROUND(i.cost_value * 1.0 / i.cost_qty * x.factor) / 1000.0 ELSE 0 END" : "0")} AS cost_price, 0 AS lock_sell, 0 AS lock_negative,
                      {(stock ? "CASE WHEN x.id = m.base THEN COALESCE(s.qty, 0) / 1000.0 ELSE 0 END" : "NULL")} AS stock_qty, {(stock ? "CASE WHEN x.id = m.base THEN COALESCE(s.qty, 0) / 1000.0 END" : "NULL")} AS stock_base, NULL AS image_doc_id, v.parent_id AS variant_parent, p.name AS variant_name, p.code AS variant_code
                    FROM items i JOIN item_units x ON x.item_id = i.id JOIN (SELECT item_id, MIN(id) AS base FROM item_units WHERE factor = 1000 GROUP BY item_id) m ON m.item_id = i.id LEFT JOIN stock s ON s.item_id = i.id AND s.warehouse_id = ? LEFT JOIN item_variants v ON v.item_id = i.id LEFT JOIN items p ON p.id = v.parent_id WHERE i.active = 1 AND NOT EXISTS (SELECT 1 FROM item_variants k WHERE k.parent_id = i.id) ORDER BY x.id
                    """, WarehouseOf(db, c));
                foreach (var g in goods) if (unit.TryGetValue(g.L("item_id"), out var one)) g["cost_price"] = Math.Round(one * Convert.ToDouble(g["unit_factor"]), 3);
                // Each colour and size goes as an item, with what the tablet needs to gather them on one card.
                var made = Variants.AllValues(db); foreach (var g in goods) g["variant_values"] = g["variant_parent"] == null ? null : Js.Stringify(made[g.L("item_id")].Select(v => (object?)new Row { ["axis"] = v["axis_name"], ["kind"] = v["kind"], ["name"] = v["name"], ["hex"] = v["hex"], ["sort"] = v["sort"] }).ToList());
                return goods;
            case "catalog_last_purchase":
                return !cost ? [] : db.All("SELECT item_id, unit_id, price / 1000.0 AS price, date AS purchase_date, number AS invoice_number FROM (SELECT l.item_id, l.unit_id, l.price, i.date, i.number, ROW_NUMBER() OVER (PARTITION BY l.item_id, l.unit_id ORDER BY i.date DESC, l.id DESC) AS n FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id WHERE i.kind = 'purchase' AND i.void_journal_id IS NULL) WHERE n = 1 ORDER BY 1, 2");
            case "last_price":
                return db.All($"""
                    SELECT customer_id, item_id, unit_id, price / 1000.0 AS last_price, date AS last_invoice_date, doc AS last_invoice_id, 1 AS currency_id, date AS computed_at FROM (
                      SELECT *, ROW_NUMBER() OVER (PARTITION BY customer_id, item_id, unit_id ORDER BY date DESC, fresh DESC, line DESC) AS n FROM (
                        SELECT i.account_id AS customer_id, l.item_id, l.unit_id, l.price, i.date, i.id AS doc, 1 AS fresh, l.id AS line FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id WHERE i.kind = 'sale' AND i.void_journal_id IS NULL
                        UNION ALL SELECT d.account_id, l.item_id, l.unit_id, l.price, d.date, {OLD} + d.id, 0, l.id FROM old_lines l JOIN old_docs d ON d.id = l.doc_id WHERE d.kind = 'sale' AND l.item_id IS NOT NULL AND l.unit_id IS NOT NULL) x
                      JOIN parties p ON p.account_id = x.customer_id WHERE {sees}) WHERE n = 1 ORDER BY 1, 2, 3
                    """);
            case "catalog_item_value": return !stock ? [] : db.All("SELECT item_id, 0 AS value_in, 0 AS value_out, SUM(qty) / 1000.0 AS qty_base FROM stock WHERE ?1 IS NULL OR warehouse_id = ?1 GROUP BY item_id HAVING SUM(qty) <> 0 ORDER BY item_id", u.WarehouseId);
            case "catalog_item_store_stock": return !stock ? [] : db.All("SELECT item_id, warehouse_id AS store_id, qty / 1000.0 AS qty_base FROM stock WHERE qty <> 0 AND (?1 IS NULL OR warehouse_id = ?1) ORDER BY item_id, warehouse_id", u.WarehouseId);
            case "catalog_item_cost_layers":
                if (!cost) return [];
                var costs = Costs.At(db); var layers = db.All("SELECT id AS item_id, '' AS cost_method, ROUND(cost_value * 1000.0 / cost_qty) / 1000.0 AS central_avg, buy_price / 1000.0 AS central_last, ROUND(cost_value * 1000.0 / cost_qty) / 1000.0 AS central_cost, 2 AS amount_decimals FROM items WHERE cost_qty > 0 ORDER BY id");
                foreach (var l in layers) if (costs.TryGetValue(l.L("item_id"), out var each)) l["central_avg"] = l["central_cost"] = Math.Round(each, 3);
                return layers;
            case "catalog_stores": return db.All("SELECT id, id AS code, name, '' AS latin_name, id = ?2 AS device_store FROM warehouses WHERE ?1 IS NULL OR id = ?1 ORDER BY id", u.Can("stock") ? null : u.WarehouseId, WarehouseOf(db, c));
            case "catalog_invoice_types":
                var types = Types.For(db, u).Where(t => t.B("active")).Select(t =>
                {
                    var fix = t.B("fixPay"); var pay = t.S("pay") == "cash" ? 1L : 2L; var known = CONST[t.S("kind")].Const;
                    return new Row { ["id"] = t["id"], ["type_const"] = (long)known, ["name"] = t["name"], ["latin_name"] = "", ["price_tier_id"] = known is 105 or 107 ? "" : Str(100_000_000 + (t.N("levelId") ?? 1)), ["store_id"] = WarehouseOf(db, c, t), ["pay_type"] = pay, ["pay_locked"] = fix ? 1L : 0L, ["pay_options"] = fix ? pay == 1 ? "1:نقدي" : "2:آجل" : known == 102 ? "1:نقدي|2:آجل|3:نقدي وآجل" : "1:نقدي|2:آجل", ["moves_stock"] = 1L };
                }).Concat(OTHER.Select(o => new Row { ["id"] = o.Id, ["type_const"] = (long)o.Const, ["name"] = o.Name, ["latin_name"] = o.Latin, ["price_tier_id"] = o.Const is 201 or 211 ? "100000001" : "", ["store_id"] = WarehouseOf(db, c), ["pay_type"] = 2L, ["pay_locked"] = 0L, ["pay_options"] = o.Const == 108 ? "" : "2:آجل", ["moves_stock"] = o.Const == 108 ? 1L : 0L })).ToList();
                foreach (var (t, n) in types.Select((t, n) => (t, n))) t.With(new Row { ["pay_methods"] = null, ["is_pos"] = 0L, ["sort"] = (long)n, ["posts_journal"] = t.L("type_const") < 108 ? 1L : 0L, ["allow_negative"] = db.Setting("allow_negative") == "1" ? 1L : 0L, ["currency_name"] = null, ["group_id"] = 0L, ["group_name"] = "", ["group_sort"] = 0L });
                return types;
            case "catalog_bond_types":
                return new[] { (1L, "receipt", "سند قبض", "Receipt voucher"), (2L, "payment", "سند دفع", "Payment voucher") }.Select(v => new Row { ["id"] = v.Item1, ["name"] = v.Item3, ["latin_name"] = v.Item4, ["kind"] = v.Item1, ["sort"] = v.Item1, ["hidden"] = u.Can(v.Item2) && Picked(c.Device, "vouchers", v.Item1) ? 0L : 1L, ["type_key"] = 3L, ["cash_account_id"] = Cash(null), ["currency_name"] = null, ["group_id"] = 0L, ["group_name"] = "", ["group_sort"] = 0L }).ToList();
            case "catalog_offers":
                return db.All("""
                    SELECT o.id, o.id AS offer_id, o.name, o.date_from AS from_date, o.date_to AS to_date, CASE o.kind WHEN 'percent' THEN o.value / 100.0 ELSE 0 END AS discount_percent, CASE o.kind WHEN 'price' THEN MAX(x.price - o.value, 0) / 1000.0 ELSE 0 END AS discount_value, o.min_qty / 1000.0 AS min_quantity, 0 AS min_value,
                      o.item_id, o.unit_id, 1 AS quantity, 0 AS price, '' AS invoice_type_ids, NULL AS offer_kind FROM offers o JOIN item_units x ON x.id = o.unit_id WHERE o.active = 1 AND o.date_to >= ? AND o.kind IN ('percent', 'price') AND o.level_id IS NULL ORDER BY o.id
                    """, Today());
            case "catalog_accounts":
                var all = u.Can("all_accounts") || u.Can("reports");
                return db.All($"""
                    WITH RECURSIVE t(id, level) AS (SELECT id, 1 FROM accounts WHERE parent_id IS NULL UNION ALL SELECT a.id, t.level + 1 FROM accounts a JOIN t ON a.parent_id = t.id)
                    SELECT a.id, a.code, a.name, '' AS latin_name, COALESCE(a.parent_id, 0) AS parent_id, t.level, p.account_id AS customer_id, a.id = ?1 AS device_parent, (SELECT COUNT(*) FROM accounts k JOIN parties q ON q.account_id = k.id WHERE k.parent_id = a.id AND q.kind = 'customer') AS customers_under,
                      {(u.Can("reports") ? "COALESCE(b.v, 0) / 1000.0" : balance ? "CASE WHEN p.account_id IS NULL THEN NULL ELSE COALESCE(b.v, 0) / 1000.0 END" : "NULL")} AS balance
                    FROM accounts a JOIN t ON t.id = a.id LEFT JOIN parties p ON p.account_id = a.id {sums} WHERE a.active = 1 AND {(all ? "(p.account_id IS NULL OR p.kind = 'supplier' OR " + sees + ")" : $"((p.account_id IS NOT NULL AND {sees}) OR a.id IN (?1, ?2))")} ORDER BY a.code, a.id
                    """, all ? P(db.SettingId("acc_customers")) : P(db.SettingId("acc_customers"), Cash(null)));
            case "catalog_invoices":
                return db.All($"""
                    SELECT d.id AS invoice_id, d.number AS invoice_number, {WIRE} AS kind, d.type_id, d.type_name, '' AS type_latin_name, d.at AS invoice_date, COALESCE(d.account_id, {CASH_CUSTOMER}) AS customer_id, COALESCE(a.name, 'زبون نقدي') AS customer_name, d.total / 1000.0 AS total, d.discount / 1000.0 AS discount, d.tax / 1000.0 AS tax,
                      d.net / 1000.0 AS net, d.paid / 1000.0 AS paid, CASE WHEN d.account_id IS NULL OR (d.paid > 0 AND d.paid = d.net) THEN 1 WHEN d.paid = 0 THEN 2 ELSE 3 END AS payment_type, NULL AS payment_type_id, 1 AS posted, d.from_tablet, d.src = 'a' AS archived, d.memo AS description, d.warehouse_id AS store_id, COALESCE(s.username, '') AS created_by, COALESCE(s.name, '') AS created_by_name
                    FROM ({Documents(db, c)}) d LEFT JOIN accounts a ON a.id = d.account_id LEFT JOIN users s ON s.id = d.user_id ORDER BY d.id
                    """, from);
            case "catalog_invoice_lines":
                return db.All($"WITH d AS ({Documents(db, c)}) SELECT line_id, invoice_id, item_id, unit_id, quantity, price, discount, line_total, line_gross, {(cost ? "CASE WHEN quantity > 0 THEN cost_total / quantity ELSE 0 END" : "0")} AS cost, free_quantity, note FROM ({Lines()}) WHERE item_id IS NOT NULL ORDER BY line_id", from);
            case "catalog_bonds": case "catalog_bond_lines":
                var bonds = $"""
                    SELECT j.*, {AT} AS at FROM journal j WHERE j.kind IN ({Kinds(u, ("receipt", "receipt"), ("payment", "payment"))}) AND j.date >= ?1 {(u.BranchId is { } bb ? $"AND j.branch_id = {bb}" : "")} {(u.OwnDocs ? $"AND j.user_id = {u.Id}" : "")} AND NOT EXISTS (SELECT 1 FROM journal r WHERE r.reverses = j.id) AND NOT EXISTS (SELECT 1 FROM old_docs o WHERE o.journal_id = j.id)
                      AND EXISTS (SELECT 1 FROM journal_lines l LEFT JOIN parties p ON p.account_id = l.account_id WHERE l.journal_id = j.id AND {(sees == "1 = 1" ? sees : $"(p.kind = 'supplier' OR {sees})")})
                    """;
                return feed == "catalog_bonds" ? db.All($"""
                    SELECT j.id AS bond_id, j.number AS bond_number, CASE j.kind WHEN 'receipt' THEN 1 ELSE 2 END AS type_id, CASE j.kind WHEN 'receipt' THEN 'سند قبض' ELSE 'سند دفع' END AS type_name, '' AS type_latin_name, j.at AS bond_date, j.at AS entered_date, 0 AS cheque_batch, j.memo AS description, 1 AS posted, j.imported AS archived,
                      ((SELECT SUM(debit) FROM journal_lines WHERE journal_id = j.id) - {Ledger.DiscountOf(db)}) / 1000.0 AS amount, {Ledger.DiscountOf(db)} / 1000.0 AS discount, (SELECT COUNT(*) FROM cheques WHERE journal_id = j.id) AS cheque_count FROM ({bonds}) j ORDER BY j.id
                    """, from) : db.All($"""
                    SELECT l.id AS line_id, l.journal_id AS bond_id, l.account_id, a.name AS account_name, '' AS account_latin_name, a.code AS account_code, p.account_id AS customer_id, l.debit / 1000.0 AS debit, l.credit / 1000.0 AS credit, l.memo AS description
                    FROM ({bonds}) j JOIN journal_lines l ON l.journal_id = j.id JOIN accounts a ON a.id = l.account_id LEFT JOIN parties p ON p.account_id = a.id ORDER BY l.id
                    """, from);
        }
        if (!c.Signed || !SeesStatement(db, u)) return [];
        switch (feed)
        {
            case "catalog_statement_openings":
                return db.All($"""
                    SELECT p.account_id AS customer_id, ?1 || 'T00:00:00' AS window_start, ?2 || 'T00:00:00' AS items_window_start, COALESCE(s.before, 0) / 1000.0 AS opening_balance, COALESCE(s.n, 0) AS line_count, COALESCE(s.inside, 0) / 1000.0 AS line_total, COALESCE(s.chk, 0) AS line_check, COALESCE(s.docs, 0) AS line_invoices
                    FROM parties p LEFT JOIN (SELECT l.account_id, SUM(CASE WHEN j.date < ?1 THEN l.debit - l.credit ELSE 0 END) AS before, SUM(j.date >= ?1) AS n, SUM(CASE WHEN j.date >= ?1 THEN l.debit - l.credit ELSE 0 END) AS inside, SUM(CASE WHEN j.date >= ?1 THEN l.id % 1000003 ELSE 0 END) AS chk,
                        SUM(j.date >= ?1 AND (EXISTS (SELECT 1 FROM invoices i WHERE i.journal_id = j.id) OR EXISTS (SELECT 1 FROM old_docs o WHERE o.journal_id = j.id))) AS docs
                      FROM journal_lines l JOIN journal j ON j.id = l.journal_id GROUP BY l.account_id) s ON s.account_id = p.account_id WHERE {sees} ORDER BY p.account_id
                    """, statement, from);
            case "catalog_statement_lines":
                return db.All($"""
                    SELECT l.account_id AS customer_id, l.id AS line_id, {AT} AS line_date, COALESCE(t.name, o.type_name, {TITLES}) AS document_type, j.number AS document_number, CASE WHEN l.memo <> '' THEN l.memo ELSE j.memo END AS description, l.debit / 1000.0 AS debit, l.credit / 1000.0 AS credit, j.id AS batch_id, 0 AS sort, COALESCE(i.id, {OLD} + o.id, 0) AS invoice_id
                    FROM journal_lines l JOIN journal j ON j.id = l.journal_id JOIN parties p ON p.account_id = l.account_id LEFT JOIN invoices i ON i.journal_id = j.id LEFT JOIN invoice_types t ON t.id = i.type_id LEFT JOIN old_docs o ON o.journal_id = j.id
                    WHERE j.date >= ?1 AND j.date >= ?2 AND (?3 IS NULL OR l.account_id = ?3) AND {sees} ORDER BY l.account_id, l.id
                    """, statement, since, customer);
            case "catalog_statement_items":
                var everything = c with { User = c.User with { Perms = [.. c.User.Perms, "view_sale", "view_sale_return", "view_purchase", "view_purchase_return"], OwnDocs = false, BranchId = null } };
                return db.All($"WITH d AS (SELECT * FROM ({Documents(db, everything)}) WHERE src <> 'o' AND kind <> 'sale_order' AND account_id IS NOT NULL AND (?2 IS NULL OR account_id = ?2)) SELECT invoice_id, line_id, item_name, unit_name, quantity, price, line_total AS total, line_gross AS gross, discount, free_quantity, invoice_discount FROM ({Lines()}) ORDER BY line_id", string.CompareOrdinal(since, from) > 0 ? since : from, customer);
        }
        throw new AppError($"لا توجد قائمة بهذا الاسم: {feed}", 404);
    }

    // ---------- paging: a list is read once and handed out in pages, so rows never shift between them ----------

    record Snapshot(string[] Rows, string Print, long At, long Changes);
    static readonly Dictionary<string, Snapshot> kept = [];
    static bool IsId(string column) => column == "id" || column.EndsWith("_id");
    static Snapshot Take(Db db, Caller c, string feed, string since, long? customer, bool next)
    {
        var key = $"{c.DeviceId}|{c.User.Id}|{feed}|{since}|{customer}";
        // The first page starts afresh once anything at all was written; the next pages belong to the first.
        long changes; lock (db.Gate) changes = db.Num("SELECT total_changes()");
        lock (kept) { foreach (var old in kept.Where(x => Now() - x.Value.At > 3 * MINUTE).Select(x => x.Key).ToList()) kept.Remove(old); if (kept.TryGetValue(key, out var k) && (next || k.Changes == changes)) return k; }
        List<Row> rows; lock (db.Gate) rows = Feed(db, c, feed, since, customer);
        foreach (var r in rows) foreach (var column in r.Keys.ToList()) if (IsId(column) && r[column] is long id) r[column] = Str(id);
        var lines = rows.Select(r => Js.Stringify(r)).ToArray();
        using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256); foreach (var l in lines) { hash.AppendData(Encoding.UTF8.GetBytes(l)); hash.AppendData("\n"u8); }
        var made = new Snapshot(lines, lines.Length == 0 ? "0:empty" : $"{lines.Length}:{Convert.ToHexString(hash.GetHashAndReset())[..32]}", Now(), changes);
        lock (kept) kept[key] = made;
        return made;
    }
    /// <summary>One page as JSON text.</summary>
    public static string Page(Db db, Caller c, string feed, Row q)
    {
        long page = Num(q["page"]) is long p and > 0 ? p : 1, size = Num(q["pageSize"]) is long s and > 0 ? Math.Min(s, 2000) : 500;
        var since = q.S("since") is { Length: >= 10 } t && DateOnly.TryParse(t[..10], out _) ? t[..10] : ""; var customer = Num(q["customer"]) as long?; if (customer == CASH_CUSTOMER) customer = -1;
        var all = Take(db, c, feed, since, customer, page > 1); var rows = all.Rows.Skip((int)Math.Min((page - 1) * size, int.MaxValue)).Take((int)size).ToList(); var more = page * size < all.Rows.Length;
        if (!more && page == 1 && feed == "catalog_stores") lock (db.Gate) db.Run("UPDATE dist_devices SET synced_at = ? WHERE id = ?", Now(), c.DeviceId);
        return $"{{\"rows\":[{string.Join(",", rows)}],\"page\":{page},\"pageSize\":{size},\"hasMore\":{(more ? "true" : "false")},\"nextCursor\":null}}";
    }
    public static Row Fingerprint(Db db, Caller c, string feed) { var s = Take(db, c, feed, "", null, false); return new Row { ["value"] = s.Print, ["rows"] = (long)s.Rows.Length }; }
}
