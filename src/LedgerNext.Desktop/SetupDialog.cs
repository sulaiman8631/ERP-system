namespace LedgerNext.Desktop;

/// <summary>Asked once: is the data on this computer, or does it use another one?</summary>
sealed class SetupDialog : Form
{
    readonly RadioButton alone = Choice("هذا الجهاز وحده", "البيانات على هذا الجهاز، ولا يتصل به جهاز آخر."), main = Choice("هذا هو الجهاز الرئيسي", "البيانات هنا، وتعمل عليها الأجهزة الأخرى والهواتف في الشبكة."), other = Choice("جهاز تابع", "البيانات على جهاز آخر أو على خادم في الإنترنت.");
    readonly TextBox address = new() { Width = 340, RightToLeft = RightToLeft.No, PlaceholderText = "192.168.1.10   https://erp.example.com" };
    readonly Label note = new() { AutoSize = true, ForeColor = Color.Firebrick, MaximumSize = new(430, 0) };
    static RadioButton Choice(string name, string about) => new() { Text = $"{name}\n{about}", AutoSize = true, Margin = new(3, 6, 3, 6), CheckAlign = ContentAlignment.TopRight, TextAlign = ContentAlignment.TopRight };

    public SetupDialog(Setup now)
    {
        Text = "طريقة تشغيل البرنامج"; Font = new("Tahoma", 10); RightToLeft = RightToLeft.Yes; RightToLeftLayout = true; FormBorderStyle = FormBorderStyle.FixedDialog; MaximizeBox = MinimizeBox = false; StartPosition = FormStartPosition.CenterScreen; AutoScaleMode = AutoScaleMode.Dpi; AutoSize = true; AutoSizeMode = AutoSizeMode.GrowAndShrink; Padding = new(14); Icon = MainWindow.OwnIcon;
        foreach (var c in new[] { alone, main, other }) c.CheckAlign = ContentAlignment.TopLeft;
        foreach (var c in new[] { alone, main, other }) c.TextAlign = ContentAlignment.TopLeft;
        (now.Server != "" ? other : now.Lan ? main : alone).Checked = true; address.Text = now.Server;
        var save = new Button { Text = "متابعة", AutoSize = true, MinimumSize = new(110, 34) }; var row = new FlowLayoutPanel { AutoSize = true, Margin = new(3, 12, 3, 3) }; row.Controls.Add(save);
        var box = new FlowLayoutPanel { FlowDirection = FlowDirection.TopDown, WrapContents = false, AutoSize = true, Dock = DockStyle.Fill };
        box.Controls.AddRange([alone, main, other, new Label { Text = "عنوان الجهاز الرئيسي أو الخادم:", AutoSize = true, Margin = new(3, 6, 3, 2) }, address, note, row]); Controls.Add(box); AcceptButton = save;
        void Follow() { address.Enabled = other.Checked; if (other.Checked) address.Focus(); } other.CheckedChanged += (_, _) => Follow(); address.Enabled = other.Checked;
        save.Click += async (_, _) =>
        {
            var server = "";
            if (other.Checked)
            {
                if (Setup.Address(address.Text) is not { } at) { note.Text = "اكتب عنوان الجهاز الرئيسي، مثل 192.168.1.10"; return; }
                save.Enabled = false; note.Text = "جارٍ الاتصال…"; var ok = await Setup.Answers(at); save.Enabled = true; note.Text = "";
                if (!ok && Program.Tell($"لا يرد البرنامج على {at.Authority}.\nتأكد أن البرنامج مفتوح على الجهاز الرئيسي، وأنه مضبوط على «هذا هو الجهاز الرئيسي».\n\nهل تريد حفظ العنوان على أي حال؟", MessageBoxButtons.YesNo) != DialogResult.Yes) return;
                server = at.GetLeftPart(UriPartial.Authority);
            }
            try { now.Save(server, main.Checked); } catch (Exception e) when (e is UnauthorizedAccessException or IOException) { note.Text = $"لا يمكن الحفظ في مجلد البرنامج. انقله إلى مجلد عادي مثل D:\\LedgerNext"; return; }
            DialogResult = DialogResult.OK;
        };
    }
}
