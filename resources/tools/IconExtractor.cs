using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;

internal static class Program
{
    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern uint PrivateExtractIcons(
        string file,
        int iconIndex,
        int cxIcon,
        int cyIcon,
        IntPtr[] icons,
        uint[] iconIds,
        uint iconCount,
        uint flags);

    [DllImport("user32.dll")]
    private static extern bool DestroyIcon(IntPtr icon);

    private static int Main(string[] args)
    {
        if (args.Length < 2) return 3;
        string source = args[0];
        string output = args[1];
        if (!File.Exists(source)) return 4;

        string parent = Path.GetDirectoryName(Path.GetFullPath(output));
        if (!string.IsNullOrEmpty(parent)) Directory.CreateDirectory(parent);

        int[] sizes = new int[] { 256, 128, 96, 64, 48, 32, 16 };
        for (int i = 0; i < sizes.Length; i++)
        {
            int size = sizes[i];
            IntPtr[] icons = new IntPtr[1];
            uint extracted = PrivateExtractIcons(source, 0, size, size, icons, null, 1, 0);
            if (extracted == 0 || icons[0] == IntPtr.Zero) continue;

            try
            {
                using (Icon icon = Icon.FromHandle(icons[0]))
                using (Bitmap bitmap = icon.ToBitmap())
                {
                    bitmap.Save(output, ImageFormat.Png);
                    return 0;
                }
            }
            catch
            {
                // Try a smaller resource size before giving up.
            }
            finally
            {
                DestroyIcon(icons[0]);
            }
        }
        return 2;
    }
}
