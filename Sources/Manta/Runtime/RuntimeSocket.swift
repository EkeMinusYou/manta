import Darwin
import Foundation

// One framed request per connection. Never replay a command after losing its reply.
struct RuntimeSocket {
  let root: URL
  var path: String { root.appendingPathComponent("runtime.sock").path }
  static let unavailable = MantaError("Manta Runtime に接続できません。実行状況を確認してから再試行してください。")

  private func endpoint(server: Bool) throws -> Int32 {
    var address = sockaddr_un()
    let bytes = Array(path.utf8) + [0]
    guard bytes.count <= MemoryLayout.size(ofValue: address.sun_path) else {
      throw MantaError("Runtime のソケットのパスが長すぎます。")
    }
    address.sun_family = sa_family_t(AF_UNIX)
    address.sun_len = UInt8(MemoryLayout<sockaddr_un>.size)
    withUnsafeMutableBytes(of: &address.sun_path) { $0.copyBytes(from: bytes) }
    let fd = socket(AF_UNIX, SOCK_STREAM, 0)
    guard fd >= 0 else { throw Self.unavailable }
    Self.configure(fd)
    let result = withUnsafePointer(to: &address) { pointer in
      pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) {
        let size = socklen_t(MemoryLayout<sockaddr_un>.size)
        return server ? bind(fd, $0, size) : Darwin.connect(fd, $0, size)
      }
    }
    guard result == 0 else {
      close(fd)
      throw Self.unavailable
    }
    return fd
  }

  private static func configure(_ fd: Int32) {
    _ = fcntl(fd, F_SETFD, FD_CLOEXEC)
    var flag: Int32 = 1
    setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &flag, socklen_t(MemoryLayout.size(ofValue: flag)))
    var timeout = timeval(tv_sec: 10, tv_usec: 0)
    for option in [SO_RCVTIMEO, SO_SNDTIMEO] {
      setsockopt(fd, SOL_SOCKET, option, &timeout, socklen_t(MemoryLayout<timeval>.size))
    }
  }

  private static func sameUser(_ fd: Int32) -> Bool {
    var uid: uid_t = 0
    var gid: gid_t = 0
    return getpeereid(fd, &uid, &gid) == 0 && uid == geteuid()
  }

  static var executable: String { Bundle.main.executableURL!.resolvingSymlinksInPath().path }

  private static func isApp(_ fd: Int32, path: String) -> Bool {
    var pid: pid_t = 0
    var length = socklen_t(MemoryLayout<pid_t>.size)
    var buffer = [CChar](repeating: 0, count: 4096)
    guard sameUser(fd), getsockopt(fd, SOL_LOCAL, LOCAL_PEERPID, &pid, &length) == 0,
      proc_pidpath(pid, &buffer, UInt32(buffer.count)) > 0
    else { return false }
    guard let canonical = realpath(path, nil) else { return false }
    defer { free(canonical) }
    return String(cString: buffer) == String(cString: canonical)
  }

  func prepareDirectory() throws {
    try FileManager.default.createDirectory(
      at: root, withIntermediateDirectories: true,
      attributes: [.posixPermissions: 0o700])
  }

  func acquire(_ name: String) throws -> Int32 {
    let lock = open(
      root.appendingPathComponent(name).path,
      O_CREAT | O_RDWR | O_CLOEXEC | O_NOFOLLOW | O_EXLOCK | O_NONBLOCK, 0o600)
    guard lock >= 0 else { throw Self.unavailable }
    return lock
  }

  func listenExclusively() throws -> (fd: Int32, lock: Int32) {
    try prepareDirectory()
    let lock = try acquire("runtime.lock")
    do {
      var info = stat()
      if lstat(path, &info) == 0 {
        guard info.st_mode & S_IFMT == S_IFSOCK, info.st_uid == geteuid(), unlink(path) == 0
        else { throw Self.unavailable }
      }
      let fd = try endpoint(server: true)
      guard chmod(path, 0o600) == 0, listen(fd, 16) == 0 else {
        close(fd)
        throw Self.unavailable
      }
      // Keep the lock until exit or exec. Only the lock owner may recover stores.
      return (fd, lock)
    } catch {
      close(lock)
      throw error
    }
  }

  func serve(
    _ listener: Int32, app: String, handle: @escaping @MainActor (RuntimeRequest) -> RuntimeReply
  ) {
    DispatchQueue.global(qos: .userInitiated).async {
      while true {
        let fd = accept(listener, nil, nil)
        if fd < 0 {
          if errno == EINTR { continue }
          return
        }
        Self.configure(fd)
        guard Self.isApp(fd, path: app) else {
          close(fd)
          continue
        }
        DispatchQueue.global(qos: .userInitiated).async {
          defer { close(fd) }
          do {
            let request: RuntimeRequest = try Self.readFrame(fd)
            let reply = DispatchQueue.main.sync { handle(request) }
            try Self.writeFrame(reply, fd)
          } catch { return }
        }
      }
    }
  }

  func exchange(_ request: RuntimeRequest) throws -> RuntimeReply {
    let fd = try endpoint(server: false)
    defer { close(fd) }
    guard Self.isApp(fd, path: binary.resolvingSymlinksInPath().path) else {
      throw Self.unavailable
    }
    try Self.writeFrame(request, fd)
    return try Self.readFrame(fd)
  }

  private static let limit = 256 * 1024 * 1024

  private static func readFrame<T: Decodable>(_ fd: Int32) throws -> T {
    func receive(_ count: Int) throws -> Data {
      var data = Data(count: count)
      try data.withUnsafeMutableBytes { bytes in
        var offset = 0
        while offset < count {
          let n = read(fd, bytes.baseAddress! + offset, count - offset)
          if n < 0 && errno == EINTR { continue }
          guard n > 0 else { throw unavailable }
          offset += n
        }
      }
      return data
    }
    let size = try receive(4).withUnsafeBytes { Int($0.loadUnaligned(as: UInt32.self).bigEndian) }
    guard size > 0, size <= limit else { throw unavailable }
    return try PropertyListDecoder().decode(T.self, from: receive(size))
  }

  private static func writeFrame<T: Encodable>(_ value: T, _ fd: Int32) throws {
    let data = try PropertyListEncoder().encode(value)
    guard data.count <= limit else { throw unavailable }
    let header = withUnsafeBytes(of: UInt32(data.count).bigEndian) { Data($0) }
    for block in [header, data] {
      try block.withUnsafeBytes { bytes in
        var offset = 0
        while offset < bytes.count {
          let n = write(fd, bytes.baseAddress! + offset, bytes.count - offset)
          if n < 0 && errno == EINTR { continue }
          guard n > 0 else { throw unavailable }
          offset += n
        }
      }
    }
  }
}
