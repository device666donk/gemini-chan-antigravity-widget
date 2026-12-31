using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Threading;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Media.Effects;
using System.Windows.Media.Imaging;
using System.Windows.Shapes;
using System.Windows.Threading;

namespace GeminiChanWidget
{
    public class SparkleParticle
    {
        public TextBlock Visual;
        public double X, Y, Vx, Vy, Age, Life;
    }

    public class WidgetWindow : Window
    {
        private readonly string hubUrl;
        private readonly string stickersDir;
        private readonly Dictionary<string, BitmapImage> stickerCache = new Dictionary<string, BitmapImage>(StringComparer.OrdinalIgnoreCase);

        private readonly ScaleTransform rootScale = new ScaleTransform(1.0, 1.0);
        private readonly TranslateTransform bubbleTranslate = new TranslateTransform(0, 0);
        private readonly ScaleTransform bubbleScale = new ScaleTransform(1.0, 1.0);
        private readonly TranslateTransform spriteTranslate = new TranslateTransform(0, 0);
        private readonly ScaleTransform spriteScale = new ScaleTransform(1.0, 1.0);
        private readonly RotateTransform spriteRotate = new RotateTransform(0);

        private StackPanel bubbleStack;
        private Border bubbleBorder;
        private System.Windows.Shapes.Path bubbleShadowPath;
        private System.Windows.Shapes.Path bubbleFillPath;
        private Canvas bubbleTail;
        private double lastCloudW;
        private double lastCloudH;
        private TextBlock lblPersonaPill;
        private TextBlock lblMoodBadge;
        private TextBlock lblSpeech;

        private Grid spriteHost;
        private Ellipse auraEllipse;
        private Image spriteImage;
        private GeminiRig25DControl rig;
        private TimeSpan lastRigFrame;
        private MenuItem rigMenu;
        private MenuItem miDetails;
        private MenuItem miOnlyInAgy;
        private MenuItem miTopmost;
        private MenuItem miShowBubble;
        private MenuItem miAutoLaunch;
        private MenuItem miWinStartup;
        private readonly Dictionary<string, MenuItem> personaMenuItems = new Dictionary<string, MenuItem>(StringComparer.OrdinalIgnoreCase);
        private readonly Dictionary<string, MenuItem> simMenuItems = new Dictionary<string, MenuItem>(StringComparer.OrdinalIgnoreCase);
        private readonly Dictionary<string, MenuItem> themeMenuItems = new Dictionary<string, MenuItem>(StringComparer.OrdinalIgnoreCase);
        private Canvas particleCanvas;

        private Ellipse liveDot;
        private Border statusBadge;
        private TextBlock lblStatusTag;
        private Border focusBadge;
        private TextBlock lblFocusTag;
        private Border capsuleShadowBorder;
        private Border capsuleBorder;
        private Border quotaTile5h;
        private Border quotaTileWeekly;
        private readonly List<Ellipse> bubbleDotEllipses = new List<Ellipse>();
        private TextBlock lblHeaderTitle;
        private TextBlock lbl5hPct;
        private TextBlock lbl5hReset;
        private Border bar5hFill;
        private TextBlock lblWeeklyPct;
        private TextBlock lblWeeklyReset;
        private Border barWeeklyFill;
        private TextBlock btnToggleDetails;

        private StackPanel detailsPanel;
        private StackPanel bucketsContainer;
        private TextBlock lblFooterMeta;

        private readonly DispatcherTimer animTimer;
        private readonly DispatcherTimer trackerTimer;
        private readonly DispatcherTimer pollTimer;
        private readonly DispatcherTimer typeTimer;
        private readonly DispatcherTimer bubbleHideTimer;
        private readonly AntigravityWindowTracker agyTracker = new AntigravityWindowTracker();
        private readonly List<SparkleParticle> particles = new List<SparkleParticle>();
        private readonly Random rng = new Random();

        private WidgetSnapshot currentSnap = new WidgetSnapshot();
        private AntigravityWindowState lastAgyState;
        private double animPhase;
        private string lastBucketsSignature = "";
        private Color lastAuraColor = Colors.Transparent;
        private double squishVelocity;
        private double squishOffset;
        private string fullSpeechText = "";
        private int typedChars;
        private bool bubbleVisible;
        private bool bubbleHoverPaused;
        private int bubbleShowGeneration;
        private int pendingBubbleHoldMs = 5200;
        private bool hasBaselineSnapshot;
        private string lastSeenSticker = "";
        private string lastSeenSpeech = "";
        private long lastSeenMoodUpdatedAt;
        private bool pendingBubbleAfterLocalAction;
        private bool detailsExpanded;
        private bool isDragging;
        private bool isContextMenuOpen;
        private int dragStartCursorX;
        private int dragStartCursorY;
        private double dragStartLeft;
        private double dragStartTop;
        private double dragDpiX = 1.0;
        private double dragDpiY = 1.0;
        private bool movedDuringDrag;
        private bool hiddenForFullscreen;
        private bool hiddenByHostFocus;
        private bool userHidden;
        private bool fetchInFlight;
        private double anchorX = 0.96;
        private double anchorY = 0.95;
        private bool onlyInAntigravity = true;
        private int consecutivePollMisses;
        private string lastHubRole = "";
        private bool standbyRecoveryAttempted;
        private bool hasAppliedInitialSettings;
        private double lastServerScale = 1.0;
        private double lastServerOpacity = 0.98;
        private bool lastServerTopmost = true;
        private int lastServerWidgetPollSec = 2;
        private int lastServerBubbleHoldSec = 5;
        private int lastServerPositionSeq = -1;
        private string lastServerThemeId = null;
        private string currentThemeId = "starry_blue";
        private DateTime lastFocusSyncUtc = DateTime.MinValue;
        private double lastFocusSyncedMs;
        private string lastFocusSyncedStatus = "idle";
        private DateTime lastFocusTickUtc = DateTime.MinValue;

        public event Action<WidgetSnapshot> SnapshotUpdated;
        public event Action ExitRequested;
        public event Action StandbyHubRequested;

        public WidgetWindow(string hubUrl, string stickersDir)
        {
            this.hubUrl = hubUrl;
            this.stickersDir = stickersDir;

            Title = "Gemini 娘反重力挂件";
            WindowStyle = WindowStyle.None;
            AllowsTransparency = true;
            Background = Brushes.Transparent;
            ShowInTaskbar = false;
            ShowActivated = false;
            Topmost = true;
            ResizeMode = ResizeMode.NoResize;
            SizeToContent = SizeToContent.WidthAndHeight;
            WindowStartupLocation = WindowStartupLocation.Manual;
            UseLayoutRounding = true;
            SnapsToDevicePixels = true;
            TextOptions.SetTextFormattingMode(this, TextFormattingMode.Ideal);
            TextOptions.SetTextRenderingMode(this, TextRenderingMode.Grayscale);
            RenderOptions.SetBitmapScalingMode(this, BitmapScalingMode.HighQuality);

            BuildVisualTree();
            PlaceDefaultBottomRight();

            SourceInitialized += OnSourceInitialized;
            IsVisibleChanged += delegate { UpdateAnimTimerState(); UpdateTrackerInterval(); };
            Closed += OnWindowClosed;
            MouseWheel += OnWidgetMouseWheel;
            ContextMenu = BuildContextMenu();
            ContextMenu.Opened += delegate { isContextMenuOpen = true; SyncContextMenuChecks(); };
            ContextMenu.Closed += delegate
            {
                isContextMenuOpen = false;
                if (bubbleVisible && !bubbleHoverPaused && !typeTimer.IsEnabled && !bubbleHideTimer.IsEnabled && pendingBubbleHoldMs > 0)
                {
                    ScheduleBubbleHide(1800);
                }
            };

            animTimer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(16) };
            animTimer.Tick += OnAnimationTick;

            trackerTimer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(60) };
            trackerTimer.Tick += OnTrackerTick;
            trackerTimer.Start();

            typeTimer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(20) };
            typeTimer.Tick += OnTypewriterTick;

            bubbleHideTimer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(5200) };
            bubbleHideTimer.Tick += OnBubbleHideTick;

            // Poll every 2s so real Antigravity tool/work transitions appear nearly instantaneously
            pollTimer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(2) };
            pollTimer.Tick += delegate { PollAsync(false); };
            pollTimer.Start();

            LoadSticker("levitate");
            UpdateAnimTimerState();
            UpdateTrackerInterval();
            PollAsync(true);
        }

        private void OnWindowClosed(object sender, EventArgs e)
        {
            CompositionTarget.Rendering -= OnRigFrame;
            if (animTimer != null) animTimer.Stop();
            if (trackerTimer != null) trackerTimer.Stop();
            if (pollTimer != null) pollTimer.Stop();
            if (typeTimer != null) typeTimer.Stop();
            if (bubbleHideTimer != null) bubbleHideTimer.Stop();
        }

        private void UpdateAnimTimerState()
        {
            if (animTimer == null) return;
            bool needAnim = IsVisible && (spriteImage.Visibility == Visibility.Visible || particles.Count > 0);
            if (needAnim && !animTimer.IsEnabled) animTimer.Start();
            else if (!needAnim && animTimer.IsEnabled) animTimer.Stop();
        }

        private void UpdateTrackerInterval()
        {
            if (trackerTimer == null) return;
            int ms = !onlyInAntigravity ? 1000 : (IsVisible ? 55 : 220);
            var desired = TimeSpan.FromMilliseconds(ms);
            if (trackerTimer.Interval != desired) trackerTimer.Interval = desired;
        }

        public bool IsUsing25DRig
        {
            get { return currentSnap != null && currentSnap.Use25DRig && rig != null; }
        }

        private void OnSourceInitialized(object sender, EventArgs e)
        {
            var hwnd = new WindowInteropHelper(this).Handle;
            int exStyle = Win32Native.GetWindowLong(hwnd, Win32Native.GWL_EXSTYLE);
            Win32Native.SetWindowLong(hwnd, Win32Native.GWL_EXSTYLE, exStyle | Win32Native.WS_EX_TOOLWINDOW);
        }

        public void PlaceDefaultBottomRight()
        {
            anchorX = 0.96;
            anchorY = 0.95;
            if (onlyInAntigravity && lastAgyState.Found && lastAgyState.IsVisible)
            {
                SyncPositionToAntigravity(lastAgyState);
                return;
            }
            var wa = SystemParameters.WorkArea;
            Left = Math.Max(wa.Left + 12, wa.Right - 285);
            Top = Math.Max(wa.Top + 12, wa.Bottom - 360);
        }

        public bool IsOnlyInAntigravity
        {
            get { return onlyInAntigravity; }
        }

        public void SetOnlyInAntigravity(bool enabled, bool persist)
        {
            onlyInAntigravity = enabled;
            if (currentSnap != null) currentSnap.OnlyInAntigravity = enabled;
            if (!enabled)
            {
                hiddenByHostFocus = false;
                if (!userHidden && !IsVisible) Show();
            }
            else
            {
                UpdateAntigravityAttachment();
            }
            UpdateTrackerInterval();
            if (persist)
            {
                SaveSettingAsync("onlyInAntigravity", enabled);
                SetSpeechAnimated(enabled
                    ? "已设为仅在反重力窗口内显示，切到别的应用我会乖乖隐身～"
                    : "已切换为全局桌面悬浮，切去别的应用我也会陪着你～");
            }
        }

        private void BuildVisualTree()
        {
            var root = new StackPanel
            {
                Width = 278,
                Margin = new Thickness(12, 10, 12, 14),
                LayoutTransform = rootScale
            };

            // 1) Pure-White Cloud Thought-Bubble (hidden by default when expression is calm; pops up on expression changes / interactions and auto-fades out)
            var bubbleTg = new TransformGroup();
            bubbleTg.Children.Add(bubbleScale);
            bubbleTg.Children.Add(bubbleTranslate);
            bubbleStack = new StackPanel
            {
                HorizontalAlignment = HorizontalAlignment.Center,
                RenderTransformOrigin = new Point(0.5, 1.0),
                RenderTransform = bubbleTg,
                Opacity = 0,
                Visibility = Visibility.Hidden,
                IsHitTestVisible = false
            };

            var bubbleFillBrush = ThemeAndVisuals.CreateStarryBubbleBrush();
            var bubbleStrokeBrush = ThemeAndVisuals.GeminiBorderBrush;

            var bubbleHost = new Grid { Width = 274, MinHeight = 104 };
            // Put cloud paths in a 0x0 Canvas so path stroke bounds NEVER feed back into Grid layout measurement!
            var cloudLayer = new Canvas
            {
                Width = 0,
                Height = 0,
                HorizontalAlignment = HorizontalAlignment.Left,
                VerticalAlignment = VerticalAlignment.Top,
                ClipToBounds = false,
                IsHitTestVisible = false
            };
            bubbleShadowPath = new System.Windows.Shapes.Path
            {
                Fill = ThemeAndVisuals.BrushFromHex("#FF0A102E"),
                IsHitTestVisible = false,
                Effect = new DropShadowEffect
                {
                    BlurRadius = 18,
                    ShadowDepth = 4,
                    Opacity = 0.56,
                    Color = ThemeAndVisuals.ColorFromHex("#FF05081A")
                }
            };
            cloudLayer.Children.Add(bubbleShadowPath);

            bubbleFillPath = new System.Windows.Shapes.Path
            {
                Fill = bubbleFillBrush,
                Stroke = bubbleStrokeBrush,
                StrokeThickness = 1.4,
                StrokeLineJoin = PenLineJoin.Round,
                IsHitTestVisible = false
            };
            cloudLayer.Children.Add(bubbleFillPath);
            bubbleHost.Children.Add(cloudLayer);

            bubbleBorder = new Border
            {
                Background = Brushes.Transparent,
                Padding = new Thickness(34, 25, 34, 23),
                Width = 274,
                MinHeight = 104
            };

            var bInner = new StackPanel();
            var bHeader = new Grid { Margin = new Thickness(0, 0, 0, 5) };
            var leftPills = new StackPanel { Orientation = Orientation.Horizontal };

            var pPillBg = new Border
            {
                CornerRadius = new CornerRadius(9),
                Background = ThemeAndVisuals.BrushFromHex("#364285F4"),
                BorderBrush = ThemeAndVisuals.BrushFromHex("#4DA8C7FA"),
                BorderThickness = new Thickness(0.8),
                Padding = new Thickness(6.5, 1.5, 6.5, 1.5),
                Margin = new Thickness(0, 0, 5, 0)
            };
            lblPersonaPill = new TextBlock
            {
                Text = "✦ 元气哈基米",
                FontFamily = new FontFamily("Segoe UI, Microsoft YaHei UI"),
                FontSize = 9.5,
                FontWeight = FontWeights.SemiBold,
                Foreground = ThemeAndVisuals.BrushFromHex("#FFD8E8FF")
            };
            pPillBg.Child = lblPersonaPill;
            leftPills.Children.Add(pPillBg);

            var mPillBg = new Border
            {
                CornerRadius = new CornerRadius(9),
                Background = ThemeAndVisuals.BrushFromHex("#339B72CB"),
                BorderBrush = ThemeAndVisuals.BrushFromHex("#55D8B4FE"),
                BorderThickness = new Thickness(0.8),
                Padding = new Thickness(6.5, 1.5, 6.5, 1.5)
            };
            lblMoodBadge = new TextBlock
            {
                Text = "启动中",
                FontFamily = new FontFamily("Segoe UI, Microsoft YaHei UI"),
                FontSize = 9.5,
                FontWeight = FontWeights.SemiBold,
                Foreground = ThemeAndVisuals.BrushFromHex("#FFFDE68A")
            };
            mPillBg.Child = lblMoodBadge;
            leftPills.Children.Add(mPillBg);

            bHeader.Children.Add(leftPills);

            var btnNextLine = new TextBlock
            {
                Text = "❞",
                FontFamily = new FontFamily("Segoe UI Symbol, Segoe UI"),
                FontSize = 11.5,
                Foreground = ThemeAndVisuals.BrushFromHex("#FFB4C4EB"),
                Margin = new Thickness(6, 0, 0, 0),
                Cursor = Cursors.Hand,
                ToolTip = "换一句人设发言",
                VerticalAlignment = VerticalAlignment.Center,
                HorizontalAlignment = HorizontalAlignment.Right
            };
            btnNextLine.MouseEnter += delegate { btnNextLine.Foreground = ThemeAndVisuals.BrushFromHex("#FFFFFFFF"); };
            btnNextLine.MouseLeave += delegate { btnNextLine.Foreground = ThemeAndVisuals.BrushFromHex("#FFB4C4EB"); };
            btnNextLine.MouseLeftButtonDown += delegate(object s, MouseButtonEventArgs ev)
            {
                ev.Handled = true;
                SendInteractAsync("next_quote");
            };
            bHeader.Children.Add(btnNextLine);
            bInner.Children.Add(bHeader);

            lblSpeech = new TextBlock
            {
                Text = "正在唤醒 Gemini 娘…",
                FontFamily = new FontFamily("Segoe UI, Microsoft YaHei UI"),
                FontSize = 12,
                FontWeight = FontWeights.Medium,
                Foreground = ThemeAndVisuals.BrushFromHex("#FFF2F5FF"),
                TextWrapping = TextWrapping.Wrap,
                LineHeight = 18.5
            };
            bInner.Children.Add(lblSpeech);
            bubbleBorder.Child = bInner;
            bubbleBorder.SizeChanged += delegate
            {
                double cw = bubbleBorder.ActualWidth, ch = bubbleBorder.ActualHeight;
                if (cw < 60 || ch < 40) return;
                if (Math.Abs(cw - lastCloudW) < 0.5 && Math.Abs(ch - lastCloudH) < 0.5) return;
                lastCloudW = cw;
                lastCloudH = ch;
                var g = ThemeAndVisuals.CreateCloudGeometry(cw, ch);
                bubbleShadowPath.Data = g;
                bubbleFillPath.Data = g;
            };
            var initCloud = ThemeAndVisuals.CreateCloudGeometry(274, 108);
            lastCloudW = 274;
            lastCloudH = 108;
            bubbleShadowPath.Data = initCloud;
            bubbleFillPath.Data = initCloud;

            bubbleBorder.MouseEnter += OnBubbleMouseEnter;
            bubbleBorder.MouseLeave += OnBubbleMouseLeave;
            bubbleBorder.MouseLeftButtonDown += OnCapsuleMouseDown;
            bubbleBorder.MouseMove += OnDragMove;
            bubbleBorder.MouseLeftButtonUp += OnBubbleMouseUp;
            bubbleBorder.LostMouseCapture += OnLostCapture;
            bubbleHost.Children.Add(bubbleBorder);
            bubbleStack.Children.Add(bubbleHost);

            // Matching blue-purple starry round thought circles (● ○ ·) along a clean arc
            bubbleTail = new Canvas
            {
                Width = 274,
                Height = 36,
                HorizontalAlignment = HorizontalAlignment.Center,
                IsHitTestVisible = false,
                Margin = new Thickness(0, 2, 0, 0)
            };
            double[,] dotSpecs = new double[,]
            {
                { 149, 2, 12.5, 12.5 },
                { 138, 16, 8.2, 8.2 },
                { 133, 27, 4.8, 4.8 }
            };
            for (int i = 0; i < 3; i++)
            {
                double dx = dotSpecs[i, 0], dy = dotSpecs[i, 1], dw = dotSpecs[i, 2], dh = dotSpecs[i, 3];
                var dotWrap = new Grid { Width = dw, Height = dh };
                dotWrap.Children.Add(new Ellipse
                {
                    Width = dw + 1.6,
                    Height = dh + 1.6,
                    Fill = ThemeAndVisuals.BrushFromHex("#4805081A"),
                    Margin = new Thickness(0, 1.6, 0, 0),
                    IsHitTestVisible = false
                });
                var dotCircle = new Ellipse
                {
                    Width = dw,
                    Height = dh,
                    Fill = ThemeAndVisuals.StarryDotBrush,
                    Stroke = bubbleStrokeBrush,
                    StrokeThickness = i == 0 ? 1.3 : 1.1
                };
                bubbleDotEllipses.Add(dotCircle);
                dotWrap.Children.Add(dotCircle);
                Canvas.SetLeft(dotWrap, dx);
                Canvas.SetTop(dotWrap, dy);
                bubbleTail.Children.Add(dotWrap);
            }
            bubbleStack.Children.Add(bubbleTail);
            root.Children.Add(bubbleStack);

            // 2) Anti-Gravity Floating Gemini-chan Sprite Stage (no DropShadowEffect on Image so 320px art stays razor-sharp!)
            spriteHost = new Grid
            {
                Width = 172,
                Height = 148,
                HorizontalAlignment = HorizontalAlignment.Center,
                Background = Brushes.Transparent,
                Cursor = Cursors.Hand
            };

            auraEllipse = new Ellipse
            {
                Width = 126,
                Height = 126,
                HorizontalAlignment = HorizontalAlignment.Center,
                VerticalAlignment = VerticalAlignment.Center,
                IsHitTestVisible = false,
                Fill = new RadialGradientBrush(
                    ThemeAndVisuals.ColorFromHex("#55A78BFA"),
                    ThemeAndVisuals.ColorFromHex("#00A78BFA")
                )
            };
            spriteHost.Children.Add(auraEllipse);

            var tg = new TransformGroup();
            tg.Children.Add(spriteScale);
            tg.Children.Add(spriteRotate);
            tg.Children.Add(spriteTranslate);

            spriteImage = new Image
            {
                Width = 140,
                Height = 140,
                Stretch = Stretch.Uniform,
                HorizontalAlignment = HorizontalAlignment.Center,
                VerticalAlignment = VerticalAlignment.Center,
                RenderTransformOrigin = new Point(0.5, 0.62),
                RenderTransform = tg
            };
            RenderOptions.SetBitmapScalingMode(spriteImage, BitmapScalingMode.HighQuality);
            spriteHost.Children.Add(spriteImage);
            try
            {
                rig = new GeminiRig25DControl { Width = 148, Height = 148 };
                rig.IsVisibleChanged += OnRigVisibilityChanged;
                spriteHost.Children.Add(rig);
            }
            catch (Exception error) { DisableRig(error); }

            particleCanvas = new Canvas
            {
                Width = 172,
                Height = 148,
                IsHitTestVisible = false,
                ClipToBounds = false
            };
            spriteHost.Children.Add(particleCanvas);

            spriteHost.MouseLeftButtonDown += OnDragOrClickDown;
            spriteHost.MouseMove += OnDragMove;
            spriteHost.MouseLeftButtonUp += OnSpriteMouseUp;
            spriteHost.LostMouseCapture += OnLostCapture;
            root.Children.Add(spriteHost);

            // 3) Blue-Purple Starry Sky Gemini Quota Capsule
            // Deep indigo-violet cosmic starfield + translucent indigo glass tiles + Gemini spectrum bars
            var starryBrush = ThemeAndVisuals.CreateStarrySkyBrush();

            var capsuleHost = new Grid
            {
                Width = 248,
                Margin = new Thickness(0, -6, 0, 0)
            };
            capsuleShadowBorder = new Border
            {
                CornerRadius = new CornerRadius(18),
                Background = starryBrush,
                IsHitTestVisible = false,
                Effect = new DropShadowEffect { BlurRadius = 20, ShadowDepth = 5, Opacity = 0.62, Color = ThemeAndVisuals.ColorFromHex("#FF05081A") }
            };
            capsuleHost.Children.Add(capsuleShadowBorder);

            capsuleBorder = new Border
            {
                CornerRadius = new CornerRadius(18),
                Background = Brushes.Transparent,
                BorderBrush = ThemeAndVisuals.GeminiBorderBrush,
                BorderThickness = new Thickness(1.25),
                Padding = new Thickness(11, 10, 11, 10),
                Width = 248
            };
            var capsule = capsuleBorder;
            capsule.MouseLeftButtonDown += OnCapsuleMouseDown;
            capsule.MouseMove += OnDragMove;
            capsule.MouseLeftButtonUp += OnCapsuleMouseUp;
            capsule.LostMouseCapture += OnLostCapture;

            var capStack = new StackPanel();

            // Gemini Brand Header
            var topGrid = new Grid { Margin = new Thickness(1, 0, 1, 7) };
            topGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            topGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

            var titleStack = new StackPanel { Orientation = Orientation.Horizontal, VerticalAlignment = VerticalAlignment.Center };

            // Iconic Google Gemini 4-point curved vector sparkle
            var geminiSpark = new System.Windows.Shapes.Path
            {
                Data = Geometry.Parse("M 7,0 C 7,4.2 9.8,7 14,7 C 9.8,7 7,9.8 7,14 C 7,9.8 4.2,7 0,7 C 4.2,7 7,4.2 7,0 Z"),
                Fill = ThemeAndVisuals.GeminiSpectrumBrush,
                Width = 13.5,
                Height = 13.5,
                Stretch = Stretch.Uniform,
                VerticalAlignment = VerticalAlignment.Center,
                Margin = new Thickness(0, 0, 5.5, 0)
            };
            titleStack.Children.Add(geminiSpark);

            lblHeaderTitle = new TextBlock
            {
                Text = "Gemini",
                FontFamily = new FontFamily("Segoe UI, Microsoft YaHei UI"),
                FontSize = 11.5,
                FontWeight = FontWeights.Bold,
                Foreground = ThemeAndVisuals.GeminiTextBrush,
                VerticalAlignment = VerticalAlignment.Center,
                Margin = new Thickness(0, 0, 6, 0)
            };
            titleStack.Children.Add(lblHeaderTitle);

            statusBadge = new Border
            {
                CornerRadius = new CornerRadius(6),
                Background = ThemeAndVisuals.BrushFromHex("#244285F4"),
                BorderBrush = ThemeAndVisuals.BrushFromHex("#3A8AB4F8"),
                BorderThickness = new Thickness(0.8),
                Padding = new Thickness(5, 1, 5.5, 1.5),
                VerticalAlignment = VerticalAlignment.Center
            };
            var statusRow = new StackPanel { Orientation = Orientation.Horizontal, VerticalAlignment = VerticalAlignment.Center };
            liveDot = new Ellipse
            {
                Width = 5.5,
                Height = 5.5,
                Fill = ThemeAndVisuals.BrushFromHex("#FF8AB4F8"),
                Margin = new Thickness(0, 0, 4, 0),
                VerticalAlignment = VerticalAlignment.Center
            };
            statusRow.Children.Add(liveDot);
            lblStatusTag = new TextBlock
            {
                Text = "同步中",
                FontFamily = new FontFamily("Segoe UI, Microsoft YaHei UI"),
                FontSize = 8.5,
                FontWeight = FontWeights.SemiBold,
                Foreground = ThemeAndVisuals.BrushFromHex("#FFA8C7FA"),
                VerticalAlignment = VerticalAlignment.Center
            };
            statusRow.Children.Add(lblStatusTag);
            statusBadge.Child = statusRow;
            titleStack.Children.Add(statusBadge);

            focusBadge = new Border
            {
                CornerRadius = new CornerRadius(6),
                Background = ThemeAndVisuals.BrushFromHex("#30F43F5E"),
                BorderBrush = ThemeAndVisuals.BrushFromHex("#66FDA4AF"),
                BorderThickness = new Thickness(0.8),
                Padding = new Thickness(4.5, 1, 5, 1.5),
                Margin = new Thickness(4, 0, 0, 0),
                VerticalAlignment = VerticalAlignment.Center,
                Visibility = Visibility.Collapsed
            };
            lblFocusTag = new TextBlock
            {
                Text = "🍅 25:00",
                FontFamily = new FontFamily("Segoe UI, Microsoft YaHei UI, Segoe UI Emoji"),
                FontSize = 8.4,
                FontWeight = FontWeights.Bold,
                Foreground = ThemeAndVisuals.BrushFromHex("#FFFFE4E6"),
                VerticalAlignment = VerticalAlignment.Center
            };
            focusBadge.Child = lblFocusTag;
            titleStack.Children.Add(focusBadge);
            topGrid.Children.Add(titleStack);

            var ctrlStack = new StackPanel { Orientation = Orientation.Horizontal, VerticalAlignment = VerticalAlignment.Center };
            Grid.SetColumn(ctrlStack, 1);

            ctrlStack.Children.Add(CreateMiniIcon("⚄", "随机切换表情", delegate { TriggerRandomSticker(); }));
            ctrlStack.Children.Add(CreateMiniIcon("↻", "立刻刷新额度", delegate { PollAsync(true); }));
            btnToggleDetails = CreateMiniIcon("▾", "展开 / 收起更多详情", delegate { ToggleDetails(); });
            ctrlStack.Children.Add(btnToggleDetails);
            ctrlStack.Children.Add(CreateMiniIcon("✦", "打开 Gemini 娘完整控制台", delegate { OpenWebConsole(); }));
            topGrid.Children.Add(ctrlStack);
            capStack.Children.Add(topGrid);

            // Default Row 1: 5-Hour Rolling Quota (Material 3 surface-container tile)
            quotaTile5h = BuildPrimaryQuotaRow("⚡ 5小时额度", out lbl5hPct, out lbl5hReset, out bar5hFill, new Thickness(0, 0, 0, 6));
            capStack.Children.Add(quotaTile5h);

            // Default Row 2: Weekly Quota (Material 3 surface-container tile)
            quotaTileWeekly = BuildPrimaryQuotaRow("◷ 每周额度", out lblWeeklyPct, out lblWeeklyReset, out barWeeklyFill, new Thickness(0, 0, 0, 1));
            capStack.Children.Add(quotaTileWeekly);

            // Expandable Details Drawer
            detailsPanel = new StackPanel
            {
                Visibility = Visibility.Collapsed,
                Margin = new Thickness(0, 8, 0, 0)
            };

            detailsPanel.Children.Add(new Border
            {
                Height = 1,
                Background = ThemeAndVisuals.GeminiDividerBrush,
                Margin = new Thickness(4, 0, 4, 8)
            });

            bucketsContainer = new StackPanel();
            detailsPanel.Children.Add(bucketsContainer);

            // Quick Interaction Buttons (Material 3 Tonal Pills)
            var quickRow = new UniformGridCompat();
            quickRow.AddButton("♥ 摸头", delegate { TriggerPetInteraction(); });
            quickRow.AddButton("⚄ 换脸", delegate { TriggerRandomSticker(); });
            quickRow.AddButton("★ 投喂", delegate { TriggerFeedInteraction(); });
            quickRow.AddButton("◈ 人设", delegate { CyclePersonaAsync(); });
            detailsPanel.Children.Add(quickRow.Container);

            lblFooterMeta = new TextBlock
            {
                Text = "♥ Lv.1 初遇契约 · 反重力伴侣",
                FontFamily = new FontFamily("Segoe UI, Microsoft YaHei UI"),
                FontSize = 9,
                Foreground = ThemeAndVisuals.BrushFromHex("#FF9EAAD4"),
                Margin = new Thickness(2, 7, 2, 0),
                TextTrimming = TextTrimming.CharacterEllipsis
            };
            detailsPanel.Children.Add(lblFooterMeta);

            capStack.Children.Add(detailsPanel);
            capsule.Child = capStack;
            capsuleHost.Children.Add(capsule);
            root.Children.Add(capsuleHost);

            Content = root;
        }

        private Border BuildPrimaryQuotaRow(string title, out TextBlock lblPct, out TextBlock lblReset, out Border barFill, Thickness margin)
        {
            var tile = new Border
            {
                CornerRadius = new CornerRadius(11),
                Background = ThemeAndVisuals.BrushFromHex("#92101738"),
                BorderBrush = ThemeAndVisuals.BrushFromHex("#33A8C7FA"),
                BorderThickness = new Thickness(0.95),
                Padding = new Thickness(9, 6, 9, 7),
                Margin = margin
            };
            var box = new StackPanel();
            var header = new Grid { Margin = new Thickness(0, 0, 0, 4.5) };
            header.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            header.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            header.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

            var titleTb = new TextBlock
            {
                Text = title,
                FontFamily = new FontFamily("Segoe UI, Microsoft YaHei UI, Segoe UI Symbol"),
                FontSize = 10,
                FontWeight = FontWeights.SemiBold,
                Foreground = ThemeAndVisuals.BrushFromHex("#FFF0F4FF"),
                VerticalAlignment = VerticalAlignment.Bottom
            };
            header.Children.Add(titleTb);

            lblReset = new TextBlock
            {
                Text = "⏳ --",
                FontFamily = new FontFamily("Segoe UI, Microsoft YaHei UI, Segoe UI Symbol"),
                FontSize = 9,
                Foreground = ThemeAndVisuals.BrushFromHex("#FFB4C4EB"),
                HorizontalAlignment = HorizontalAlignment.Right,
                VerticalAlignment = VerticalAlignment.Bottom,
                Margin = new Thickness(6, 0, 7, 1)
            };
            Grid.SetColumn(lblReset, 1);
            header.Children.Add(lblReset);

            lblPct = new TextBlock
            {
                Text = "--%",
                FontFamily = new FontFamily("Segoe UI"),
                FontSize = 14.5,
                FontWeight = FontWeights.Bold,
                Foreground = ThemeAndVisuals.BrushFromHex("#FFF0F4FF"),
                VerticalAlignment = VerticalAlignment.Bottom
            };
            Grid.SetColumn(lblPct, 2);
            header.Children.Add(lblPct);
            box.Children.Add(header);

            var track = new Border
            {
                Height = 5.5,
                CornerRadius = new CornerRadius(2.75),
                Background = ThemeAndVisuals.BrushFromHex("#99242E5C")
            };
            barFill = new Border
            {
                Height = 5.5,
                Width = 0,
                HorizontalAlignment = HorizontalAlignment.Left,
                CornerRadius = new CornerRadius(2.75),
                Background = ThemeAndVisuals.QuotaBarBrush(90)
            };
            track.Child = barFill;
            box.Children.Add(track);
            tile.Child = box;
            return tile;
        }

        private class UniformGridCompat
        {
            public readonly Grid Container;
            private int count;
            public UniformGridCompat()
            {
                Container = new Grid { Margin = new Thickness(0, 3, 0, 0) };
            }
            public void AddButton(string text, Action onClick)
            {
                int col = count++;
                Container.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
                var b = new Border
                {
                    CornerRadius = new CornerRadius(10),
                    Background = ThemeAndVisuals.BrushFromHex("#9916204A"),
                    BorderBrush = ThemeAndVisuals.BrushFromHex("#44A8C7FA"),
                    BorderThickness = new Thickness(0.9),
                    Padding = new Thickness(2, 4.5, 2, 4.5),
                    Margin = new Thickness(col == 0 ? 0 : 4.5, 0, 0, 0),
                    Cursor = Cursors.Hand
                };
                var tb = new TextBlock
                {
                    Text = text,
                    FontFamily = new FontFamily("Segoe UI, Microsoft YaHei UI, Segoe UI Symbol"),
                    FontSize = 9.5,
                    FontWeight = FontWeights.SemiBold,
                    Foreground = ThemeAndVisuals.BrushFromHex("#FFF0F4FF"),
                    HorizontalAlignment = HorizontalAlignment.Center
                };
                b.Child = tb;
                b.MouseEnter += delegate
                {
                    b.Background = ThemeAndVisuals.BrushFromHex("#554285F4");
                    b.BorderBrush = ThemeAndVisuals.BrushFromHex("#99C5A5FF");
                };
                b.MouseLeave += delegate
                {
                    b.Background = ThemeAndVisuals.BrushFromHex("#9916204A");
                    b.BorderBrush = ThemeAndVisuals.BrushFromHex("#44A8C7FA");
                };
                b.MouseLeftButtonDown += delegate(object s, MouseButtonEventArgs e)
                {
                    e.Handled = true;
                    onClick();
                };
                Grid.SetColumn(b, col);
                Container.Children.Add(b);
            }
        }

        private TextBlock CreateMiniIcon(string symbol, string tooltip, Action onClick)
        {
            var tb = new TextBlock
            {
                Text = symbol,
                FontFamily = new FontFamily("Segoe UI Symbol, Segoe UI"),
                FontSize = 11.5,
                Foreground = ThemeAndVisuals.BrushFromHex("#FF9AA0A6"),
                Margin = new Thickness(7, 0, 0, 0),
                Cursor = Cursors.Hand,
                ToolTip = tooltip,
                VerticalAlignment = VerticalAlignment.Center
            };
            tb.MouseEnter += delegate { tb.Foreground = ThemeAndVisuals.BrushFromHex("#FFA8C7FA"); };
            tb.MouseLeave += delegate { tb.Foreground = ThemeAndVisuals.BrushFromHex("#FF9AA0A6"); };
            tb.MouseLeftButtonDown += delegate(object s, MouseButtonEventArgs e)
            {
                e.Handled = true;
                onClick();
            };
            return tb;
        }

        private void DisableRig(Exception error)
        {
            Program.LogError("GeminiRig25D", error);
            CompositionTarget.Rendering -= OnRigFrame;
            if (rig != null)
            {
                rig.IsVisibleChanged -= OnRigVisibilityChanged;
                spriteHost.Children.Remove(rig);
            }
            rig = null;
            spriteImage.Visibility = auraEllipse.Visibility = Visibility.Visible;
            if (rigMenu != null) rigMenu.IsChecked = rigMenu.IsEnabled = false;
        }

        public void ToggleRig()
        {
            if (rig == null) return;
            currentSnap.Use25DRig = !currentSnap.Use25DRig;
            LoadSticker(currentSnap.Sticker);
            SaveSettingAsync("use25DRig", currentSnap.Use25DRig);
        }

        private void LoadSticker(string stickerId)
        {
            bool enabled = currentSnap.Use25DRig && rig != null;
            if (rigMenu != null) rigMenu.IsChecked = enabled;
            if (rig != null) rig.Visibility = enabled ? Visibility.Visible : Visibility.Collapsed;
            spriteImage.Visibility = enabled ? Visibility.Collapsed : Visibility.Visible;
            if (enabled)
            {
                try
                {
                    rig.SetPose(stickerId, currentSnap.Motion, currentSnap.MoodCategory, currentSnap.MoodUpdatedAt);
                    UpdateAnimTimerState();
                    return;
                }
                catch (Exception error) { DisableRig(error); }
            }
            UpdateAnimTimerState();
            if (string.IsNullOrEmpty(stickerId)) stickerId = "roger";
            BitmapImage bmp;
            if (!stickerCache.TryGetValue(stickerId, out bmp))
            {
                string path = string.Equals(stickerId, "levitate", StringComparison.OrdinalIgnoreCase)
                    ? System.IO.Path.GetFullPath(System.IO.Path.Combine(stickersDir, "..", "levitate-portrait.png"))
                    : System.IO.Path.Combine(stickersDir, stickerId + ".png");
                if (!File.Exists(path))
                {
                    path = System.IO.Path.Combine(stickersDir, "roger.png");
                }
                if (File.Exists(path))
                {
                    try
                    {
                        bmp = new BitmapImage();
                        bmp.BeginInit();
                        bmp.CacheOption = BitmapCacheOption.OnLoad;
                        bmp.UriSource = new Uri(path, UriKind.Absolute);
                        bmp.EndInit();
                        bmp.Freeze();
                        stickerCache[stickerId] = bmp;
                    }
                    catch
                    {
                        bmp = null;
                    }
                }
            }
            if (bmp != null && !ReferenceEquals(spriteImage.Source, bmp))
            {
                spriteImage.Source = bmp;
            }
        }

        private void SpawnSparkles(string[] glyphs)
        {
            for (int i = 0; i < 6; i++)
            {
                string g = glyphs[i % glyphs.Length];
                var tb = new TextBlock
                {
                    Text = g,
                    FontSize = 13 + rng.Next(0, 6),
                    FontWeight = FontWeights.Bold,
                    Foreground = (i % 2 == 0)
                        ? ThemeAndVisuals.BrushFromHex("#FFFDE68A")
                        : ThemeAndVisuals.BrushFromHex("#FFF472B6")
                };
                double startX = 68 + rng.Next(-32, 32);
                double startY = 48 + rng.Next(-16, 16);
                Canvas.SetLeft(tb, startX);
                Canvas.SetTop(tb, startY);
                particleCanvas.Children.Add(tb);

                particles.Add(new SparkleParticle
                {
                    Visual = tb,
                    X = startX,
                    Y = startY,
                    Vx = (rng.NextDouble() - 0.5) * 1.9,
                    Vy = -1.2 - rng.NextDouble() * 1.5,
                    Age = 0,
                    Life = 34 + rng.Next(0, 18)
                });
            }
            UpdateAnimTimerState();
        }

        private void OnRigVisibilityChanged(object sender, DependencyPropertyChangedEventArgs e)
        {
            CompositionTarget.Rendering -= OnRigFrame;
            lastRigFrame = TimeSpan.Zero;
            if ((bool)e.NewValue) CompositionTarget.Rendering += OnRigFrame;
        }

        // Use the compositor clock for the rig. Keep attachment and fullscreen
        // checks on their original timer so they still run when the window hides.
        private void OnRigFrame(object sender, EventArgs e)
        {
            var now = ((RenderingEventArgs)e).RenderingTime;
            if (lastRigFrame == now || rig == null || !rig.IsVisible) return;
            double dt = lastRigFrame == TimeSpan.Zero ? 1.0 / 60 : (now - lastRigFrame).TotalSeconds;
            lastRigFrame = now;
            try
            {
                Win32Native.POINT screen;
                bool valid = Win32Native.GetCursorPos(out screen);
                Point local = valid ? rig.PointFromScreen(new Point(screen.X, screen.Y)) : new Point();
                double x = local.X * 2 / rig.Width - 1, y = local.Y * 2 / rig.Height - 1.05;
                bool overHead = valid && Math.Abs(x) < .63 && y > -.85 && y < .35;
                rig.Advance(dt, x, y, valid, overHead);
            }
            catch (Exception error)
            {
                DisableRig(error);
                LoadSticker(currentSnap.Sticker);
            }
        }

        private void OnAnimationTick(object sender, EventArgs e)
        {
            if (spriteImage.Visibility == Visibility.Visible)
            {
                animPhase += 0.055;

                // Spring squish recovery
                if (Math.Abs(squishOffset) > 0.002 || Math.Abs(squishVelocity) > 0.002)
                {
                    double force = -0.18 * squishOffset;
                    squishVelocity = (squishVelocity + force) * 0.78;
                    squishOffset += squishVelocity;
                }
                else
                {
                    squishOffset = 0;
                    squishVelocity = 0;
                }

                string motion = currentSnap != null ? currentSnap.Motion : "float";
                double ty = 0, tx = 0, rot = 0, sx = 1.0, sy = 1.0;

                if (motion == "hop")
                {
                    double bounce = Math.Abs(Math.Sin(animPhase * 1.9));
                    ty = -bounce * 11.5;
                    sx = 1.0 + (1.0 - bounce) * 0.045;
                    sy = 1.0 - (1.0 - bounce) * 0.045;
                    rot = Math.Sin(animPhase * 1.9) * 3.0;
                }
                else if (motion == "work")
                {
                    ty = Math.Sin(animPhase * 4.5) * 2.5;
                    rot = Math.Sin(animPhase * 4.5) * 1.8;
                }
                else if (motion == "shiver")
                {
                    tx = Math.Sin(animPhase * 8.5) * 2.8;
                    rot = Math.Sin(animPhase * 8.5) * 2.2;
                }
                else if (motion == "sleepy")
                {
                    ty = Math.Sin(animPhase * 0.55) * 3.0;
                    rot = Math.Sin(animPhase * 0.55) * 3.2;
                    sx = 1.0 + Math.Sin(animPhase * 0.55) * 0.015;
                    sy = 1.0 - Math.Sin(animPhase * 0.55) * 0.015;
                }
                else
                {
                    // Anti-gravity smooth float
                    ty = Math.Sin(animPhase * 0.95) * 5.8;
                    rot = Math.Sin(animPhase * 0.7) * 1.6;
                    sx = 1.0 + Math.Sin(animPhase * 0.95) * 0.012;
                    sy = 1.0 - Math.Sin(animPhase * 0.95) * 0.012;
                }

                spriteTranslate.X = tx;
                spriteTranslate.Y = ty;
                spriteRotate.Angle = rot;
                spriteScale.ScaleX = sx + squishOffset;
                spriteScale.ScaleY = sy - squishOffset;
            }

            // Update sparkle particles
            for (int i = particles.Count - 1; i >= 0; i--)
            {
                var p = particles[i];
                p.Age += 1;
                p.X += p.Vx;
                p.Y += p.Vy;
                p.Vy *= 0.97;
                double alpha = Math.Max(0, 1.0 - p.Age / p.Life);
                p.Visual.Opacity = alpha;
                Canvas.SetLeft(p.Visual, p.X);
                Canvas.SetTop(p.Visual, p.Y);
                if (p.Age >= p.Life)
                {
                    particleCanvas.Children.Remove(p.Visual);
                    particles.RemoveAt(i);
                }
            }

            if (particles.Count == 0 && spriteImage.Visibility != Visibility.Visible)
            {
                animTimer.Stop();
            }
        }

        private void OnTrackerTick(object sender, EventArgs e)
        {
            TickFocusBadgeClock();

            if (onlyInAntigravity)
            {
                UpdateAntigravityAttachment();
                UpdateTrackerInterval();
                return;
            }

            if (hiddenByHostFocus && !userHidden)
            {
                hiddenByHostFocus = false;
                if (!IsVisible) Show();
            }

            // Periodic fullscreen auto-hide check (~once per second) — only relevant in global desktop mode
            if (!userHidden && !isDragging && currentSnap != null && currentSnap.AutoHideFullscreen)
            {
                var hwnd = new WindowInteropHelper(this).Handle;
                bool fs = hwnd != IntPtr.Zero && Win32Native.IsOtherAppFullscreen(hwnd);
                if (fs && !hiddenForFullscreen)
                {
                    hiddenForFullscreen = true;
                    Hide();
                }
                else if (!fs && hiddenForFullscreen)
                {
                    hiddenForFullscreen = false;
                    Show();
                }
            }
        }

        private void GetCurrentDpi(out double dpiX, out double dpiY)
        {
            dpiX = 1.0;
            dpiY = 1.0;
            try
            {
                var ps = PresentationSource.FromVisual(this);
                if (ps != null && ps.CompositionTarget != null)
                {
                    dpiX = ps.CompositionTarget.TransformToDevice.M11;
                    dpiY = ps.CompositionTarget.TransformToDevice.M22;
                }
            }
            catch { }
            if (dpiX <= 0.1) dpiX = 1.0;
            if (dpiY <= 0.1) dpiY = 1.0;
        }

        private void SyncPositionToAntigravity(AntigravityWindowState agy)
        {
            double dpiX, dpiY;
            GetCurrentDpi(out dpiX, out dpiY);
            double agyLeft = agy.LeftPx / dpiX;
            double agyTop = agy.TopPx / dpiY;
            double agyW = agy.WidthPx / dpiX;
            double agyH = agy.HeightPx / dpiY;

            double w = ActualWidth > 40 ? ActualWidth : 284;
            double h = ActualHeight > 40 ? ActualHeight : 365;
            double pad = 12;
            double topBar = 36;

            double minX = agyLeft + pad;
            double maxX = Math.Max(minX, agyLeft + agyW - w - pad);
            double minY = agyTop + topBar;
            double maxY = Math.Max(minY, agyTop + agyH - h - pad);

            double targetLeft = minX + (maxX - minX) * Math.Max(0.0, Math.Min(1.0, anchorX));
            double targetTop = minY + (maxY - minY) * Math.Max(0.0, Math.Min(1.0, anchorY));

            if (Math.Abs(Left - targetLeft) > 0.6) Left = targetLeft;
            if (Math.Abs(Top - targetTop) > 0.6) Top = targetTop;
        }

        private void UpdateAntigravityAttachment()
        {
            var selfHwnd = new WindowInteropHelper(this).Handle;
            var agy = agyTracker.Poll(selfHwnd);
            lastAgyState = agy;

            if (!onlyInAntigravity)
            {
                if (hiddenByHostFocus && !userHidden)
                {
                    hiddenByHostFocus = false;
                    if (!IsVisible) Show();
                }
                return;
            }

            bool shouldShow = !userHidden
                && agy.Found
                && agy.IsVisible
                && (agy.IsHostOrWidgetForeground || isDragging || isContextMenuOpen);

            if (!shouldShow)
            {
                if (IsVisible)
                {
                    hiddenByHostFocus = true;
                    Hide();
                }
                return;
            }

            if (!isDragging)
            {
                SyncPositionToAntigravity(agy);
            }
            if (!IsVisible)
            {
                hiddenByHostFocus = false;
                Topmost = true;
                Show();
            }
        }

        private void OnTypewriterTick(object sender, EventArgs e)
        {
            typedChars += 2;
            if (rig != null && rig.IsVisible && bubbleVisible && currentSnap.ShowBubble && fullSpeechText.Length > 0)
            {
                bool pause = false;
                for (int i = typedChars - 2; i < Math.Min(typedChars, fullSpeechText.Length); i++)
                    pause |= char.IsWhiteSpace(fullSpeechText[i]) || char.IsPunctuation(fullSpeechText[i]);
                rig.Speak(pause);
            }
            if (typedChars >= fullSpeechText.Length)
            {
                lblSpeech.Text = fullSpeechText;
                typeTimer.Stop();
                if (bubbleVisible && !bubbleHoverPaused && !isContextMenuOpen)
                {
                    ScheduleBubbleHide(pendingBubbleHoldMs);
                }
            }
            else
            {
                lblSpeech.Text = fullSpeechText.Substring(0, typedChars);
            }
        }

        private void OnBubbleHideTick(object sender, EventArgs e)
        {
            bubbleHideTimer.Stop();
            if (!bubbleVisible || bubbleHoverPaused || isContextMenuOpen) return;
            HideBubbleAnimated();
        }

        private void OnBubbleMouseEnter(object sender, MouseEventArgs e)
        {
            bubbleHoverPaused = true;
            if (bubbleHideTimer != null) bubbleHideTimer.Stop();
            if (bubbleStack.Visibility == Visibility.Visible && bubbleStack.Opacity > 0.05)
            {
                bubbleShowGeneration++;
                bubbleVisible = true;
                bubbleStack.IsHitTestVisible = true;
                bubbleStack.BeginAnimation(UIElement.OpacityProperty,
                    new DoubleAnimation(1.0, TimeSpan.FromMilliseconds(140)));
                bubbleTranslate.BeginAnimation(TranslateTransform.YProperty,
                    new DoubleAnimation(0.0, TimeSpan.FromMilliseconds(140)));
            }
        }

        private void OnBubbleMouseLeave(object sender, MouseEventArgs e)
        {
            bubbleHoverPaused = false;
            if (bubbleVisible && !typeTimer.IsEnabled && !isContextMenuOpen && pendingBubbleHoldMs > 0)
            {
                ScheduleBubbleHide(1800);
            }
        }

        private static int ComputeBubbleHoldMs(string text, string moodCategory, int bubbleHoldSec)
        {
            if (bubbleHoldSec <= 0) return 0;
            int baseMs = Math.Max(1500, Math.Min(15000, bubbleHoldSec * 1000));
            int len = string.IsNullOrEmpty(text) ? 0 : text.Length;
            int extraForLen = Math.Min(4500, Math.Max(0, len - 14) * 95);
            int ms = Math.Min(19500, baseMs + extraForLen);
            if (!string.IsNullOrEmpty(moodCategory))
            {
                switch (moodCategory)
                {
                    case "quota_critical":
                    case "quota_exhausted":
                    case "quota_reset":
                    case "agent_error":
                    case "agent_error_streak":
                    case "affection_levelup":
                    case "reconnected":
                        ms = Math.Min(21000, ms + 1800);
                        break;
                }
            }
            return ms;
        }

        private static bool IsInteractiveOrAlertCategory(string category)
        {
            if (string.IsNullOrEmpty(category)) return false;
            if (category.StartsWith("interact_", StringComparison.OrdinalIgnoreCase)) return true;
            switch (category)
            {
                case "custom":
                case "affection_levelup":
                case "quota_drop":
                case "quota_reset":
                case "quota_low":
                case "quota_critical":
                case "quota_exhausted":
                case "agent_error":
                case "agent_error_streak":
                case "agent_done":
                case "agent_fix_victory":
                case "agent_long_done":
                case "agent_waiting":
                case "idle_care":
                case "reconnected":
                    return true;
                default:
                    return false;
            }
        }

        private void ScheduleBubbleHide(int delayMs)
        {
            if (bubbleHideTimer == null) return;
            bubbleHideTimer.Stop();
            if (!bubbleVisible || bubbleHoverPaused || delayMs <= 0) return;
            bubbleHideTimer.Interval = TimeSpan.FromMilliseconds(Math.Max(800, delayMs));
            bubbleHideTimer.Start();
        }

        private void ShowBubbleAnimated(string text, string moodCategory, bool forceReplay)
        {
            if (string.IsNullOrEmpty(text)) return;
            if (currentSnap != null && !currentSnap.ShowBubble) return;

            if (bubbleHideTimer != null) bubbleHideTimer.Stop();
            bubbleShowGeneration++;
            int holdSec = currentSnap != null ? currentSnap.BubbleHoldSec : 5;
            pendingBubbleHoldMs = ComputeBubbleHoldMs(text, moodCategory, holdSec);

            bool wasHidden = !bubbleVisible || bubbleStack.Visibility != Visibility.Visible || bubbleStack.Opacity < 0.85;
            bubbleVisible = true;
            bubbleStack.Visibility = Visibility.Visible;
            bubbleStack.IsHitTestVisible = true;

            var easeOut = new CubicEase { EasingMode = EasingMode.EaseOut };
            if (wasHidden)
            {
                bubbleStack.BeginAnimation(UIElement.OpacityProperty,
                    new DoubleAnimation(bubbleStack.Opacity, 1.0, TimeSpan.FromMilliseconds(220)) { EasingFunction = easeOut });
                bubbleTranslate.BeginAnimation(TranslateTransform.YProperty,
                    new DoubleAnimation(10.0, 0.0, TimeSpan.FromMilliseconds(240)) { EasingFunction = easeOut });
                bubbleScale.BeginAnimation(ScaleTransform.ScaleXProperty,
                    new DoubleAnimation(0.93, 1.0, TimeSpan.FromMilliseconds(240)) { EasingFunction = easeOut });
                bubbleScale.BeginAnimation(ScaleTransform.ScaleYProperty,
                    new DoubleAnimation(0.93, 1.0, TimeSpan.FromMilliseconds(240)) { EasingFunction = easeOut });
            }
            else
            {
                bubbleStack.BeginAnimation(UIElement.OpacityProperty,
                    new DoubleAnimation(1.0, TimeSpan.FromMilliseconds(120)));
                bubbleTranslate.BeginAnimation(TranslateTransform.YProperty,
                    new DoubleAnimation(0.0, TimeSpan.FromMilliseconds(120)));
                bubbleScale.BeginAnimation(ScaleTransform.ScaleXProperty,
                    new DoubleAnimation(0.97, 1.0, TimeSpan.FromMilliseconds(140)) { EasingFunction = easeOut });
                bubbleScale.BeginAnimation(ScaleTransform.ScaleYProperty,
                    new DoubleAnimation(0.97, 1.0, TimeSpan.FromMilliseconds(140)) { EasingFunction = easeOut });
            }

            if (forceReplay || text != fullSpeechText || lblSpeech.Text != text)
            {
                fullSpeechText = text;
                typedChars = 0;
                lblSpeech.Text = "";
                typeTimer.Start();
            }
            else if (!typeTimer.IsEnabled && !bubbleHoverPaused && !isContextMenuOpen)
            {
                ScheduleBubbleHide(pendingBubbleHoldMs);
            }
        }

        private void HideBubbleAnimated()
        {
            if (!bubbleVisible && bubbleStack.Visibility != Visibility.Visible) return;
            if (bubbleHideTimer != null) bubbleHideTimer.Stop();
            if (typeTimer != null) typeTimer.Stop();

            int gen = ++bubbleShowGeneration;
            bubbleVisible = false;
            bubbleStack.IsHitTestVisible = false;

            var easeIn = new QuadraticEase { EasingMode = EasingMode.EaseIn };
            var fadeOut = new DoubleAnimation(bubbleStack.Opacity, 0.0, TimeSpan.FromMilliseconds(320)) { EasingFunction = easeIn };
            fadeOut.Completed += delegate
            {
                if (bubbleShowGeneration != gen) return;
                bubbleStack.BeginAnimation(UIElement.OpacityProperty, null);
                bubbleStack.Opacity = 0;
                bubbleTranslate.BeginAnimation(TranslateTransform.YProperty, null);
                bubbleTranslate.Y = 0;
                bubbleScale.BeginAnimation(ScaleTransform.ScaleXProperty, null);
                bubbleScale.BeginAnimation(ScaleTransform.ScaleYProperty, null);
                bubbleScale.ScaleX = 1.0;
                bubbleScale.ScaleY = 1.0;
                if (currentSnap == null || currentSnap.ShowBubble)
                {
                    bubbleStack.Visibility = Visibility.Hidden;
                }
            };
            bubbleStack.BeginAnimation(UIElement.OpacityProperty, fadeOut);
            bubbleTranslate.BeginAnimation(TranslateTransform.YProperty,
                new DoubleAnimation(0.0, -5.0, TimeSpan.FromMilliseconds(320)) { EasingFunction = easeIn });
        }

        private void HideBubbleImmediate(bool collapse)
        {
            if (bubbleHideTimer != null) bubbleHideTimer.Stop();
            if (typeTimer != null) typeTimer.Stop();
            bubbleShowGeneration++;
            bubbleVisible = false;
            bubbleHoverPaused = false;
            bubbleStack.BeginAnimation(UIElement.OpacityProperty, null);
            bubbleStack.Opacity = 0;
            bubbleTranslate.BeginAnimation(TranslateTransform.YProperty, null);
            bubbleTranslate.Y = 0;
            bubbleScale.BeginAnimation(ScaleTransform.ScaleXProperty, null);
            bubbleScale.BeginAnimation(ScaleTransform.ScaleYProperty, null);
            bubbleScale.ScaleX = 1.0;
            bubbleScale.ScaleY = 1.0;
            bubbleStack.IsHitTestVisible = false;
            bubbleStack.Visibility = collapse ? Visibility.Collapsed : Visibility.Hidden;
        }

        private void SetSpeechAnimated(string text)
        {
            if (string.IsNullOrEmpty(text)) return;
            ShowBubbleAnimated(text, currentSnap != null ? currentSnap.MoodCategory : "", true);
        }

        public void PollAsync(bool refresh)
        {
            if (fetchInFlight && !refresh) return;
            fetchInFlight = true;
            ThreadPool.QueueUserWorkItem(delegate
            {
                try
                {
                    var snap = HubClient.FetchState(hubUrl, refresh);
                    if (snap != null)
                    {
                        consecutivePollMisses = 0;
                        standbyRecoveryAttempted = false;
                        Dispatcher.BeginInvoke(new Action(delegate { ApplySnapshot(snap); }));
                    }
                    else
                    {
                        consecutivePollMisses++;
                        if (consecutivePollMisses == 2)
                        {
                            Dispatcher.BeginInvoke(new Action(delegate { ShowReconnectingState(); }));
                        }
                        if (consecutivePollMisses >= 4 && !standbyRecoveryAttempted)
                        {
                            standbyRecoveryAttempted = true;
                            if (StandbyHubRequested != null) StandbyHubRequested();
                        }
                    }
                }
                catch { }
                finally
                {
                    fetchInFlight = false;
                }
            });
        }

        private void ShowReconnectingState()
        {
            liveDot.Fill = ThemeAndVisuals.BrushFromHex("#FFFDD663");
            lblStatusTag.Text = "重连中";
            lblStatusTag.Foreground = ThemeAndVisuals.BrushFromHex("#FFFDD663");
            statusBadge.Background = ThemeAndVisuals.BrushFromHex("#22FBBC04");
            statusBadge.BorderBrush = ThemeAndVisuals.BrushFromHex("#44FDD663");
            lblMoodBadge.Text = "等待重连";
            LoadSticker("queue");
            SetSpeechAnimated("反重力正在重启或更新，我在桌面等你回来，马上自动重连～");
            lblFooterMeta.Text = "✦ 正在等待反重力重连...";
        }

        public void WakeAndFocus()
        {
            userHidden = false;
            hiddenForFullscreen = false;
            if (!IsVisible) Show();
            Activate();
            SpawnSparkles(new[] { "✦", "✧", "♥" });
            PollAsync(true);
        }

        public void TriggerPetInteraction()
        {
            squishOffset = 0.16;
            squishVelocity = 0.04;
            SpawnSparkles(new[] { "♥", "✦", "✧" });
            SendInteractAsync("pet");
        }

        public void TriggerFeedInteraction()
        {
            squishOffset = 0.14;
            SpawnSparkles(new[] { "★", "✦", "♥" });
            SendInteractAsync("feed");
        }

        public void TriggerWishInteraction()
        {
            squishOffset = 0.12;
            SpawnSparkles(new[] { "★", "✦", "✧" });
            SendInteractAsync("wish");
        }

        public void TriggerRandomSticker()
        {
            squishOffset = 0.14;
            SpawnSparkles(new[] { "✧", "✦", "♪" });
            SendInteractAsync("random_sticker");
        }

        public void SendInteractAsync(string action)
        {
            pendingBubbleAfterLocalAction = true;
            if (rig != null && rig.IsVisible) rig.Interact(action);
            ThreadPool.QueueUserWorkItem(delegate
            {
                try
                {
                    var payload = new Dictionary<string, object> { { "action", action } };
                    var snap = HubClient.PostJsonAndFetchState(hubUrl, "/api/interact", payload);
                    if (snap != null)
                    {
                        Dispatcher.BeginInvoke(new Action(delegate { ApplySnapshot(snap); }));
                    }
                }
                catch { }
            });
        }

        public void SetPersonaAsync(string personaId)
        {
            pendingBubbleAfterLocalAction = true;
            SpawnSparkles(new[] { "✦", "✧", "♥" });
            ThreadPool.QueueUserWorkItem(delegate
            {
                try
                {
                    var payload = new Dictionary<string, object> { { "personaId", personaId } };
                    var snap = HubClient.PostJsonAndFetchState(hubUrl, "/api/config", payload);
                    if (snap != null)
                    {
                        Dispatcher.BeginInvoke(new Action(delegate { ApplySnapshot(snap); }));
                    }
                }
                catch { }
            });
        }

        private void CyclePersonaAsync()
        {
            string[] order = { "energetic", "tsundere", "gentle", "worker" };
            int idx = Array.IndexOf(order, currentSnap != null ? currentSnap.PersonaId : "energetic");
            string next = order[(idx + 1) % order.Length];
            SetPersonaAsync(next);
        }

        public void SetDemoAsync(bool enabled, string preset)
        {
            pendingBubbleAfterLocalAction = true;
            ThreadPool.QueueUserWorkItem(delegate
            {
                try
                {
                    var payload = new Dictionary<string, object> { { "enabled", enabled }, { "preset", preset } };
                    var snap = HubClient.PostJsonAndFetchState(hubUrl, "/api/demo", payload);
                    if (snap != null)
                    {
                        Dispatcher.BeginInvoke(new Action(delegate { ApplySnapshot(snap); }));
                    }
                }
                catch { }
            });
        }

        public void SaveSettingAsync(string key, object value)
        {
            ThreadPool.QueueUserWorkItem(delegate
            {
                try
                {
                    HubClient.PostFireAndForget(hubUrl, "/api/config", new Dictionary<string, object> { { key, value } });
                }
                catch { }
            });
        }

        private void ApplySnapshot(WidgetSnapshot snap)
        {
            bool firstApply = !hasAppliedInitialSettings;
            bool promotedToSidecar = (lastHubRole == "standalone" && snap.HubRole == "sidecar");
            lastHubRole = snap.HubRole;
            currentSnap = snap;

            if (promotedToSidecar)
            {
                SpawnSparkles(new[] { "✦", "✧", "♥" });
            }

            int clampedPollSec = Math.Max(1, Math.Min(15, snap.WidgetPollSec));
            double clampedScale = Math.Max(0.65, Math.Min(1.8, snap.Scale));
            double clampedOpacity = Math.Max(0.45, Math.Min(1.0, snap.Opacity));

            if (firstApply && !isDragging)
            {
                hasAppliedInitialSettings = true;
                onlyInAntigravity = snap.OnlyInAntigravity;
                anchorX = Math.Max(0.0, Math.Min(1.0, snap.AnchorX));
                anchorY = Math.Max(0.0, Math.Min(1.0, snap.AnchorY));
                SetScale(clampedScale, false);
                Topmost = snap.Topmost;
                Opacity = clampedOpacity;
                pollTimer.Interval = TimeSpan.FromSeconds(clampedPollSec);
                lastServerScale = clampedScale;
                lastServerOpacity = clampedOpacity;
                lastServerTopmost = snap.Topmost;
                lastServerWidgetPollSec = clampedPollSec;
                lastServerBubbleHoldSec = snap.BubbleHoldSec;
                lastServerPositionSeq = snap.PositionSeq;
                if (!string.IsNullOrEmpty(snap.ThemeId))
                {
                    lastServerThemeId = snap.ThemeId;
                    ApplyThemePalette(snap.ThemeId);
                }
                if (onlyInAntigravity)
                {
                    UpdateAntigravityAttachment();
                }
                else if (snap.SavedLeft.HasValue && snap.SavedTop.HasValue)
                {
                    var clamped = ClampToVisibleBounds(snap.SavedLeft.Value, snap.SavedTop.Value);
                    Left = clamped.X;
                    Top = clamped.Y;
                }
            }
            else if (!isDragging)
            {
                // Live-sync settings changed from the Antigravity Sidecar Settings panel
                if (onlyInAntigravity != snap.OnlyInAntigravity)
                {
                    SetOnlyInAntigravity(snap.OnlyInAntigravity, false);
                }
                if (Math.Abs(clampedScale - lastServerScale) > 0.005)
                {
                    lastServerScale = clampedScale;
                    SetScale(clampedScale, false);
                    Dispatcher.BeginInvoke(DispatcherPriority.Loaded, new Action(EnsureWithinBounds));
                }
                if (Math.Abs(clampedOpacity - lastServerOpacity) > 0.005)
                {
                    lastServerOpacity = clampedOpacity;
                    Opacity = clampedOpacity;
                }
                if (snap.Topmost != lastServerTopmost)
                {
                    lastServerTopmost = snap.Topmost;
                    Topmost = snap.Topmost;
                }
                if (clampedPollSec != lastServerWidgetPollSec)
                {
                    lastServerWidgetPollSec = clampedPollSec;
                    pollTimer.Interval = TimeSpan.FromSeconds(clampedPollSec);
                }
                if (!snap.AutoHideFullscreen && hiddenForFullscreen)
                {
                    hiddenForFullscreen = false;
                    if (!userHidden && !hiddenByHostFocus && !IsVisible) Show();
                }
                if (lastServerPositionSeq >= 0 && snap.PositionSeq > lastServerPositionSeq)
                {
                    lastServerPositionSeq = snap.PositionSeq;
                    PlaceDefaultBottomRight();
                }
                if (!string.IsNullOrEmpty(snap.ThemeId) && !string.Equals(snap.ThemeId, lastServerThemeId, StringComparison.OrdinalIgnoreCase))
                {
                    lastServerThemeId = snap.ThemeId;
                    ApplyThemePalette(snap.ThemeId);
                }
                if (snap.BubbleHoldSec != lastServerBubbleHoldSec)
                {
                    lastServerBubbleHoldSec = snap.BubbleHoldSec;
                    pendingBubbleHoldMs = ComputeBubbleHoldMs(fullSpeechText, snap.MoodCategory, snap.BubbleHoldSec);
                    if (bubbleVisible && !typeTimer.IsEnabled && !bubbleHoverPaused && !isContextMenuOpen)
                    {
                        if (pendingBubbleHoldMs <= 0)
                        {
                            if (bubbleHideTimer != null) bubbleHideTimer.Stop();
                        }
                        else
                        {
                            ScheduleBubbleHide(pendingBubbleHoldMs);
                        }
                    }
                }
            }

            // Bubble visibility & auto-hide behavior:
            // Stays hidden during calm/unchanged expressions; pops up on expression transitions or user interactions and auto-fades out.
            string nextSticker = snap.Sticker ?? "";
            string nextSpeech = snap.SpeechText ?? "";

            if (!snap.ShowBubble)
            {
                HideBubbleImmediate(true);
                lblPersonaPill.Text = "✦ " + snap.PersonaName;
                lblMoodBadge.Text = snap.MoodBadge;
                hasBaselineSnapshot = true;
                lastSeenSticker = nextSticker;
                lastSeenSpeech = nextSpeech;
                if (snap.MoodUpdatedAt > lastSeenMoodUpdatedAt) lastSeenMoodUpdatedAt = snap.MoodUpdatedAt;
                pendingBubbleAfterLocalAction = false;
            }
            else
            {
                if (bubbleStack.Visibility == Visibility.Collapsed)
                {
                    HideBubbleImmediate(false);
                }

                if (!hasBaselineSnapshot)
                {
                    hasBaselineSnapshot = true;
                    lastSeenSticker = nextSticker;
                    lastSeenSpeech = nextSpeech;
                    lastSeenMoodUpdatedAt = snap.MoodUpdatedAt;
                    lblPersonaPill.Text = "✦ " + snap.PersonaName;
                    lblMoodBadge.Text = snap.MoodBadge;
                    if (pendingBubbleAfterLocalAction)
                    {
                        pendingBubbleAfterLocalAction = false;
                        ShowBubbleAnimated(nextSpeech, snap.MoodCategory, true);
                    }
                    else
                    {
                        fullSpeechText = nextSpeech;
                        lblSpeech.Text = nextSpeech;
                        HideBubbleImmediate(false);
                    }
                }
                else
                {
                    bool stickerChanged = !string.Equals(nextSticker, lastSeenSticker, StringComparison.OrdinalIgnoreCase);
                    bool isNewerMood = snap.MoodUpdatedAt > lastSeenMoodUpdatedAt;
                    bool speechChanged = !string.Equals(nextSpeech, lastSeenSpeech, StringComparison.Ordinal);

                    bool shouldShow = false;
                    if (pendingBubbleAfterLocalAction && (stickerChanged || isNewerMood || speechChanged))
                    {
                        shouldShow = true;
                    }
                    else if (!snap.MoodSilent && (stickerChanged || (isNewerMood && speechChanged && IsInteractiveOrAlertCategory(snap.MoodCategory))))
                    {
                        shouldShow = true;
                    }

                    lastSeenSticker = nextSticker;
                    lastSeenSpeech = nextSpeech;
                    if (snap.MoodUpdatedAt > lastSeenMoodUpdatedAt) lastSeenMoodUpdatedAt = snap.MoodUpdatedAt;
                    if (stickerChanged || isNewerMood || speechChanged) pendingBubbleAfterLocalAction = false;

                    if (shouldShow)
                    {
                        lblPersonaPill.Text = "✦ " + snap.PersonaName;
                        lblMoodBadge.Text = snap.MoodBadge;
                        ShowBubbleAnimated(nextSpeech, snap.MoodCategory, stickerChanged || isNewerMood);
                    }
                    else if (!bubbleVisible)
                    {
                        lblPersonaPill.Text = "✦ " + snap.PersonaName;
                        lblMoodBadge.Text = snap.MoodBadge;
                        fullSpeechText = nextSpeech;
                    }
                }
            }

            // Sticker
            LoadSticker(snap.Sticker);

            // Live status pill (Material 3 tonal badge)
            if (snap.Live)
            {
                liveDot.Fill = ThemeAndVisuals.BrushFromHex("#FF81C995");
                lblStatusTag.Text = "实时";
                lblStatusTag.Foreground = ThemeAndVisuals.BrushFromHex("#FFA8C7FA");
                statusBadge.Background = ThemeAndVisuals.BrushFromHex("#244285F4");
                statusBadge.BorderBrush = ThemeAndVisuals.BrushFromHex("#3A8AB4F8");
            }
            else if (snap.DemoMode)
            {
                liveDot.Fill = ThemeAndVisuals.BrushFromHex("#FFC5A5FF");
                lblStatusTag.Text = "预览";
                lblStatusTag.Foreground = ThemeAndVisuals.BrushFromHex("#FFD7C4FF");
                statusBadge.Background = ThemeAndVisuals.BrushFromHex("#269B72CB");
                statusBadge.BorderBrush = ThemeAndVisuals.BrushFromHex("#44C5A5FF");
            }
            else if (snap.Mode == "cached")
            {
                liveDot.Fill = ThemeAndVisuals.BrushFromHex("#FFFDD663");
                lblStatusTag.Text = "缓存";
                lblStatusTag.Foreground = ThemeAndVisuals.BrushFromHex("#FFFDD663");
                statusBadge.Background = ThemeAndVisuals.BrushFromHex("#22FBBC04");
                statusBadge.BorderBrush = ThemeAndVisuals.BrushFromHex("#44FDD663");
            }
            else
            {
                liveDot.Fill = ThemeAndVisuals.BrushFromHex("#FF9AA0A6");
                lblStatusTag.Text = "离线";
                lblStatusTag.Foreground = ThemeAndVisuals.BrushFromHex("#FFC4C7C5");
                statusBadge.Background = ThemeAndVisuals.BrushFromHex("#229AA0A6");
                statusBadge.BorderBrush = ThemeAndVisuals.BrushFromHex("#339AA0A6");
            }

            // Default Dual Quota Display: 5-Hour Rolling + Weekly Quota
            QuotaBucketInfo b5h = snap.Gemini5h;
            QuotaBucketInfo bWeek = snap.GeminiWeekly;
            if (b5h == null)
            {
                foreach (var b in snap.AllBuckets)
                {
                    if (b.Name.IndexOf("5小时", StringComparison.OrdinalIgnoreCase) >= 0 || b.Name.IndexOf("Five Hour", StringComparison.OrdinalIgnoreCase) >= 0)
                    {
                        b5h = b;
                        break;
                    }
                }
            }
            if (bWeek == null)
            {
                foreach (var b in snap.AllBuckets)
                {
                    if (b.Name.IndexOf("每周", StringComparison.OrdinalIgnoreCase) >= 0 || b.Name.IndexOf("Weekly", StringComparison.OrdinalIgnoreCase) >= 0)
                    {
                        bWeek = b;
                        break;
                    }
                }
            }
            if (b5h == null) b5h = snap.Primary;
            if (bWeek == null) bWeek = snap.Secondary != null ? snap.Secondary : snap.Primary;

            ApplyQuotaBar(b5h, lbl5hPct, lbl5hReset, bar5hFill, 204.0);
            ApplyQuotaBar(bWeek, lblWeeklyPct, lblWeeklyReset, barWeeklyFill, 204.0);

            double pct = snap.Primary != null ? snap.Primary.RemainingPercent : (b5h != null ? b5h.RemainingPercent : 100);
            lblHeaderTitle.Text = "Gemini";

            // Dynamic aura glow behind Gemini-chan (only rebuild frozen brush when color tier changes)
            var auraColor = ThemeAndVisuals.QuotaColor(pct);
            if (auraColor != lastAuraColor)
            {
                lastAuraColor = auraColor;
                var cStart = Color.FromArgb(0x4E, auraColor.R, auraColor.G, auraColor.B);
                var cEnd = Color.FromArgb(0x00, auraColor.R, auraColor.G, auraColor.B);
                var auraBrush = new RadialGradientBrush(cStart, cEnd);
                auraBrush.Freeze();
                auraEllipse.Fill = auraBrush;
            }

            // Detail buckets: show only additional buckets not already displayed in the top two rows
            var shownBuckets = new List<QuotaBucketInfo>();
            if (b5h != null) shownBuckets.Add(b5h);
            if (bWeek != null && !IsSameBucket(bWeek, b5h)) shownBuckets.Add(bWeek);
            var detailBuckets = new List<QuotaBucketInfo>();
            var sigBuilder = new System.Text.StringBuilder();
            foreach (var b in snap.AllBuckets)
            {
                if (detailBuckets.Count >= 6) break;
                bool dup = false;
                foreach (var s in shownBuckets)
                {
                    if (IsSameBucket(b, s))
                    {
                        dup = true;
                        break;
                    }
                }
                if (dup) continue;
                shownBuckets.Add(b);
                detailBuckets.Add(b);
                sigBuilder.Append(b.Id).Append('|').Append(b.Name).Append('|')
                    .Append(Math.Round(b.RemainingPercent)).Append('|').Append(b.ResetCountdown).Append(';');
            }
            string bucketsSig = sigBuilder.ToString();
            if (bucketsSig != lastBucketsSignature)
            {
                lastBucketsSignature = bucketsSig;
                bucketsContainer.Children.Clear();
                foreach (var b in detailBuckets)
                {
                    bucketsContainer.Children.Add(BuildBucketRow(b));
                }
                bucketsContainer.Visibility = detailBuckets.Count > 0 ? Visibility.Visible : Visibility.Collapsed;
            }

            string affShort = snap.AffectionTitle.Split('·')[0].Trim();
            lblFooterMeta.Text = string.Format("♥ Lv.{0} {1} · {2}", snap.AffectionLevel, affShort, snap.SourceLabel);

            UpdateFocusBadge(snap);

            if (SnapshotUpdated != null) SnapshotUpdated(snap);
        }

        private void ApplyThemePalette(string themeId)
        {
            string normalized = string.IsNullOrEmpty(themeId) ? "starry_blue" : themeId;
            currentThemeId = normalized;
            if (currentSnap != null) currentSnap.ThemeId = normalized;
            var pal = ThemeAndVisuals.GetThemePalette(normalized);
            if (capsuleShadowBorder != null) capsuleShadowBorder.Background = pal.CapsuleSky;
            if (capsuleBorder != null) capsuleBorder.BorderBrush = pal.Border;
            if (bubbleFillPath != null)
            {
                bubbleFillPath.Fill = pal.BubbleSky;
                bubbleFillPath.Stroke = pal.Border;
            }
            foreach (var dot in bubbleDotEllipses)
            {
                dot.Fill = pal.Dot;
                dot.Stroke = pal.Border;
            }
            if (quotaTile5h != null)
            {
                quotaTile5h.Background = pal.TileBg;
                quotaTile5h.BorderBrush = pal.TileBorder;
            }
            if (quotaTileWeekly != null)
            {
                quotaTileWeekly.Background = pal.TileBg;
                quotaTileWeekly.BorderBrush = pal.TileBorder;
            }
            lastBucketsSignature = "";
        }

        public void SetThemeAsync(string themeId)
        {
            ApplyThemePalette(themeId);
            SpawnSparkles(new[] { "✦", "✧", "★" });
            SaveSettingAsync("themeId", themeId);
        }

        private void UpdateFocusBadge(WidgetSnapshot snap)
        {
            if (focusBadge == null || lblFocusTag == null) return;
            string st = snap != null ? (snap.FocusStatus ?? "idle") : "idle";
            lastFocusSyncedStatus = st;
            lastFocusSyncedMs = snap != null ? Math.Max(0, snap.FocusRemainingMs) : 0;
            lastFocusSyncUtc = DateTime.UtcNow;
            RenderFocusBadgeText(st, lastFocusSyncedMs);
        }

        private void TickFocusBadgeClock()
        {
            if (focusBadge == null || focusBadge.Visibility != Visibility.Visible) return;
            if (lastFocusSyncedStatus != "focus" && lastFocusSyncedStatus != "break") return;
            var now = DateTime.UtcNow;
            if ((now - lastFocusTickUtc).TotalMilliseconds < 900) return;
            lastFocusTickUtc = now;
            double rem = Math.Max(0, lastFocusSyncedMs - (now - lastFocusSyncUtc).TotalMilliseconds);
            RenderFocusBadgeText(lastFocusSyncedStatus, rem);
        }

        private void RenderFocusBadgeText(string st, double remainingMs)
        {
            if (st == "focus" || st == "break" || st == "paused")
            {
                int totalSec = Math.Max(0, (int)Math.Ceiling(remainingMs / 1000.0));
                int mm = totalSec / 60;
                int ss = totalSec % 60;
                string prefix = st == "break" ? "☕" : (st == "paused" ? "⏸" : "🍅");
                lblFocusTag.Text = string.Format("{0} {1:00}:{2:00}", prefix, mm, ss);
                if (st == "break")
                {
                    focusBadge.Background = ThemeAndVisuals.BrushFromHex("#2E10B981");
                    focusBadge.BorderBrush = ThemeAndVisuals.BrushFromHex("#6634D399");
                    lblFocusTag.Foreground = ThemeAndVisuals.BrushFromHex("#FFD1FAE5");
                }
                else if (st == "paused")
                {
                    focusBadge.Background = ThemeAndVisuals.BrushFromHex("#2EF59E0B");
                    focusBadge.BorderBrush = ThemeAndVisuals.BrushFromHex("#66FCD34D");
                    lblFocusTag.Foreground = ThemeAndVisuals.BrushFromHex("#FFFEF3C7");
                }
                else
                {
                    focusBadge.Background = ThemeAndVisuals.BrushFromHex("#30F43F5E");
                    focusBadge.BorderBrush = ThemeAndVisuals.BrushFromHex("#66FDA4AF");
                    lblFocusTag.Foreground = ThemeAndVisuals.BrushFromHex("#FFFFE4E6");
                }
                focusBadge.Visibility = Visibility.Visible;
            }
            else
            {
                focusBadge.Visibility = Visibility.Collapsed;
            }
        }

        private static bool IsSameBucket(QuotaBucketInfo a, QuotaBucketInfo b)
        {
            if (a == null || b == null) return false;
            if (!string.IsNullOrEmpty(a.Id) && !string.IsNullOrEmpty(b.Id))
            {
                return string.Equals(a.Id, b.Id, StringComparison.OrdinalIgnoreCase);
            }
            return !string.IsNullOrEmpty(a.Name) && string.Equals(a.Name, b.Name, StringComparison.OrdinalIgnoreCase);
        }

        private void ApplyQuotaBar(QuotaBucketInfo bucket, TextBlock lblPct, TextBlock lblReset, Border barFill, double maxWidth)
        {
            if (bucket != null)
            {
                double p = Math.Max(0, Math.Min(100, bucket.RemainingPercent));
                lblPct.Text = string.Format("{0:0}%", Math.Round(p));
                lblPct.Foreground = ThemeAndVisuals.QuotaBrush(p);
                lblReset.Text = "⏳ " + (string.IsNullOrEmpty(bucket.ResetCountdown) ? "--" : bucket.ResetCountdown);
                barFill.Width = p <= 0 ? 0 : Math.Max(4, Math.Min(maxWidth, maxWidth * p / 100.0));
                barFill.Background = ThemeAndVisuals.QuotaBarBrush(p);
            }
            else
            {
                lblPct.Text = "--%";
                lblPct.Foreground = ThemeAndVisuals.BrushFromHex("#FF9AA0A6");
                lblReset.Text = "⏳ 等待同步";
                barFill.Width = 0;
            }
        }

        private UIElement BuildBucketRow(QuotaBucketInfo b)
        {
            var pal = ThemeAndVisuals.GetThemePalette(currentThemeId);
            var card = new Border
            {
                CornerRadius = new CornerRadius(9),
                Background = pal.TileBg,
                BorderBrush = pal.TileBorder,
                BorderThickness = new Thickness(0.8),
                Padding = new Thickness(8, 5, 8, 6),
                Margin = new Thickness(0, 0, 0, 5.5)
            };
            var stack = new StackPanel();
            var row = new Grid { Margin = new Thickness(0, 0, 0, 3) };
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

            var nameTxt = new TextBlock
            {
                Text = b.Name,
                FontFamily = new FontFamily("Segoe UI, Microsoft YaHei UI"),
                FontSize = 9.8,
                FontWeight = FontWeights.Medium,
                Foreground = ThemeAndVisuals.BrushFromHex("#FFF0F4FF"),
                TextTrimming = TextTrimming.CharacterEllipsis
            };
            row.Children.Add(nameTxt);

            double p = Math.Max(0, Math.Min(100, b.RemainingPercent));
            var rightStack = new StackPanel { Orientation = Orientation.Horizontal, VerticalAlignment = VerticalAlignment.Center };
            Grid.SetColumn(rightStack, 1);

            rightStack.Children.Add(new TextBlock
            {
                Text = string.Format("{0:0}%", p),
                FontFamily = new FontFamily("Segoe UI"),
                FontSize = 9.8,
                FontWeight = FontWeights.Bold,
                Foreground = ThemeAndVisuals.QuotaBrush(p),
                Margin = new Thickness(6, 0, 4, 0)
            });
            rightStack.Children.Add(new TextBlock
            {
                Text = "· " + b.ResetCountdown,
                FontFamily = new FontFamily("Segoe UI, Microsoft YaHei UI"),
                FontSize = 9,
                Foreground = ThemeAndVisuals.BrushFromHex("#FFB4C4EB")
            });
            row.Children.Add(rightStack);
            stack.Children.Add(row);

            var track = new Border
            {
                Height = 4,
                CornerRadius = new CornerRadius(2),
                Background = ThemeAndVisuals.BrushFromHex("#99242E5C")
            };
            var fill = new Border
            {
                Height = 4,
                Width = p <= 0 ? 0 : Math.Max(3, Math.Min(206, 206.0 * p / 100.0)),
                HorizontalAlignment = HorizontalAlignment.Left,
                CornerRadius = new CornerRadius(2),
                Background = ThemeAndVisuals.QuotaBarBrush(p)
            };
            track.Child = fill;
            stack.Children.Add(track);
            card.Child = stack;
            return card;
        }

        private void EnsureWithinBounds()
        {
            if (isDragging || !IsVisible) return;
            if (onlyInAntigravity && lastAgyState.Found && lastAgyState.IsVisible)
            {
                SyncPositionToAntigravity(lastAgyState);
                return;
            }
            double w = ActualWidth > 40 ? ActualWidth : 284;
            double h = ActualHeight > 40 ? ActualHeight : 365;
            double dpiX, dpiY;
            GetCurrentDpi(out dpiX, out dpiY);
            var wa = SystemParameters.WorkArea;
            try
            {
                var scr = System.Windows.Forms.Screen.FromPoint(new System.Drawing.Point(
                    (int)Math.Round((Left + w * 0.5) * dpiX),
                    (int)Math.Round((Top + h * 0.5) * dpiY)
                ));
                var r = scr.WorkingArea;
                wa = new Rect(r.Left / dpiX, r.Top / dpiY, r.Width / dpiX, r.Height / dpiY);
            }
            catch { }
            double maxLeft = Math.Max(wa.Left, wa.Right - w - 6);
            double maxTop = Math.Max(wa.Top, wa.Bottom - h - 6);
            if (Left > maxLeft) Left = maxLeft;
            if (Top > maxTop) Top = maxTop;
            if (Left < wa.Left) Left = wa.Left;
            if (Top < wa.Top) Top = wa.Top;
        }

        public void ToggleDetails()
        {
            detailsExpanded = !detailsExpanded;
            detailsPanel.Visibility = detailsExpanded ? Visibility.Visible : Visibility.Collapsed;
            btnToggleDetails.Text = detailsExpanded ? "▴" : "▾";
            Dispatcher.BeginInvoke(DispatcherPriority.Loaded, new Action(EnsureWithinBounds));
        }

        public void ToggleVisibility()
        {
            if (IsVisible)
            {
                userHidden = true;
                Hide();
            }
            else
            {
                userHidden = false;
                hiddenForFullscreen = false;
                Show();
                Activate();
            }
        }

        public void SetScale(double scale, bool persist)
        {
            double clamped = Math.Max(0.65, Math.Min(1.8, scale));
            rootScale.ScaleX = clamped;
            rootScale.ScaleY = clamped;
            currentSnap.Scale = clamped;
            if (persist) SaveSettingAsync("scale", clamped);
        }

        public void OpenWebConsole()
        {
            try
            {
                Process.Start(new ProcessStartInfo(hubUrl) { UseShellExecute = true });
            }
            catch { }
        }

        private Point ClampToVisibleBounds(double left, double top)
        {
            double w = ActualWidth > 40 ? ActualWidth : 284;
            double h = ActualHeight > 40 ? ActualHeight : 365;

            if (onlyInAntigravity && lastAgyState.Found && lastAgyState.IsVisible)
            {
                double dpiX, dpiY;
                GetCurrentDpi(out dpiX, out dpiY);
                double agyLeft = lastAgyState.LeftPx / dpiX;
                double agyTop = lastAgyState.TopPx / dpiY;
                double agyW = lastAgyState.WidthPx / dpiX;
                double agyH = lastAgyState.HeightPx / dpiY;

                double minX = agyLeft + 6;
                double maxX = Math.Max(minX, agyLeft + agyW - w - 6);
                double minY = agyTop + 32;
                double maxY = Math.Max(minY, agyTop + agyH - h - 6);
                return new Point(
                    Math.Max(minX, Math.Min(maxX, left)),
                    Math.Max(minY, Math.Min(maxY, top))
                );
            }

            double vLeft = SystemParameters.VirtualScreenLeft;
            double vTop = SystemParameters.VirtualScreenTop;
            double vRight = vLeft + SystemParameters.VirtualScreenWidth;
            double vBottom = vTop + SystemParameters.VirtualScreenHeight;

            double minLeft = vLeft - Math.Max(0, w - 100);
            double maxLeft = vRight - 100;
            double minTop = vTop;
            double maxTop = vBottom - 100;

            double cl = Math.Max(minLeft, Math.Min(maxLeft, left));
            double ct = Math.Max(minTop, Math.Min(maxTop, top));
            return new Point(cl, ct);
        }

        private void BeginDrag(UIElement sourceEl)
        {
            Win32Native.POINT pt;
            if (!Win32Native.GetCursorPos(out pt)) return;
            isDragging = true;
            movedDuringDrag = false;
            dragStartCursorX = pt.X;
            dragStartCursorY = pt.Y;
            dragStartLeft = Left;
            dragStartTop = Top;
            var ps = PresentationSource.FromVisual(this);
            dragDpiX = (ps != null && ps.CompositionTarget != null) ? ps.CompositionTarget.TransformToDevice.M11 : 1.0;
            dragDpiY = (ps != null && ps.CompositionTarget != null) ? ps.CompositionTarget.TransformToDevice.M22 : 1.0;
            if (dragDpiX <= 0.1) dragDpiX = 1.0;
            if (dragDpiY <= 0.1) dragDpiY = 1.0;
            sourceEl.CaptureMouse();
        }

        private void OnDragOrClickDown(object sender, MouseButtonEventArgs e)
        {
            BeginDrag((UIElement)sender);
            e.Handled = true;
        }

        private void OnCapsuleMouseDown(object sender, MouseButtonEventArgs e)
        {
            BeginDrag((UIElement)sender);
            e.Handled = true;
        }

        private void OnDragMove(object sender, MouseEventArgs e)
        {
            if (!isDragging) return;
            if (e.LeftButton != MouseButtonState.Pressed)
            {
                isDragging = false;
                ((UIElement)sender).ReleaseMouseCapture();
                return;
            }
            Win32Native.POINT cur;
            if (!Win32Native.GetCursorPos(out cur)) return;
            double dx = cur.X - dragStartCursorX;
            double dy = cur.Y - dragStartCursorY;
            if (Math.Abs(dx) > 5 || Math.Abs(dy) > 5) movedDuringDrag = true;
            if (movedDuringDrag)
            {
                var clamped = ClampToVisibleBounds(dragStartLeft + dx / dragDpiX, dragStartTop + dy / dragDpiY);
                if (rig != null && rig.IsVisible) rig.Drag(clamped.X - Left, clamped.Y - Top);
                Left = clamped.X;
                Top = clamped.Y;
            }
        }

        private void OnLostCapture(object sender, MouseEventArgs e)
        {
            if (isDragging && movedDuringDrag) SavePosition();
            isDragging = false;
        }

        private void OnSpriteMouseUp(object sender, MouseButtonEventArgs e)
        {
            if (!isDragging) return;
            isDragging = false;
            ((UIElement)sender).ReleaseMouseCapture();
            if (movedDuringDrag)
            {
                SavePosition();
            }
            else
            {
                TriggerPetInteraction();
            }
            e.Handled = true;
        }

        private void OnCapsuleMouseUp(object sender, MouseButtonEventArgs e)
        {
            if (!isDragging) return;
            isDragging = false;
            ((UIElement)sender).ReleaseMouseCapture();
            if (movedDuringDrag)
            {
                SavePosition();
            }
            else
            {
                ToggleDetails();
            }
            e.Handled = true;
        }

        private void OnBubbleMouseUp(object sender, MouseButtonEventArgs e)
        {
            if (!isDragging) return;
            isDragging = false;
            ((UIElement)sender).ReleaseMouseCapture();
            if (movedDuringDrag)
            {
                SavePosition();
            }
            else
            {
                HideBubbleAnimated();
            }
            e.Handled = true;
        }

        public void SavePosition()
        {
            // CRITICAL: Capture WPF DependencyProperties Left/Top on the UI thread BEFORE spawning ThreadPool work!
            double savedLeft = Math.Round(Left);
            double savedTop = Math.Round(Top);

            if (onlyInAntigravity && lastAgyState.Found && lastAgyState.IsVisible)
            {
                double dpiX, dpiY;
                GetCurrentDpi(out dpiX, out dpiY);
                double agyLeft = lastAgyState.LeftPx / dpiX;
                double agyTop = lastAgyState.TopPx / dpiY;
                double agyW = lastAgyState.WidthPx / dpiX;
                double agyH = lastAgyState.HeightPx / dpiY;
                double w = ActualWidth > 40 ? ActualWidth : 284;
                double h = ActualHeight > 40 ? ActualHeight : 365;
                double minX = agyLeft + 12;
                double spanX = Math.Max(1.0, agyW - w - 24);
                double minY = agyTop + 36;
                double spanY = Math.Max(1.0, agyH - h - 48);
                anchorX = Math.Max(0.0, Math.Min(1.0, (Left - minX) / spanX));
                anchorY = Math.Max(0.0, Math.Min(1.0, (Top - minY) / spanY));
            }

            double savedAx = Math.Round(anchorX, 4);
            double savedAy = Math.Round(anchorY, 4);
            ThreadPool.QueueUserWorkItem(delegate
            {
                try
                {
                    HubClient.PostFireAndForget(hubUrl, "/api/config", new Dictionary<string, object>
                    {
                        { "left", savedLeft },
                        { "top", savedTop },
                        { "anchorX", savedAx },
                        { "anchorY", savedAy }
                    });
                }
                catch { }
            });
        }

        private void OnWidgetMouseWheel(object sender, MouseWheelEventArgs e)
        {
            double delta = e.Delta > 0 ? 0.08 : -0.08;
            SetScale(currentSnap.Scale + delta, true);
            e.Handled = true;
        }

        private ContextMenu BuildContextMenu()
        {
            var menu = new ContextMenu();

            menu.Items.Add(MakeMenuItem("🖐 摸摸头", delegate { TriggerPetInteraction(); }));
            menu.Items.Add(MakeMenuItem("🎲 随机换表情（100款）", delegate { TriggerRandomSticker(); }));
            menu.Items.Add(MakeMenuItem("🍪 投喂小饼干", delegate { TriggerFeedInteraction(); }));
            menu.Items.Add(MakeMenuItem("🌠 流星许愿", delegate { TriggerWishInteraction(); }));
            menu.Items.Add(MakeMenuItem("💬 换一句发言", delegate { SendInteractAsync("next_quote"); }));
            menu.Items.Add(new Separator());

            var personaMenu = new MenuItem { Header = "🎭 切换角色人设" };
            personaMenuItems.Clear();
            personaMenu.Items.Add(personaMenuItems["energetic"] = MakeMenuItem("✦ 元气哈基米（活泼猫娘）", delegate { SetPersonaAsync("energetic"); }));
            personaMenu.Items.Add(personaMenuItems["tsundere"] = MakeMenuItem("♥ 傲娇 Gemini 娘（嘴硬心软）", delegate { SetPersonaAsync("tsundere"); }));
            personaMenu.Items.Add(personaMenuItems["gentle"] = MakeMenuItem("🌙 温柔守护娘（安静治愈）", delegate { SetPersonaAsync("gentle"); }));
            personaMenu.Items.Add(personaMenuItems["worker"] = MakeMenuItem("💻 赛博打工人（资深码农）", delegate { SetPersonaAsync("worker"); }));
            menu.Items.Add(personaMenu);

            var simMenu = new MenuItem { Header = "🧪 额度状态预览" };
            simMenuItems.Clear();
            simMenu.Items.Add(simMenuItems["live"] = MakeMenuItem("⚡ 实时额度", delegate { SetDemoAsync(false, "abundant"); }));
            simMenu.Items.Add(simMenuItems["abundant"] = MakeMenuItem("🟢 满血充沛 (92%)", delegate { SetDemoAsync(true, "abundant"); }));
            simMenu.Items.Add(simMenuItems["steady"] = MakeMenuItem("🔵 稳步过半 (56%)", delegate { SetDemoAsync(true, "steady"); }));
            simMenu.Items.Add(simMenuItems["low"] = MakeMenuItem("🟡 偏低预警 (24%)", delegate { SetDemoAsync(true, "low"); }));
            simMenu.Items.Add(simMenuItems["critical"] = MakeMenuItem("🟠 额度告急 (9%)", delegate { SetDemoAsync(true, "critical"); }));
            simMenu.Items.Add(simMenuItems["exhausted"] = MakeMenuItem("🔴 彻底耗尽 (0%)", delegate { SetDemoAsync(true, "exhausted"); }));
            menu.Items.Add(simMenu);

            menu.Items.Add(new Separator());
            menu.Items.Add(MakeMenuItem("↻ 刷新剩余额度", delegate { PollAsync(true); }));
            miDetails = MakeMenuItem("📊 展开 / 收起详情", delegate { ToggleDetails(); });
            menu.Items.Add(miDetails);
            menu.Items.Add(MakeMenuItem("✨ 打开完整控制台", delegate { OpenWebConsole(); }));

            var optMenu = new MenuItem { Header = "⚙ 外观与位置" };
            var themeMenu = new MenuItem { Header = "🌌 星空主题皮肤" };
            themeMenuItems.Clear();
            themeMenu.Items.Add(themeMenuItems["starry_blue"] = MakeMenuItem("✦ 蓝紫星空（默认）", delegate { SetThemeAsync("starry_blue"); }));
            themeMenu.Items.Add(themeMenuItems["sakura_nebula"] = MakeMenuItem("🌸 樱落星云", delegate { SetThemeAsync("sakura_nebula"); }));
            themeMenu.Items.Add(themeMenuItems["aurora_emerald"] = MakeMenuItem("🌌 极光翡翠", delegate { SetThemeAsync("aurora_emerald"); }));
            themeMenu.Items.Add(themeMenuItems["obsidian_void"] = MakeMenuItem("🌑 深空曜石", delegate { SetThemeAsync("obsidian_void"); }));
            optMenu.Items.Add(themeMenu);
            rigMenu = MakeMenuItem("🎭 2.5D 动态骨骼模式", ToggleRig);
            rigMenu.IsEnabled = rig != null;
            optMenu.Items.Add(rigMenu);
            miOnlyInAgy = MakeMenuItem("🎯 仅在反重力窗口内显示", delegate
            {
                SetOnlyInAntigravity(!onlyInAntigravity, true);
            });
            optMenu.Items.Add(miOnlyInAgy);
            miTopmost = MakeMenuItem("📌 窗口置顶", delegate
            {
                Topmost = !Topmost;
                currentSnap.Topmost = Topmost;
                SaveSettingAsync("topmost", Topmost);
            });
            optMenu.Items.Add(miTopmost);
            miShowBubble = MakeMenuItem("💬 表情变化时弹出气泡", delegate
            {
                currentSnap.ShowBubble = !currentSnap.ShowBubble;
                SaveSettingAsync("showBubble", currentSnap.ShowBubble);
                if (!currentSnap.ShowBubble)
                {
                    HideBubbleImmediate(true);
                }
                else
                {
                    HideBubbleImmediate(false);
                    ShowBubbleAnimated("已开启气泡提醒：表情变化或互动时自动弹出，稍后自动收起～", "custom", true);
                }
                Dispatcher.BeginInvoke(DispatcherPriority.Loaded, new Action(EnsureWithinBounds));
            });
            optMenu.Items.Add(miShowBubble);
            optMenu.Items.Add(MakeMenuItem("🔍 重置缩放为 100%", delegate { SetScale(1.0, true); }));
            optMenu.Items.Add(MakeMenuItem("↘ 归位到右下角", delegate { PlaceDefaultBottomRight(); SavePosition(); }));
            menu.Items.Add(optMenu);

            var persistMenu = new MenuItem { Header = "🛡️ 持久化与自启" };
            miAutoLaunch = MakeMenuItem("🚀 随反重力自动启动", delegate
            {
                currentSnap.AutoLaunchDesktop = !currentSnap.AutoLaunchDesktop;
                SaveSettingAsync("autoLaunchDesktop", currentSnap.AutoLaunchDesktop);
                SetSpeechAnimated(currentSnap.AutoLaunchDesktop
                    ? "已开启随反重力自动启动，更新重启后我也会自动回来～"
                    : "已关闭自动启动，需要时从侧边栏或快捷方式唤我即可～");
            });
            persistMenu.Items.Add(miAutoLaunch);
            miWinStartup = MakeMenuItem("🖥️ Windows 开机自启", delegate
            {
                bool next = !currentSnap.LaunchOnStartup;
                ThreadPool.QueueUserWorkItem(delegate
                {
                    try
                    {
                        var payload = new Dictionary<string, object> { { "enabled", next } };
                        HubClient.PostJsonAndFetchState(hubUrl, "/api/persistence/startup", payload);
                        var fresh = HubClient.FetchState(hubUrl, false);
                        if (fresh != null)
                        {
                            Dispatcher.BeginInvoke(new Action(delegate
                            {
                                ApplySnapshot(fresh);
                                SetSpeechAnimated(fresh.LaunchOnStartup
                                    ? "已开启 Windows 开机自启，登录桌面就会乖乖在岗～"
                                    : "已关闭 Windows 开机自启～");
                            }));
                        }
                    }
                    catch { }
                });
            });
            persistMenu.Items.Add(miWinStartup);
            menu.Items.Add(persistMenu);

            menu.Items.Add(new Separator());
            menu.Items.Add(MakeMenuItem("— 最小化到托盘", delegate { ToggleVisibility(); }));
            menu.Items.Add(MakeMenuItem("✕ 退出挂件", delegate { if (ExitRequested != null) ExitRequested(); }));
            return menu;
        }

        private void SyncContextMenuChecks()
        {
            if (currentSnap == null) return;
            if (rigMenu != null) rigMenu.IsChecked = IsUsing25DRig;
            if (miDetails != null) miDetails.IsChecked = detailsExpanded;
            if (miOnlyInAgy != null) miOnlyInAgy.IsChecked = onlyInAntigravity;
            if (miTopmost != null) miTopmost.IsChecked = Topmost;
            if (miShowBubble != null) miShowBubble.IsChecked = currentSnap.ShowBubble;
            if (miAutoLaunch != null) miAutoLaunch.IsChecked = currentSnap.AutoLaunchDesktop;
            if (miWinStartup != null) miWinStartup.IsChecked = currentSnap.LaunchOnStartup;

            foreach (var kv in personaMenuItems)
            {
                kv.Value.IsChecked = string.Equals(kv.Key, currentSnap.PersonaId, StringComparison.OrdinalIgnoreCase);
            }
            string activeSim = currentSnap.DemoMode ? (currentSnap.DemoPreset ?? "abundant") : "live";
            foreach (var kv in simMenuItems)
            {
                kv.Value.IsChecked = string.Equals(kv.Key, activeSim, StringComparison.OrdinalIgnoreCase);
            }
            string activeTheme = string.IsNullOrEmpty(currentThemeId) ? "starry_blue" : currentThemeId;
            foreach (var kv in themeMenuItems)
            {
                kv.Value.IsChecked = string.Equals(kv.Key, activeTheme, StringComparison.OrdinalIgnoreCase);
            }
        }

        private MenuItem MakeMenuItem(string header, Action onClick)
        {
            var mi = new MenuItem { Header = header };
            mi.Click += delegate { onClick(); };
            return mi;
        }
    }
}
