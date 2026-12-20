// Inspect only menu headings in the test app. Never send global input,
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
              let prefix = env["VSF_MENU_PREFIX"], let titles = env["VSF_MENU_TITLES"],
              let app = NSRunningApplication(processIdentifier: pid),
              app.executableURL?.lastPathComponent.lowercased() == "visualsubforge",
              AXIsProcessTrusted(), CGPreflightScreenCaptureAccess() else {
            throw InspectionError("No matching desktop test or existing inspection access")
        }
        let labels = try JSONDecoder().decode([String: String].self, from: Data(titles.utf8))
        let target = AXUIElementCreateApplication(pid)
        AXUIElementSetMessagingTimeout(target, 1)
        guard let value = attribute(target, kAXMenuBarAttribute),
              CFGetTypeID(value) == AXUIElementGetTypeID() else {
            throw InspectionError("Missing VSF menu bar")
        }
        let headings = children(value as! AXUIElement)
        for key in ["File", "Edit", "Cue", "Playback", "Review", "View", "Help"] {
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

    private static func popups(_ pid: pid_t) async throws -> [SCWindow] {
        let content = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: true)
        return content.windows.filter {
            $0.owningApplication?.processID == pid && $0.windowLayer > 0 &&
            $0.frame.width >= 90 && $0.frame.height >= 60
        }
    }

    @MainActor
    private static func capture(_ heading: AXUIElement, pid: pid_t, path: String) async throws {
        let previous = Set(try await popups(pid).map { $0.windowID })
        defer {
            for menu in children(heading) where attribute(menu, kAXRoleAttribute) as? String == kAXMenuRole {
                AXUIElementPerformAction(menu, kAXCancelAction as CFString)
            }
        }
        let result = AXUIElementPerformAction(heading, kAXPressAction as CFString)
        guard result == .success || result == .cannotComplete else {
            throw InspectionError("Heading action failed (\(result.rawValue))")
        }
        try await Task.sleep(nanoseconds: 300_000_000)
        let candidates = try await popups(pid).filter { !previous.contains($0.windowID) }
        guard candidates.count == 1, let popup = candidates.first else {
            throw InspectionError("Expected one new VSF menu window, found \(candidates.count)")
        }
        let filter = SCContentFilter(desktopIndependentWindow: popup)
        let config = SCStreamConfiguration()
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
