import Foundation

/// Work that has to finish after the app leaves the screen, such as a Keep or Not for me sent on the way out
/// (board #144). iOS gives an app a short while to finish once it asks; the app plugs in the real ask
/// (UIApplication's background task) at launch, and tests plug in their own.
@MainActor
enum BackgroundWork {
    /// Asks for time and answers an id; `expired` runs if iOS takes the time back before the work is done.
    static var begin: (_ name: String, _ expired: @escaping @MainActor () -> Void) -> Int = { _, _ in 0 }
    /// Hands the time back.
    static var end: (Int) -> Void = { _ in }

    /// Runs the work inside one ask for time, and hands the time back exactly once: when the work is done, or when
    /// iOS takes it back first (then the work is cancelled).
    @discardableResult
    static func run(_ name: String, _ work: @escaping @MainActor () async -> Void) -> Task<Void, Never> {
        var ended = false
        var task: Task<Void, Never>?
        var id = 0
        let finish = {
            guard !ended else { return }
            ended = true
            end(id)
        }
        id = begin(name) {
            task?.cancel()
            finish()
        }
        let running = Task { @MainActor in
            await work()
            finish()
        }
        task = running
        return running
    }
}

/// What has to stop the moment a sign-in ends on this iPhone (signed out, account deleted, or a refused refresh), even
/// while the app is in the background and no screen is drawn (board #146): the player and its lock-screen title.
@MainActor
enum SignInEnded {
    private struct Entry {
        weak var owner: AnyObject?
        let hook: @MainActor () -> Void
    }

    private static var entries: [Entry] = []

    /// One hook per owner; it goes when the owner goes.
    static func register(_ owner: AnyObject, _ hook: @escaping @MainActor () -> Void) {
        entries.removeAll { $0.owner == nil || $0.owner === owner }
        entries.append(Entry(owner: owner, hook: hook))
    }

    /// Runs every live hook once, in the order they were registered.
    static func fire() {
        entries.removeAll { $0.owner == nil }
        for entry in entries { entry.hook() }
    }

    static var count: Int { entries.filter { $0.owner != nil }.count }
}
