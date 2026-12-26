import SwiftUI

struct ProfileRecovery: View {
  @Environment(\.display) private var display
  let name: String?
  let issue: String
  let available: [ProfileRecord]
  let reload: () -> Void
  let select: (String) -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      HStack(spacing: 12) {
        Image(systemName: "folder")
          .font(.system(size: 17, weight: .medium)).foregroundStyle(display.accent.ink)
          .frame(width: 34, height: 34)
          .background(display.accent.tint, in: RoundedRectangle(cornerRadius: 10))
          .accessibilityHidden(true)
        Text(name.map { "「\($0)」を開けません" } ?? "プロフィールを開けません")
          .font(display.ui(19, .bold)).lineLimit(2).truncationMode(.middle)
          .accessibilityAddTraits(.isHeader)
      }
      VStack(alignment: .leading, spacing: 7) {
        Text(verbatim: issue).textSelection(.enabled)
        Text("保存先やアクセス権を確認して、もう一度読み込んでください。")
      }
      .font(display.ui(14, .medium)).foregroundStyle(Color.mantaMuted)
      .fixedSize(horizontal: false, vertical: true).padding(.top, 18)
      Button("読み込み直す", action: reload)
        .mantaButtonStyle(.manta(.primary, width: 129)).keyboardShortcut(.defaultAction)
        .padding(.top, 22)
      if !available.isEmpty {
        Hairline().padding(.top, 23).padding(.bottom, 14)
        Text("ほかのプロフィールを開く")
          .font(display.ui(12, .bold)).foregroundStyle(Color.mantaMuted).padding(.bottom, 4)
        ForEach(available) { profile in
          Button { select(profile.id) } label: {
            HStack(spacing: 10) {
              Image(systemName: profile.symbol).foregroundStyle(display.accent.ink)
                .frame(width: 20).accessibilityHidden(true)
              Text(verbatim: profile.name).font(display.ui(14, .semibold)).lineLimit(2).truncationMode(.middle)
              Spacer()
              Image(systemName: "chevron.right").foregroundStyle(Color.mantaMuted).accessibilityHidden(true)
            }.padding(.horizontal, 4).frame(minHeight: 38)
          }.mantaButtonStyle(DeskRowStyle())
        }
      }
    }
    .foregroundStyle(Color.mantaInk)
    .padding(.horizontal, 24).padding(.top, 24).padding(.bottom, 12)
    .frame(maxWidth: 520, alignment: .leading)
  }
}
