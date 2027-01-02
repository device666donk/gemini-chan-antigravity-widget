using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Text;
using System.Web.Script.Serialization;

namespace GeminiChanWidget
{
    public class QuotaBucketInfo
    {
        public string Id = "";
        public string Name = "";
        public string GroupName = "";
        public double RemainingPercent = 100;
        public double UsedPercent = 0;
        public string ResetCountdown = "--";
        public string Level = "quota_abundant";
    }

    public class WidgetSnapshot
    {
        public bool Ok;
        public bool Live;
        public bool DemoMode;
        public string DemoPreset = "abundant";
        public string Mode = "demo";
        public string HubRole = "standalone";
        public string SourceLabel = "连接本地挂件中心...";
        public string AccountTier = "";
        public string FetchedTime = "--:--";

        public bool AutoLaunchDesktop = true;
        public bool LaunchOnStartup = false;
        public bool InstalledInPluginsDir = false;
        public bool OnlyInAntigravity = true;
        public double AnchorX = 0.96;
        public double AnchorY = 0.95;

        public QuotaBucketInfo Primary;
        public QuotaBucketInfo Secondary;
        public QuotaBucketInfo Gemini5h;
        public QuotaBucketInfo GeminiWeekly;
        public List<QuotaBucketInfo> AllBuckets = new List<QuotaBucketInfo>();

        public string PersonaId = "energetic";
        public string PersonaName = "元气哈基米";
        public string PersonaBadge = "元气猫娘";
        public string PersonaAccent = "#A78BFA";
        public int PetCount;
        public int FeedCount;
        public int AffectionLevel = 1;
        public string AffectionTitle = "初遇契约";

        public string Sticker = "levitate";
        public string MoodCategory = "";
        public long MoodUpdatedAt;
        public bool MoodSilent;
        public bool Use25DRig = true;
        public string SpeechText = "正在唤醒 Gemini 娘…";
        public string Motion = "float";
        public string MoodBadge = "启动中";

        public bool Topmost = true;
        public bool Compact = false;
        public bool? HideQuota = null;
        public bool ShowBubble = true;
        public bool AutoHideFullscreen = false;
        public double Scale = 1.0;
        public double Opacity = 0.98;
        public double? SavedLeft;
        public double? SavedTop;
        public int QuotaPollSec = 30;
        public int ActivityPollSec = 3;
        public int WidgetPollSec = 2;
        public int IdleCozyMin = 10;
        public int WorkCareMin = 45;
        public int BubbleHoldSec = 5;
        public int PositionSeq = 0;
        public string ThemeId = null;
        public string FocusStatus = "idle";
        public double FocusRemainingMs = 0;
        public string FocusLabel = "";
    }

    public static class HubClient
    {
        private static readonly JavaScriptSerializer Serializer = new JavaScriptSerializer { MaxJsonLength = 8 * 1024 * 1024 };

        public static bool CheckHealth(string baseUrl)
        {
            try
            {
                var req = (HttpWebRequest)WebRequest.Create(baseUrl + "/healthz");
                req.Method = "GET";
                req.Timeout = 700;
                req.Proxy = null;
                using (var resp = (HttpWebResponse)req.GetResponse())
                {
                    return resp.StatusCode == HttpStatusCode.OK;
                }
            }
            catch
            {
                return false;
            }
        }

        public static WidgetSnapshot FetchState(string baseUrl, bool refresh)
        {
            string url = baseUrl + (refresh ? "/api/state?refresh=1" : "/api/state");
            string json = HttpGet(url, 3800);
            if (string.IsNullOrEmpty(json)) return null;
            return ParseState(json);
        }

        public static WidgetSnapshot PostJsonAndFetchState(string baseUrl, string path, Dictionary<string, object> payload)
        {
            string body = Serializer.Serialize(payload ?? new Dictionary<string, object>());
            string resp = HttpPost(baseUrl + path, body, 3500);
            if (string.IsNullOrEmpty(resp)) return null;
            var snap = ParseState(resp);
            if (snap != null && snap.Primary != null) return snap;
            return FetchState(baseUrl, false);
        }

        public static void PostFireAndForget(string baseUrl, string path, Dictionary<string, object> payload)
        {
            try
            {
                string body = Serializer.Serialize(payload ?? new Dictionary<string, object>());
                HttpPost(baseUrl + path, body, 1500);
            }
            catch
            {
                // ignore
            }
        }

        private static string HttpGet(string url, int timeoutMs)
        {
            try
            {
                var req = (HttpWebRequest)WebRequest.Create(url);
                req.Method = "GET";
                req.Timeout = timeoutMs;
                req.ReadWriteTimeout = timeoutMs;
                req.Proxy = null;
                using (var resp = (HttpWebResponse)req.GetResponse())
                using (var stream = resp.GetResponseStream())
                using (var reader = new StreamReader(stream, Encoding.UTF8))
                {
                    return reader.ReadToEnd();
                }
            }
            catch
            {
                return null;
            }
        }

        private static string HttpPost(string url, string jsonBody, int timeoutMs)
        {
            try
            {
                byte[] bytes = Encoding.UTF8.GetBytes(jsonBody);
                var req = (HttpWebRequest)WebRequest.Create(url);
                req.Method = "POST";
                req.ContentType = "application/json; charset=utf-8";
                req.ContentLength = bytes.Length;
                req.Timeout = timeoutMs;
                req.ReadWriteTimeout = timeoutMs;
                req.Proxy = null;
                using (var reqStream = req.GetRequestStream())
                {
                    reqStream.Write(bytes, 0, bytes.Length);
                }
                using (var resp = (HttpWebResponse)req.GetResponse())
                using (var stream = resp.GetResponseStream())
                using (var reader = new StreamReader(stream, Encoding.UTF8))
                {
                    return reader.ReadToEnd();
                }
            }
            catch
            {
                return null;
            }
        }

        private static Dictionary<string, object> AsDict(object obj)
        {
            return obj as Dictionary<string, object>;
        }

        private static string GetStr(Dictionary<string, object> d, string key, string fallback)
        {
            object v;
            if (d != null && d.TryGetValue(key, out v) && v != null)
            {
                return Convert.ToString(v);
            }
            return fallback;
        }

        private static bool GetBool(Dictionary<string, object> d, string key, bool fallback)
        {
            object v;
            if (d != null && d.TryGetValue(key, out v) && v != null)
            {
                try { return Convert.ToBoolean(v); } catch { }
            }
            return fallback;
        }

        private static bool? GetNullableBool(Dictionary<string, object> d, string key)
        {
            object v;
            if (d != null && d.TryGetValue(key, out v) && v != null)
            {
                try { return Convert.ToBoolean(v); } catch { }
            }
            return null;
        }

        private static double GetDouble(Dictionary<string, object> d, string key, double fallback)
        {
            object v;
            if (d != null && d.TryGetValue(key, out v) && v != null)
            {
                try { return Convert.ToDouble(v); } catch { }
            }
            return fallback;
        }

        private static double? GetNullableDouble(Dictionary<string, object> d, string key)
        {
            object v;
            if (d != null && d.TryGetValue(key, out v) && v != null)
            {
                try { return Convert.ToDouble(v); } catch { }
            }
            return null;
        }

        private static int GetInt(Dictionary<string, object> d, string key, int fallback)
        {
            object v;
            if (d != null && d.TryGetValue(key, out v) && v != null)
            {
                try { return Convert.ToInt32(v); } catch { }
            }
            return fallback;
        }

        private static QuotaBucketInfo ParseBucket(Dictionary<string, object> d, string groupName)
        {
            if (d == null) return null;
            return new QuotaBucketInfo
            {
                Id = GetStr(d, "id", GetStr(d, "model", "")),
                Name = GetStr(d, "name", GetStr(d, "label", "Model Quota")),
                GroupName = GetStr(d, "groupName", groupName ?? ""),
                RemainingPercent = GetDouble(d, "remainingPercent", 100),
                UsedPercent = GetDouble(d, "usedPercent", 0),
                ResetCountdown = GetStr(d, "resetCountdown", "--"),
                Level = GetStr(d, "level", "quota_abundant"),
            };
        }

        private static WidgetSnapshot ParseState(string json)
        {
            try
            {
                var root = Serializer.DeserializeObject(json) as Dictionary<string, object>;
                if (root == null) return null;
                var snap = new WidgetSnapshot();
                snap.Ok = GetBool(root, "ok", true);
                snap.HubRole = GetStr(root, "hubRole", "standalone");

                object persObj;
                if (root.TryGetValue("persistence", out persObj))
                {
                    var pers = AsDict(persObj);
                    if (pers != null)
                    {
                        snap.AutoLaunchDesktop = GetBool(pers, "autoLaunchDesktop", true);
                        snap.LaunchOnStartup = GetBool(pers, "launchOnStartup", false);
                        snap.InstalledInPluginsDir = GetBool(pers, "installedInPluginsDir", false);
                    }
                }

                object qObj;
                if (root.TryGetValue("quota", out qObj))
                {
                    var q = AsDict(qObj);
                    if (q != null)
                    {
                        snap.Live = GetBool(q, "live", false);
                        snap.DemoMode = GetBool(q, "demoMode", false);
                        snap.DemoPreset = GetStr(q, "demoPreset", "abundant");
                        snap.Mode = GetStr(q, "mode", "demo");
                        snap.SourceLabel = GetStr(q, "sourceLabel", "反重力挂件");

                        string fetchedAt = GetStr(q, "fetchedAt", "");
                        DateTime dt;
                        if (!string.IsNullOrEmpty(fetchedAt) && DateTime.TryParse(fetchedAt, out dt))
                        {
                            snap.FetchedTime = dt.ToLocalTime().ToString("HH:mm:ss");
                        }

                        object accObj;
                        if (q.TryGetValue("account", out accObj))
                        {
                            var acc = AsDict(accObj);
                            snap.AccountTier = GetStr(acc, "tier", GetStr(acc, "planName", ""));
                        }

                        object pObj;
                        if (q.TryGetValue("primary", out pObj))
                        {
                            snap.Primary = ParseBucket(AsDict(pObj), "Gemini");
                        }
                        object sObj;
                        if (q.TryGetValue("secondary", out sObj))
                        {
                            snap.Secondary = ParseBucket(AsDict(sObj), "Claude & GPT");
                        }
                        object g5Obj;
                        if (q.TryGetValue("gemini5h", out g5Obj))
                        {
                            snap.Gemini5h = ParseBucket(AsDict(g5Obj), "Gemini");
                        }
                        object gwObj;
                        if (q.TryGetValue("geminiWeekly", out gwObj))
                        {
                            snap.GeminiWeekly = ParseBucket(AsDict(gwObj), "Gemini");
                        }

                        object gObj;
                        if (q.TryGetValue("groups", out gObj) && gObj is IEnumerable)
                        {
                            foreach (var gi in (IEnumerable)gObj)
                            {
                                var gd = AsDict(gi);
                                string gName = GetStr(gd, "name", "");
                                object bList;
                                if (gd != null && gd.TryGetValue("buckets", out bList) && bList is IEnumerable)
                                {
                                    foreach (var bi in (IEnumerable)bList)
                                    {
                                        var b = ParseBucket(AsDict(bi), gName);
                                        if (b != null) snap.AllBuckets.Add(b);
                                    }
                                }
                            }
                        }

                        if (snap.AllBuckets.Count == 0)
                        {
                            object mObj;
                            if (q.TryGetValue("models", out mObj) && mObj is IEnumerable)
                            {
                                foreach (var mi in (IEnumerable)mObj)
                                {
                                    var b = ParseBucket(AsDict(mi), "");
                                    if (b != null) snap.AllBuckets.Add(b);
                                }
                            }
                        }
                    }
                }

                object pRoot;
                if (root.TryGetValue("persona", out pRoot))
                {
                    var p = AsDict(pRoot);
                    if (p != null)
                    {
                        snap.PersonaId = GetStr(p, "personaId", snap.PersonaId);
                        snap.PersonaName = GetStr(p, "personaName", snap.PersonaName);
                        snap.PersonaBadge = GetStr(p, "personaBadge", snap.PersonaBadge);
                        snap.PersonaAccent = GetStr(p, "personaAccent", snap.PersonaAccent);
                        snap.PetCount = GetInt(p, "petCount", 0);
                        snap.FeedCount = GetInt(p, "feedCount", 0);

                        object affObj;
                        if (p.TryGetValue("affection", out affObj))
                        {
                            var aff = AsDict(affObj);
                            snap.AffectionLevel = GetInt(aff, "level", 1);
                            snap.AffectionTitle = GetStr(aff, "title", "初遇契约");
                        }

                        object moodObj;
                        if (p.TryGetValue("mood", out moodObj))
                        {
                            var m = AsDict(moodObj);
                            snap.Sticker = GetStr(m, "sticker", snap.Sticker);
                            snap.MoodCategory = GetStr(m, "category", "");
                            snap.MoodUpdatedAt = (long)GetDouble(m, "updatedAt", 0);
                            snap.MoodSilent = GetBool(m, "silent", false);
                            snap.SpeechText = GetStr(m, "text", snap.SpeechText);
                            snap.Motion = GetStr(m, "motion", snap.Motion);
                            snap.MoodBadge = GetStr(m, "badge", snap.MoodBadge);
                        }
                    }
                }

                object setObj;
                if (root.TryGetValue("settings", out setObj))
                {
                    var s = AsDict(setObj);
                    if (s != null)
                    {
                        snap.Topmost = GetBool(s, "topmost", true);
                        snap.Use25DRig = GetBool(s, "use25DRig", true);
                        snap.Compact = GetBool(s, "compact", false);
                        snap.HideQuota = GetNullableBool(s, "hideQuota");
                        snap.ShowBubble = GetBool(s, "showBubble", true);
                        snap.AutoHideFullscreen = GetBool(s, "autoHideFullscreen", false);
                        snap.OnlyInAntigravity = GetBool(s, "onlyInAntigravity", true);
                        snap.AnchorX = GetDouble(s, "anchorX", 0.96);
                        snap.AnchorY = GetDouble(s, "anchorY", 0.95);
                        snap.Scale = GetDouble(s, "scale", 1.0);
                        snap.Opacity = GetDouble(s, "opacity", 0.98);
                        snap.SavedLeft = GetNullableDouble(s, "left");
                        snap.SavedTop = GetNullableDouble(s, "top");
                        snap.QuotaPollSec = GetInt(s, "quotaPollSec", 30);
                        snap.ActivityPollSec = GetInt(s, "activityPollSec", 3);
                        snap.WidgetPollSec = GetInt(s, "widgetPollSec", 2);
                        snap.IdleCozyMin = GetInt(s, "idleCozyMin", 10);
                        snap.WorkCareMin = GetInt(s, "workCareMin", 45);
                        snap.BubbleHoldSec = GetInt(s, "bubbleHoldSec", 5);
                        snap.PositionSeq = GetInt(s, "positionSeq", 0);
                        snap.ThemeId = GetStr(s, "themeId", null);
                    }
                }

                object focusObj;
                if (root.TryGetValue("focus", out focusObj))
                {
                    var f = AsDict(focusObj);
                    if (f != null)
                    {
                        snap.FocusStatus = GetStr(f, "status", "idle");
                        snap.FocusRemainingMs = GetDouble(f, "remainingMs", 0);
                        snap.FocusLabel = GetStr(f, "label", "");
                    }
                }

                return snap;
            }
            catch
            {
                return null;
            }
        }
    }
}
