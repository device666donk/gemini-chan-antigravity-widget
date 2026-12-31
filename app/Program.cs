using System;
using System.Diagnostics;
using System.IO;
using System.Threading;
using System.Windows;
using Forms = System.Windows.Forms;

namespace GeminiChanWidget
{
    public static class Program
    {
        private const string MutexName = @"Local\GeminiChanAntigravityWidget_v1";
        private const string WakeEventName = @"Local\GeminiChanAntigravityWidget_Wake_v1";

        private static Mutex singleInstanceMutex;
        private static EventWaitHandle wakeEvent;
        private static volatile bool shuttingDown;
        private static Process ownedHubProcess;
        private static Forms.NotifyIcon trayIcon;
        private static IntPtr currentTrayIconHandle = IntPtr.Zero;
        private static bool trayIconSynced;
        private static int? lastTrayPct;
        private static string lastTrayTip = "";

        [STAThread]
        public static void Main(string[] args)
        {
            // Enable Per-Monitor V2 DPI awareness BEFORE creating any WPF/WinForms objects
            // so fonts, borders, and 320px stickers render at native monitor DPI without blur!
            Win32Native.EnablePerMonitorDpiAwareness();

            bool isNew;
            try
            {
                singleInstanceMutex = new Mutex(true, MutexName, out isNew);
            }
            catch
            {
                return;
            }
            if (!isNew)
            {
                // Wake up existing instance (e.g. after Antigravity update restarts sidecar)
                try
                {
                    EventWaitHandle existing;
                    if (EventWaitHandle.TryOpenExisting(WakeEventName, out existing))
                    {
                        using (existing)
                        {
                            existing.Set();
                        }
                    }
                }
                catch { }
                return;
            }

            string hubUrl = "http://127.0.0.1:47920";
            foreach (string arg in args)
            {
                if (arg.StartsWith("--hub=", StringComparison.OrdinalIgnoreCase))
                {
                    hubUrl = arg.Substring("--hub=".Length).TrimEnd('/');
                }
            }

            string exeDir = AppDomain.CurrentDomain.BaseDirectory;
            string projectRoot = Directory.GetParent(exeDir.TrimEnd('\\', '/')).FullName;
            string stickersDir = Path.Combine(projectRoot, "assets", "stickers");
            if (!Directory.Exists(stickersDir))
            {
                stickersDir = Path.Combine(exeDir, "assets", "stickers");
            }

            EnsureLocalHubRunning(hubUrl, projectRoot);

            var app = new Application { ShutdownMode = ShutdownMode.OnExplicitShutdown };
            app.DispatcherUnhandledException += delegate(object s, System.Windows.Threading.DispatcherUnhandledExceptionEventArgs ev)
            {
                LogError("DispatcherUnhandledException", ev.Exception);
                ev.Handled = true;
            };
            AppDomain.CurrentDomain.UnhandledException += delegate(object s, UnhandledExceptionEventArgs ev)
            {
                LogError("UnhandledException", ev.ExceptionObject as Exception);
            };
            var win = new WidgetWindow(hubUrl, stickersDir);

            // Listen for external wake signals (from Antigravity sidecar post-update or user relaunch)
            StartWakeListener(win);

            InitTrayIcon(win, app);
            win.SnapshotUpdated += delegate(WidgetSnapshot snap)
            {
                UpdateTrayIcon(snap);
            };
            win.StandbyHubRequested += delegate
            {
                // If Antigravity closed to update, spin up a temporary standby hub so the widget
                // stays interactive; the updated Antigravity sidecar will smoothly reclaim port 47920.
                EnsureLocalHubRunning(hubUrl, projectRoot);
            };
            win.ExitRequested += delegate
            {
                CleanupAndExit(app);
            };

            win.Show();
            try
            {
                app.Run();
            }
            finally
            {
                CleanupResources();
            }
        }

        private static void StartWakeListener(WidgetWindow win)
        {
            try
            {
                wakeEvent = new EventWaitHandle(false, EventResetMode.AutoReset, WakeEventName);
                var t = new Thread(new ThreadStart(delegate
                {
                    while (!shuttingDown)
                    {
                        try
                        {
                            if (wakeEvent.WaitOne(1000) && !shuttingDown)
                            {
                                win.Dispatcher.BeginInvoke(new Action(delegate { win.WakeAndFocus(); }));
                            }
                        }
                        catch
                        {
                            break;
                        }
                    }
                }));
                t.IsBackground = true;
                t.Name = "GeminiWidgetWakeListener";
                t.Start();
            }
            catch { }
        }

        private static void EnsureLocalHubRunning(string hubUrl, string projectRoot)
        {
            if (HubClient.CheckHealth(hubUrl)) return;

            string serverScript = Path.Combine(projectRoot, "sidecars", "gemini-widget", "server.mjs");
            if (!File.Exists(serverScript)) return;

            try
            {
                if (ownedHubProcess != null)
                {
                    try { if (!ownedHubProcess.HasExited) ownedHubProcess.Kill(); ownedHubProcess.Dispose(); } catch { }
                    ownedHubProcess = null;
                }

                var psi = new ProcessStartInfo
                {
                    FileName = "node",
                    Arguments = string.Format("\"{0}\" --hub-only", serverScript),
                    WorkingDirectory = projectRoot,
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    WindowStyle = ProcessWindowStyle.Hidden
                };
                ownedHubProcess = Process.Start(psi);

                for (int i = 0; i < 12; i++)
                {
                    Thread.Sleep(200);
                    if (HubClient.CheckHealth(hubUrl)) break;
                }
            }
            catch
            {
                ownedHubProcess = null;
            }
        }

        private static void InitTrayIcon(WidgetWindow win, Application app)
        {
            trayIcon = new Forms.NotifyIcon
            {
                Text = "Gemini 娘反重力挂件",
                Visible = true
            };

            IntPtr hIcon;
            trayIcon.Icon = ThemeAndVisuals.CreateQuotaTrayIcon(null, out hIcon);
            currentTrayIconHandle = hIcon;

            trayIcon.MouseClick += delegate(object s, Forms.MouseEventArgs e)
            {
                if (e.Button == Forms.MouseButtons.Left)
                {
                    win.Dispatcher.BeginInvoke(new Action(delegate { win.ToggleVisibility(); }));
                }
            };

            var menu = new Forms.ContextMenuStrip();
            menu.Items.Add("显示 / 隐藏 Gemini 娘", null, delegate { win.Dispatcher.BeginInvoke(new Action(delegate { win.ToggleVisibility(); })); });
            var trayOnlyAgy = new Forms.ToolStripMenuItem("🎯 仅在反重力窗口内显示", null, delegate { win.Dispatcher.BeginInvoke(new Action(delegate { win.SetOnlyInAntigravity(!win.IsOnlyInAntigravity, true); })); });
            menu.Items.Add(trayOnlyAgy);
            menu.Items.Add("展开 / 收起详情", null, delegate { win.Dispatcher.BeginInvoke(new Action(delegate { win.ToggleDetails(); })); });
            var trayRig = new Forms.ToolStripMenuItem("🎭 2.5D 动态骨骼模式", null, delegate { win.Dispatcher.BeginInvoke(new Action(win.ToggleRig)); });
            menu.Items.Add(trayRig);
            menu.Items.Add("↻ 刷新剩余额度", null, delegate { win.Dispatcher.BeginInvoke(new Action(delegate { win.PollAsync(true); })); });
            menu.Items.Add("♥ 摸摸头", null, delegate { win.Dispatcher.BeginInvoke(new Action(delegate { win.TriggerPetInteraction(); })); });
            menu.Items.Add("✦ 打开完整控制台", null, delegate { win.Dispatcher.BeginInvoke(new Action(delegate { win.OpenWebConsole(); })); });
            menu.Items.Add(new Forms.ToolStripSeparator());
            menu.Items.Add("↘ 归位到右下角", null, delegate { win.Dispatcher.BeginInvoke(new Action(delegate { win.PlaceDefaultBottomRight(); win.SavePosition(); })); });
            menu.Items.Add("✕ 退出挂件", null, delegate { win.Dispatcher.BeginInvoke(new Action(delegate { CleanupAndExit(app); })); });
            menu.Opening += delegate
            {
                trayOnlyAgy.Checked = win.IsOnlyInAntigravity;
                trayRig.Checked = win.IsUsing25DRig;
            };
            trayIcon.ContextMenuStrip = menu;
        }

        private static void UpdateTrayIcon(WidgetSnapshot snap)
        {
            if (trayIcon == null || snap == null) return;
            try
            {
                int? pct = snap.Primary != null ? (int?)Math.Round(snap.Primary.RemainingPercent) : null;
                if (!trayIconSynced || pct != lastTrayPct)
                {
                    trayIconSynced = true;
                    lastTrayPct = pct;
                    IntPtr oldHandle = currentTrayIconHandle;
                    IntPtr newHandle;
                    trayIcon.Icon = ThemeAndVisuals.CreateQuotaTrayIcon(pct, out newHandle);
                    currentTrayIconHandle = newHandle;
                    if (oldHandle != IntPtr.Zero) Win32Native.DestroyIcon(oldHandle);
                }

                string tip;
                if (snap.Gemini5h != null && snap.GeminiWeekly != null)
                {
                    tip = string.Format("Gemini 娘 · 5h:{0:0}% | 周:{1:0}%", Math.Round(snap.Gemini5h.RemainingPercent), Math.Round(snap.GeminiWeekly.RemainingPercent));
                }
                else if (pct.HasValue)
                {
                    tip = string.Format("Gemini 娘 · 剩余 {0}% ({1})", pct.Value, snap.Primary.ResetCountdown);
                }
                else
                {
                    tip = "Gemini 娘反重力挂件";
                }
                if (tip.Length > 63) tip = tip.Substring(0, 63);
                if (tip != lastTrayTip)
                {
                    lastTrayTip = tip;
                    trayIcon.Text = tip;
                }
            }
            catch { }
        }

        internal static void LogError(string tag, Exception ex)
        {
            try
            {
                string dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "GeminiChanWidget");
                Directory.CreateDirectory(dir);
                string line = string.Format("{0:s} [{1}] {2}{3}", DateTime.Now, tag, ex != null ? ex.ToString() : "unknown", Environment.NewLine);
                File.AppendAllText(Path.Combine(dir, "widget-error.log"), line);
            }
            catch { }
        }

        private static void CleanupAndExit(Application app)
        {
            CleanupResources();
            try { app.Shutdown(); } catch { Environment.Exit(0); }
        }

        private static void CleanupResources()
        {
            shuttingDown = true;
            if (wakeEvent != null)
            {
                try { wakeEvent.Set(); wakeEvent.Dispose(); } catch { }
                wakeEvent = null;
            }
            if (trayIcon != null)
            {
                try { trayIcon.Visible = false; trayIcon.Dispose(); } catch { }
                trayIcon = null;
            }
            if (currentTrayIconHandle != IntPtr.Zero)
            {
                try { Win32Native.DestroyIcon(currentTrayIconHandle); } catch { }
                currentTrayIconHandle = IntPtr.Zero;
            }
            if (ownedHubProcess != null)
            {
                try
                {
                    if (!ownedHubProcess.HasExited) ownedHubProcess.Kill();
                    ownedHubProcess.Dispose();
                }
                catch { }
                ownedHubProcess = null;
            }
            if (singleInstanceMutex != null)
            {
                try { singleInstanceMutex.ReleaseMutex(); singleInstanceMutex.Dispose(); } catch { }
                singleInstanceMutex = null;
            }
        }
    }
}
