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
}
