import Foundation
import XCTest
@testable import FloorTestNativeCore

/// Making a callout or a project from + Add (#366, #369): what the routes say the person may do, the two POSTs,
/// and the server's own words when it says no.
final class CollectionsCreateTests: XCTestCase {
    private var client: APIClient!

    override func setUp() {
        super.setUp()
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [MockURLProtocol.self]
        client = APIClient(session: URLSession(configuration: configuration), baseURL: URL(string: "https://example.test")!)
    }

    override func tearDown() {
        MockURLProtocol.handler = nil
        client = nil
        super.tearDown()
    }

    private static func reply(_ request: URLRequest, _ status: Int, _ json: String) -> (HTTPURLResponse, Data) {
        (HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!, Data(json.utf8))
    }

    private static func body(_ request: URLRequest) -> [String: Any] {
        let data = request.httpBody ?? request.httpBodyStream.map { stream in
            stream.open(); defer { stream.close() }
            var out = Data(); var buf = [UInt8](repeating: 0, count: 1024)
            while stream.hasBytesAvailable { let n = stream.read(&buf, maxLength: buf.count); if n <= 0 { break }; out.append(buf, count: n) }
            return out
        } ?? Data()
        return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
    }

    func testCollectionsPageCarriesCanCreate() async throws {
        MockURLProtocol.handler = { request in
            Self.reply(request, 200, #"{"collections":[],"canCreate":true,"canStopAt":false,"canShare":true,"genres":{"suggested":[],"max":5,"maxLength":30}}"#)
        }
        let page = try await client.collectionsPage(token: "access")
        XCTAssertEqual(page.canCreate, true)
        XCTAssertTrue(page.collections.isEmpty)
    }

    func testOlderServerMeansNoCreate() async throws {
        MockURLProtocol.handler = { request in Self.reply(request, 200, #"{"collections":[]}"#) }
        let page = try await client.collectionsPage(token: "access")
        XCTAssertNil(page.canCreate)
    }

    func testCreateCalloutPostsNameAndReceiving() async throws {
        MockURLProtocol.handler = { request in
            XCTAssertEqual(request.url?.path, "/api/v1/collections")
            XCTAssertEqual(request.httpMethod, "POST")
            XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer access")
            let b = Self.body(request)
            XCTAssertEqual(b["name"] as? String, "Friday set")
            XCTAssertEqual(b["receiving"] as? Bool, true)
            return Self.reply(request, 201, #"{"collection":{"id":9,"name":"Friday set","active":true,"closed":false,"closesAt":null,"tracks":0,"waiting":0,"kept":0}}"#)
        }
        let made = try await client.createCallout(name: "Friday set", receiving: true, token: "access")
        XCTAssertEqual(made.id, 9)
    }

    func testCreateProjectPostsName() async throws {
        MockURLProtocol.handler = { request in
            XCTAssertEqual(request.url?.path, "/api/v1/projects")
            XCTAssertEqual(request.httpMethod, "POST")
            XCTAssertEqual(Self.body(request)["name"] as? String, "Peak time")
            return Self.reply(request, 201, #"{"project":{"id":4,"name":"Peak time","tracks":0,"duration":0,"createdAt":5,"art":null}}"#)
        }
        let made = try await client.createProject(name: "Peak time", token: "access")
        XCTAssertEqual(made.name, "Peak time")
    }

    func testServerWordsComeBack() async {
        MockURLProtocol.handler = { request in Self.reply(request, 409, #"{"error":"You can have up to 100 projects."}"#) }
        do { _ = try await client.createProject(name: "x", token: "access"); XCTFail("Expected an error") }
        catch { XCTAssertEqual(error.localizedDescription, "You can have up to 100 projects.") }
    }

    func testNameIsTrimmedAndBounded() {
        XCTAssertEqual(NewCollectionName.valid("  Peak time  "), "Peak time")
        XCTAssertNil(NewCollectionName.valid("   "))
        XCTAssertNil(NewCollectionName.valid(String(repeating: "a", count: 61)))
        XCTAssertEqual(NewCollectionName.valid(String(repeating: "a", count: 60))?.count, 60)
    }

    func testBlankProjectTakesTheNextDefaultName() {
        XCTAssertEqual(NewCollectionName.defaultProject(existing: []), "FloorTest Project 01")
        XCTAssertEqual(NewCollectionName.defaultProject(existing: ["Closing set", "FloorTest Project 01"]), "FloorTest Project 02")
        // One past the highest, even with gaps or a renamed one in between.
        XCTAssertEqual(NewCollectionName.defaultProject(existing: ["FloorTest Project 03", "FloorTest Project 01"]), "FloorTest Project 04")
        XCTAssertEqual(NewCollectionName.defaultProject(existing: ["FloorTest Project 09"]), "FloorTest Project 10")
        XCTAssertEqual(NewCollectionName.defaultProject(existing: ["FloorTest Project Draft"]), "FloorTest Project 01")
    }

    func testBlankFolderTakesTheNextDefaultName() {
        XCTAssertEqual(NewCollectionName.defaultFolder(existing: []), "FloorTest Folder 01")
        XCTAssertEqual(NewCollectionName.defaultFolder(existing: ["Sunday sets", "FloorTest Folder 02"]), "FloorTest Folder 03")
        // Project names don't count toward folder numbers.
        XCTAssertEqual(NewCollectionName.defaultFolder(existing: ["FloorTest Project 05"]), "FloorTest Folder 01")
    }

    // MARK: Track menus (track-menus spec v1)

    func testAddProjectTrackPostsToReviewOrPrepare() async throws {
        for (target, path) in [(ProjectTrackTarget.review, "review"), (.prepare, "prepare")] {
            MockURLProtocol.handler = { request in
                XCTAssertEqual(request.url?.path, "/api/v1/projects/tracks/42/\(path)")
                XCTAssertEqual(request.httpMethod, "POST")
                XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer access")
                return Self.reply(request, 201, #"{"trackId":77,"already":false}"#)
            }
            let r = try await client.addProjectTrack(42, to: target, token: "access")
            XCTAssertEqual(r, ProjectTrackAdded(trackId: 77, already: false))
        }
    }

    func testAddProjectTrackRefusalShowsTheServerWords() async {
        MockURLProtocol.handler = { request in Self.reply(request, 404, #"{"error":"Not found"}"#) }
        do {
            _ = try await client.addProjectTrack(42, to: .review, token: "access")
            XCTFail("expected a refusal")
        } catch FloorTestError.message(let words) {
            XCTAssertEqual(words, "Not found")
        } catch { XCTFail("unexpected \(error)") }
    }

    func testTrackMenuWords() {
        XCTAssertEqual(TrackMenu.added("Dusk", to: .review, already: false), "Added Dusk to your review queue")
        XCTAssertEqual(TrackMenu.added("Dusk", to: .review, already: true), "Dusk is already in your review queue")
        XCTAssertEqual(TrackMenu.added("Dusk", to: .prepare, already: false), "Added Dusk to Prepare")
        XCTAssertEqual(TrackMenu.more("Dusk"), "More for Dusk")
        XCTAssertEqual(TrackMenu.failed, "Couldn't do that. Try again.")
    }

    func testOpenInQueueOnlyForWaitingTracks() {
        XCTAssertTrue(TrackMenu.opensInQueue(decision: nil))
        XCTAssertTrue(TrackMenu.opensInQueue(decision: "waiting"))
        XCTAssertFalse(TrackMenu.opensInQueue(decision: "kept"))
        XCTAssertFalse(TrackMenu.opensInQueue(decision: "passed"))
    }

    // MARK: Temporary export folders (Safety, #996 follow-up)

    func testTempExportFindsTheFolderUnderTemp() {
        let temp = URL(fileURLWithPath: "/private/var/tmp", isDirectory: true)
        let file = URL(fileURLWithPath: "/private/var/tmp/ABC-123/Night set/01 Dusk.wav")
        XCTAssertEqual(TempExport.folder(of: file, in: temp)?.lastPathComponent, "ABC-123")
        XCTAssertEqual(TempExport.folder(of: URL(fileURLWithPath: "/private/var/tmp/ABC-123/Dusk.wav"), in: temp)?.lastPathComponent, "ABC-123")
    }

    func testTempExportNeverTouchesAnythingOutsideTemp() {
        let temp = URL(fileURLWithPath: "/private/var/tmp", isDirectory: true)
        XCTAssertNil(TempExport.folder(of: URL(fileURLWithPath: "/private/var/tmp"), in: temp))
        XCTAssertNil(TempExport.folder(of: URL(fileURLWithPath: "/private/var/tmp/loose.wav"), in: temp))
        XCTAssertNil(TempExport.folder(of: URL(fileURLWithPath: "/Users/me/Documents/a/b.wav"), in: temp))
        XCTAssertNil(TempExport.folder(of: URL(fileURLWithPath: "/private/var/tmpx/a/b.wav"), in: temp))
        XCTAssertNil(TempExport.folder(of: URL(fileURLWithPath: "/private/var/tmp/../../etc/a/b"), in: temp))
    }

    func testTempExportCleanUpDeletesTheWholeFolder() throws {
        let temp = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        let dir = temp.appendingPathComponent("EXPORT", isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let file = dir.appendingPathComponent("Dusk.wav")
        try Data("x".utf8).write(to: file)
        TempExport.cleanUp(file, temp: temp)
        XCTAssertFalse(FileManager.default.fileExists(atPath: dir.path))
        XCTAssertTrue(FileManager.default.fileExists(atPath: temp.path))
        try? FileManager.default.removeItem(at: temp)
    }

    // MARK: Track menus part 2: Add a note, Move to callout

    func testAddNotePostsToTheTrack() async throws {
        MockURLProtocol.handler = { request in
            XCTAssertEqual(request.url?.path, "/api/v1/tracks/42/note")
            XCTAssertEqual(request.httpMethod, "POST")
            return Self.reply(request, 200, #"{"ok":true}"#)
        }
        try await client.addNote(trackID: 42, body: "Play at 2am", token: "access")
    }

    func testMoveTrackPostsTheCalloutAndReadsMoved() async throws {
        MockURLProtocol.handler = { request in
            XCTAssertEqual(request.url?.path, "/api/v1/tracks/42/move")
            XCTAssertEqual(request.httpMethod, "POST")
            return Self.reply(request, 200, #"{"ok":true,"moved":false}"#)
        }
        let moved = try await client.moveTrack(42, toCallout: 7, token: "access")
        XCTAssertFalse(moved)
    }

    func testNoteIsTrimmedAndCut() {
        XCTAssertEqual(TrackMenu.note("  hi  \n"), "hi")
        XCTAssertEqual(TrackMenu.note("   "), "")
        XCTAssertEqual(TrackMenu.note(String(repeating: "a", count: 5000)).count, 4000)
    }

    func testMenuPart2Words() {
        XCTAssertEqual(TrackMenu.addNote, "Add a note")
        XCTAssertEqual(TrackMenu.noteLabel, "Private note, never sent to the sender")
        XCTAssertEqual(TrackMenu.saveNote, "Save note")
        XCTAssertEqual(TrackMenu.noteSaved, "Note saved")
        XCTAssertEqual(TrackMenu.moveToCallout, "Move to callout")
        XCTAssertEqual(TrackMenu.moved("Dusk", to: "Summer"), "Moved Dusk to Summer")
    }

    func testMoveTargetsLeaveOutTheCurrentCallout() {
        let a = CollectionSummary(id: 1, name: "A", active: true, closed: false, closesAt: nil, tracks: 1, waiting: 0, kept: 0)
        let b = CollectionSummary(id: 2, name: "B", active: false, closed: true, closesAt: nil, tracks: 1, waiting: 0, kept: 0)
        XCTAssertEqual(TrackMenu.moveTargets([a, b], from: 1).map(\.id), [2])
    }

    // MARK: Copy link (track menus spec v2)

    func testQueueLinkIsTheWebsiteQueueAddressWithNoToken() {
        let api = APIClient(baseURL: URL(string: "https://floortest.app")!)
        XCTAssertEqual(api.queueLink(trackID: 42)?.absoluteString,
                       "https://floortest.app/dashboard/review?view=queue&s=all&t=42")
        XCTAssertEqual(TrackMenu.linkCopied, "Link copied. It opens this track for people on this desk.")
    }

    func testQueueLinkRefusesPlainHttpAndBadIDs() {
        XCTAssertNil(APIClient(baseURL: URL(string: "http://floortest.app")!).queueLink(trackID: 42))
        XCTAssertNil(APIClient(baseURL: URL(string: "https://floortest.app")!).queueLink(trackID: 0))
    }

    // MARK: Team group: Shortlist, Comment for the team (#1004)

    func testShortlistTogglesAndReadsTheNewState() async throws {
        MockURLProtocol.handler = { request in
            XCTAssertEqual(request.url?.path, "/api/v1/tracks/42/shortlist")
            XCTAssertEqual(request.httpMethod, "POST")
            return Self.reply(request, 200, #"{"shortlisted":true}"#)
        }
        let on = try await client.toggleShortlist(trackID: 42, token: "access")
        XCTAssertTrue(on)
    }

    func testTeamCommentsReadAndPost() async throws {
        MockURLProtocol.handler = { request in
            XCTAssertEqual(request.url?.path, "/api/v1/tracks/42/comments")
            if request.httpMethod == "GET" {
                return Self.reply(request, 200, #"{"comments":[{"id":1,"body":"<b>hi</b>","author":"Ama","createdAt":"2026-12-10","canDelete":true}]}"#)
            }
            XCTAssertEqual(Self.body(request)["body"] as? String, "Big tune")
            return Self.reply(request, 200, #"{"ok":true}"#)
        }
        let list = try await client.teamComments(trackID: 42, token: "access")
        XCTAssertEqual(list, [TeamComment(id: 1, body: "<b>hi</b>", author: "Ama")])
        try await client.addTeamComment(trackID: 42, body: "Big tune", token: "access")
    }

    func testTeamFieldsDecodeAndAreOptional() throws {
        let team = #"{"collection":{"id":1,"name":"A"},"team":true,"tracks":[{"id":1,"title":"a","artist":"b","sender":"c","genre":"d","duration":null,"bpm":null,"decision":null,"createdAt":0,"audio":"","shortlistedBy":"Kofi","comments":2}]}"#
        let d = try JSONDecoder().decode(CollectionDetail.self, from: Data(team.utf8))
        XCTAssertEqual(d.team, true)
        XCTAssertEqual(d.tracks[0].shortlistedBy, "Kofi")
        XCTAssertEqual(d.tracks[0].comments, 2)
        let old = #"{"collection":{"id":1,"name":"A"},"tracks":[]}"#
        XCTAssertNil(try JSONDecoder().decode(CollectionDetail.self, from: Data(old.utf8)).team)
    }

    func testTeamWords() {
        XCTAssertEqual(TrackMenu.shortlist, "Shortlist")
        XCTAssertEqual(TrackMenu.shortlisted(by: "Kofi"), "Shortlisted by Kofi")
        XCTAssertEqual(TrackMenu.commentForTeam, "Comment for the team")
        XCTAssertEqual(TrackMenu.posting, "Posting…")
        XCTAssertEqual(TrackMenu.teamNote, "Only you and the team see comments and the shortlist.")
        XCTAssertEqual(TrackMenu.comment(String(repeating: "a", count: 1200)).count, 1000)
    }
}

