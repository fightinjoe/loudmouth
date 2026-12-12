import Foundation
import Testing
@testable import LoudmouthCore

@Suite struct LibraryReadTests {
    @Test func joinedEntriesUseOccurrenceMeaningsAndStableKeys() throws {
        var library = TestLibrary()
        var group = topic("joined")
        group.words = [family("joined-family", "Greetings", [word("hola", "hello", "greeting"), word("saludo", "greeting", "greeting")])]
        let deck = try library.commit(CommitPhrasebookInput(name: "Joined", lang: .es, groups: [group], selectedIndexes: [0]))
        try library.star(deck.id, .candidate(Candidate(card: Card(
            lang: .es, text: "Hola", translation: "hello", kind: .chunk(source: evidence("Hola amigo", "Hello friend", 0, 4), role: "greeting", explanation: "A greeting")
        ))))
        try library.star(deck.id, .candidate(word("amigo", "friend", "friend")))
        let entries = library.graph.entries(deckId: deck.id)
        #expect(entries.map(\.card.type) == [.phrase, .phrase, .phrase, .phrase, .phrase, .word, .word, .chunk, .word])
        for entry in entries {
            if let occurrence = entry.occurrence {
                #expect(entry.key == occurrence.id && entry.card.translation == occurrence.translation)
            } else if let placement = entry.wordPlacement {
                #expect(entry.key == placement.id)
            } else {
                #expect(entry.key == "[\"\(deck.id)\",\"\(entry.cardId)\"]")
            }
            #expect(entry.membership?.cardId == entry.cardId && entry.key != entry.cardId)
        }
        // Language browse: one entry per saved card keyed by card ID, oldest first, never a membership.
        let browse = library.graph.entries(lang: .es)
        #expect(browse.map(\.key) == library.graph.cardRecords.sorted { ($0.createdAt, $0.id) < ($1.createdAt, $1.id) }.map(\.id))
        #expect(browse.count == 9)
        #expect(browse.allSatisfy { $0.membership == nil && $0.key == $0.cardId })
        #expect(library.graph.entries(lang: .ja).isEmpty)
    }

    @Test func reviewReturnsTheFirstDisplayedEntryPerStarredMembership() throws {
        var library = TestLibrary()
        let deck = try library.book("Review", "Hola", "Hello")
        try library.star(deck.id, .candidate(Candidate(card: phraseCard("Adiós", "Bye"))))
        let entries = library.graph.entries(deckId: deck.id)
        let byText = { (text: String) in entries.first { $0.card.text == text }! }
        try library.star(deck.id, .cardId(byText("Bien.").cardId))
        let review = library.graph.reviewEntries(deckId: deck.id)
        // Display order: group-less Translations first, then the topic's conversation line.
        #expect(review.map(\.card.text) == ["Adiós", "Bien."])
        #expect(applyCardOrder(review, order: .reverse).map(\.card.text) == ["Bien.", "Adiós"])
        #expect(applyCardOrder(review, order: .standard) == review)
    }

    @Test func randomOrderIsADeterministicPermutation() {
        let values = Array(0..<20)
        var a = SplitMix64(state: 7)
        var b = SplitMix64(state: 7)
        let shuffled = applyCardOrder(values, order: .random, using: &a)
        #expect(shuffled == applyCardOrder(values, order: .random, using: &b))
        #expect(shuffled.sorted() == values && shuffled != values)
        #expect(applyCardOrder([Int](), order: .random).isEmpty)
        #expect(applyCardOrder([1], order: .random) == [1])
    }

    @Test func deckListsAndLanguages() throws {
        var library = TestLibrary()
        let first = try library.book("First")
        let second = try library.book("Second")
        let third = try library.book("Third")
        #expect(library.graph.decks().map(\.id) == [first.id, second.id, third.id].sorted())
        #expect(library.graph.decks(lang: .es).count == 3 && library.graph.decks(lang: .uk).isEmpty)
        #expect(library.graph.recentDecks(limit: 2).map(\.id) == [third.id, second.id])
        library.graph.apply(try library.graph.updateDeck(id: first.id, .accessedAt(testDate(100))))
        #expect(library.graph.recentDecks(limit: 5).map(\.id) == [first.id, third.id, second.id])
        #expect(library.graph.recentDecks(limit: 0).isEmpty)
        #expect(library.graph.langs() == [.es])
    }

    @Test func deckSettingsUpdateOnlyExistingDecks() throws {
        var library = TestLibrary()
        let deck = try library.book("Settings")
        for update in [DeckUpdate.name("Renamed"), .mode(.reverse), .order(.random), .readingDisplay(.romanization)] {
            library.graph.apply(try library.graph.updateDeck(id: deck.id, update))
        }
        let updated = try #require(library.graph.deck(id: deck.id))
        #expect(updated.name == "Renamed" && updated.mode == .reverse && updated.order == .random && updated.readingDisplay == .romanization)
        #expect(throws: LibraryError.deckNotFound("missing")) { try library.graph.updateDeck(id: "missing", .mode(.study)) }
        #expect(throws: LibraryError.self) { try library.graph.updateDeck(id: deck.id, .name("  ")) }
        #expect(throws: LibraryError.self) { try library.graph.updateDeck(id: deck.id, .name(String(repeating: "x", count: 501))) }
        #expect(try library.graph.updateDeck(id: deck.id, .name("Renamed")).isEmpty)
    }
}

@Suite struct LibraryReorderTests {
    @Test func keepsReorderInsideAnExchangeTurnOrWordFamily() throws {
        var library = TestLibrary()
        var first = topic("first")
        first.likelyExchanges[0].lines[0].responses.append(phrase("second-option", "Buenos días", "Good morning"))
        first.words = [
            family("food", "Words", [word("agua", "water", "water"), word("pan", "bread", "bread")]),
            family("seasoning", "Words", [word("sal", "salt", "salt"), word("pimienta", "pepper", "pepper")]),
        ]
        let deck = try library.commit(CommitPhrasebookInput(name: "Ordering", lang: .es, groups: [first], selectedIndexes: [0]))
        let entries = library.graph.entries(deckId: deck.id)
        let options = entries.filter { $0.occurrence?.turnIndex == 0 }
        let words = entries.filter { $0.wordPlacement != nil }
        let swaps = [options[0].key: options[1].key, options[1].key: options[0].key, words[0].key: words[1].key, words[1].key: words[0].key]
        try library.reorder(deck.id, entries.map { swaps[$0.key] ?? $0.key })
        let reordered = library.graph.entries(deckId: deck.id)
        #expect(reordered.filter { $0.occurrence?.turnIndex == 0 }.map(\.card.translation) == ["Good morning", "Good evening"])
        #expect(reordered.filter { $0.occurrence?.turnIndex == 0 }.map(\.occurrence!.position) == [0, 1])
        #expect(reordered.filter { $0.wordPlacement != nil }.map(\.card.text) == ["pan", "agua", "sal", "pimienta"])
        #expect(Set(reordered.map(\.key)) == Set(entries.map(\.key)))
        let snapshot = library.graph
        func crossBoundary(_ left: LibraryEntry, _ right: LibraryEntry) {
            var keys = reordered.map(\.key)
            let a = keys.firstIndex(of: left.key)!, b = keys.firstIndex(of: right.key)!
            keys.swapAt(a, b)
            #expect(throws: LibraryError.crossSectionReorder) { try snapshot.reorderEntries(deckId: deck.id, entryKeys: keys) }
        }
        crossBoundary(options[0], reordered.first { $0.occurrence?.turnIndex == 1 }!)
        crossBoundary(words[0], words[2])
        crossBoundary(options[0], reordered.first { $0.occurrence?.section == .exampleConversation }!)
        crossBoundary(reordered.first { $0.occurrence?.section == .thingsToSay }!, options[0])
    }

    @Test func requiresTheCompleteExactEntryKeyList() throws {
        var library = TestLibrary()
        let deck = try library.book("Exact order")
        let keys = library.graph.entries(deckId: deck.id).map(\.key)
        #expect(throws: LibraryError.incompleteEntryKeys) { try library.graph.reorderEntries(deckId: deck.id, entryKeys: []) }
        #expect(throws: LibraryError.incompleteEntryKeys) { try library.graph.reorderEntries(deckId: deck.id, entryKeys: Array(keys.dropLast()) + ["other"]) }
        #expect(throws: LibraryError.duplicateEntryKeys) { try library.graph.reorderEntries(deckId: deck.id, entryKeys: [keys[0], keys[0]]) }
        #expect(throws: LibraryError.deckNotFound("missing")) { try library.graph.reorderEntries(deckId: "missing", entryKeys: keys) }
        #expect(try library.graph.reorderEntries(deckId: deck.id, entryKeys: keys).isEmpty)
    }

    @Test func persistsGrouplessAndUnplacedReorderAndRenumbersMemberships() throws {
        var library = TestLibrary()
        let deck = try library.book("Order", "Uno", "One")
        for text in ["Dos", "Tres"] { try library.star(deck.id, .candidate(Candidate(card: phraseCard(text, text)))) }
        for text in ["agua", "pan"] { try library.star(deck.id, .candidate(word(text, text, text))) }
        let entries = library.graph.entries(deckId: deck.id)
        #expect(entries.filter { $0.occurrence?.groupId == nil }.map(\.card.text) == ["Tres", "Dos", "agua", "pan"])
        var keys = entries.map(\.key)
        keys.swapAt(0, 1)
        keys.swapAt(keys.count - 2, keys.count - 1)
        try library.reorder(deck.id, keys)
        let after = library.reopened.entries(deckId: deck.id)
        #expect(after.map(\.key) == keys)
        func position(_ text: String) -> Int {
            let cardId = after.first { $0.card.text == text }!.cardId
            return library.graph.membershipRecords.first { $0.cardId == cardId }!.position
        }
        #expect(["Dos", "Tres", "Uno"].map(position) == [0, 1, 2] as [Int])
        #expect(["pan", "agua"].map(position) == [0, 1] as [Int])
    }
}

@Suite struct LibraryDeleteTests {
    @Test func deletingADeckRemovesRelationshipsButKeepsReusableAndHistoricalData() throws {
        var library = TestLibrary()
        var group = topic("a")
        group.words = [family("a-family", "Words", [
            word("hola", "hello", "greeting", sources: [evidence("Hola", "Hello", 0, 4, "a-essential")]),
            word("pan", "bread", "bread"),
        ])]
        let deckA = try library.commit(CommitPhrasebookInput(name: "Delete A", lang: .es, groups: [group], selectedIndexes: [0]))
        let deckB = try library.book("Delete B")
        let candidate = word("agua", "water", "water", sources: [evidence("Agua", "Water", 0, 4)])
        let water = try library.star(deckA.id, .candidate(candidate)).cardId
        try library.star(deckB.id, .candidate(candidate))
        let deckBEntries = library.graph.entries(deckId: deckB.id)
        let cards = library.graph.cardRecords
        let provenance = library.graph.provenanceRecords

        let changes = library.graph.deleteDeck(id: deckA.id)
        #expect(changes.deletedDeckIds == [deckA.id] && changes.cards.isEmpty && changes.deletedCardIds.isEmpty)
        #expect(changes.deletedProvenanceIds.isEmpty && changes.decks.isEmpty)
        library.graph.apply(changes)
        #expect(library.graph.deck(id: deckA.id) == nil)
        #expect(library.graph.groups(deckId: deckA.id).isEmpty && library.graph.entries(deckId: deckA.id).isEmpty)
        #expect(!library.graph.membershipRecords.contains { $0.deckId == deckA.id })
        #expect(!library.graph.occurrenceRecords.contains { $0.deckId == deckA.id })
        #expect(!library.graph.topicWordRecords.contains { $0.deckId == deckA.id })
        #expect(library.graph.cardRecords == cards && library.graph.provenanceRecords == provenance)
        #expect(library.graph.entries(deckId: deckB.id) == deckBEntries)
        #expect(library.graph.entries(lang: .es).contains { $0.cardId == water })
        #expect(library.reopened == library.graph)
        #expect(library.graph.deleteDeck(id: deckA.id).isEmpty)
    }
}

@Suite struct LibraryIllustrationTests {
    func watercolorBook(_ library: inout TestLibrary, ready: Bool = false) throws -> (deck: Deck, art: WatercolorIllustration) {
        var input = draftBook("Illustrated")
        let art = WatercolorIllustration(
            requestId: library.ids.make(), prompt: "A loose watercolor still life.", state: ready ? .ready(testImage) : .pending
        )
        input.illustration = .watercolor(art)
        return (try library.commit(input), art)
    }

    func stampBook(_ library: inout TestLibrary) throws -> (deck: Deck, art: StampIllustration) {
        var input = draftBook("Stamped")
        let art = StampIllustration(requestId: library.ids.make(), color: .blue, stamps: testStamps, state: .pending)
        input.illustration = .stamps(art)
        return (try library.commit(input), art)
    }

    @Test func refusesStaleOwnershipAndReadyRegression() throws {
        var library = TestLibrary()
        let (deck, pending) = try watercolorBook(&library)
        var ready = pending
        ready.state = .ready(testImage)
        var superseded = ready
        superseded.requestId = "superseded"
        var otherPrompt = ready
        otherPrompt.prompt = "Another scene"
        let stamps = DeckIllustration.stamps(StampIllustration(
            requestId: pending.requestId, color: .green, stamps: testStamps, state: .ready(testStampArtwork)
        ))
        #expect(try library.graph.setDeckIllustration(deckId: deck.id, requestId: "superseded", next: .watercolor(superseded)) == nil)
        #expect(try library.graph.setDeckIllustration(deckId: deck.id, requestId: pending.requestId, next: .watercolor(otherPrompt)) == nil)
        #expect(try library.graph.setDeckIllustration(deckId: deck.id, requestId: pending.requestId, next: stamps) == nil)
        #expect(try library.graph.setDeckIllustration(deckId: deck.id, requestId: "superseded", next: .watercolor(ready)) == nil)
        let changes = try #require(try library.graph.setDeckIllustration(deckId: deck.id, requestId: pending.requestId, next: .watercolor(ready)))
        library.graph.apply(changes)
        #expect(try library.graph.setDeckIllustration(deckId: deck.id, requestId: pending.requestId, next: .watercolor(pending)) == nil)
        var failed = pending
        failed.state = .failed
        #expect(try library.graph.setDeckIllustration(deckId: deck.id, requestId: pending.requestId, next: .watercolor(failed)) == nil)
        #expect(library.graph.failPendingIllustrations().isEmpty)
        #expect(library.reopened.deck(id: deck.id)?.illustration == .watercolor(ready))
    }

    @Test func stampArtSettlesOnlyForTheSameColorAndSubjects() throws {
        var library = TestLibrary()
        let (deck, pending) = try stampBook(&library)
        var ready = pending
        ready.state = .ready(testStampArtwork)
        var otherColor = ready
        otherColor.color = .red
        var otherSubject = ready
        otherSubject.stamps[3].accent = "crest"
        for stale in [otherColor, otherSubject] {
            #expect(try library.graph.setDeckIllustration(deckId: deck.id, requestId: pending.requestId, next: .stamps(stale)) == nil)
        }
        let changes = try #require(try library.graph.setDeckIllustration(deckId: deck.id, requestId: pending.requestId, next: .stamps(ready)))
        library.graph.apply(changes)
        #expect(try library.graph.setDeckIllustration(deckId: deck.id, requestId: pending.requestId, next: .stamps(pending).failed()) == nil)
        #expect(library.reopened.deck(id: deck.id)?.illustration == .stamps(ready))
    }

    @Test func doesNotRecreateADeletedDeckOrOverwriteAReplacement() throws {
        var library = TestLibrary()
        let (deck, old) = try watercolorBook(&library)
        var replacement = old
        replacement.requestId = "replacement"
        replacement.prompt = "A new watercolor scene."
        var replaced = deck
        replaced.illustration = .watercolor(replacement)
        var changes = LibraryChangeSet()
        changes.decks = [replaced]
        library.graph.apply(changes)
        var lateReady = old
        lateReady.state = .ready(testImage)
        #expect(try library.graph.setDeckIllustration(deckId: deck.id, requestId: old.requestId, next: .watercolor(lateReady)) == nil)
        library.graph.apply(library.graph.deleteDeck(id: deck.id))
        var replacementReady = replacement
        replacementReady.state = .ready(testImage)
        #expect(try library.graph.setDeckIllustration(deckId: deck.id, requestId: replacement.requestId, next: .watercolor(replacementReady)) == nil)
        #expect(library.graph.deck(id: deck.id) == nil)
    }

    @Test func startupFailsInterruptedPendingArtAndKeepsReadyArtAndText() throws {
        var library = TestLibrary()
        let (pending, pendingArt) = try watercolorBook(&library)
        let (ready, _) = try watercolorBook(&library, ready: true)
        let (stamped, stampArt) = try stampBook(&library)
        let before = library.graph.entries(deckId: pending.id)
        let changes = library.graph.failPendingIllustrations()
        #expect(Set(changes.decks.map(\.id)) == [pending.id, stamped.id])
        library.graph.apply(changes)
        var failed = pendingArt
        failed.state = .failed
        var failedStamps = stampArt
        failedStamps.state = .failed
        #expect(library.graph.deck(id: pending.id)?.illustration == .watercolor(failed))
        #expect(library.graph.deck(id: stamped.id)?.illustration == .stamps(failedStamps))
        #expect(library.graph.deck(id: ready.id)?.illustration == ready.illustration)
        #expect(library.graph.entries(deckId: pending.id) == before)
        #expect(library.graph.failPendingIllustrations().isEmpty)
    }

    @Test(arguments: ["invalid type", "remote URL", "invalid dimensions", "wrong aspect ratio", "blank prompt", "unbounded prompt", "untrimmed prompt"])
    func rejectsInvalidWatercolorBeforeMutation(_ corruption: String) throws {
        var library = TestLibrary()
        let (deck, pending) = try watercolorBook(&library)
        var image = testImage
        var invalid = pending
        switch corruption {
        case "invalid type": image.mediaType = "image/jpeg"
        case "remote URL": image.dataUrl = "https://example.com/art.png"
        case "invalid dimensions": image.width = 0
        case "wrong aspect ratio": image.width = 9
        case "blank prompt": invalid.prompt = " "
        case "unbounded prompt": invalid.prompt = String(repeating: "a", count: 2001)
        default: invalid.prompt = "\(pending.prompt) "
        }
        invalid.state = .ready(image)
        expectRejected(.watercolor(invalid), library: library, deckId: deck.id, requestId: pending.requestId)
    }

    @Test(arguments: ["blank request", "seven stamps", "padded subject", "three accents", "stamp outside sprite", "emblem out of range"])
    func rejectsInvalidStampsBeforeMutation(_ corruption: String) throws {
        var library = TestLibrary()
        let (deck, pending) = try stampBook(&library)
        var artwork = testStampArtwork
        var invalid = pending
        switch corruption {
        case "blank request": invalid.requestId = " "
        case "seven stamps": invalid.stamps.removeLast()
        case "padded subject": invalid.stamps[1].subject = " toucan"
        case "three accents": for index in 1...2 { invalid.stamps[index].accent = "ink" }
        case "stamp outside sprite": artwork.layout.stamps[3].base.x = 13
        default: artwork.layout.emblem = 8
        }
        invalid.state = .ready(artwork)
        expectRejected(.stamps(invalid), library: library, deckId: deck.id, requestId: pending.requestId)
    }

    private func expectRejected(_ invalid: DeckIllustration, library: TestLibrary, deckId: String, requestId: String) {
        var input = draftBook("Invalid art")
        input.illustration = invalid
        let graph = library.graph
        let ids = library.ids
        #expect(throws: LibraryError.self) { try graph.commitPhrasebook(input, now: testDate(9), makeID: ids.make) }
        #expect(throws: LibraryError.self) { try graph.setDeckIllustration(deckId: deckId, requestId: requestId, next: invalid) }
    }

    @Test func legacyWatercolorAndStampRecordsKeepTheirStoredShape() throws {
        let legacy = #"{"requestId":"r1","prompt":"A watercolor.","state":"ready","image":{"dataUrl":"\#(testImage.dataUrl)","mediaType":"image/png","width":16,"height":9}}"#
        let decoded = try JSONDecoder().decode(DeckIllustration.self, from: Data(legacy.utf8))
        #expect(decoded == .watercolor(WatercolorIllustration(requestId: "r1", prompt: "A watercolor.", state: .ready(testImage))))
        #expect(try JSONValue(encoding: decoded) == JSONValue.parse(Data(legacy.utf8)))
        let stamps = DeckIllustration.stamps(StampIllustration(requestId: "r2", color: .purple, stamps: testStamps, state: .ready(testStampArtwork)))
        let json = try JSONValue(encoding: stamps)
        guard case let .object(object) = json else { Issue.record("not an object"); return }
        #expect(Set(object.keys) == ["kind", "requestId", "color", "stamps", "state", "artwork"])
        #expect(object["kind"] == .string("stamps"))
        #expect(try JSONDecoder().decode(DeckIllustration.self, from: JSONEncoder().encode(stamps)) == stamps)
        let unknown = #"{"kind":"collage","requestId":"r3","state":"pending"}"#
        #expect(throws: DecodingError.self) { try JSONDecoder().decode(DeckIllustration.self, from: Data(unknown.utf8)) }
    }
}

@Suite struct StampRenderingTests {
    @Test func paletteMatchesEditorialPrintInksAndTintsFitSrgb() {
        let hex = { (color: OklchColor) in
            let srgb = color.srgb
            return [srgb.red, srgb.green, srgb.blue].map { String(format: "%02x", Int(($0 * 255).rounded())) }.joined()
        }
        // Wire colors map onto STAMP_PALETTE editorial entries (e.g. green -> forest, blue -> cobalt).
        #expect(artworkPalette[.green] == stampPalette[.forest])
        #expect(artworkPalette[.blue] == stampPalette[.cobalt])
        #expect(artworkPalette[.red] == stampPalette[.crimson])
        #expect(artworkPalette[.green]!.ui == OklchColor(l: 0.445, c: 0.1081, h: 156))
        // Zero tint preserves the base lightness/hue and fits sRGB.
        let neutralRed = artworkPalette[.red]!.base(tint: StampTint(hue: 0, lightness: 0))
        #expect(abs(neutralRed.l - artworkPalette[.red]!.base.l) < 1e-9)
        #expect(neutralRed.isInSrgbGamut)
        // Extreme server tints expand by ±0.14 L / ±28.8° H and stay inside sRGB.
        let lightWarm = artworkPalette[.yellow]!.base(tint: StampTint(hue: 18, lightness: 0.05))
        let darkCool = artworkPalette[.yellow]!.base(tint: StampTint(hue: -18, lightness: -0.05))
        #expect(lightWarm.l > artworkPalette[.yellow]!.base.l)
        #expect(darkCool.l < artworkPalette[.yellow]!.base.l)
        #expect(lightWarm.isInSrgbGamut && darkCool.isInSrgbGamut)
        #expect(hex(OklchColor(l: 1.2, c: 0, h: 0)) == "ffffff")
    }

    @Test func latticeStaggersOddRowsAndCyclesStampsByThree() {
        let layout = testStampArtwork.layout
        let scale = layout.scale(tallest: 100)
        #expect(scale == 25)
        #expect(layout.scale() == 88.0 / 4.0)
        let items = layout.tile(width: 300, height: 300, scale: scale)
        #expect(!items.isEmpty)
        // Row 0, column 0 holds stamp 0 near (25, 25) with deterministic jitter wrapped mod 8.
        let jitter00 = stampCellJitter(row: 0, column: 0, count: 8)
        let jitter80 = stampCellJitter(row: 8, column: 0, count: 8)
        #expect(jitter00 == jitter80)
        #expect(abs(jitter00.dx) <= 0.04 && abs(jitter00.dy) <= 0.04 && abs(jitter00.rot) <= 4.5)
        let origin = items.first { $0.stamp == 0 && abs($0.x - (25 + jitter00.dx * 150)) < 0.01 && abs($0.y - (25 + jitter00.dy * 150)) < 0.01 }
        #expect(origin != nil)
        // Row 1, column 1 holds stamp 4 and is shifted right by 0.29 of cellWidth.
        let jitter11 = stampCellJitter(row: 1, column: 1, count: 8)
        let expectedX = (6.0 + 6.0 * stampRowStagger + 3.0 + jitter11.dx * 6.0 - 2.0) * scale
        let expectedY = (6.0 + 3.0 + jitter11.dy * 6.0 - 2.0) * scale
        #expect(items.contains { $0.stamp == 4 && abs($0.x - expectedX) < 0.01 && abs($0.y - expectedY) < 0.01 && $0.rotation == jitter11.rot })
    }

    @Test func diagonalTileRepeatsEachStampWithCombinedRotation() {
        var layout = testStampArtwork.layout
        layout.tile = StampDiagonalTile(
            width: 12,
            height: 12,
            angle: 16,
            placements: (0..<8).map { i in
                StampTilePlacement(stamp: i, x: Double((i % 4) * 3 + 1), y: Double((i / 4) * 6 + 3), rotation: -12)
            }
        )
        let items = layout.tile(width: 300, height: 300, scale: layout.scale(tallest: 88))
        #expect(!items.isEmpty)
        #expect(items.allSatisfy { abs($0.rotation - 4) < 1e-9 })
        #expect(Set(items.map(\.stamp)).count == 8)
    }
}
