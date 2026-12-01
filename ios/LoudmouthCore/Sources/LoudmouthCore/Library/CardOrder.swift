/// Applies a deck's display order: unchanged, reversed, or a Fisher–Yates shuffle (web `applyCardOrder`).
public func applyCardOrder<T>(_ entries: [T], order: DeckOrder, using generator: inout some RandomNumberGenerator) -> [T] {
    var ordered = entries
    switch order {
    case .standard:
        break
    case .reverse:
        ordered.reverse()
    case .random:
        guard ordered.count > 1 else { break }
        for index in stride(from: ordered.count - 1, to: 0, by: -1) {
            ordered.swapAt(index, Int.random(in: 0...index, using: &generator))
        }
    }
    return ordered
}

public func applyCardOrder<T>(_ entries: [T], order: DeckOrder) -> [T] {
    var generator = SystemRandomNumberGenerator()
    return applyCardOrder(entries, order: order, using: &generator)
}
