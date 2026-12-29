namespace LedgerNext;

/// <summary>
/// What the goods sold had cost, by the method chosen in «خيارات ملف»: the same methods as Crystal's func_get_item_cost2.
/// The cost of every sale is worked out as of its own date and kept, so a purchase entered late corrects the invoices after it.
/// While the setting is empty nothing here acts, and costs are those of the program before it.
/// </summary>
public static class Costs
{
    public static readonly string[] METHODS = ["moving", "general", "fifo", "last", "lastbuy", "card"];
    public static string Method(Db db) => db.Setting("opt_cost");

    /// <summary>Called when the program starts: a new company follows Crystal's usual method, and anything imported meanwhile gets its costs.</summary>
    public static void Start(Db db) => db.Tx(() =>
    {
        if (!db.Any("SELECT 1 FROM settings WHERE key = 'opt_cost'")) db.Set("opt_cost", "moving");
        if (Method(db) != "") Follow(db);
    });
    public static void Choose(Db db, string method)
    {
        db.Set("opt_cost", OneOf(method, METHODS, "احتساب الكلفة")); Follow(db);
    }

    // Quantities are in thousandths of the base unit and money in thousandths, so a cost is money for one base unit.
    sealed record Event(string Kind, string Date, double Qty, double Paid, double Worth, bool Old, long Line, double Sold, double Saved);
    sealed class Goods(string method, double card, double later)
    {
        double stock, average, allQty, allWorth, last, lastBuy, owed; readonly LinkedList<(double Qty, double Cost)> layers = new();
        public void Buy(Event e)
        {
            if (e.Worth > 0 && e.Qty > 0)
            {
                last = e.Worth / e.Qty; lastBuy = e.Worth / (e.Paid > 0 ? e.Paid : e.Qty);
                average = stock > 0 ? (stock * average + e.Worth) / (stock + e.Qty) : last; allQty += e.Qty; allWorth += e.Worth;
            }
            In(e.Qty);
        }
        /// <summary>Goods that come in without a price of their own, and those of a purchase, at the last known cost.</summary>
        public void In(double qty, bool first = false)
        {
            stock += qty; var pays = Math.Min(owed, qty); owed -= pays; qty -= pays;
            if (qty <= 0) return;
            if (first) layers.AddFirst((qty, last)); else layers.AddLast((qty, last));
        }
        public double Out(double qty)
        {
            stock -= qty; double left = qty, worth = 0;
            while (left > 0 && layers.First is { } l)
            {
                var take = Math.Min(left, l.Value.Qty); worth += take * l.Value.Cost; left -= take;
                if (take < l.Value.Qty) l.Value = (l.Value.Qty - take, l.Value.Cost); else layers.RemoveFirst();
            }
            owed += left; return qty > 0 ? (worth + left * last) / qty : 0;
        }
        /// <summary>What one unit left in stock is worth. First in, first out has goods of several prices left.</summary>
        public (double Each, bool Guess) Left() => method == "fifo" && stock > 0 && layers.Count > 0 && layers.Sum(l => l.Qty * l.Cost) is > 0 and var worth ? (worth / layers.Sum(l => l.Qty), false) : Now();
        /// <summary>One unit's cost now. Nothing bought yet: the price on the item's card as Crystal does, or else the first purchase after.</summary>
        public (double Each, bool Guess) Now(double? fifo = null)
        {
            var c = method switch { "moving" => average, "general" => allQty > 0 ? allWorth / allQty : 0, "fifo" => fifo ?? (layers.First is { } l ? l.Value.Cost : last), "last" => last, "lastbuy" => lastBuy, _ => card };
            if (c <= 0) c = last;
            return c > 0 ? (c, false) : card > 0 ? (card, true) : (later, true);
        }
    }

    static Dictionary<long, List<Event>> Events(Db db, IReadOnlyCollection<long>? items)
    {
        var all = new Dictionary<long, List<Event>>(); var ids = items == null ? "" : string.Join(',', items); string In(string c) => items == null ? "" : $"AND {c} IN ({ids})";
        void Add(long item, Event e) { if (all.TryGetValue(item, out var l)) l.Add(e); else all[item] = [e]; }
        Event Read(Row l, double worth, bool old, double saved)
        {
            double qty = l.L("base_qty"), given = l.L("gift"), counted = l.L("qty") + given;
            return new(l.S("kind"), l.S("date"), qty, counted > 0 ? qty * (counted - given) / counted : qty, worth, old, l.L("id"), l.L("amount"), saved);
        }
        foreach (var l in db.All($"""
            SELECT l.id, l.item_id, d.kind, d.date, l.base_qty, l.qty, l.gift, l.amount, CASE l.cost_src WHEN 'crystal' THEN l.cost ELSE 0 END AS saved FROM old_lines l JOIN old_docs d ON d.id = l.doc_id
            WHERE l.item_id IS NOT NULL AND d.kind <> 'sale_order' {In("l.item_id")} ORDER BY d.date, d.id, l.id
            """)) Add(l.L("item_id"), Read(l, l.L("amount"), true, l.L("saved")));
        // What the archive does not explain of the imported balance comes in without a price.
        foreach (var r in db.All($"SELECT item_id, SUM(qty) AS q FROM stock_moves WHERE user_id IS NULL AND invoice_id IS NULL {In("item_id")} GROUP BY item_id"))
            Add(r.L("item_id"), new("balance", "", r.L("q"), 0, 0, true, 0, 0, 0));
        // A cancelled invoice counts as never written.
        foreach (var l in db.All($"""
            SELECT * FROM (
              SELECT l.id, l.item_id, i.kind, i.date, l.base_qty, l.qty, l.gift, l.amount, l.cost, (SELECT MIN(id) FROM stock_moves WHERE invoice_id = i.id) AS seq FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id WHERE i.void_journal_id IS NULL {In("l.item_id")}
              UNION ALL SELECT 0, item_id, 'move', date, qty, 0, 0, 0, 0, id FROM stock_moves WHERE user_id IS NOT NULL AND invoice_id IS NULL {In("item_id")}) ORDER BY date, seq, id
            """)) Add(l.L("item_id"), Read(l, l.L("cost"), false, 0));
        return all;
    }

    /// <summary>Goes through one item's life; seen gets the cost of each sale and return. Stops after `until`.</summary>
    static Goods Walk(string method, double card, List<Event> events, string until, Action<Event, double, bool>? seen)
    {
        var first = events.FirstOrDefault(e => e.Kind is "opening" or "purchase" && e.Worth > 0 && e.Qty > 0); double explained = 0;
        var g = new Goods(method, card, first == null ? 0 : first.Worth / first.Qty);
        foreach (var e in events)
        {
            if (!e.Old && string.CompareOrdinal(e.Date, until) > 0) break;
            switch (e.Kind)
            {
                case "opening" or "purchase": g.Buy(e); explained += e.Qty; break;
                case "stock_in": g.In(e.Qty); explained += e.Qty; break;
                case "stock_out" or "purchase_return": g.Out(e.Qty); explained -= e.Qty; break;
                case "sale": { var had = g.Now(); var each = g.Out(e.Qty); var c = method == "fifo" && each > 0 ? (each, false) : had; seen?.Invoke(e, c.Item1, c.Item2); explained -= e.Qty; break; }
                case "sale_return": { var c = g.Now(); seen?.Invoke(e, c.Each, c.Guess); g.In(e.Qty, true); explained += e.Qty; break; }
                case "move": if (e.Qty > 0) g.In(e.Qty); else g.Out(-e.Qty); break;
                case "balance": { var more = e.Qty - explained; if (more > 0) g.In(more); else if (more < 0) g.Out(-more); break; }
            }
        }
        return g;
    }
    static Dictionary<long, double> Cards(Db db) => db.All("SELECT id, buy_price FROM items").ToDictionary(r => r.L("id"), r => r.L("buy_price") / 1000.0);

    /// <summary>The cost of one base unit of each item as of a date, or now. Items whose cost cannot be told are left out. sure: without those priced from the card.</summary>
    public static Dictionary<long, double> At(Db db, IReadOnlyCollection<long>? items = null, string until = "9999", string? method = null, bool sure = false)
    {
        var m = method ?? Method(db); var found = new Dictionary<long, double>(); if (m == "" || items is { Count: 0 }) return found;
        var cards = items == null ? Cards(db) : items.Distinct().ToDictionary(i => i, i => (db.Val("SELECT buy_price FROM items WHERE id = ?", i) as long? ?? 0) / 1000.0);
        foreach (var (id, events) in Events(db, items)) { var (each, guess) = Walk(m, cards.GetValueOrDefault(id), events, until, null).Now(); if (each > 0 && !(sure && guess)) found[id] = each; }
        return found;
    }

    /// <summary>What the goods in stock are worth, for each unit, as of a date or now; null while the setting is empty.
    /// Goods never bought have no worth here, as in Crystal's stock take: most of them only stand below zero.</summary>
    public static Dictionary<long, double>? Stock(Db db, string until = "9999")
    {
        var m = Method(db); if (m == "") return null;
        var cards = Cards(db); var found = Events(db, null).ToDictionary(x => x.Key, x => Walk(m, cards.GetValueOrDefault(x.Key), x.Value, until, null).Left());
        return found.Where(x => x.Value.Each > 0 && !x.Value.Guess).ToDictionary(x => x.Key, x => x.Value.Each);
    }
    public static long? Worth(Dictionary<long, double> costs, long item, long qty) => costs.TryGetValue(item, out var c) ? (long)Math.Round(c * qty) : null;

    /// <summary>Works out again what sales of these items had cost, or of all, and writes only what changed.</summary>
    public static void Follow(Db db, IReadOnlyCollection<long>? items = null)
    {
        var method = Method(db); if (method == "" || items is { Count: 0 }) return;
        var cards = Cards(db); var invoices = new HashSet<long>(); var only = items == null ? "" : $"WHERE item_id IN ({string.Join(',', items)})";
        var kept = db.All($"SELECT line_id, cost, src FROM old_costs {only}").ToDictionary(r => r.L("line_id"), r => (Cost: r.L("cost"), Src: r.S("src")));
        var stored = db.All($"SELECT id, cost, invoice_id FROM invoice_lines {only}").ToDictionary(r => r.L("id"), r => (Cost: r.L("cost"), Invoice: r.L("invoice_id")));
        foreach (var (id, events) in Events(db, items))
            Walk(method, cards.GetValueOrDefault(id), events, "9999", (e, each, guess) =>
            {
                var cost = (long)Math.Round(each * e.Qty);
                if (!e.Old)
                {
                    if (stored[e.Line].Cost == cost) return;
                    db.Run("UPDATE invoice_lines SET cost = ? WHERE id = ?", cost, e.Line); invoices.Add(stored[e.Line].Invoice); return;
                }
                if (method == "moving" && e.Saved > 0) { if (kept.Remove(e.Line)) db.Run("DELETE FROM old_costs WHERE line_id = ?", e.Line); return; } // Crystal's own figure
                // More than twice the sale comes from a purchase entered in the wrong unit.
                var fits = cost > 0 && (e.Sold <= 0 || cost <= 2 * e.Sold); (long, string) now = fits ? (cost, guess ? "estimate" : "") : (0, "");
                if (kept.Remove(e.Line, out var was) && was == now) return;
                db.Run("INSERT INTO old_costs VALUES (?,?,?,?) ON CONFLICT (line_id) DO UPDATE SET item_id = excluded.item_id, cost = excluded.cost, src = excluded.src", e.Line, id, now.Item1, now.Item2);
            });
        foreach (var line in kept.Keys) db.Run("DELETE FROM old_costs WHERE line_id = ?", line); // of an archive imported again
        foreach (var i in invoices)
            db.Run("""
                UPDATE invoices SET cost = x.c, profit = CASE kind WHEN 'sale' THEN invoices.cost + profit - x.c ELSE x.c - (invoices.cost - profit) END
                FROM (SELECT SUM(cost) AS c FROM invoice_lines WHERE invoice_id = ?1) x WHERE id = ?1
                """, i);
    }
}
