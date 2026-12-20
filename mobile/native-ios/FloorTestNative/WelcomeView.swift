import SwiftUI
import Combine

/// The website's welcome story (src/app/(auth)/chapters.ts and Story.tsx), word for word: what FloorTest does, one
/// chapter at a time, before anyone signs in. The send chapter is left out, as on the website while `send_music` is off.
struct StoryChapter {
    let title: String
    let line: String
}

enum WelcomeStory {
    static let chapters: [StoryChapter] = [
        .init(title: "One link for every track you're sent.", line: "Share it anywhere. Every track sent to it lands on your desk."),
        .init(title: "Ask for what you need.", line: "Run a callout for a set, a label or a show. What's sent to it lands in its own collection."),
        .init(title: "Senders don't need an account.", line: "They open your link, drop a track and get an honest receipt."),
        .init(title: "Listen, then Keep or Not for me.", line: "Every track lands on your desk."),
        .init(title: "They see when you've listened.", line: "An honest receipt for every track. Your decision stays yours."),
        .init(title: "Ready for your next set.", line: "Download what you kept, or a whole collection, as a named folder with a playlist. Rekordbox XML too."),
    ]
    static let end = StoryChapter(title: "Your link, your desk.", line: "One link. Every track lands on your desk.")
    /// Each chapter's bar fills over this long, then the story moves on (as auth.css `st-fill`, 6 s).
    static let chapterSeconds: Double = 6
}

/// Signed out (owner, 27 Nov): the start screen first. "I have an account" opens the sign-in choices; "Create an
/// account" plays the intro story, then the full Create-an-account page (owner, 28 Nov: "Full page, not a sheet").
/// Back walks the same way home (SignedOutStep).
struct SignedOutView: View {
    @EnvironmentObject var session: SessionStore
    @State private var step = SignedOutStep.start
    /// Typed sign-up and waitlist details, kept while signed out so going back never loses them.
    @StateObject private var drafts = CreateAccountDrafts()
    /// The email from "Sign in instead" on a sign-up code screen; both sign-in ways start with it.
    @State private var signInEmail = ""
    var body: some View {
        switch step {
        case .start:
            WelcomeView(mode: .start, onLogIn: { signInEmail = ""; go(.haveAccount) }, onCreate: { go(.createAccount) })
        case .intro:
            WelcomeView(mode: .intro, onDone: { go(.introDone) })
        case .create:
            CreateAccountPage(drafts: drafts, onBack: { go(.back) },
                              onSignIn: { email in signInEmail = email; go(.signInInstead) })
        case .choices:
            SignInChoicesView(onBack: { go(.back) }, onPassword: { go(.password) }, onEmailCode: { go(.emailCode) })
                .edgeSwipeBack { go(.back) }
        case .password: SignInView(onBack: { go(.back) }, email: signInEmail)
        case .emailCode: EmailCodeSignIn(onBack: { go(.back) }, email: signInEmail)
        }
    }

    private func go(_ action: SignedOutStep.Action) {
        if action.dropsTypedPasswords { drafts.forgetPasswords() }
        step = step.after(action)
        session.signInOpen = step.signsIn
    }
}

/// `.start`: the start screen alone (Create an account, I have an account, the legal sentence). `.intro`: the story's
/// chapters; reaching the end, or Skip, calls `onDone`.
struct WelcomeView: View {
    enum Mode { case start, intro }
    let mode: Mode
    var onLogIn: () -> Void = {}
    var onCreate: () -> Void = {}
    var onDone: () -> Void = {}
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var typeSize
    /// VoiceOver moves to the new chapter's words after Next or Skip, so it reads on instead of staying on the button.
    @AccessibilityFocusState private var wordsFocused: Bool
    @State private var at = 0
    @State private var progress = 0.0
    @State private var stopped = false
    @State private var held = false
    @State private var keep: Bool?
    @State private var pressedAt: Date?
    private let tick = Timer.publish(every: 0.05, on: .main, in: .common).autoconnect()
    private var count: Int { WelcomeStory.chapters.count }
    private var end: Bool { at >= count }
    private var chapter: StoryChapter { end ? WelcomeStory.end : WelcomeStory.chapters[at] }

    init(mode: Mode, onLogIn: @escaping () -> Void = {}, onCreate: @escaping () -> Void = {},
         onDone: @escaping () -> Void = {}) {
        self.mode = mode
        self.onLogIn = onLogIn
        self.onCreate = onCreate
        self.onDone = onDone
        _at = State(initialValue: mode == .start ? WelcomeStory.chapters.count : 0)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            // The header and the Example row stop at xxLarge, as they did before, so the story's words get the room.
            header
                .dynamicTypeSize(...DynamicTypeSize.xxLarge)
            if mode == .intro {
                StoryBars(count: count, at: at, progress: progress)
                    .padding(.top, 20)
            }
            if !end {
                HStack {
                    Eyebrow("Example")
                    Spacer()
                    Button { stopped.toggle() } label: {
                        Image(systemName: stopped ? "play.fill" : "pause.fill")
                            .frame(width: 44, height: 44)
                    }
                    .foregroundStyle(Color.mute)
                    .accessibilityLabel(stopped ? "Play the story" : "Pause the story")
                }
                .padding(.top, 4)
                .dynamicTypeSize(...DynamicTypeSize.xxLarge)
            }
            if large {
                // Past xxLarge the words grow in full and the chapter scrolls; the buttons stay pinned below. At the
                // accessibility sizes the buttons would cover most of the page, so they scroll with it too.
                // A plain tap moves on (a press-and-hold gesture would stop the scroll), and the pause button holds.
                // Words first, so the chapter reads without scrolling; the example follows below them.
                ScrollView {
                    VStack(alignment: .leading, spacing: 0) {
                        words
                        scene
                            .dynamicTypeSize(...DynamicTypeSize.xxLarge)
                            .frame(maxWidth: .infinity)
                            .contentShape(Rectangle())
                            .onTapGesture { if !end, at != 3 { next() } }
                        if buttonsScroll { buttons.padding(.top, 24) }
                        // At large text the sentence scrolls with the chapter so it is never cut.
                        if end { LegalLineText().padding(.top, 16) }
                    }
                    .padding(.bottom, 24)
                }
                // Next is at the end of the page here, so each chapter starts again from its top.
                .id(buttonsScroll ? at : 0)
                if !buttonsScroll {
                    buttons
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.top, 12)
                }
            } else {
                FitToHeight(minHeight: 220) { scene }
                    .frame(maxWidth: .infinity)
                    .contentShape(Rectangle())
                    .gesture(sceneGesture, including: at == 3 ? .subviews : .all)
                words
                    // Words win the height: on a short phone the scene shrinks, the title never truncates.
                    .fixedSize(horizontal: false, vertical: true)
                    .layoutPriority(1)
                Spacer(minLength: 24)
                buttons
            }
        }
        .padding(.horizontal, 16)
        .padding(.top, 16)
        .padding(.bottom, buttonsScroll ? 0 : 24)
        .frame(maxWidth: 440)
        .frame(maxWidth: .infinity)
        .background(Color.boothBlack.ignoresSafeArea())
        .animation(reduceMotion ? nil : .easeOut(duration: 0.25), value: at)
        .onReceive(tick) { _ in advanceClock() }
        // Asked here, so the Create-an-account page already knows when it opens and its buttons never move.
        .task { if mode == .start { await SignupOpen.refresh() } }
    }

    /// Text sizes above xxLarge: the story's words grow in full and the chapter scrolls (owner, 27 Nov).
    private var large: Bool { typeSize > .xxLarge }
    /// The five accessibility sizes: the buttons are part of the page, not pinned under it.
    private var buttonsScroll: Bool { typeSize.isAccessibilitySize }

    private var words: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(chapter.title).font(.headline28).foregroundStyle(Color.bone)
                .accessibilityAddTraits(.isHeader)
            Text(chapter.line).font(.body).foregroundStyle(Color.mute)
        }
        .id(at)
        .transition(.opacity)
        .padding(.top, 20)
        .accessibilityElement(children: .combine)
        .accessibilityFocused($wordsFocused)
    }

    /// The logo only: Log in waits on the start screen at the end of the story.
    private var header: some View {
        HStack(spacing: 8) {
            Logo()
            Spacer(minLength: 8)
        }
        .frame(minHeight: 44)
    }

    @ViewBuilder private var scene: some View {
        if end {
            LinkCard(host: APIClient.shared.host ?? "floortest.app", name: "yourname", role: "Your role", big: true)
                .padding(.top, 32)
        } else {
            StoryScene(chapter: at, keep: $keep)
                .padding(.top, 8)
        }
    }

    @ViewBuilder private var buttons: some View {
        VStack(spacing: 12) {
            if end {
                Button("Create an account", action: onCreate)
                    .buttonStyle(FloorButtonStyle(prominent: true))
                Button("I have an account", action: onLogIn)
                    .buttonStyle(FloorButtonStyle(prominent: false))
                if !large { LegalLineText() }
            } else {
                Button("Next") { next(); focusWords() }
                    .buttonStyle(FloorButtonStyle(prominent: false))
                Button("Skip to the end") { go(to: count); focusWords() }
                    .font(.subheadline)
                    .foregroundStyle(Color.mute)
                    .frame(minHeight: 44)
            }
        }
    }

    /// A quick tap on the example moves on; holding it keeps the story still (as the website, 280 ms). Chapter 4's
    /// example has real buttons, so it takes no tap of its own there.
    private var sceneGesture: some Gesture {
        DragGesture(minimumDistance: 0)
            .onChanged { _ in
                if pressedAt == nil { pressedAt = Date(); held = true }
            }
            .onEnded { value in
                let quick = Date().timeIntervalSince(pressedAt ?? .distantPast) < 0.28
                let still = abs(value.translation.width) < 10 && abs(value.translation.height) < 10
                pressedAt = nil
                held = false
                if !end, quick, still { next() }
            }
    }

    /// The bars fill only when motion is allowed; with Reduce Motion, or text above xxLarge (more to read and
    /// scroll), chapters change only on a tap.
    private func advanceClock() {
        guard !end, !stopped, !held, !reduceMotion, !large else { return }
        progress += 0.05 / WelcomeStory.chapterSeconds
        if progress >= 1 { next() }
    }

    private func next() { go(to: min(at + 1, count)) }

    /// After the new chapter renders (its words get a new identity), hand VoiceOver focus to them.
    private func focusWords() {
        Task { @MainActor in wordsFocused = true }
    }

    private func go(to n: Int) {
        // The intro hands over at its end; only the start screen shows the end state.
        if mode == .intro, n >= count { onDone(); return }
        at = n
        progress = 0
    }
}

/// The owner's acceptance sentence (LegalLine), centred under the start screen's buttons. Terms and Privacy Policy
/// open in Safari; VoiceOver reads it as one sentence with an action for each page.
private struct LegalLineText: View {
    @Environment(\.openURL) private var openURL

    private var terms: URL { APIClient.shared.websiteURL(.terms) }
    private var privacy: URL { APIClient.shared.websiteURL(.privacy) }

    private var line: AttributedString {
        var line = LegalLine.attributed(terms: terms, privacy: privacy)
        for run in line.runs where run.link != nil {
            // Text links are green and underlined (owner, 29 Nov: "keep linked text as green").
            line[run.range].foregroundColor = .cueLimeText
            line[run.range].underlineStyle = .single
            line[run.range].font = .footnote.weight(.semibold)
        }
        return line
    }

    var body: some View {
        Text(line)
            .font(.footnote)
            .foregroundStyle(Color.mute)
            .tint(.cueLimeText)
            .multilineTextAlignment(.center)
            .lineSpacing(6)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, minHeight: 44)
            .padding(.top, 4)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(LegalLine.text)
            .accessibilityAction(named: "Open Terms") { openURL(terms) }
            .accessibilityAction(named: "Open Privacy Policy") { openURL(privacy) }
    }
}

/// One bar per chapter: done ones full, the current one filling.
private struct StoryBars: View {
    let count: Int, at: Int, progress: Double
    var body: some View {
        HStack(spacing: 4) {
            ForEach(0..<count, id: \.self) { i in
                GeometryReader { g in
                    ZStack(alignment: .leading) {
                        Capsule().fill(Color.boothLine)
                        Capsule().fill(Color.bone)
                            .frame(width: g.size.width * (i < at ? 1 : i == at ? progress : 0))
                    }
                }
                .frame(height: 3)
            }
        }
        .accessibilityHidden(true)
    }
}

/// The example under each chapter, as StoryScene.tsx. Illustrations only, hidden from VoiceOver, except chapter 4's
/// two real buttons.
private struct StoryScene: View {
    let chapter: Int
    @Binding var keep: Bool?
    private var host: String { APIClient.shared.host ?? "floortest.app" }

    var body: some View {
        switch chapter {
        case 0:
            VStack(alignment: .leading, spacing: 12) {
                // Three chips when they fit, two at large text: never cut to "Second…".
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 8) {
                        ForEach(["Second Light", "Harmattan", "Night Bus"], id: \.self) { Chip(text: $0) }
                    }
                    HStack(spacing: 8) {
                        ForEach(["Second Light", "Harmattan"], id: \.self) { Chip(text: $0) }
                    }
                }
                LinkCard(host: host, name: "max", role: "DJ", initials: "MA")
            }
            .accessibilityHidden(true)
        case 1:
            VStack(alignment: .leading, spacing: 8) {
                Chip(text: "Second Light")
                ForEach(Array([("Friday set", "Callout · Afro house, 120–124 BPM", "12"),
                               ("Label demos", "Callout · open to all", "4"),
                               ("Radio show", "Callout · closes Sunday", "7")].enumerated()), id: \.offset) { i, c in
                    SceneCard(highlighted: i == 0) {
                        HStack {
                            Image(systemName: "square.stack").foregroundStyle(Color.mute)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(c.0).font(.subheadline.weight(.semibold)).foregroundStyle(Color.bone)
                                Text(c.1).font(.caption).foregroundStyle(Color.faint)
                            }
                            Spacer()
                            Text(c.2).font(.readout()).foregroundStyle(Color.mute)
                        }
                    }
                }
            }
            .accessibilityHidden(true)
        case 2:
            SceneCard {
                Text("Kofi Mensah · no account").font(.caption).foregroundStyle(Color.faint)
                FileRow(title: "Second Light.wav")
                Wave()
                ReceiptLine(text: "Delivered · receipt on its way")
            }
            .accessibilityHidden(true)
        case 3:
            SceneCard {
                FileRow(title: "Second Light", sub: "Kofi Mensah · 124 BPM").accessibilityHidden(true)
                Wave().accessibilityHidden(true)
                HStack(spacing: 8) {
                    Button("Keep") { keep = true }
                        .buttonStyle(FloorButtonStyle(prominent: keep == true))
                        .accessibilityAddTraits(keep == true ? .isSelected : [])
                    Button("Not for me") { keep = false }
                        .buttonStyle(FloorButtonStyle(prominent: keep == false))
                        .accessibilityAddTraits(keep == false ? .isSelected : [])
                }
                .accessibilityElement(children: .contain)
                .accessibilityLabel("Example: your decision on this track")
            }
        case 4:
            SceneCard {
                Text("Kofi's receipt · Second Light").font(.caption).foregroundStyle(Color.faint)
                Steps(rows: [("Delivered", "Mon 16 Nov", true), ("Listened", "just now", true),
                             ("Downloaded", nil, false), ("Played out", nil, false)])
            }
            .accessibilityHidden(true)
        default:
            SceneCard {
                Text("Prepare · 8 kept for Friday").font(.caption).foregroundStyle(Color.faint)
                ForEach([("Second Light", "124 BPM"), ("Harmattan", "122 BPM"), ("Night Bus (VIP)", "126 BPM")], id: \.0) { t in
                    HStack {
                        Text(t.0).font(.subheadline.weight(.semibold)).foregroundStyle(Color.bone)
                        Spacer()
                        Text(t.1).font(.readout(.caption)).foregroundStyle(Color.faint)
                    }
                }
                Text("Download kept").font(.subheadline.weight(.semibold)).foregroundStyle(Color.onPrimary)
                    .padding(.horizontal, 12).padding(.vertical, 8)
                    .background(Color.primary, in: RoundedRectangle(cornerRadius: Radius.control))
                ReceiptLine(text: "Friday set folder · playlist · Rekordbox XML")
            }
            .accessibilityHidden(true)
        }
    }
}

struct LinkCard: View {
    let host: String, name: String, role: String
    var initials: String? = nil
    var big = false
    var body: some View {
        HStack(spacing: 12) {
            ZStack {
                Circle().fill(Color.boothRaised)
                if let initials {
                    Text(initials).font(.caption.weight(.bold)).foregroundStyle(Color.bone)
                } else {
                    Image(systemName: "person.fill").foregroundStyle(Color.mute)
                }
            }
            .frame(width: big ? 48 : 36, height: big ? 48 : 36)
            VStack(alignment: .leading, spacing: 2) {
                (Text("\(host)/").foregroundColor(Color.mute) + Text(name).bold().foregroundColor(Color.bone))
                    .font(big ? .body : .subheadline)
                Text(role).font(.caption).foregroundStyle(Color.faint)
            }
            Spacer(minLength: 0)
        }
        .padding(big ? 16 : 12)
        .background(Color.boothCard, in: RoundedRectangle(cornerRadius: Radius.card))
        .overlay(RoundedRectangle(cornerRadius: Radius.card).stroke(Color.boothLine))
        .accessibilityHidden(true)
    }
}

private struct SceneCard<Content: View>: View {
    var highlighted = false
    @ViewBuilder let content: Content
    var body: some View {
        VStack(alignment: .leading, spacing: 10) { content }
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Color.boothCard, in: RoundedRectangle(cornerRadius: Radius.card))
            .overlay(RoundedRectangle(cornerRadius: Radius.card).stroke(highlighted ? Color.bone : Color.boothLine))
    }
}

private struct Chip: View {
    let text: String
    var body: some View {
        Label(text, systemImage: "opticaldisc")
            .font(.caption.weight(.semibold))
            .foregroundStyle(Color.bone)
            .padding(.horizontal, 10).padding(.vertical, 6)
            .background(Color.boothRaised, in: Capsule())
            .lineLimit(1)
    }
}

private struct FileRow: View {
    let title: String
    var sub: String? = nil
    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: "opticaldisc").foregroundStyle(Color.mute)
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(Color.bone)
                if let sub { Text(sub).font(.caption).foregroundStyle(Color.faint) }
            }
        }
    }
}

private struct Wave: View {
    private let heights: [CGFloat] = [8, 14, 22, 12, 26, 18, 10, 24, 16, 28, 12, 20, 9, 18, 24, 14, 8, 20, 26, 12]
    var body: some View {
        HStack(alignment: .center, spacing: 3) {
            ForEach(Array(heights.enumerated()), id: \.offset) { _, h in
                Capsule().fill(Color.bone).frame(width: 3, height: h)
            }
        }
        .frame(height: 30)
    }
}

private struct ReceiptLine: View {
    let text: String
    var body: some View {
        HStack(spacing: 6) {
            Circle().fill(Color.bone).frame(width: 6, height: 6)
            Text(text).font(.caption).foregroundStyle(Color.mute)
        }
    }
}

private struct Steps: View {
    let rows: [(String, String?, Bool)]
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ForEach(rows, id: \.0) { r in
                HStack(spacing: 8) {
                    Circle().fill(r.2 ? Color.bone : Color.boothLine).frame(width: 8, height: 8)
                    Text(r.0).font(.subheadline).foregroundStyle(r.2 ? Color.bone : Color.faint)
                    Spacer()
                    if let when = r.1 { Text(when).font(.readout(.caption)).foregroundStyle(Color.faint) }
                }
            }
        }
    }
}

/// Shows its content at full size when there is room (keeping at least `minHeight` so chapters don't jump),
/// and scales it down from the top when the screen is too short, instead of letting it overlap the words below.
private struct FitToHeight<Content: View>: View {
    let minHeight: CGFloat
    @ViewBuilder var content: Content
    @State private var natural: CGFloat = 0

    var body: some View {
        GeometryReader { g in
            let scale = natural > 0 ? min(1, g.size.height / natural) : 1
            content
                .fixedSize(horizontal: false, vertical: true)
                .frame(width: g.size.width, alignment: .top)
                .background(GeometryReader { c in
                    Color.clear.preference(key: NaturalHeight.self, value: c.size.height)
                })
                .scaleEffect(scale, anchor: .top)
                .frame(width: g.size.width, height: g.size.height, alignment: .top)
        }
        .frame(minHeight: 0, maxHeight: max(minHeight, natural))
        .onPreferenceChange(NaturalHeight.self) { natural = $0 }
    }
}

private struct NaturalHeight: PreferenceKey {
    static let defaultValue: CGFloat = 0
    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) { value = max(value, nextValue()) }
}
