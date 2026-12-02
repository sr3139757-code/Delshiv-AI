// DelshivImage: native screen capture and image matching for Delshiv AI.
// Replaces the per-pixel PowerShell GetPixel loops in windows-ocr.js with compiled code that
// reads pixels through LockBits. Each call is one process that prints one JSON line.
//
// Commands:
//   DelshivImage.exe capture <outPng> [x y width height]   (primary screen when no rectangle)
//   DelshivImage.exe match <screenPng> <templatePng> <threshold>
//   DelshivImage.exe regions <pngPath> <limit>
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Forms;

internal static class DelshivImage
{
    [DllImport("user32.dll")]
    private static extern bool SetProcessDPIAware();

    private static int Main(string[] args)
    {
        try
        {
            if (args.Length == 0) return Fail("usage: capture | match | regions");
            switch (args[0])
            {
                case "capture": return Capture(args);
                case "match": return Match(args);
                case "regions": return Regions(args);
                case "hash": return Hash(args);
                default: return Fail("unknown command: " + args[0]);
            }
        }
        catch (Exception ex)
        {
            return Fail(ex.Message);
        }
    }

    private static int Fail(string message)
    {
        Console.WriteLine("{\"ok\":false,\"error\":" + Quote(message) + "}");
        return 1;
    }

    private static string Quote(string s)
    {
        return "\"" + s.Replace("\\", "\\\\").Replace("\"", "\\\"") + "\"";
    }

    private static string Inv(double v)
    {
        return v.ToString("R", CultureInfo.InvariantCulture);
    }

    // ---- capture -------------------------------------------------------------------------
    private static int Capture(string[] a)
    {
        SetProcessDPIAware(); // physical pixels, same as the rest of the app
        string outPath = a[1];
        Rectangle primary = Screen.PrimaryScreen.Bounds;
        int x = primary.X, y = primary.Y, w = primary.Width, h = primary.Height;
        if (a.Length >= 6)
        {
            x = int.Parse(a[2], CultureInfo.InvariantCulture);
            y = int.Parse(a[3], CultureInfo.InvariantCulture);
            w = Math.Max(1, int.Parse(a[4], CultureInfo.InvariantCulture));
            h = Math.Max(1, int.Parse(a[5], CultureInfo.InvariantCulture));
        }
        using (var bmp = new Bitmap(w, h, PixelFormat.Format32bppArgb))
        using (var g = Graphics.FromImage(bmp))
        {
            g.CopyFromScreen(x, y, 0, 0, new Size(w, h));
            // BMP is much faster to write than PNG (live scans); PNG otherwise.
            bool bmpOut = outPath.EndsWith(".bmp", StringComparison.OrdinalIgnoreCase);
            bmp.Save(outPath, bmpOut ? ImageFormat.Bmp : ImageFormat.Png);
        }
        Console.WriteLine("{\"ok\":true,\"originX\":" + x + ",\"originY\":" + y +
            ",\"width\":" + w + ",\"height\":" + h +
            ",\"screenWidth\":" + primary.Width + ",\"screenHeight\":" + primary.Height + "}");
        return 0;
    }

    // ---- pixel helpers -------------------------------------------------------------------
    // Copies any bitmap into a 32bpp ARGB bitmap so every later LockBits read has one layout.
    private static Bitmap Normalize(Bitmap src, int w, int h)
    {
        var b = new Bitmap(w, h, PixelFormat.Format32bppArgb);
        using (var g = Graphics.FromImage(b))
        {
            g.DrawImage(src, 0, 0, w, h);
        }
        return b;
    }

    // Luma (0.299R + 0.587G + 0.114B) per pixel, row-major, using LockBits (no GetPixel calls).
    private static double[] GrayOf(Bitmap b)
    {
        int w = b.Width, h = b.Height;
        var data = b.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
        try
        {
            int stride = data.Stride;
            var buf = new byte[stride * h];
            Marshal.Copy(data.Scan0, buf, 0, buf.Length);
            var gray = new double[w * h];
            for (int y = 0; y < h; y++)
            {
                int row = y * stride;
                for (int x = 0; x < w; x++)
                {
                    int i = row + x * 4; // BGRA byte order
                    gray[y * w + x] = 0.299 * buf[i + 2] + 0.587 * buf[i + 1] + 0.114 * buf[i];
                }
            }
            return gray;
        }
        finally
        {
            b.UnlockBits(data);
        }
    }

    // ---- match (normalized cross-correlation, same algorithm as the PowerShell version) ----
    private static int Match(string[] a)
    {
        string screenPath = a[1];
        string tplPath = a[2];
        double thr = double.Parse(a[3], CultureInfo.InvariantCulture);

        int sw, sh;
        double[] scr;
        using (var raw = new Bitmap(screenPath))
        using (var scrBmp = Normalize(raw, raw.Width, raw.Height))
        {
            sw = scrBmp.Width;
            sh = scrBmp.Height;
            scr = GrayOf(scrBmp);
        }

        using (var tplRaw = new Bitmap(tplPath))
        using (var tplOrig = Normalize(tplRaw, tplRaw.Width, tplRaw.Height))
        {
            double bestScore = -1.0, secondScore = -1.0;
            int bestX = 0, bestY = 0, bestW = tplOrig.Width, bestH = tplOrig.Height;
            int secondX = 0, secondY = 0;
            double bestScale = 1.0;
            double[] scales = { 1.0, 0.9, 1.1, 0.8, 1.2 };

            foreach (double sc in scales)
            {
                int tw = Math.Max(4, (int)(tplOrig.Width * sc));
                int th = Math.Max(4, (int)(tplOrig.Height * sc));
                if (tw >= sw || th >= sh) continue;

                Bitmap tpl = sc == 1.0 ? tplOrig : Normalize(tplOrig, tw, th);
                try
                {
                    double[] tg = GrayOf(tpl);
                    int step = Math.Max(2, (int)(Math.Min(tw, th) / 6.0));

                    var offX = new List<int>();
                    var offY = new List<int>();
                    var tv = new List<double>();
                    for (int py = 0; py < th; py += step)
                    {
                        for (int px = 0; px < tw; px += step)
                        {
                            offX.Add(px);
                            offY.Add(py);
                            tv.Add(tg[py * tw + px]);
                        }
                    }
                    int n = tv.Count;
                    if (n == 0) continue;

                    double meanT = 0.0;
                    for (int i = 0; i < n; i++) meanT += tv[i];
                    meanT /= n;
                    double varT = 0.0;
                    for (int i = 0; i < n; i++) { double d = tv[i] - meanT; varT += d * d; }

                    int[] ox = offX.ToArray();
                    int[] oy = offY.ToArray();
                    double[] tvArr = tv.ToArray();
                    double[] sVals = new double[n];

                    for (int y = 0; y <= sh - th; y += 4)
                    {
                        for (int x = 0; x <= sw - tw; x += 4)
                        {
                            double sumS = 0.0;
                            for (int i = 0; i < n; i++)
                            {
                                double lum = scr[(y + oy[i]) * sw + (x + ox[i])];
                                sVals[i] = lum;
                                sumS += lum;
                            }
                            double meanS = sumS / n;
                            double num = 0.0, varS = 0.0;
                            for (int i = 0; i < n; i++)
                            {
                                double ds = sVals[i] - meanS;
                                double dt = tvArr[i] - meanT;
                                num += ds * dt;
                                varS += ds * ds;
                            }
                            double den = Math.Sqrt(varT * varS);
                            double score = den > 0.0001 ? num / den : 0.0;

                            if (score > bestScore)
                            {
                                if (Math.Abs(x - bestX) > 24 || Math.Abs(y - bestY) > 24)
                                {
                                    secondScore = bestScore; secondX = bestX; secondY = bestY;
                                }
                                bestScore = score; bestX = x; bestY = y; bestW = tw; bestH = th; bestScale = sc;
                            }
                            else if (score > secondScore && (Math.Abs(x - bestX) > 24 || Math.Abs(y - bestY) > 24))
                            {
                                secondScore = score; secondX = x; secondY = y;
                            }
                        }
                    }
                }
                finally
                {
                    if (sc != 1.0) tpl.Dispose();
                }
                if (bestScore >= thr) break;
            }

            Console.WriteLine("{\"ok\":true,\"score\":" + Inv(Math.Round(bestScore, 4)) +
                ",\"secondScore\":" + Inv(Math.Round(secondScore, 4)) +
                ",\"x\":" + (int)(bestX + bestW / 2.0) + ",\"y\":" + (int)(bestY + bestH / 2.0) +
                ",\"sx\":" + (int)(secondX + bestW / 2.0) + ",\"sy\":" + (int)(secondY + bestH / 2.0) +
                ",\"bx\":" + bestX + ",\"by\":" + bestY + ",\"bw\":" + bestW + ",\"bh\":" + bestH +
                ",\"scale\":" + Inv(bestScale) + "}");
        }
        return 0;
    }

    // ---- hash: 16x9 grid of quantized luma, used to skip work when the screen is unchanged --
    private static int Hash(string[] a)
    {
        using (var raw = new Bitmap(a[1]))
        using (var bmp = Normalize(raw, raw.Width, raw.Height))
        {
            const int gw = 16, gh = 9;
            double[] gray = GrayOf(bmp);
            int w = bmp.Width, h = bmp.Height;
            var sb = new StringBuilder(gw * gh * 2);
            for (int gy = 0; gy < gh; gy++)
            {
                for (int gx = 0; gx < gw; gx++)
                {
                    int x0 = gx * w / gw, x1 = Math.Max(x0 + 1, (gx + 1) * w / gw);
                    int y0 = gy * h / gh, y1 = Math.Max(y0 + 1, (gy + 1) * h / gh);
                    double sum = 0; int n = 0;
                    for (int y = y0; y < y1; y += 4)
                        for (int x = x0; x < x1; x += 4) { sum += gray[y * w + x]; n++; }
                    int q = (int)Math.Min(15, (sum / Math.Max(1, n)) / 16.0);
                    sb.Append(q.ToString("x1", CultureInfo.InvariantCulture));
                }
            }
            Console.WriteLine("{\"ok\":true,\"grid\":\"" + sb + "\"}");
        }
        return 0;
    }

    // ---- regions (16px grid edge detection, same rule as the PowerShell fallback) ----------
    private static int Regions(string[] a)
    {
        string path = a[1];
        int limit = Math.Max(1, int.Parse(a[2], CultureInfo.InvariantCulture));
        using (var raw = new Bitmap(path))
        using (var bmp = Normalize(raw, raw.Width, raw.Height))
        {
            const int cell = 16;
            int cols = bmp.Width / cell;
            int rows = bmp.Height / cell;
            var items = new List<string>();
            for (int r = 1; r < rows - 1 && items.Count < limit; r += 2)
            {
                for (int c = 1; c < cols - 1; c += 3)
                {
                    int x = c * cell, y = r * cell;
                    Color c1 = bmp.GetPixel(x, y);
                    Color c2 = bmp.GetPixel(Math.Min(bmp.Width - 1, x + cell), y);
                    Color c3 = bmp.GetPixel(x, Math.Min(bmp.Height - 1, y + cell));
                    int diff = Math.Abs(c1.R - c2.R) + Math.Abs(c1.G - c2.G) + Math.Abs(c1.B - c2.B) + Math.Abs(c1.R - c3.R);
                    if (diff > 55)
                    {
                        items.Add("{\"x\":" + x + ",\"y\":" + y + ",\"width\":96,\"height\":32}");
                        if (items.Count >= limit) break;
                    }
                }
            }
            Console.WriteLine("{\"ok\":true,\"elements\":[" + string.Join(",", items) + "]}");
        }
        return 0;
    }
}
