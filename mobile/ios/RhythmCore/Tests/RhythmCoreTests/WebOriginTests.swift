import Foundation
import Testing
@testable import RhythmCore

@Suite struct WebOriginTests {
    @Test func validatesReleaseAndSimulatorConfiguration() {
        #expect(WebOrigin("https://ritm.example/") != nil)
        for address in ["", "ritm.example", "https://example.test/subpath", "https://user@example.test",
                        "https://example.test?token=x", "https://example.test/#route", "http://127.0.0.1:8080"] {
            #expect(WebOrigin(address) == nil)
        }
        #expect(WebOrigin("http://127.0.0.1:18085", allowSimulatorLoopback: true) != nil)
        #expect(WebOrigin("http://192.168.0.2", allowSimulatorLoopback: true) == nil)
    }

    @Test func handlesLinksAndFileDownloads() throws {
        let origin = try #require(WebOrigin("https://example.test"))
        let cases: [(String, Bool, Bool, Bool, WebOrigin.Navigation)] = [
            ("https://EXAMPLE.test:443/#week", false, false, false, .page),
            ("https://example.test/support.html", true, false, false, .external),
            ("https://example.test/data", true, true, false, .newWindow),
            ("https://example.test/data", false, true, false, .cancel),
            ("https://other.test/source", true, true, false, .external),
            ("https://other.test", false, false, false, .cancel),
            ("https://example.test:444", false, false, false, .cancel),
            ("https://user@example.test", true, false, false, .cancel),
            ("https://example.test/docs/openapi.json", true, false, true, .download),
            ("blob:https://example.test/23a", false, false, true, .download),
            ("blob:https://other.test/23a", false, false, true, .cancel),
            ("blob:https://example.test/23a", false, false, false, .cancel),
            ("file:///tmp/profile", true, false, true, .cancel),
            ("data:text/plain,hello", true, false, false, .cancel),
        ]
        for (address, userLink, newWindow, download, expected) in cases {
            let url = try #require(URL(string: address))
            #expect(origin.navigation(to: url, userLink: userLink, newWindow: newWindow, download: download) == expected)
        }
    }

    @Test func migratesOnlyLiveSessionForTheExactDeploymentHost() throws {
        let origin = try #require(WebOrigin("https://example.test"))
        func cookie(_ domain: String, _ name: String, _ path: String = "/", expires: Date = .distantFuture) throws -> HTTPCookie {
            try #require(HTTPCookie(properties: [.domain: domain, .path: path, .name: name, .value: "test", .expires: expires]))
        }
        let legacy = try cookie("example.test", "rhythm_session")
        let others = try [cookie("evil.example.test", "rhythm_session"), cookie("example.test", "other"),
                          cookie("example.test", "rhythm_session", "/api"), cookie("example.test", "rhythm_session", expires: .distantPast)]
        #expect(origin.sessionCookie(in: others) == nil)
        #expect(origin.sessionCookie(in: others + [legacy])?.value == legacy.value)
    }

    @Test func exportPreservesFilenameAndOwnsOnlyItsTemporaryDirectory() throws {
        for name in ["", ".", "..", "/"] {
            #expect(throws: CocoaError.self) { try DiaryExport(suggestedFilename: name) }
        }
        let first = try DiaryExport(suggestedFilename: "../rhythm.json")
        defer { first.discard() }
        let second = try DiaryExport(suggestedFilename: "rhythm.json")
        #expect(first.url.lastPathComponent == "rhythm.json")
        #expect(first.url.deletingLastPathComponent() != second.url.deletingLastPathComponent())
        let contents = Data("{}".utf8)
        try contents.write(to: first.url)
        try contents.write(to: second.url)
        second.discard()
        #expect(!FileManager.default.fileExists(atPath: second.url.path))
        #expect(try Data(contentsOf: first.url) == contents)
    }
}
