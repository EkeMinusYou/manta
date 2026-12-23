import Foundation

struct DisplayPreferences: Codable, Equatable {
  enum Theme: String, Codable, CaseIterable { case system, light, dark }
  enum Accent: String, Codable, CaseIterable { case teal, blue, violet, rose, orange, slate }

  struct Width: Codable, Hashable {
    static let range = 0...200
    static let narrow = Self(position: range.lowerBound)
    static let standard = Self(position: 144)
    static let wide = Self(position: 176)
    static let full = Self(position: range.upperBound)
    private static let named: [(name: String, width: Self)] = [
      ("narrow", .narrow), ("standard", .standard), ("wide", .wide), ("full", .full),
    ]
    static let presets = named.map(\.width)

    let position: Int

    init(position: Int) {
      self.position = min(Self.range.upperBound, max(Self.range.lowerBound, position))
    }

    init(from decoder: Decoder) throws {
      let value = try decoder.singleValueContainer()
      if let position = try? value.decode(Int.self) {
        self.init(position: position)
      } else if let name = try? value.decode(String.self),
        let preset = Self.named.first(where: { $0.name == name })
      {
        self = preset.width
      } else {
        throw DecodingError.dataCorruptedError(in: value, debugDescription: "Invalid reading width")
      }
    }

    func encode(to encoder: Encoder) throws {
      var value = encoder.singleValueContainer()
      if let preset = Self.named.first(where: { $0.width == self }) {
        try value.encode(preset.name)
      } else {
        try value.encode(position)
      }
    }
  }

  enum Spacing: String, Codable, CaseIterable { case compact, standard, spacious }
  enum Sidebar: String, Codable, CaseIterable { case standard, tinted, translucent }
  enum Material: String, Codable, CaseIterable { case sidebar, window, menu, popover }

  var theme = Theme.system
  var accent = Accent.teal
  var appFont = ""
  var uiScale = 100
  var zoomPercent = 100
  var zoomFactor: CGFloat { CGFloat(zoomPercent) / 100 }
  static let zoomRange = 80...140
  var reduceEffects = false
  var font = ""
  var codeFont = ""
  var fontSize = 16
  var codeSize = 13
  var lineHeight = 175
  var contrast = 100
  var width = Width.standard
  var spacing = Spacing.standard
  var sidebar = Sidebar.standard
  var sidebarColor = Accent.teal
  var sidebarStrength = 8
  var material = Material.sidebar
  var sidebarWidth = 240
  var inspectorWidthOverride: Int?
  var inspectorWidth: Int {
    get { inspectorWidthOverride ?? 340 }
    set {
      let range = Self.inspectorWidths
      inspectorWidthOverride = min(range.upperBound, max(range.lowerBound, newValue))
    }
  }
  var showsTitle = true
  var showsStatus = true

  static let fontSizes = 12...28
  static let codeSizes = 10...24
  static let lineHeights = 120...220
  static let contrasts = 50...150
  static let uiScales = 90...120
  static let sidebarWidths = 200...400
  static let inspectorWidths = 300...660
  static let strengths = 2...30

  init() {}

  init(from decoder: Decoder) throws {
    let values = try decoder.container(keyedBy: CodingKeys.self)
    func read<T: Decodable>(_ key: CodingKeys, _ fallback: T) -> T {
      (try? values.decode(T.self, forKey: key)) ?? fallback
    }
    func number(_ key: CodingKeys, _ fallback: Int, _ range: ClosedRange<Int>) -> Int {
      min(range.upperBound, max(range.lowerBound, read(key, fallback)))
    }
    theme = read(.theme, theme)
    accent = read(.accent, accent)
    appFont = read(.appFont, appFont)
    zoomPercent = number(.zoomPercent, zoomPercent, Self.zoomRange)
    uiScale = number(.uiScale, uiScale, Self.uiScales)
    reduceEffects = read(.reduceEffects, reduceEffects)
    font = read(.font, font)
    codeFont = read(.codeFont, codeFont)
    fontSize = number(.fontSize, fontSize, Self.fontSizes)
    codeSize = number(.codeSize, codeSize, Self.codeSizes)
    lineHeight = number(.lineHeight, lineHeight, Self.lineHeights)
    contrast = number(.contrast, contrast, Self.contrasts)
    width = read(.width, width)
    spacing = read(.spacing, spacing)
    sidebar = read(.sidebar, sidebar)
    sidebarColor = read(.sidebarColor, sidebarColor)
    sidebarStrength = number(.sidebarStrength, sidebarStrength, Self.strengths)
    material = read(.material, material)
    sidebarWidth = number(.sidebarWidth, sidebarWidth, Self.sidebarWidths)
    if let width = read(.inspectorWidthOverride, nil as Int?) {
      inspectorWidth = width
    }
    showsTitle = read(.showsTitle, showsTitle)
    showsStatus = read(.showsStatus, showsStatus)
  }

  static func load(_ home: URL) throws -> Self {
    let file = home.appendingPathComponent("appearance.json")
    guard FileManager.default.fileExists(atPath: file.path) else { return Self() }
    return try JSONDecoder().decode(Self.self, from: Data(contentsOf: file))
  }

  func save(_ home: URL) throws {
    try FileManager.default.createDirectory(
      at: home, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
    try JSONEncoder().encode(self).write(
      to: home.appendingPathComponent("appearance.json"), options: .atomic)
  }
}
