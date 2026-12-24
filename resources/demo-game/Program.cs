using System;
using System.IO;
using System.Text;
using System.Threading;

internal static class Program
{
    private static int Main(string[] args)
    {
        string folder = AppDomain.CurrentDomain.BaseDirectory;
        string modsFolder = Path.Combine(folder, "Mods");
        StringBuilder report = new StringBuilder();
        report.AppendLine("Sytronic Runner sample launch");
        report.AppendLine(DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss"));
        report.AppendLine("This is a harmless bundled demo executable, not a game.");
        if (Directory.Exists(modsFolder))
        {
            string[] folders = Directory.GetDirectories(modsFolder);
            report.AppendLine("Staged folders: " + folders.Length);
            for (int i = 0; i < folders.Length; i++)
            {
                report.AppendLine("  " + Path.GetFileName(folders[i]));
            }
        }
        else
        {
            report.AppendLine("No staged Mods folder was found.");
        }
        try
        {
            File.WriteAllText(Path.Combine(folder, "sytronic-demo-last-launch.txt"), report.ToString(), Encoding.UTF8);
        }
        catch
        {
            // A write failure should not stop the sample session.
        }
        Thread.Sleep(6000);
        return 0;
    }
}
