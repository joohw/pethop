param(
    [Parameter(Mandatory = $true)]
    [int]$ExcludedProcessId
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class VisibleWindowScanner
{
    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [StructLayout(LayoutKind.Sequential)]
    public struct RECT
    {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    public sealed class WindowRect
    {
        public int x;
        public int y;
        public int width;
        public int height;
        public string title;
    }

    [DllImport("user32.dll")]
    private static extern bool EnumWindows(EnumWindowsProc callback, IntPtr extraData);

    [DllImport("user32.dll")]
    private static extern bool IsWindowVisible(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);

    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetClassName(IntPtr hWnd, StringBuilder text, int count);

    [DllImport("dwmapi.dll")]
    private static extern int DwmGetWindowAttribute(IntPtr hWnd, int attribute, out int value, int size);

    public static List<WindowRect> Scan(int excludedProcessId)
    {
        var result = new List<WindowRect>();
        EnumWindows((hWnd, _) =>
        {
            if (!IsWindowVisible(hWnd)) return true;

            uint processId;
            GetWindowThreadProcessId(hWnd, out processId);
            if (processId == excludedProcessId) return true;

            int cloaked;
            if (DwmGetWindowAttribute(hWnd, 14, out cloaked, sizeof(int)) == 0 && cloaked != 0) return true;

            var className = new StringBuilder(256);
            GetClassName(hWnd, className, className.Capacity);
            var cls = className.ToString();
            if (cls == "Progman" || cls == "WorkerW" || cls == "Shell_TrayWnd" ||
                cls == "Shell_SecondaryTrayWnd" || cls == "ApplicationFrameInputSinkWindow") return true;

            RECT rect;
            if (!GetWindowRect(hWnd, out rect)) return true;
            int width = rect.Right - rect.Left;
            int height = rect.Bottom - rect.Top;
            if (width < 80 || height < 40) return true;

            var titleText = new StringBuilder(512);
            GetWindowText(hWnd, titleText, titleText.Capacity);
            var title = titleText.ToString();
            if (String.IsNullOrWhiteSpace(title)) return true;

            result.Add(new WindowRect {
                x = rect.Left,
                y = rect.Top,
                width = width,
                height = height,
                title = title
            });
            return true;
        }, IntPtr.Zero);
        return result;
    }
}
'@

[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)

while ($true) {
    try {
        $windows = [VisibleWindowScanner]::Scan($ExcludedProcessId)
        [Console]::WriteLine(($windows | ConvertTo-Json -Compress -Depth 3))
    }
    catch {
        [Console]::WriteLine('[]')
    }
    Start-Sleep -Milliseconds 650
}
