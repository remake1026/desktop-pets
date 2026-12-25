import AppKit
import Carbon
import Foundation

// Read-only global input bridge for macOS. It writes the same event names as
// the Windows listener so the Electron and renderer code stay shared.
final class MacInputListener {
    let keycaps: TypingKeycaps
    private var commandPressed = false
    private var sPressed = false
    private var zPressed = false
    private var textKeys = Set<UInt16>()
    private var returnKeys = Set<UInt16>()
    private var deleteKeys = Set<UInt16>()
    private var activeEffects = Set<String>()
    private var passwordObserver: PasswordObserver?
    private var nextTypingPulse: TimeInterval = 0
    private var keyboardMonitor: Any?
    private var keyboardTap: CFMachPort?
    private var scrollMonitor: Any?

    init(monitor: Bool = true, keycaps: TypingKeycaps = TypingKeycaps()) {
        self.keycaps = keycaps
        guard monitor else { return }
        passwordObserver = PasswordObserver(self)
        // Scroll gestures should work independently of keyboard monitoring.
        scrollMonitor = NSEvent.addGlobalMonitorForEvents(matching: .scrollWheel) { [weak self] event in
            if event.scrollingDeltaX != 0 || event.scrollingDeltaY != 0 {
                self?.emit("wheel")
            }
        }
        // Use one input source only. A passive session tap sees the physical
        // key before the input method consumes it, without modifying the event.
        if installKeyboardTap() { return }
        keyboardMonitor = NSEvent.addGlobalMonitorForEvents(
            matching: [.keyDown, .keyUp, .flagsChanged]
        ) { [weak self] event in
            self?.handle(event)
        }
    }

    func position(_ line: String) {
        keycaps.position(line)
        passwordObserver?.setEnabled(line != "hide")
    }

    // Secure input can suppress both key events. Reuse the ordinary typing GIF
    // and its release timer, coalescing edits without sending any field data.
    func handlePasswordEdit() {
        guard keycaps.passwordEdited() else { return }
        let now = ProcessInfo.processInfo.systemUptime
        guard now >= nextTypingPulse else { return }
        nextTypingPulse = now + 0.5
        emit("typing-down")
        if textKeys.isEmpty || IsSecureEventInputEnabled() { emit("typing-up") }
    }

    private func installKeyboardTap() -> Bool {
        guard CGPreflightListenEventAccess() else { return false }
        let types: [CGEventType] = [.keyDown, .keyUp, .flagsChanged]
        let mask = types.reduce(CGEventMask(0)) { $0 | (CGEventMask(1) << $1.rawValue) }
        guard let tap = CGEvent.tapCreate(tap: .cgSessionEventTap, place: .headInsertEventTap,
            options: .listenOnly, eventsOfInterest: mask, callback: { _, type, event, context in
                if let context {
                    let listener = Unmanaged<MacInputListener>.fromOpaque(context).takeUnretainedValue()
                    listener.handleTap(type, event)
                }
                return Unmanaged.passUnretained(event)
            }, userInfo: Unmanaged.passUnretained(self).toOpaque()),
            let source = CFMachPortCreateRunLoopSource(nil, tap, 0) else { return false }
        keyboardTap = tap
        CFRunLoopAddSource(CFRunLoopGetMain(), source, .commonModes)
        CGEvent.tapEnable(tap: tap, enable: true)
        return true
    }

    deinit {
        if let keyboardTap { CFMachPortInvalidate(keyboardTap) }
        if let keyboardMonitor { NSEvent.removeMonitor(keyboardMonitor) }
        if let scrollMonitor { NSEvent.removeMonitor(scrollMonitor) }
    }

    func handleTap(_ type: CGEventType, _ event: CGEvent) {
        if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
            // A missing key-up must not leave the pet typing indefinitely.
            if !textKeys.isEmpty { textKeys.removeAll(); emit("typing-up") }
            commandPressed = false
            sPressed = false
            zPressed = false
            returnKeys.removeAll()
            deleteKeys.removeAll()
            for effect in Array(activeEffects) { setEffect(effect, active: false) }
            if type == .tapDisabledByTimeout, let keyboardTap, CGPreflightListenEventAccess() {
                CGEvent.tapEnable(tap: keyboardTap, enable: true)
            }
            return
        }
        if let key = NSEvent(cgEvent: event) { handle(key) }
    }

    func handle(_ event: NSEvent) {
        switch event.type {
        case .flagsChanged:
            commandPressed = event.modifierFlags.contains(.command)
            updateCommandEffects()
        case .keyDown, .keyUp:
            let isDown = event.type == .keyDown
            commandPressed = event.modifierFlags.contains(.command)
            // Only generic typing state is emitted to the parent.
            if Self.isTextKey(event.keyCode) {
                let shortcut = !event.modifierFlags.intersection([.command, .control, .option]).isEmpty
                if isDown && !shortcut {
                    textKeys.insert(event.keyCode)
                    // Overlapping keys share one final release when the last key comes up.
                    emit("typing-down")
                    keycaps.show(event)
                } else if !isDown, textKeys.remove(event.keyCode) != nil, textKeys.isEmpty {
                    emit("typing-up")
                }
            }
            switch event.keyCode {
            case 1: // S
                sPressed = isDown
                updateCommandEffects()
            case 6: // Z
                zPressed = isDown
                updateCommandEffects()
            case 36, 76: // Return and keypad Enter
                if isDown {
                    returnKeys.insert(event.keyCode)
                } else {
                    returnKeys.remove(event.keyCode)
                }
                setEffect("send", active: !returnKeys.isEmpty)
            case 51, 117: // Delete (backspace) and Fn+Delete (forward delete)
                if isDown {
                    deleteKeys.insert(event.keyCode)
                } else {
                    deleteKeys.remove(event.keyCode)
                }
                setEffect("delete", active: !deleteKeys.isEmpty)
            default:
                break
            }
        default:
            break
        }
    }

    static func isTextKey(_ code: UInt16) -> Bool {
        switch code {
        // Main text block, space, keypad digits/operators, JIS punctuation.
        case 0...35, 37...47, 49, 50, 65, 67, 69, 75, 78, 81...89, 91...95:
            return true
        default:
            return false
        }
    }

    private func updateCommandEffects() {
        setEffect("good", active: commandPressed && sPressed)
        setEffect("undo", active: commandPressed && zPressed)
    }

    private func setEffect(_ effect: String, active: Bool) {
        if active {
            if activeEffects.insert(effect).inserted {
                emit("\(effect)-down")
            }
        } else if activeEffects.remove(effect) != nil {
            emit("\(effect)-up")
        }
    }

    private func emit(_ value: String) {
        FileHandle.standardOutput.write(Data("\(value)\n".utf8))
    }
}

// Secure Event Input suppresses global key events. Subscribe only to the
// focused password field's edit notification. No field value is requested.
final class PasswordObserver {
    private weak var listener: MacInputListener?
    private var activation: NSObjectProtocol?
    private var observer: AXObserver?
    private var app: AXUIElement?
    private var field: AXUIElement?
    private var fieldAttachedAt: TimeInterval = 0
    private var pid: pid_t = 0

    init(_ listener: MacInputListener) {
        self.listener = listener
    }

    deinit { setEnabled(false) }

    func setEnabled(_ enabled: Bool) {
        guard enabled != (activation != nil) else { return }
        let center = NSWorkspace.shared.notificationCenter
        if enabled {
            activation = center.addObserver(forName: NSWorkspace.didActivateApplicationNotification,
                                            object: nil, queue: .main) { [weak self] _ in
                self?.observeFrontmost()
            }
            observeFrontmost()
        } else {
            if let activation { center.removeObserver(activation) }
            activation = nil
            detach()
        }
    }

    private func detach() {
        if field != nil { listener?.keycaps.passwordFieldLeft() }
        if let observer {
            CFRunLoopRemoveSource(CFRunLoopGetMain(), AXObserverGetRunLoopSource(observer), .commonModes)
        }
        observer = nil
        field = nil
        app = nil
        pid = 0
    }

    private func observeFrontmost() {
        detach()
        guard AXIsProcessTrusted(), let active = NSWorkspace.shared.frontmostApplication else { return }
        pid = active.processIdentifier
        let application = AXUIElementCreateApplication(pid)
        AXUIElementSetMessagingTimeout(application, 0.025)
        guard AXObserverCreate(pid, { _, element, notification, context in
            guard let context else { return }
            let watcher = Unmanaged<PasswordObserver>.fromOpaque(context).takeUnretainedValue()
            if notification as String == kAXFocusedUIElementChangedNotification {
                watcher.updateField()
            } else if let field = watcher.field, CFEqual(element, field),
                      ProcessInfo.processInfo.systemUptime - watcher.fieldAttachedAt > 0.02,
                      NSWorkspace.shared.frontmostApplication?.processIdentifier == watcher.pid {
                watcher.listener?.handlePasswordEdit()
            }
        }, &observer) == .success, let observer else { return }
        app = application
        CFRunLoopAddSource(CFRunLoopGetMain(), AXObserverGetRunLoopSource(observer), .commonModes)
        AXObserverAddNotification(observer, application, kAXFocusedUIElementChangedNotification as CFString,
                                  Unmanaged.passUnretained(self).toOpaque())
        updateField()
        // Activation may arrive before the first field exists. Some apps do
        // not send an additional focus notification for their initial field.
        for delay in [0.06, 0.18, 0.4] {
            DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in
                guard let self, self.observer === observer, self.field == nil else { return }
                self.updateField()
            }
        }
    }

    private func updateField() {
        guard let observer, let app else { return }
        var value: CFTypeRef?
        let result = AXUIElementCopyAttributeValue(app, kAXFocusedUIElementAttribute as CFString, &value)
        if result == .success, let value, let field, CFEqual(value, field) { return }
        if let field {
            listener?.keycaps.passwordFieldLeft()
            AXObserverRemoveNotification(observer, field, kAXValueChangedNotification as CFString)
            self.field = nil
        }
        guard result == .success,
              let value, CFGetTypeID(value) == AXUIElementGetTypeID() else { return }
        let target = value as! AXUIElement
        AXUIElementSetMessagingTimeout(target, 0.025)
        var subrole: CFTypeRef?
        guard AXUIElementCopyAttributeValue(target, kAXSubroleAttribute as CFString, &subrole) == .success,
              subrole as? String == kAXSecureTextFieldSubrole else { return }
        listener?.keycaps.passwordFieldEntered()
        if AXObserverAddNotification(observer, target, kAXValueChangedNotification as CFString,
                                     Unmanaged.passUnretained(self).toOpaque()) == .success {
            field = target
            // AppKit may emit a value notification while initializing the editor.
            fieldAttachedAt = ProcessInfo.processInfo.systemUptime
        }
    }
}

#if !KEYCAP_TEST
@main
enum InputBridge {
    static func main() {
        let app = NSApplication.shared
        app.setActivationPolicy(.accessory)
        let listener = MacInputListener()
        DispatchQueue.global(qos: .utility).async {
            while let line = readLine() {
                DispatchQueue.main.async { listener.position(line) }
            }
            DispatchQueue.main.async { app.terminate(nil) }
        }
        withExtendedLifetime(listener) { app.run() }
    }
}
#endif
