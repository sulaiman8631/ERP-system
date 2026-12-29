using System.Diagnostics;
using System.Runtime.InteropServices;

namespace LedgerNext;

/// <summary>
/// Windows closes every port to the network until it is told otherwise. One rule, for the tablets' port alone and for the networks this
/// computer is itself on; the office's own screens stay closed.
/// The first time a program opens a port Windows may write rules of its own that block it on public networks, and a block wins over any
/// permission. So those are looked for, and taken away together with the asking.
/// </summary>
public static class Firewall
{
    const string NAME = "Ledger Next Tablets"; const int INBOUND = 1, TCP = 6, ANY = 256;
    static readonly string Exe = Environment.ProcessPath ?? "";
    static (int Port, bool Open, long At) seen; static int asking;

    /// <summary>Whether tablets can come in at this port. Windows takes a moment to say, so the last answer is given while it is asked again.</summary>
    public static bool Allowed(int port)
    {
        if (!OperatingSystem.IsWindows()) return true;
        var s = seen; var known = s.Port == port;
        if ((!known || Environment.TickCount64 - s.At > (s.Open ? 300_000 : 5_000)) && Interlocked.Exchange(ref asking, 1) == 0)
            _ = Task.Run(() => { try { seen = (port, Look(port), Environment.TickCount64); } finally { asking = 0; } });
        return !known || s.Open;
    }
    static bool Look(int port)
    {
        if (!OperatingSystem.IsWindows()) return true;
        try
        {
            dynamic policy = Activator.CreateInstance(Type.GetTypeFromProgID("HNetCfg.FwPolicy2")!)!; int profiles = policy.CurrentProfileTypes; var open = false;
            foreach (dynamic r in policy.Rules)
            {
                if ((int)r.Direction != INBOUND || !(bool)r.Enabled) continue;
                var ours = (string?)r.Name == NAME; var app = (string?)r.ApplicationName;
                if (!ours && !string.Equals(app, Exe, StringComparison.OrdinalIgnoreCase)) continue;
                if ((int)r.Protocol is not (TCP or ANY) || ((int)r.Profiles & profiles) == 0) continue;
                if ((int)r.Action == 0) return false;
                if (ours && $",{r.LocalPorts},".Contains($",{port},") && (app is null or "" || string.Equals(app, Exe, StringComparison.OrdinalIgnoreCase))) open = true;
            }
            return open;
        }
        catch (Exception e) when (e is COMException or Microsoft.CSharp.RuntimeBinder.RuntimeBinderException or InvalidCastException or ArgumentNullException) { return true; } // cannot tell: say nothing
    }
    /// <summary>Asks for the administrator's consent, removes what blocks this program and adds the one rule. False when it was not given.</summary>
    public static bool Allow(int port)
    {
        try
        {
            const string N = "netsh advfirewall firewall";
            var work = $"{N} delete rule name=all dir=in program=\"{Exe}\" >nul & {N} delete rule name=\"{NAME}\" >nul & {N} add rule name=\"{NAME}\" dir=in action=allow protocol=TCP localport={port} remoteip=localsubnet profile=any program=\"{Exe}\"";
            using var p = Process.Start(new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, "cmd.exe"), $"/d /s /c \"{work}\"") { UseShellExecute = true, Verb = "runas", WindowStyle = ProcessWindowStyle.Hidden });
            p?.WaitForExit(20000);
        }
        catch (System.ComponentModel.Win32Exception) { return false; } // the person said no
        var open = Look(port); seen = (port, open, Environment.TickCount64); return open;
    }
}
