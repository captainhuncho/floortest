import Foundation

/// The fields of GET /api/v1/me the app uses. Both are optional, so an older server (no joinedAt) can't break it.
struct Me: Decodable, Equatable, Sendable {
    let firstName: String?
    let joinedAt: Date?

    enum CodingKeys: String, CodingKey { case firstName, joinedAt }

    init(firstName: String?, joinedAt: Date?) {
        self.firstName = firstName
        self.joinedAt = joinedAt
    }

    /// joinedAt is milliseconds, like the API's other dates; an ISO date string is read too. Anything else is nil.
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        firstName = try? c.decodeIfPresent(String.self, forKey: .firstName)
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

/// Welcome back (owner decision 2a): only on a cold launch that picks up a saved sign-in. Never after a fresh log-in,
/// never signed out. If /me can't be read, the screen is skipped and the app goes on as before.
enum WelcomeBack {
    struct Greeting: Equatable, Sendable {
        let firstName: String?
        let joinedAt: Date?
    }

    /// Restores the saved sign-in, then reads /me. Throws only termsNeeded, so the Terms screen comes first.
    static func onLaunch(_ core: SessionCore, _ api: APIClient) async throws -> Greeting? {
        guard await !core.isSignedIn else { return nil } // already signed in this run: not a cold launch
        await core.restore()
        guard await core.isSignedIn else { return nil } // nothing saved, or the saved sign-in has ended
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
