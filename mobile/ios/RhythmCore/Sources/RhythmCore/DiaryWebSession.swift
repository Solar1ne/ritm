import Foundation
import OSLog
import WebKit

/// A private, per-download staging directory is removed when the share sheet finishes.
public struct DiaryExport: Identifiable {
    public var id: URL { url }
    public let url: URL
    private let directory: URL

    init(suggestedFilename: String) throws {
        let name = (suggestedFilename as NSString).lastPathComponent
        guard !["", ".", "..", "/"].contains(name) else { throw CocoaError(.fileWriteInvalidFileName) }
        directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        url = directory.appendingPathComponent(name)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false)
    }

    public func discard() {
        do { try FileManager.default.removeItem(at: directory) }
        catch { Logger(subsystem: "Rhythm", category: "export").error("Could not remove temporary export: \(error.localizedDescription, privacy: .private)") }
    }
}

/// Owns navigation and downloaded files for one persistent diary web view.
@MainActor public final class DiaryWebSession: NSObject, WKNavigationDelegate, WKDownloadDelegate {
    public let webView: WKWebView
    private let origin: WebOrigin
    private let openExternal: (URL) -> Void
    private let onLoaded: () -> Void
    private let onLoadError: (String) -> Void
    private let onExport: (DiaryExport) -> Void
    private let onExportError: (String) -> Void
    private var files: [ObjectIdentifier: DiaryExport] = [:]

    public init(origin: WebOrigin, openExternal: @escaping (URL) -> Void, onLoaded: @escaping () -> Void,
                onLoadError: @escaping (String) -> Void, onExport: @escaping (DiaryExport) -> Void,
                onExportError: @escaping (String) -> Void) {
        self.origin = origin
        self.openExternal = openExternal
        self.onLoaded = onLoaded
        self.onLoadError = onLoadError
        self.onExport = onExport
        self.onExportError = onExportError
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        #if os(iOS)
        config.allowsInlineMediaPlayback = true
        #endif
        webView = WKWebView(frame: .zero, configuration: config)
        super.init()
        webView.navigationDelegate = self
        webView.allowsBackForwardNavigationGestures = true
    }

    public func start() async {
        let defaults = UserDefaults.standard
        let marker = "rhythm.web-session-migrated.\(origin.url.scheme ?? "").\(origin.url.host ?? "").\(origin.url.port ?? (origin.url.scheme == "https" ? 443 : 80))"
        if !defaults.bool(forKey: marker) {
            let store = webView.configuration.websiteDataStore.httpCookieStore
            if origin.sessionCookie(in: await store.allCookies()) == nil,
               let legacy = origin.sessionCookie(in: HTTPCookieStorage.shared.cookies(for: origin.url) ?? []) {
                await store.setCookie(legacy)
            }
            // A later logout must never resurrect the native client's older cookie.
            defaults.set(true, forKey: marker)
        }
        guard !Task.isCancelled else { return }
        reload()
    }

    public func reload() {
        if webView.url != nil { webView.reload() }
        else { webView.load(URLRequest(url: origin.url)) }
    }

    public func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        guard let url = action.request.url else { return .cancel }
        let userLink = action.navigationType == .linkActivated && action.sourceFrame.isMainFrame
        switch origin.navigation(to: url, userLink: userLink, newWindow: action.targetFrame == nil,
                                 download: action.shouldPerformDownload) {
        case .page: return .allow
        case .download: return .download
        case .newWindow:
            webView.load(action.request)
            return .cancel
        case .external:
            openExternal(url)
            return .cancel
        case .cancel:
            if action.targetFrame?.isMainFrame == true && !userLink && !origin.contains(url) {
                onLoadError("Сервер перенаправил запрос за пределы настроенного адреса Ритма.")
            }
            return .cancel
        }
    }

    public func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse) async -> WKNavigationResponsePolicy {
        guard let url = response.response.url, origin.acceptsFile(url) else { return .cancel }
        if response.isForMainFrame, let http = response.response as? HTTPURLResponse, http.statusCode >= 400 {
            onLoadError("Сервер вернул ошибку HTTP \(http.statusCode).")
            return .cancel
        }
        return .allow
    }

    public func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { onLoaded() }
    public func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        onLoadError("Системный браузер выгрузил страницу. Откройте её ещё раз.")
    }
    public func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        handleLoadError(error)
    }
    public func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        handleLoadError(error)
    }
    private func handleLoadError(_ error: Error) {
        let failure = error as NSError
        // WebKit reports 102 when an intentional policy decision interrupts navigation (e.g. a download).
        if failure.domain == NSURLErrorDomain && failure.code == NSURLErrorCancelled { return }
        if failure.domain == "WebKitErrorDomain" && failure.code == 102 { return }
        onLoadError(failure.localizedDescription)
    }

    public func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }
    public func download(_ download: WKDownload, decidedPolicyForHTTPRedirection response: HTTPURLResponse,
                         newRequest request: URLRequest) async -> WKDownload.RedirectPolicy {
        guard let url = request.url, origin.contains(url) else { return .cancel }
        return .allow
    }
    public func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String,
                         completionHandler: @escaping @MainActor (URL?) -> Void) {
        guard let url = response.url, origin.acceptsFile(url) else {
            completionHandler(nil)
            onExportError("Не удалось определить файл для экспорта.")
            return
        }
        do {
            let file = try DiaryExport(suggestedFilename: suggestedFilename)
            files[ObjectIdentifier(download)] = file
            completionHandler(file.url)
        } catch {
            completionHandler(nil)
            onExportError(error.localizedDescription)
        }
    }
    public func downloadDidFinish(_ download: WKDownload) {
        if let file = files.removeValue(forKey: ObjectIdentifier(download)) { onExport(file) }
    }
    public func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        files.removeValue(forKey: ObjectIdentifier(download))?.discard()
        onExportError(error.localizedDescription)
    }
}
