import CryptoKit
import Foundation
import LoudmouthCore

/// Persistent device-local LRU cache for validated phrase breakdowns (port of
/// `web/app/src/js/breakdown-cache.ts`), keyed by the versioned canonical JSON of the exact request
/// (`breakdownCacheKey`). Only analysis content is cached; card IDs and stars are always resolved from the
/// library. Keeps 50 recent entries in memory and up to 500 entries on disk in `Caches/`.
@MainActor final class BreakdownCache {
    static let shared = BreakdownCache()

    private static let recentLimit = 50
    private static let diskLimit = 500

    private struct MemoryEntry {
        let key: Data
        let deckId: String?
        let response: BreakdownResponse
    }

    private struct IndexEntry: Codable {
        let deckId: String?
        var usedAt: Date
    }

    private struct DiskEnvelope: Codable {
        let key: Data
        let deckId: String?
        let rawJSON: Data
    }

    private var recent: [MemoryEntry] = []
    private var diskIndex: [String: IndexEntry] = [:]
    private var indexLoaded = false

    private let directoryURL: URL? = {
        FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)
            .first?
            .appending(path: "loudmouth-topic-v4-breakdown-cache", directoryHint: .isDirectory)
    }()

    private init() {}

    func response(for request: BreakdownRequest, key: Data) -> BreakdownResponse? {
        if let index = recent.firstIndex(where: { $0.key == key }) {
            let entry = recent.remove(at: index)
            recent.append(entry)
            touchDiskEntry(hash: hashKey(key))
            return entry.response
        }
        loadIndexIfNeeded()
        let hash = hashKey(key)
        guard let entryMeta = diskIndex[hash], let fileURL = entryFileURL(hash: hash) else { return nil }
        guard let data = try? Data(contentsOf: fileURL),
              let envelope = try? JSONDecoder().decode(DiskEnvelope.self, from: data),
              envelope.key == key,
              let json = try? JSONValue.parse(envelope.rawJSON),
              let validated = try? validateBreakdownResponse(json, request: request) else {
            removeDiskEntry(hash: hash)
            return nil
        }
        diskIndex[hash] = IndexEntry(deckId: entryMeta.deckId, usedAt: Date())
        saveIndex()
        rememberInMemory(MemoryEntry(key: key, deckId: envelope.deckId, response: validated))
        return validated
    }

    func store(_ response: BreakdownResponse, rawJSON: Data, for key: Data, deckId: String?) {
        rememberInMemory(MemoryEntry(key: key, deckId: deckId, response: response))
        loadIndexIfNeeded()
        guard let dir = directoryURL else { return }
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let hash = hashKey(key)
        let envelope = DiskEnvelope(key: key, deckId: deckId, rawJSON: rawJSON)
        guard let encoded = try? JSONEncoder().encode(envelope),
              let fileURL = entryFileURL(hash: hash) else { return }
        do {
            try encoded.write(to: fileURL, options: .atomic)
            diskIndex[hash] = IndexEntry(deckId: deckId, usedAt: Date())
            evictIfNeeded()
            saveIndex()
        } catch {
            // Best-effort cache; failures never surface or interrupt reading.
        }
    }

    func deleteDeck(_ deckId: String) {
        recent.removeAll { $0.deckId == deckId }
        loadIndexIfNeeded()
        let toRemove = diskIndex.filter { $0.value.deckId == deckId }.map(\.key)
        guard !toRemove.isEmpty else { return }
        for hash in toRemove {
            diskIndex.removeValue(forKey: hash)
            if let fileURL = entryFileURL(hash: hash) {
                try? FileManager.default.removeItem(at: fileURL)
            }
        }
        saveIndex()
    }

    private func rememberInMemory(_ entry: MemoryEntry) {
        recent.removeAll { $0.key == entry.key }
        recent.append(entry)
        if recent.count > Self.recentLimit {
            recent.removeFirst(recent.count - Self.recentLimit)
        }
    }

    private func hashKey(_ key: Data) -> String {
        SHA256.hash(data: key).map { String(format: "%02x", $0) }.joined()
    }

    private func indexFileURL() -> URL? {
        directoryURL?.appending(path: "index.json")
    }

    private func entryFileURL(hash: String) -> URL? {
        directoryURL?.appending(path: "\(hash).json")
    }

    private func loadIndexIfNeeded() {
        guard !indexLoaded else { return }
        indexLoaded = true
        guard let url = indexFileURL(),
              let data = try? Data(contentsOf: url),
              let loaded = try? JSONDecoder().decode([String: IndexEntry].self, from: data) else { return }
        diskIndex = loaded
    }

    private func saveIndex() {
        guard let dir = directoryURL, let url = indexFileURL() else { return }
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        if let data = try? JSONEncoder().encode(diskIndex) {
            try? data.write(to: url, options: .atomic)
        }
    }

    private func touchDiskEntry(hash: String) {
        loadIndexIfNeeded()
        guard let existing = diskIndex[hash] else { return }
        diskIndex[hash] = IndexEntry(deckId: existing.deckId, usedAt: Date())
        saveIndex()
    }

    private func removeDiskEntry(hash: String) {
        diskIndex.removeValue(forKey: hash)
        if let fileURL = entryFileURL(hash: hash) {
            try? FileManager.default.removeItem(at: fileURL)
        }
        saveIndex()
    }

    private func evictIfNeeded() {
        guard diskIndex.count > Self.diskLimit else { return }
        let sorted = diskIndex.sorted { $0.value.usedAt < $1.value.usedAt }
        let overflow = diskIndex.count - Self.diskLimit
        for (hash, _) in sorted.prefix(overflow) {
            diskIndex.removeValue(forKey: hash)
            if let fileURL = entryFileURL(hash: hash) {
                try? FileManager.default.removeItem(at: fileURL)
            }
        }
    }
}
