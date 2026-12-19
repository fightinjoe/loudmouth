import Foundation

// Mutations ported from `web/app/src/js/db.ts`. Each validates fully and works on a private copy of the graph
// (`LibraryTransaction`), so a thrown error never leaves a partial change set.

extension LibraryGraph {
    /// `initializeLibrary`: persisted pending illustrations become failed, since their requests ended with the
    /// previous session. Startup never regenerates art.
    public func failPendingIllustrations() -> LibraryChangeSet {
        var transaction = LibraryTransaction(self)
        for var deck in decksById.values {
            guard let illustration = deck.illustration, illustration.isPending else { continue }
            deck.illustration = illustration.failed()
            transaction.put(deck)
        }
        return transaction.changes()
    }

    /// `setDeckIllustration`: updates only an existing deck whose illustration has the same request ID and
    /// request content (watercolor prompt, or stamp colour and subjects), and never replaces ready art with
    /// pending/failed state. `nil` means stale or forbidden (web returns false). Throws when `next` itself is
    /// invalid.
    public func setDeckIllustration(deckId: String, requestId: String, next: DeckIllustration) throws -> LibraryChangeSet? {
        let illustration = try validateDeckIllustration(next, path: "illustration")
        guard sameText(illustration.requestId, requestId), var deck = decksById[deckId],
              let current = deck.illustration, sameText(current.requestId, requestId),
              sameRequest(current, illustration) else { return nil }
        if current.isReady, !illustration.isReady { return nil }
        deck.illustration = illustration
        var transaction = LibraryTransaction(self)
        transaction.put(deck)
        return transaction.changes()
    }

    /// Validates the whole draft (unselected topics too), then saves the selected topics in ascending original
    /// order: groups with exchange/family metadata, cards resolved by identity, unstarred memberships,
    /// occurrences, Word placements and Word provenance. Things to say whose exact English already appears in
    /// an earlier retained topic are not placed; every Word placement is kept.
    public func commitPhrasebook(
        _ input: CommitPhrasebookInput, now: Date, makeID: () -> String
    ) throws -> (deck: Deck, changes: LibraryChangeSet) {
        let name = try requiredString(input.name, path: "input.name", maximum: 500)
        let generation = try input.generation.map { try validateGeneration($0, path: "input.generation") }
        let illustration = try input.illustration.map { try validateDeckIllustration($0, path: "input.illustration") }
        guard (1...phrasebookMaxTopics).contains(input.groups.count) else {
            throw LibraryError.invalidInput(path: "input.groups", message: "must contain 1–\(phrasebookMaxTopics) topics")
        }
        let groups = try input.groups.enumerated().map { index, group in
            try validateDraftGroup(group, path: "input.groups[\(index)]", lang: input.lang)
        }
        var ids = Set<String>()
        for group in groups {
            let groupIds = [group.id] + group.thingsToSay.map(\.id)
                + group.likelyExchanges.flatMap { exchange in
                    [exchange.id] + exchange.lines.flatMap { $0.responses.map(\.id) }
                }
                + group.words.map(\.id) + group.exampleConversation.map(\.id)
            for id in groupIds where !ids.insert(id).inserted {
                throw LibraryError.invalidInput(path: "input.groups ids", message: "must be unique")
            }
        }
        guard !input.selectedIndexes.isEmpty else {
            throw LibraryError.invalidInput(path: "input.selectedIndexes", message: "must be a nonempty array")
        }
        for (position, index) in input.selectedIndexes.enumerated() {
            let path = "input.selectedIndexes[\(position)]"
            guard index >= 0 else { throw LibraryError.invalidInput(path: path, message: "must be a nonnegative integer") }
            guard index < groups.count else { throw LibraryError.invalidInput(path: path, message: "is outside input.groups") }
        }
        guard Set(input.selectedIndexes).count == input.selectedIndexes.count else {
            throw LibraryError.invalidInput(path: "input.selectedIndexes", message: "must not contain duplicates")
        }

        var draftRefs: [String: DraftRef] = [:]
        var earlierThings = Set<ExactText>()
        let prepared = input.selectedIndexes.sorted().map { index -> PreparedGroup in
            let draft = groups[index]
            let things = draft.thingsToSay.filter { phrase in
                guard earlierThings.contains(ExactText(phrase.card.translation)) else { return true }
                draftRefs[phrase.id] = .removed
                return false
            }
            // Only earlier retained topics suppress placement; within-topic repetition stays.
            for phrase in things { earlierThings.insert(ExactText(phrase.card.translation)) }
            let exchanges = draft.likelyExchanges.enumerated().map { position, exchange in
                GroupExchange(id: makeID(), title: exchange.title, position: position)
            }
            let groupId = makeID()
            let wordFamilies = draft.words.enumerated().map { position, family in
                TitledPosition(id: makeID(), title: family.title, position: position)
            }
            var phrases = things.enumerated().map { position, phrase in
                PreparedPhrase(draftId: phrase.id, card: phrase.card, occurrenceId: makeID(), section: .thingsToSay, position: position)
            }
            for (exchangeIndex, exchange) in draft.likelyExchanges.enumerated() {
                for (turnIndex, line) in exchange.lines.enumerated() {
                    for (position, phrase) in line.responses.enumerated() {
                        phrases.append(PreparedPhrase(
                            draftId: phrase.id, card: phrase.card, occurrenceId: makeID(), section: .likelyExchanges,
                            position: position, speaker: line.speaker, exchangeId: exchanges[exchangeIndex].id, turnIndex: turnIndex
                        ))
                    }
                }
            }
            for (position, line) in draft.exampleConversation.enumerated() {
                phrases.append(PreparedPhrase(
                    draftId: line.id, card: line.card, occurrenceId: makeID(), section: .exampleConversation,
                    position: position, speaker: line.speaker
                ))
            }
            return PreparedGroup(draft: draft, groupId: groupId, exchanges: exchanges, wordFamilies: wordFamilies, phrases: phrases)
        }
        let deck = Deck(
            id: makeID(), name: name, lang: input.lang, createdAt: now, mode: .study, order: .standard,
            readingDisplay: input.readingDisplay ?? .reading, generation: generation, illustration: illustration
        )

        var transaction = LibraryTransaction(self)
        transaction.put(deck)
        var phraseMemberships = Set<String>()
        for (groupPosition, group) in prepared.enumerated() {
            transaction.put(GroupRecord(
                id: group.groupId, deckId: deck.id, title: group.draft.title, position: groupPosition,
                exchanges: group.exchanges, wordFamilies: group.wordFamilies
            ))
            for phrase in group.phrases {
                let card = try transaction.resolveCard(phrase.card, now: now, makeID: makeID)
                if phraseMemberships.insert(card.id).inserted {
                    transaction.ensureMembership(deckId: deck.id, cardId: card.id, position: phraseMemberships.count - 1, now: now)
                }
                transaction.put(Occurrence(
                    id: phrase.occurrenceId, deckId: deck.id, groupId: group.groupId, section: phrase.section,
                    cardId: card.id, position: phrase.position, translation: phrase.card.translation,
                    speaker: phrase.speaker, exchangeId: phrase.exchangeId, turnIndex: phrase.turnIndex
                ))
                draftRefs[phrase.draftId] = .resolved(occurrenceId: phrase.occurrenceId, cardId: card.id)
            }
        }
        var wordMemberships = Set<String>()
        for group in prepared {
            for (familyIndex, family) in group.draft.words.enumerated() {
                for (position, word) in family.items.enumerated() {
                    let card = try transaction.resolveCard(word.card, now: now, makeID: makeID)
                    if wordMemberships.insert(card.id).inserted {
                        transaction.ensureMembership(deckId: deck.id, cardId: card.id, position: wordMemberships.count - 1, now: now)
                    }
                    transaction.put(TopicWordPlacement(
                        id: makeID(), deckId: deck.id, groupId: group.groupId,
                        familyId: group.wordFamilies[familyIndex].id, cardId: card.id, position: position
                    ))
                    for source in word.sources ?? [] {
                        transaction.addProvenance(
                            cardId: card.id, deckId: deck.id, source: try remapDraftEvidence(source, refs: draftRefs),
                            now: now, makeID: makeID
                        )
                    }
                }
            }
        }
        return (deck, transaction.changes())
    }

    /// `toggleCardStar`: validates the deck, resolves or inserts the target by identity, records new Word
    /// evidence, ensures membership (and a group-less occurrence for a Phrase without one), then toggles the star.
    public func toggleStar(
        deckId: String, target: StarTarget, now: Date, makeID: () -> String
    ) throws -> (cardId: String, starredAt: Date?, changes: LibraryChangeSet) {
        var candidate: Candidate?
        var requestedCardId = ""
        switch target {
        case let .cardId(id):
            requestedCardId = try requiredString(id, path: "target.cardId")
        case let .candidate(value):
            candidate = try schemaChecked("target") { try validateCandidate(JSONValue(encoding: value), path: "target") }
        }
        guard let deck = decksById[deckId] else { throw LibraryError.deckNotFound(deckId) }
        if let candidate, candidate.card.lang != deck.lang {
            throw LibraryError.languageMismatch("target.card.lang must equal deck lang")
        }
        var transaction = LibraryTransaction(self)
        let record: CardRecord
        if let candidate {
            record = try transaction.resolveCard(candidate.card, now: now, makeID: makeID)
        } else {
            guard let existing = cardsById[requestedCardId] else { throw LibraryError.cardNotFound(requestedCardId) }
            record = existing
        }
        guard record.lang == deck.lang else { throw LibraryError.languageMismatch("Card language must equal deck language.") }
        let position = transaction.graph.nextMembershipPosition(deckId: deckId, type: record.type)
        let membership = transaction.ensureMembership(deckId: deckId, cardId: record.id, position: position, now: now)
        if let candidate, candidate.card.type == .word {
            for source in candidate.sources ?? [] {
                transaction.addProvenance(cardId: record.id, deckId: deckId, source: source, now: now, makeID: makeID)
            }
        }
        if record.content.type == .phrase,
           !transaction.graph.occurrencesById.values.contains(where: { $0.deckId == deckId && $0.cardId == record.id }) {
            for var row in transaction.graph.occurrencesById.values where row.deckId == deckId && row.groupId == nil {
                row.position += 1
                transaction.put(row)
            }
            transaction.put(Occurrence(
                id: makeID(), deckId: deckId, cardId: record.id, position: 0,
                translation: candidate?.card.translation ?? record.content.translation
            ))
        }
        var updated = membership
        updated.starredAt = membership.starredAt == nil ? now : nil
        transaction.put(updated)
        return (record.id, updated.starredAt, transaction.changes())
    }

    /// `toggleExchangeStar`: toggles the star on a single exchange in a topic.
    public func toggleExchangeStar(
        deckId: String, groupId: String, exchangeId: String, now: Date
    ) throws -> (groupId: String, exchangeId: String, starredAt: Date?, changes: LibraryChangeSet) {
        _ = try requiredString(deckId, path: "deckId")
        _ = try requiredString(groupId, path: "groupId")
        _ = try requiredString(exchangeId, path: "exchangeId")
        guard decksById[deckId] != nil else { throw LibraryError.deckNotFound(deckId) }
        guard var group = groupsById[groupId], group.deckId == deckId else {
            throw LibraryError.groupNotFound(groupId: groupId, deckId: deckId)
        }
        guard let index = group.exchanges.firstIndex(where: { $0.id == exchangeId }) else {
            throw LibraryError.exchangeNotFound(exchangeId: exchangeId, groupId: groupId)
        }
        let starredAt: Date? = group.exchanges[index].starredAt == nil ? now : nil
        group.exchanges[index].starredAt = starredAt
        var transaction = LibraryTransaction(self)
        transaction.put(group)
        return (groupId, exchangeId, starredAt, transaction.changes())
    }

    /// `toggleConversationStar`: toggles the star on a topic's example conversation.
    public func toggleConversationStar(
        deckId: String, groupId: String, now: Date
    ) throws -> (groupId: String, starredAt: Date?, changes: LibraryChangeSet) {
        _ = try requiredString(deckId, path: "deckId")
        _ = try requiredString(groupId, path: "groupId")
        guard decksById[deckId] != nil else { throw LibraryError.deckNotFound(deckId) }
        guard var group = groupsById[groupId], group.deckId == deckId else {
            throw LibraryError.groupNotFound(groupId: groupId, deckId: deckId)
        }
        let starredAt: Date? = group.conversationStarredAt == nil ? now : nil
        group.conversationStarredAt = starredAt
        var transaction = LibraryTransaction(self)
        transaction.put(group)
        return (groupId, starredAt, transaction.changes())
    }

    /// `updateDeckEntryOrder`: `entryKeys` is every current entry key in the new order. Entries may move only
    /// within their topic section, exchange turn, word family or unplaced collection.
    public func reorderEntries(deckId: String, entryKeys: [String]) throws -> LibraryChangeSet {
        guard Set(entryKeys).count == entryKeys.count else { throw LibraryError.duplicateEntryKeys }
        guard decksById[deckId] != nil else { throw LibraryError.deckNotFound(deckId) }
        let entries = entries(deckId: deckId)
        let entryByKey = Dictionary(entries.map { ($0.key, $0) }, uniquingKeysWith: { first, _ in first })
        guard entryKeys.count == entries.count, entryKeys.allSatisfy({ entryByKey[$0] != nil }) else {
            throw LibraryError.incompleteEntryKeys
        }
        let ordered = entryKeys.map { entryByKey[$0]! }
        guard zip(ordered, entries).allSatisfy({ EntryBucket($0) == EntryBucket($1) }) else {
            throw LibraryError.crossSectionReorder
        }
        var transaction = LibraryTransaction(self)
        var bucketPositions: [EntryBucket: Int] = [:]
        var membershipPositions: [CardType: Int] = [:]
        var seenMemberships = Set<String>()
        for entry in ordered {
            let bucket = EntryBucket(entry)
            let position = bucketPositions[bucket] ?? 0
            if let occurrence = entry.occurrence, var row = transaction.graph.occurrencesById[occurrence.id] {
                row.position = position
                transaction.put(row)
            } else if let placement = entry.wordPlacement, var row = transaction.graph.topicWordsById[placement.id] {
                row.position = position
                transaction.put(row)
            }
            bucketPositions[bucket] = position + 1
            if entry.membership != nil, seenMemberships.insert(entry.cardId).inserted,
               var membership = transaction.graph.membershipsByKey[MembershipKey(deckId: deckId, cardId: entry.cardId)] {
                membership.position = membershipPositions[entry.card.type, default: 0]
                membershipPositions[entry.card.type] = membership.position + 1
                transaction.put(membership)
            }
        }
        transaction.normalizeDeckPositions(deckId: deckId)
        return transaction.changes()
    }

    /// `updateDeckName`/`Mode`/`Order`/`ReadingDisplay`/`AccessTime`.
    public func updateDeck(id: String, _ update: DeckUpdate) throws -> LibraryChangeSet {
        guard var deck = decksById[id] else { throw LibraryError.deckNotFound(id) }
        switch update {
        case let .name(name): deck.name = try requiredString(name, path: "name", maximum: 500)
        case let .mode(mode): deck.mode = mode
        case let .order(order): deck.order = order
        case let .readingDisplay(readingDisplay): deck.readingDisplay = readingDisplay
        case let .accessedAt(date): deck.lastAccessedAt = date
        }
        var transaction = LibraryTransaction(self)
        transaction.put(deck)
        return transaction.changes()
    }

    /// `deleteDeck`: removes the deck with its groups, memberships, occurrences and Word placements; reusable
    /// cards and historical provenance remain, including orphans.
    public func deleteDeck(id: String) -> LibraryChangeSet {
        var changes = LibraryChangeSet()
        changes.deletedGroupIds = Set(groupsById.values.filter { $0.deckId == id }.map(\.id))
        changes.deletedMemberships = Set(membershipsByKey.keys.filter { $0.deckId == id })
        changes.deletedOccurrenceIds = Set(occurrencesById.values.filter { $0.deckId == id }.map(\.id))
        changes.deletedTopicWordIds = Set(topicWordsById.values.filter { $0.deckId == id }.map(\.id))
        if decksById[id] != nil { changes.deletedDeckIds = [id] }
        return changes
    }

    func nextMembershipPosition(deckId: String, type: CardType) -> Int {
        membershipsByKey.values
            .filter { $0.deckId == deckId && cardsById[$0.cardId]?.type == type }
            .reduce(0) { max($0, $1.position + 1) }
    }
}

// MARK: - Commit preparation

private struct PreparedPhrase {
    var draftId: String
    var card: Card
    var occurrenceId: String
    var section: OccurrenceSection
    var position: Int
    var speaker: Speaker?
    var exchangeId: String?
    var turnIndex: Int?
}

private struct PreparedGroup {
    var draft: PhrasebookGroup
    var groupId: String
    var exchanges: [GroupExchange]
    var wordFamilies: [TitledPosition]
    var phrases: [PreparedPhrase]
}

private enum DraftRef {
    /// A Things to say phrase suppressed as an earlier topic's duplicate.
    case removed
    case resolved(occurrenceId: String, cardId: String)
}

private func remapDraftEvidence(_ source: Evidence, refs: [String: DraftRef]) throws -> Evidence {
    guard let draftOccurrenceId = source.ref?.occurrenceId else { return source }
    switch refs[draftOccurrenceId] {
    case .removed:
        // A removed thing to say keeps its historical snapshot, not a misleading live reference.
        return Evidence(snapshot: source.snapshot, span: source.span)
    case let .resolved(occurrenceId, cardId):
        return Evidence(snapshot: source.snapshot, ref: SourceRef(cardId: cardId, occurrenceId: occurrenceId), span: source.span)
    case nil:
        throw LibraryError.unselectedDraftReference(draftOccurrenceId)
    }
}

/// Reorder bucket: a Phrase's topic section/exchange turn, a Word's family, else the card type.
private enum EntryBucket: Hashable {
    case phrase(groupId: String?, section: OccurrenceSection?, exchangeId: String?, turnIndex: Int?)
    case word(familyId: String)
    case unplaced(CardType)

    init(_ entry: LibraryEntry) {
        if let row = entry.occurrence {
            self = .phrase(groupId: row.groupId, section: row.section, exchangeId: row.exchangeId, turnIndex: row.turnIndex)
        } else if let placement = entry.wordPlacement {
            self = .word(familyId: placement.familyId)
        } else {
            self = .unplaced(entry.card.type)
        }
    }
}

// MARK: - Validation

/// A nonblank string of at most `maximum` UTF-16 code units, returned unchanged (web `requiredString`).
private func requiredString(_ value: String, path: String, maximum: Int = maxContentString) throws -> String {
    guard !jsTrim(value).isEmpty else { throw LibraryError.invalidInput(path: path, message: "must be a nonblank string") }
    guard value.utf16.count <= maximum else {
        throw LibraryError.invalidInput(path: path, message: "must be at most \(maximum) UTF-16 code units")
    }
    return value
}

/// Runs a Schema validator, reporting its failure as `LibraryError.invalidInput`.
private func schemaChecked<T>(_ path: String, _ body: () throws -> T) throws -> T {
    do {
        return try body()
    } catch let error as SchemaError {
        throw LibraryError.invalidInput(path: error.path, message: error.message)
    } catch let error as LibraryError {
        throw error
    } catch {
        throw LibraryError.invalidInput(path: path, message: String(describing: error))
    }
}

private func validateDeckIllustration(_ illustration: DeckIllustration, path: String) throws -> DeckIllustration {
    switch illustration {
    case let .watercolor(art):
        let requestId = try requiredString(art.requestId, path: "\(path).requestId")
        let prompt = try requiredString(art.prompt, path: "\(path).prompt")
        guard sameText(prompt, jsTrim(prompt)) else {
            throw LibraryError.invalidInput(path: "\(path).prompt", message: "must be trimmed")
        }
        var state = art.state
        if case let .ready(image) = art.state {
            state = .ready(try schemaChecked("\(path).image") {
                try validatePhrasebookImage(JSONValue(encoding: image), path: "\(path).image")
            })
        }
        return .watercolor(WatercolorIllustration(requestId: requestId, prompt: prompt, state: state))
    case let .stamps(art):
        let requestId = try requiredString(art.requestId, path: "\(path).requestId")
        let stamps = try schemaChecked("\(path).stamps") {
            try validateStampSubjects(JSONValue(encoding: art.stamps), path: "\(path).stamps")
        }
        var state = art.state
        if case let .ready(artwork) = art.state {
            state = .ready(try schemaChecked("\(path).artwork") {
                try validateStampArtwork(JSONValue(encoding: artwork), path: "\(path).artwork")
            })
        }
        return .stamps(StampIllustration(requestId: requestId, color: art.color, stamps: stamps, state: state))
    }
}

/// The same request content by exact code units: the watercolor prompt, or the stamp colour and subjects.
private func sameRequest(_ left: DeckIllustration, _ right: DeckIllustration) -> Bool {
    switch (left, right) {
    case let (.watercolor(a), .watercolor(b)):
        return sameText(a.prompt, b.prompt)
    case let (.stamps(a), .stamps(b)):
        return a.color == b.color && a.stamps.count == b.stamps.count && zip(a.stamps, b.stamps).allSatisfy { x, y in
            sameText(x.subject, y.subject) && x.size == y.size && sameText(x.accent, y.accent)
        }
    default:
        return false
    }
}

private func validateGeneration(_ generation: Generation, path: String) throws -> Generation {
    let seed = try requiredString(generation.seed, path: "\(path).seed", maximum: 200)
    guard generation.answers.count <= 5 else {
        throw LibraryError.invalidInput(path: "\(path).answers", message: "must contain at most 5 answers")
    }
    for (label, answer) in generation.answers {
        _ = try requiredString(label, path: "\(path).answers label", maximum: 200)
        _ = try requiredString(answer, path: "\(path).answers.\(label)", maximum: 500)
    }
    return Generation(seed: seed, ability: generation.ability, answers: generation.answers)
}

private func validateDraftGroup(_ group: PhrasebookGroup, path: String, lang: Lang) throws -> PhrasebookGroup {
    let validated = try schemaChecked(path) { try validatePhrasebookGroup(JSONValue(encoding: group), path: path) }
    let phrases = validated.thingsToSay.map(\.card)
        + validated.likelyExchanges.flatMap { $0.lines.flatMap { $0.responses.map(\.card) } }
        + validated.exampleConversation.map(\.card)
    let words = validated.words.flatMap { $0.items.map(\.card) }
    guard (phrases + words).allSatisfy({ $0.lang == lang }) else {
        throw LibraryError.invalidInput(path: path, message: "card languages must equal phrasebook lang")
    }
    return validated
}

// MARK: - Transaction

/// A private working copy of the graph that records which keys each write touched, so the resulting change set
/// holds exactly the rows that differ from the original graph.
struct LibraryTransaction {
    private let original: LibraryGraph
    private(set) var graph: LibraryGraph
    private var touchedDecks = Set<String>()
    private var touchedCards = Set<String>()
    private var touchedGroups = Set<String>()
    private var touchedMemberships = Set<MembershipKey>()
    private var touchedOccurrences = Set<String>()
    private var touchedTopicWords = Set<String>()
    private var touchedProvenance = Set<String>()

    init(_ graph: LibraryGraph) {
        original = graph
        self.graph = graph
    }

    mutating func put(_ deck: Deck) {
        graph.decksById[deck.id] = deck
        touchedDecks.insert(deck.id)
    }

    mutating func put(_ card: CardRecord) {
        graph.setCard(card)
        touchedCards.insert(card.id)
    }

    mutating func put(_ group: GroupRecord) {
        graph.groupsById[group.id] = group
        touchedGroups.insert(group.id)
    }

    mutating func put(_ membership: Membership) {
        graph.membershipsByKey[membership.key] = membership
        touchedMemberships.insert(membership.key)
    }

    mutating func put(_ occurrence: Occurrence) {
        graph.occurrencesById[occurrence.id] = occurrence
        touchedOccurrences.insert(occurrence.id)
    }

    mutating func put(_ placement: TopicWordPlacement) {
        graph.topicWordsById[placement.id] = placement
        touchedTopicWords.insert(placement.id)
    }

    mutating func put(_ provenance: Provenance) {
        graph.provenanceById[provenance.id] = provenance
        touchedProvenance.insert(provenance.id)
    }

    /// Returns the stored card with the same identity (never overwriting its content), else inserts `content`.
    mutating func resolveCard(_ content: Card, now: Date, makeID: () -> String) throws -> CardRecord {
        let identityKey = cardIdentity(content)
        if let existing = graph.card(identityKey: identityKey) {
            guard existing.lang == existing.content.lang, existing.type == existing.content.type,
                  ExactText(cardIdentity(existing.content)) == ExactText(existing.identityKey) else {
                throw LibraryError.corruptCard(existing.id)
            }
            return existing
        }
        let record = CardRecord(id: makeID(), identityKey: identityKey, lang: content.lang, type: content.type, createdAt: now, content: content)
        put(record)
        return record
    }

    @discardableResult
    mutating func ensureMembership(deckId: String, cardId: String, position: Int, now: Date) -> Membership {
        if let existing = graph.membershipsByKey[MembershipKey(deckId: deckId, cardId: cardId)] { return existing }
        let membership = Membership(deckId: deckId, cardId: cardId, createdAt: now, position: position, starredAt: nil)
        put(membership)
        return membership
    }

    /// Adds evidence unless the same card/deck/source identity is already recorded.
    mutating func addProvenance(cardId: String, deckId: String, source: Evidence, now: Date, makeID: () -> String) {
        let sourceKey = ExactText(evidenceIdentity(source))
        guard !graph.provenanceById.values.contains(where: {
            $0.cardId == cardId && $0.deckId == deckId && ExactText($0.sourceKey) == sourceKey
        }) else { return }
        put(Provenance(id: makeID(), cardId: cardId, deckId: deckId, sourceKey: evidenceIdentity(source), source: source, createdAt: now))
    }

    /// Renumbers every occurrence bucket, word family and per-type membership sequence of a deck from zero,
    /// keeping the current position order (ties by primary key).
    mutating func normalizeDeckPositions(deckId: String) {
        var occurrencePositions: [OccurrenceBucket: Int] = [:]
        for var row in graph.occurrencesById.values.filter({ $0.deckId == deckId })
            .sorted(by: { ($0.position, $0.id) < ($1.position, $1.id) }) {
            let bucket = OccurrenceBucket(groupId: row.groupId, section: row.section, exchangeId: row.exchangeId, turnIndex: row.turnIndex)
            row.position = occurrencePositions[bucket, default: 0]
            occurrencePositions[bucket] = row.position + 1
            put(row)
        }
        var wordPositions: [String: Int] = [:]
        for var row in graph.topicWordsById.values.filter({ $0.deckId == deckId })
            .sorted(by: { ($0.position, $0.id) < ($1.position, $1.id) }) {
            row.position = wordPositions[row.familyId, default: 0]
            wordPositions[row.familyId] = row.position + 1
            put(row)
        }
        var membershipPositions: [CardType: Int] = [:]
        for var row in graph.membershipsByKey.values.filter({ $0.deckId == deckId })
            .sorted(by: { ($0.position, $0.cardId) < ($1.position, $1.cardId) }) {
            guard let type = graph.cardsById[row.cardId]?.type else { continue }
            row.position = membershipPositions[type, default: 0]
            membershipPositions[type] = row.position + 1
            put(row)
        }
    }

    func changes() -> LibraryChangeSet {
        var changes = LibraryChangeSet()
        Self.diff(touchedDecks, original.decksById, graph.decksById, &changes.decks, &changes.deletedDeckIds, by: <)
        Self.diff(touchedCards, original.cardsById, graph.cardsById, &changes.cards, &changes.deletedCardIds, by: <)
        Self.diff(touchedGroups, original.groupsById, graph.groupsById, &changes.groups, &changes.deletedGroupIds, by: <)
        Self.diff(touchedMemberships, original.membershipsByKey, graph.membershipsByKey,
                  &changes.memberships, &changes.deletedMemberships, by: { ($0.deckId, $0.cardId) < ($1.deckId, $1.cardId) })
        Self.diff(touchedOccurrences, original.occurrencesById, graph.occurrencesById,
                  &changes.occurrences, &changes.deletedOccurrenceIds, by: <)
        Self.diff(touchedTopicWords, original.topicWordsById, graph.topicWordsById,
                  &changes.topicWords, &changes.deletedTopicWordIds, by: <)
        Self.diff(touchedProvenance, original.provenanceById, graph.provenanceById,
                  &changes.provenance, &changes.deletedProvenanceIds, by: <)
        return changes
    }

    private static func diff<Key: Hashable, Value: Equatable>(
        _ keys: Set<Key>, _ before: [Key: Value], _ after: [Key: Value],
        _ upserts: inout [Value], _ deletes: inout Set<Key>, by areInIncreasingOrder: (Key, Key) -> Bool
    ) {
        for key in keys.sorted(by: areInIncreasingOrder) {
            if let value = after[key] {
                if before[key] != value { upserts.append(value) }
            } else if before[key] != nil {
                deletes.insert(key)
            }
        }
    }
}

private struct OccurrenceBucket: Hashable {
    var groupId: String?
    var section: OccurrenceSection?
    var exchangeId: String?
    var turnIndex: Int?
}
