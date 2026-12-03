// DelshivUia: UI Automation element lookup as a compiled exe (replaces the PowerShell UIA script).
// Usage: DelshivUia.exe <maxElements> [windowTitleFilter]
// Prints one JSON line: {"ok":true,"windowTitle":"...","elements":[{name,type,automationId,x,y,width,height,centerX,centerY,box}]}
// Breadth-first walk of the control view with a node budget, so big apps (browsers) stay fast.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Automation;

internal static class DelshivUia
{
    // Larger budget so a whole dense window (settings, Explorer, Office) is covered, not just its first few controls.
    private const int NodeBudget = 6000;
    private const int MaxElements = 120;

    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] private static extern bool SetProcessDPIAware();

    private static readonly HashSet<string> WantedTypes = new HashSet<string>
    {
        "Edit", "ComboBox", "Button", "MenuItem", "TabItem", "ListItem", "Hyperlink", "Document", "CheckBox"
    };

    private static int Main(string[] args)
    {
        try
        {
            SetProcessDPIAware(); // physical coordinates, same as screenshots and the mouse helper
            int limit = Math.Min(MaxElements, Math.Max(1, args.Length > 0 ? int.Parse(args[0], CultureInfo.InvariantCulture) : 25));
            string filter = args.Length > 1 ? args[1] : "";

            AutomationElement root = null;
            string winTitle = "";
            if (!string.IsNullOrEmpty(filter))
            {
                var proc = Process.GetProcesses()
                    .FirstOrDefault(p => p.MainWindowHandle != IntPtr.Zero && !string.IsNullOrEmpty(p.MainWindowTitle) &&
                                         p.MainWindowTitle.IndexOf(filter, StringComparison.OrdinalIgnoreCase) >= 0);
                if (proc != null)
                {
                    root = AutomationElement.FromHandle(proc.MainWindowHandle);
                    winTitle = proc.MainWindowTitle;
                }
            }
            if (root == null)
            {
                IntPtr fg = GetForegroundWindow();
                if (fg != IntPtr.Zero)
                {
                    var sb = new StringBuilder(256);
                    GetWindowTextW(fg, sb, 256);
                    winTitle = sb.ToString();
                    root = AutomationElement.FromHandle(fg);
                }
            }

            var sbOut = new StringBuilder();
            sbOut.Append("{\"ok\":true,\"windowTitle\":\"").Append(Esc(winTitle)).Append("\",\"elements\":[");
            int count = 0;
            if (root != null)
            {
                var walker = TreeWalker.ControlViewWalker;
                var queue = new Queue<AutomationElement>();
                queue.Enqueue(root);
                int visited = 0;
                while (queue.Count > 0 && visited < NodeBudget && count < limit)
                {
                    var el = queue.Dequeue();
                    visited++;
                    for (var ch = walker.GetFirstChild(el); ch != null; ch = walker.GetNextSibling(ch)) queue.Enqueue(ch);
                    try
                    {
                        var ctype = el.Current.ControlType.ProgrammaticName.Replace("ControlType.", "");
                        if (!WantedTypes.Contains(ctype)) continue;
                        if (el.Current.IsOffscreen) continue;
                        var r = el.Current.BoundingRectangle;
                        if (double.IsInfinity(r.Left) || double.IsNaN(r.Left) || r.Width < 8 || r.Height < 8) continue;
                        string name = (el.Current.Name ?? "").Trim();
                        string aid = (el.Current.AutomationId ?? "").Trim();
                        if (name.Length == 0 && aid.Length == 0 && ctype != "Edit" && ctype != "ComboBox") continue;

                        int lx = (int)Math.Round(r.Left), ty = (int)Math.Round(r.Top);
                        int w = (int)Math.Round(r.Width), h = (int)Math.Round(r.Height);
                        if (count > 0) sbOut.Append(',');
                        sbOut.Append("{\"name\":\"").Append(Esc(name)).Append("\",\"type\":\"").Append(ctype)
                             .Append("\",\"automationId\":\"").Append(Esc(aid))
                             .Append("\",\"x\":").Append(lx).Append(",\"y\":").Append(ty)
                             .Append(",\"width\":").Append(w).Append(",\"height\":").Append(h)
                             .Append(",\"centerX\":").Append((int)Math.Round(lx + w / 2.0))
                             .Append(",\"centerY\":").Append((int)Math.Round(ty + h / 2.0))
                             .Append(",\"box\":[").Append(lx).Append(',').Append(ty).Append(',').Append(lx + w).Append(',').Append(ty + h).Append("]}");
                        count++;
                    }
                    catch { /* element vanished or is inaccessible: skip */ }
                }
            }
            sbOut.Append("]}");
            Console.WriteLine(sbOut.ToString());
            return 0;
        }
        catch (Exception ex)
        {
            Console.WriteLine("{\"ok\":false,\"error\":\"" + Esc(ex.Message) + "\"}");
            return 1;
        }
    }

    [DllImport("user32.dll", CharSet = CharSet.Unicode, EntryPoint = "GetWindowTextW")]
    private static extern int GetWindowTextW(IntPtr hWnd, StringBuilder text, int count);

    private static string Esc(string s)
    {
        var sb = new StringBuilder();
        foreach (char c in s ?? "")
        {
            switch (c)
            {
                case '\\': sb.Append("\\\\"); break;
                case '"': sb.Append("\\\""); break;
                case '\n': case '\r': case '\t': sb.Append(' '); break;
                default:
                    if (c < 0x20) sb.Append(' ');
                    else sb.Append(c);
                    break;
            }
        }
        return sb.ToString();
    }
}
