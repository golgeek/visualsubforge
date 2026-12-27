// Inspect the test app's menus and packaged subtitle picker. Never send global input,
// request access, or capture the display behind a menu.
import AppKit
import ApplicationServices
import ScreenCaptureKit

private struct InspectionError: Error, CustomStringConvertible {
    let description: String
    init(_ message: String) { description = message }
}

private func attribute(_ element: AXUIElement, _ name: String) -> CFTypeRef? {
    var value: CFTypeRef?
    guard AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success else {
        return nil
    }
    return value
}

private func children(_ element: AXUIElement) -> [AXUIElement] {
    attribute(element, kAXChildrenAttribute) as? [AXUIElement] ?? []
}

@main
struct MacMenus {
    static func main() async {
        do {
            try await inspect()
        } catch {
            FileHandle.standardError.write(Data("Menu inspection: \(error)\n".utf8))
            exit(1)
        }
    }

    @MainActor
    static func inspect() async throws {
        let env = ProcessInfo.processInfo.environment
        guard env["GITHUB_ACTIONS"] == "true", env["VSF_MENU_IMAGES"] == "1",
              let pid = pid_t(env["VSF_MENU_PID"] ?? ""), pid > 0,
              let app = NSRunningApplication(processIdentifier: pid),
              app.executableURL?.lastPathComponent.lowercased() == "visualsubforge",
              AXIsProcessTrusted(), CGPreflightScreenCaptureAccess() else {
            throw InspectionError("No matching desktop test or existing inspection access")
        }
        // Establish AppKit's window-server connection before the capture
        // service runs on a worker thread. Keep focus with the test app.
        NSApplication.shared.setActivationPolicy(.prohibited)
        let target = AXUIElementCreateApplication(pid)
        AXUIElementSetMessagingTimeout(target, 1)
        guard let value = attribute(target, kAXMenuBarAttribute),
              CFGetTypeID(value) == AXUIElementGetTypeID() else {
            throw InspectionError("Missing VSF menu bar")
        }
        let headings = children(value as! AXUIElement)
        if let image = env["VSF_STARTUP_IMAGE"] {
            let content = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: true)
            let windows = content.windows.filter {
                $0.owningApplication?.processID == pid && $0.windowLayer == 0 && $0.frame.width >= 400
            }
            guard windows.count == 1, let window = windows.first,
                  let title = headings.compactMap({ attribute($0, kAXTitleAttribute) as? String })
                    .first(where: { $0 == (env["VSF_FILE_HEADING"] ?? "File") }) else {
                throw InspectionError("No matching VSF startup window and heading")
            }
            try await save(window, path: image)
            if let path = env["VSF_PICKER_IMAGE"], let action = env["VSF_PICKER_ACTION"],
               let file = headings.first(where: { attribute($0, kAXTitleAttribute) as? String == title }) {
                try await openPicker(file, action: action, target: target, pid: pid, main: window, path: path)
            }
            if let path = env["VSF_PLAY_IMAGE"] {
                guard let group = env["VSF_PLAY_HEADING"], let action = env["VSF_PLAY_ACTION"],
                      let menu = headings.first(where: { attribute($0, kAXTitleAttribute) as? String == group }),
                      panels(target).isEmpty else { throw InspectionError("No accessible Playback menu") }
                _ = try press(menu, action: action)
                try await Task.sleep(nanoseconds: 850_000_000)
                try await save(window, path: path)
                // A cold player can still show the first frame when the
                // transport switches to Playing. Check again through EOF.
                let base = URL(fileURLWithPath: path).deletingPathExtension().path
                for (suffix, delay) in [("later", 650), ("end", 1600)] {
                    try await Task.sleep(nanoseconds: UInt64(delay) * 1_000_000)
                    guard !app.isTerminated else { throw InspectionError("Player exited during playback") }
                    try await save(window, path: base + "-" + suffix + ".png")
                }
            }
            guard app.terminate() else { throw InspectionError("VSF did not accept quit") }
            print(title)
            return
        }
        guard let prefix = env["VSF_MENU_PREFIX"], let titles = env["VSF_MENU_TITLES"] else {
            throw InspectionError("Missing menu titles")
        }
        let labels = try JSONDecoder().decode([String: String].self, from: Data(titles.utf8))
        for key in ["File", "Edit", "Cue", "Playback", "Timing", "Review", "View", "Help"] {
            guard !app.isTerminated, let title = labels[key],
                  let heading = headings.first(where: {
                      attribute($0, kAXRoleAttribute) as? String == kAXMenuBarItemRole &&
                      attribute($0, kAXTitleAttribute) as? String == title
                  }) else { throw InspectionError("Missing heading \(key)") }
            try await capture(heading, pid: pid, path: prefix + key + ".png")
            print(key)
            try await Task.sleep(nanoseconds: 150_000_000)
        }
    }

    @MainActor
    private static func panels(_ target: AXUIElement) -> [AXUIElement] {
        let roots = attribute(target, kAXWindowsAttribute) as? [AXUIElement] ?? []
        var result: [AXUIElement] = []
        for root in roots {
            let sheets = attribute(root, "AXSheets") as? [AXUIElement] ?? []
            for node in [root] + sheets + children(root) {
                let role = attribute(node, kAXRoleAttribute) as? String
                let subrole = attribute(node, kAXSubroleAttribute) as? String
                if role == kAXSheetRole || (role == kAXWindowRole &&
                    (attribute(node, kAXModalAttribute) as? Bool == true ||
                     subrole == "AXDialog" || subrole == "AXSystemDialog")) {
                    if !result.contains(where: { CFEqual($0, node) }) { result.append(node) }
                }
            }
        }
        return result
    }

    @MainActor
    private static func cancelButton(_ panel: AXUIElement) -> AXUIElement? {
        if let button = attribute(panel, kAXCancelButtonAttribute),
           CFGetTypeID(button) == AXUIElementGetTypeID() { return (button as! AXUIElement) }
        // The hosted en-US runner may expose the system button only through
        // groups in the sheet. Do not descend into the file list or webview.
        var level = [panel]
        for _ in 0..<6 {
            var groups: [AXUIElement] = []
            for node in level.flatMap(children) {
                let role = attribute(node, kAXRoleAttribute) as? String
                if role == kAXButtonRole && attribute(node, kAXTitleAttribute) as? String == "Cancel" {
                    return node
                }
                if role == kAXGroupRole || role == "AXSplitGroup" { groups.append(node) }
            }
            if groups.isEmpty { break }
            level = groups
        }
        return nil
    }

    @MainActor
    private static func press(_ menu: AXUIElement, action: String) throws -> AXError {
        let opened = AXUIElementPerformAction(menu, kAXPressAction as CFString)
        guard opened == .success || opened == .cannotComplete else {
            throw InspectionError("Menu did not open for \(action)")
        }
        let matches = children(menu).flatMap(children).filter {
            attribute($0, kAXRoleAttribute) as? String == kAXMenuItemRole &&
            attribute($0, kAXTitleAttribute) as? String == action
        }
        guard matches.count == 1, let item = matches.first,
              attribute(item, kAXEnabledAttribute) as? Bool == true else {
            throw InspectionError("Missing, ambiguous or disabled command \(action)")
        }
        let result = AXUIElementPerformAction(item, kAXPressAction as CFString)
        guard result == .success || result == .cannotComplete else {
            throw InspectionError("\(action) failed (\(result.rawValue))")
        }
        return result
    }

    @MainActor
    private static func openPicker(_ file: AXUIElement, action: String, target: AXUIElement,
                                   pid: pid_t, main: SCWindow, path: String) async throws {
        guard panels(target).isEmpty else { throw InspectionError("Unexpected panel before Open Subtitles") }
        let previous = Set(try await windows(pid).map { $0.windowID })
        let result = try press(file, action: action)
        // AppKit can expose a sheet or a separate modal window. Never
        // capture a system service's window or send an Escape keystroke.
        var observed: [AXUIElement] = []
        for _ in 0..<20 {
            try await Task.sleep(nanoseconds: 250_000_000)
            observed = panels(target)
            guard observed.count == 1, let panel = observed.first else { continue }
            try await Task.sleep(nanoseconds: 600_000_000)
            let candidates = try await windows(pid).filter {
                !previous.contains($0.windowID) && $0.frame.width >= 300 && $0.frame.height >= 150
            }
            guard candidates.count <= 1 else { throw InspectionError("Ambiguous VSF panel windows") }
            // An attached sheet can be composited into the main window.
            try await save(candidates.first ?? main, path: path, includeChildren: candidates.isEmpty)
            let cancel = cancelButton(panel)
            let actionName = cancel == nil ? kAXCancelAction : kAXPressAction
            let closed = AXUIElementPerformAction(cancel ?? panel, actionName as CFString)
            guard closed == .success || closed == .cannotComplete else {
                throw InspectionError("Subtitle panel rejected \(actionName) (\(closed.rawValue))")
            }
            for _ in 0..<12 {
                try await Task.sleep(nanoseconds: 200_000_000)
                let remaining = try await windows(pid)
                if panels(target).isEmpty && remaining.contains(where: { $0.windowID == main.windowID }) &&
                    !remaining.contains(where: { $0.windowID == candidates.first?.windowID }) { return }
            }
            throw InspectionError("Subtitle picker did not close")
        }
        let layers = try await windows(pid).map { "\($0.windowLayer) \($0.frame.size)" }
        throw InspectionError("Expected one VSF panel, found \(observed.count). AX \(result.rawValue), VSF layers \(layers)")
    }

    @MainActor
    private static func windows(_ pid: pid_t) async throws -> [SCWindow] {
        let content = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: true)
        return content.windows.filter { $0.owningApplication?.processID == pid }
    }

    @MainActor
    private static func capture(_ heading: AXUIElement, pid: pid_t, path: String) async throws {
        let previous = Set(try await windows(pid).map { $0.windowID })
        defer {
            for menu in children(heading) where attribute(menu, kAXRoleAttribute) as? String == kAXMenuRole {
                AXUIElementPerformAction(menu, kAXCancelAction as CFString)
            }
        }
        let result = AXUIElementPerformAction(heading, kAXPressAction as CFString)
        guard result == .success || result == .cannotComplete else {
            throw InspectionError("Heading action failed (\(result.rawValue))")
        }
        var observed: [SCWindow] = []
        for _ in 0..<4 {
            try await Task.sleep(nanoseconds: 250_000_000)
            observed = try await windows(pid)
            let candidates = observed.filter {
                !previous.contains($0.windowID) && $0.windowLayer > 0 &&
                $0.frame.width >= 90 && $0.frame.height >= 60
            }
            if candidates.count == 1, let popup = candidates.first {
                try await save(popup, path: path)
                return
            }
        }
        let layers = observed.map { "\($0.windowLayer) \($0.frame.size)" }
        throw InspectionError("No unique VSF popup. AX \(result.rawValue), VSF layers \(layers)")
    }

    @MainActor
    private static func save(_ window: SCWindow, path: String, includeChildren: Bool = false) async throws {
        let filter = SCContentFilter(desktopIndependentWindow: window)
        let config = SCStreamConfiguration()
        config.includeChildWindows = includeChildren
        let scale = CGFloat(filter.pointPixelScale)
        config.width = Int((filter.contentRect.width * scale).rounded())
        config.height = Int((filter.contentRect.height * scale).rounded())
        config.showsCursor = false
        config.ignoreShadowsSingleWindow = true
        let image = try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: config)
        guard let png = NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:]) else {
            throw InspectionError("Menu image unavailable")
        }
        try png.write(to: URL(fileURLWithPath: path), options: .atomic)
    }
}
