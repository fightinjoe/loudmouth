import SwiftUI

/// First-use landing (web `.nav-welcome`): New phrasebook plus slowly moving example situations.
struct NavigationWelcomeView: View {
    /// The navigation pane is on screen; example motion runs only then.
    let isVisible: Bool
    /// Opens creation; a non-nil seed prefills the situation (never submitted on its own).
    let create: (String?) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("Make your first phrasebook")
                .font(.system(size: 24, weight: .semibold))
                .accessibilityAddTraits(.isHeader)
                .padding(.bottom, 12)
            Text("Tell us the situation. You get the phrases you’d actually say, and none you wouldn’t.")
                .font(.system(size: 15))
                .lineSpacing(5)
            Button("New phrasebook") { create(nil) }
                .buttonStyle(NavigationPrimaryButtonStyle())
                .padding(.top, 16)
            SituationExamples(isVisible: isVisible, select: { create($0) })
                .padding(.horizontal, -8)
                .padding(.top, 42)
                .padding(.bottom, 24)
            Text("Prepare for a real conversation, in your own time. Pick an idea or write your own.")
                .font(.system(size: 13))
                .lineSpacing(5)
                .foregroundStyle(Theme.textSecondary)
        }
        .foregroundStyle(Theme.textbookBlue)
        .padding(.horizontal, 40)
        .padding(.vertical, 20)
    }
}

/// The example situations list. It drifts up and down at 14 pt/s (web: 0.014 px/ms), turning at
/// each end. Motion stops for good once the user touches the list, and is absent under Reduce
/// Motion, with VoiceOver, while the app is inactive, or while the pane is covered.
private struct SituationExamples: View {
    static let situations = [
        "Surf vacation in Costa Rica", "Dinner with the in-laws", "Salsa dancing in Austin, TX",
        "Small talk with the cab driver", "Checking into my hotel", "My first dance class in Tokyo",
        "Ordering lunch at a neighborhood café", "Meeting my new neighbors",
    ]
    private static let speed: CGFloat = 14

    let isVisible: Bool
    let select: (String) -> Void

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.accessibilityVoiceOverEnabled) private var voiceOverEnabled
    @Environment(\.scenePhase) private var scenePhase
    @State private var position = ScrollPosition(y: 0)
    @State private var offset: CGFloat = 0
    @State private var maxOffset: CGFloat = 0
    @State private var direction: CGFloat = 1
    @State private var manualPause = false

    private var isMoving: Bool {
        isVisible && !reduceMotion && !voiceOverEnabled && !manualPause && scenePhase == .active && maxOffset > 0
    }

    var body: some View {
        ScrollView(.vertical) {
            VStack(spacing: 0) {
                ForEach(Self.situations, id: \.self) { seed in
                    Button { select(seed) } label: {
                        Text(verbatim: seed)
                            .font(.system(size: 18))
                            .lineSpacing(4)
                            .multilineTextAlignment(.center)
                            .frame(maxWidth: .infinity, minHeight: 48)
                            .padding(.horizontal, 2)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .foregroundStyle(Theme.textbookBlue)
                }
            }
            .padding(.top, 16)
            .padding(.bottom, 30)
            .padding(.horizontal, 8)
        }
        .scrollPosition($position)
        .scrollIndicators(.visible)
        .onScrollGeometryChange(for: CGFloat.self) { geometry in
            max(0, geometry.contentSize.height - geometry.containerSize.height)
        } action: { _, newValue in
            maxOffset = newValue
        }
        .onScrollPhaseChange { _, phase in
            if phase == .interacting { manualPause = true }
        }
        .frame(height: 240)
        .mask {
            LinearGradient(
                stops: [
                    .init(color: .clear, location: 0), .init(color: .black, location: 0.05),
                    .init(color: .black, location: 0.88), .init(color: .clear, location: 1),
                ],
                startPoint: .top, endPoint: .bottom
            )
        }
        .background {
            TimelineView(.animation(minimumInterval: nil, paused: !isMoving)) { context in
                Color.clear.onChange(of: context.date) { previous, current in
                    advance(by: current.timeIntervalSince(previous))
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Situation ideas")
    }

    private func advance(by interval: TimeInterval) {
        guard isMoving else { return }
        // Long frames (backgrounding, hitches) never jump more than 50 ms of travel.
        let step = Self.speed * CGFloat(min(max(interval, 0), 0.05))
        if offset >= maxOffset - 1 { direction = -1 }
        if offset <= 0 { direction = 1 }
        offset = min(max(offset + step * direction, 0), maxOffset)
        position.scrollTo(y: offset)
    }
}
