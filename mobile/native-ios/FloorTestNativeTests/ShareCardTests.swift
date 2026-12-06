import XCTest
@testable import FloorTestNativeCore

final class ShareCardTests: XCTestCase {
    private let day = 86_400_000.0
    private let now = 1_800_000_000_000.0

    private func callout(_ id: Int, _ name: String, closesIn days: Double?, active: Bool = true, closed: Bool = false) -> CollectionSummary {
        CollectionSummary(id: id, name: name, active: active, closed: closed,
                          closesAt: days.map { now + $0 * day }, tracks: 3, waiting: 1, kept: 1)
    }

    func testWithNoOpenCalloutTheOnlyCardIsTheLink() {
        let targets = ShareCard.targets([callout(1, "Closed one", closesIn: 3, closed: true)], now: now)
        XCTAssertEqual(targets, [.link])
        XCTAssertEqual(ShareCard.start(targets), .link)
    }

    func testNoCollectionsYetStillOffersTheLink() {
        XCTAssertEqual(ShareCard.targets(nil, now: now), [.link])
    }

    func testOnlyTheActiveOpenCalloutIsOfferedThenTheLink() {
        let targets = ShareCard.targets([
            callout(1, "Other open", closesIn: 2, active: false),
            callout(2, "Active", closesIn: 9),
        ], now: now)
        XCTAssertEqual(targets, [.callout(id: 2, name: "Active"), .link])
        XCTAssertEqual(ShareCard.start(targets), .callout(id: 2, name: "Active"))
    }

    func testAnActiveCalloutThatIsClosedOrPastIsNotOffered() {
        XCTAssertEqual(ShareCard.targets([callout(1, "Closed", closesIn: 3, closed: true)], now: now), [.link])
        XCTAssertEqual(ShareCard.targets([callout(2, "Past date", closesIn: -1)], now: now), [.link])
        XCTAssertEqual(ShareCard.targets([callout(3, "No end date", closesIn: nil)], now: now), [.callout(id: 3, name: "No end date"), .link])
    }

    func testOtherOpenCalloutsAloneGiveOnlyTheLink() {
        XCTAssertEqual(ShareCard.targets([callout(1, "Not active", closesIn: 3, active: false)], now: now), [.link])
    }
}

final class ShareCardFetchTests: XCTestCase {
    func testTheLinkCardAsksForTheCallersOwnLinkWithNoId() {
        XCTAssertEqual(ShareCardRequest.query(.link, format: .story, theme: .night), "kind=link&format=story&theme=night")
    }

    func testACalloutCardNamesTheCallout() {
        XCTAssertEqual(ShareCardRequest.query(.callout(id: 42, name: "Villagers"), format: .square, theme: .day), "kind=callout&format=square&theme=day&id=42")
    }

    func testEachRefusalReadsInPlainWords() {
        XCTAssertEqual(ShareCardRequest.failure(status: 409, reason: "closed"), .dropped("This callout has closed, so there's no card to share."))
        XCTAssertEqual(ShareCardRequest.failure(status: 409, reason: "full"), .dropped("This callout is full, so there's no card to share."))
        XCTAssertEqual(ShareCardRequest.failure(status: 409, reason: "paused"), .dropped("This callout is paused. Open it again to share a card."))
        XCTAssertEqual(ShareCardRequest.failure(status: 409, reason: "invite-only"), .dropped("Cards are off while FloorTest is invite-only. Share the link instead."))
        XCTAssertEqual(ShareCardRequest.failure(status: 409, reason: "something-new"), .dropped("This callout can't be shared right now."))
        XCTAssertEqual(ShareCardRequest.failure(status: 429, reason: nil), .retry("Too many cards just now. Try again in a minute."))
        XCTAssertEqual(ShareCardRequest.failure(status: 500, reason: nil), .retry("Couldn't make the card. Check your connection and try again."))
        XCTAssertEqual(ShareCardRequest.failure(status: 404, reason: nil), .dropped("This callout can't be shared right now."))
        XCTAssertEqual(ShareCardRequest.failure(status: 409, reason: "not_open"), .dropped("This callout can't be shared right now."))
        XCTAssertEqual(ShareCardRequest.failure(status: 409, reason: "unavailable"), .dropped("This callout can't be shared right now."))
        // BACKEND (6 Dec): a closed link answers 409 paused or not_open, not a card.
        XCTAssertEqual(ShareCardRequest.failure(status: 409, reason: "paused", link: true), .dropped("Your link is closed for tracks."))
        XCTAssertEqual(ShareCardRequest.failure(status: 409, reason: "not_open", link: true), .dropped("Your link is closed for tracks."))
    }

    func testTheCaptionForTheLinkCard() {
        XCTAssertEqual(ShareCardRequest.linkCaption("https://floortest.app/kofi"),
                       "Send me your track here: https://floortest.app/kofi. You'll know when I've listened.")
    }
}

final class ShareCardPickerTests: XCTestCase {
    func testCalloutCaptionMatchesTheWebsite() {
        XCTAssertEqual(
            ShareCardRequest.caption(.callout(id: 7, name: "Villagers"), link: "https://floortest.app/kofi"),
            "Sending me music for Villagers? Send the track here: https://floortest.app/kofi. You'll know when I've listened."
        )
        XCTAssertEqual(
            ShareCardRequest.caption(.link, link: "https://floortest.app/kofi"),
            ShareCardRequest.linkCaption("https://floortest.app/kofi")
        )
    }

    func testDroppingACalloutMovesToTheNextOne() {
        let a = ShareTarget.callout(id: 1, name: "A"), b = ShareTarget.callout(id: 2, name: "B")
        let (left, next) = ShareCard.drop(a, from: [a, b, .link])
        XCTAssertEqual(left, [b, .link])
        XCTAssertEqual(next, b)
    }

    func testDroppingTheLastCalloutFallsBackToTheLink() {
        let a = ShareTarget.callout(id: 1, name: "A")
        let (left, next) = ShareCard.drop(a, from: [a, .link])
        XCTAssertEqual(left, [.link])
        XCTAssertEqual(next, .link)
    }

    func testTheLinkIsNeverDropped() {
        let a = ShareTarget.callout(id: 1, name: "A")
        let (left, next) = ShareCard.drop(.link, from: [a, .link])
        XCTAssertEqual(left, [a, .link])
        XCTAssertEqual(next, .link)
    }
}

final class ShareCardWhatsAppTests: XCTestCase {
    func testWhatsAppGetsTheWordsAndLinkEncoded() {
        let url = ShareCardRequest.whatsAppURL("Send me your track here: https://floortest.app/kofi. You'll know & more?")
        XCTAssertEqual(url?.absoluteString,
                       "whatsapp://send?text=Send%20me%20your%20track%20here%3A%20https%3A%2F%2Ffloortest.app%2Fkofi.%20You'll%20know%20%26%20more%3F")
    }
}

final class ShareCardSaveTests: XCTestCase {
    func testSaysSavedOnlyWhenPhotosSaved() {
        XCTAssertEqual(ShareCardRequest.saveWords(allowed: true, saved: true), "Saved to Photos")
    }

    func testRefusedAccessPointsToSettings() {
        XCTAssertEqual(ShareCardRequest.saveWords(allowed: false, saved: false), "Couldn't save. Allow Photos access in Settings.")
    }

    func testFailedSaveNeverSaysSaved() {
        XCTAssertEqual(ShareCardRequest.saveWords(allowed: true, saved: false), "Couldn't save the card. Try again.")
    }

    func testFileNameIsAPlainPngNameForEveryApp() {
        XCTAssertEqual(ShareCardRequest.fileName(.link, format: .story), "FloorTest-link-story.png")
        XCTAssertEqual(ShareCardRequest.fileName(.callout(id: 4, name: "Summer Edits 2026"), format: .square),
                       "FloorTest-summer-edits-2026-square.png")
        XCTAssertEqual(ShareCardRequest.fileName(.callout(id: 4, name: "Été / Late night!"), format: .story),
                       "FloorTest-t-late-night-story.png")
        XCTAssertEqual(ShareCardRequest.fileName(.callout(id: 4, name: "★★"), format: .story), "FloorTest-callout-story.png")
    }

    func testCaptionCopiedSaysWhatToDo() {
        XCTAssertEqual(ShareCardRequest.captionCopied, "Caption copied. Paste it with the card.")
    }
}
