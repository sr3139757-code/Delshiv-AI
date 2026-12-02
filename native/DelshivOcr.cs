// DelshivOcr: Windows built-in OCR (Windows.Media.Ocr) called from a compiled .NET Framework exe.
// The WinRT types are resolved by name at run time (no SDK projection files are needed), so the
// exe builds with the stock csc.exe. One process per call prints one JSON line:
//   {"ok":true,"text":"...","words":[{"text":"..","x":1,"y":2,"w":3,"h":4}, ...]}
//   {"ok":false,"error":"..."}
using System;
using System.Collections;
using System.Globalization;
using System.Linq;
using System.Reflection;
using System.Text;
using System.Threading.Tasks;

internal static class DelshivOcr
{
    private const string Suffix = ", Windows, ContentType=WindowsRuntime";

    private static Type WinRT(string name)
    {
        var t = Type.GetType(name + Suffix, true);
        return t;
    }

    // Waits for a WinRT IAsyncOperation<T> and returns its result (same bridge as the PowerShell code).
    private static object Await(object asyncOp, Type resultType)
    {
        var ext = typeof(System.WindowsRuntimeSystemExtensions);
        var asTaskDef = ext.GetMethods(BindingFlags.Public | BindingFlags.Static)
            .First(m => m.Name == "AsTask" && m.GetParameters().Length == 1 &&
                        m.GetParameters()[0].ParameterType.Name == "IAsyncOperation`1");
        var asTask = asTaskDef.MakeGenericMethod(resultType);
        var task = (Task)asTask.Invoke(null, new[] { asyncOp });
        task.Wait();
        return task.GetType().GetProperty("Result").GetValue(task);
    }

    private static string Esc(string s)
    {
        var sb = new StringBuilder();
        foreach (char c in s ?? "")
        {
            switch (c)
            {
                case '\\': sb.Append("\\\\"); break;
                case '"': sb.Append("\\\""); break;
                case '\n': sb.Append("\\n"); break;
                case '\r': sb.Append("\\r"); break;
                case '\t': sb.Append("\\t"); break;
                default:
                    if (c < 0x20) sb.Append("\\u" + ((int)c).ToString("x4"));
                    else sb.Append(c);
                    break;
            }
        }
        return sb.ToString();
    }

    private static double Num(object rect, string prop)
    {
        return Convert.ToDouble(rect.GetType().GetProperty(prop).GetValue(rect), CultureInfo.InvariantCulture);
    }

    private static int Main(string[] args)
    {
        try
        {
            if (args.Length < 1) { Console.WriteLine("{\"ok\":false,\"error\":\"usage: DelshivOcr <imagePath>\"}"); return 1; }
            string path = args[0];

            var storageFileT = WinRT("Windows.Storage.StorageFile");
            var accessT = WinRT("Windows.Storage.FileAccessMode");
            var streamT = WinRT("Windows.Storage.Streams.IRandomAccessStream");
            var decoderT = WinRT("Windows.Graphics.Imaging.BitmapDecoder");
            var bitmapT = WinRT("Windows.Graphics.Imaging.SoftwareBitmap");
            var engineT = WinRT("Windows.Media.Ocr.OcrEngine");
            var ocrResultT = WinRT("Windows.Media.Ocr.OcrResult");

            // 1. StorageFile -> stream -> decoder -> SoftwareBitmap
            var getFile = storageFileT.GetMethod("GetFileFromPathAsync", new[] { typeof(string) });
            var file = Await(getFile.Invoke(null, new object[] { path }), storageFileT);

            var open = storageFileT.GetMethods().First(m => m.Name == "OpenAsync" && m.GetParameters().Length == 1);
            var read = Enum.Parse(accessT, "Read");
            var stream = Await(open.Invoke(file, new[] { read }), streamT);

            var create = decoderT.GetMethods(BindingFlags.Public | BindingFlags.Static)
                .First(m => m.Name == "CreateAsync" && m.GetParameters().Length == 1);
            var decoder = Await(create.Invoke(null, new[] { stream }), decoderT);

            var getBitmap = decoderT.GetMethods().First(m => m.Name == "GetSoftwareBitmapAsync" && m.GetParameters().Length == 0);
            var bitmap = Await(getBitmap.Invoke(decoder, null), bitmapT);

            // 2. OCR engine for the user's profile languages
            var tryCreate = engineT.GetMethod("TryCreateFromUserProfileLanguages", BindingFlags.Public | BindingFlags.Static);
            var engine = tryCreate.Invoke(null, null);
            if (engine == null)
            {
                Console.WriteLine("{\"ok\":false,\"error\":\"Windows OCR language pack is unavailable.\"}");
                return 1;
            }

            // 3. Recognize
            var recognize = engineT.GetMethods().First(m => m.Name == "RecognizeAsync" && m.GetParameters().Length == 1);
            var result = Await(recognize.Invoke(engine, new[] { bitmap }), ocrResultT);

            string text = (string)ocrResultT.GetProperty("Text").GetValue(result);
            var sb = new StringBuilder();
            sb.Append("{\"ok\":true,\"text\":\"").Append(Esc(text)).Append("\",\"words\":[");
            bool first = true;
            var lines = (IEnumerable)ocrResultT.GetProperty("Lines").GetValue(result);
            foreach (object line in lines)
            {
                var words = (IEnumerable)line.GetType().GetProperty("Words").GetValue(line);
                foreach (object word in words)
                {
                    var wt = (string)word.GetType().GetProperty("Text").GetValue(word);
                    var rect = word.GetType().GetProperty("BoundingRect").GetValue(word);
                    if (!first) sb.Append(',');
                    first = false;
                    sb.Append("{\"text\":\"").Append(Esc(wt)).Append("\",\"x\":")
                      .Append((int)Num(rect, "X")).Append(",\"y\":").Append((int)Num(rect, "Y"))
                      .Append(",\"w\":").Append((int)Num(rect, "Width")).Append(",\"h\":").Append((int)Num(rect, "Height"))
                      .Append('}');
                }
            }
            sb.Append("]}");
            Console.WriteLine(sb.ToString());
            return 0;
        }
        catch (Exception ex)
        {
            var inner = ex.InnerException != null ? ex.InnerException.Message : ex.Message;
            Console.WriteLine("{\"ok\":false,\"error\":\"" + Esc(inner) + "\"}");
            return 1;
        }
    }
}
