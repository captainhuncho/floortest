import XCTest
@testable import FloorTestNativeCore

/// Title and artist from a music file (board #637).
final class TrackNamesTests: XCTestCase {
    // MARK: The file's name

    private struct Example: Decodable { let file: String; let artist: String; let title: String }

    /// The same list as the website's test.
    func testEveryExampleNameGivesItsArtistAndTitle() throws {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        let data = try Data(contentsOf: root.appendingPathComponent("tests/fixtures/file-names.json"))
        let examples = try JSONDecoder().decode([Example].self, from: data)
        XCTAssertGreaterThan(examples.count, 25)
        for e in examples {
            XCTAssertEqual(TrackNames(fileName: e.file), TrackNames(title: e.title, artist: e.artist), e.file)
        }
    }

    func testANameOfOnlyAnEndingOrSpacesGivesNothing() {
        XCTAssertEqual(TrackNames(fileName: ".wav"), TrackNames())
        XCTAssertEqual(TrackNames(fileName: " _ .mp3"), TrackNames())
    }

    // MARK: Cleaning

    func testTextBecomesOnePlainLine() {
        XCTAssertEqual(TrackNames.clean("Ada\nMensah\u{0}  Live\u{202E}"), "Ada Mensah Live")
        XCTAssertEqual(TrackNames.clean("<b>Bold</b>"), "<b>Bold</b>")
        XCTAssertEqual(TrackNames.clean("Zoë 👩‍🎤"), "Zoë 👩‍🎤")
    }

    func testTextWithNothingVisibleIsEmpty() {
        for blank in ["\u{200C}\u{200D}", "\u{3164}", "\u{115F}\u{1160} \u{FFA0}\u{2800}", "\u{0301}", ""] {
            XCTAssertEqual(TrackNames.clean(blank), "")
        }
        XCTAssertEqual(TrackNames.clean("!"), "!")
        XCTAssertEqual(TrackNames.clean("음악"), "음악")
    }

    func testLongTextIsCutToTheServersLimit() {
        XCTAssertEqual(TrackNames.clean(String(repeating: "a", count: 1_000_000)).count, TrackNames.maxLength)
        let emoji = TrackNames.clean(String(repeating: "🎧", count: 300))
        XCTAssertEqual(emoji, String(repeating: "🎧", count: 100))
    }

    // MARK: What the person typed is kept

    func testANewFileFillsBothFields() {
        var f = SendForm()
        f.fill(TrackNames(title: "Last Last", artist: "Burna Boy"), over: TrackNames(), newFile: true)
        XCTAssertEqual([f.title, f.artist], ["Last Last", "Burna Boy"])
    }

    func testTagsReadLaterKeepWhatWasTyped() {
        let fromName = TrackNames(title: "my track", artist: "")
        var f = SendForm()
        f.fill(fromName, over: TrackNames(), newFile: true)
        f.artist = "Typed Artist"
        f.fill(TrackNames(title: "My Track", artist: "Tag Artist"), over: fromName, newFile: false)
        XCTAssertEqual([f.title, f.artist], ["My Track", "Typed Artist"])
    }

    func testTagsReadLaterLeaveAnEmptiedFieldEmpty() {
        let fromName = TrackNames(title: "my track", artist: "Name")
        var f = SendForm()
        f.fill(fromName, over: TrackNames(), newFile: true)
        f.title = ""
        f.fill(TrackNames(title: "My Track", artist: "Tag"), over: fromName, newFile: false)
        XCTAssertEqual([f.title, f.artist], ["", "Tag"])
    }

    func testAnotherFileReplacesOnlyWhatTheAppPutThere() {
        let first = TrackNames(title: "First", artist: "First Artist")
        var f = SendForm()
        f.fill(first, over: TrackNames(), newFile: true)
        f.title = "Typed Title"
        f.fill(TrackNames(title: "Second", artist: ""), over: first, newFile: true)
        XCTAssertEqual([f.title, f.artist], ["Typed Title", ""])
    }

    // MARK: The file's tags

    func testAnMP3sTagsWinOverItsName() async throws {
        let url = try file("mp3", id3([("TIT2", "Last Last"), ("TPE1", "Burna Boy")]) + mp3Frames)
        let names = await TrackNames.read(from: url, fileName: "bounce 3.mp3")
        XCTAssertEqual(names, TrackNames(title: "Last Last", artist: "Burna Boy"))
    }

    func testATagThatSaysOnlyTheTitleLeavesTheArtistToTheName() async throws {
        let url = try file("mp3", id3([("TIT2", "Last Last (Clean)")]) + mp3Frames)
        let names = await TrackNames.read(from: url, fileName: "Burna Boy - Last Last.mp3")
        XCTAssertEqual(names, TrackNames(title: "Last Last (Clean)", artist: "Burna Boy"))
    }

    func testTheAlbumArtistStandsInForAMissingArtist() async throws {
        let url = try file("mp3", id3([("TIT2", "Last Last"), ("TPE2", "Burna Boy")]) + mp3Frames)
        let names = await TrackNames.read(from: url, fileName: "bounce.mp3")
        XCTAssertEqual(names.artist, "Burna Boy")
    }

    func testAWAVsTagsAreRead() async throws {
        let url = try file("wav", wav(extra: chunk("id3 ", id3([("TIT2", "Last Last"), ("TPE1", "Burna Boy")]))))
        let names = await TrackNames.read(from: url, fileName: "bounce 3.wav")
        XCTAssertEqual(names, TrackNames(title: "Last Last", artist: "Burna Boy"))
    }

    func testAnUntaggedWAVGivesItsName() async throws {
        let url = try file("wav", wav(extra: Data()))
        let names = await TrackNames.read(from: url, fileName: "Burna Boy - Last Last.wav")
        XCTAssertEqual(names, TrackNames(title: "Last Last", artist: "Burna Boy"))
    }

    func testBrokenOrMissingFilesGiveTheirName() async throws {
        let expected = TrackNames(title: "Last Last", artist: "Burna Boy")
        let junk = try file("mp3", Data((0..<4_096).map { UInt8(truncatingIfNeeded: $0 &* 31) }))
        // A tag block that says it is 256 MB long, in a file that isn't.
        let lying = try file("mp3", Data("ID3".utf8) + Data([3, 0, 0, 0x7F, 0x7F, 0x7F, 0x7F]) + mp3Frames)
        let gone = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".mp3")
        for url in [junk, lying, gone] {
            let names = await TrackNames.read(from: url, fileName: "Burna Boy - Last Last.mp3")
            XCTAssertEqual(names, expected)
        }
    }

    func testAHugeTagIsCut() async throws {
        let url = try file("mp3", id3([("TIT2", String(repeating: "x", count: 3_000_000))]) + mp3Frames)
        let names = await TrackNames.read(from: url, fileName: "Burna Boy - Last Last.mp3")
        XCTAssertLessThanOrEqual(names.title.count, TrackNames.maxLength)
        XCTAssertFalse(names.title.isEmpty)
    }

    func testMarkupAndHiddenCharactersInTagsShowAsPlainText() async throws {
        let url = try file("mp3", id3([("TIT2", "<script>alert(1)</script>\n\u{202E}Last\u{200B} Last"), ("TPE1", "' OR 1=1 --\tBurna Boy")]) + mp3Frames)
        let names = await TrackNames.read(from: url, fileName: "bounce.mp3")
        XCTAssertEqual(names, TrackNames(title: "<script>alert(1)</script> Last Last", artist: "' OR 1=1 -- Burna Boy"))
    }

    func testATagOfOnlyHiddenCharactersLeavesTheFileName() async throws {
        let url = try file("mp3", id3([("TIT2", "\u{202E}\u{200B}\n \t"), ("TPE1", "\u{200D}\u{3164}")]) + mp3Frames)
        let names = await TrackNames.read(from: url, fileName: "Burna Boy - Last Last.mp3")
        XCTAssertEqual(names, TrackNames(title: "Last Last", artist: "Burna Boy"))
    }

    /// Sizes inside the file that point past its end: a text frame, and a WAV chunk.
    func testWrongSizesInsideAFileGiveItsName() async throws {
        let frame = Data("TIT2".utf8) + Data([0x7F, 0xFF, 0xFF, 0xFF, 0, 0, 1, 0xFF, 0xFE])
        let mp3 = try file("mp3", Data("ID3".utf8) + Data([3, 0, 0, 0, 0, 0, UInt8(frame.count)]) + frame + mp3Frames)
        let wave = try file("wav", wav(extra: Data("id3 ".utf8) + little(UInt32.max) + Data("ID3".utf8)))
        for url in [mp3, wave] {
            let names = await TrackNames.read(from: url, fileName: "Burna Boy - Last Last.wav")
            XCTAssertEqual(names, TrackNames(title: "Last Last", artist: "Burna Boy"))
        }
    }

    /// 40 MB of cover picture in front of the music: still read, and soon.
    func testAVeryLargeTagBlockIsReadSoon() async throws {
        let picture = Data([0]) + Data("image/jpeg".utf8) + Data([0, 3, 0]) + Data(count: 40_000_000)
        let url = try file("mp3", id3([("TIT2", "Last Last")], picture: picture) + mp3Frames)
        let started = Date()
        let names = await TrackNames.read(from: url, fileName: "Burna Boy - bounce.mp3")
        XCTAssertEqual(names, TrackNames(title: "Last Last", artist: "Burna Boy"))
        XCTAssertLessThan(Date().timeIntervalSince(started), 10)
    }

    // MARK: Small made-up files

    private func file(_ ending: String, _ data: Data) throws -> URL {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + "." + ending)
        try data.write(to: url)
        addTeardownBlock { try? FileManager.default.removeItem(at: url) }
        return url
    }

    /// An ID3v2.3 tag of text frames, with a cover picture in front if there is one.
    private func id3(_ frames: [(String, String)], picture: Data? = nil) -> Data {
        var body = Data()
        func add(_ name: String, _ content: Data) {
            body += Data(name.utf8)
            body += withUnsafeBytes(of: UInt32(content.count).bigEndian) { Data($0) }
            body += Data([0, 0])
            body += content
        }
        if let picture { add("APIC", picture) }
        for (name, text) in frames { add(name, Data([1, 0xFF, 0xFE]) + text.data(using: .utf16LittleEndian)!) }
        let n = body.count
        return Data("ID3".utf8) + Data([3, 0, 0]) + Data([21, 14, 7, 0].map { UInt8((n >> $0) & 0x7F) }) + body
    }

    /// Silent MPEG-1 Layer III frames, 128 kbit/s at 44.1 kHz.
    private var mp3Frames: Data {
        let frame = Data([0xFF, 0xFB, 0x90, 0x00]) + Data(count: 413)
        return (0..<40).reduce(Data()) { all, _ in all + frame }
    }

    private func chunk(_ id: String, _ body: Data) -> Data {
        Data(id.utf8) + little(UInt32(body.count)) + body + Data(count: body.count % 2)
    }

    private func wav(extra: Data) -> Data {
        let format = little(UInt16(1)) + little(UInt16(1)) + little(UInt32(44_100)) + little(UInt32(88_200)) + little(UInt16(2)) + little(UInt16(16))
        let inside = Data("WAVE".utf8) + chunk("fmt ", format) + chunk("data", Data(count: 8_820)) + extra
        return Data("RIFF".utf8) + little(UInt32(inside.count)) + inside
    }

    private func little<T: FixedWidthInteger>(_ n: T) -> Data { withUnsafeBytes(of: n.littleEndian) { Data($0) } }
}
