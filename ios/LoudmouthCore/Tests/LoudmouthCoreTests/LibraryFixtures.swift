import Foundation
@testable import LoudmouthCore

// Deterministic builders mirroring the helpers in `web/app/src/__tests__/db.test.js`.

/// A stable UUID-shaped ID for a label (web `fixtureId`), so draft IDs pass the UUID validator.
func fixtureID(_ label: String) -> String {
    func fnv(_ seed: UInt64) -> UInt64 {
        var hash = seed
        for byte in label.utf8 {
            hash ^= UInt64(byte)
            hash = hash &* 0x100_0000_01B3
        }
        return hash
    }
    let hex = String(format: "%016llx%016llx", fnv(0xCBF2_9CE4_8422_2325), fnv(0x84222325CBF29CE4))
    let chars = Array(hex)
    func part(_ range: Range<Int>) -> String { String(chars[range]) }
    return "\(part(0..<8))-\(part(8..<12))-4\(part(13..<16))-8\(part(17..<20))-\(part(20..<32))"
}

/// Sequential, sortable record IDs.
final class IDSource {
    private var next = 0
    func make() -> String {
        next += 1
        return String(format: "00000000-0000-4000-8000-%012d", next)
    }
}

func testDate(_ step: Int) -> Date { Date(timeIntervalSince1970: 1_800_000_000 + Double(step)) }

func phraseCard(_ text: String, _ translation: String, lang: Lang = .es) -> Card {
    Card(lang: lang, text: text, translation: translation, kind: .phrase)
}

func phrase(_ label: String, _ text: String, _ translation: String, lang: Lang = .es) -> PhrasebookPhrase {
    PhrasebookPhrase(id: fixtureID(label), card: phraseCard(text, translation, lang: lang))
}

func line(_ label: String, _ text: String, _ translation: String, _ speaker: Speaker, lang: Lang = .es) -> PhrasebookConversationLine {
    PhrasebookConversationLine(id: fixtureID(label), card: phraseCard(text, translation, lang: lang), speaker: speaker)
}

func wordCard(_ text: String, _ translation: String, _ senseKey: String, _ partOfSpeech: PartOfSpeech = .noun, lang: Lang = .es) -> Card {
    Card(lang: lang, text: text, translation: translation, kind: .word(partOfSpeech: partOfSpeech, senseKey: senseKey))
}

func word(
    _ text: String, _ translation: String, _ senseKey: String, _ partOfSpeech: PartOfSpeech = .noun,
    sources: [Evidence]? = nil
) -> Candidate {
    Candidate(card: wordCard(text, translation, senseKey, partOfSpeech), sources: sources)
}

func evidence(_ text: String, _ translation: String, _ start: Int, _ end: Int, _ occurrenceLabel: String? = nil) -> Evidence {
    Evidence(
        snapshot: Snapshot(text: text, lang: .es, translation: translation),
        ref: occurrenceLabel.map { SourceRef(occurrenceId: fixtureID($0)) },
        span: Span(start: start, end: end)
    )
}

func family(_ label: String, _ title: String = "Words", _ items: [Candidate]) -> PhrasebookWordFamily {
    PhrasebookWordFamily(id: fixtureID(label), title: title, items: items)
}

/// One topic with a Things to say phrase, a two-turn exchange and a two-line conversation (web `topic`).
func topic(_ label: String, _ title: String = "Conversation", _ text: String = "Hola", _ translation: String = "Hello") -> PhrasebookGroup {
    PhrasebookGroup(
        id: fixtureID(label), title: title,
        thingsToSay: [phrase("\(label)-essential", text, translation)],
        likelyExchanges: [PhrasebookExchange(id: fixtureID("\(label)-exchange"), title: "Greeting", lines: [
            PhrasebookExchangeTurn(speaker: .you, responses: [phrase("\(label)-option", "Buenas noches", "Good evening")]),
            PhrasebookExchangeTurn(speaker: .partner, responses: [phrase("\(label)-response", "Igualmente", "Likewise")]),
        ])],
        words: [],
        exampleConversation: [
            line("\(label)-you", "¿Cómo estás?", "How are you?", .you),
            line("\(label)-partner", "Bien.", "Well.", .partner),
        ]
    )
}

func draftBook(_ name: String = "Book", _ text: String = "Hola", _ translation: String = "Hello") -> CommitPhrasebookInput {
    CommitPhrasebookInput(name: name, lang: .es, groups: [topic("\(name)-group", name, text, translation)], selectedIndexes: [0])
}

/// A 16×9 PNG accepted by the image validator.
let testImage = PhrasebookImage(
    dataUrl: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAJCAYAAAA7KqwyAAAAFklEQVR4nGP4sGVaAyWYYdSAUQOAGAAeWIiwsY03XwAAAABJRU5ErkJggg==",
    mediaType: "image/png", width: 16, height: 9
)

/// Eight stamp subjects accepted by the subjects validator.
let testStamps = ["surfboard", "toucan", "palm tree", "wave", "sea turtle", "sun", "wax bar", "flip-flops"].enumerated().map { index, subject in
    StampSubject(subject: subject, size: .medium, accent: index == 0 ? "stripe" : nil)
}

/// Stamp artwork whose sprite is `testImage`: eight 4×4 stamps along its top edge, one accent.
let testStampArtwork = StampArtwork(
    sprite: testImage,
    layout: StampLayout(
        emblem: 0,
        lattice: StampLattice(cellWidth: 6, cellHeight: 6),
        stamps: (0..<8).map { index in
            StampPlacement(
                width: 4, height: 4, rotation: 0, base: SpriteSlot(x: index % 4 * 4, y: 0),
                accent: index == 0 ? SpriteSlot(x: 0, y: 4) : nil, tint: StampTint(hue: 0, lightness: 0)
            )
        }
    )
)

/// A graph plus the app-side protocol: compute a change set, then apply it.
struct TestLibrary {
    var graph = LibraryGraph()
    let ids = IDSource()
    private var clock = 0

    mutating func tick() -> Date {
        clock += 1
        return testDate(clock)
    }

    @discardableResult
    mutating func commit(_ input: CommitPhrasebookInput) throws -> Deck {
        let (deck, changes) = try graph.commitPhrasebook(input, now: tick(), makeID: ids.make)
        graph.apply(changes)
        return deck
    }

    @discardableResult
    mutating func book(_ name: String = "Book", _ text: String = "Hola", _ translation: String = "Hello") throws -> Deck {
        try commit(draftBook(name, text, translation))
    }

    @discardableResult
    mutating func star(_ deckId: String, _ target: StarTarget) throws -> (cardId: String, starredAt: Date?) {
        let result = try graph.toggleStar(deckId: deckId, target: target, now: tick(), makeID: ids.make)
        graph.apply(result.changes)
        return (result.cardId, result.starredAt)
    }

    mutating func reorder(_ deckId: String, _ keys: [String]) throws {
        graph.apply(try graph.reorderEntries(deckId: deckId, entryKeys: keys))
    }

    /// The graph rebuilt from its raw records, as the app does when it reopens the store.
    var reopened: LibraryGraph {
        LibraryGraph(
            decks: graph.deckRecords, cards: graph.cardRecords, groups: graph.groupRecords,
            memberships: graph.membershipRecords, occurrences: graph.occurrenceRecords,
            topicWords: graph.topicWordRecords, provenance: graph.provenanceRecords
        )
    }
}

/// Deterministic generator for shuffle tests.
struct SplitMix64: RandomNumberGenerator {
    var state: UInt64
    mutating func next() -> UInt64 {
        state &+= 0x9E37_79B9_7F4A_7C15
        var z = state
        z = (z ^ (z >> 30)) &* 0xBF58_476D_1CE4_E5B9
        z = (z ^ (z >> 27)) &* 0x94D0_49BB_1331_11EB
        return z ^ (z >> 31)
    }
}
