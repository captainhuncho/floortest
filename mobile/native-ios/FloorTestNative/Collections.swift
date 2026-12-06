import Foundation

/// One collection in the list (GET /api/v1/collections), only the fields the screen shows.
struct CollectionSummary: Decodable, Identifiable, Hashable, Sendable {
    let id: Int
    let name: String
    let active: Bool
    let closed: Bool
    let closesAt: Double?
    let tracks: Int
    let waiting: Int
    let kept: Int
    /// Up to four picture links, the callout's own cover first (else its newest track art); older servers send none.
    var covers: [String]? = nil

    /// "12 tracks · 3 waiting · 4 kept", with "Closed" or "Paused" first when it isn't taking sends.
    var summary: String {
        var parts = ["\(tracks) \(tracks == 1 ? "track" : "tracks")", "\(waiting) waiting", "\(kept) kept"]
        if closed { parts.insert("Closed", at: 0) } else if !active { parts.insert("Paused", at: 0) }
        return parts.joined(separator: " · ")
    }
}

/// Whether the person's own link takes tracks (GET /api/v1/settings/receiving). Other fields in the answer are ignored.
struct LinkReceiving: Decodable, Equatable, Sendable {
    let paused: Bool
    /// When a pause set on the website ends, in ms; nil for no end date.
    var pauseUntil: Double? = nil
}

/// One collection's tracks (GET /api/v1/collections/[id]), newest first.
struct CollectionDetail: Decodable, Sendable {
    struct Info: Decodable, Sendable { let id: Int; let name: String }

    struct Track: Decodable, Identifiable, Equatable, Sendable {
        let id: Int
        let title: String
        let artist: String
        let sender: String
        let genre: String
        let duration: Double?
        let bpm: Double?
        let decision: String?
        let createdAt: Double
        let audio: String

        /// The shared player plays FloorTrack, so a collection track becomes one (sets aren't shown here).
        var floorTrack: FloorTrack {
            FloorTrack(
                id: id, title: title, artist: artist, genre: genre, bpm: bpm, duration: duration,
                setsOk: false, createdAt: createdAt, sender: sender, collection: nil, audio: audio
            )
        }

        /// "Kept", "Not for me" or "Waiting", in the product's words.
        var decisionLabel: String {
            switch decision {
            case "kept": "Kept"
            case "passed": "Not for me"
            default: "Waiting"
            }
        }
    }

    let collection: Info
    let tracks: [Track]
}
