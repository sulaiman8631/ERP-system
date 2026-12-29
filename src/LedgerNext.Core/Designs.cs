using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Xml.Linq;

namespace LedgerNext;

/// <summary>
/// Crystal's print designs, kept with the company and handed to the salespeople's tablets, which draw a document on them.
/// Crystal saves a design as FastReport XML in reportlist1\company\[number]_save.rcs; tbl_reports_list says which type it prints.
/// </summary>
public static class Designs
{
    static bool added;
    /// <summary>What can be given a design: our type, its name, and Crystal's own type of the same document (const, then the usual id).</summary>
    static readonly (string Key, string Name, int Const, string Usual)[] FOR = [
        ("1", "فاتورة مبيع", 102, "2"), ("2", "مرتجع مبيع", 104, "3"), ("3", "فاتورة شراء", 105, "9"), ("4", "مرتجع شراء", 107, "4"),
        ("9001", "طلبية مبيع", 201, "2000001"), ("9002", "عرض سعر", 211, "4000001"), ("9003", "طلبية شراء", 202, "2000002"), ("9004", "مناقلة", 108, "14"), ("v1", "سند قبض", 0, "v-1"), ("v2", "سند دفع", 0, "v-1"), ("statement", "كشف حساب", 0, "s")];

    public static void AddOffice()
    {
        if (added) return; added = true;
        Api.Add("GET", "designs", (Api.Handler)List); Api.Add("POST", "designs", (Api.Handler)Choose);
        // Anyone who may open a document may print it, so choosing its design asks for no right of its own.
        Api.Add("GET", "print-designs", (Db db, User u, Row q) => new Row { ["designs"] = db.All("SELECT id, name FROM print_designs WHERE use = ? ORDER BY name, id", q.S("use")), ["chosen"] = new Row(FOR.ToDictionary(f => f.Key, f => (object?)Given(Chosen(db), f.Key))) });
        Api.Add("GET", "print-design", (Db db, User u, Row q) => Js.ParseRow(db.Val("SELECT design FROM print_designs WHERE id = ?", q.S("id")) as string ?? throw new AppError("التصميم غير موجود", 404)).With("id", q.S("id")));
        Api.Add("POST", "designs/import", (Db db, User u, Row _) =>
        {
            Auth.NeedAdmin(u); var (root, company) = Find() ?? throw new AppError("لم أجد مجلد كريستال على جهاز الخادم");
            var n = Import(db, root, company); db.Log(u, "استيراد تصاميم كريستال", $"{n}"); return List(db, u, []);
        });
    }

    // ---------- the office ----------

    static Row Chosen(Db db) => db.Setting("opt_designs") is var s and not "" ? Js.ParseRow(s) : [];
    /// <summary>The program's own paper, as one of the designs of a type. A document has it in three sizes.</summary>
    static readonly string[] OWN = ["own:A4", "own:A5", "own:80mm"];
    /// <summary>The designs of a type, the usual one first. A type with one prints at once; with more, the user is asked.</summary>
    static List<string> Given(Row chosen, string key) => chosen[key] is List<object?> l ? l.OfType<string>().Where(x => x != "").ToList() : chosen.S(key) is var one and not "" ? [one] : [];
    static object List(Db db, User u, Row _)
    {
        u.Need("settings"); var chosen = Chosen(db);
        return new Row
        {
            ["designs"] = db.All("SELECT id, name, saved, use FROM print_designs ORDER BY use, name, id"),
            ["types"] = FOR.Select(f => new Row { ["key"] = f.Key, ["name"] = f.Name, ["use"] = Use(f.Key), ["designs"] = Given(chosen, f.Key) }).ToList(), ["found"] = Find() != null,
        };
    }
    static string Use(string key) => key == "statement" ? "statement" : key[0] == 'v' ? "voucher" : "document";
    static object? Choose(Db db, User u, Row input)
    {
        u.Need("settings"); var chosen = Chosen(db);
        foreach (var f in FOR) if (input.Has(f.Key))
        {
            var ids = Given(input, f.Key).Distinct().ToList(); var use = Use(f.Key);
            foreach (var id in ids) if (use == "document" ? !OWN.Contains(id) && !Exists(db, id, use) : id != "own:" && !Exists(db, id, use)) throw new AppError("التصميم غير موجود");
            chosen[f.Key] = ids.Cast<object?>().ToList();
        }
        db.Set("opt_designs", Js.Stringify(chosen)); db.Log(u, "اختيار تصاميم الطباعة"); return Ledger.OK;
    }

    static bool Exists(Db db, string id, string use) => db.Any("SELECT 1 FROM print_designs WHERE id = ? AND use = ?", id, use);

    /// <summary>Crystal's folder on this computer and the company it worked on last. The place is never taken from a request: programs are run from it.</summary>
    static (string Root, string Company)? Find()
    {
        foreach (var d in DriveInfo.GetDrives().Where(d => d.DriveType == DriveType.Fixed && d.IsReady))
        {
            var root = Path.Combine(d.RootDirectory.FullName, "HPC Tech"); var data = Path.Combine(root, "MariaDB", "data");
            if (!Directory.Exists(data)) continue;
            var last = Directory.GetDirectories(data, "db_account_*").Select(c => new FileInfo(Path.Combine(c, "tbl_invoice_list.MYD"))).Where(f => f.Exists).MaxBy(f => f.LastWriteTimeUtc);
            if (last != null) return (root, last.Directory!.Name);
        }
        return null;
    }

    /// <summary>Reads the designs again. What was chosen for a type stays; a type without a choice gets the design Crystal prints it with.</summary>
    public static int Import(Db db, string root, string company)
    {
        var folder = Path.Combine(root, "Accounting", "reportlist1", company); if (!Directory.Exists(folder)) throw new AppError("لا توجد تصاميم محفوظة لهذه الشركة في كريستال");
        // Each save is a new file with the number after the id raised; the highest is the one in use.
        var files = Directory.GetFiles(folder, "*.rcs").Select(f => (Path: f, Match: Regex.Match(Path.GetFileName(f), @"^\[0*(\d+)\](?:_(\d+))?\.rcs$"))).Where(f => f.Match.Success)
            .GroupBy(f => f.Match.Groups[1].Value).ToDictionary(g => g.Key, g => g.MaxBy(f => f.Match.Groups[2].Success ? int.Parse(f.Match.Groups[2].Value, CultureInfo.InvariantCulture) : -1).Path);
        var rows = Importer.WithCopy(root, company, q => q("""
            SELECT JSON_OBJECT('id', CAST(r_id AS CHAR), 'cat', r_type_const, 'type', CAST(r_type_id AS CHAR), 'name', in_type_name, 'const', in_type_const) FROM tbl_reports_list LEFT JOIN tbl_invoice_type ON r_type_const = 1 AND in_type_id = r_type_id
            WHERE r_type_const IN (1, 2, 20) AND r_lang_id = 1 AND r_xe_delete = 0;
            """), ["reports_list", "invoice_type"]);
        return db.Tx(() =>
        {
            var chosen = Chosen(db); var kept = new HashSet<string>(); var byType = new Dictionary<string, string>(); var consts = new Dictionary<string, int>();
            foreach (var r in rows)
            {
                string id = r.S("id"), use = r.L("cat") switch { 1 => "document", 2 => "voucher", _ => "statement" }; if (!files.TryGetValue(id, out var file)) continue;
                if (use == "voucher" && r.S("type") != "-1") continue; // journal entries of the office, which a tablet does not write
                Row design; try { design = Parse(File.ReadAllText(file)); } catch (FormatException) { continue; }
                // A form opened in the designer and left with nothing of the document on it, or of a type since deleted.
                if (!((List<Row>)design["bands"]!).Any(b => ((List<Row>)b["elements"]!).Any(e => e["field"] != null)) || (use == "document" && r["name"] == null)) continue;
                var name = use == "voucher" ? "سند" : use == "statement" ? "كشف حساب" : r.S("name");
                db.Run("INSERT INTO print_designs (id, name, use, saved, design) VALUES (?,?,?,?,?) ON CONFLICT (id) DO UPDATE SET name = excluded.name, use = excluded.use, saved = excluded.saved, design = excluded.design", id, name, use, File.GetLastWriteTime(file).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), Js.Stringify(design));
                kept.Add(id); byType[use == "voucher" ? "v-1" : use == "statement" ? "s" : r.S("type")] = id; if (use == "document") consts[id] = (int)r.L("const");
            }
            foreach (var d in db.All("SELECT id FROM print_designs")) if (!kept.Contains(d.S("id"))) db.Run("DELETE FROM print_designs WHERE id = ?", d["id"]);
            foreach (var f in FOR)
            {
                var had = Given(chosen, f.Key); var still = had.Where(x => x.StartsWith("own:", StringComparison.Ordinal) || kept.Contains(x)).ToList();
                if (chosen.Has(f.Key) && (had.Count == 0 || still.Count > 0)) chosen[f.Key] = still.Cast<object?>().ToList();
                else chosen[f.Key] = byType.GetValueOrDefault(f.Usual) ?? consts.Where(c => c.Value == f.Const && f.Const != 0).Select(c => c.Key).FirstOrDefault() ?? "";
            }
            db.Set("opt_designs", Js.Stringify(chosen)); return kept.Count;
        });
    }

    // ---------- the tablets ----------

    /// <summary>
    /// The designs a tablet holds, each with the types it prints. The ones given to no type come too;
    /// once the office gives nothing a design, none is sent. A tablet fetches one again only when its version changes, so the types and
    /// the company's name are part of it.
    /// </summary>
    static List<Row> InUse(Db db)
    {
        var all = Chosen(db); var chosen = all.Keys.SelectMany(k => Given(all, k).Select(id => (id, k))).Where(x => !x.id.StartsWith("own:", StringComparison.Ordinal)).ToLookup(x => x.id, x => x.k); if (chosen.Count == 0) return [];
        var company = db.Setting("company");
        return db.All("SELECT id, name, use, design FROM print_designs").Select(d =>
        {
            var keys = chosen[d.S("id")].Order(StringComparer.Ordinal).ToList(); if (keys.Count == 0 && d.S("use") == "statement") return null;
            List<string> invoices = keys.Where(k => Use(k) == "document").ToList(), vouchers = keys.Where(k => Use(k) == "voucher").Select(k => k[1..]).ToList();
            var kind = d.S("use") switch { "voucher" => "Receipt", "statement" => "Statement", _ => invoices.Count == 1 && invoices[0] == "9001" ? "Order" : "Invoice" };
            var version = Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes($"1|{string.Join(',', keys)}|{company}|{d.S("design")}")))[..16];
            return new Row { ["id"] = d["id"], ["name"] = d["name"], ["typeCode"] = string.Join(',', keys.Where(k => Given(all, k).Any(x => x.StartsWith("own:", StringComparison.Ordinal)))), // the types that may also go out on the app's own paper
                 ["kind"] = kind, ["version"] = version, ["invoiceTypeIds"] = invoices, ["voucherTypeIds"] = vouchers };
        }).OfType<Row>().OrderBy(r => r.S("name"), StringComparer.Ordinal).ToList();
    }
    public static List<Row> ForTablets(Db db) => InUse(db);
    public static Row ForTablet(Db db, string id)
    {
        var d = InUse(db).FirstOrDefault(r => r.S("id") == id) ?? throw new AppError("التصميم غير موجود", 404); var design = Js.ParseRow((string)db.Val("SELECT design FROM print_designs WHERE id = ?", id)!);
        return d.With(design).With(new Row { ["companyName"] = db.Setting("company") });
    }

    // ---------- FastReport's file ----------
    // The rules are those of the distribution service the tablets were first written for (FastReportDesignParser).

    const double PT = 72.0 / 96; // positions are in pixels at 96 to the inch
    static readonly Dictionary<string, string> BANDS = new() { ["TfrxReportTitle"] = "Title", ["TfrxPageHeader"] = "PageHeader", ["TfrxColumnHeader"] = "PageHeader", ["TfrxGroupHeader"] = "PageHeader", ["TfrxMasterData"] = "Detail", ["TfrxDetailData"] = "Detail", ["TfrxReportSummary"] = "Summary", ["TfrxGroupFooter"] = "Summary", ["TfrxPageFooter"] = "PageFooter" };
    static readonly string[] PRINTED = ["Title", "PageHeader", "Detail", "Summary", "PageFooter"];
    static string? At(XElement e, string name) => e.Attribute(name)?.Value;
    static double? Num(XElement e, string name) => double.TryParse(At(e, name), NumberStyles.Float, CultureInfo.InvariantCulture, out var v) ? v : null;

    public static Row Parse(string xml)
    {
        XElement? page; try { page = XDocument.Parse(xml).Root?.Elements("TfrxReportPage").FirstOrDefault(); } catch (System.Xml.XmlException e) { throw new FormatException(e.Message); }
        if (page == null) throw new FormatException("Not a FastReport design");
        double w = Num(page, "PaperWidth") ?? 210, h = Num(page, "PaperHeight") ?? 297; var wide = At(page, "Orientation") == "poLandscape";
        // Before printing FastReport stretches every band across the paper between its margins, whatever width it was saved with.
        var across = (w - (Num(page, "LeftMargin") ?? 0) - (Num(page, "RightMargin") ?? 0)) * 96 / 25.4;
        var bands = new List<(string Kind, double Height, List<Row> Elements)>(); var parent = new Dictionary<string, int>();
        foreach (var e in page.Elements())
        {
            // A child continues under the band that names it, wherever it stands in the file, or else the one before it. Crystal keeps letterheads and column headings in them.
            var child = e.Name.LocalName == "TfrxChild" && bands.Count > 0; if (!child && !BANDS.ContainsKey(e.Name.LocalName)) continue;
            var own = child && At(e, "Name") is { Length: > 0 } called && parent.TryGetValue(called, out var at) ? at : bands.Count - 1;
            var (height, elements) = ((Num(e, "Height") ?? 0) * PT, Elements(e, across - (Num(e, "Left") ?? 0)));
            if (child) { var over = bands[own]; foreach (var x in elements) x["topPt"] = (double)x["topPt"]! + over.Height; bands[own] = (over.Kind, over.Height + height, [.. over.Elements, .. elements]); }
            else { bands.Add((BANDS[e.Name.LocalName], height, elements)); own = bands.Count - 1; }
            if (At(e, "Child") is { Length: > 0 } next) parent[next] = own;
        }
        double M(string side) => Num(page, side) ?? 0;
        return new Row
        {
            // The sheet upright; the tablet turns it by "landscape".
            ["page"] = new Row { ["widthMm"] = Math.Min(w, h), ["heightMm"] = Math.Max(w, h), ["marginLeftMm"] = M("LeftMargin"), ["marginRightMm"] = M("RightMargin"), ["marginTopMm"] = M("TopMargin"), ["marginBottomMm"] = M("BottomMargin"),
                ["landscape"] = wide, ["rightToLeft"] = page.Descendants().Any(x => At(x, "RTLReading") == "True"), ["continuous"] = At(page, "EndlessHeight") == "True" },
            // The designer saves bands in the order they were made; they are printed in this one.
            ["bands"] = bands.OrderBy(b => Array.IndexOf(PRINTED, b.Kind)).Select(b => new Row { ["kind"] = b.Kind, ["heightPt"] = b.Height, ["elements"] = b.Elements }).ToList(),
        };
    }

    static List<Row> Elements(XElement band, double width)
    {
        var boxes = band.Elements().Where(e => e.Name.LocalName is "TfrxMemoView" or "TfrxLineView").ToList(); var placed = new Dictionary<XElement, (double Left, double Width)>(); double left = 0, right = width;
        // The columns of a table are stacked from the edge they are aligned to, one against the next; Left is only where each was dropped.
        if (width > 0)
        {
            foreach (var b in boxes)
            {
                var own = Num(b, "Width") ?? 0;
                switch (At(b, "Align")) { case "baLeft": placed[b] = (left, own); left += own; break; case "baRight": right -= own; placed[b] = (right, own); break; case "baCenter": placed[b] = ((width - own) / 2, own); break; }
            }
            foreach (var b in boxes) if (At(b, "Align") is "baWidth" or "baClient") placed[b] = (left, Math.Max(0, right - left));
        }
        return boxes.Select(b => Element(b, placed.TryGetValue(b, out var p) ? p : null)).OfType<Row>().ToList();
    }
    static readonly Regex VARIABLE = new(@"<\[\*([0-9A-Fa-f-]{36})\*\]>"), FIELD = new(@"\[\s*\w+\.""([^""]+)""\s*\]");
    static Row? Element(XElement e, (double Left, double Width)? placed)
    {
        // Crystal fills some boxes from variables it knows only by number; the tablet tells them by that number or by the label beside them.
        string raw = At(e, "Text") ?? "", text = VARIABLE.Replace(raw, "").Trim(); var framed = (Num(e, "Frame.Typ") ?? 0) != 0; var line = e.Name.LocalName == "TfrxLineView";
        var field = At(e, "DataField") is { } f && f.Trim() != "" ? f : FIELD.Match(raw) is { Success: true } m ? m.Groups[1].Value : text == "" && VARIABLE.Match(raw) is { Success: true } v ? "var:" + v.Groups[1].Value : null;
        var kind = line ? "Line" : field != null ? "Field" : "Text"; if (kind == "Text" && text == "" && !framed) return null;
        var style = (int)(Num(e, "Font.Style") ?? 0); var color = (long)(Num(e, "Font.Color") ?? 0); if (color is < 0 or > 0xFFFFFF) color = 0; // a colour of the system's; black on paper
        return new Row
        {
            ["leftPt"] = (placed?.Left ?? Num(e, "Left") ?? 0) * PT, ["topPt"] = (Num(e, "Top") ?? 0) * PT, ["widthPt"] = (placed?.Width ?? Num(e, "Width") ?? 0) * PT, ["heightPt"] = (Num(e, "Height") ?? 0) * PT, ["kind"] = kind, ["field"] = field, ["text"] = kind == "Text" ? text : null,
            ["style"] = new Row
            {
                ["fontFamily"] = At(e, "Font.Name") is { Length: > 0 } font ? font : "Tahoma", ["fontSizePt"] = Math.Round(Math.Abs(Num(e, "Font.Height") ?? -11) * PT, 2), ["bold"] = (style & 1) != 0, ["italic"] = (style & 2) != 0,
                ["align"] = At(e, "HAlign") switch { "haRight" => "Right", "haCenter" => "Center", "haBlock" => "Justify", _ => "Left" }, ["color"] = $"#{color & 0xFF:X2}{(color >> 8) & 0xFF:X2}{(color >> 16) & 0xFF:X2}", ["framed"] = framed,
                ["wordWrap"] = At(e, "WordWrap") != "False", ["vAlign"] = At(e, "VAlign") switch { "vaBottom" => "Bottom", "vaCenter" => "Center", _ => "Top" },
            },
        };
    }
}
