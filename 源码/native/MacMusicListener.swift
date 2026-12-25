import AppKit
import CoreAudio

// Only inspect process identifiers and output flags. No audio tap or player commands.
enum MusicPlayer: String, CaseIterable {
    case music = "com.apple.music"
    case spotify = "com.spotify.client"
    case netease = "com.netease.163music"
    case qq = "com.tencent.qqmusicmac"
    case kugou = "com.kugou.mac.music"

    static func identify(_ bundleID: String) -> MusicPlayer? {
        let id = bundleID.lowercased()
        return allCases.first { id == $0.rawValue || id.hasPrefix($0.rawValue + ".") }
    }
}

@available(macOS 14.2, *)
enum AudioOutput {
    static func address(_ selector: AudioObjectPropertySelector) -> AudioObjectPropertyAddress {
        AudioObjectPropertyAddress(mSelector: selector, mScope: kAudioObjectPropertyScopeGlobal,
                                   mElement: kAudioObjectPropertyElementMain)
    }

    static func activePlayers() -> Set<MusicPlayer>? {
        let system = AudioObjectID(kAudioObjectSystemObject)
        var list = address(kAudioHardwarePropertyProcessObjectList)
        var size: UInt32 = 0
        guard AudioObjectGetPropertyDataSize(system, &list, 0, nil, &size) == noErr else { return nil }
        guard size > 0 else { return [] }
        let stride = MemoryLayout<AudioObjectID>.stride
        var processes = [AudioObjectID](repeating: 0, count: Int(size) / stride)
        guard AudioObjectGetPropertyData(system, &list, 0, nil, &size, &processes) == noErr else { return nil }
        var players = Set<MusicPlayer>()
        var output = address(kAudioProcessPropertyIsRunningOutput)
        var bundle = address(kAudioProcessPropertyBundleID)
        for process in processes.prefix(Int(size) / stride) {
            var running: UInt32 = 0
            var bytes = UInt32(MemoryLayout.size(ofValue: running))
            guard AudioObjectGetPropertyData(process, &output, 0, nil, &bytes, &running) == noErr,
                  running != 0 else { continue }
            var value: Unmanaged<CFString>?
            bytes = UInt32(MemoryLayout.size(ofValue: value))
            guard AudioObjectGetPropertyData(process, &bundle, 0, nil, &bytes, &value) == noErr,
                  let id = value?.takeRetainedValue(),
                  let player = MusicPlayer.identify(id as String) else { continue }
            players.insert(player)
        }
        return players
    }
}

// Some players keep their audio device running after pause. Use the transport
// command in their Controls menu when Accessibility is already authorized.
final class PlaybackMenu {
    private var controls = [MusicPlayer: AXUIElement]()
    private var retryAfter = [MusicPlayer: TimeInterval]()

    private func read(_ element: AXUIElement, _ key: String) -> CFTypeRef? {
        var result: CFTypeRef?
        guard AXUIElementCopyAttributeValue(element, key as CFString, &result) == .success else { return nil }
        return result
    }

    private func children(_ element: AXUIElement) -> [AXUIElement] {
        read(element, kAXChildrenAttribute) as? [AXUIElement] ?? []
    }

    private func title(_ element: AXUIElement) -> String {
        (read(element, kAXTitleAttribute) as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    }

    static func playing(forCommand title: String) -> Bool? {
        switch title {
        case "播放", "继续播放", "繼續播放", "play", "resume": return false
        case "暂停", "暂停播放", "暫停", "暫停播放", "pause": return true
        default: return nil
        }
    }

    func clear(_ player: MusicPlayer) {
        controls[player] = nil
        retryAfter[player] = nil
    }

    func playing(_ player: MusicPlayer) -> Bool? {
        if let item = controls[player], let state = Self.playing(forCommand: title(item)) { return state }
        controls[player] = nil
        let now = ProcessInfo.processInfo.systemUptime
        guard now >= retryAfter[player, default: 0] else { return nil }
        retryAfter[player] = now + 5
        guard AXIsProcessTrusted(),
              let app = NSWorkspace.shared.runningApplications.first(where: { $0.bundleIdentifier?.lowercased() == player.rawValue })
        else { return nil }
        let element = AXUIElementCreateApplication(app.processIdentifier)
        AXUIElementSetMessagingTimeout(element, 0.08)
        guard let bar = read(element, kAXMenuBarAttribute), CFGetTypeID(bar) == AXUIElementGetTypeID() else { return nil }
        let menus = ["控制", "播放", "播放控制", "控制項目", "controls", "playback", "player"]
        for menu in children(bar as! AXUIElement) where menus.contains(title(menu)) {
            for item in children(menu).flatMap(children).prefix(6) {
                if let state = Self.playing(forCommand: title(item)) {
                    AXUIElementSetMessagingTimeout(item, 0.08)
                    controls[player] = item
                    retryAfter[player] = nil
                    return state
                }
            }
        }
        return nil
    }
}

final class MusicMonitor {
    private let menu = PlaybackMenu()
    private var timer: Timer?
    private var reported = [MusicPlayer: Bool]()
    private var previous: String?

    func start() {
        // These players also report transport changes, including pauses while
        // their output device stays open. This works before macOS 14.2 too.
        for (player, name) in [(MusicPlayer.music, "com.apple.Music.playerInfo"),
                               (.spotify, "com.spotify.client.PlaybackStateChanged")] {
            DistributedNotificationCenter.default().addObserver(
                forName: Notification.Name(name), object: nil, queue: .main
            ) { [weak self] notification in
                guard let state = notification.userInfo?["Player State"] as? String else { return }
                self?.reported[player] = state == "Playing"
                self?.refresh()
            }
        }
        NSWorkspace.shared.notificationCenter.addObserver(
            forName: NSWorkspace.didTerminateApplicationNotification, object: nil, queue: .main
        ) { [weak self] notification in
            guard let app = notification.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication,
                  let id = app.bundleIdentifier?.lowercased(), let player = MusicPlayer(rawValue: id) else { return }
            self?.menu.clear(player)
            self?.reported.removeValue(forKey: player)
            self?.refresh()
        }
        refresh()
    }

    func refresh() {
        var active: Set<MusicPlayer>? = []
        if #available(macOS 14.2, *) {
            active = AudioOutput.activePlayers()
            timer?.invalidate()
            let delay = active?.isEmpty == false ? 0.1 : 0.4
            timer = Timer.scheduledTimer(withTimeInterval: delay, repeats: false) { [weak self] _ in
                self?.refresh()
            }
        }
        let playing = MusicPlayer.allCases.contains { player in
            if let status = reported[player] { return status }
            guard active?.contains(player) == true else { return false }
            return menu.playing(player) ?? true
        }
        let state = playing ? "playing" : (active == nil ? "unknown" : "paused")
        guard state != previous else { return }
        previous = state
        FileHandle.standardOutput.write(Data((state + "\n").utf8))
    }
}

let monitor = MusicMonitor()
monitor.start()
if CommandLine.arguments.contains("--probe") { exit(0) }
guard let parent = CommandLine.arguments.dropFirst().first.flatMap(pid_t.init) else { exit(1) }
let parentExit = DispatchSource.makeProcessSource(identifier: parent, eventMask: .exit, queue: .main)
parentExit.setEventHandler { exit(0) }
parentExit.resume()
RunLoop.main.run()
