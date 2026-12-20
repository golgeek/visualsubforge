// Optional evidence from the Windows test app. Never send global input or
// copy the desktop. PrintWindow asks a verified menu window to paint itself.
using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public static class WindowsMenus
{
    const int WM_NCLBUTTONDOWN = 0x00A1, HTMENU = 5, WM_CANCELMODE = 0x001F;
    static readonly string[] Names = { "File", "Edit", "Cue", "Playback", "Review", "View", "Help" };

    [StructLayout(LayoutKind.Sequential)]
    struct Rect {
        public int left, top, right, bottom;
        public Point Center { get { return new Point((left + right) / 2, (top + bottom) / 2); } }
    }

    [DllImport("user32.dll")] static extern IntPtr GetMenu(IntPtr window);
    [DllImport("user32.dll")] static extern IntPtr GetSubMenu(IntPtr menu, int index);
    [DllImport("user32.dll")] static extern int GetMenuItemCount(IntPtr menu);
    [DllImport("user32.dll")] static extern bool GetMenuItemRect(IntPtr window, IntPtr menu, int index, out Rect rect);
    [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Point point);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr window, out Rect rect);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out int pid);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder name, int capacity);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr window, int message, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr window, IntPtr dc, uint flags);

    static bool Owned(IntPtr window, int pid) {
        int owner;
        return window != IntPtr.Zero && GetWindowThreadProcessId(window, out owner) != 0 && owner == pid;
    }

    static IntPtr Popup(IntPtr menu, int pid) {
        Rect item;
        if (!GetMenuItemRect(IntPtr.Zero, menu, 0, out item)) return IntPtr.Zero;
        IntPtr window = WindowFromPoint(item.Center);
        if (!Owned(window, pid)) return IntPtr.Zero;
        var name = new StringBuilder(64);
        GetClassName(window, name, name.Capacity);
        return name.ToString() == "#32768" ? window : IntPtr.Zero;
    }

    static void Capture(IntPtr popup, string path) {
        Rect rect;
        if (!GetWindowRect(popup, out rect)) throw new InvalidOperationException("Menu closed");
        using (var image = new Bitmap(rect.right - rect.left, rect.bottom - rect.top, PixelFormat.Format24bppRgb)) {
            using (var graphics = Graphics.FromImage(image)) {
                IntPtr dc = graphics.GetHdc();
                try {
                    if (!PrintWindow(popup, dc, 0)) throw new InvalidOperationException("Menu did not paint");
                } finally {
                    graphics.ReleaseHdc(dc);
                }
            }
            image.Save(path, ImageFormat.Png);
        }
    }

    public static void Inspect(int pid, string prefix) {
        var app = Process.GetProcessById(pid);
        IntPtr window = app.MainWindowHandle;
        IntPtr bar = GetMenu(window);
        if (!Owned(window, pid) || app.MainWindowTitle != "VisualSubForge" || GetMenuItemCount(bar) != Names.Length)
            throw new InvalidOperationException("No attached VSF menu bar");
        for (int i = 0; i < Names.Length; i++) {
            Rect heading;
            if (!Owned(window, pid) || !GetMenuItemRect(window, bar, i, out heading))
                throw new InvalidOperationException("Menu heading unavailable");
            Point p = heading.Center;
            IntPtr menu = GetSubMenu(bar, i);
            try {
                // A non-client press opens the heading without selecting a command.
                if (!PostMessage(window, WM_NCLBUTTONDOWN, (IntPtr)HTMENU,
                                 (IntPtr)((p.Y << 16) | (p.X & 65535))))
                    throw new InvalidOperationException("Could not open menu");
                for (int attempt = 0; attempt < 20; attempt++) {
                    Thread.Sleep(40);
                    IntPtr popup = Popup(menu, pid);
                    if (popup == IntPtr.Zero) continue;
                    Thread.Sleep(150);
                    if (Popup(menu, pid) == popup) {
                        Capture(popup, prefix + Names[i] + ".png");
                        Console.WriteLine(Names[i]);
                    }
                    break;
                }
            } finally {
                if (Owned(window, pid)) PostMessage(window, WM_CANCELMODE, IntPtr.Zero, IntPtr.Zero);
            }
            for (int attempt = 0; attempt < 20 && Popup(menu, pid) != IntPtr.Zero; attempt++)
                Thread.Sleep(25);
            if (Popup(menu, pid) != IntPtr.Zero) throw new InvalidOperationException("Menu still open");
        }
    }
}
