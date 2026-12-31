using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Media;
using System.Xml;

namespace GeminiChanWidget
{
    // Retained-mode WPF renderer for the small SVG vocabulary in gemini-rig.svg.
    // Parse and freeze paths once. The frame loop only edits bone matrices and opacity.
    public sealed class GeminiRig25DControl : FrameworkElement
    {
        public sealed class Pose
        {
            public string eyes, brow, mouth, arms, hiddenHand;
            public bool resting, seated;
            public double blush, ears, speed;
        }
        public sealed class Catalog
        {
            public Dictionary<string, Pose> poses;
            public Dictionary<string, object[][]> arms;
            public Dictionary<string, string[]> armArt;
            public Timing timing;
        }
        public sealed class Timing
        {
            public double close, hold, open, poseBlend, typeCycle;
            public double[] leftKeys, rightKeys;
        }
        struct Wrist
        {
            public double X, Y, Angle, Size, CuffAngle, CuffOffset;
            public Wrist(double x, double y, double angle, double size, double cuffAngle, double cuffOffset)
            {
                X = x; Y = y; Angle = angle; Size = size;
                CuffAngle = cuffAngle; CuffOffset = cuffOffset;
            }
        }
        sealed class Previous
        {
            public Joint Bone;
            public Matrix Start;
            public DrawingGroup Layer, Border;
        }
        sealed class Joint
        {
            public double X, Y, Z;
            public MatrixTransform Transform = new MatrixTransform();
            public DrawingGroup Group, Rim;
            public void Opacity(double value)
            {
                if (Group.Opacity != value) Group.Opacity = value;
                if (Rim != null && Rim.Opacity != value) Rim.Opacity = value;
            }
        }
        sealed class Spring
        {
            public double X, V;
            public double Step(double goal, double hz, double damping, double dt, double maxSpeed = 0)
            {
                int n = Math.Max(1, (int)Math.Ceiling(dt * 120));
                double h = dt / n;
                for (int i = 0; i < n; ++i)
                {
                    V += ((goal - X) * hz * hz - 2 * damping * hz * V) * h;
                    if (maxSpeed > 0) V = Clamp(V, maxSpeed);
                    X += V * h;
                }
                if (Math.Abs(X - goal) < .00001 && Math.Abs(V) < .0001) { X = goal; V = 0; }
                return X;
            }
        }
        static readonly CultureInfo Inv = CultureInfo.InvariantCulture;
        static double Number(string s) { return double.Parse(s, Inv); }
        static double Clamp(double x, double range) { return Math.Max(-range, Math.Min(range, x)); }
        static double Sin(double x) { return Math.Sin(x); }
        static double Mix(double a, double b, double t) { return a + (b - a) * t; }
        static double Turn(double a, double b, double t)
        {
            return t >= 1 ? b : a + (b - a - 360 * Math.Floor((b - a) / 360 + .5)) * t;
        }
        static double Ease(double t)
        {
            t = Math.Max(0, Math.Min(1, t));
            return t * t * (3 - 2 * t);
        }
        static double Pulse(double age, double rise, double fall)
        {
            return Ease(age / rise) * (1 - Ease((age - rise) / fall));
        }
        static double KeyLift(double t, double[] starts)
        {
            double lift = 0;
            foreach (double start in starts) lift += Pulse(t - start, .088, .054);
            return lift;
        }
        double Lid(double age)
        {
            double opening = age - timing.close - timing.hold;
            return 1 - .97 * (Ease(age / timing.close) - Ease(opening / timing.open));
        }
        static double Attr(XmlElement e, string key, double fallback)
        {
            string val = e.GetAttribute(key);
            return val.Length == 0 ? fallback : Number(val);
        }
        static string Resource(string name)
        {
            using (var reader = new StreamReader(typeof(GeminiRig25DControl).Assembly.GetManifestResourceStream(name)))
                return reader.ReadToEnd();
        }

        readonly XmlDocument art = new XmlDocument { XmlResolver = null };
        readonly Dictionary<string, XmlElement> symbols = new Dictionary<string, XmlElement>();
        readonly Dictionary<string, Brush> brushes = new Dictionary<string, Brush>();
        readonly Dictionary<XmlElement, Geometry> geometry = new Dictionary<XmlElement, Geometry>();
        readonly Dictionary<XmlElement, GeometryDrawing> paint = new Dictionary<XmlElement, GeometryDrawing>();
        readonly Dictionary<XmlElement, GeometryDrawing> borders = new Dictionary<XmlElement, GeometryDrawing>();
        readonly Dictionary<string, Joint> bones = new Dictionary<string, Joint>();
        readonly Dictionary<string, string> slots = new Dictionary<string, string>();
        readonly Catalog catalog;
        readonly Timing timing;
        readonly Wrist[] wrist = new Wrist[2], prior = new Wrist[2];
        readonly Spring eyeX = new Spring(), eyeY = new Spring(), nod = new Spring(), roll = new Spring();
        readonly Spring speech = new Spring(), warmth = new Spring(), still = new Spring();
        readonly Random random = new Random();
        readonly Spring lookX = new Spring(), lookY = new Spring(), bounce = new Spring();
        readonly Spring hair = new Spring(), tailL = new Spring(), tailR = new Spring();
        readonly Spring shoulders = new Spring(), curl = new Spring();
        readonly Spring ears = new Spring(), pin = new Spring(), fringe = new Spring();
        readonly Spring lift = new Spring(), lockL = new Spring(), lockR = new Spring();
        readonly Spring jellyX = new Spring(), jellyY = new Spring(), bodyYaw = new Spring();
        readonly Queue<DateTime> taps = new Queue<DateTime>();
        DrawingGroup drawing;
        readonly Dictionary<string, Previous> leaving = new Dictionary<string, Previous>();
        double changedAt = -5, actionAt = -5, spokenAt = -5, eyeChange = -5;
        double headX, headY, headAngle, headWidth, headHeight, armBlend, desk, priorDesk;
        bool isTyping, pokeMood;
        Pose pose;
        object[][] hands;
        string requested = "levitate", id, motion = "float", effect;
        long lastEvent;
        double time, phase, blinkAt, blinkStart = -1, twitchAt = 1, twitchStart = -1;
        double pointerAt = -5, pointerX, pointerY, glanceAt, gx, gy;
        double dragX, dragY, speechUntil, pauseUntil, effectEnd;
        DateTime effectDeadline;
        bool doubleBlink, rightEar;

        public GeminiRig25DControl()
        {
            IsHitTestVisible = false;
            art.LoadXml(Resource("gemini-rig.svg"));
            catalog = new JavaScriptSerializer().Deserialize<Catalog>(Resource("rig-poses.json"));
            timing = catalog.timing;
            foreach (XmlElement e in art.SelectNodes("//*[@id]")) symbols.Add(e.GetAttribute("id"), e);
            blinkAt = 2.8 + 2.7 * random.NextDouble();
            Build("levitate");
            Advance(0, 0, 0, false, false);
        }

        Brush GetBrush(string spec)
        {
            if (spec == "" || spec == "none") return null;
            Brush result;
            if (brushes.TryGetValue(spec, out result)) return result;
            if (spec.StartsWith("url("))
            {
                XmlElement e = symbols[spec.Substring(5, spec.Length - 6)];
                GradientBrush g = e.LocalName == "radialGradient"
                    ? (GradientBrush)new RadialGradientBrush()
                    : new LinearGradientBrush { StartPoint = new Point(0, 0), EndPoint = new Point(Attr(e, "x2", 0), Attr(e, "y2", 1)) };
                g.ColorInterpolationMode = ColorInterpolationMode.SRgbLinearInterpolation;
                foreach (XmlElement stop in e.SelectNodes("*"))
                {
                    Color c = (Color)ColorConverter.ConvertFromString(stop.GetAttribute("stop-color"));
                    c.A = (byte)Math.Round(255 * Attr(stop, "stop-opacity", 1));
                    g.GradientStops.Add(new GradientStop(c, Attr(stop, "offset", 0)));
                }
                result = g;
            }
            else result = new SolidColorBrush((Color)ColorConverter.ConvertFromString(spec));
            result.Freeze();
            brushes[spec] = result;
            return result;
        }

        Geometry Shape(XmlElement e)
        {
            Geometry path;
            if (geometry.TryGetValue(e, out path)) return path;
            if (e.LocalName == "path") path = Geometry.Parse("F1 " + e.GetAttribute("d"));
            else if (e.LocalName == "rect")
            {
                double r = Attr(e, "rx", 0);
                path = new RectangleGeometry(new Rect(Attr(e, "x", 0), Attr(e, "y", 0),
                    Attr(e, "width", 0), Attr(e, "height", 0)), r, r);
            }
            else if (e.LocalName == "ellipse" || e.LocalName == "circle")
            {
                double r = Attr(e, "r", 0);
                path = new EllipseGeometry(new Point(Attr(e, "cx", 0), Attr(e, "cy", 0)), Attr(e, "rx", r), Attr(e, "ry", r));
            }
            else throw new InvalidDataException("Unsupported rig element: " + e.Name);
            path.Freeze();
            geometry[e] = path;
            return path;
        }
        GeometryDrawing Ink(XmlElement e, bool rim)
        {
            var cache = rim ? borders : paint;
            GeometryDrawing d;
            if (cache.TryGetValue(e, out d)) return d;
            Brush fill = GetBrush(e.GetAttribute("fill"));
            Brush stroke = rim ? Brushes.White : GetBrush(e.GetAttribute("stroke"));
            double w = rim ? Attr(e, "data-rim", 0) : Attr(e, "stroke-width", 3.4);
            Pen pen = stroke == null ? null : new Pen(stroke, w) {
                StartLineCap = PenLineCap.Round, EndLineCap = PenLineCap.Round, LineJoin = PenLineJoin.Round
            };
            d = new GeometryDrawing(rim && fill != null ? Brushes.White : fill, pen, Shape(e));
            d.Freeze();
            cache[e] = d;
            return d;
        }

        // SVG transform lists compose right to left. WPF Matrix uses row vectors.
        static Transform StaticTransform(string spec)
        {
            Matrix m = Matrix.Identity;
            foreach (Match match in Regex.Matches(spec, @"(\w+)\(([^)]+)\)"))
            {
                string[] p = match.Groups[2].Value.Split(' ');
                double a = Number(p[0]), b = p.Length > 1 ? Number(p[1]) : 0;
                switch (match.Groups[1].Value)
                {
                    case "translate": m.TranslatePrepend(a, b); break;
                    case "scale": m.ScalePrepend(a, p.Length > 1 ? b : a); break;
                    case "rotate": m.RotateAtPrepend(a, b, p.Length > 2 ? Number(p[2]) : 0); break;
                    default: throw new InvalidDataException(spec);
                }
            }
            var transform = new MatrixTransform(m);
            transform.Freeze();
            return transform;
        }

        Drawing Expand(XmlElement e, string side, bool rim)
        {
            if (e.HasAttribute("data-side")) side = e.GetAttribute("data-side");
            string tag = e.LocalName;
            bool shape = tag != "g" && tag != "use";
            if (shape && rim && !e.HasAttribute("data-rim")) return null;
            if (shape && !e.HasAttribute("transform") && !e.HasAttribute("opacity") && !e.HasAttribute("data-bone"))
                return Ink(e, rim);
            var group = new DrawingGroup();
            if (tag == "use")
            {
                string slot = e.GetAttribute("data-slot");
                string key = slot == "" ? e.GetAttribute("href").Substring(1)
                    : slots[slot == "iris" || slot == "eye" ? slot + side : slot];
                var symbol = Expand(symbols[key], side, rim);
                if (symbol != null) group.Children.Add(symbol);
            }
            else if (shape) group.Children.Add(Ink(e, rim));
            else foreach (XmlElement child in e.SelectNodes("*"))
            {
                var item = Expand(child, side, rim);
                if (item != null) group.Children.Add(item);
            }
            if (group.Children.Count == 0) return null;
            string clip = e.GetAttribute("clip-path");
            if (clip != "") group.ClipGeometry = Shape((XmlElement)symbols[clip.Substring(5, clip.Length - 6)].SelectSingleNode("*"));
            group.Opacity = Attr(e, "opacity", 1);
            string keyName = e.GetAttribute("data-bone");
            if (keyName != "")
            {
                if (keyName == "pupil" || keyName == "shine" || keyName == "spin" || keyName == "fanSpin") keyName += side;
                if (!rim)
                {
                    string[] pivot = e.GetAttribute("data-pivot").Split(' ');
                    bones.Add(keyName, new Joint {
                        X = pivot.Length == 2 ? Number(pivot[0]) : 160,
                        Y = pivot.Length == 2 ? Number(pivot[1]) : 160,
                        Z = Attr(e, "data-z", 0), Group = group
                    });
                }
                else bones[keyName].Rim = group;
                group.Transform = bones[keyName].Transform;
                Previous from;
                if (leaving.TryGetValue(keyName, out from))
                {
                    var layer = new DrawingGroup();
                    if (rim) from.Border = layer;
                    else from.Layer = layer;
                    DrawingGroup old = rim ? from.Bone.Rim : from.Bone.Group;
                    if (old != null) layer.Children.Add(old);
                    layer.Children.Add(group);
                    return layer;
                }
            }
            else if (e.HasAttribute("transform")) group.Transform = StaticTransform(e.GetAttribute("transform"));
            return group;
        }

        void Keep(string key)
        {
            Joint joint;
            if (bones.TryGetValue(key, out joint) && joint.Group.Opacity > .05)
                leaving[key] = new Previous { Bone = joint, Start = joint.Transform.Matrix };
        }
        // Only retain the most recent symbol, never its transition wrapper.
        void Blend(string key, double amount, bool follow)
        {
            Previous from;
            if (!leaving.TryGetValue(key, out from)) return;
            var next = bones[key];
            if (amount < 1)
            {
                if (follow) from.Bone.Transform.Matrix = next.Transform.Matrix;
                double fade = follow ? Math.Min(1, (1 - amount) * 1.65) : 1 - amount;
                from.Bone.Opacity(Math.Min(fade, from.Bone.Group.Opacity));
                next.Opacity(next.Group.Opacity * (follow ? Math.Min(1, amount * 1.65) : amount));
                return;
            }
            from.Layer.Children.Remove(from.Bone.Group);
            if (from.Border != null && from.Bone.Rim != null) from.Border.Children.Remove(from.Bone.Rim);
            leaving.Remove(key);
        }
        double Lash(string key, double lid)
        {
            double lash = 1 - Ease(lid * 3);
            Previous from;
            if (leaving.Count == 0 || !leaving.TryGetValue(key, out from)) return lash;
            double age = time - eyeChange;
            Matrix m = from.Start;
            m.ScaleAt(1, Lid(age), from.Bone.X, from.Bone.Y);
            from.Bone.Transform.Matrix = m;
            double blend = Ease((age - timing.close * .6) / (timing.close * .4));
            Blend(key, blend, false);
            // Keep the closed line when a smile interrupts an automatic blink.
            return Math.Max(lash, (1 - Ease(m.M22 * 3)) * (1 - blend));
        }

        void Build(string name)
        {
            // Capture the last displayed hand targets, even when a transition is interrupted.
            Array.Copy(wrist, prior, 2);
            priorDesk = desk;
            changedAt = id == null ? -5 : time;
            leaving.Clear();
            Keep("props");
            if (pose != null && pose.eyes != catalog.poses[name].eyes)
            {
                eyeChange = time;
                Keep("eyeL"); Keep("eyeR");
            }
            if (pose != null && pose.arms != catalog.poses[name].arms)
            {
                Keep("backArmL"); Keep("backArmR");
                Keep("wristL"); Keep("wristR");
                Keep("armL"); Keep("armR"); Keep("handL"); Keep("handR");
            }
            pose = catalog.poses[name];
            hands = catalog.arms[pose.arms];
            string eyes = pose.eyes;
            slots["eyeL"] = eyes == "wink" ? "star" : eyes;
            slots["eyeR"] = eyes == "wink" ? "happy" : eyes;
            slots["irisL"] = "rose";
            slots["irisR"] = "honey";
            slots["mouth"] = pose.mouth == "wave" ? "waveMouth" : pose.mouth;
            slots["voice"] = pose.mouth == "panic" ? "panic" : pose.mouth == "round" || pose.mouth == "pout" || pose.mouth == "tiny" ? "round" : "joy";
            slots["prop"] = name;
            string[] artPair;
            if (!catalog.armArt.TryGetValue(pose.arms, out artPair)) artPair = catalog.armArt["default"];
            slots["arm"] = artPair[0];
            slots["cuff"] = artPair[1];
            slots["leftHand"] = (string)hands[0][3];
            slots["rightHand"] = (string)hands[1][3];
            bones.Clear();
            XmlElement root = (XmlElement)art.DocumentElement.SelectSingleNode("*[@data-bone='root']");
            var figure = Expand(root, "", false);
            drawing = new DrawingGroup();
            drawing.Children.Add(Expand(root, "", true));
            drawing.Children.Add(figure);
            id = name;
            InvalidateVisual();
        }

        protected override void OnRender(DrawingContext dc)
        {
            double size = Math.Min(ActualWidth, ActualHeight);
            if (size <= 0 || drawing == null) return;
            dc.PushTransform(new MatrixTransform(size / 320, 0, 0, size / 320, (ActualWidth - size) / 2, (ActualHeight - size) / 2));
            dc.DrawDrawing(drawing);
            dc.Pop();
        }

        public void SetPose(string name, string movement, string category, long updated)
        {
            string previousEffect = effect;
            requested = name != null && catalog.poses.ContainsKey(name) ? name : "levitate";
            if (movement != motion || updated != lastEvent || requested != id && effect == null) actionAt = time;
            motion = movement;
            pokeMood = category == "interact_poke_many";
            if (updated != lastEvent)
            {
                lastEvent = updated;
                double age = (DateTime.UtcNow - new DateTime(1970, 1, 1)).TotalMilliseconds - updated;
                if (pokeMood || category == "interact_pet")
                {
                    double remain = (pokeMood ? 3.2 : 1.1) - Math.Max(0, age / 1000);
                    if (remain > 0) React(pokeMood ? "dizzy" : "pat_purr", remain);
                    else effect = null;
                }
                else effect = null;
            }
            string active = effect ?? requested;
            if (active != id || effect != previousEffect) Advance(0, 0, 0, false, false);
        }

        void React(string name, double duration)
        {
            if (effect != name) bounce.V = 1.55;
            effect = name;
            effectEnd = time + duration;
            effectDeadline = DateTime.UtcNow.AddSeconds(duration);
        }
        public void Interact(string action)
        {
            bounce.V = action == "pet" ? 1.85 : .92;
            if (action != "pet") return;
            DateTime now = DateTime.UtcNow;
            while (taps.Count > 0 && (now - taps.Peek()).TotalSeconds >= 2.4) taps.Dequeue();
            taps.Enqueue(now);
            bool hot = taps.Count >= 4;
            if (hot) taps.Clear();
            React(hot ? "dizzy" : "pat_purr", hot ? 3.2 : 1.1);
            Advance(0, 0, 0, false, false);
        }
        public void Speak(bool pause)
        {
            if (pause) { speechUntil = time; pauseUntil = time + .072; return; }
            if (time >= speechUntil) spokenAt = Math.Max(time, pauseUntil);
            speechUntil = time + .095;
        }
        public void Drag(double dx, double dy)
        {
            dragX += dx;
            dragY += dy;
        }

        void Move(string key, double dx = 0, double dy = 0, double angle = 0, double sx = 1, double sy = 1, double opacity = 1, double? depth = null)
        {
            Joint b;
            if (!bones.TryGetValue(key, out b)) return;
            double z = depth ?? b.Z;
            double x = lookX.X, y = lookY.X;
            double a = angle * Math.PI / 180, c = Math.Cos(a), s = Math.Sin(a);
            sx *= 1 - .026 * Math.Abs(z) * x * x;
            double tx = dx + z * x * 7.5, ty = dy + z * y * 5;
            Matrix m = new Matrix(sx*c, sx*s, -sy*s, sy*c,
                tx + b.X * (1 - sx*c) + b.Y * sy*s, ty + b.Y * (1 - sy*c) - b.X * sx*s);
            if (b.Transform.Matrix != m) b.Transform.Matrix = m;
            b.Opacity(opacity);
        }

        // Resolve shoulder and grip in one coordinate system before solving the arm.
        // The clip, prop and fingers keep their contact even when a parent pivots.
        void PlaceArm(int i, double wave, double breath, double beat, double hop, double keyLift)
        {
            object[] h = hands[i];
            int sign = i == 0 ? -1 : 1;
            string side = i == 0 ? "L" : "R";
            double x = Convert.ToDouble(h[0]), y = Convert.ToDouble(h[1]), tilt = Convert.ToDouble(h[2]);
            double cuffRotation = Convert.ToDouble(h[4]) - tilt;
            double size = Convert.ToDouble(h[5]), offset = Convert.ToDouble(h[6]);
            if (id == "rerun")
            {
                y = 195 + 13 * keyLift;
                tilt += sign * 13;
            }
            else if (pose.arms == "type")
            {
                y -= (id == "bug" ? 3.2 : 6.3) * keyLift;
                tilt += sign * keyLift * 5;
                x += 1.4 * Sin(time * 3.4 + sign) * keyLift;
            }
            if (pose.arms == "spread" || pose.arms == "cheer" || pose.arms == "reach")
                y += sign * wave * 2.3 - 3 * hop;
            if (id == "bye" && i == 1)
            {
                double greeting = beat * (.33 + .67 * Pulse((time - changedAt) % 3.5, .55, 1.25));
                x += 7 * greeting;
                tilt += 18 * greeting;
            }
            if (id == "nice" && i == 0) y += beat * 1.6;
            if (id == "note" && i == 0)
            {
                double stroke = Pulse(time % 2.7, .36, 1.96);
                double dxPen = 2.7 * Sin(time * 14) * stroke, dyPen = 1.2 * Sin(time * 23) * stroke;
                x += dxPen; y += dyPen;
                Move("pencil", dxPen, dyPen, dxPen * -.6);
            }
            if (id == "pat_purr") { x -= sign * breath * 1.6; y += breath * 1.4; }
            if (id == "clap")
            {
                double clapBeat = Math.Abs(Sin(phase * 4.8));
                x -= sign * 11 * clapBeat;
                y -= 2.5 * clapBeat;
                tilt += sign * 11 * clapBeat;
            }
            if (id == "gaming")
            {
                double tap = Pulse((time + (i == 0 ? 0 : 0.24)) % 0.68, 0.11, 0.14);
                y -= 3.2 * tap;
                tilt += sign * 4 * tap;
            }
            bool cheek = pose.arms == "face" || pose.arms == "queue" || pose.arms == "salute" && i == 0;
            bool headWear = id == "headphones" || id == "peek_code" || id == "sunglasses_cool";
            bool freeHeadProp = id == "crown_queen" || id == "detective_clue";
            Matrix anchor = bones[cheek ? "head" : (freeHeadProp ? "shoulders" : "props")].Transform.Matrix;
            Point target = anchor.Transform(new Point(x, y));
            if (cheek || headWear) tilt += headAngle;
            Wrist start = prior[i];
            double arc = Math.Min(6, Math.Abs(target.X - start.X) * .1) * 4 * armBlend * (1 - armBlend);
            Wrist w = new Wrist(Mix(start.X, target.X, armBlend), Mix(start.Y, target.Y, armBlend) - arc,
                Turn(start.Angle, tilt, armBlend), Mix(start.Size, size, armBlend),
                Turn(start.CuffAngle, tilt + cuffRotation, armBlend), Mix(start.CuffOffset, offset, armBlend));
            wrist[i] = w;
            // Crossed forearms start at the tucked elbows rather than the neckline.
            Point shoulder = bones["shoulders"].Transform.Matrix.Transform(new Point(160 + sign * 27, pose.arms == "hug" ? 242 : 210));
            double angle = w.CuffAngle, theta = angle * Math.PI / 180, cuff = w.CuffOffset;
            double cx = w.X - cuff * Sin(theta), cy = w.Y + cuff * Math.Cos(theta);
            double dx = cx - shoulder.X, dy = cy - shoulder.Y;
            double length = Math.Sqrt(dx*dx + dy*dy);
            double armAngle = Math.Atan2(dx, -dy) * 180 / Math.PI;
            double armScaleX = (pose.arms == "hip" ? sign : -sign) * Math.Min(1, w.Size);
            double armScaleY = Math.Max(.12, length / 40);
            bool frontArm = pose.arms == "type" || pose.arms == "rest" || pose.arms == "shy"
                || pose.arms == "hug" || pose.arms == "catch"
                || (pose.arms == "salute" && i == 0) || (pose.arms == "think" && i == 0)
                || (pose.arms == "check" && i == 1) || (pose.arms == "hide" && i == 1);
            Move("backArm" + side, shoulder.X, shoulder.Y, armAngle, armScaleX, armScaleY, frontArm ? 0 : 1);
            Move("arm" + side, shoulder.X, shoulder.Y, armAngle, armScaleX, armScaleY, frontArm ? 1 : 0);
            double visible = pose.hiddenHand == side ? 0 : 1;
            Move("wrist" + side, cx, cy, angle, w.Size, w.Size, pose.arms == "rest" ? 0 : visible);
            Move("hand" + side, w.X, w.Y, w.Angle, -sign * w.Size, w.Size, visible);
            if (leaving.Count != 0)
            {
                double cross = Ease((time - changedAt) / .128);
                Blend("backArm" + side, cross, true);
                Blend("arm" + side, cross, true);
                Blend("wrist" + side, cross, true);
                Blend("hand" + side, cross, true);
            }
        }

        void PlaceProps(double breath, double beat, double age)
        {
            double opacity = Ease((age - .03) / .17);
            if (id == "headphones" || id == "peek_code" || id == "crown_queen" || id == "sunglasses_cool" || id == "detective_clue")
                Move("props", headX, headY, headAngle, headWidth, headHeight, opacity, 0);
            else
            {
                double elevation = id == "night" || id == "spent" || id == "nap_bubble" ? -12 : 0;
                double follow = isTyping ? .12 : .58;
                if (id == "quota_full") elevation -= 2.7 * Pulse(age, .33, .62);
                Move("props", 0, elevation + follow * breath, 0, 1, 1, opacity, isTyping ? .15 : .65);
            }
            Blend("props", Ease(age / .122), false);
            if (id == "boba" || id == "pat_purr" || id == "fire" || id == "nap_bubble")
            {
                Matrix inverse = bones["props"].Transform.Matrix;
                inverse.Invert();
                Matrix head = bones["head"].Transform.Matrix;
                if (id == "pat_purr")
                {
                    Point palm = inverse.Transform(head.Transform(new Point(145, 62)));
                    Move("pat", palm.X - 145 + 3.2 * beat, palm.Y - 62 + 1.4 * beat, headAngle + 2 * beat);
                }
                else
                {
                    Point lips = bones["mouth"].Transform.Matrix.Transform(new Point(157, 174));
                    Point tip = inverse.Transform(head.Transform(lips));
                    if (id == "fire")
                    {
                        Move("flame", tip.X - 157, tip.Y - 174, headAngle + 3 * beat, .96 + .075 * Sin(phase * 12));
                        return;
                    }
                    if (id == "nap_bubble")
                    {
                        double puff = .82 + .30 * (.5 - .5 * breath);
                        Move("snotBubble", tip.X - 157, tip.Y - 174, headAngle * .5, puff, puff);
                        return;
                    }
                    double angle = Math.Atan2(tip.X - 154, 203 - tip.Y) - Math.Atan2(4, 30);
                    double scale = (tip - new Point(154, 203)).Length / Math.Sqrt(916);
                    Move("straw", 0, 0, angle * 180 / Math.PI, scale, scale);
                }
            }
        }

        // Input is measured in stage half-widths. Eyes lead a speed-limited head.
        public void Advance(double dt, double px, double py, bool pointer, bool hovering)
        {
            dt = Math.Max(0, Math.Min(.05, dt));
            time += dt;
            if (effect != null && (time >= effectEnd || DateTime.UtcNow >= effectDeadline)) effect = null;
            string active = effect ?? requested;
            if (id != active) Build(active);
            double age = time - changedAt;
            armBlend = Ease(age / timing.poseBlend);
            bool hot = effect == "dizzy";
            isTyping = pose.arms == "type" || id == "note";
            bool sleepy = motion == "sleepy" || pose.resting;
            double quiet = still.Step(sleepy ? 1 : isTyping ? .68 : 0, 10, 1, dt);
            phase += dt * (.72 + .28 * pose.speed);
            double t = phase, wave = Sin(t * 1.79 + .14 * Sin(time * .81)), beat = Sin(t * 4.8);
            double breath = -.93 * Sin(time * 1.58) - .13 * Sin(time * 3.16 + .4);
            if (pointer && (Math.Abs(px - pointerX) + Math.Abs(py - pointerY) > .012 || pointerAt < 0))
            {
                pointerX = px;
                pointerY = py;
                pointerAt = time;
            }
            if (time >= glanceAt)
            {
                gx = (random.NextDouble() - .5) * .46;
                gy = (random.NextDouble() - .5) * .22;
                glanceAt = time + 1.4 + 2.6 * random.NextDouble();
            }
            double focus = 1 - Ease((time - pointerAt - 2.05) / 1.32);
            double distance = Math.Sqrt(1.6 + pointerX * pointerX + pointerY * pointerY);
            double targetX = pointerX / distance, targetY = pointerY / distance - (hovering ? .18 : 0);
            double gazeX = eyeX.Step(Mix(gx, targetX, focus), 31, .91, dt, 8);
            double gazeY = eyeY.Step(Mix(isTyping ? .46 + gy : gy, targetY, focus), 30, .92, dt, 7);
            double attention = (1 - .46 * quiet) * (id == "pat_purr" ? .44 : 1);
            double x = lookX.Step(Mix(gx * .36, targetX, focus) * attention, 10, 1.02, dt, 2.6);
            double y = lookY.Step(Mix(gy * .26, targetY, focus) * attention, 10, 1.02, dt, 2.3);
            if (time >= blinkAt)
            {
                blinkStart = time;
                doubleBlink = !doubleBlink && random.NextDouble() < .13;
                blinkAt = time + (doubleBlink ? .365 : 2.8 + random.NextDouble() * 2.7);
            }
            if (time >= twitchAt)
            {
                rightEar = random.Next(2) == 0;
                twitchStart = time;
                twitchAt = time + 2.6 + random.NextDouble() * 4.2;
            }
            double blink = Math.Min(Lid(time - blinkStart), Lid(time - eyeChange));
            double flick = time - twitchStart;
            double twitch = (6 * Pulse(flick, .065, .11) - 2.4 * Pulse(flick - .13, .07, .15)) * (1 - .55 * quiet);
            double vx = Clamp(dragX / Math.Max(.008, dt) / 1000, 1);
            double vy = Clamp(dragY / Math.Max(.008, dt) / 1000, 1);
            dragX = dragY = 0;
            double squash = Clamp(bounce.Step(0, 19, .56, dt), .058);
            double hop = motion == "hop" && !sleepy && !isTyping ? Pulse(time - actionAt, .205, .315) : 0;
            double alarm = hot || (motion == "shiver" && !pokeMood) || id == "quota_panic" || id == "freeze_cold" || id == "table_flip" ? 1 : 0;
            double shakeAge = hot ? time - effectEnd + 3.2 : age;
            double tremor = alarm * (hot ? 2.1 : 1.15) * Sin(time * 32)
                * (Pulse(shakeAge, .09, .8) + .5 * Pulse(shakeAge % 3.6 - 1.75, .14, .48));
            double bob = (2.65 - quiet * 2) * wave - 5.5 * hop;
            double music = id == "headphones" || id == "sing_mic" ? 4.3 * beat : 0;
            double lean = id == "night" || id == "nap_bubble" ? -7 : id == "dizzy" ? 4.8 * wave
                : id == "think" || id == "peek_code" || id == "detective_clue" ? 4.5
                : id == "smug_cat" || id == "sunglasses_cool" || id == "crown_queen" ? 2.7
                : id == "pout_sulky" ? -3.5 : id == "pat_purr" ? -2 : 0;
            bool pillow = id == "night" || id == "spent" || id == "nap_bubble";
            headAngle = roll.Step(lean + music + 2.45 * x + .56 * wave, 14, .93, dt, 38);
            // Keep the original face scale and y=176 pivot inside the padded portrait.
            // Apply this before solving the hands, straw and headphones in head space.
            const double faceScale = 1.09 / 1.05;
            const double pivotShift = (176 * 1.09 - 3 - 5.5) / 1.05 - 176;
            headY = pivotShift + faceScale * (breath + nod.Step(2.8 * y + (pillow ? 9 : sleepy ? 3 : isTyping ? 1.6 : 0), 13, .95, dt));
            headX = faceScale * (2.3 * x + tremor);
            headWidth = faceScale * (1.053 - .029 * x * x);
            headHeight = faceScale * 1.018;
            // Coupled multi-pendulum Physics3 chains (Live2D / Hakimi-live2d style):
            // parent velocity & acceleration drive trailing tips, ahoge whip, ear perk and eye-jelly highlights.
            double inertia = Clamp(lookX.V * 1.18 + roll.V * .078 + 8.4 * vx, 10);
            double torso = bodyYaw.Step(x, 7.5, .86, dt);
            double sway = hair.Step(.95 * wave + inertia - x * .82, 8.2, .72, dt);
            double leftTip = tailL.Step(1.22 * sway + .16 * hair.V + 2.1 * vx - .74 * breath, 7.2, .6, dt);
            double rightTip = tailR.Step(1.22 * sway + .16 * hair.V + 2.1 * vx + .74 * breath, 6.8, .59, dt);
            double tilt = shoulders.Step(-.6 * wave + 3 * vx - 7 * squash, 10, .8, dt);
            double vertical = lift.Step(Clamp(-6 * vy - .35 * nod.V, 7), 11, .75, dt);
            double tufts = curl.Step(-1.75 * sway - .78 * inertia + 64 * squash - 1.6 * vertical, 12.2, .45, dt);
            double soft = ears.Step(pose.ears + 50 * squash - (hovering ? 6.5 : 0) + .12 * roll.V, 15.5, .74, dt);
            double front = fringe.Step(-x * .85 + .36 * wave + .34 * inertia, 11.2, .74, dt);
            double clip = pin.Step(-.9 * sway + 25 * squash, 13.5, .58, dt);
            double left = lockL.Step(front + .14 * fringe.V + 1.15 * wave + .48 * inertia, 8.4, .61, dt);
            double right = lockR.Step(front + .14 * fringe.V + Sin(t * 1.79 + .72) + .46 * inertia, 9.0, .6, dt);
            double jx = Clamp(jellyX.Step(-.18 * eyeX.V - .08 * inertia, 25, .42, dt), 1.35);
            double jy = Clamp(jellyY.Step(-.18 * eyeY.V + .45 * bounce.V + (1 - blink) * .8, 25, .42, dt), 1.35);
            Move("root", 0, bob, wave * (.54 - .39 * quiet), 1 + .58 * squash, 1 - squash);
            Move("orbit", 0, -bob, t * 6, 1, 1, id == "levitate" ? .4 : .12);
            desk = Mix(priorDesk, pose.seated ? 1 : 0, armBlend);
            Move("back", -.8 * x, vertical * .35 - 1.2 * y, sway, 1, 1 - .12 * desk);
            Move("tailL", -.6 * x, vertical - .8 * y, leftTip, 1, 1 - .15 * desk);
            Move("tailR", -.6 * x, vertical - .8 * y, rightTip, 1, 1 - .15 * desk);
            Move("shoulders", 1.65 * torso, 1.35 * breath + vertical * .15, tilt + 1.1 * torso);
            // Slide the crop from y=300 to y=244 while the outfit stays anchored.
            Move("outfitFrame", 0, -56 * desk);
            Move("body", 1.2 * torso, breath * .86 + 56 * desk, .65 * torso, 1 - .007 * breath - .018 * torso * torso, 1 - .014 * breath);
            Move("neck", 1.65 * x, .9 * breath);
            Move("head", headX, headY, headAngle, headWidth, headHeight);
            Move("ringlets", headX, headY, headAngle, headWidth, headHeight);
            Move("bunL", -2.4 + 1.4 * x, clip * .28 - 1.4 * y, sway - 27 * squash, 1.04 + .045 * x, 1.04);
            Move("bunR", 2.4 + 1.4 * x, -clip * .28 - 1.4 * y, sway + 27 * squash, 1.04 - .045 * x, 1.04);
            double twL = rightEar ? 0 : twitch, twR = rightEar ? twitch : 0;
            Move("earL", -2.2 + 1.2 * x, -1.8 * y, -soft + twL, 1.04 + .05 * x, 1 + .012 * Math.Abs(twL));
            Move("earR", 2.2 + 1.2 * x, -1.8 * y, soft - twR, 1.04 - .05 * x, 1 + .012 * Math.Abs(twR));
            Move("curl", 0, vertical * .26 - .6 * y, tufts);
            Move("face", 0, 0, 0, (id == "boba" ? 1.042 : 1.012) - .014 * x * x);
            double pink = warmth.Step(hot ? 1 : pose.blush, 18, 1, dt);
            Move("blush", 0, 0, 0, 1, 1, pink);
            Move("shy", 0, 0, 0, 1, 1, Ease((pink - .71) / .29));
            bool closed = pose.eyes == "sleep" || pose.eyes == "happy" || pose.eyes == "squeeze"
                || pose.eyes == "squint" || pose.eyes == "flat";
            double lid = closed || pose.eyes == "spiral" ? 1 : blink;
            double slant = pose.brow == "angry" ? 13 : pose.brow == "smug" ? -3 : 0;
            double lidR = pose.eyes == "wink" ? 1 : lid;
            double nearFarL = 1.035 + .04 * x - .028 * x * x;
            double nearFarR = 1.035 - .04 * x - .028 * x * x;
            Move("eyeL", .8 * x * x, 0, slant, nearFarL, lid);
            Move("eyeR", -.8 * x * x, 0, -slant, nearFarR, lidR);
            Move("pupilL", 3.4 * gazeX, 2.4 * gazeY / lid, 0, 1, 1 / lid);
            Move("pupilR", -3.4 * gazeX, 2.4 * gazeY / lidR, 0, 1, 1 / lidR);
            Move("shineL", jx, jy, 0, 1 + .03 * Math.Abs(jx), 1 - .025 * Math.Abs(jy));
            Move("shineR", -jx, jy, 0, 1 + .03 * Math.Abs(jx), 1 - .025 * Math.Abs(jy));
            Move("lashL", .8 * x * x, 0, 0, nearFarL, 1, Lash("eyeL", lid));
            Move("lashR", -.8 * x * x, 0, 0, nearFarR, 1, Lash("eyeR", lidR));
            Move("spinL", 0, 0, 130 * time);
            Move("spinR", 0, 0, -130 * time);
            double brow = pose.brow == "sad" ? -16 : pose.brow == "focus" ? 5 : pose.brow == "angry" ? 21 : 0;
            double high = (pose.brow == "up" ? -4 : pose.brow == "angry" ? 4.5 : -1) + (1 - blink) * 1.1;
            Move("browL", 0, high, brow);
            Move("browR", 0, pose.brow == "smug" ? -4.5 + (1 - blink) * .8 : high + breath * .3, pose.brow == "smug" ? 9 : -brow);
            double syllable = time - spokenAt;
            bool speaking = time >= pauseUntil && time < speechUntil && id != "boba" && id != "fire" && id != "nap_bubble";
            double voice = speech.Step(speaking ? .6 + .32 * Sin(syllable * 29) + .08 * Sin(syllable * 13) : 0, 38, .82, dt);
            double talking = Ease(voice / .32);
            Move("mouth", 1, 0, 0, 1 - .02 * x * x, id == "morning" || id == "shock" ? 1.38 : 1);
            // A poke can start and end while the selected pose stays "dizzy".
            bones["restMouth"].Opacity(hot ? 0 : 1 - talking);
            bones["pokeMouth"].Opacity(hot ? 1 - talking : 0);
            Move("talk", 0, 0, 0, .73 + .23 * voice, .15 + .8 * voice, talking);
            Move("lockL", -.6, vertical * .28, left, 1 + .025 * x, 1);
            Move("lockR", .6, vertical * .28, right, 1 - .025 * x, 1);
            Move("templeL", -.6, vertical * .28, left, 1 + .025 * x, 1);
            Move("templeR", .6, vertical * .28, right, 1 - .025 * x, 1);
            Move("bangs", 0, .24 * breath + .5 * y, front);
            Move("pin", -.6, .26 * clip + .4 * y, clip, (1 + .022 * wave) * (1 - .05 * x), 1 + .022 * wave);
            PlaceProps(breath, beat, age);
            Move("backArms", 0, 0, 0, 1, 1, 1, 0);
            Move("arms", 0, 0, 0, 1, 1, 1, 0);
            Move("grip", 0, 0, 0, 1, 1, 1, 0);
            double rhythm = age % timing.typeCycle;
            double tapL = 0, tapR = 0;
            if (id == "rerun")
            {
                tapL = tapR = Pulse(age % 1.92 - .2, .18, .32);
                Move("button", 0, 0, 0, 1, 1 - .18 * tapL);
            }
            else if (pose.arms == "type")
            {
                tapL = KeyLift(rhythm, timing.leftKeys);
                tapR = KeyLift(rhythm, timing.rightKeys);
            }
            PlaceArm(0, wave, breath, beat, hop, tapL);
            PlaceArm(1, wave, breath, beat, hop, tapR);
            if (id == "working")
            {
                Move("keyL", 0, -tapL, 0, 1, 1, .45 + .55 * KeyLift(rhythm - .06, timing.leftKeys));
                Move("keyR", 0, -tapR, 0, 1, 1, .45 + .55 * KeyLift(rhythm - .06, timing.rightKeys));
            }
            Move("flash", 0, 0, 0, 1, 1, .78 + .22 * Sin(t * 6));
            Move("drift", 1.7 * wave, Sin(t * 2.2) * 3);
            Move("drip", 0, 2.1 * Sin(t * 3.4));
            Move("glint", 0, 0, 4 * wave, 1 + .11 * beat, 1 + .11 * beat);
            Move("lens", 0, 0, 4 * wave);
            Move("wand", 0, 0, 9 * beat);
            Move("confetti", wave * 5, -beat * 6);
            Move("clock", 0, 0, time * 130);
            Move("fanSpinL", 0, 0, time * 180);
            Move("fanSpinR", 0, 0, time * 180);
        }
    }
}
