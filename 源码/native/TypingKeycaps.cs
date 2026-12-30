using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows.Automation;
using System.Windows.Forms;

// Only the native helper sees the legend. The parent sends layout and receives
// the same named actions as before. Never read the editor's value or selection.
internal sealed class TypingKeycaps : NativeWindow, IDisposable
{
    [DllImport("user32.dll")] private static extern bool SetProcessDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] private static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] private static extern bool ShowWindow(IntPtr window, int command);
    [DllImport("user32.dll")] private static extern bool SetWindowPos(IntPtr window, IntPtr order, int x, int y, int w, int h, uint flags);
    [DllImport("user32.dll")] private static extern bool UpdateLayeredWindow(IntPtr window, IntPtr screen,
        ref Point position, ref Size size, IntPtr source, ref Point origin, int color, ref Blend blend, int flags);
    [DllImport("gdi32.dll")] private static extern IntPtr CreateCompatibleDC(IntPtr dc);
    [DllImport("gdi32.dll")] private static extern IntPtr SelectObject(IntPtr dc, IntPtr obj);
    [DllImport("gdi32.dll")] private static extern bool DeleteObject(IntPtr obj);
    [DllImport("gdi32.dll")] private static extern bool DeleteDC(IntPtr dc);

    [StructLayout(LayoutKind.Sequential)]
    private struct Blend
    {
        public byte Operation, Flags, Opacity, PerPixelAlpha;
    }

    internal static void EnableDpiAwareness()
    {
        try { if (SetProcessDpiAwarenessContext(new IntPtr(-4))) return; }
        catch (EntryPointNotFoundException) { }
        SetProcessDPIAware();
    }

    private enum Field { Unknown, Ordinary, Password }
    private sealed class Key
    {
        public string Face;
        public long Start;
        public float Offset, Height, Speed, Drift, Phase;
    }

    private const int Capacity = 28;
    private const int Lifetime = 2720;
    // Some Win32 providers take several hundred milliseconds to answer UIA.
    private const int CheckTimeout = 650;
    private readonly Stopwatch clock = Stopwatch.StartNew();
    private readonly Random random = new Random();
    private readonly List<Key> pending = new List<Key>();
    private readonly List<Key> checking = new List<Key>();
    private readonly List<Key> flying = new List<Key>();
    private Task<Field> check;
    private int generation, checkedGeneration;
    private long checkStarted, nextCheck, blankUntil;
    private IntPtr owner;
    private bool enabled, topmost, visible;
    private Point position;
    private int side, launch;
    private byte opacity;
    private Bitmap frame;
    private Font font;

    internal TypingKeycaps()
    {
        // Popup, layered, click-through, omitted from Alt+Tab and never activated.
        CreateHandle(new CreateParams {
            Caption = "LineDogTypingKeycaps", Style = unchecked((int)0x80000000),
            ExStyle = 0x80000 | 0x20 | 0x80 | 0x08000000
        });
    }

    internal void Position(string line)
    {
        string[] parts = line.Split(' ');
        double[] values = new double[5];
        enabled = parts.Length == values.Length;
        for (int i = 0; enabled && i < values.Length; ++i)
            enabled = double.TryParse(parts[i], NumberStyles.Float, CultureInfo.InvariantCulture, out values[i])
                && !double.IsInfinity(values[i]) && !double.IsNaN(values[i]);
        if (!enabled || values[2] <= 0 || values[3] <= 0)
        {
            enabled = false;
            Clear();
            return;
        }

        var anchor = new Point((int)values[0], (int)values[1]);
        int nextSide = (int)Math.Round(Math.Max(16, Math.Min(72, 21 * values[2])));
        if (nextSide != side)
        {
            Clear();
            if (frame != null) frame.Dispose();
            if (font != null) font.Dispose();
            side = nextSide;
            frame = new Bitmap(side * 10, side * 10, PixelFormat.Format32bppPArgb);
            font = new Font("Segoe UI", side * 0.64f, FontStyle.Bold, GraphicsUnit.Pixel);
        }
        Rectangle area = Screen.FromPoint(anchor).WorkingArea;
        int left = Math.Max(area.Left, Math.Min(area.Right - frame.Width, anchor.X - frame.Width / 2));
        int top = anchor.Y - frame.Height;
        if (top < area.Top) top = anchor.Y + side * 4;
        position = new Point(left, Math.Max(area.Top, Math.Min(area.Bottom - frame.Height, top)));
        launch = Math.Max(side * 2, Math.Min(frame.Width - side * 2, anchor.X - left));
        opacity = (byte)Math.Round(Math.Min(1, values[3]) * 255);
        topmost = values[4] == 1;
        if (visible) Place();
    }

    private void Place()
    {
        // SWP_NOACTIVATE | SWP_SHOWWINDOW
        SetWindowPos(Handle, new IntPtr(topmost ? -1 : -2), position.X, position.Y, frame.Width, frame.Height, 0x50);
        visible = true;
    }

    private void Clear()
    {
        ++generation;
        owner = IntPtr.Zero;
        pending.Clear();
        checking.Clear();
        flying.Clear();
        blankUntil = 0;
        if (visible) ShowWindow(Handle, 0);
        visible = false;
    }

    private static string Legend(ushort key)
    {
        if (key == 0x20) return "\u2423";
        if (key >= 0x30 && key <= 0x39 || key >= 0x41 && key <= 0x5A) return ((char)key).ToString();
        if (key >= 0x60 && key <= 0x69) return (key - 0x60).ToString();
        if (key >= 0x6A && key <= 0x6F) return "*+,-./"[key - 0x6A].ToString();
        if (key >= 0xBA && key <= 0xC0) return ";=,-./`"[key - 0xBA].ToString();
        if (key >= 0xDB && key <= 0xDE) return "[\\]'"[key - 0xDB].ToString();
        return key == 0xE2 ? "\\" : null;
    }

    internal void Press(ushort key)
    {
        if (!enabled) return;
        IntPtr foreground = GetForegroundWindow();
        if (foreground != owner) Clear();
        if (foreground == IntPtr.Zero) return;
        owner = foreground;
        string face = Legend(key);
        if (face == null) return;
        if (pending.Count == Capacity) pending.RemoveAt(0);
        pending.Add(new Key { Face = face, Start = clock.ElapsedMilliseconds });
        StartCheck();
    }

    private static Field CheckField()
    {
        try
        {
            var request = new CacheRequest();
            request.Add(AutomationElement.HasKeyboardFocusProperty);
            request.Add(AutomationElement.IsPasswordProperty);
            AutomationElement focused;
            using (request.Activate()) focused = AutomationElement.FocusedElement;
            if (focused == null || !focused.Cached.HasKeyboardFocus) return Field.Unknown;
            object password = focused.GetCachedPropertyValue(AutomationElement.IsPasswordProperty, true);
            if (password is bool) return (bool)password ? Field.Password : Field.Ordinary;
        }
        catch (Exception) { /* An unavailable accessibility provider cannot approve a legend. */ }
        return Field.Unknown;
    }

    private void StartCheck()
    {
        if (check != null) return;
        checkedGeneration = generation;
        checkStarted = clock.ElapsedMilliseconds;
        nextCheck = checkStarted + 100;
        // A check can only approve keys already received when it started.
        checking.AddRange(pending);
        pending.Clear();
        check = Task.Run((Func<Field>)CheckField);
    }

    internal void Tick()
    {
        if (owner != IntPtr.Zero && GetForegroundWindow() != owner) Clear();
        long now = clock.ElapsedMilliseconds;
        if (check != null && check.IsCompleted)
        {
            Field field = check.Result;
            check = null;
            if (checkedGeneration == generation && now - checkStarted <= CheckTimeout)
            {
                if (field != Field.Ordinary) flying.Clear();
                if (field != Field.Password) blankUntil = 0;
                foreach (Key key in checking)
                {
                    if (now - key.Start > CheckTimeout) continue;
                    if (field == Field.Password) blankUntil = now + 850;
                    if (field == Field.Ordinary) Launch(key);
                }
            }
            else flying.Clear();
            checking.Clear();
        }
        pending.RemoveAll(key => now - key.Start > CheckTimeout);
        flying.RemoveAll(key => now - key.Start >= Lifetime);
        if (check != null && now - checkStarted > CheckTimeout)
        {
            checking.Clear();
            flying.Clear();
        }
        if (pending.Count > 0 || (flying.Count > 0 && now >= nextCheck)) StartCheck();
        if (flying.Count > 0 || now < blankUntil) Draw(now);
        else if (visible)
        {
            ShowWindow(Handle, 0);
            visible = false;
        }
    }

    private void Launch(Key key)
    {
        if (flying.Count == Capacity) flying.RemoveAt(0);
        long now = clock.ElapsedMilliseconds;
        // Begin each verified key's flight at its actual display time, not while UIA is checking it.
        key.Start = now;
        key.Drift = (float)(random.NextDouble() * 3 - 1.5);
        key.Speed = (float)(1.7 + random.NextDouble() * 1.1);
        key.Phase = (float)(random.NextDouble() * 2 * Math.PI);
        float center = launch / (float)side;
        float origin = center + (float)(random.NextDouble() * 1.2 - 0.6);
        float phase = (float)(random.NextDouble() * 2 * Math.PI);
        PointF best = new PointF(center, 0.85f);
        float bestClearance = -1;
        // Search outward in a loose spiral instead of starting every character in the same spot.
        // Evaluate already flying keys at this moment so bursts received together also separate.
        for (int i = 0; i < 120; ++i)
        {
            float radius = 0.35f * (float)Math.Sqrt(i);
            float angle = phase + i * 2.399963f;
            var point = new PointF(
                Math.Max(1, Math.Min(frame.Width / (float)side - 1, origin + (float)Math.Cos(angle) * radius)),
                0.85f + (float)Math.Abs(Math.Sin(angle)) * radius * 0.82f);
            float clearance = float.MaxValue;
            foreach (Key other in flying)
            {
                PointF occupied = FlightPoint(other, now);
                clearance = Math.Min(clearance, Math.Max(Math.Abs(occupied.X - point.X), Math.Abs(occupied.Y - point.Y)));
            }
            if (clearance > bestClearance) { best = point; bestClearance = clearance; }
            if (clearance >= 1.18f) break;
        }
        key.Offset = best.X - center - (float)Math.Sin(key.Phase) * 0.35f;
        key.Height = best.Y;
        flying.Add(key);
    }

    private PointF FlightPoint(Key key, long now)
    {
        float age = Math.Max(0, (now - key.Start) / 1000f);
        float wave = (float)Math.Sin(key.Phase + age * 3);
        float x = launch / (float)side + key.Offset + key.Drift * age + wave * 0.35f;
        return new PointF(Math.Max(1, Math.Min(frame.Width / (float)side - 1, x)), key.Height + age * key.Speed);
    }

    private void Draw(long now)
    {
        using (Graphics g = Graphics.FromImage(frame))
        {
            g.Clear(Color.Transparent);
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.AntiAliasGridFit;
            foreach (Key key in flying)
            {
                float age = (now - key.Start) / 1000f;
                float wave = (float)Math.Sin(key.Phase + age * 3);
                PointF point = FlightPoint(key, now);
                g.TranslateTransform(point.X * side, frame.Height - side * point.Y);
                g.RotateTransform(6 * wave);
                PaintKey(g, key.Face, Math.Min(1, (Lifetime - now + key.Start) / 380f));
                g.ResetTransform();
            }
            if (now < blankUntil)
            {
                g.TranslateTransform(launch, frame.Height - side);
                PaintKey(g, "", Math.Min(1, (blankUntil - now) / 150f));
            }
        }
        Present();
    }

    private void PaintKey(Graphics g, string face, float alpha)
    {
        int a = (int)(255 * alpha);
        float half = side / 2f;
        float radius = side * 0.23f;
        using (var shape = new GraphicsPath())
        using (var fill = new SolidBrush(Color.FromArgb(a, 255, 251, 240)))
        using (var ink = new SolidBrush(Color.FromArgb(a, 48, 38, 33)))
        using (var border = new Pen(ink, Math.Max(1, side * 0.07f)))
        using (var center = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center })
        {
            shape.AddArc(-half, -half, radius * 2, radius * 2, 180, 90);
            shape.AddArc(half - radius * 2, -half, radius * 2, radius * 2, 270, 90);
            shape.AddArc(half - radius * 2, half - radius * 2, radius * 2, radius * 2, 0, 90);
            shape.AddArc(-half, half - radius * 2, radius * 2, radius * 2, 90, 90);
            shape.CloseFigure();
            g.FillPath(fill, shape);
            g.DrawPath(border, shape);
            g.DrawString(face, font, ink, PointF.Empty, center);
        }
    }

    private void Present()
    {
        var blend = new Blend { Opacity = opacity, PerPixelAlpha = 1 };
        Point origin = Point.Empty;
        Size size = frame.Size;
        IntPtr bitmap = frame.GetHbitmap(Color.FromArgb(0));
        IntPtr dc = CreateCompatibleDC(IntPtr.Zero);
        IntPtr previous = SelectObject(dc, bitmap);
        try
        {
            if (UpdateLayeredWindow(Handle, IntPtr.Zero, ref position, ref size, dc, ref origin, 0, ref blend, 2) && !visible)
                Place();
        }
        finally
        {
            SelectObject(dc, previous);
            DeleteObject(bitmap);
            DeleteDC(dc);
        }
    }

    public void Dispose()
    {
        DestroyHandle();
        if (frame != null) frame.Dispose();
        if (font != null) font.Dispose();
    }
}
