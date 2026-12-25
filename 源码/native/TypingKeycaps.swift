import AppKit
import Carbon
import QuartzCore

// Key legends are rendered in this process only, never logged or sent over IPC.
final class TypingKeycaps {
    enum EditorStatus { case ordinary, blank, missing, busy, blocked }
    private let panel: NSPanel
    private let stage = CALayer()
    private var size: CGFloat = 18
    private var enabled = false
    private var launchX: CGFloat = 0
    private var generation = 0
    private let checks = DispatchQueue(label: "puppy.editorCheck", qos: .userInteractive)
    private let frontmostPID: () -> pid_t?
    private let editorCheck: (pid_t) -> EditorStatus
    private var owner: pid_t?
    private var checking = false
    private var pending: [(face: String, time: CFTimeInterval)] = []
    private static let capacity = 28
    private static let lifetime = 2.72
    private static let horizontalSpread: CGFloat = 0.77
    private var blankKeys: [CALayer] = []
    private var blankDeadline: CFTimeInterval = 0
    private var blankStart: CFTimeInterval = 0
    private var activeBlank = -1
    private var queuedPresses = 0
    private var lastBlankKeyDown: CFTimeInterval = -.infinity
    // Positions and velocities are in key widths so all pet scales move alike.
    private struct Balloon {
        let layer: CALayer
        let start: CFTimeInterval
        var point: CGPoint
        let drift: CGFloat
        let lift: CGFloat
        let phase: CGFloat
        let frequency: CGFloat
    }
    private var balloons: [Balloon] = []
    private var clock: Timer?
    private var lastTick: CFTimeInterval = 0
    private var nextFocusCheck: CFTimeInterval = 0

    init(frontmostPID: @escaping () -> pid_t? = TypingKeycaps.inputOwner,
         editorCheck: @escaping (pid_t) -> EditorStatus = TypingKeycaps.checkEditor) {
        self.frontmostPID = frontmostPID
        self.editorCheck = editorCheck
        panel = NSPanel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel],
                        backing: .buffered, defer: false)
        panel.backgroundColor = .clear
        panel.isOpaque = false
        panel.hasShadow = false
        panel.ignoresMouseEvents = true
        panel.hidesOnDeactivate = false
        panel.animationBehavior = .none
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle]
        panel.contentView?.layer = stage
        panel.contentView?.wantsLayer = true
        panel.sharingType = .none
    }

    // The anchor is in Electron screen points, with y measured from the primary display's top.
    func position(_ line: String) {
        let values = line.split(separator: " ").compactMap { Double($0) }
        guard values.count == 5, values.allSatisfy({ $0.isFinite }) else {
            enabled = false
            clear()
            return
        }
        let screens = NSScreen.screens
        guard let screen = screens.first else {
            #if KEYCAP_TEST
            let bounds = NSRect(x: 0, y: 0, width: 1440, height: 900)
            layout(values, anchor: CGPoint(x: values[0], y: bounds.maxY - values[1]), bounds: bounds)
            #else
            enabled = false
            clear()
            #endif
            return
        }
        let anchor = CGPoint(x: values[0], y: screen.frame.maxY - values[1])
        layout(values, anchor: anchor, bounds: (screens.first { $0.frame.contains(anchor) } ?? screen).visibleFrame)
    }

    private func layout(_ values: [Double], anchor: CGPoint, bounds: CGRect) {
        enabled = true
        let nextSize = min(32, max(16, 21 * values[2])).rounded()
        if size != nextSize { clear(); size = nextSize }
        let w = ceil(13 * size * Self.horizontalSpread), h = ceil(9.5 * size)
        let x = min(max(anchor.x - w/2, bounds.minX), bounds.maxX - w)
        let y = anchor.y + h <= bounds.maxY ? anchor.y : anchor.y - h - size * 4
        launchX = min(w / size - 1, max(1, (anchor.x - x) / size))
        panel.setFrame(NSRect(x: x, y: max(bounds.minY, y), width: w, height: h), display: false)
        panel.alphaValue = values[3]
        panel.level = values[4] == 1 ? .screenSaver : .normal
    }

    private func clear() {
        generation += 1
        pending.removeAll()
        checking = false
        owner = nil
        stopFlight()
    }

    private func stopFlight() {
        clock?.invalidate()
        clock = nil
        balloons.removeAll(keepingCapacity: true)
        blankKeys.removeAll()
        activeBlank = -1
        queuedPresses = 0
        lastBlankKeyDown = -.infinity
        stage.sublayers = nil
        panel.orderOut(nil)
    }

    private static func inputOwner() -> pid_t? {
        guard !IsSecureEventInputEnabled() else { return nil }
        return NSWorkspace.shared.frontmostApplication?.processIdentifier
    }

    // Finder's desktop can have no focused element or window. Other apps may
    // expose only their main window. Never treat an AX timeout as approval.
    private static func ordinarySurface(_ app: AXUIElement, pid: pid_t) -> Bool {
        guard let active = NSWorkspace.shared.frontmostApplication,
              active.processIdentifier == pid, !IsSecureEventInputEnabled() else { return false }
        var value: CFTypeRef?
        let result = AXUIElementCopyAttributeValue(app, kAXFocusedWindowAttribute as CFString, &value)
        if result == .noValue && active.bundleIdentifier == "com.apple.finder" { return true }
        guard result == .success,
              let value, CFGetTypeID(value) == AXUIElementGetTypeID() else { return false }
        let window = value as! AXUIElement
        var owner: pid_t = 0
        guard AXUIElementGetPid(window, &owner) == .success, owner == pid else { return false }
        AXUIElementSetMessagingTimeout(window, 0.025)
        let names = [kAXRoleAttribute, kAXSubroleAttribute, kAXMainAttribute, kAXModalAttribute] as CFArray
        var attributes: CFArray?
        guard AXUIElementCopyMultipleAttributeValues(window, names, [], &attributes) == .success,
              let items = attributes as? [Any], items.count == 4 else { return false }
        return items[0] as? String == kAXWindowRole && items[1] as? String == kAXStandardWindowSubrole
            && items[2] as? Bool == true && items[3] as? Bool == false
    }

    // Non-editable surfaces (desktop, lists, buttons, game views) participate too.
    static func surfaceStatus(role: String, subrole: String?) -> EditorStatus {
        for name in [role, subrole ?? ""] {
            let lower = name.lowercased()
            if lower.contains("secure") || lower.contains("password") { return .blank }
        }
        return role.isEmpty || role == kAXUnknownRole ? .blocked : .ordinary
    }

    // Only ask for field type. Never query its text, selection or clipboard.
    private static func checkEditor(pid: pid_t) -> EditorStatus {
        guard !IsSecureEventInputEnabled() else { return .blank }
        guard AXIsProcessTrusted() else { return .blocked }
        // Ask the typing app directly. A candidate window can take the system-wide
        // accessibility focus briefly while the app still owns the text field.
        let app = AXUIElementCreateApplication(pid)
        AXUIElementSetMessagingTimeout(app, 0.025)
        var value: CFTypeRef?
        let focus = AXUIElementCopyAttributeValue(app, kAXFocusedUIElementAttribute as CFString, &value)
        if focus == .noValue && ordinarySurface(app, pid: pid) { return .ordinary }
        if focus == .noValue { return .missing }
        if focus == .cannotComplete { return .busy }
        guard focus == .success, let value, CFGetTypeID(value) == AXUIElementGetTypeID() else { return .blocked }
        let field = value as! AXUIElement
        var owner: pid_t = 0
        guard AXUIElementGetPid(field, &owner) == .success, owner == pid else { return .blocked }
        AXUIElementSetMessagingTimeout(field, 0.025)
        var attributes: CFArray?
        let names = [kAXRoleAttribute, kAXSubroleAttribute] as CFArray
        let result = AXUIElementCopyMultipleAttributeValues(field, names, [], &attributes)
        if result == .cannotComplete { return .busy }
        guard result == .success,
              let pair = attributes as? [Any], pair.count == 2, let role = pair[0] as? String else { return .blocked }
        if let subrole = pair[1] as? String {
            return surfaceStatus(role: role, subrole: subrole)
        }
        // A missing optional subrole is normal. A timeout is never approval.
        let item = pair[1] as CFTypeRef
        guard CFGetTypeID(item) == AXValueGetTypeID() else { return .blocked }
        var error = AXError.failure
        guard AXValueGetValue(item as! AXValue, .axError, &error) else { return .blocked }
        if error == .cannotComplete { return .busy }
        guard error == .attributeUnsupported || error == .noValue else { return .blocked }
        return surfaceStatus(role: role, subrole: nil)
    }

    // ANSI physical legends stay stable even when an IME returns no character.
    private static let letters: [UInt16: String] = [
        0:"A", 11:"B", 8:"C", 2:"D", 14:"E", 3:"F", 5:"G", 4:"H", 34:"I",
        38:"J", 40:"K", 37:"L", 46:"M", 45:"N", 31:"O", 35:"P", 12:"Q", 15:"R",
        1:"S", 17:"T", 32:"U", 9:"V", 13:"W", 7:"X", 16:"Y", 6:"Z"
    ]
    static func legend(_ event: NSEvent) -> String? {
        if let letter = letters[event.keyCode] { return letter }
        if event.keyCode == 49 { return "␣" }
        guard let face = event.charactersIgnoringModifiers, face.count == 1,
              face.unicodeScalars.allSatisfy({ $0.value >= 33 && $0.value <= 126 }) else { return nil }
        return face
    }

    func show(_ event: NSEvent) {
        guard enabled else { return }
        if IsSecureEventInputEnabled() {
            // Never derive a glyph from an event received during secure input.
            passwordEdited(fromKeyDown: true)
            return
        }
        guard let pid = frontmostPID() else { clear(); return }
        if let owner, owner != pid { clear() }
        guard let face = Self.legend(event) else { return }
        owner = pid
        if pending.count == Self.capacity { pending.removeFirst() }
        pending.append((face, CACurrentMediaTime()))
        checkPending(pid)
    }

    // Start the first check immediately. Keys arriving during an AX round trip
    // share the NEXT check, never an approval obtained before those keys arrived.
    private func checkPending(_ pid: pid_t, retry: Bool = false, recheckFocus: Bool = false) {
        guard !checking, recheckFocus || !pending.isEmpty else { return }
        nextFocusCheck = CACurrentMediaTime() + 0.1
        checking = true
        let token = generation, batch = pending
        pending = []
        // Let the target app finish one input update before a retry.
        checks.asyncAfter(deadline: .now() + (retry ? 0.008 : 0)) { [weak self, editorCheck] in
            let status = editorCheck(pid)
            DispatchQueue.main.async { [weak self] in
                guard let self, self.enabled, self.generation == token else { return }
                self.checking = false
                guard status != .blocked, self.frontmostPID() == pid else {
                    self.clear()
                    return
                }
                let now = CACurrentMediaTime()
                if status == .busy || status == .missing {
                    // A slow AX reply must not erase previously verified keys.
                    // Retry once with a fresh check. Never draw an unverified key.
                    if !retry, let first = batch.first, now - first.time < 0.10 {
                        self.pending = Array((batch + self.pending).suffix(Self.capacity))
                        self.checkPending(pid, retry: true)
                        return
                    }
                    // An inconclusive check must not trigger the password animation.
                    if status == .missing && !self.balloons.isEmpty { self.stopFlight() }
                    self.checkPending(pid)
                    return
                }
                if status == .blank {
                    if !self.balloons.isEmpty { self.stopFlight() }
                    if !batch.isEmpty { self.showBlankFeedback(count: batch.count, fromKeyDown: true) }
                    self.checkPending(pid)
                    return
                }
                if !self.blankKeys.isEmpty { self.stopFlight() }
                self.checkPending(pid)
                for key in batch where now - key.time < 0.16 { self.draw(key.face) }
            }
        }
    }

    // Start near the ears. Widen the search only when a burst fills the launch area.
    private func launchPoint() -> CGPoint {
        let phase = CGFloat.random(in: 0..<(2 * .pi))
        let origin = launchX + CGFloat.random(in: -1.15...1.15) * Self.horizontalSpread
        let bounds = stage.bounds.insetBy(dx: size * 0.72, dy: size * 0.72)
        for i in 0..<800 {
            let radius = sqrt(CGFloat(i)) * 0.53
            let angle = phase + CGFloat(i) * 2.399963 // golden angle
            let point = CGPoint(x: origin + cos(angle) * radius * Self.horizontalSpread,
                                y: 0.78 + abs(sin(angle)) * (0.45 + radius * 0.70))
            guard bounds.contains(CGPoint(x: point.x * size, y: point.y * size)) else { continue }
            if !balloons.contains(where: {
                max(abs($0.point.x - point.x), abs($0.point.y - point.y)) < 1.22
            }) { return point }
        }
        return CGPoint(x: launchX, y: 0.8)
    }

    // Soft separation lets neighboring keys drift past one another instead of
    // snapping back into rows. Repeat for clusters pinned against an edge.
    private func separate(_ bounds: CGRect) {
        guard balloons.count > 1 else { return }
        for _ in 0..<3 {
            for i in balloons.indices {
                var p = balloons[i].point
                for j in 0..<i {
                    let dx = p.x - balloons[j].point.x, dy = p.y - balloons[j].point.y
                    guard abs(dx) < 1.5, abs(dy) < 1.5 else { continue }
                    let distance = hypot(dx, dy)
                    guard distance > 0, distance < 1.5 else { continue }
                    let push = max((1.5 - distance) * 0.22, (1.38 - distance) * 0.5) / distance
                    p.x += dx * push
                    p.y += dy * push
                    balloons[j].point.x -= dx * push
                    balloons[j].point.y -= dy * push
                }
                balloons[i].point = p
            }
            for i in balloons.indices {
                let p = balloons[i].point
                balloons[i].point = CGPoint(x: min(bounds.maxX, max(bounds.minX, p.x)),
                                            y: min(bounds.maxY, max(bounds.minY, p.y)))
            }
        }
    }

    private func fly(at now: CFTimeInterval) {
        if !blankKeys.isEmpty {
            if owner != nil && frontmostPID() != owner {
                clear()
            } else if now >= blankDeadline {
                // A quiet pause hides the keys without counting as another press.
                let previous = activeBlank
                clear()
                activeBlank = previous
            } else {
                if let owner, now >= nextFocusCheck { checkPending(owner, recheckFocus: true) }
                animateBlanks(at: now)
            }
            return
        }
        // Secure fields may suppress all further key events. While legends are
        // visible, discard them when focus changes even without a new press.
        if let owner, !balloons.isEmpty {
            guard frontmostPID() == owner else { clear(); return }
            if now >= nextFocusCheck { checkPending(owner, recheckFocus: true) }
        }
        let dt = min(0.05, max(0, now - lastTick))
        lastTick = now
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        defer { CATransaction.commit() }
        balloons.removeAll { balloon in
            guard now - balloon.start >= Self.lifetime else { return false }
            balloon.layer.removeFromSuperlayer()
            return true
        }
        guard !balloons.isEmpty else { stopFlight(); return }
        let bounds = CGRect(x: 0, y: 0, width: stage.bounds.width / size,
                            height: stage.bounds.height / size).insetBy(dx: 0.68, dy: 0.68)
        for i in balloons.indices {
            let b = balloons[i]
            let age = now - b.start
            let wave = b.phase + b.frequency * age
            let sway = 0.72 * cos(wave)
            let vx = b.drift * (0.55 + exp(-age * 1.35)) + sway
            let vy = b.lift * (1 + 0.55 * exp(-age * 3)) + 0.12 * sin(wave)
            let room = vx > 0 ? bounds.maxX - b.point.x : b.point.x - bounds.minX
            balloons[i].point.x += vx * Self.horizontalSpread * dt * min(1, room / 1.25)
            balloons[i].point.y += vy * dt * min(1, (bounds.maxY - b.point.y) / 1.5)
            let tilt = 0.095 * sin(wave) - 0.035 * b.drift
            b.layer.setAffineTransform(CGAffineTransform(rotationAngle: tilt))
            let remaining = min(1, (Self.lifetime - age) / 0.38)
            b.layer.opacity = Float(remaining * remaining * (3 - 2 * remaining))
        }
        separate(bounds)
        for b in balloons {
            b.layer.position = CGPoint(x: b.point.x * size, y: b.point.y * size)
        }
    }

    private func keyFace(side: CGFloat) -> CALayer {
        let key = CALayer()
        let ink = NSColor(calibratedRed: 0.19, green: 0.15, blue: 0.13, alpha: 1)
        key.bounds = CGRect(x: 0, y: 0, width: side, height: side)
        key.backgroundColor = NSColor(calibratedRed: 1, green: 0.985, blue: 0.94, alpha: 1).cgColor
        key.borderColor = ink.cgColor
        key.borderWidth = max(1, side * 0.07)
        key.cornerRadius = side * 0.23
        key.shadowColor = NSColor.black.cgColor
        key.shadowOffset = CGSize(width: 0, height: -1)
        key.shadowOpacity = 0.24
        key.shadowRadius = 1
        return key
    }

    func passwordFieldEntered() {
        // Discard ordinary letters and any outstanding approval before the first edit.
        if blankKeys.isEmpty { clear() }
    }

    func passwordFieldLeft() {
        if !blankKeys.isEmpty { clear() }
        activeBlank = -1
    }

    @discardableResult
    func passwordEdited(fromKeyDown: Bool = false) -> Bool {
        guard enabled else { return false }
        // An edit notification supersedes any outstanding focus checks.
        generation += 1
        pending.removeAll()
        checking = false
        owner = nil
        if !balloons.isEmpty { stopFlight() }
        // Some fields deliver both a key-down and a value-change notification.
        if !fromKeyDown && CACurrentMediaTime() - lastBlankKeyDown < 0.045 {
            lastBlankKeyDown = -.infinity
            return false
        }
        showBlankFeedback(count: 1, fromKeyDown: fromKeyDown)
        return true
    }

    private func showBlankFeedback(count: Int, fromKeyDown: Bool) {
        let now = CACurrentMediaTime()
        if fromKeyDown { lastBlankKeyDown = now }
        blankDeadline = now + 0.85
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        if blankKeys.isEmpty {
            blankStart = -.infinity
            if !panel.isVisible { panel.orderFrontRegardless() }
            for _ in 0..<3 {
                let key = keyFace(side: (size * 0.88).rounded())
                key.shadowColor = key.borderColor
                key.shadowOpacity = 0.36
                key.shadowRadius = size * 0.065
                stage.addSublayer(key)
                blankKeys.append(key)
            }
        }
        // Retain only the number of presses. No timer advances an idle key.
        queuedPresses += count
        if queuedPresses > 9 { queuedPresses = 6 + queuedPresses % 3 }
        animateBlanks(at: now)
        CATransaction.commit()
        startClock(now)
    }

    private func animateBlanks(at now: CFTimeInterval) {
        if queuedPresses > 0 && (activeBlank < 0 || now - blankStart >= 0.055) {
            queuedPresses -= 1
            activeBlank = (activeBlank + 1) % 3
            blankStart = now
        }
        let elapsed = max(0, now - blankStart)
        // Quick downstroke, a short hold, then a damped return to resting height.
        let depth: CGFloat
        if elapsed < 0.045 {
            depth = 1 - pow(1 - elapsed / 0.045, 3)
        } else if elapsed < 0.080 {
            depth = 1
        } else {
            let t = min(1, (elapsed - 0.080) / 0.14)
            depth = pow(1 - t, 2) * cos(.pi * 1.3 * t)
        }
        let center = min(max(launchX, 1.8), stage.bounds.width / size - 1.8)
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        for (i, key) in blankKeys.enumerated() {
            let press = i == activeBlank ? depth : 0
            key.position = CGPoint(x: (center + CGFloat(i - 1) * 1.05) * size,
                                   y: (0.99 - 0.15 * press) * size)
            key.shadowOffset = CGSize(width: 0, height: -size * (0.13 - 0.075 * press))
            key.opacity = Float(min(1, max(0, (blankDeadline - now) / 0.15)))
        }
        CATransaction.commit()
    }

    func draw(_ face: String) {
        guard enabled else { return }
        activeBlank = -1
        let key = keyFace(side: size)
        let ink = NSColor(calibratedRed: 0.19, green: 0.15, blue: 0.13, alpha: 1)
        let label = CATextLayer()
        let font = NSFont.systemFont(ofSize: (size * 0.64).rounded(), weight: .bold)
        label.contentsScale = max(2, panel.backingScaleFactor)
        label.alignmentMode = .center
        label.string = NSAttributedString(string: face, attributes: [.font: font, .foregroundColor: ink])
        let height = ceil(font.ascender - font.descender + font.leading) + 1
        label.frame = CGRect(x: 0, y: floor((size-height)/2), width: size, height: height)
        key.addSublayer(label)

        CATransaction.begin()
        CATransaction.setDisableActions(true)
        if !panel.isVisible { panel.orderFrontRegardless() }
        if balloons.count == Self.capacity { balloons.removeFirst().layer.removeFromSuperlayer() }
        let point = launchPoint()
        let now = CACurrentMediaTime()
        let drift = (point.x - launchX) * 0.7 + CGFloat.random(in: -1.25...1.25)
        balloons.append(Balloon(layer: key, start: now, point: point,
            drift: max(-2.15, min(2.15, drift)), lift: CGFloat.random(in: 1.65...2.85),
            phase: CGFloat.random(in: 0..<(2 * .pi)), frequency: CGFloat.random(in: 2.4...3.9)))
        key.position = CGPoint(x: point.x * size, y: point.y * size)
        stage.addSublayer(key)
        CATransaction.commit()
        startClock(now)
    }

    private func startClock(_ now: CFTimeInterval) {
        if clock == nil {
            lastTick = now
            let timer = Timer(timeInterval: 1.0 / 60, repeats: true) { [weak self] timer in
                guard let self else { timer.invalidate(); return }
                self.fly(at: CACurrentMediaTime())
            }
            clock = timer
            RunLoop.main.add(timer, forMode: .common)
        }
    }

    #if KEYCAP_TEST
    var testBlankStart: CFTimeInterval { blankStart }
    var testStage: CALayer { stage }
    var testFrame: NSRect { panel.frame }
    var testIdle: Bool { !checking && pending.isEmpty }
    var testFlying: Bool { clock != nil }
    func testTick(_ now: CFTimeInterval) { fly(at: now) }
    #endif
}
