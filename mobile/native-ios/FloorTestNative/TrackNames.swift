import AVFoundation

/// The title and artist a music file suggests: its own tags first, then its name (board #637). Read on the phone,
/// nothing is uploaded. The file-name rule is the website's (src/lib/tags.ts); both are tested against
/// tests/fixtures/file-names.json.
struct TrackNames: Equatable, Sendable {
    var title = ""
    var artist = ""

    /// The server's limit for both (src/lib/intake.ts).
    static let maxLength = 200

    init(title: String = "", artist: String = "") {
        self.title = title
        self.artist = artist
    }

    // MARK: The file's name

    /// "01 - Artist - Album - Title.wav": a clear track number and the album are left out. A name that doesn't say who
    /// the artist is gives only a title.
    init(fileName: String) {
        let base = fileName.replacing(#/\.(wav|mp3)$/#.ignoresCase(), with: "").replacing("_", with: " ")
        let parts = Self.withoutTrackNumber(Self.clean(base)).split(separator: #/\s+[-–—]\s+/#).map(String.init)
        guard let first = parts.first else { return }
        guard parts.count > 1 else { title = first; return }
        artist = first
        // The title is the last part, with any version parts after it.
        var at = parts.count - 1
        while at > 1, Self.isVersion(parts[at]) { at -= 1 }
        title = parts[at...].joined(separator: " - ")
    }

    /// Only a clear number goes: "01 Title", "1 - Title", "1. Title", "1) Title". "50 Cent" and "99 Problems" keep theirs.
    private static func withoutTrackNumber(_ name: String) -> String {
        if let m = name.wholeMatch(of: #/0[1-9][\s.\-–—)]+(.+)/#) { return String(m.1) }
        if let m = name.wholeMatch(of: #/[1-9]\d?(?:\s*[-–—]\s+|[.)]\s*(?=\D))(.+)/#) { return String(m.1) }
        return name
    }

    /// Whether a part says which version this is, not the title: "Extended Mix", "(Ade Remix)", "Master v3",
    /// "Live at Fabric", "Part 2", "feat. Ade", "128 BPM".
    private static func isVersion(_ part: String) -> Bool {
        let inside = part.wholeMatch(of: #/[(\[]([^()\[\]]+)[)\]]/#).map { String($0.1) } ?? part
        let ending = #/(?:.*\s)?(?:mix|remix|edit|version|extended|original|dub|vip|bootleg|rework|flip|instrumental|acapella|live|demo|clean|dirty|explicit|master|mastered|remaster|remastered|final|v\d+)(?:\s*\d+)?/#
        let whole = #/live (?:at|from|in) .+|(?:part|pt\.?) \w+|(?:feat|ft)\.? .+|\d{2,3} ?bpm/#
        return inside.wholeMatch(of: ending.ignoresCase()) != nil || inside.wholeMatch(of: whole.ignoresCase()) != nil
    }

    // MARK: The file's tags

    /// The file's own tags, and its name for what they don't say. A file whose tags can't be read gives its name's.
    static func read(from url: URL, fileName: String) async -> TrackNames {
        let fromName = TrackNames(fileName: fileName)
        guard let items = try? await AVURLAsset(url: url).load(.metadata) else { return fromName }
        let title = await text(items.filter { $0.commonKey == .commonKeyTitle })
        var artist = await text(items.filter { $0.commonKey == .commonKeyArtist })
        // The album's artist, as on the website.
        if artist.isEmpty { artist = await text(items.filter { $0.identifier == .id3MetadataBand }) }
        return TrackNames(title: title.isEmpty ? fromName.title : title, artist: artist.isEmpty ? fromName.artist : artist)
    }

    private static func text(_ items: [AVMetadataItem]) async -> String {
        for item in items {
            if let raw = try? await item.load(.stringValue) {
                let text = clean(raw)
                if !text.isEmpty { return text }
            }
        }
        return ""
    }

    /// The sender's text as one plain line: breaks become spaces, characters that hide or reorder text go, and it is cut
    /// to the server's limit. The server cleans it again.
    static func clean(_ raw: String) -> String {
        // A tag can be any size: only its start is looked at.
        var line = String.UnicodeScalarView()
        for scalar in raw.unicodeScalars.prefix(2_000) {
            switch scalar.properties.generalCategory {
            case .control, .lineSeparator, .paragraphSeparator, .spaceSeparator: line.append(" ")
            // Joiners stay: some scripts and emoji need them.
            case .format where scalar.value == 0x200C || scalar.value == 0x200D: line.append(scalar)
            case .format, .privateUse, .unassigned: continue
            default: line.append(scalar)
            }
        }
        let words = String(line).split(separator: " ").joined(separator: " ")
        var cut = ""
        var length = 0
        for character in words {
            length += character.utf16.count
            if length > maxLength { break }
            cut.append(character)
        }
        return isVisible(cut) ? cut.trimmingCharacters(in: .whitespaces) : ""
    }

    /// Whether text shows anything: joiners, fillers and marks alone count as empty, as on the server
    /// (src/lib/clean-text.ts).
    private static func isVisible(_ text: String) -> Bool {
        let fillers: Set<UInt32> = [0x115F, 0x1160, 0x3164, 0xFFA0, 0x2800]
        return text.unicodeScalars.contains { s in
            guard !fillers.contains(s.value) else { return false }
            switch s.properties.generalCategory {
            case .control, .format, .surrogate, .privateUse, .unassigned, .lineSeparator, .paragraphSeparator, .spaceSeparator,
                 .nonspacingMark, .spacingMark, .enclosingMark: return false
            default: return true
            }
        }
    }
}

extension SendForm {
    /// Puts a file's title and artist where the person hasn't typed: where the field still holds what the app last put
    /// there. A file just chosen also fills an empty field; tags read later leave one the person emptied.
    mutating func fill(_ names: TrackNames, over last: TrackNames, newFile: Bool) {
        if title == last.title || (newFile && title.isEmpty) { title = names.title }
        if artist == last.artist || (newFile && artist.isEmpty) { artist = names.artist }
    }
}
