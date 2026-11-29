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

