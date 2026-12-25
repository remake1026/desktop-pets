using System;
using System.Collections.Generic;

internal static class KeyboardShortcutsTests
{
    private static int Main()
    {
        var events = new List<string>();
        var keys = new KeyboardShortcuts(events.Add);
        keys.Handle(0x0D, 0); keys.Handle(0x0D, 0); keys.Handle(0x0D, 1);
        keys.Handle(0x0D, 2); keys.Handle(0x0D, 3); // Numpad Enter
        keys.Handle(0x53, 0); keys.Handle(0x53, 1); // Plain S types.
        keys.Handle(0x11, 0); keys.Handle(0x53, 0); keys.Handle(0x53, 0);
        keys.Handle(0x11, 1); keys.Handle(0x53, 1); // Releasing Ctrl finishes chord.
        keys.Handle(0x11, 2); keys.Handle(0x53, 0); keys.Handle(0x53, 1); keys.Handle(0x11, 3);
        keys.Handle(0x5A, 0); keys.Handle(0x5A, 1); // Plain Z types.
        keys.Handle(0xA2, 0); keys.Handle(0x5A, 0); keys.Handle(0x5A, 0);
        keys.Handle(0xA2, 1); keys.Handle(0x5A, 1); // Releasing Ctrl finishes chord.
        keys.Handle(0xA3, 0); keys.Handle(0x5A, 0); keys.Handle(0x5A, 1); keys.Handle(0xA3, 1);
        keys.Handle(0x41, 0); keys.Handle(0x41, 1); // Plain A types.
        keys.Handle(0x2E, 2); keys.Handle(0x2E, 2); keys.Handle(0x2E, 3); // Delete and auto-repeat.
        keys.Handle(0x2E, 0); keys.Handle(0x2E, 1); // Numpad Delete (Num Lock off).
        keys.Handle(0x08, 0); keys.Handle(0x08, 0); keys.Handle(0x08, 1); // Backspace and auto-repeat.
        keys.Handle(0x2E, 2); keys.Handle(0x08, 0); keys.Handle(0x2E, 3); keys.Handle(0x08, 1); // Release only after both keys are up.
        var expected = "send-down,send-up,send-down,send-up,typing-down,typing-up,good-down,good-up,good-down,good-up,typing-down,typing-up,undo-down,undo-up,undo-down,undo-up,typing-down,typing-up,delete-down,delete-up,delete-down,delete-up,delete-down,delete-up,delete-down,delete-up";
        if (String.Join(",", events) != expected) throw new Exception("Shortcut transition mismatch: " + String.Join(",", events));
        events.Clear();
        foreach (ushort key in new ushort[] {0x41, 0x39, 0x20, 0xBE, 0x60}) {
            keys.Handle(key, 0); keys.Handle(key, 0); keys.Handle(key, 1);
        }
        foreach (ushort modifier in new ushort[] {0x11, 0x12, 0x5B}) {
            keys.Handle(modifier, 0); keys.Handle(0x41, 0); keys.Handle(0x41, 1); keys.Handle(modifier, 1);
        }
        keys.Handle(0x25, 0); keys.Handle(0x25, 1);
        if (events.Count != 10 || events.Exists(x => !x.StartsWith("typing-"))) throw new Exception("Typing classification failed");
        events.Clear();
        keys.Handle(0x41, 0); keys.Handle(0x42, 0); keys.Handle(0x41, 1); keys.Handle(0x42, 1);
        if (String.Join(",", events) != "typing-down,typing-down,typing-up") throw new Exception("Overlapping keys");
        Console.WriteLine("PASS: Enter, Ctrl+S, Ctrl+Z, Delete/Backspace, simultaneous holds, repeat suppression, key release");
        return 0;
    }
}
