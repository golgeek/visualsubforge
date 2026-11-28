// Build with the Windows .NET Framework compiler (see windows-runtime.yml).
using System;
using System.ComponentModel;
using System.IO;
using System.Management;
using System.Runtime.InteropServices;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows.Forms;

static class ConsoleRecorder
{
    const uint ObjectCreate = 0x8000, ObjectShow = 0x8002;
    delegate void WinEvent(IntPtr hook, uint kind, IntPtr hwnd, int obj, int child, uint thread, uint tick);
    [DllImport("user32.dll", SetLastError = true)]
    static extern IntPtr SetWinEventHook(uint first, uint last, IntPtr module, WinEvent callback,
                                         uint process, uint thread, uint flags);
    [DllImport("user32.dll")] static extern bool UnhookWinEvent(IntPtr hook);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern int GetClassName(IntPtr hwnd, StringBuilder name, int capacity);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool AttachConsole(uint pid);
    [DllImport("kernel32.dll")] static extern bool FreeConsole();

    static readonly object output = new object();
    static void Write(object record)
    {
        lock (output)
        {
            Console.WriteLine(new JavaScriptSerializer().Serialize(record));
            Console.Out.Flush();
        }
    }

    static ManagementEventWatcher Watch(string trace, bool start)
    {
        var watcher = new ManagementEventWatcher("SELECT * FROM " + trace);
        watcher.EventArrived += delegate(object sender, EventArrivedEventArgs args)
        {
            var e = args.NewEvent;
            Write(new { kind = start ? "start" : "exit", time = (ulong)e["TIME_CREATED"],
                        image = (string)e["ProcessName"], pid = (uint)e["ProcessID"],
                        parent = start ? (uint?)e["ParentProcessID"] : null });
        };
        watcher.Start();
        return watcher;
    }

    static void Window(IntPtr hook, uint kind, IntPtr hwnd, int obj, int child, uint thread, uint tick)
    {
        if (hwnd == IntPtr.Zero || obj != 0 || child != 0 || (kind != ObjectCreate && kind != ObjectShow))
            return;
        uint pid;
        GetWindowThreadProcessId(hwnd, out pid);
        var name = new StringBuilder(256);
        GetClassName(hwnd, name, name.Capacity);
        // WinEvent supplies an uptime timestamp. Keep it alongside the same
        // UTC FILETIME units as WMI for reconstruction after asynchronous delivery.
        uint age = unchecked((uint)Environment.TickCount - tick);
        Write(new { kind = kind == ObjectCreate ? "create" : "show", pid, hwnd = hwnd.ToInt64(),
                    windowClass = name.ToString(), visible = IsWindowVisible(hwnd), tick,
                    time = DateTime.UtcNow.AddMilliseconds(-(double)age).ToFileTimeUtc() });
    }

    static void Record(string stopFile)
    {
        using (var starts = Watch("Win32_ProcessStartTrace", true))
        using (var exits = Watch("Win32_ProcessStopTrace", false))
        using (var timer = new Timer())
        {
            WinEvent callback = Window;
            var hook = SetWinEventHook(ObjectCreate, ObjectShow, IntPtr.Zero, callback, 0, 0, 0);
            if (hook == IntPtr.Zero) throw new Win32Exception();
            try
            {
                timer.Interval = 100;
                timer.Tick += delegate { if (File.Exists(stopFile)) Application.ExitThread(); };
                timer.Start();
                Write(new { kind = "ready" });
                Application.Run();
            }
            finally
            {
                UnhookWinEvent(hook);
                GC.KeepAlive(callback);
            }
        }
    }

    static int Main(string[] args)
    {
        try
        {
            if (args[0] == "record") Record(args[1]);
            else if (args[0] == "probe")
            {
                // A detached probe with no console receives ERROR_INVALID_HANDLE
                // specifically when a live target has no console to attach to.
                uint pid = uint.Parse(args[1]);
                bool attached = AttachConsole(pid);
                int error = attached ? 0 : Marshal.GetLastWin32Error();
                if (attached) FreeConsole();
                Write(new { pid, attached, error });
                return error == 6 ? 0 : 1;
            }
            else throw new ArgumentException("Unknown recorder command");
            return 0;
        }
        catch (Exception e) { Console.Error.WriteLine(e); return 1; }
    }
}
