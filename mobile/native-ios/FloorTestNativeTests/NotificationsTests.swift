import XCTest
@testable import FloorTestNativeCore

final class NotificationsTests: XCTestCase {
    func testTheListDecodesAsTheServerSendsIt() throws {
        let json = #"{"unread":2,"items":[{"id":"e41","title":"New track","detail":"from Ama · Energy Series","href":"/dashboard/review?t=9","at":1796700000000,"unread":true,"tone":"info"},{"id":"alert-storage","title":"Uploads paused","detail":"","href":"/dashboard/floor","at":1796690000000,"unread":false,"tone":"alert"}]}"#
        let page = try JSONDecoder().decode(NoticesPage.self, from: Data(json.utf8))
        XCTAssertEqual(page.unread, 2)
        XCTAssertEqual(page.items.map(\.id), ["e41", "alert-storage"])
        XCTAssertFalse(page.items[0].isAlert)
        XCTAssertTrue(page.items[1].isAlert)
    }

    func testLinksOpenTheirScreen() {
        XCTAssertEqual(NoticeLink.destination("/dashboard/review?view=queue&t=12"), .queue)
        XCTAssertEqual(NoticeLink.destination("/dashboard/review"), .queue)
        XCTAssertEqual(NoticeLink.destination("/dashboard/collections/34"), .collection(34))
        XCTAssertEqual(NoticeLink.destination("/dashboard/collections"), .collections)
        XCTAssertEqual(NoticeLink.destination("/dashboard/floor"), .floor)
    }

    func testAnythingElseOpensNothing() {
        for href in ["/dashboard/settings", "https://evil.example/dashboard/floor", "//evil.example/dashboard/floor",
                     "/\\evil.example", "/dashboard/collections/x1", "/dashboard/collections/-3", "/dashboard/collections/0",
                     "/dashboard/collections/3/tracks", "dashboard/floor", "javascript:alert(1)", ""] {
            XCTAssertEqual(NoticeLink.destination(href), .none, href)
        }
    }
}
