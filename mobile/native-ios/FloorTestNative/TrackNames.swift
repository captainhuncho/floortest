import AVFoundation

/// The title and artist a music file suggests: its own tags first, then its name (board #637). Read on the phone,
/// nothing is uploaded. The file-name rule is the website's (src/lib/tags.ts); both are tested against
/// tests/fixtures/track-file-names.json.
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

    /// "01 - Artist - Album - Title.wav": a clear track number and the album are left out. When it isn't clear who the
    /// artist is, the whole name is the title and the artist stays empty.
    init(fileName: String) {
        let base = fileName.replacing(#/\.(wav|mp3)$/#.ignoresCase(), with: "").replacing("_", with: " ")
        let name = Self.withoutTrackNumber(Self.clean(base))
        let parts = name.split(separator: #/\s+[-–—]\s+/#).map(String.init)
        guard parts.count > 1, let first = parts.first, first.wholeMatch(of: #/\d{1,2}/#) == nil else {
            title = name
            return
        }
        artist = first
        // "Title - Extended Mix" stays together.
        let keep = parts.count > 2 && Self.isVersion(parts[parts.count - 1]) ? 2 : 1
        title = parts.suffix(keep).joined(separator: " - ")
    }

    /// Only a clear number goes: "01 …", "1. …", or "12 - Artist - Title". "50 Cent - …" and "99 Problems" keep theirs.
    private static func withoutTrackNumber(_ name: String) -> String {
        if let m = name.wholeMatch(of: #/0[1-9][\s.)\-–—]+(.+)/#) { return String(m.1) }
        if let m = name.wholeMatch(of: #/[1-9]\d?[.)]\s+(.+)/#) { return String(m.1) }
        if let m = name.wholeMatch(of: #/[1-9]\d?\s+[-–—]\s+(.+\s[-–—]\s.+)/#) { return String(m.1) }
        return name
    }

    /// Whether a last part only says which version this is, so the title is the part before it.
    private static func isVersion(_ part: String) -> Bool {
        let endings = #/(.*[\s(\[])?(mix|remix|edit|version|extended|original|clean|dirty|explicit|dub|instrumental|acapella|bootleg|rework|vip|demo|live|master|mastered|final|v\d+)[)\]]?/#
        let others = #/\d{2,3}\s*bpm|[(\[]?(feat|ft)\.?\s.+/#
        return part.wholeMatch(of: endings.ignoresCase()) != nil || part.wholeMatch(of: others.ignoresCase()) != nil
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
        return cut.trimmingCharacters(in: .whitespaces)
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
