import SwiftUI

/// Floating tilted speech-bubble outline from Figma (`web/app/src/components/speech-bubble.ts`,
/// viewBox `0 0 397.389 247.611`), shared by the empty home screen, library hero, and phrasebook headers.
struct SpeechBubbleShape: Shape {
    func path(in rect: CGRect) -> Path {
        let sx = rect.width / 397.389
        let sy = rect.height / 247.611
        func pt(_ x: CGFloat, _ y: CGFloat) -> CGPoint {
            CGPoint(x: rect.minX + x * sx, y: rect.minY + y * sy)
        }
        var path = Path()
        path.move(to: pt(387.389, 126.838))
        path.addCurve(to: pt(350.07, 166.748), control1: pt(387.389, 147.888), control2: pt(371.073, 165.337))
        path.addLine(to: pt(136.227, 182.125))
        path.addCurve(to: pt(141.491, 233.611), control1: pt(131.299, 188.662), control2: pt(117.526, 211.199))
        path.addCurve(to: pt(84.8538, 185.575), control1: pt(100.783, 229.556), control2: pt(87.3664, 193.639))
        path.addLine(to: pt(58.0697, 187.375))
        path.addCurve(to: pt(15.389, 147.465), control1: pt(34.9754, 188.926), control2: pt(15.3892, 170.611))
        path.addLine(to: pt(10.0938, 69.6062))
        path.addCurve(to: pt(47.1479, 26.9939), control1: pt(8.59845, 47.6202), control2: pt(25.1672, 28.5661))
        path.addLine(to: pt(339.22, 6.10367))
        path.addCurve(to: pt(381.99, 43.4183), control1: pt(361.361, 4.52007), control2: pt(380.556, 21.2674))
        path.closeSubpath()
        return path
    }
}

/// Renders the shared Figma speech bubble with its gradient fill, inner white stroke, drop shadow,
/// and `-4°` tilted content centered inside the upper bubble body.
struct SpeechBubbleView<Content: View>: View {
    let topColor: Color
    let bottomColor: Color
    var width: CGFloat = 380
    var height: CGFloat = 230
    @ViewBuilder let content: () -> Content

    var body: some View {
        ZStack {
            SpeechBubbleShape()
                .fill(LinearGradient(colors: [topColor, bottomColor], startPoint: .top, endPoint: .bottom))
                .overlay {
                    SpeechBubbleShape()
                        .stroke(Color.white, lineWidth: 8)
                        .clipShape(SpeechBubbleShape())
                }
                .shadow(color: .black.opacity(0.25), radius: 5, x: 0, y: 4)

            content()
                .padding(.horizontal, 42)
                .padding(.top, 12)
                .padding(.bottom, 52)
                .rotationEffect(.degrees(-4))
        }
        .frame(width: width, height: height)
    }
}
