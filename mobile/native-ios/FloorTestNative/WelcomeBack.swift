import Foundation

/// The fields of GET /api/v1/me the app uses. Both are optional, so an older server (no joinedAt) can't break it.
struct Me: Decodable, Equatable, Sendable {
    let firstName: String?
    let joinedAt: Date?
    /// The website's `send_music` switch for this person (owner, 29 Nov: the app follows it). Missing or anything but
    /// true keeps Send hidden, as the website does while the switch is off.
    let sendMusic: Bool
    /// The person's link handle (floortest.app/{handle}), for the Floor's link card. Nil from an older server.
    let handle: String?
    /// The plan's display name and how full the desk is, for the Your link plan line (board #309). Nil from an older server.
    var planName: String? = nil
    var used: Int? = nil
    var limit: Int? = nil

    enum CodingKeys: String, CodingKey { case firstName, joinedAt, sendMusic, handle, planName, used, limit }

    init(firstName: String?, joinedAt: Date?, sendMusic: Bool = false, handle: String? = nil,
         planName: String? = nil, used: Int? = nil, limit: Int? = nil) {
        self.firstName = firstName
        self.joinedAt = joinedAt
        self.sendMusic = sendMusic
        self.handle = handle
        self.planName = planName
        self.used = used
        self.limit = limit
    }

    /// joinedAt is milliseconds, like the API's other dates; an ISO date string is read too. Anything else is nil.
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        firstName = try? c.decodeIfPresent(String.self, forKey: .firstName)
        sendMusic = (try? c.decodeIfPresent(Bool.self, forKey: .sendMusic)) == true
        handle = try? c.decodeIfPresent(String.self, forKey: .handle)
        planName = try? c.decodeIfPresent(String.self, forKey: .planName)
        used = try? c.decodeIfPresent(Int.self, forKey: .used)
        limit = try? c.decodeIfPresent(Int.self, forKey: .limit)
        if let ms = try? c.decodeIfPresent(Double.self, forKey: .joinedAt) {
            joinedAt = Self.date(ms: ms)
        } else if let text = try? c.decodeIfPresent(String.self, forKey: .joinedAt) {
            joinedAt = Double(text).flatMap(Self.date(ms:)) ?? Self.isoDate(text)
        } else {
            joinedAt = nil
        }
    }

    private static func date(ms: Double) -> Date? { ms > 0 ? Date(timeIntervalSince1970: ms / 1000) : nil }

    private static func isoDate(_ text: String) -> Date? {
        let plain = ISO8601DateFormatter()
        let fractional = ISO8601DateFormatter()
        fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return plain.date(from: text) ?? fractional.date(from: text)
    }
}

/// Welcome back (owner, 27 Nov): once, right after a sign-in made in the app ("I have an account"). Never on a launch
/// with a saved sign-in, never signed out. If /me can't be read, it is skipped.
enum WelcomeBack {
    struct Greeting: Equatable, Sendable {
        let firstName: String?
        let joinedAt: Date?
    }

    /// Reads /me after a sign-in. The greeting comes only from a successful /me: any other failure returns nil and
    /// the Floor opens without one. Throws termsNeeded, so the Terms come first (the greeting is asked again after).
    static func afterSignIn(_ core: SessionCore, _ api: APIClient) async throws -> Greeting? {
        do {
            let me = try await core.access { try await api.me(token: $0) }
            return Greeting(firstName: me.firstName, joinedAt: me.joinedAt)
        } catch FloorTestError.termsNeeded {
            throw FloorTestError.termsNeeded
        } catch {
            return nil
        }
    }

    static func title(_ greeting: Greeting) -> String {
        let name = greeting.firstName?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return name.isEmpty ? "Welcome back" : "Welcome back, \(name)"
    }

    /// "Member since November 2026", in the phone's language and time zone.
    static func memberSince(_ greeting: Greeting, locale: Locale = .current, timeZone: TimeZone = .current) -> String? {
        guard let joined = greeting.joinedAt else { return nil }
        let f = DateFormatter()
        f.locale = locale
        f.timeZone = timeZone
        f.setLocalizedDateFormatFromTemplate("MMMMyyyy")
        return "Member since \(f.string(from: joined))"
    }
}
