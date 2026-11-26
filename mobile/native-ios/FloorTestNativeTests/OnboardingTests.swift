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
}
