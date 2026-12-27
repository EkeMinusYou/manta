import AppKit
import SwiftUI

struct TranscriptPosition {
  var request = UUID()
  var message: String?
  var centered = false

  mutating func scrollTo(id: String? = nil, centered: Bool = false) {
    self = Self(message: id, centered: centered)
  }
}

// Heights outside the prepared area only affect the scrollbar. Keep the same
// message and pixel offset at the top while replacing estimates above it.
struct TranscriptGeometry {
  enum Key: Hashable { case message(String), status }
  var keys: [Key] = []
  var origins: [CGFloat] = []
  var height: CGFloat = 0

  init(keys: [Key] = [], heights: [Key: CGFloat] = [:], spacing: CGFloat = 0) {
    self.keys = keys
    var y: CGFloat = 24
    for key in keys {
      origins.append(y)
      y += (heights[key] ?? 160) + spacing
    }
    height = y + 24 - (keys.isEmpty ? 0 : spacing)
  }

  func index(at y: CGFloat) -> Int {
    var lo = 0, hi = origins.count
    while lo < hi {
      let mid = (lo + hi) / 2
      if origins[mid] <= y { lo = mid + 1 } else { hi = mid }
    }
    return max(0, lo - 1)
  }

  func anchoredOffset(from old: Self, top: CGFloat) -> CGFloat {
    guard !old.keys.isEmpty else { return top }
    let index = old.index(at: top)
    guard let current = keys.firstIndex(of: old.keys[index]) else { return top }
    return origins[current] + (top - old.origins[index])
  }
}

struct TranscriptStyle: Equatable {
  let display: DisplayPreferences
  let scheme: ColorScheme
  let locale: Locale
  let work: ObjectIdentifier
  let notes: UInt64
  let bubbleWidth: CGFloat
  let compact: Bool
}

struct TranscriptScroll: NSViewRepresentable {
  let style: TranscriptStyle
  let messages: [Message]
  let revision: UInt64
  let status: Bool
  let column: CGFloat
  let spacing: CGFloat
  let position: TranscriptPosition
  let jump: Store.HistoryJump?
  let earlier: Bool
  let later: Bool
  let onEdges: (Bool, Bool, Bool) -> Void
  let row: (Int?) -> AnyView

  func makeNSView(context: Context) -> TranscriptViewport { TranscriptViewport() }

  func updateNSView(_ view: TranscriptViewport, context: Context) { view.update(self) }

  static func dismantleNSView(_ view: TranscriptViewport, coordinator: ()) { view.detach() }

  func sizeThatFits(_ proposal: ProposedViewSize, nsView: TranscriptViewport, context: Context) -> CGSize? {
    proposal.replacingUnspecifiedDimensions()
  }
}

@MainActor
final class TranscriptViewport: NSScrollView {
  private final class Document: NSView {
    override var isFlipped: Bool { true }
  }

  private typealias Key = TranscriptGeometry.Key
  private let canvas = Document()
  private var hosts: [Key: NSHostingView<AnyView>] = [:]
  private var heights: [Key: CGFloat] = [:]
  private var geometry = TranscriptGeometry()
  private var model: TranscriptScroll?
  private var pending: TranscriptPosition?
  private var follow = ConversationFollow()
  private var placing = false
  private var dirty = false
  private var statusDirty = false
  private var lastBounds = CGRect.zero
  private var width: CGFloat = 0
  private var edgeState: [Bool] = []
  private var changedRows = Set<Key>()

  init() {
    super.init(frame: .zero)
    borderType = .noBorder
    drawsBackground = false
    hasVerticalScroller = true
    autohidesScrollers = true
    horizontalScrollElasticity = .none
    documentView = canvas
    contentView.postsBoundsChangedNotifications = true
    let center = NotificationCenter.default
    center.addObserver(self, selector: #selector(moved), name: NSView.boundsDidChangeNotification, object: contentView)
    center.addObserver(self, selector: #selector(started), name: NSScrollView.willStartLiveScrollNotification, object: self)
    center.addObserver(self, selector: #selector(ended), name: NSScrollView.didEndLiveScrollNotification, object: self)
  }

  required init?(coder: NSCoder) { nil }

  func detach() {
    NotificationCenter.default.removeObserver(self)
    model = nil
    for host in hosts.values { host.removeFromSuperview() }
    hosts.removeAll()
  }

  func update(_ next: TranscriptScroll) {
    if model == nil || model?.jump != next.jump {
      pending = TranscriptPosition(message: next.jump?.messageID, centered: true)
    } else if next.position.request != model?.position.request {
      pending = next.position
    }
    if model?.revision != next.revision || next.status != model?.status ||
      model?.jump != next.jump || model?.style != next.style {
      dirty = true
    }
    if model?.earlier != next.earlier || model?.later != next.later || model?.revision != next.revision {
      edgeState = []
    }
    model = next
    statusDirty = next.status
    if dirty || statusDirty || pending != nil || edgeState.isEmpty { needsLayout = true }
  }

  private var remaining: CGFloat { geometry.height - contentView.bounds.maxY }

  @objc private func started() {
    follow.transition(to: .interacting, distance: remaining)
  }

  @objc private func ended() {
    follow.transition(to: .idle, distance: remaining)
    needsLayout = true
  }

  @objc private func moved() {
    guard !placing, model != nil else { return }
    // Mouse wheels, keyboard scrolling and accessibility actions can move the
    // clip view without sending a live-scroll notification.
    let bounds = contentView.bounds
    if !follow.moving, bounds.size == lastBounds.size, bounds.minY != lastBounds.minY {
      follow = ConversationFollow(pinned: remaining <= 3)
    }
    needsLayout = true
  }

  override func layout() {
    guard !placing else { return }
    placing = true
    defer { placing = false }
    super.layout()
    guard let model else { return }
    let bounds = contentView.bounds
    let available = floor(min(bounds.width, model.column))
    guard available > 62, bounds.height > 0 else { return }
    let refresh = dirty || width != available
    let refreshStatus = statusDirty
    dirty = false
    statusDirty = false
    if width != available { heights.removeAll(); width = available }
    let old = geometry
    let gap = model.spacing
    if refresh {
      var keys = model.messages.map { Key.message($0.id) }
      if model.status { keys.append(.status) }
      geometry = TranscriptGeometry(keys: keys, heights: heights, spacing: gap)
    }
    guard !geometry.keys.isEmpty else { return }

    let command = pending
    pending = nil
    let target = command?.message.flatMap { geometry.keys.firstIndex(of: .message($0)) }
    if command != nil { follow = ConversationFollow(pinned: target == nil) }
    let bottom = follow.followsChanges && model.jump == nil
    let top = refresh ? geometry.anchoredOffset(from: old, top: bounds.minY) : bounds.minY
    let pivot = target ?? (bottom ? geometry.keys.count - 1 : geometry.index(at: top))
    var updated = false
    var keep = Set<Key>()

    func prepare(_ index: Int) -> CGFloat {
      let key = geometry.keys[index]
      keep.insert(key)
      let existing = hosts[key]
      let replace = refresh || (key == .status && refreshStatus)
      let host: NSHostingView<AnyView>
      if let existing, !replace {
        host = existing
      } else {
        let body = model.row(key == .status ? nil : index)
          .frame(width: available - 62)
          .fixedSize(horizontal: false, vertical: true)
          .onGeometryChange(for: CGFloat.self) { ceil($0.size.height) } action: { [weak self] value in
            guard let self, self.hosts[key] != nil, value != self.heights[key] else { return }
            self.changedRows.insert(key)
            self.needsLayout = true
          }
        if let existing {
          host = existing
          host.rootView = AnyView(body)
        } else {
          host = NSHostingView(rootView: AnyView(body))
          hosts[key] = host
          canvas.addSubview(host)
        }
      }
      let changed = changedRows.remove(key) != nil
      if replace || existing == nil || changed {
        let height = max(1, ceil(host.fittingSize.height))
        if heights[key] != height {
          heights[key] = height
          updated = true
        }
      }
      return heights[key] ?? 160
    }

    // Measure outwards from the reading position. The buffer is real content
    // outside the clip view, so a wheel event normally moves existing layers.
    let pivotHeight = prepare(pivot)
    let offset: CGFloat
    if target != nil {
      offset = command?.centered == true ? (bounds.height - pivotHeight) / 2 : 0
    } else if bottom {
      offset = bounds.height - 24 - pivotHeight
    } else {
      offset = geometry.origins[pivot] - top
    }
    var first = pivot, last = pivot
    var y = offset
    while first > 0 && y > -520 {
      first -= 1
      y -= prepare(first) + gap
    }
    y = offset + pivotHeight
    while last + 1 < geometry.keys.count && y < bounds.height + 520 {
      last += 1
      y += prepare(last) + gap
    }
    if updated {
      geometry = TranscriptGeometry(keys: geometry.keys, heights: heights, spacing: gap)
    }
    for key in hosts.keys where !keep.contains(key) {
      hosts.removeValue(forKey: key)?.removeFromSuperview()
    }
    let size = CGSize(width: bounds.width, height: max(bounds.height, geometry.height))
    if canvas.frame.size != size { canvas.setFrameSize(size) }
    for index in first...last {
      let key = geometry.keys[index]
      let frame = CGRect(x: floor((bounds.width - available) / 2) + 31, y: geometry.origins[index],
                         width: available - 62, height: heights[key] ?? 160)
      if hosts[key]?.frame != frame { hosts[key]?.frame = frame }
    }
    if bottom || command != nil || updated || refresh {
      let destination = bottom ? geometry.height - bounds.height : geometry.origins[pivot] - offset
      let limit = max(0, geometry.height - bounds.height)
      let clamped = min(limit, max(0, destination))
      if abs(clamped - contentView.bounds.minY) >= 0.5 && (!follow.moving || destination == clamped) {
        contentView.scroll(to: CGPoint(x: 0, y: clamped))
        reflectScrolledClipView(contentView)
      }
    }
    lastBounds = contentView.bounds
    let edges = [follow.pinned, model.earlier && contentView.bounds.minY < 850, model.later && remaining < 520]
    if edgeState != edges {
      edgeState = edges
      DispatchQueue.main.async { [weak self] in
        guard let self, self.edgeState == edges else { return }
        self.model?.onEdges(edges[0], edges[1], edges[2])
      }
    }
  }
}
