import AppKit
import QuartzCore

@main
enum KeycapTests {
    static func event(_ code: UInt16, down: Bool = true, repeatKey: Bool = false) -> NSEvent {
        NSEvent.keyEvent(with: down ? .keyDown : .keyUp, location: .zero, modifierFlags: [],
            timestamp: 0, windowNumber: 0, context: nil, characters: "", charactersIgnoringModifiers: "",
            isARepeat: repeatKey, keyCode: code)!
    }

    static func main() {
        NSApplication.shared.setActivationPolicy(.regular)
        Timer.scheduledTimer(withTimeInterval: 0.1, repeats: false) { _ in
            runChecks()
            exit(0)
        }
        NSApp.run()
    }

    static func waitForChecks(_ keys: TypingKeycaps) {
        let deadline = Date().addingTimeInterval(0.5)
        while !keys.testIdle && Date() < deadline {
            RunLoop.main.run(until: Date().addingTimeInterval(0.002))
        }
        precondition(keys.testIdle)
    }

    static func testBurst(_ codes: [UInt16], alphabet: [String]) {
        var checks = 0
        var pid: pid_t? = 42
        let keys = TypingKeycaps(frontmostPID: { pid }, editorCheck: { _ in
            // At 12 ms per key, a serial check for each letter would take 312 ms.
            Thread.sleep(forTimeInterval: 0.012)
            checks += 1
            return .ordinary
        })
        keys.position("250 420 1 1 0")
        let start = CACurrentMediaTime()
        for code in codes { keys.show(event(code)) }
        waitForChecks(keys)
        let layers = keys.testStage.sublayers ?? []
        let labels = layers.map { (($0.sublayers!.first as! CATextLayer).string as! NSAttributedString).string }
        precondition(labels == alphabet && checks == 2)
        print("PASS: 26 ordered keys with two simulated field checks in \((CACurrentMediaTime()-start)*1000) ms")

        for _ in 0..<40 { keys.show(event(0, repeatKey: true)) }
        waitForChecks(keys)
        precondition(keys.testStage.sublayers?.count == 28)
        keys.show(event(11))
        pid = 43
        waitForChecks(keys)
        precondition(keys.testStage.sublayers?.isEmpty != false)
        keys.show(event(0))
        keys.position("hide")
        keys.position("250 420 1 1 0")
        RunLoop.main.run(until: Date().addingTimeInterval(0.05))
        precondition(keys.testStage.sublayers?.isEmpty != false)

        var allowFirst = true
        let changed = TypingKeycaps(frontmostPID: { 42 }, editorCheck: { _ in
            defer { allowFirst = false }
            return allowFirst ? .ordinary : .blocked
        })
        changed.position("250 420 1 1 0")
        changed.show(event(0))
        changed.show(event(11))
        waitForChecks(changed)
        precondition(changed.testStage.sublayers?.isEmpty != false, "reused the first field check")
        print("PASS: bounded repeats, focus change, hide and rejected follow-up check")
    }

    static func testIntermittentFocus() {
        var answers: [TypingKeycaps.EditorStatus] = [.busy, .ordinary, .busy, .ordinary,
                                                     .busy, .busy, .ordinary, .busy, .blocked]
        let keys = TypingKeycaps(frontmostPID: { 42 }, editorCheck: { _ in
            Thread.sleep(forTimeInterval: 0.012)
            return answers.removeFirst()
        })
        keys.position("250 420 0.879 1 1")
        func visible() -> String {
            (keys.testStage.sublayers ?? []).map {
                (($0.sublayers!.first as! CATextLayer).string as! NSAttributedString).string
            }.joined()
        }
        // Use the real callback path without posting any events to the system.
        let listener = MacInputListener(monitor: false, keycaps: keys)
        func tap(_ code: UInt16, down: Bool = true, repeated: Bool = false) {
            let key = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: down)!
            key.flags = []
            key.setIntegerValueField(.keyboardEventAutorepeat, value: repeated ? 1 : 0)
            listener.handleTap(key.type, key)
        }
        tap(0)
        waitForChecks(keys)
        precondition(visible() == "A", "first key lost after a transient timeout")
        tap(11); tap(0, down: false)
        tap(11, repeated: true); tap(11, down: false)
        precondition(visible() == "A")
        waitForChecks(keys)
        precondition(visible() == "ABB", "overlap or auto-repeat lost on retry")
        keys.show(event(8))
        waitForChecks(keys)
        precondition(visible() == "ABB", "two timeouts must neither reveal C nor clear earlier keys")
        keys.show(event(2))
        waitForChecks(keys)
        precondition(visible() == "ABBD", "the next approved key must still appear")
        keys.show(event(14))
        waitForChecks(keys)
        precondition(visible().isEmpty && answers.isEmpty, "a protected field must clear the display")
        print("PASS: session events, first-key recovery, intermittent focus and secure rejection")
    }

    static func testDesktopFeedback() {
        for role in ["AXList", "AXGroup", "AXButton", "AXWindow", "AXTextField", "AXWebArea"] {
            precondition(TypingKeycaps.surfaceStatus(role: role, subrole: nil) == .ordinary)
        }
        precondition(TypingKeycaps.surfaceStatus(role: "AXPasswordField", subrole: nil) == .blank)
        precondition(TypingKeycaps.surfaceStatus(role: "AXUnknown", subrole: nil) == .blocked)
        var status = TypingKeycaps.surfaceStatus(role: "AXList", subrole: nil)
        let keys = TypingKeycaps(frontmostPID: { 42 }, editorCheck: { _ in status })
        keys.position("250 420 1 1 0")
        func press(_ code: UInt16) -> [CALayer] {
            keys.show(event(code))
            waitForChecks(keys)
            return keys.testStage.sublayers ?? []
        }
        func checkBlanks(_ layers: [CALayer]) {
            precondition(layers.count == 3 && layers.allSatisfy { $0.sublayers?.isEmpty != false })
            precondition(layers.allSatisfy { $0.frame.width == $0.frame.height && keys.testStage.bounds.contains($0.frame) })
            precondition(layers[0].frame.maxX < layers[1].frame.minX && layers[1].frame.maxX < layers[2].frame.minX)
        }
        precondition(press(0).first?.sublayers?.first is CATextLayer)
        keys.show(event(1))
        keys.passwordFieldEntered()
        RunLoop.main.run(until: Date().addingTimeInterval(0.03))
        precondition(keys.testStage.sublayers?.isEmpty != false)
        status = TypingKeycaps.surfaceStatus(role: "AXTextField", subrole: "AXSecureTextField")
        checkBlanks(press(11))
        status = .ordinary
        let letters = press(8)
        precondition(letters.count == 1 && letters[0].sublayers?.first is CATextLayer)
        status = .missing
        precondition(press(2).isEmpty)
        keys.position("hide")
        keys.position("250 420 1 1 0")
        func checkPress(_ index: Int, _ time: CFTimeInterval) {
            keys.testTick(time)
            let layers = keys.testStage.sublayers ?? []
            checkBlanks(layers)
            for j in 0..<3 where j != index {
                precondition(layers[index].position.y < layers[j].position.y)
                precondition(layers[index].frame.size == layers[j].frame.size)
                precondition(layers[j].shadowOffset.height < layers[index].shadowOffset.height && layers[index].shadowOffset.height < 0)
            }
        }
        let bridge = MacInputListener(monitor: false, keycaps: keys)
        bridge.handlePasswordEdit()
        let first = keys.testBlankStart
        checkPress(0, first + 0.05)
        keys.testTick(first + 0.38)
        let resting = keys.testStage.sublayers!
        checkBlanks(resting)
        precondition(resting.allSatisfy { $0.position.y == resting[0].position.y })
        for _ in 0..<3 { bridge.handlePasswordEdit() }
        for i in 1...3 {
            let start = first + 0.4 + Double(i) * 0.11
            keys.testTick(start)
            checkPress(i % 3, start + 0.05)
        }
        keys.testTick(CACurrentMediaTime() + 0.9)
        precondition(!keys.testFlying && keys.testStage.sublayers?.isEmpty != false)
        keys.passwordEdited()
        checkPress(1, keys.testBlankStart + 0.05)
        keys.passwordFieldLeft()
        keys.passwordEdited()
        checkPress(0, keys.testBlankStart + 0.05)
        keys.passwordFieldLeft()
        status = .busy
        precondition(press(0).isEmpty)
        keys.position("hide")
        bridge.handlePasswordEdit()
        precondition(press(0).isEmpty)
        print("PASS: desktop letters, password blanks, one press per edit, left-middle-right wraparound, field transitions, expiry and hide")
    }

    static func runChecks() {
        let listener = MacInputListener(monitor: false)
        let keys = listener.keycaps
        let codes: [UInt16] = [0,11,8,2,14,3,5,4,34,38,40,37,46,45,31,35,12,15,1,17,32,9,13,7,16,6]
        let alphabet = Array("ABCDEFGHIJKLMNOPQRSTUVWXYZ").map(String.init)
        let faces = codes.map { code -> String in
            precondition(MacInputListener.isTextKey(code))
            return TypingKeycaps.legend(event(code))!
        }
        precondition(faces == alphabet)
        testBurst(codes, alphabet: alphabet)
        testIntermittentFocus()
        testDesktopFeedback()
        let screenBounds = NSScreen.screens.first?.visibleFrame ?? CGRect(x:0, y:0, width:1440, height:900)
        for scale in [0.6,0.88,1,2] {
            keys.position("5 5 \(scale) 1 0")
            precondition(screenBounds.contains(keys.testFrame))
            let start = CACurrentMediaTime()
            for face in faces { keys.draw(face) }
            let elapsed = (CACurrentMediaTime()-start)*1000
            let layers = keys.testStage.sublayers!
            precondition(layers.count == 26)
            let keySize = layers[0].bounds.width
            precondition(keys.testFrame.width == ceil(13 * keySize * 0.77))
            precondition(keys.testFrame.height == ceil(9.5 * keySize))
            for (index, layer) in layers.enumerated() {
                let label = layer.sublayers!.first as! CATextLayer
                precondition((label.string as! NSAttributedString).string == alphabet[index])
                precondition(layer.bounds.contains(label.frame))
                precondition(keys.testStage.bounds.contains(layer.frame))
                precondition(!layers.dropFirst(index+1).contains { layer.frame.intersects($0.frame) })
                precondition(layer.opacity == 1)
            }
            print("PASS: scale \(scale), 26 distinct layers in \(elapsed) ms")
            if scale == 1 {
                RunLoop.main.run(until:Date().addingTimeInterval(2.1))
                precondition(keys.testStage.sublayers?.count == 26)
                RunLoop.main.run(until:Date().addingTimeInterval(1))
                precondition(keys.testStage.sublayers?.isEmpty != false, "keys did not expire")
            } else {
                let origin = layers.map { $0.position }
                let now = CACurrentMediaTime()
                for frame in 1...156 {
                    keys.testTick(now + Double(frame)/60)
                    for layer in layers {
                        precondition(keys.testStage.bounds.contains(layer.frame), "letter clipped in flight")
                    }
                    if frame == 120 { precondition(layers.allSatisfy { $0.opacity == 1 }) }
                }
                let dx = zip(layers, origin).map { $0.position.x - $1.x }
                let dy = zip(layers, origin).map { $0.position.y - $1.y }
                let unit = layers[0].bounds.width
                precondition(dx.max()! - dx.min()! > unit, "keys did not fan out")
                precondition(dy.reduce(0,+) > unit * CGFloat(layers.count), "keys did not rise")
                precondition(dy.max()! - dy.min()! > unit, "identical lift")
                precondition(layers.allSatisfy { $0.opacity > 0 && $0.opacity < 1 })
                keys.testTick(now + 2.75)
            }
            precondition(!keys.testFlying, "flight timer should stop when the last key fades")
            keys.position("hide")
            keys.draw("A")
            precondition(keys.testStage.sublayers?.isEmpty != false)
        }
        keys.position("700 420 1 1 0")
        keys.draw("A")
        let single = keys.testStage.sublayers!.first!
        precondition(abs(single.position.x - keys.testStage.bounds.midX) < single.bounds.width * 1.2)
        keys.position("hide")
        precondition(!keys.testFlying && keys.testStage.sublayers?.isEmpty != false)
        print("PASS: balloon drift, lift variation, bounds, fade and idle shutdown")
        if AXIsProcessTrusted() && !NSScreen.screens.isEmpty {
            let window = NSWindow(contentRect: NSRect(x:250,y:220,width:240,height:100),
                                  styleMask:[.titled], backing:.buffered, defer:false)
            window.title = "小狗键帽测试"
            let field = NSTextField(frame:NSRect(x:10,y:55,width:220,height:24))
            let password = NSSecureTextField(frame:NSRect(x:10,y:15,width:220,height:24))
            window.contentView?.addSubview(field)
            window.contentView?.addSubview(password)
            NSApp.activate(ignoringOtherApps:true)
            window.makeKeyAndOrderFront(nil)
            window.makeFirstResponder(field)
            let deadline = Date().addingTimeInterval(1.5)
            while Date() < deadline && !(NSApp.isActive && window.isKeyWindow) {
                if let next = NSApp.nextEvent(matching: .any, until: Date().addingTimeInterval(0.02), inMode: .default, dequeue:true) {
                    NSApp.sendEvent(next)
                }
            }
            RunLoop.main.run(until: Date().addingTimeInterval(0.1))
            guard NSApp.isActive, window.isKeyWindow else { print("AX test cannot focus fixture"); exit(2) }
            keys.position("250 420 1 1 0")
            // Exercise the same callback as the session tap without posting global input.
            func typeKey(_ code: UInt16) {
                for down in [true, false] {
                    let key = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: down)!
                    key.flags = []
                    listener.handleTap(key.type, key)
                }
            }
            func visibleLabels() -> [String] {
                (keys.testStage.sublayers ?? []).map {
                    (($0.sublayers!.first as! CATextLayer).string as! NSAttributedString).string
                }
            }
            let firstPress = CACurrentMediaTime()
            typeKey(codes[0])
            waitForChecks(keys)
            precondition(visibleLabels() == ["A"], "first press missing in ordinary text field")
            print("PASS: first key in ordinary field in \((CACurrentMediaTime()-firstPress)*1000) ms")
            keys.position("hide")
            keys.position("250 420 1 1 0")
            let start = CACurrentMediaTime()
            for code in codes { typeKey(code) }
            waitForChecks(keys)
            print("AX visible keys", keys.testStage.sublayers?.count ?? 0, "in ms", (CACurrentMediaTime()-start)*1000)
            precondition(visibleLabels() == alphabet, "letter missing or out of order")
            let passwordObserver = PasswordObserver(listener)
            passwordObserver.setEnabled(true)
            window.makeFirstResponder(password)
            RunLoop.main.run(until: Date().addingTimeInterval(0.24))
            precondition(keys.testStage.sublayers?.isEmpty != false, "previous letters stayed visible after password focus")
            // Deliver an edit only to this fixture. No global key event is posted.
            let edit = NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: [],
                                      timestamp: 0, windowNumber: window.windowNumber, context: nil,
                                      characters: "a", charactersIgnoringModifiers: "a",
                                      isARepeat: false, keyCode: 0)!
            window.sendEvent(edit)
            RunLoop.main.run(until: Date().addingTimeInterval(0.2))
            let blanks = keys.testStage.sublayers ?? []
            precondition(blanks.count == 3 && blanks.allSatisfy { $0.sublayers?.isEmpty != false && $0.frame.width == $0.frame.height })
            precondition(blanks.allSatisfy { $0.frame.minY > $0.bounds.height * 0.35 && $0.frame.maxY < $0.bounds.height * 1.8 })
            passwordObserver.setEnabled(false)
            window.makeFirstResponder(field)
            RunLoop.main.run(until: Date().addingTimeInterval(0.18))
            typeKey(11)
            waitForChecks(keys)
            precondition(keys.testStage.sublayers?.count == 1 && visibleLabels() == ["B"])
            print("PASS: secure field suppressed, three blank keys and normal typing restored")
            window.orderOut(nil)
        } else { print("AX field test skipped, accessibility or display unavailable") }
    }
}
