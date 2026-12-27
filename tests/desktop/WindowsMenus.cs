// Optional evidence from the Windows test app. Never send global input or
// copy the desktop. PrintWindow asks a verified VSF window to paint itself.
using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public static class WindowsMenus
{
    const int WM_SYSCOMMAND = 0x0112, SC_KEYMENU = 0xF100, WM_CANCELMODE = 0x001F;
    const int WM_KEYDOWN = 0x0100, VK_RIGHT = 0x27, VK_DOWN = 0x28;
    const int MN_GETHMENU = 0x01E1, SMTO_ABORTIFHUNG = 2;
    static readonly string[] Names = { "File", "Edit", "Cue", "Playback", "Timing", "Review", "View", "Help" };

    [StructLayout(LayoutKind.Sequential)]
    struct Rect {
        public int left, top, right, bottom;
    }

    [DllImport("user32.dll")] static extern IntPtr GetMenu(IntPtr window);
    [DllImport("user32.dll")] static extern IntPtr GetSubMenu(IntPtr menu, int index);
    [DllImport("user32.dll")] static extern int GetMenuItemCount(IntPtr menu);
    [DllImport("user32.dll")] static extern uint GetMenuItemID(IntPtr menu, int index);
    [DllImport("user32.dll")] static extern uint GetMenuState(IntPtr menu, uint index, uint flags);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string cls, string title);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr window, uint command);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetMenuString(IntPtr menu, uint index, StringBuilder label, int capacity, uint flags);
    delegate bool WindowCallback(IntPtr window, IntPtr data);
    [DllImport("user32.dll")] static extern bool EnumThreadWindows(uint id, WindowCallback callback, IntPtr data);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] static extern IntPtr SendMessageTimeout(IntPtr window, int message, IntPtr wParam,
        IntPtr lParam, int flags, uint timeout, out IntPtr result);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr window, out Rect rect);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out int pid);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder name, int capacity);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr window, int message, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr window, IntPtr dc, uint flags);

    static bool Owned(IntPtr window, int pid) {
        int owner;
        return window != IntPtr.Zero && GetWindowThreadProcessId(window, out owner) != 0 && owner == pid;
    }

    // A hosted desktop can be covered or inactive. Locate the popup by its
    // UI thread and menu handle, independently of the physical pointer.
    static IntPtr Popup(uint thread, int pid) {
        IntPtr found = IntPtr.Zero;
        EnumThreadWindows(thread, delegate(IntPtr candidate, IntPtr data) {
            if (!Owned(candidate, pid) || !IsWindowVisible(candidate)) return true;
            var name = new StringBuilder(64);
            GetClassName(candidate, name, name.Capacity);
            if (name.ToString() != "#32768") return true;
            found = candidate;
            return false;
        }, IntPtr.Zero);
        return found;
    }

    static void Post(IntPtr window, int pid, int message, int value) {
        if (!Owned(window, pid) || !PostMessage(window, message, (IntPtr)value, IntPtr.Zero))
            throw new InvalidOperationException("Could not post to the VSF menu bar");
    }

    static void Capture(IntPtr popup, string path, uint flags = 0) {
        Rect rect;
        if (!GetWindowRect(popup, out rect)) throw new InvalidOperationException("Menu closed");
        using (var image = new Bitmap(rect.right - rect.left, rect.bottom - rect.top, PixelFormat.Format24bppRgb)) {
            using (var graphics = Graphics.FromImage(image)) {
                IntPtr dc = graphics.GetHdc();
                try {
                    if (!PrintWindow(popup, dc, flags)) throw new InvalidOperationException("Window did not paint");
                } finally {
                    graphics.ReleaseHdc(dc);
                }
            }
            image.Save(path, ImageFormat.Png);
        }
    }

    // Match the exact translated command, ignoring the accelerator column.
    static void Invoke(int pid, IntPtr owner, IntPtr menu, string action) {
        const uint MF_BYPOSITION = 0x400, MF_DISABLED = 2, MF_GRAYED = 1;
        const int WM_COMMAND = 0x111;
        int command = -1;
        for (int i = 0; i < GetMenuItemCount(menu); i++) {
            var label = new StringBuilder(512);
            if (GetMenuString(menu, (uint)i, label, label.Capacity, MF_BYPOSITION) == 0 ||
                label.ToString().Split('\t')[0].Replace("&&", "&") != action) continue;
            if (command != -1 || (GetMenuState(menu, (uint)i, MF_BYPOSITION) & (MF_DISABLED | MF_GRAYED)) != 0)
                throw new InvalidOperationException("Ambiguous or disabled command " + action);
            command = checked((int)GetMenuItemID(menu, i));
        }
        if (command <= 0 || command > 65535)
            throw new InvalidOperationException("No matching command " + action);
        Post(owner, pid, WM_COMMAND, command);
    }

    static void OpenPicker(int pid, IntPtr owner, IntPtr file, string path) {
        const uint GW_OWNER = 4;
        const int WM_CLOSE = 0x10;
        var title = Environment.GetEnvironmentVariable("VSF_PICKER_TITLE");
        if (String.IsNullOrEmpty(title)) throw new InvalidOperationException("No subtitle picker title");
        Invoke(pid, owner, file, Environment.GetEnvironmentVariable("VSF_PICKER_ACTION"));
        for (int i = 0; i < 60; i++) {
            Thread.Sleep(100);
            IntPtr dialog = FindWindowEx(IntPtr.Zero, IntPtr.Zero, "#32770", title);
            if (!Owned(dialog, pid) || GetWindow(dialog, GW_OWNER) != owner || !IsWindowVisible(dialog)) continue;
            Thread.Sleep(700);
            if (!Owned(dialog, pid)) break;
            Capture(dialog, path, 2);
            Post(dialog, pid, WM_CLOSE, 0);
            for (int wait = 0; wait < 30; wait++) {
                Thread.Sleep(100);
                if (!Owned(dialog, pid) || !IsWindowVisible(dialog)) return;
            }
            throw new InvalidOperationException("Subtitle picker did not close");
        }
        throw new InvalidOperationException("No VSF subtitle picker with expected title");
    }

    public static string Startup(int pid, string path) {
        var app = Process.GetProcessById(pid);
        IntPtr window = app.MainWindowHandle;
        IntPtr bar = GetMenu(window);
        var label = new StringBuilder(128);
        const uint MF_BYPOSITION = 0x400, PW_RENDERFULLCONTENT = 2;
        if (!Owned(window, pid) || app.MainWindowTitle != "VisualSubForge" || GetMenuItemCount(bar) != Names.Length ||
            GetMenuString(bar, 0, label, label.Capacity, MF_BYPOSITION) == 0)
            throw new InvalidOperationException("No VSF heading");
        Capture(window, path, PW_RENDERFULLCONTENT);
        var picker = Environment.GetEnvironmentVariable("VSF_PICKER_IMAGE");
        if (!String.IsNullOrEmpty(picker)) OpenPicker(pid, window, GetSubMenu(bar, 0), picker);
        var playing = Environment.GetEnvironmentVariable("VSF_PLAY_IMAGE");
        if (!String.IsNullOrEmpty(playing)) {
            int index = Array.IndexOf(Names, "Playback");
            var group = new StringBuilder(128);
            if (GetMenuString(bar, (uint)index, group, group.Capacity, MF_BYPOSITION) == 0 ||
                group.ToString() != Environment.GetEnvironmentVariable("VSF_PLAY_HEADING"))
                throw new InvalidOperationException("No matching Playback menu");
            Invoke(pid, window, GetSubMenu(bar, index), Environment.GetEnvironmentVariable("VSF_PLAY_ACTION"));
            Thread.Sleep(850);
            if (!Owned(window, pid)) throw new InvalidOperationException("Lost VSF window");
            Capture(window, playing, PW_RENDERFULLCONTENT);
        }
        if (!app.CloseMainWindow()) throw new InvalidOperationException("VSF did not accept close");
        return label.ToString();
    }

    public static void Inspect(int pid, string prefix) {
        var app = Process.GetProcessById(pid);
        IntPtr window = app.MainWindowHandle;
        IntPtr bar = GetMenu(window);
        if (!Owned(window, pid) || app.MainWindowTitle != "VisualSubForge" || GetMenuItemCount(bar) != Names.Length)
            throw new InvalidOperationException("No attached VSF menu bar");
        int owner;
        uint thread = GetWindowThreadProcessId(window, out owner);
        if (thread == 0 || owner != pid || Popup(thread, pid) != IntPtr.Zero)
            throw new InvalidOperationException("VSF not ready for menu inspection");

        for (int i = 0; i < Names.Length; i++) {
            IntPtr menu = GetSubMenu(bar, i);
            if (menu == IntPtr.Zero) throw new InvalidOperationException("Missing " + Names[i]);
            try {
                // Activate the bar, navigate across headings, then open the
                // selected dropdown. No Enter, accelerator or global input.
                Post(window, pid, WM_SYSCOMMAND, SC_KEYMENU);
                Thread.Sleep(100);
                for (int n = 0; n < i; n++) Post(window, pid, WM_KEYDOWN, VK_RIGHT);
                Post(window, pid, WM_KEYDOWN, VK_DOWN);
                IntPtr popup = IntPtr.Zero;
                for (int attempt = 0; attempt < 20 && popup == IntPtr.Zero; attempt++) {
                    Thread.Sleep(40);
                    popup = Popup(thread, pid);
                }
                if (popup == IntPtr.Zero)
                    throw new InvalidOperationException("No VSF popup for " + Names[i]);
                Thread.Sleep(200);
                IntPtr actual;
                if (!Owned(popup, pid) || SendMessageTimeout(popup, MN_GETHMENU, IntPtr.Zero, IntPtr.Zero,
                        SMTO_ABORTIFHUNG, 300, out actual) == IntPtr.Zero || actual != menu)
                    throw new InvalidOperationException("Could not verify the " + Names[i] + " popup");
                Capture(popup, prefix + Names[i] + ".png");
                Console.WriteLine(Names[i]);
            } finally {
                if (Owned(window, pid)) PostMessage(window, WM_CANCELMODE, IntPtr.Zero, IntPtr.Zero);
            }
            for (int attempt = 0; attempt < 20 && Popup(thread, pid) != IntPtr.Zero; attempt++)
                Thread.Sleep(25);
            if (Popup(thread, pid) != IntPtr.Zero) throw new InvalidOperationException("Menu still open");
        }
    }
}
