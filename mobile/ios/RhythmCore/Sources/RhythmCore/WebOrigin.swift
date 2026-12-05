import Foundation

/// Only the configured first-party origin may receive authenticated navigation.
public struct WebOrigin: Sendable {
    public let url: URL

    public init?(_ address: String, allowSimulatorLoopback: Bool = false) {
        guard let components = URLComponents(string: address),
              let host = components.host, !host.isEmpty,
              components.user == nil, components.password == nil,
              components.query == nil, components.fragment == nil,
              components.path.isEmpty || components.path == "/",
              components.scheme == "https" ||
                (allowSimulatorLoopback && components.scheme == "http" && host == "127.0.0.1"),
              let url = components.url else { return nil }
        self.url = url
    }

    private func port(_ url: URL) -> Int? {
        url.port ?? (url.scheme == "https" ? 443 : 80)
    }

    func contains(_ candidate: URL) -> Bool {
        candidate.user == nil && candidate.password == nil &&
        candidate.scheme == url.scheme && candidate.host?.lowercased() == url.host?.lowercased() &&
        port(candidate) == port(url)
    }

    func acceptsFile(_ candidate: URL) -> Bool {
        if candidate.scheme == "blob" {
            guard let owner = URL(string: String(candidate.absoluteString.dropFirst("blob:".count))) else { return false }
            return contains(owner)
        }
        return contains(candidate)
    }

    enum Navigation { case page, newWindow, external, download, cancel }

    func navigation(to candidate: URL, userLink: Bool, newWindow: Bool, download: Bool) -> Navigation {
        if download { return acceptsFile(candidate) ? .download : .cancel }
        if contains(candidate) {
            // These informational pages have always opened in the system browser.
            if userLink && ["/privacy.html", "/support.html"].contains(candidate.path) { return .external }
            return newWindow ? (userLink ? .newWindow : .cancel) : .page
        }
        guard userLink, candidate.scheme == "https", candidate.host != nil,
              candidate.user == nil, candidate.password == nil else { return .cancel }
        return .external
    }

    func sessionCookie(in cookies: [HTTPCookie]) -> HTTPCookie? {
        cookies.first {
            $0.name == "rhythm_session" && $0.path == "/" &&
            $0.domain.lowercased() == url.host?.lowercased() &&
            ($0.expiresDate.map { $0 > Date() } ?? true) && (!$0.isSecure || url.scheme == "https")
        }
    }
}
