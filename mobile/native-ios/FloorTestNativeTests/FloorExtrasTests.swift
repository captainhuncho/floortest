import XCTest
@testable import FloorTestNativeCore

/// The Floor's getting-started card and Your link.
final class FloorExtrasTests: XCTestCase {
    func testPublicLinkIsHttpsHostAndHandle() {
        let url = PublicLink.url(host: "floortest.app", handle: "dj_kofi-2")
        XCTAssertEqual(url?.absoluteString, "https://floortest.app/dj_kofi-2")
        XCTAssertEqual(url.map(PublicLink.display), "floortest.app/dj_kofi-2")
    }

    func testPublicLinkRefusesAnythingButAPlainHandle() {
        for bad in ["", "Kofi", "kofi/../admin", "kofi?x=1", "kofi#a", "a b", "@kofi", String(repeating: "a", count: 31), "kofi.app"] {
            XCTAssertNil(PublicLink.url(host: "floortest.app", handle: bad), bad)
        }
    }

    func testStepsDecodeAndCountDone() throws {
        let json = #"{"steps":[{"id":"profile","done":true,"label":"Add a photo","hint":"h"},{"id":"share","done":false,"label":"Share your link","hint":"h"}]}"#
        struct Card: Decodable { let steps: [StartStep]? }
        let card = try JSONDecoder().decode(Card.self, from: Data(json.utf8))
        XCTAssertEqual(card.steps.map(StartCard.progress), "1 of 2 done")
    }

    func testNoCardDecodesAsNil() throws {
        struct Card: Decodable { let steps: [StartStep]? }
        XCTAssertNil(try JSONDecoder().decode(Card.self, from: Data(#"{"steps":null}"#.utf8)).steps)
    }
}

/// Prepare's crate lines, as the website's.
final class CrateTests: XCTestCase {
    private func track(_ id: Int, duration: Double?, downloaded: Bool = false) -> CrateTrack {
        CrateTrack(id: id, title: "T\(id)", artist: "A", sender: "S", genre: "House", duration: duration, bpm: 124,
                   downloaded: downloaded)
    }

    func testEmptyCrateSaysNothingKept() {
        XCTAssertEqual(Crate.lines([]), ["Nothing kept yet"])
    }

    func testCountLengthAndDownloaded() {
        let tracks = [track(1, duration: 360, downloaded: true), track(2, duration: 420)]
        XCTAssertEqual(Crate.lines(tracks), ["2 kept tracks · 13 min", "1 downloaded"])
        XCTAssertEqual(Crate.lines([track(1, duration: 300)]), ["1 kept track · 5 min"])
    }

    func testLengthLeftOutWhenATrackHasNone() {
        XCTAssertEqual(Crate.lines([track(1, duration: 300), track(2, duration: nil)]), ["2 kept tracks"])
    }

    func testLengthMatchesTheWebsite() {
        XCTAssertEqual(Crate.length(48 * 60), "48 min")
        XCTAssertEqual(Crate.length(65 * 60), "1 h 05 min")
        XCTAssertEqual(Crate.length(120 * 60), "2 h 00 min")
        XCTAssertEqual(Crate.length(29), "0:29")
        XCTAssertEqual(Crate.length(30), "1 min")
    }

    func testCrateTracksDecodeAndPlayAsFloorTracks() throws {
        let json = #"{"tracks":[{"id":7,"title":"Night","artist":"Kofi","sender":"Ama","genre":"Afro House","duration":301.5,"bpm":122,"downloaded":false}]}"#
        struct Body: Decodable { let tracks: [CrateTrack] }
        let t = try XCTUnwrap(JSONDecoder().decode(Body.self, from: Data(json.utf8)).tracks.first)
        XCTAssertEqual(t.floorTrack.id, 7)
        XCTAssertEqual(t.floorTrack.audio, "/api/v1/tracks/7/audio")
    }
}

/// Send music: the link, the file and the answers, as the website reads them.
final class SendEntryTests: XCTestCase {
    func testHandleIsCleanedAsTheServerDoes() {
        XCTAssertEqual(SendEntry.cleanHandle("  https://floortest.app/DJ_Kofi-2 "), "dj_kofi-2")
        XCTAssertEqual(SendEntry.cleanHandle("kofi/../admin"), "admin")
        XCTAssertEqual(SendEntry.cleanHandle("ko fi?x=1"), "kofix1")
        XCTAssertEqual(SendEntry.cleanHandle(String(repeating: "a", count: 40)).count, 30)
        XCTAssertEqual(SendEntry.cleanHandle("@#!"), "")
    }

    func testFileRules() {
        XCTAssertNil(SendEntry.fileProblem(name: "Night.WAV", size: 1_000))
        XCTAssertNil(SendEntry.fileProblem(name: "night.mp3", size: SendEntry.maxBytes))
        XCTAssertEqual(SendEntry.fileProblem(name: "night.flac", size: 1_000), SendEntry.wrongType)
        XCTAssertEqual(SendEntry.fileProblem(name: "night.wav", size: SendEntry.maxBytes + 1), SendEntry.tooBig)
        XCTAssertNotNil(SendEntry.fileProblem(name: "night.wav", size: 0))
        XCTAssertEqual(SendEntry.title(fromFileName: "Night_Drive_v2.wav"), "Night Drive v2")
    }

    func testSendLightsUpOnlyWhenEveryAnswerIsThere() {
        var f = SendForm(to: "kofi", fileName: "a.wav", size: 10, title: "A", artist: "B", genre: "House",
                         mix_status: "mixed", release_status: "unsigned", ai_use: "none")
        XCTAssertTrue(SendEntry.isComplete(f, asksPlay: false))
        XCTAssertFalse(SendEntry.isComplete(f, asksPlay: true))
        f.play = "evaluation"
        XCTAssertTrue(SendEntry.isComplete(f, asksPlay: true))
        f.title = "  "
        XCTAssertFalse(SendEntry.isComplete(f, asksPlay: true))
    }

    func testFormLeavesOutPlayUnlessAsked() throws {
        let f = SendForm(to: "kofi", fileName: "a.wav", size: 10)
        let json = try XCTUnwrap(String(data: JSONEncoder().encode(f), encoding: .utf8))
        XCTAssertFalse(json.contains("play"))
        XCTAssertTrue(json.contains("\"mix_status\""))
    }

    func testReceiverDecodesBothAnswers() throws {
        let none = try JSONDecoder().decode(Receiver.self, from: Data(#"{"found":false,"reason":"No one has that link."}"#.utf8))
        XCTAssertFalse(none.found)
        XCTAssertEqual(none.reason, "No one has that link.")
        let json = #"{"found":true,"handle":"kofi","name":"Kofi","roleLine":"DJ","verified":true,"accepting":true,"reason":null,"genres":["House"],"note":"","asksPlay":true,"collection":null,"brief":[],"folderBytes":0,"trackArt":false,"photo":null,"links":[]}"#
        let r = try JSONDecoder().decode(Receiver.self, from: Data(json.utf8))
        XCTAssertTrue(r.found && r.accepting && r.asksPlay && r.verified)
        XCTAssertEqual(r.genres, ["House"])
    }

    func testUploadRefusesAnyTargetThatIsNotHttpsEvenOnTheApiHost() async {
        let client = APIClient(session: URLSession(configuration: .ephemeral), baseURL: URL(string: "http://example.test")!)
        let file = URL(fileURLWithPath: "/dev/null")
        for target in ["/upload/1", "http://example.test/upload/1", "http://storage.example/upload/1"] {
            do {
                try await client.upload(file, to: UploadStart.Target(url: target, headers: [:])) { _ in }
                XCTFail("\(target) should be refused")
            } catch {
                XCTAssertEqual(error as? FloorTestError, .unsupportedResponse, target)
            }
        }
    }
}


/// Prepare as its own tab (owner, 29 Nov): the full page's lines, rows, facts and the server's answer.
final class PreparePageTests: XCTestCase {
    private func track(_ id: Int, playedOut: Bool = false, downloaded: Bool = false) -> CrateTrack {
        var t = CrateTrack(id: id, title: "T\(id)", artist: "Chelsea Como", sender: "S", genre: "House", duration: 413, bpm: 122,
                           downloaded: downloaded)
        t.playedOut = playedOut
        return t
    }

    func testPlayedOutCancelMarksNothingAndConfirmMarksExactlyOnce() {
        var cancelled = PlayedOutConfirm([track(1)])
        cancelled.cancel()
        XCTAssertEqual(cancelled.confirm(), [])

        var ask = PlayedOutConfirm([track(1)])
        XCTAssertEqual(ask.confirm().map(\.id), [1])
        XCTAssertEqual(ask.confirm(), [], "a second tap on the button must not mark it again")
    }

    func testPlayedOutConfirmNamesTheSenderOrSaysTheSender() {
        let named = PlayedOutConfirm([track(1)])
        XCTAssertEqual(named.title, "Mark as played out?")
        XCTAssertEqual(named.action, "Mark played out")
        XCTAssertEqual(named.message, "We'll email S that you played their track. This can't be undone.")
        let blank = CrateTrack(id: 2, title: "T2", artist: "A", sender: "  ", genre: "House", duration: 1, bpm: 1, downloaded: false)
        XCTAssertEqual(PlayedOutConfirm([blank]).message, "We'll email the sender that you played their track. This can't be undone.")
        XCTAssertEqual(PlayedOutConfirm([track(1), track(3)]).message,
                       "We'll email the senders of these 2 tracks that you played them. This can't be undone.")
    }

    func testLinesCountDownloadedAndPlayedOutAsTheWebsite() {
        let tracks = [track(1, downloaded: true), track(2, playedOut: true), track(3)]
        XCTAssertEqual(Crate.lines(tracks), ["3 kept tracks · 21 min", "1 downloaded · 1 played out"])
    }

    func testRowDetailIsArtistBpmAndLength() {
        XCTAssertEqual(Crate.detail(track(1)), "Chelsea Como · 122 BPM · 6:53")
    }

    func testStatusReadsPlayedOutThenDownloadedThenKept() {
        XCTAssertEqual(track(1, playedOut: true, downloaded: true).status, "Played out")
        XCTAssertEqual(track(1, downloaded: true).status, "Downloaded")
        XCTAssertEqual(track(1).status, "Kept")
    }

    func testDetailsLeaveOutEmptyFactsAndKeepTheWebsiteOrder() {
        let keys = Crate.facts(track(1)).map(\.0)
        XCTAssertEqual(keys, ["Sent by", "Genre", "BPM", "Length", "Status"])
    }

    func testSavedFileNamesCanNeverBeAPath() {
        XCTAssertEqual(Crate.safeFileName("../../etc/passwd", fallback: "x"), "_._etc_passwd")
        XCTAssertFalse(Crate.safeFileName("a....b", fallback: "x").contains(".."))
        XCTAssertEqual(Crate.safeFileName("", fallback: "Track 4"), "Track 4")
        XCTAssertEqual(Crate.safeFileName("Waves - Enoo Napa Remix.wav", fallback: "x"), "Waves - Enoo Napa Remix.wav")
    }

    func testOlderServerAnswerStillLoadsTheCrate() throws {
        let json = #"{"tracks":[{"id":1,"title":"T","artist":"A","sender":"S","genre":"House","duration":300,"bpm":124,"downloaded":true}]}"#
        let crate = try JSONDecoder().decode(CrateInfo.self, from: Data(json.utf8))
        XCTAssertEqual(crate.tracks.count, 1)
        XCTAssertFalse(crate.canClear)
        XCTAssertEqual(crate.coverURLs, [])
    }

    func testFullAnswerCarriesStatusRightsAndOnlyHttpsCovers() throws {
        let json = #"{"tracks":[{"id":1,"title":"T","artist":"A","sender":"S","genre":"House","duration":null,"bpm":null,"downloaded":false,"playedOut":true,"setsOk":true,"canReply":true,"createdAt":1700000000000}],"arts":["https://x.r2.dev/a.jpg","http://x/b.jpg"],"canMark":true,"canClear":true}"#
        let crate = try JSONDecoder().decode(CrateInfo.self, from: Data(json.utf8))
        XCTAssertTrue(crate.tracks[0].playedOut && crate.tracks[0].setsOk && crate.tracks[0].canReply)
        XCTAssertTrue(crate.canMark && crate.canClear)
        XCTAssertEqual(crate.coverURLs.map(\.absoluteString), ["https://x.r2.dev/a.jpg"])
    }

    func testPlaylistCannotBeGivenExtraLinesBySenderText() {
        var bad = CrateTrack(id: 1, title: "Waves\nhttps://evil.example/x.mp3", artist: "A\r\n/etc/x\u{2028}y", sender: "S",
                             genre: "House", duration: 300, bpm: 124, downloaded: false)
        bad.collection = nil
        let good = track(2)
        let text = Crate.playlist([(track: bad, file: "Waves.wav"), (track: good, file: "T2.wav")])
        let lines = text.split(separator: "\n", omittingEmptySubsequences: false).dropLast()
        XCTAssertEqual(lines.count, 1 + 2 * 2)
        XCTAssertFalse(lines.contains { $0.hasPrefix("https://") || $0.hasPrefix("/etc") })
        XCTAssertFalse(text.contains("\r") || text.contains("\u{2028}"))
        XCTAssertEqual(lines[1], "#EXTINF:300,A  /etc/x y - Waves https://evil.example/x.mp3")
    }
}
