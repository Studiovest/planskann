import SwiftUI

/// Colours and type shared with the web app.
extension Color {
    static let night = Color(red: 0.086, green: 0.078, blue: 0.071)
    static let paper = Color(red: 0.949, green: 0.933, blue: 0.910)
    static let card = Color(red: 0.980, green: 0.969, blue: 0.949)
    static let sand = Color(red: 0.851, green: 0.659, blue: 0.400)
    static let brown = Color(red: 0.545, green: 0.353, blue: 0.227)
    static let dimmed = Color(red: 0.365, green: 0.337, blue: 0.306)
    static let leaf = Color(red: 0.247, green: 0.361, blue: 0.224)
}
extension Font {
    static func display(_ s: CGFloat) -> Font { .custom("Gloock-Regular", size: s, relativeTo: .title) }
    static func text(_ s: CGFloat = 16, relativeTo t: Font.TextStyle = .body) -> Font { .custom("HankenGrotesk-Regular", size: s, relativeTo: t) }
    static func strong(_ s: CGFloat = 16, relativeTo t: Font.TextStyle = .body) -> Font { .custom("HankenGrotesk-SemiBold", size: s, relativeTo: t) }
    static func heavy(_ s: CGFloat) -> Font { .custom("HankenGrotesk-ExtraBold", size: s, relativeTo: .title) }
}
struct Wordmark: View {
    var size: CGFloat = 25
    var body: some View {
        VStack(alignment: .leading, spacing: -size * 0.2) { Text("PLAN").font(.display(size)); Text("SKANN").font(.heavy(size * 0.93)).tracking(-size * 0.02) }
            .foregroundStyle(Color.paper).accessibilityElement(children: .ignore).accessibilityLabel("Planskann")
    }
}
struct MainButton: ButtonStyle {
    enum Kind { case sand, dark, line }
    var kind: Kind = .sand
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration c: Configuration) -> some View {
        c.label.font(.strong(17)).frame(maxWidth: .infinity, minHeight: 52).padding(.horizontal, 14)
            .foregroundStyle(kind == .dark ? Color.paper : Color.night)
            .background(kind == .sand ? Color.sand : kind == .dark ? Color.night : Color.clear, in: RoundedRectangle(cornerRadius: 12))
            .overlay { if kind == .line { RoundedRectangle(cornerRadius: 12).strokeBorder(Color.night.opacity(0.18), lineWidth: 1.5) } }
            .contentShape(Rectangle()).opacity(enabled ? (c.isPressed ? 0.8 : 1) : 0.45)
    }
}
extension View {
    func panel() -> some View { padding(18).frame(maxWidth: .infinity, alignment: .leading).background(Color.card, in: RoundedRectangle(cornerRadius: 16)).overlay { RoundedRectangle(cornerRadius: 16).strokeBorder(Color.night.opacity(0.1)) } }
    func screen() -> some View { background(Color.paper.ignoresSafeArea()).toolbarBackground(Color.paper, for: .navigationBar).font(.text()).foregroundStyle(Color.night) }
    func field() -> some View { padding(.horizontal, 14).frame(minHeight: 50).background(.white, in: RoundedRectangle(cornerRadius: 11)).overlay { RoundedRectangle(cornerRadius: 11).strokeBorder(Color.night.opacity(0.14)) } }
}
struct StageChip: View {
    var stage: Project.Stage
    var body: some View {
        let c: Color = stage == .delivered ? .leaf : stage == .waiting ? .dimmed : .brown
        Text(stage.rawValue).font(.strong(13, relativeTo: .caption)).foregroundStyle(c).padding(.horizontal, 10).padding(.vertical, 4)
            .background(stage == .processing || stage == .notSent ? Color.sand.opacity(0.28) : c.opacity(0.14), in: Capsule())
    }
}
