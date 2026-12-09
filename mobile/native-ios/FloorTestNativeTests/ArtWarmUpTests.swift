import XCTest
@testable import FloorTestNativeCore

/// Which pictures the app fetches as it opens (owner, 7 Dec: "artworks pre loaded on everything").
final class ArtWarmUpTests: XCTestCase {
    private func callout(_ id: Int, covers: [String]?) -> CollectionSummary {
        CollectionSummary(id: id, name: "C\(id)", active: true, closed: false, closesAt: nil, tracks: 1, waiting: 0, kept: 0, covers: covers)
    }

    private func project(_ id: Int, art: String?, folder: Int? = nil) -> ProjectSummary {
        ProjectSummary(id: id, name: "P\(id)", tracks: 1, duration: 60, createdAt: 0, art: art, folderId: folder)
    }

    func testQueueFirstThenCalloutsThenProjectsThenFolders() {
        let paths = ArtWarmUp.paths(
            queue: ["/api/v1/tracks/1/art?v=a", nil, "/api/v1/tracks/2/art?v=b"],
            callouts: [callout(5, covers: ["/api/collection-art/5?v=c", "/api/v1/tracks/9/art?v=d"])],
            projects: [project(7, art: "/api/v1/projects/7/art?v=e"), project(8, art: nil)],
            folders: [ProjectFolder(id: 3, name: "F", count: 1, createdAt: 0, art: "/api/v1/project-folders/3/art?v=f")]
        )
        XCTAssertEqual(paths, [
            "/api/v1/tracks/1/art?v=a", "/api/v1/tracks/2/art?v=b",
            "/api/collection-art/5?v=c", "/api/v1/tracks/9/art?v=d",
            "/api/v1/projects/7/art?v=e", "/api/v1/project-folders/3/art?v=f",
        ])
    }

    func testRepeatsAreFetchedOnce() {
        let same = "/api/v1/tracks/1/art?v=a"
        let paths = ArtWarmUp.paths(queue: [same], callouts: [callout(5, covers: [same])], projects: [], folders: [])
        XCTAssertEqual(paths, [same])
    }

    func testOnlyTheNextQueueCardsAreFetched() {
        let queue = (1...50).map { "/api/v1/tracks/\($0)/art" }
        let paths = ArtWarmUp.paths(queue: queue, callouts: [], projects: [], folders: [])
        XCTAssertEqual(paths.count, ArtWarmUp.queueAhead)
        XCTAssertEqual(paths.first, "/api/v1/tracks/1/art")
    }
}
