import SwiftUI

struct ChildProgress: View {
  @Environment(\.display) private var display
  let rows: [NativeChild]
  @State var expanded = false

  var body: some View {
    if !rows.isEmpty {
      let running = rows.filter { $0.state == .running }.count
      let issue = rows.contains { [.failed, .unknown, .stopped].contains($0.state) }
      VStack(alignment: .leading, spacing: 8) {
        Button { expanded.toggle() } label: {
          HStack(spacing: 7) {
            Image(systemName: expanded ? "chevron.down" : "chevron.right")
            Text("サブエージェント \(rows.count)")
            if running > 0 { Text("実行中 \(running)") }
            if issue { Image(systemName: "exclamationmark.circle").foregroundStyle(Color.mantaWarning) }
          }
        }.mantaButtonStyle(.manta(.link))
        if expanded {
          ForEach(rows) { row in
            VStack(alignment: .leading, spacing: 4) {
              HStack(alignment: .firstTextBaseline) {
                Text(verbatim: row.name).font(display.ui(14, .semibold)).lineLimit(3)
                Spacer(minLength: 4)
                Text(row.state.rawValue).fixedSize().foregroundStyle(
                  row.state == .failed ? Color.mantaWarning : Color.mantaMuted)
              }
              if !row.activity.isEmpty { Text(verbatim: row.activity).lineLimit(2) }
              if let tokens = row.tokens { Text("\(tokens) トークン").foregroundStyle(Color.mantaMuted) }
            }.padding(.leading, CGFloat(min(max(row.depth, 1), 4)) * 14)
          }
          if let total = NativeChild.subtotal(rows) {
            Text("取得分の合計 \(total) トークン · 親の使用量と重複する場合があります。")
              .foregroundStyle(Color.mantaMuted)
          } else {
            Text("使用量は未取得です。").foregroundStyle(Color.mantaMuted)
          }
        }
      }.font(display.ui(12)).frame(maxWidth: .infinity, alignment: .leading)
    }
  }
}
