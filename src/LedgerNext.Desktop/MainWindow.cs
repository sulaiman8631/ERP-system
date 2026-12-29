using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace LedgerNext.Desktop;

/// <summary>The program in a window of its own. It runs the server inside it, or uses the one on the main computer.</summary>
sealed class MainWindow : Form
{
    public static readonly Icon OwnIcon = Icon.ExtractAssociatedIcon(Environment.ProcessPath!)!;
    readonly string[] args; readonly WebView2 web = new() { Dock = DockStyle.Fill, Visible = false };
    readonly Label words = new() { Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleCenter, Font = new("Tahoma", 12), RightToLeft = RightToLeft.Yes, Text = "جارٍ فتح البرنامج…" };
    readonly FlowLayoutPanel ways = new() { Dock = DockStyle.Bottom, Height = 90, Padding = new(20), Visible = false, FlowDirection = FlowDirection.RightToLeft };
    Running? run; Uri? at; bool closing;

    public MainWindow(string[] args)
    {
        this.args = args; Text = "Ledger Next"; Icon = OwnIcon; StartPosition = FormStartPosition.CenterScreen; MinimumSize = new(420, 480); Size = new(1366, 860); WindowState = FormWindowState.Maximized; BackColor = Color.White;
        Button Way(string text, Func<Task> go) { var b = new Button { Text = text, AutoSize = true, MinimumSize = new(130, 36), Font = new("Tahoma", 10) }; b.Click += async (_, _) => await go(); return b; }
        ways.Controls.AddRange([Way("إعادة المحاولة", Open), Way("طريقة تشغيل البرنامج", Choose)]);
        Controls.AddRange([web, words, ways]); Load += async (_, _) => await Open(); FormClosing += Goodbye;
    }
    public void Raise() { if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Maximized; Activate(); }
    void Say(string text, bool failed = false) { web.Visible = false; words.Visible = true; words.Text = text; ways.Visible = failed; }

    async Task Open()
    {
        try
        {
            Say("جارٍ فتح البرنامج…"); var setup = new Setup();
            if (!setup.Chosen && args.Length == 0) { using var d = new SetupDialog(setup); if (d.ShowDialog(this) != DialogResult.OK) { closing = true; Close(); return; } setup = new Setup(); }
            if (setup.Server != "") at = Setup.Address(setup.Server) ?? throw new AppError($"عنوان غير صحيح: {setup.Server}");
            else
            {
                var o = RunOptions.Read(args, Setup.Folder); at = new Uri(o.Url);
                // The service may already be running the same company; two servers must not open one file.
                if (run == null && !await Setup.Answers(at))
                {
                    var made = await Task.Run(() => Running.Create(o));
                    try { await made.Start(); run = made; } catch { await made.DisposeAsync(); throw; }
                }
            }
            await Show(at);
        }
        catch (WebView2RuntimeNotFoundException) { Say("يحتاج البرنامج إلى «Microsoft Edge WebView2 Runtime» من موقع مايكروسوفت.\nثبّته ثم اضغط «إعادة المحاولة»، أو افتح البرنامج في المتصفح.", true); }
        catch (IOException e) when (e.InnerException is Microsoft.AspNetCore.Connections.AddressInUseException) { Say("المنفذ مستعمل من برنامج آخر على هذا الجهاز.\nأغلق البرنامج الآخر، أو غيّر \"port\" في ledger.json.", true); }
        catch (System.Runtime.InteropServices.COMException e) { Say($"تعذر فتح نافذة العرض. أغلق النسخ الأخرى من البرنامج ثم أعد المحاولة.\n{e.Message}", true); }
        catch (Exception e) when (e is AppError or DbError or IOException or UnauthorizedAccessException or HttpRequestException) { Say($"تعذر فتح البرنامج.\n{e.Message}", true); }
    }

    async Task Show(Uri at)
    {
        if (web.CoreWebView2 == null)
        {
            // A plain address inside the office is trusted like this computer, so that the program also opens while the server is off.
            var o = new CoreWebView2EnvironmentOptions { Language = "ar", AdditionalBrowserArguments = at is { Scheme: "http", IsLoopback: false } ? $"--unsafely-treat-insecure-origin-as-secure={at.GetLeftPart(UriPartial.Authority)}" : "" };
            var folder = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "LedgerNext", "web", System.Text.RegularExpressions.Regex.Replace(at.Authority, @"[^\w.-]", "_")); // one for each server: windows that share a folder must have the same options
            await web.EnsureCoreWebView2Async(await CoreWebView2Environment.CreateAsync(null, folder, o)); var c = web.CoreWebView2!;
            c.Settings.IsStatusBarEnabled = false; c.Settings.AreDevToolsEnabled = false; c.Settings.IsPasswordAutosaveEnabled = false;
            c.DocumentTitleChanged += (_, _) => Text = c.DocumentTitle is { Length: > 0 } t ? t : "Ledger Next";
            // Only the program itself opens here.
            c.NavigationStarting += (_, e) => { if (!Ours(e.Uri)) e.Cancel = true; };
            c.NewWindowRequested += (_, e) => { if (!Ours(e.Uri) && !e.Uri.StartsWith("blob:")) e.Handled = true; };
            c.NavigationCompleted += (_, e) =>
            {
                if (e.IsSuccess) BeginInvoke(() => { web.Visible = true; words.Visible = ways.Visible = false; if (ActiveForm == this) web.Focus(); }); // not inside the event: taking the focus there can hang
                else if (e.WebErrorStatus != CoreWebView2WebErrorStatus.OperationCanceled) Say($"لا يرد الخادم على {this.at!.Authority}.\nتأكد أن الجهاز الرئيسي يعمل وأن الشبكة متصلة.", true);
            };
            c.WebMessageReceived += async (_, e) =>
            {
                if (!Ours(e.Source)) return;
                if (e.TryGetWebMessageAsString() == "setup") await Choose();
                else if (e.TryGetWebMessageAsString() == "printers") web.CoreWebView2?.PostWebMessageAsString("printers:" + System.Text.Json.JsonSerializer.Serialize(System.Drawing.Printing.PrinterSettings.InstalledPrinters.Cast<string>()));
                else if (e.TryGetWebMessageAsString().StartsWith("print:", StringComparison.Ordinal)) { var ok = await Receipt(e.TryGetWebMessageAsString()[6..]); web.CoreWebView2?.PostWebMessageAsString(ok ? "printed:ok" : "printed:no"); }
                else if (e.TryGetWebMessageAsString() == "firewall" && run?.Tablets.Port is > 0 and var port) { var done = await Task.Run(() => Firewall.Allow(port)); web.CoreWebView2?.PostWebMessageAsString(done ? "firewall:ok" : "firewall:no"); }
            };
            c.ProcessFailed += (_, e) => { if (e.ProcessFailedKind is CoreWebView2ProcessFailedKind.RenderProcessExited) BeginInvoke(() => c.Reload()); };
        }
        if (web.Source == at) web.CoreWebView2!.Reload(); else web.CoreWebView2!.Navigate(at.AbsoluteUri);
    }
    /// <summary>Prints the receipt on the page straight to the printer chosen for this computer, without the print window.</summary>
    async Task<bool> Receipt(string how)
    {
        try
        {
            using var j = System.Text.Json.JsonDocument.Parse(how); var c = web.CoreWebView2!; var s = c.Environment.CreatePrintSettings();
            s.PrinterName = j.RootElement.GetProperty("printer").GetString()!; s.PageWidth = j.RootElement.GetProperty("width").GetDouble() / 25.4; s.PageHeight = j.RootElement.GetProperty("height").GetDouble() / 25.4;
            s.MarginTop = s.MarginBottom = s.MarginLeft = s.MarginRight = 3 / 25.4; s.ShouldPrintHeaderAndFooter = false; s.ShouldPrintBackgrounds = true;
            return await c.PrintAsync(s) == CoreWebView2PrintStatus.Succeeded;
        }
        catch (Exception e) when (e is ArgumentException or InvalidOperationException or System.Runtime.InteropServices.COMException or System.Text.Json.JsonException or KeyNotFoundException) { return false; } // the printer was removed, or is off
    }
    bool Ours(string uri) => Uri.TryCreate(uri, UriKind.Absolute, out var u) && at != null && u.GetLeftPart(UriPartial.Authority) == at.GetLeftPart(UriPartial.Authority);

    async Task Choose()
    {
        using var d = new SetupDialog(new Setup()); if (d.ShowDialog(this) != DialogResult.OK) return;
        Program.Tell("حُفظت الطريقة الجديدة. سيُعاد فتح البرنامج الآن.", icon: MessageBoxIcon.Information);
        if (await Unsaved() && Program.Tell("توجد مستندات غير محفوظة. هل تريد المتابعة؟", MessageBoxButtons.YesNo) != DialogResult.Yes) return;
        await Stop(); closing = true; Application.Restart();
    }
    async Task<bool> Unsaved()
    {
        if (web.CoreWebView2 == null || !web.Visible) return false;
        // A page that does not answer must not keep the window from closing.
        var ask = web.CoreWebView2.ExecuteScriptAsync("window.unsaved?.() === true"); return await Task.WhenAny(ask, Task.Delay(2000)) == ask && await ask == "true";
    }
    async Task Stop() { if (run is { } r) { run = null; await Task.Run(async () => await r.DisposeAsync()); } }
    async void Goodbye(object? _, FormClosingEventArgs e)
    {
        if (closing) return;
        if (e.CloseReason == CloseReason.WindowsShutDown) { closing = true; return; } // everything saved is already on the disk
        e.Cancel = true; await Task.Yield(); // closing goes on after this event ends
        if (await Unsaved() && Program.Tell("توجد مستندات غير محفوظة. هل تريد الخروج؟", MessageBoxButtons.YesNo) != DialogResult.Yes) return;
        if (run?.Options.Web.Lan == true && Program.Tell("الأجهزة الأخرى تعمل من خلال هذا الجهاز، وستنقطع عند إغلاق البرنامج.\nهل تريد الإغلاق؟", MessageBoxButtons.YesNo) != DialogResult.Yes) return;
        Hide(); await Stop(); closing = true; Close();
    }
}
