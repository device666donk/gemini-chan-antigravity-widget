using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;

namespace GeminiChanWidget
{
    public struct AntigravityWindowState
    {
        public bool Found;
        public bool IsMinimized;
        public bool IsVisible;
        public bool IsHostOrWidgetForeground;
        public IntPtr Hwnd;
        public int LeftPx;
        public int TopPx;
        public int WidthPx;
        public int HeightPx;
    }

    /// <summary>
    /// Lightweight, zero-dependency Win32 tracker that locates Google Antigravity Desktop
    /// windows and tracks their exact visible DWM frame bounds and foreground state.
    /// Zero app.asar patching; 100% immune to Antigravity updates.
    /// </summary>
    public class AntigravityWindowTracker
    {
        private const int DWMWA_EXTENDED_FRAME_BOUNDS = 9;
        private readonly uint selfPid;
        private readonly HashSet<uint> agyPids = new HashSet<uint>();
        private DateTime lastPidRefreshUtc = DateTime.MinValue;
        private IntPtr lastTrackedHwnd = IntPtr.Zero;

        private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool IsWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool IsWindowVisible(IntPtr hWnd);

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool IsIconic(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

        [DllImport("dwmapi.dll")]
        private static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out Win32Native.RECT pvAttribute, int cbAttribute);

        public AntigravityWindowTracker()
        {
            selfPid = (uint)Process.GetCurrentProcess().Id;
        }

        private static bool IsAntigravityProcessName(string name)
        {
            if (string.IsNullOrEmpty(name)) return false;
            string n = name.Trim();
            if (n.EndsWith(".exe", StringComparison.OrdinalIgnoreCase))
            {
                n = n.Substring(0, n.Length - 4);
            }
            return n.Equals("Antigravity", StringComparison.OrdinalIgnoreCase)
                || n.Equals("GoogleAntigravity", StringComparison.OrdinalIgnoreCase)
                || n.Equals("Google Antigravity", StringComparison.OrdinalIgnoreCase)
                || n.StartsWith("Antigravity ", StringComparison.OrdinalIgnoreCase)
                || n.StartsWith("Antigravity-", StringComparison.OrdinalIgnoreCase);
        }

        private void RefreshAgyPidsIfNeeded()
        {
            var now = DateTime.UtcNow;
            bool hasTrackedWindow = lastTrackedHwnd != IntPtr.Zero && IsWindow(lastTrackedHwnd);
            double intervalMs = agyPids.Count > 0 ? (hasTrackedWindow ? 5000 : 2000) : 1500;
            if ((now - lastPidRefreshUtc).TotalMilliseconds < intervalMs)
            {
                return;
            }
            lastPidRefreshUtc = now;
            agyPids.Clear();
            try
            {
                // Fast path: query the standard executable name directly without enumerating every OS process
                var direct = Process.GetProcessesByName("Antigravity");
                for (int i = 0; i < direct.Length; i++)
                {
                    var p = direct[i];
                    try { agyPids.Add((uint)p.Id); }
                    catch { }
                    finally { try { p.Dispose(); } catch { } }
                }
                if (agyPids.Count > 0) return;

                // Fallback for branded / custom process names
                var procs = Process.GetProcesses();
                for (int i = 0; i < procs.Length; i++)
                {
                    var p = procs[i];
                    try
                    {
                        if (IsAntigravityProcessName(p.ProcessName))
                        {
                            agyPids.Add((uint)p.Id);
                        }
                    }
                    catch { }
                    finally
                    {
                        try { p.Dispose(); } catch { }
                    }
                }
            }
            catch { }
        }

        private static bool TryGetVisibleBoundsPx(IntPtr hwnd, out Win32Native.RECT rect)
        {
            rect = new Win32Native.RECT();
            try
            {
                int hr = DwmGetWindowAttribute(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, out rect, Marshal.SizeOf(typeof(Win32Native.RECT)));
                if (hr == 0 && (rect.Right - rect.Left) > 200 && (rect.Bottom - rect.Top) > 150)
                {
                    return true;
                }
            }
            catch { }
            if (Win32Native.GetWindowRect(hwnd, out rect))
            {
                return (rect.Right - rect.Left) > 200 && (rect.Bottom - rect.Top) > 150;
            }
            return false;
        }

        public AntigravityWindowState Poll(IntPtr selfHwnd)
        {
            var state = new AntigravityWindowState();
            RefreshAgyPidsIfNeeded();
            if (agyPids.Count == 0)
            {
                lastTrackedHwnd = IntPtr.Zero;
                return state;
            }

            IntPtr fg = Win32Native.GetForegroundWindow();
            uint fgPid = 0;
            if (fg != IntPtr.Zero)
            {
                GetWindowThreadProcessId(fg, out fgPid);
            }

            bool fgIsAgy = fgPid != 0 && agyPids.Contains(fgPid);
            bool fgIsSelf = fgPid == selfPid || (selfHwnd != IntPtr.Zero && fg == selfHwnd);

            // If foreground is an Antigravity window with real bounds, immediately track it
            IntPtr target = IntPtr.Zero;
            Win32Native.RECT targetRect = new Win32Native.RECT();

            if (fgIsAgy && IsWindowVisible(fg) && !IsIconic(fg) && TryGetVisibleBoundsPx(fg, out targetRect))
            {
                target = fg;
            }
            else if (lastTrackedHwnd != IntPtr.Zero && IsWindow(lastTrackedHwnd) && IsWindowVisible(lastTrackedHwnd))
            {
                uint lastPid;
                GetWindowThreadProcessId(lastTrackedHwnd, out lastPid);
                if (agyPids.Contains(lastPid))
                {
                    if (IsIconic(lastTrackedHwnd))
                    {
                        state.Found = true;
                        state.IsMinimized = true;
                        state.Hwnd = lastTrackedHwnd;
                        return state;
                    }
                    if (TryGetVisibleBoundsPx(lastTrackedHwnd, out targetRect))
                    {
                        target = lastTrackedHwnd;
                    }
                }
            }

            // Fallback: scan top-level windows for the largest visible Antigravity window
            if (target == IntPtr.Zero)
            {
                long bestArea = 0;
                IntPtr bestHwnd = IntPtr.Zero;
                Win32Native.RECT bestRect = new Win32Native.RECT();

                EnumWindows(delegate(IntPtr hWnd, IntPtr lParam)
                {
                    if (!IsWindowVisible(hWnd)) return true;
                    uint pid;
                    GetWindowThreadProcessId(hWnd, out pid);
                    if (!agyPids.Contains(pid)) return true;
                    if (IsIconic(hWnd))
                    {
                        if (bestHwnd == IntPtr.Zero)
                        {
                            state.Found = true;
                            state.IsMinimized = true;
                            state.Hwnd = hWnd;
                        }
                        return true;
                    }
                    Win32Native.RECT r;
                    if (!TryGetVisibleBoundsPx(hWnd, out r)) return true;
                    long area = (long)(r.Right - r.Left) * (r.Bottom - r.Top);
                    if (area > bestArea)
                    {
                        bestArea = area;
                        bestHwnd = hWnd;
                        bestRect = r;
                    }
                    return true;
                }, IntPtr.Zero);

                if (bestHwnd != IntPtr.Zero)
                {
                    target = bestHwnd;
                    targetRect = bestRect;
                }
            }

            if (target == IntPtr.Zero)
            {
                return state;
            }

            lastTrackedHwnd = target;
            state.Found = true;
            state.Hwnd = target;
            state.IsMinimized = IsIconic(target);
            state.IsVisible = IsWindowVisible(target) && !state.IsMinimized;
            state.LeftPx = targetRect.Left;
            state.TopPx = targetRect.Top;
            state.WidthPx = targetRect.Right - targetRect.Left;
            state.HeightPx = targetRect.Bottom - targetRect.Top;
            state.IsHostOrWidgetForeground = state.IsVisible && (fgIsAgy || fgIsSelf);
            return state;
        }
    }
}
