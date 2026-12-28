import SwiftUI

enum AppearanceTab: String, CaseIterable {
  case theme = "テーマ"
  case conversation = "会話"
  case sidebar = "サイドバー"
}

struct AppearancePane: View {
  @EnvironmentObject private var store: Store
  @Environment(\.display) private var display
  @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
  @Binding var tab: AppearanceTab

  private var value: Binding<DisplayPreferences> {
    Binding(get: { store.appearance }, set: { store.setAppearance($0) })
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      Segments(
        label: "外観の設定", selection: $tab, items: AppearanceTab.allCases.map { ($0, $0.rawValue) })
      switch tab {
      case .theme: theme
      case .conversation: conversation
      case .sidebar: sidebar
      }
    }
  }

  private var theme: some View {
    VStack(spacing: 0) {
      HStack(spacing: 14) {
        ForEach(DisplayPreferences.Theme.allCases, id: \.self) { mode in
          let selected = display.theme == mode
          Button {
            value.theme.wrappedValue = mode
          } label: {
            VStack(spacing: 8) {
              ThemeThumbnail(mode: mode)
                .frame(height: 90)
                .clipShape(RoundedRectangle(cornerRadius: 10))
                .overlay {
                  RoundedRectangle(cornerRadius: 10)
                    .strokeBorder(
                      selected ? display.accent.ink : Color.mantaLine,
                      lineWidth: selected ? 2 : 1)
                }
              Text(mode == .system ? "システム" : mode == .light ? "ライト" : "ダーク")
                .font(display.ui(14, selected ? .bold : .medium))
                .foregroundStyle(selected ? display.accent.ink : .mantaInk)
            }.contentShape(Rectangle())
          }.mantaButtonStyle(.plain).accessibilityAddTraits(selected ? .isSelected : [])
        }
      }.padding(.top, 24)
      HStack {
        Text("アクセントカラー")
        Spacer()
        Swatches(selection: value.accent)
      }.padding(.top, 30)
      Hairline().padding(.vertical, 23)
      SettingsLine(title: "アプリのフォント") {
        FontChoice(label: "アプリのフォント", placeholder: "システムフォント", name: value.appFont)
      }
      HStack {
        VStack(alignment: .leading, spacing: 4) {
          Text("画面全体の倍率")
          Text("⌃＋  /  ⌃−  /  ⌃0 で標準に戻す").font(display.ui(12)).foregroundStyle(Color.mantaMuted)
        }
        Spacer()
        NumberField(
          label: "画面全体の倍率", value: value.zoomPercent, range: DisplayPreferences.zoomRange,
          step: 10, unit: "%"
        ).frame(width: 161)
      }.padding(.top, 15)
      HStack {
        Text("画面の文字サイズ")
        Spacer()
        NumberField(
          label: "画面の文字サイズ", value: value.uiScale, range: DisplayPreferences.uiScales,
          step: 5, unit: "%"
        ).frame(width: 161)
      }.padding(.top, 15)
      Toggle("視覚効果を減らす", isOn: value.reduceEffects).toggleStyle(MantaSwitch())
        .frame(minHeight: 36).padding(.top, 15)
    }
  }

  private var conversation: some View {
    VStack(spacing: 14) {
      HStack(alignment: .top, spacing: 13) {
        BotAvatar(size: 30)
        VStack(alignment: .leading, spacing: 7) {
          Text("週次報告は金曜日にまとめます。\n変更点と次の予定を先に書きます。")
            .font(display.chatFont)
            .lineSpacing(display.lineSpacing)
          Text(verbatim: "npm test -- LoginForm")
            .font(display.monospace)
            .padding(.vertical, 4).padding(.horizontal, 11)
            .frame(minWidth: 305, alignment: .leading)
            .background(Color.mantaCard, in: RoundedRectangle(cornerRadius: 6))
        }.foregroundStyle(display.textColor)
      }
      .padding(.horizontal, 16).padding(.vertical, 10)
      .frame(maxWidth: .infinity, minHeight: 98, alignment: .leading)
      .background(Color.mantaInspector, in: RoundedRectangle(cornerRadius: 10))
      .padding(.bottom, 6)
      HStack(spacing: 13) {
        Text("本文").frame(width: 75, alignment: .leading)
        FontChoice(label: "本文のフォント", placeholder: "アプリと同じ", name: value.font)
        NumberField(
          label: "本文の文字サイズ", value: value.fontSize, range: DisplayPreferences.fontSizes, unit: "pt"
        )
        .frame(width: 153)
      }
      HStack(spacing: 13) {
        Text("コード").frame(width: 75, alignment: .leading)
        FontChoice(label: "コードのフォント", placeholder: "システム等幅", name: value.codeFont, monospaced: true)
        NumberField(
          label: "コードの文字サイズ", value: value.codeSize, range: DisplayPreferences.codeSizes, unit: "pt"
        )
        .frame(width: 153)
      }
      HStack(spacing: 13) {
        Text("行間").frame(width: 75, alignment: .leading)
        NumberField(
          label: "行間", value: value.lineHeight, range: DisplayPreferences.lineHeights,
          step: 5, unit: ""
        ).frame(width: 136)
        Spacer(minLength: 0)
        Text("コントラスト")
        NumberField(
          label: "コントラスト", value: value.contrast, range: DisplayPreferences.contrasts,
          step: 5, unit: "%"
        ).frame(width: 153)
      }
      HStack {
        VStack(alignment: .leading, spacing: 4) {
          Text("読み幅").frame(height: 36)
          ReadingWidthValue().frame(height: 30)
        }
        Spacer()
        ReadingWidthControl().frame(maxWidth: 428)
      }.padding(.top, 4)
      HStack {
        Text("発言の間隔")
        Spacer()
        Segments(
          label: "発言の間隔", selection: value.spacing,
          items: [(.compact, "狭い"), (.standard, "標準"), (.spacious, "広い")]
        )
        .frame(maxWidth: 428)
      }.padding(.top, 2)
    }.padding(.top, 20)
  }

  private var materialNotice: String? {
    guard display.sidebar == .translucent else { return nil }
    if display.reduceEffects {
      return "「テーマ」で「視覚効果を減らす」がオンのため、不透明で表示します。"
    }
    if reduceTransparency {
      return "macOS の「透明度を下げる」がオンのため、不透明で表示します。"
    }
    return nil
  }

  private var sidebar: some View {
    VStack(spacing: materialNotice == nil ? 13 : 9) {
      GeometryReader { bounds in
        HStack(spacing: 0) {
          VStack(alignment: .leading, spacing: 5) {
            if display.showsTitle { Text("Manta").font(display.ui(18, .bold)).padding(.leading, 6) }
            HStack(spacing: 11) {
              BotAvatar(size: 32)
              VStack(alignment: .leading, spacing: 2) {
                Text("ヤッチョ").font(display.ui(13, .bold))
                if display.showsStatus {
                  Text("1 件の作業を実行中").font(display.ui(11)).foregroundStyle(Color.mantaMuted)
                }
              }
            }.padding(8).frame(maxWidth: .infinity, alignment: .leading)
              .background(display.sidebarSelection, in: RoundedRectangle(cornerRadius: 8))
          }
          .padding(7).frame(width: min(CGFloat(display.sidebarWidth) * 0.95, 314, bounds.size.width - 164), height: 92)
          .background(SidebarBackground())
          VStack(alignment: .leading, spacing: 9) {
            RoundedRectangle(cornerRadius: 8).fill(display.accent.tint).frame(width: 124, height: 19)
              .frame(maxWidth: .infinity, alignment: .trailing)
            Capsule().fill(Color.mantaLine).frame(height: 6)
            Capsule().fill(Color.mantaLine).frame(width: 110, height: 6)
          }.padding(.horizontal, 20).frame(maxWidth: .infinity, minHeight: 92).background(
            Color.mantaCard)
        }
      }.frame(height: 92)
      .clipShape(RoundedRectangle(cornerRadius: 9))
      .padding(.vertical, 13).padding(.horizontal, 16)
      .background(Color.mantaSettings, in: RoundedRectangle(cornerRadius: 10))
      .accessibilityHidden(true)
      .padding(.bottom, 13)
      HStack {
        Text("背景")
        Spacer()
        Segments(
          label: "サイドバーの背景", selection: value.sidebar,
          items: [(.standard, "標準"), (.tinted, "色付き"), (.translucent, "半透明")]
        )
        .frame(maxWidth: 398)
      }
      if display.sidebar == .tinted {
        HStack {
          Text("色")
          Spacer()
          Swatches(selection: value.sidebarColor)
          NumberField(
            label: "色の濃さ", value: value.sidebarStrength,
            range: DisplayPreferences.strengths, step: 2, unit: "%"
          )
          .frame(width: 120).padding(.leading, 8)
        }
      } else if display.sidebar == .translucent {
        SettingsLine(title: "マテリアル") {
          ChoiceMenu(
            label: "マテリアル", selection: value.material,
            options: DisplayPreferences.Material.allCases.map { .init($0, $0.title) })
        }
        if let materialNotice {
          Text(materialNotice).font(display.ui(13)).foregroundStyle(Color.mantaMuted)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
      }
      HStack {
        Text("左サイドバーの幅")
        Spacer()
        NumberField(
          label: "左サイドバーの幅", value: value.sidebarWidth, range: DisplayPreferences.sidebarWidths,
          step: 10, unit: "pt"
        ).frame(width: 161)
      }
      HStack {
        Text("右サイドバーの幅")
        Spacer()
        NumberField(
          label: "右サイドバーの幅", value: value.inspectorWidth,
          range: DisplayPreferences.inspectorWidths, step: 10, unit: "pt"
        ).frame(width: 161)
      }
      Text("左の幅は設定画面と共有します。境界をドラッグして調整し、ダブルクリックで既定の幅に戻せます。")
        .font(display.ui(13)).foregroundStyle(Color.mantaMuted)
        .frame(maxWidth: .infinity, alignment: .leading).fixedSize(horizontal: false, vertical: true)
      Toggle("アプリ名を表示", isOn: value.showsTitle)
        .toggleStyle(MantaSwitch()).frame(minHeight: 34)
      Toggle("Bot の近況を表示", isOn: value.showsStatus)
        .toggleStyle(MantaSwitch()).frame(minHeight: 34)
    }.padding(.top, 24)
  }
}
