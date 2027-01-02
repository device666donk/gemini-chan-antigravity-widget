using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Media;
using MediaColor = System.Windows.Media.Color;
using MediaPoint = System.Windows.Point;
using MediaLinearGradientBrush = System.Windows.Media.LinearGradientBrush;
using DrawingColor = System.Drawing.Color;

namespace GeminiChanWidget
{
    public static class Win32Native
    {
        public const int GWL_EXSTYLE = -20;
        public const int WS_EX_TOOLWINDOW = 0x00000080;

        [StructLayout(LayoutKind.Sequential)]
        public struct RECT
        {
            public int Left;
            public int Top;
            public int Right;
            public int Bottom;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct POINT
        {
            public int X;
            public int Y;
        }

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool SetProcessDpiAwarenessContext(IntPtr value);

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool SetProcessDPIAware();

        public static void EnablePerMonitorDpiAwareness()
        {
            try
            {
                // DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = (IntPtr)(-4)
                if (SetProcessDpiAwarenessContext(new IntPtr(-4))) return;
            }
            catch { }
            try
            {
                SetProcessDPIAware();
            }
            catch { }
        }

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool GetCursorPos(out POINT lpPoint);

        [DllImport("user32.dll", CharSet = CharSet.Auto)]
        public static extern int GetClassName(IntPtr hWnd, System.Text.StringBuilder lpClassName, int nMaxCount);

        [DllImport("user32.dll", SetLastError = true)]
        public static extern int GetWindowLong(IntPtr hWnd, int nIndex);

        [DllImport("user32.dll", SetLastError = true)]
        public static extern int SetWindowLong(IntPtr hWnd, int nIndex, int dwNewLong);

        [DllImport("user32.dll")]
        public static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

        [DllImport("user32.dll", SetLastError = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool DestroyIcon(IntPtr hIcon);

        [DllImport("user32.dll")]
        public static extern IntPtr GetDesktopWindow();

        [DllImport("user32.dll")]
        public static extern IntPtr GetShellWindow();

        public static bool IsOtherAppFullscreen(IntPtr selfHandle)
        {
            try
            {
                IntPtr fg = GetForegroundWindow();
                if (fg == IntPtr.Zero || fg == selfHandle || fg == GetDesktopWindow() || fg == GetShellWindow())
                {
                    return false;
                }
                var cls = new System.Text.StringBuilder(128);
                if (GetClassName(fg, cls, cls.Capacity) > 0)
                {
                    string c = cls.ToString();
                    if (c == "Progman" || c == "WorkerW" || c == "Shell_TrayWnd" || c == "Shell_SecondaryTrayWnd" || c.StartsWith("Chrome_WidgetWin"))
                    {
                        return false;
                    }
                }
                RECT r;
                if (!GetWindowRect(fg, out r)) return false;
                var screen = System.Windows.Forms.Screen.FromHandle(fg);
                var b = screen.Bounds;
                int w = r.Right - r.Left;
                int h = r.Bottom - r.Top;
                return r.Left <= b.Left && r.Top <= b.Top && w >= b.Width && h >= b.Height;
            }
            catch
            {
                return false;
            }
        }
    }

    public static class ThemeAndVisuals
    {
        public static MediaColor ColorFromHex(string hex)
        {
            try
            {
                return (MediaColor)System.Windows.Media.ColorConverter.ConvertFromString(hex);
            }
            catch
            {
                return MediaColor.FromRgb(167, 139, 250);
            }
        }

        public static SolidColorBrush BrushFromHex(string hex)
        {
            var b = new SolidColorBrush(ColorFromHex(hex));
            b.Freeze();
            return b;
        }

        // Official Google Gemini Dark Theme & Material Design 3 Palette
        // Surfaces: #131314 (canvas), #1E1F20 / #1E1F24 (elevated container)
        // Brand Spectrum: #4285F4 (Google Blue) -> #9B72CB (Gemini Purple) -> #D96570 (Coral)
        private static readonly SolidColorBrush BrushCrit = BrushFromHex("#FFF28B82");
        private static readonly SolidColorBrush BrushLow = BrushFromHex("#FFFDD663");
        private static readonly SolidColorBrush BrushSteady = BrushFromHex("#FF8AB4F8");
        private static readonly SolidColorBrush BrushOk = BrushFromHex("#FFA8C7FA");

        private static readonly SolidColorBrush BrushCritLight = BrushFromHex("#FFE11D48");
        private static readonly SolidColorBrush BrushLowLight = BrushFromHex("#FFD97706");
        private static readonly SolidColorBrush BrushSteadyLight = BrushFromHex("#FF3B6EF6");
        private static readonly SolidColorBrush BrushOkLight = BrushFromHex("#FF4F46E5");

        public static readonly MediaLinearGradientBrush GeminiSpectrumBrush = CreateTriBrush("#FF4285F4", "#FF9B72CB", "#FFD96570", 0, 0.5, 1, 0.5);
        public static readonly MediaLinearGradientBrush GeminiTextBrush = CreateTriBrush("#FFA8C7FA", "#FFC5A5FF", "#FFF28B82", 0, 0.5, 1, 0.5);
        public static readonly MediaLinearGradientBrush GeminiBrandLightBrush = CreateTriBrush("#FF3B6EF6", "#FF7C3AED", "#FFDB2777", 0, 0.5, 1, 0.5);
        public static readonly MediaLinearGradientBrush GeminiBorderBrush = CreateTriBrush("#E0639BFF", "#E69B7DFF", "#DCF082C8", 0, 0, 1, 1);
        public static readonly MediaLinearGradientBrush GeminiDividerBrush = CreateTriBrush("#004285F4", "#66A8C7FA", "#00D96570", 0, 0.5, 1, 0.5);

        /// <summary>
        /// Builds a razor-sharp multi-layer blue-purple starry sky background (deep indigo cosmos,
        /// sapphire & violet Milky-Way nebula clouds, pinpoint starfield, mini 4-point stars, and a shooting star).
        /// Tile-safe and DPI-crisp whether the capsule is collapsed or expanded.
        /// </summary>
        public class StarryThemePalette
        {
            public bool IsDarkSurface;
            public DrawingBrush CapsuleSky;
            public DrawingBrush BubbleSky;
            public MediaLinearGradientBrush Border;
            public MediaLinearGradientBrush BubbleBorder;
            public MediaLinearGradientBrush BubbleInnerRim;
            public MediaLinearGradientBrush BubbleAccentStar;
            public MediaLinearGradientBrush CapsuleTitleBrush;
            public MediaLinearGradientBrush CapsuleDivider;
            public SolidColorBrush BubbleText;
            public SolidColorBrush CapsuleSubText;
            public SolidColorBrush CapsuleTrackBg;
            public SolidColorBrush QuickBtnBg;
            public SolidColorBrush QuickBtnBorder;
            public SolidColorBrush QuickBtnHoverBg;
            public SolidColorBrush QuickBtnHoverBorder;
            public SolidColorBrush BubblePersonaBg;
            public SolidColorBrush BubblePersonaBorder;
            public SolidColorBrush BubblePersonaFg;
            public SolidColorBrush BubbleMoodBg;
            public SolidColorBrush BubbleMoodBorder;
            public SolidColorBrush BubbleMoodFg;
            public SolidColorBrush BubbleActionFg;
            public SolidColorBrush BubbleActionHoverFg;
            public MediaLinearGradientBrush Dot;
            public SolidColorBrush TileBg;
            public SolidColorBrush TileBorder;
        }

        private static readonly Dictionary<string, StarryThemePalette> ThemeCache = new Dictionary<string, StarryThemePalette>(StringComparer.OrdinalIgnoreCase);

        public static StarryThemePalette GetThemePalette(string themeId)
        {
            string key = string.IsNullOrEmpty(themeId) ? "starry_blue" : themeId.Trim().ToLowerInvariant();
            if (key != "starry_blue" && key != "sakura_nebula" && key != "aurora_emerald" && key != "obsidian_void")
            {
                key = "starry_blue";
            }
            StarryThemePalette cached;
            if (ThemeCache.TryGetValue(key, out cached)) return cached;

            string d0, d1, d2, tileBg, tileBd;
            string bs0, bs1, bs2, bn1, bn2, bn3, bb0, bb1, bb2;
            string bText, subText, trackBg, qBg, qBd, qHoverBg, qHoverBd;
            string pBg, pBd, pFg, mBg, mBd, mFg, aFg, aHover, star0, star1, star2;
            MediaLinearGradientBrush titleBrush, dividerBrush;
            bool darkSurface = false;

            if (key == "sakura_nebula")
            {
                d0 = "#F4FFF0F7"; d1 = "#F5FFE8F4"; d2 = "#F4F5ECFF";
                // Unified Frosted Sakura-Cream Nebula Glass
                bs0 = "#F2FFF4F9"; bs1 = "#F4FFECF6"; bs2 = "#F2F5EEFF";
                bn1 = "#48F9A8D4"; bn2 = "#40D8B4FE"; bn3 = "#3EFDE68A";
                bb0 = "#E0F472B6"; bb1 = "#E0C084FC"; bb2 = "#D8FBBF24";
                tileBg = "#A8FFFFFF"; tileBd = "#7AFAD0E6";
                bText = "#FF491E42"; subText = "#FF8E5B84";
                trackBg = "#24DB2777";
                qBg = "#A4FFFFFF"; qBd = "#70F472B6"; qHoverBg = "#2EEB4899"; qHoverBd = "#AAEC4899";
                pBg = "#20EC4899"; pBd = "#52F472B6"; pFg = "#FFBE185D";
                mBg = "#20A855F7"; mBd = "#52C084FC"; mFg = "#FF7E22CE";
                aFg = "#FFA36A96"; aHover = "#FFBE185D";
                star0 = "#FFF472B6"; star1 = "#FFC084FC"; star2 = "#FFFBBF24";
                titleBrush = CreateTriBrush("#FFDB2777", "#FF9333EA", "#FFD97706", 0, 0.5, 1, 0.5);
                dividerBrush = CreateTriBrush("#00F472B6", "#66EC4899", "#00C084FC", 0, 0.5, 1, 0.5);
            }
            else if (key == "aurora_emerald")
            {
                d0 = "#F4ECFCF6"; d1 = "#F5EBF8FF"; d2 = "#F4F0F2FF";
                // Unified Frosted Aurora Mint-Glacier Glass
                bs0 = "#F2ECFDF7"; bs1 = "#F4EBF8FF"; bs2 = "#F2F0F2FF";
                bn1 = "#4434D399"; bn2 = "#4438BDF8"; bn3 = "#3AA78BFA";
                bb0 = "#DC10B981"; bb1 = "#E038BDF8"; bb2 = "#D88B5CF6";
                tileBg = "#A8FFFFFF"; tileBd = "#76B6EAE0";
                bText = "#FF133A42"; subText = "#FF4D7B84";
                trackBg = "#220D9488";
                qBg = "#A4FFFFFF"; qBd = "#6834D399"; qHoverBg = "#2610B981"; qHoverBd = "#AA10B981";
                pBg = "#1F10B981"; pBd = "#5234D399"; pFg = "#FF047857";
                mBg = "#1F0EA5E9"; mBd = "#5238BDF8"; mFg = "#FF0369A1";
                aFg = "#FF5C8D96"; aHover = "#FF047857";
                star0 = "#FF10B981"; star1 = "#FF38BDF8"; star2 = "#FF8B5CF6";
                titleBrush = CreateTriBrush("#FF059669", "#FF0284C7", "#FF7C3AED", 0, 0.5, 1, 0.5);
                dividerBrush = CreateTriBrush("#0010B981", "#6638BDF8", "#008B5CF6", 0, 0.5, 1, 0.5);
            }
            else if (key == "obsidian_void")
            {
                d0 = "#F410131E"; d1 = "#F5171B2A"; d2 = "#F41D2234";
                // Unified Smoked Starlight Obsidian Dark Glass
                darkSurface = true;
                bs0 = "#EA111522"; bs1 = "#EC1A2036"; bs2 = "#EA232944";
                bn1 = "#426366F1"; bn2 = "#3838BDF8"; bn3 = "#3294A3B8";
                bb0 = "#CC94A3B8"; bb1 = "#D8818CF8"; bb2 = "#CCE2E8F0";
                tileBg = "#8C121626"; tileBd = "#4294A3B8";
                bText = "#FFF2F5FF"; subText = "#FFB0BCD9";
                trackBg = "#99242E5C";
                qBg = "#8E161C30"; qBd = "#4694A3B8"; qHoverBg = "#446366F1"; qHoverBd = "#99A5B4FC";
                pBg = "#306366F1"; pBd = "#58A5B4FC"; pFg = "#FFE0E7FF";
                mBg = "#2894A3B8"; mBd = "#4DCBD5E1"; mFg = "#FFFDE68A";
                aFg = "#FF9CA9CC"; aHover = "#FFFFFFFF";
                star0 = "#FFA5B4FC"; star1 = "#FF38BDF8"; star2 = "#FFE2E8F0";
                titleBrush = GeminiTextBrush;
                dividerBrush = GeminiDividerBrush;
            }
            else
            {
                d0 = "#F4EDF4FF"; d1 = "#F5F3EEFF"; d2 = "#F4FDEFFF";
                // Flagship: Unified Frosted Starlight Periwinkle-Lavender Pearl Glass
                bs0 = "#F2EDF4FF"; bs1 = "#F4F3EEFF"; bs2 = "#F2FDEFFF";
                bn1 = "#4C6FA4FF"; bn2 = "#46AC8BFF"; bn3 = "#42F596D8";
                bb0 = "#E0639BFF"; bb1 = "#E69B7DFF"; bb2 = "#DCF082C8";
                tileBg = "#A8FFFFFF"; tileBd = "#7CCFD9FF";
                bText = "#FF2C2356"; subText = "#FF6C6398";
                trackBg = "#246374CC";
                qBg = "#A4FFFFFF"; qBd = "#708DA4FF"; qHoverBg = "#28638CFF"; qHoverBd = "#AA8B7BFF";
                pBg = "#204F86F7"; pBd = "#546D9BFF"; pFg = "#FF3558B8";
                mBg = "#22A855F7"; mBd = "#54C084FC"; mFg = "#FF7C3AED";
                aFg = "#FF7E75AD"; aHover = "#FF4C35B5";
                star0 = "#FF639BFF"; star1 = "#FFA78BFA"; star2 = "#FFF472B6";
                titleBrush = GeminiBrandLightBrush;
                dividerBrush = CreateTriBrush("#00639BFF", "#669B7DFF", "#00F082C8", 0, 0.5, 1, 0.5);
            }

            var innerRim = darkSurface
                ? CreateTriBrush("#42FFFFFF", "#12FFFFFF", "#04FFFFFF", 0.5, 0, 0.5, 1)
                : CreateTriBrush("#CCFFFFFF", "#48FFFFFF", "#14FFFFFF", 0.5, 0, 0.5, 1);

            var borderGrad = CreateTriBrush(bb0, bb1, bb2, 0, 0, 1, 1);

            var palette = new StarryThemePalette
            {
                IsDarkSurface = darkSurface,
                CapsuleSky = BuildThemedCapsuleGlassBrush(bs0, bs1, bs2, bn1, bn2, bn3, darkSurface),
                BubbleSky = BuildThemedBubbleBrush(bs0, bs1, bs2, bn1, bn2, bn3, darkSurface),
                Border = borderGrad,
                BubbleBorder = borderGrad,
                BubbleInnerRim = innerRim,
                BubbleAccentStar = CreateTriBrush(star0, star1, star2, 0, 0, 1, 1),
                CapsuleTitleBrush = titleBrush,
                CapsuleDivider = dividerBrush,
                BubbleText = BrushFromHex(bText),
                CapsuleSubText = BrushFromHex(subText),
                CapsuleTrackBg = BrushFromHex(trackBg),
                QuickBtnBg = BrushFromHex(qBg),
                QuickBtnBorder = BrushFromHex(qBd),
                QuickBtnHoverBg = BrushFromHex(qHoverBg),
                QuickBtnHoverBorder = BrushFromHex(qHoverBd),
                BubblePersonaBg = BrushFromHex(pBg),
                BubblePersonaBorder = BrushFromHex(pBd),
                BubblePersonaFg = BrushFromHex(pFg),
                BubbleMoodBg = BrushFromHex(mBg),
                BubbleMoodBorder = BrushFromHex(mBd),
                BubbleMoodFg = BrushFromHex(mFg),
                BubbleActionFg = BrushFromHex(aFg),
                BubbleActionHoverFg = BrushFromHex(aHover),
                Dot = CreateTriBrush(d0, d1, d2, 0, 0, 1, 1),
                TileBg = BrushFromHex(tileBg),
                TileBorder = BrushFromHex(tileBd)
            };
            ThemeCache[key] = palette;
            return palette;
        }

        public static DrawingBrush CreateStarrySkyBrush()
        {
            return GetThemePalette("starry_blue").CapsuleSky;
        }

        /// <summary>
        /// Builds a matching liquid-glass frosted aurora brush for the quota capsule,
        /// seamlessly matching the speech bubble's luminous pastel-aurora glass aesthetic.
        /// </summary>
        private static DrawingBrush BuildThemedCapsuleGlassBrush(string s0, string s1, string s2, string n1, string n2, string n3, bool isDark)
        {
            var group = new DrawingGroup();
            var rect = new Rect(0, 0, 248, 340);

            // 1) Silky frosted glass base gradient
            var baseStops = new GradientStopCollection
            {
                new GradientStop(ColorFromHex(s0), 0.0),
                new GradientStop(ColorFromHex(s1), 0.48),
                new GradientStop(ColorFromHex(s2), 1.0)
            };
            var baseGrad = new MediaLinearGradientBrush(baseStops, new MediaPoint(0.05, 0), new MediaPoint(0.95, 1));
            group.Children.Add(new GeometryDrawing(baseGrad, null, new RectangleGeometry(rect)));

            // 2) Layered pastel / cosmic aurora blooms
            MediaColor nc1 = ColorFromHex(n1);
            var neb1 = new RadialGradientBrush(nc1, MediaColor.FromArgb(0, nc1.R, nc1.G, nc1.B))
            {
                Center = new MediaPoint(0.14, 0.12), GradientOrigin = new MediaPoint(0.14, 0.12),
                RadiusX = 0.62, RadiusY = 0.40
            };
            group.Children.Add(new GeometryDrawing(neb1, null, new RectangleGeometry(rect)));

            MediaColor nc2 = ColorFromHex(n2);
            var neb2 = new RadialGradientBrush(nc2, MediaColor.FromArgb(0, nc2.R, nc2.G, nc2.B))
            {
                Center = new MediaPoint(0.86, 0.36), GradientOrigin = new MediaPoint(0.86, 0.36),
                RadiusX = 0.58, RadiusY = 0.38
            };
            group.Children.Add(new GeometryDrawing(neb2, null, new RectangleGeometry(rect)));

            MediaColor nc3 = ColorFromHex(n3);
            var neb3 = new RadialGradientBrush(nc3, MediaColor.FromArgb(0, nc3.R, nc3.G, nc3.B))
            {
                Center = new MediaPoint(0.82, 0.72), GradientOrigin = new MediaPoint(0.82, 0.72),
                RadiusX = 0.54, RadiusY = 0.36
            };
            group.Children.Add(new GeometryDrawing(neb3, null, new RectangleGeometry(rect)));

            var neb4 = new RadialGradientBrush(
                MediaColor.FromArgb((byte)(nc1.A * 0.75), nc1.R, nc1.G, nc1.B),
                MediaColor.FromArgb(0, nc1.R, nc1.G, nc1.B))
            {
                Center = new MediaPoint(0.16, 0.88), GradientOrigin = new MediaPoint(0.16, 0.88),
                RadiusX = 0.52, RadiusY = 0.32
            };
            group.Children.Add(new GeometryDrawing(neb4, null, new RectangleGeometry(rect)));

            // 3) Glossy frosted-glass upper specular sheen
            var sheenGrad = new MediaLinearGradientBrush(
                ColorFromHex(isDark ? "#20FFFFFF" : "#7CFFFFFF"),
                ColorFromHex("#00FFFFFF"),
                new MediaPoint(0.5, 0.0), new MediaPoint(0.5, 0.30));
            group.Children.Add(new GeometryDrawing(sheenGrad, null, new RectangleGeometry(rect)));

            // 4) Delicate perimeter micro-stars & 4-point Gemini sparkles
            MediaColor[] starColors = isDark
                ? new[] { ColorFromHex("#FFFFFFFF"), ColorFromHex("#FFA8C7FA"), ColorFromHex("#FFD8B4FE"), ColorFromHex("#FFFDE68A") }
                : new[] { ColorFromHex("#FF7C8CFF"), ColorFromHex("#FFB58BFF"), ColorFromHex("#FFF472B6"), ColorFromHex("#FFF59E0B") };

            double[,] dots = new double[,]
            {
                { 16, 12, 0.9, 0.45, 0 }, { 142, 13, 0.85, 0.40, 1 }, { 236, 14, 0.95, 0.48, 2 },
                { 10, 84, 0.85, 0.40, 1 }, { 238, 126, 0.95, 0.46, 2 }, { 14, 152, 0.85, 0.42, 0 },
                { 234, 206, 0.90, 0.44, 1 }, { 18, 268, 0.90, 0.42, 2 }, { 232, 314, 0.95, 0.46, 3 }
            };
            for (int i = 0; i < dots.GetLength(0); i++)
            {
                MediaColor c = starColors[(int)dots[i, 4]];
                byte alpha = (byte)Math.Round(255 * dots[i, 3]);
                group.Children.Add(new GeometryDrawing(
                    new SolidColorBrush(MediaColor.FromArgb(alpha, c.R, c.G, c.B)), null,
                    new EllipseGeometry(new MediaPoint(dots[i, 0], dots[i, 1]), dots[i, 2], dots[i, 2])));
            }

            double[,] sparkles = new double[,]
            {
                { 236, 120, 3.8, isDark ? 0.78 : 0.48, 2 },
                { 14, 148, 3.4, isDark ? 0.72 : 0.44, 0 },
                { 230, 296, 3.6, isDark ? 0.74 : 0.44, 1 }
            };
            for (int i = 0; i < sparkles.GetLength(0); i++)
            {
                MediaColor col = starColors[(int)sparkles[i, 4]];
                byte alpha = (byte)Math.Round(255 * sparkles[i, 3]);
                group.Children.Add(new GeometryDrawing(
                    new SolidColorBrush(MediaColor.FromArgb(alpha, col.R, col.G, col.B)), null,
                    CreateFourPointStarGeometry(sparkles[i, 0], sparkles[i, 1], sparkles[i, 2])));
            }

            group.Freeze();
            var db = new DrawingBrush(group)
            {
                Stretch = Stretch.UniformToFill,
                AlignmentX = AlignmentX.Center,
                AlignmentY = AlignmentY.Top
            };
            db.Freeze();
            return db;
        }

        private static DrawingBrush BuildThemedSkyBrush(string s0, string s1, string s2, string s3, string n1, string n2, string n3, string n4)
        {
            var group = new DrawingGroup();
            var rect = new Rect(0, 0, 248, 340);

            // 1) Deep cosmic sky base
            var skyStops = new GradientStopCollection
            {
                new GradientStop(ColorFromHex(s0), 0.0),
                new GradientStop(ColorFromHex(s1), 0.36),
                new GradientStop(ColorFromHex(s2), 0.72),
                new GradientStop(ColorFromHex(s3), 1.0)
            };
            var skyGrad = new MediaLinearGradientBrush(skyStops, new MediaPoint(0.05, 0), new MediaPoint(0.95, 1));
            group.Children.Add(new GeometryDrawing(skyGrad, null, new RectangleGeometry(rect)));

            // 2) Layered nebula clouds
            MediaColor nc1 = ColorFromHex(n1);
            var neb1 = new RadialGradientBrush(nc1, MediaColor.FromArgb(0, nc1.R, nc1.G, nc1.B))
            {
                Center = new MediaPoint(0.20, 0.14), GradientOrigin = new MediaPoint(0.20, 0.14),
                RadiusX = 0.68, RadiusY = 0.44
            };
            group.Children.Add(new GeometryDrawing(neb1, null, new RectangleGeometry(rect)));

            MediaColor nc2 = ColorFromHex(n2);
            var neb2 = new RadialGradientBrush(nc2, MediaColor.FromArgb(0, nc2.R, nc2.G, nc2.B))
            {
                Center = new MediaPoint(0.84, 0.44), GradientOrigin = new MediaPoint(0.84, 0.44),
                RadiusX = 0.62, RadiusY = 0.42
            };
            group.Children.Add(new GeometryDrawing(neb2, null, new RectangleGeometry(rect)));

            MediaColor nc3 = ColorFromHex(n3);
            var neb3 = new RadialGradientBrush(nc3, MediaColor.FromArgb(0, nc3.R, nc3.G, nc3.B))
            {
                Center = new MediaPoint(0.16, 0.78), GradientOrigin = new MediaPoint(0.16, 0.78),
                RadiusX = 0.56, RadiusY = 0.36
            };
            group.Children.Add(new GeometryDrawing(neb3, null, new RectangleGeometry(rect)));

            MediaColor nc4 = ColorFromHex(n4);
            var neb4 = new RadialGradientBrush(nc4, MediaColor.FromArgb(0, nc4.R, nc4.G, nc4.B))
            {
                Center = new MediaPoint(0.86, 0.88), GradientOrigin = new MediaPoint(0.86, 0.88),
                RadiusX = 0.50, RadiusY = 0.32
            };
            group.Children.Add(new GeometryDrawing(neb4, null, new RectangleGeometry(rect)));

            // 3) Subtle diagonal shooting star in upper-center open cosmos (clear of header controls)
            var meteorGrad = new MediaLinearGradientBrush(
                ColorFromHex("#84FFFFFF"), ColorFromHex("#00A8C7FA"),
                new MediaPoint(1, 0), new MediaPoint(0, 1));
            var meteorPen = new System.Windows.Media.Pen(meteorGrad, 1.1)
            {
                StartLineCap = PenLineCap.Round,
                EndLineCap = PenLineCap.Round
            };
            group.Children.Add(new GeometryDrawing(null, meteorPen,
                new LineGeometry(new MediaPoint(168, 15), new MediaPoint(134, 31))));

            // 4) Curated multi-scale pinpoint starfield across collapsed (0..150) & expanded (150..340) zones
            double[,] stars = new double[,]
            {
                // x, y, radius, alpha, colorType (0=white, 1=iceBlue, 2=lavender, 3=warmGold)
                { 18, 16, 1.05, 0.82, 0 }, { 46, 28, 0.75, 0.55, 1 }, { 78, 12, 0.9, 0.70, 2 },
                { 118, 18, 0.7, 0.50, 0 }, { 168, 15, 1.25, 0.92, 0 }, { 196, 11, 0.75, 0.55, 1 },
                { 238, 16, 0.8, 0.55, 2 }, { 150, 34, 0.75, 0.55, 1 }, { 14, 58, 0.85, 0.65, 1 },
                { 38, 46, 0.65, 0.45, 2 }, { 132, 42, 0.75, 0.50, 0 }, { 210, 56, 0.9, 0.72, 2 },
                { 238, 72, 0.8, 0.60, 1 }, { 10, 96, 1.0, 0.75, 2 }, { 64, 88, 0.7, 0.45, 0 },
                { 176, 84, 0.8, 0.55, 1 }, { 236, 116, 1.15, 0.86, 3 }, { 22, 134, 0.85, 0.65, 3 },
                { 98, 126, 0.7, 0.45, 1 }, { 146, 138, 0.95, 0.70, 2 }, { 218, 142, 0.75, 0.55, 0 },
                { 16, 168, 1.1, 0.80, 1 }, { 56, 162, 0.7, 0.50, 0 }, { 126, 166, 0.85, 0.60, 2 },
                { 192, 174, 0.75, 0.55, 0 }, { 236, 164, 1.0, 0.82, 3 }, { 26, 206, 0.8, 0.60, 2 },
                { 84, 198, 0.7, 0.45, 1 }, { 164, 212, 0.9, 0.68, 0 }, { 228, 202, 0.85, 0.70, 1 },
                { 14, 246, 0.95, 0.75, 0 }, { 68, 254, 0.75, 0.50, 2 }, { 142, 248, 0.8, 0.55, 1 },
                { 212, 252, 1.1, 0.85, 3 }, { 240, 236, 0.75, 0.58, 0 }, { 24, 286, 1.05, 0.80, 1 },
                { 92, 296, 0.7, 0.50, 0 }, { 174, 292, 0.85, 0.65, 2 }, { 230, 304, 1.0, 0.82, 0 },
                { 48, 324, 0.8, 0.60, 3 }, { 136, 328, 0.75, 0.52, 1 }, { 202, 322, 0.9, 0.70, 2 }
            };
            MediaColor[] starColors =
            {
                ColorFromHex("#FFFFFFFF"),
                ColorFromHex("#FFA8C7FA"),
                ColorFromHex("#FFD8B4FE"),
                ColorFromHex("#FFFDE68A")
            };

            for (int i = 0; i < stars.GetLength(0); i++)
            {
                double sx = stars[i, 0], sy = stars[i, 1], r = stars[i, 2], a = stars[i, 3];
                MediaColor baseCol = starColors[(int)stars[i, 4]];
                byte alpha = (byte)Math.Round(255 * a);
                var coreBrush = new SolidColorBrush(MediaColor.FromArgb(alpha, baseCol.R, baseCol.G, baseCol.B));
                if (r >= 1.0)
                {
                    var haloBrush = new RadialGradientBrush(
                        MediaColor.FromArgb((byte)(alpha * 0.45), baseCol.R, baseCol.G, baseCol.B),
                        MediaColor.FromArgb(0, baseCol.R, baseCol.G, baseCol.B));
                    group.Children.Add(new GeometryDrawing(haloBrush, null,
                        new EllipseGeometry(new MediaPoint(sx, sy), r * 3.8, r * 3.8)));
                }
                group.Children.Add(new GeometryDrawing(coreBrush, null,
                    new EllipseGeometry(new MediaPoint(sx, sy), r, r)));
            }

            // 5) Delicate 4-point Gemini constellation sparkles
            double[,] sparkles = new double[,]
            {
                { 236, 116, 4.0, 0.86, 3 },
                { 16, 168, 3.6, 0.78, 1 },
                { 236, 164, 3.4, 0.72, 2 },
                { 212, 252, 3.8, 0.80, 0 }
            };
            for (int i = 0; i < sparkles.GetLength(0); i++)
            {
                double cx = sparkles[i, 0], cy = sparkles[i, 1], sz = sparkles[i, 2], a = sparkles[i, 3];
                MediaColor col = starColors[(int)sparkles[i, 4]];
                byte alpha = (byte)Math.Round(255 * a);
                var g = new PathGeometry();
                var fig = new PathFigure { StartPoint = new MediaPoint(cx, cy - sz), IsClosed = true };
                fig.Segments.Add(new QuadraticBezierSegment(new MediaPoint(cx, cy), new MediaPoint(cx + sz, cy), true));
                fig.Segments.Add(new QuadraticBezierSegment(new MediaPoint(cx, cy), new MediaPoint(cx, cy + sz), true));
                fig.Segments.Add(new QuadraticBezierSegment(new MediaPoint(cx, cy), new MediaPoint(cx - sz, cy), true));
                fig.Segments.Add(new QuadraticBezierSegment(new MediaPoint(cx, cy), new MediaPoint(cx, cy - sz), true));
                g.Figures.Add(fig);
                group.Children.Add(new GeometryDrawing(
                    new SolidColorBrush(MediaColor.FromArgb(alpha, col.R, col.G, col.B)), null, g));
            }

            group.Freeze();
            var db = new DrawingBrush(group)
            {
                Stretch = Stretch.UniformToFill,
                AlignmentX = AlignmentX.Center,
                AlignmentY = AlignmentY.Top
            };
            db.Freeze();
            return db;
        }

        /// <summary>
        /// Builds a luminous frosted-glass starlight aurora brush for the speech bubble:
        /// silky pearl-glass translucency, watercolor aurora blooms, glossy glass specular sheen,
        /// and delicate perimeter constellation sparkles that never compete with central speech text.
        /// </summary>
        public static DrawingBrush CreateStarryBubbleBrush()
        {
            return GetThemePalette("starry_blue").BubbleSky;
        }

        private static DrawingBrush BuildThemedBubbleBrush(string s0, string s1, string s2, string n1, string n2, string n3, bool isDark)
        {
            var group = new DrawingGroup();
            var rect = new Rect(0, 0, 248, 120);

            // 1) Silky frosted glass base gradient
            var baseStops = new GradientStopCollection
            {
                new GradientStop(ColorFromHex(s0), 0.0),
                new GradientStop(ColorFromHex(s1), 0.50),
                new GradientStop(ColorFromHex(s2), 1.0)
            };
            var baseGrad = new MediaLinearGradientBrush(baseStops, new MediaPoint(0.05, 0), new MediaPoint(0.95, 1));
            group.Children.Add(new GeometryDrawing(baseGrad, null, new RectangleGeometry(rect)));

            // 2) Soft pastel / cosmic aurora blooms near edges
            MediaColor nc1 = ColorFromHex(n1);
            var neb1 = new RadialGradientBrush(nc1, MediaColor.FromArgb(0, nc1.R, nc1.G, nc1.B))
            {
                Center = new MediaPoint(0.14, 0.16), GradientOrigin = new MediaPoint(0.14, 0.16),
                RadiusX = 0.58, RadiusY = 0.68
            };
            group.Children.Add(new GeometryDrawing(neb1, null, new RectangleGeometry(rect)));

            MediaColor nc2 = ColorFromHex(n2);
            var neb2 = new RadialGradientBrush(nc2, MediaColor.FromArgb(0, nc2.R, nc2.G, nc2.B))
            {
                Center = new MediaPoint(0.86, 0.24), GradientOrigin = new MediaPoint(0.86, 0.24),
                RadiusX = 0.54, RadiusY = 0.64
            };
            group.Children.Add(new GeometryDrawing(neb2, null, new RectangleGeometry(rect)));

            MediaColor nc3 = ColorFromHex(n3);
            var neb3 = new RadialGradientBrush(nc3, MediaColor.FromArgb(0, nc3.R, nc3.G, nc3.B))
            {
                Center = new MediaPoint(0.82, 0.88), GradientOrigin = new MediaPoint(0.82, 0.88),
                RadiusX = 0.52, RadiusY = 0.58
            };
            group.Children.Add(new GeometryDrawing(neb3, null, new RectangleGeometry(rect)));

            // 3) Liquid-glass glossy upper sheen
            var sheenGrad = new MediaLinearGradientBrush(
                ColorFromHex(isDark ? "#22FFFFFF" : "#78FFFFFF"),
                ColorFromHex("#00FFFFFF"),
                new MediaPoint(0.5, 0.0), new MediaPoint(0.5, 0.48));
            group.Children.Add(new GeometryDrawing(sheenGrad, null, new RectangleGeometry(rect)));

            // 4) Delicate perimeter sparkles (corner stars & subtle micro-dots clear of central text)
            MediaColor[] starColors = isDark
                ? new[] { ColorFromHex("#FFFFFFFF"), ColorFromHex("#FFA8C7FA"), ColorFromHex("#FFD8B4FE"), ColorFromHex("#FFFDE68A") }
                : new[] { ColorFromHex("#FF7C8CFF"), ColorFromHex("#FFB58BFF"), ColorFromHex("#FFF472B6"), ColorFromHex("#FFF59E0B") };

            double[,] dots = new double[,]
            {
                { 16, 16, 0.9, 0.42, 0 }, { 232, 18, 1.0, 0.48, 2 },
                { 236, 92, 0.9, 0.42, 1 }, { 14, 96, 0.85, 0.38, 1 },
                { 214, 14, 0.7, 0.34, 3 }, { 28, 102, 0.75, 0.32, 2 }
            };
            for (int i = 0; i < dots.GetLength(0); i++)
            {
                MediaColor c = starColors[(int)dots[i, 4]];
                byte alpha = (byte)Math.Round(255 * dots[i, 3]);
                group.Children.Add(new GeometryDrawing(
                    new SolidColorBrush(MediaColor.FromArgb(alpha, c.R, c.G, c.B)), null,
                    new EllipseGeometry(new MediaPoint(dots[i, 0], dots[i, 1]), dots[i, 2], dots[i, 2])));
            }

            double[,] sparkles = new double[,]
            {
                { 231, 86, 3.8, isDark ? 0.72 : 0.46, 1 },
                { 18, 92, 3.2, isDark ? 0.65 : 0.40, 2 }
            };
            for (int i = 0; i < sparkles.GetLength(0); i++)
            {
                MediaColor col = starColors[(int)sparkles[i, 4]];
                byte alpha = (byte)Math.Round(255 * sparkles[i, 3]);
                group.Children.Add(new GeometryDrawing(
                    new SolidColorBrush(MediaColor.FromArgb(alpha, col.R, col.G, col.B)), null,
                    CreateFourPointStarGeometry(sparkles[i, 0], sparkles[i, 1], sparkles[i, 2])));
            }

            group.Freeze();
            var db = new DrawingBrush(group)
            {
                Stretch = Stretch.Fill,
                AlignmentX = AlignmentX.Center,
                AlignmentY = AlignmentY.Center
            };
            db.Freeze();
            return db;
        }

        public static Geometry CreateFourPointStarGeometry(double cx, double cy, double sz)
        {
            var g = new PathGeometry();
            var fig = new PathFigure { StartPoint = new MediaPoint(cx, cy - sz), IsClosed = true };
            fig.Segments.Add(new QuadraticBezierSegment(new MediaPoint(cx, cy), new MediaPoint(cx + sz, cy), true));
            fig.Segments.Add(new QuadraticBezierSegment(new MediaPoint(cx, cy), new MediaPoint(cx, cy + sz), true));
            fig.Segments.Add(new QuadraticBezierSegment(new MediaPoint(cx, cy), new MediaPoint(cx - sz, cy), true));
            fig.Segments.Add(new QuadraticBezierSegment(new MediaPoint(cx, cy), new MediaPoint(cx, cy - sz), true));
            g.Figures.Add(fig);
            g.Freeze();
            return g;
        }

        /// <summary>
        /// Builds a sleek modern liquid-glass rounded-squircle speech bubble with a seamless,
        /// organic curved teardrop/comma tail pointing toward Gemini-chan's head.
        /// </summary>
        public static Geometry CreateSpeechBubbleGeometry(double width, double height, double tailHeight)
        {
            double w = Math.Max(140.0, width);
            double h = Math.Max(56.0, height);
            double th = Math.Max(6.0, tailHeight);
            double pad = 0.8;
            double r = Math.Min(19.0, Math.Min((w - pad * 2) * 0.25, (h - pad * 2) * 0.44));
            double tx = w * 0.50;

            var g = new PathGeometry();
            var fig = new PathFigure { StartPoint = new MediaPoint(pad + r, pad), IsClosed = true };

            // Top edge -> top-right arc -> right edge -> bottom-right arc
            fig.Segments.Add(new LineSegment(new MediaPoint(w - pad - r, pad), true));
            fig.Segments.Add(new ArcSegment(new MediaPoint(w - pad, pad + r), new System.Windows.Size(r, r), 0, false, SweepDirection.Clockwise, true));
            fig.Segments.Add(new LineSegment(new MediaPoint(w - pad, h - r), true));
            fig.Segments.Add(new ArcSegment(new MediaPoint(w - pad - r, h), new System.Windows.Size(r, r), 0, false, SweepDirection.Clockwise, true));

            // Bottom edge right of tail -> smooth organic curved comma-tail
            fig.Segments.Add(new LineSegment(new MediaPoint(tx + 11.5, h), true));
            fig.Segments.Add(new BezierSegment(
                new MediaPoint(tx + 5.5, h),
                new MediaPoint(tx + 3.2, h + th * 0.68),
                new MediaPoint(tx - 0.6, h + th * 0.94),
                true));
            fig.Segments.Add(new QuadraticBezierSegment(
                new MediaPoint(tx - 2.6, h + th * 1.08),
                new MediaPoint(tx - 3.6, h + th * 0.82),
                true));
            fig.Segments.Add(new BezierSegment(
                new MediaPoint(tx - 4.4, h + th * 0.50),
                new MediaPoint(tx - 4.8, h),
                new MediaPoint(tx - 10.5, h),
                true));

            // Bottom edge left of tail -> bottom-left arc -> left edge -> top-left arc
            fig.Segments.Add(new LineSegment(new MediaPoint(pad + r, h), true));
            fig.Segments.Add(new ArcSegment(new MediaPoint(pad, h - r), new System.Windows.Size(r, r), 0, false, SweepDirection.Clockwise, true));
            fig.Segments.Add(new LineSegment(new MediaPoint(pad, pad + r), true));
            fig.Segments.Add(new ArcSegment(new MediaPoint(pad + r, pad), new System.Windows.Size(r, r), 0, false, SweepDirection.Clockwise, true));

            g.Figures.Add(fig);
            g.Freeze();
            return g;
        }

        public static Geometry CreateSpeechBubbleInnerRimGeometry(double width, double height)
        {
            double w = Math.Max(140.0, width);
            double h = Math.Max(56.0, height);
            double inset = 2.2;
            double r = Math.Max(8.0, Math.Min(19.0, Math.Min((w - 1.6) * 0.25, (h - 1.6) * 0.44)) - 1.4);
            var g = new RectangleGeometry(new Rect(inset, inset, Math.Max(10.0, w - inset * 2), Math.Max(10.0, h - inset * 2)), r, r);
            g.Freeze();
            return g;
        }

        public static readonly MediaLinearGradientBrush StarryDotBrush = CreateTriBrush("#F40E173B", "#F51A2254", "#F4281E5E", 0, 0, 1, 1);

        private static readonly MediaLinearGradientBrush BarCrit = CreateTriBrush("#FFEA4335", "#FFD96570", "#FFF28B82", 0, 0.5, 1, 0.5);
        private static readonly MediaLinearGradientBrush BarLow = CreateTriBrush("#FFF9AB00", "#FFFBBC04", "#FFF28B82", 0, 0.5, 1, 0.5);
        private static readonly MediaLinearGradientBrush BarSteady = CreateTriBrush("#FF4285F4", "#FF7CACF8", "#FF9B72CB", 0, 0.5, 1, 0.5);
        private static readonly MediaLinearGradientBrush BarOk = CreateTriBrush("#FF4285F4", "#FF9B72CB", "#FFD96570", 0, 0.5, 1, 0.5);

        private static MediaLinearGradientBrush CreateTriBrush(string hex1, string hex2, string hex3, double x1, double y1, double x2, double y2)
        {
            var stops = new GradientStopCollection
            {
                new GradientStop(ColorFromHex(hex1), 0.0),
                new GradientStop(ColorFromHex(hex2), 0.52),
                new GradientStop(ColorFromHex(hex3), 1.0)
            };
            var brush = new MediaLinearGradientBrush(stops, new MediaPoint(x1, y1), new MediaPoint(x2, y2));
            brush.Freeze();
            return brush;
        }

        public static SolidColorBrush QuotaBrush(double pct)
        {
            return QuotaBrush(pct, true);
        }

        public static SolidColorBrush QuotaBrush(double pct, bool darkSurface)
        {
            if (darkSurface)
            {
                if (pct <= 14) return BrushCrit;
                if (pct < 40) return BrushLow;
                if (pct < 75) return BrushSteady;
                return BrushOk;
            }
            if (pct <= 14) return BrushCritLight;
            if (pct < 40) return BrushLowLight;
            if (pct < 75) return BrushSteadyLight;
            return BrushOkLight;
        }

        public static MediaColor QuotaColor(double pct)
        {
            if (pct <= 14) return ColorFromHex("#FFF28B82");
            if (pct < 40) return ColorFromHex("#FFFDD663");
            if (pct < 75) return ColorFromHex("#FF8AB4F8");
            return ColorFromHex("#FF4285F4");
        }

        public static DrawingColor QuotaDrawingColor(double pct)
        {
            if (pct <= 14) return DrawingColor.FromArgb(242, 139, 130);
            if (pct < 40) return DrawingColor.FromArgb(253, 214, 99);
            if (pct < 75) return DrawingColor.FromArgb(138, 180, 248);
            return DrawingColor.FromArgb(155, 114, 203);
        }

        public static MediaLinearGradientBrush QuotaBarBrush(double pct)
        {
            if (pct <= 14) return BarCrit;
            if (pct < 40) return BarLow;
            if (pct < 75) return BarSteady;
            return BarOk;
        }

        /// <summary>
        /// Builds a true kawaii anime cloud silhouette as the exact outer union of asymmetric
        /// overlapping circles (few large plump cumulus domes, rounded cheeks, soft gentle base).
        /// </summary>
        public static Geometry CreateCloudGeometry(double width, double height)
        {
            double w = Math.Max(140, width);
            double h = Math.Max(78, height);

            // Base puff radius scaled for plump manga-cloud proportions
            double rBase = Math.Max(26.0, Math.Min(h * 0.34, w * 0.145));
            double sideR = rBase * 0.90;
            double leftCx = sideR + 5.0;
            double rightCx = w - sideR - 5.0;
            double spanX = Math.Max(40.0, rightCx - leftCx);

            int nTop = Math.Max(3, Math.Min(5, (int)Math.Round(spanX / (rBase * 1.62))));
            int nBot = nTop;

            // Subtle organic size & height rhythm so the cloud feels hand-drawn, never stamped
            double[] topScale3 = { 0.96, 1.12, 0.98 };
            double[] topScale4 = { 0.93, 1.10, 1.02, 0.94 };
            double[] topScale5 = { 0.92, 1.08, 0.98, 1.05, 0.92 };
            double[] topScale = nTop == 3 ? topScale3 : (nTop == 4 ? topScale4 : topScale5);

            var cx = new List<double>();
            var cy = new List<double>();
            var cr = new List<double>();

            double topMarginX = rBase * 0.72;
            double topStart = leftCx + topMarginX;
            double topEnd = rightCx - topMarginX;
            double topSpan = Math.Max(20.0, topEnd - topStart);

            // 1) Top cumulus domes (left -> right)
            for (int i = 0; i < nTop; i++)
            {
                double t = nTop == 1 ? 0.5 : (double)i / (nTop - 1);
                double r = rBase * topScale[i];
                double arch = Math.Sin(Math.PI * t) * 4.0;
                double x = topStart + topSpan * t + (nTop == 3 && i == 1 ? -4.0 : 0.0);
                double y = r + 4.5 - arch * 0.5;
                cx.Add(x); cy.Add(y); cr.Add(r);
            }

            // 2) Right plump cloud cheek(s)
            if (h > rBase * 4.1)
            {
                cx.Add(rightCx - 1.5); cy.Add(h * 0.42); cr.Add(sideR * 0.96);
                cx.Add(rightCx); cy.Add(h * 0.66); cr.Add(sideR * 0.94);
            }
            else
            {
                cx.Add(rightCx); cy.Add(h * 0.54); cr.Add(sideR);
            }

            // 3) Soft gentle pillowy cloud belly (right -> left): wider, shallower puffs than top domes
            double botMarginX = rBase * 0.82;
            double botStart = rightCx - botMarginX;
            double botEnd = leftCx + botMarginX;
            for (int i = 0; i < nBot; i++)
            {
                double t = nBot == 1 ? 0.5 : (double)i / (nBot - 1);
                double r = rBase * (0.98 + 0.08 * Math.Sin(Math.PI * t));
                double x = botStart + (botEnd - botStart) * t;
                double y = h - r - 6.0 + Math.Sin(Math.PI * t) * 1.5;
                cx.Add(x); cy.Add(y); cr.Add(r);
            }

            // 4) Left plump cloud cheek(s)
            if (h > rBase * 4.1)
            {
                cx.Add(leftCx); cy.Add(h * 0.65); cr.Add(sideR * 0.94);
                cx.Add(leftCx + 1.5); cy.Add(h * 0.42); cr.Add(sideR * 0.96);
            }
            else
            {
                cx.Add(leftCx); cy.Add(h * 0.55); cr.Add(sideR);
            }

            // Ensure every consecutive circle pair overlaps cleanly for a seamless outer hull
            int count = cx.Count;
            for (int pass = 0; pass < 2; pass++)
            {
                for (int i = 0; i < count; i++)
                {
                    int j = (i + 1) % count;
                    double dx = cx[j] - cx[i], dy = cy[j] - cy[i];
                    double d = Math.Sqrt(dx * dx + dy * dy);
                    double minSum = d * 1.15;
                    if (cr[i] + cr[j] < minSum)
                    {
                        double add = (minSum - (cr[i] + cr[j])) * 0.54;
                        cr[i] += add;
                        cr[j] += add;
                    }
                }
            }

            // Fit vertical span strictly inside [2.5, h - 2.5] so neither top nor bottom ever overflows
            double minTop = double.MaxValue, maxBot = double.MinValue;
            for (int i = 0; i < count; i++)
            {
                minTop = Math.Min(minTop, cy[i] - cr[i]);
                maxBot = Math.Max(maxBot, cy[i] + cr[i]);
            }
            double spanY = Math.Max(1.0, maxBot - minTop);
            double availY = Math.Max(40.0, h - 5.0);
            if (spanY > availY)
            {
                double s = availY / spanY;
                double midY = (minTop + maxBot) * 0.5;
                for (int i = 0; i < count; i++)
                {
                    cy[i] = h * 0.5 + (cy[i] - midY) * s;
                    cr[i] *= s;
                }
            }
            else if (minTop < 2.5)
            {
                double shiftY = 2.5 - minTop;
                for (int i = 0; i < count; i++) cy[i] += shiftY;
            }
            else if (maxBot > h - 2.5)
            {
                double shiftY = (h - 2.5) - maxBot;
                for (int i = 0; i < count; i++) cy[i] += shiftY;
            }

            // Exact boolean union of all circles + cozy interior hull for guaranteed clean cloud contour
            Geometry union = new RectangleGeometry(
                new Rect(leftCx, h * 0.28, Math.Max(10, rightCx - leftCx), Math.Max(10, h * 0.48)),
                rBase * 0.4, rBase * 0.4);
            for (int i = 0; i < count; i++)
            {
                var puff = new EllipseGeometry(new MediaPoint(cx[i], cy[i]), cr[i], cr[i]);
                union = Geometry.Combine(union, puff, GeometryCombineMode.Union, null);
            }
            union.Freeze();
            return union;
        }

        /// <summary>
        /// Draws a crisp hexagonal Gemini-chan tray icon with remaining quota % inside.
        /// Inspired by agy-usage-winwidget's dynamic tray icon.
        /// </summary>
        public static Icon CreateQuotaTrayIcon(int? pct, out IntPtr rawHandle)
        {
            int size = 32;
            using (var bmp = new Bitmap(size, size))
            using (var g = Graphics.FromImage(bmp))
            {
                g.SmoothingMode = SmoothingMode.AntiAlias;
                g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.AntiAliasGridFit;
                g.Clear(DrawingColor.Transparent);

                DrawingColor accent = pct.HasValue ? QuotaDrawingColor(pct.Value) : DrawingColor.FromArgb(138, 180, 248);
                DrawingColor bg = DrawingColor.FromArgb(245, 14, 21, 56);

                var pts = new PointF[6];
                for (int i = 0; i < 6; i++)
                {
                    double a = Math.PI / 3.0 * i - Math.PI / 6.0;
                    pts[i] = new PointF((float)(16 + 14.5 * Math.Cos(a)), (float)(16 + 14.5 * Math.Sin(a)));
                }

                using (var bgBrush = new SolidBrush(bg))
                using (var borderPen = new System.Drawing.Pen(accent, 2.4f))
                {
                    g.FillPolygon(bgBrush, pts);
                    g.DrawPolygon(borderPen, pts);
                }

                string label = pct.HasValue ? (pct.Value >= 100 ? "99" : pct.Value.ToString()) : "✦";
                float fontSize = label.Length >= 2 ? 10.5f : 12.5f;
                using (var font = new Font("Segoe UI", fontSize, System.Drawing.FontStyle.Bold, GraphicsUnit.Pixel))
                using (var txtBrush = new SolidBrush(DrawingColor.White))
                using (var sf = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center })
                {
                    g.DrawString(label, font, txtBrush, new RectangleF(0, 1, size, size), sf);
                }

                rawHandle = bmp.GetHicon();
                return Icon.FromHandle(rawHandle);
            }
        }
    }
}
