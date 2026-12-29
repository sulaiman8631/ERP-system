using System.Text.Json;

namespace LedgerNext.Desktop;

/// <summary>How this computer is used, kept in ledger.json beside the program together with the server's own options.</summary>
public sealed class Setup
{
    public static readonly string Folder = AppContext.BaseDirectory, File = Path.Combine(Folder, "ledger.json");
    readonly Row all = System.IO.File.Exists(File) ? Js.Parse(System.IO.File.ReadAllText(File)) as Row ?? [] : [];
    /// <summary>The main computer's address; empty when the data is on this one.</summary>
    public string Server => all.S("server");
    public bool Lan => all.True("lan");
    public bool Chosen => all.ContainsKey("server") || all.ContainsKey("lan") || all.ContainsKey("data") || System.IO.File.Exists(Path.Combine(Folder, "data", "company.db"));
    public void Save(string server, bool lan)
    {
        all["server"] = server; all["lan"] = lan;
        System.IO.File.WriteAllText(File, JsonSerializer.Serialize(all, new JsonSerializerOptions { WriteIndented = true, Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping }));
    }
    /// <summary>What people type, such as «server» or 192.168.1.5, made into a full address.</summary>
    public static Uri? Address(string typed)
    {
        typed = typed.Trim().TrimEnd('/'); if (typed == "") return null;
        var bare = !typed.Contains("://");
        if (!Uri.TryCreate(bare ? "http://" + typed : typed, UriKind.Absolute, out var u) || u.Scheme is not ("http" or "https") || u.Host == "") return null;
        return new Uri((bare && u.IsDefaultPort ? new UriBuilder(u) { Port = 4680 }.Uri : u).GetLeftPart(UriPartial.Authority));
    }
    static readonly HttpClient http = new(new HttpClientHandler { UseProxy = false }) { Timeout = TimeSpan.FromSeconds(4) };
    /// <summary>Whether our program answers there.</summary>
    public static async Task<bool> Answers(Uri at)
    {
        try { return Js.Parse(await http.GetStringAsync(new Uri(at, "/api/status"))) is Row r && r.ContainsKey("setup") && r.ContainsKey("company"); } catch (Exception e) when (e is HttpRequestException or TaskCanceledException or JsonException) { return false; }
    }
}

static class Program
{
    [STAThread]
    static void Main(string[] args)
    {
        ApplicationConfiguration.Initialize();
        // One window for each copy of the program: opening it again shows the one already open.
        var name = "LedgerNext-" + Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(Setup.Folder.ToLowerInvariant())))[..16];
        using var only = new Mutex(true, name, out var first); using var call = new EventWaitHandle(false, EventResetMode.AutoReset, name + "-show");
        if (!first) { call.Set(); return; }
        Application.ThreadException += (_, e) => Tell(e.Exception.Message);
        using var window = new MainWindow(args);
        ThreadPool.RegisterWaitForSingleObject(call, (_, _) => { if (window.IsHandleCreated) window.BeginInvoke(window.Raise); }, null, -1, false);
        Application.Run(window);
    }
    public static DialogResult Tell(string text, MessageBoxButtons buttons = MessageBoxButtons.OK, MessageBoxIcon icon = MessageBoxIcon.Warning) =>
        MessageBox.Show(text, "Ledger Next", buttons, icon, MessageBoxDefaultButton.Button1, MessageBoxOptions.RtlReading | MessageBoxOptions.RightAlign);
}
