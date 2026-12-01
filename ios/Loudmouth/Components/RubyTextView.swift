import SwiftUI
import LoudmouthCore

/// Reading tokens with ruby annotations above their base text (mirror of web `renderRuby`).
/// Text is model content, so it renders verbatim.
struct RubyTextView: View {
    let tokens: [ReadingToken]
    let baseFont: Font
    let rubyFont: Font

    init(
        _ tokens: [ReadingToken],
        baseFont: Font = .system(size: 24),
        rubyFont: Font = .system(size: 14)
    ) {
        self.tokens = tokens
        self.baseFont = baseFont
        self.rubyFont = rubyFont
    }

    var body: some View {
        HStack(alignment: .bottom, spacing: 0) {
            ForEach(tokens.indices, id: \.self) { index in
                let token = tokens[index]
                VStack(alignment: .center, spacing: 0) {
                    if let annotation = token.annotation, !annotation.isEmpty {
                        Text(verbatim: annotation)
                            .font(rubyFont)
                            .foregroundStyle(Theme.textSecondary)
                            .lineLimit(1)
                            .minimumScaleFactor(0.5)
                    }

                    Text(verbatim: token.base)
                        .font(baseFont)
                        .foregroundStyle(Theme.textBody)
                }
            }
        }
    }
}

#Preview {
    VStack(spacing: 40) {
        RubyTextView([ReadingToken("注", "ちゅう"), ReadingToken("文", "もん"), ReadingToken("してもいいですか", nil)])

        RubyTextView(
            [ReadingToken("済", "す"), ReadingToken("み", nil)],
            baseFont: .system(size: 18, weight: .semibold),
            rubyFont: .system(size: 13)
        )

        RubyTextView(
            [ReadingToken("菜", "cài"), ReadingToken("单", "dān")],
            baseFont: .system(size: 40, weight: .bold),
            rubyFont: .system(size: 16)
        )
    }
    .padding()
}
