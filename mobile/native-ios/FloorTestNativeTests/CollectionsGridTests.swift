import XCTest
@testable import FloorTestNativeCore

/// The Collections grid's card words, status, sort and columns.
final class CollectionsGridTests: XCTestCase {
    private func c(_ id: Int, _ name: String, active: Bool = true, closed: Bool = false, closesAt: Double? = nil,
                   tracks: Int = 0, waiting: Int = 0) -> CollectionSummary {
        CollectionSummary(id: id, name: name, active: active, closed: closed, closesAt: closesAt,
                          tracks: tracks, waiting: waiting, kept: 0)
    }
    private let day: (Double) -> String = { _ in "Fri 11 Dec" }

    func testStatusSaysReceivingNotReceivingOrClosed() {
        XCTAssertEqual(c(1, "A").status, .receiving)
        XCTAssertEqual(c(1, "A", active: false).status, .notReceiving)
        XCTAssertEqual(c(1, "A", closed: true).status, .closed)
        XCTAssertEqual(c(1, "A", active: true, closed: true).status.label, "CLOSED")
    }

    func testInitialsTakeTwoWordsOrTwoLetters() {
        XCTAssertEqual(c(1, "Summer Edits").initials, "SE")
        XCTAssertEqual(c(1, "villagers callout 2026").initials, "VC")
        XCTAssertEqual(c(1, "Warehouse").initials, "WA")
        XCTAssertEqual(c(1, "— Late / night").initials, "LN")
        XCTAssertEqual(c(1, "").initials, "")
    }

    func testCardNoteShowsClosingDayWhileOpenElseTrackCount() {
        XCTAssertEqual(c(1, "A", closesAt: 1, tracks: 4).cardNote(day: day), "Closes Fri 11 Dec")
        XCTAssertEqual(c(1, "A", closed: true, closesAt: 1, tracks: 4).cardNote(day: day), "4 tracks")
        XCTAssertEqual(c(1, "A", tracks: 1).cardNote(day: day), "1 track")
    }

    func testSpokenLabelSaysStatusWaitingNewAndNote() {
        XCTAssertEqual(c(1, "Summer Edits", tracks: 3, waiting: 2).spokenLabel(new: 1, day: day),
                       "Summer Edits, receiving, 2 waiting, 1 new, 3 tracks")
        XCTAssertEqual(c(1, "Old", closed: true).spokenLabel(new: 0, day: day), "Old, closed, 0 waiting, 0 tracks")
    }

    func testSortKeepsServerOrderOnTies() {
        let list = [c(1, "b", active: false), c(2, "a", closed: true), c(3, "c", waiting: 5), c(4, "d")]
        XCTAssertEqual(CollectionSort.receivingFirst.apply(list).map(\.id), [3, 4, 1, 2])
        XCTAssertEqual(CollectionSort.newest.apply(list).map(\.id), [4, 3, 2, 1])
        XCTAssertEqual(CollectionSort.mostWaiting.apply(list).map(\.id), [3, 1, 2, 4])
        XCTAssertEqual(CollectionSort.name.apply(list).map(\.id), [2, 1, 3, 4])
    }

    func testGridColumnsFollowWidthAndTextSize() {
        XCTAssertEqual(CollectionsGrid(width: 390, accessibilitySize: false).columns, 2)
        XCTAssertEqual(CollectionsGrid(width: 820, accessibilitySize: false).columns, 3)
        XCTAssertEqual(CollectionsGrid(width: 1180, accessibilitySize: false).columns, 4)
        XCTAssertEqual(CollectionsGrid(width: 1180, accessibilitySize: true).columns, 1)
    }

    func testWebsiteLinkIsFixedPathOnServerHost() {
        XCTAssertEqual(CollectionsWebsite.url(host: "floortest.app").absoluteString, "https://floortest.app/dashboard/collections")
        XCTAssertEqual(CollectionsWebsite.url(host: nil).host, "floortest.app")
    }

    func testNothingToMakeUntilTheAppCan() {
        XCTAssertFalse(CollectionsAbilities.importAudio)
    }

    func testAddMenuOffersOnlyWhatTheAppCanDo() {
        XCTAssertEqual(CollectionsAddItem.items(callouts: true, canCreateCallout: true, canCreateProject: true, canImport: true), [.callout])
        XCTAssertEqual(CollectionsAddItem.items(callouts: true, canCreateCallout: false, canCreateProject: true, canImport: true), [])
        XCTAssertEqual(CollectionsAddItem.items(callouts: false, canCreateCallout: true, canCreateProject: true, canImport: true), [.importAudio, .project])
        XCTAssertEqual(CollectionsAddItem.items(callouts: false, canCreateCallout: true, canCreateProject: true, canImport: false), [.project])
        XCTAssertEqual(CollectionsAddItem.project.line, "A playlist of your own tracks")
        XCTAssertEqual(CollectionsAddItem.items(callouts: false, canCreateCallout: true, canCreateProject: true, canImport: false,
                                                canCreateFolder: true), [.project, .folder])
        XCTAssertEqual(CollectionsAddItem.items(callouts: true, canCreateCallout: true, canCreateProject: true, canImport: false,
                                                canCreateFolder: true), [.callout])
    }

    func testFoldersSplitTheProjectsAndOlderServersStillDecode() throws {
        let json = #"{"projects":[{"id":1,"name":"Warm-up","tracks":2,"duration":400,"createdAt":1,"art":null,"folderId":7},{"id":2,"name":"Peak","tracks":0,"duration":0,"createdAt":2,"art":null,"folderId":null},{"id":3,"name":"Gone","tracks":0,"duration":0,"createdAt":3,"art":null,"folderId":99}],"canCreate":true,"folders":[{"id":7,"name":"Sunday","count":1,"createdAt":0,"art":null}]}"#
        let page = try JSONDecoder().decode(ProjectsPage.self, from: Data(json.utf8))
        XCTAssertEqual(page.loose.map(\.id), [3, 2])
        XCTAssertEqual(page.projects(in: page.folders![0]).map(\.id), [1])
        XCTAssertEqual(page.folders?.first?.note, "1 project")
        let old = #"{"projects":[{"id":1,"name":"A","tracks":0,"duration":0,"createdAt":1,"art":null}]}"#
        let older = try JSONDecoder().decode(ProjectsPage.self, from: Data(old.utf8))
        XCTAssertNil(older.folders)
        XCTAssertEqual(older.loose.map(\.id), [1])
    }

    func testAProjectChangeSendsOnlyWhatChanged() throws {
        func json(_ c: ProjectChange) throws -> String {
            let e = JSONEncoder(); e.outputFormatting = .sortedKeys
            return String(decoding: try e.encode(c), as: UTF8.self)
        }
        XCTAssertEqual(try json(ProjectChange(name: "Closing set")), #"{"name":"Closing set"}"#)
        XCTAssertEqual(try json(ProjectChange(folder: .some(7))), #"{"folderId":7}"#)
        XCTAssertEqual(try json(ProjectChange(folder: .some(nil))), #"{"folderId":null}"#)
    }

    func testProjectNoteAndInitials() {
        func p(_ name: String, _ tracks: Int, _ seconds: Double) -> ProjectSummary {
            ProjectSummary(id: 1, name: name, tracks: tracks, duration: seconds, createdAt: 0, art: nil)
        }
        XCTAssertEqual(p("Warehouse set", 14, 5520).note, "14 tracks · 1 h 32 min")
        XCTAssertEqual(p("Sunday", 6, 2280).note, "6 tracks · 38 min")
        XCTAssertEqual(p("Keepers", 1, 30).note, "1 track")
        XCTAssertEqual(p("Empty", 0, 0).note, "0 tracks")
        XCTAssertEqual(p("Warehouse set", 1, 0).initials, "WS")
    }

    func testProjectsPageReadsOldAndNewShapesNewestFirst() throws {
        let old = #"{"projects":[{"id":1,"name":"A","tracks":0,"duration":0,"createdAt":1,"art":null},{"id":2,"name":"B","tracks":3,"duration":200,"createdAt":5,"art":"/api/v1/projects/2/art?v=x"}],"loose":2,"used":3,"limit":20}"#
        let page = try JSONDecoder().decode(ProjectsPage.self, from: Data(old.utf8))
        XCTAssertNil(page.canCreate)
        XCTAssertEqual(page.sorted.map(\.id), [2, 1])
        let new = #"{"projects":[],"canCreate":true,"maxProjects":100}"#
        XCTAssertEqual(try JSONDecoder().decode(ProjectsPage.self, from: Data(new.utf8)).canCreate, true)
    }

    func testProjectTracksDecodeFromTheRouteAndShowArtistAndLength() throws {
        let json = #"{"tracks":[{"id":7,"title":"Night Bus","artist":"Kofi","genre":"Afro House","duration":252.4,"createdAt":1700000000000},{"id":8,"title":"Demo","artist":"Ama","genre":"","duration":null,"createdAt":1700000000001}]}"#
        struct Page: Decodable { let tracks: [ProjectTrack] }
        let tracks = try JSONDecoder().decode(Page.self, from: Data(json.utf8)).tracks
        XCTAssertEqual(tracks.map(\.id), [7, 8])
        XCTAssertEqual(tracks[0].line, "Kofi · 4:12")
        XCTAssertEqual(tracks[1].line, "Ama")
    }

    func testAProjectTrackPlaysWithoutASender() {
        let t = ProjectTrack(id: 7, title: "Night Bus", artist: "Kofi", genre: nil, duration: 60, createdAt: 1)
        XCTAssertEqual(t.floorTrack.id, 7)
        XCTAssertEqual(t.floorTrack.sender, "")
        XCTAssertEqual(t.floorTrack.genre, "")
        XCTAssertNil(t.floorTrack.collection)
    }

    func testCoverPhotosShrinkToTheLongestSideButNeverGrow() {
        XCTAssertEqual(CoverUpload.fitted(width: 4032, height: 3024).width, 4000)
        XCTAssertEqual(CoverUpload.fitted(width: 4032, height: 3024).height, 3000)
        XCTAssertEqual(CoverUpload.fitted(width: 3000, height: 6000).height, 4000)
        XCTAssertEqual(CoverUpload.fitted(width: 800, height: 600).width, 800)
    }

    func testTheCoverUploadIsOneFilePartTheRouteReads() throws {
        let body = CoverUpload.multipart(jpeg: Data([0xFF, 0xD8, 0xFF]), boundary: "B")
        let text = String(decoding: body, as: UTF8.self)
        XCTAssertTrue(text.hasPrefix("--B\r\nContent-Disposition: form-data; name=\"file\"; filename=\"cover.jpg\"\r\nContent-Type: image/jpeg\r\n\r\n"))
        XCTAssertTrue(text.hasSuffix("\r\n--B--\r\n"))
        XCTAssertNotNil(body.range(of: Data([0xFF, 0xD8, 0xFF])))
    }
}
