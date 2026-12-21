// Read only the reader's own windows. Never capture the desktop, request
// permissions or save images. The parent keeps only matching status counts.
import AppKit
import ScreenCaptureKit
import Vision

@main
struct VoiceOverCaptions {
    @MainActor
    static func main() async {
        let env = ProcessInfo.processInfo.environment
        guard env["GITHUB_ACTIONS"] == "true", env["VSF_READER"] == "VoiceOver",
              env["VSF_RUNNER_ENVIRONMENT"] == "github-hosted" else { exit(1) }
        NSApplication.shared.setActivationPolicy(.prohibited)
        // The driver launches an unbundled executable. Bring only this
        // test app forward once, before observing any keyboard focus.
        if CommandLine.arguments.count == 2 {
            guard let pid = pid_t(CommandLine.arguments[1]), pid > 0,
                  let app = NSRunningApplication(processIdentifier: pid),
                  app.executableURL?.lastPathComponent.lowercased() == "visualsubforge" else { exit(1) }
            if !app.isActive { app.activate(options: []) }
            return
        }
        guard CGPreflightScreenCaptureAccess() else {
            fputs("No existing access for VoiceOver captions\n", stderr)
            exit(1)
        }
        while readLine() == "sample" {
            do {
                let text = try await sample()
                print(text.replacingOccurrences(of: "\n", with: " "))
                fflush(stdout)
            } catch {
                fputs("Cannot read VoiceOver panel\n", stderr)
                exit(1)
            }
        }
    }

    @MainActor
    static func sample() async throws -> String {
        let content = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: true)
        let windows = content.windows.filter {
            guard let owner = $0.owningApplication,
                  owner.bundleIdentifier.lowercased().hasPrefix("com.apple.voiceover") else { return false }
            return $0.frame.width >= 100 && $0.frame.height >= 20
        }
        guard !windows.isEmpty else {
            fputs("No visible VoiceOver panel\n", stderr)
            exit(1)
        }
        var lines: [String] = []
        for window in windows {
            let filter = SCContentFilter(desktopIndependentWindow: window)
            let config = SCStreamConfiguration()
            config.includeChildWindows = false
            config.showsCursor = false
            config.ignoreShadowsSingleWindow = true
            config.width = Int(filter.contentRect.width * CGFloat(filter.pointPixelScale))
            config.height = Int(filter.contentRect.height * CGFloat(filter.pointPixelScale))
            let image = try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: config)
            let request = VNRecognizeTextRequest()
            request.recognitionLanguages = ["en-US", "fr-FR"]
            request.usesLanguageCorrection = false
            try VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
            lines += (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }
        }
        return lines.joined(separator: " ")
    }
}
