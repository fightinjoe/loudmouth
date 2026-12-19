import Foundation

// Scroll motion shared by the library home screen and the phrasebook page
// (port of `web/app/src/js/header-motion.ts`).
//
// The lead artwork moves at half the scroll speed, the speech bubble fades out before the slim
// title bar fades in (so the two titles never overlap), and the collapsed flag switches with
// hysteresis so it does not flicker.

/// The artwork moves at this fraction of the scroll speed.
public let headerParallax: Double = 0.5
/// The header collapses past this scroll offset (pt)...
public let headerCollapsePt: Double = 150
/// ...and expands again below this one.
public let headerExpandPt: Double = 110
/// The bubble-to-bar crossfade runs over this many pt before the tabs pin.
public let headerFadeSpan: Double = 120

public struct HeaderMotion: Equatable, Sendable {
    public let collapsed: Bool
    /// Vertical offset for the artwork layer (`0` at rest or under Reduce Motion).
    public let artOffset: Double
    /// Opacity `[0, 1]` for the speech bubble.
    public let bubbleOpacity: Double
    /// Opacity `[0, 1]` for the slim title bar.
    public let minibarOpacity: Double

    public init(collapsed: Bool, artOffset: Double, bubbleOpacity: Double, minibarOpacity: Double) {
        self.collapsed = collapsed
        self.artOffset = artOffset
        self.bubbleOpacity = bubbleOpacity
        self.minibarOpacity = minibarOpacity
    }
}

private func clampUnit(_ value: Double) -> Double {
    min(1, max(0, value))
}

/// Motion for scroll offset `y`, where `snapY` is the offset at which the tabs pin under the
/// title bar and `wasCollapsed` is the current collapsed flag.
public func headerMotion(
    y: Double,
    snapY: Double,
    wasCollapsed: Bool,
    reducedMotion: Bool
) -> HeaderMotion {
    let top = max(0, y)
    let collapseAt = min(headerCollapsePt, snapY)
    let expandAt = min(headerExpandPt, max(0, collapseAt - 40))
    let collapsed = wasCollapsed ? top >= expandAt : top > collapseAt
    let fadeStart = max(0, snapY - headerFadeSpan)
    let progress = clampUnit((top - fadeStart) / max(1, snapY - fadeStart))
    return HeaderMotion(
        collapsed: collapsed,
        artOffset: !reducedMotion && top > 0 ? top * headerParallax : 0,
        bubbleOpacity: clampUnit(1 - progress / 0.55),
        minibarOpacity: clampUnit((progress - 0.5) / 0.5)
    )
}
