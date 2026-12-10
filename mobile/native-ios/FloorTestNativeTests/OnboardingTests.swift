import Foundation
import XCTest
@testable import FloorTestNativeCore

/// The welcome story's "Claim your link" opens the website's sign-up in Safari: the server's own host, https, and
/// nothing else in the link (no sign-in token, no email).
final class OnboardingTests: XCTestCase {
    func testClaimYourLinkOpensTheWebsiteSignUpOnTheServerHost() {
        let api = APIClient(baseURL: URL(string: "https://preview.floortest.test")!)
        XCTAssertEqual(api.signupURL.absoluteString, "https://preview.floortest.test/signup")
    }

    func testTheSignUpLinkCarriesNothingButThePath() {
        let api = APIClient(baseURL: URL(string: "https://floortest.app/api?token=secret#x")!)
        let url = api.signupURL
        XCTAssertEqual(url.scheme, "https")
        XCTAssertEqual(url.host, "floortest.app")
        XCTAssertEqual(url.path, "/signup")
        XCTAssertNil(url.query)
        XCTAssertNil(url.fragment)
    }

    func testAPlainHttpServerStillGetsAnHttpsSignUpLink() {
        let api = APIClient(baseURL: URL(string: "http://floortest.app")!)
        XCTAssertEqual(api.signupURL.scheme, "https")
    }

    /// Log in's links (Forgot your password?, Sign up, Terms, Privacy) are fixed website pages on the server's host.
    func testLogInLinksAreFixedPagesOnTheServerHost() {
        let api = APIClient(baseURL: URL(string: "http://preview.floortest.test/api?token=secret#x")!)
        let expected: [APIClient.WebsitePage: String] = [
            .signup: "https://preview.floortest.test/signup",
            .forgot: "https://preview.floortest.test/forgot",
            .terms: "https://preview.floortest.test/terms",
            .privacy: "https://preview.floortest.test/privacy",
            .contact: "https://preview.floortest.test/contact",
            .trust: "https://preview.floortest.test/trust",
            .waitlist: "https://preview.floortest.test/#waitlist",
        ]
        for page in APIClient.WebsitePage.allCases {
            XCTAssertEqual(api.websiteURL(page).absoluteString, expected[page])
        }
    }

    /// Only the waitlist has a fragment, and it is the fixed word: nothing from the server address carries over.
    func testOnlyTheWaitlistHasAFixedFragment() {
        let api = APIClient(baseURL: URL(string: "https://floortest.app/x#evil")!)
        for page in APIClient.WebsitePage.allCases where page != .waitlist {
            XCTAssertNil(api.websiteURL(page).fragment, page.rawValue)
        }
        XCTAssertEqual(api.websiteURL(.waitlist).fragment, "waitlist")
        XCTAssertNil(api.websiteURL(.waitlist).query)
    }

    /// The owner's sentence, word for word, with Terms and Privacy Policy linked to their pages.
    func testLegalLineIsTheOwnersSentenceWithBothLinks() {
        XCTAssertEqual(
            LegalLine.text,
            "By continuing, you acknowledge and confirm that you've read and accepted our Terms and Privacy Policy."
        )
        let terms = URL(string: "https://floortest.app/terms")!, privacy = URL(string: "https://floortest.app/privacy")!
        let line = LegalLine.attributed(terms: terms, privacy: privacy)
        XCTAssertEqual(String(line.characters), LegalLine.text)
        let links = line.runs.compactMap { run in run.link.map { (String(line[run.range].characters), $0) } }
        XCTAssertEqual(links.map(\.0), ["Terms", "Privacy Policy"])
        XCTAssertEqual(links.map(\.1), [terms, privacy])
    }
}
