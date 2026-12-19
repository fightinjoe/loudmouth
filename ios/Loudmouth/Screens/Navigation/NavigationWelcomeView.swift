import SwiftUI

/// First-use empty home screen (Figma 1352:23417; web `.nav-welcome`): full-bleed hatching-chick
/// pattern blended onto `--bg-canvas-empty` behind the tilted HatchPhrase speech bubble and one large
/// **Create phrasebook** button. Vertical drag rubber-bands the foreground 1:1 while the background
/// moves at 0.5× parallax.
struct NavigationWelcomeView: View {
    let errorMessage: String?
    let onRetry: () -> Void
    let create: () -> Void

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var overscroll: CGFloat = 0

    private static let maxTravel: CGFloat = 120
    private static let parallax: CGFloat = 0.5

    var body: some View {
        GeometryReader { geometry in
            let fullHeight = geometry.size.height + geometry.safeAreaInsets.top + geometry.safeAreaInsets.bottom
            ZStack {
                // Full-bleed hatching-chick pattern multiplied onto --bg-canvas-empty with 0.5× parallax.
                ZStack {
                    Theme.bgCanvasEmpty
                    Image("HomeBackground")
                        .resizable()
                        .scaledToFill()
                        .frame(width: geometry.size.width, height: fullHeight + 280)
                        .offset(y: reduceMotion ? 0 : overscroll * Self.parallax)
                        .blendMode(.multiply)
                }
                .compositingGroup()
                .frame(width: geometry.size.width, height: fullHeight)
                .clipped()
                .ignoresSafeArea()
                .accessibilityHidden(true)

                VStack(spacing: 0) {
                    Spacer(minLength: 36)

                    NavigationSpeechBubble()

                    if let errorMessage {
                        NavigationErrorBox(message: errorMessage, onRetry: onRetry)
                            .padding(.top, 12)
                    }

                    Spacer(minLength: 40)

                    Button("Create phrasebook", action: create)
                        .buttonStyle(NavigationCreateButtonStyle())
                        .padding(.horizontal, 24)

                    Spacer(minLength: 48)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .offset(y: reduceMotion ? 0 : overscroll)
            }
            .contentShape(Rectangle())
            .gesture(
                DragGesture(minimumDistance: 8)
                    .onChanged { value in
                        guard !reduceMotion else { return }
                        let raw = value.translation.height
                        let damped = Self.maxTravel * tanh(raw / (Self.maxTravel * 1.4))
                        overscroll = damped
                    }
                    .onEnded { _ in
                        withAnimation(.spring(response: 0.42, dampingFraction: 0.72)) {
                            overscroll = 0
                        }
                    }
            )
        }
        .background(Theme.bgCanvasEmpty.ignoresSafeArea())
    }
}
