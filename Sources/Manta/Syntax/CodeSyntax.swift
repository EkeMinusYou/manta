import Foundation
import JavaScriptCore

actor CodeSyntax {
  static let shared = CodeSyntax()
  static let maxBytes = 64 * 1024

  enum Ink: String, Sendable {
    case keyword, function, type, literal, string, property, comment
  }

  struct Span: Equatable, Sendable {
    let range: NSRange
    let ink: Ink
  }

  private lazy var tokenize = Self.makeTokenizer()

  private static func language(_ info: String) -> String {
    let name =
      info.prefix(128).split(
        maxSplits: 1, whereSeparator: { $0.isWhitespace || $0 == "," || $0 == ":" }
      ).first ?? ""
    var id = name.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "{}."))
    if id.hasPrefix("language-") { id.removeFirst("language-".count) }
    switch id {
    case "c++", "cc", "cxx", "hpp": return "cpp"
    case "c#": return "csharp"
    case "f#": return "fsharp"
    case "objective-c", "obj-c": return "objectivec"
    case "zsh": return "bash"
    case "console", "terminal": return "shell-session"
    case "ps1", "pwsh": return "powershell"
    case "bat", "cmd": return "batch"
    case "python3", "py3": return "python"
    case "golang": return "go"
    case "rs": return "rust"
    case "javascriptreact": return "jsx"
    case "typescriptreact": return "tsx"
    case "vue", "svelte": return "markup"
    case "postgres", "postgresql", "mysql", "sqlite": return "sql"
    case "jsonc": return "json5"
    case "proto": return "protobuf"
    case "make": return "makefile"
    case "terraform", "tf": return "hcl"
    case "patch": return "diff"
    case "txt", "text", "plain", "plaintext", "log", "output": return ""
    default: return id
    }
  }

  func spans(in source: String, language: String) -> [Span] {
    let name = Self.language(language)
    guard !Task.isCancelled, !name.isEmpty, !source.isEmpty, source.utf8.count <= Self.maxBytes,
      let tokenize, let context = tokenize.context
    else { return [] }
    defer { context.exception = nil }
    guard
      let groups = tokenize.call(withArguments: [source, name])?.toDictionary() as? [String: [Int]],
      !Task.isCancelled
    else { return [] }
    let length = source.utf16.count
    var result = [Span]()
    for (key, pairs) in groups {
      guard let ink = Ink(rawValue: key), pairs.count.isMultiple(of: 2) else { return [] }
      for index in stride(from: 0, to: pairs.count, by: 2) {
        let start = pairs[index]
        let count = pairs[index + 1]
        guard start >= 0, count > 0, count <= length - start else { return [] }
        result.append(Span(range: NSRange(location: start, length: count), ink: ink))
      }
    }
    return result.sorted { $0.range.location < $1.range.location }
  }

  private static func makeTokenizer() -> JSValue? {
    let resource: URL?
    if Bundle.main.bundleURL.pathExtension == "app" {
      resource = Bundle.main.url(
        forResource: "prism.min", withExtension: "js", subdirectory: "Prism")
    } else {
      #if SWIFT_PACKAGE
        resource = Bundle.module.url(
          forResource: "prism.min", withExtension: "js", subdirectory: "Prism")
      #else
        // The static preview script compiles these sources directly with swiftc.
        resource = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
          .appendingPathComponent("Prism/prism.min.js")
      #endif
    }
    guard let resource, let script = try? String(contentsOf: resource, encoding: .utf8),
      let context = JSContext()
    else { return nil }
    context.evaluateScript(script)
    guard context.exception == nil else { return nil }
    return context.evaluateScript(adapter)
  }

  private static let adapter = #"""
    (() => {
      const roles = Object.create(null)
      function group(role, names) {
        for (const name of names.split(" ")) roles[name] = role
      }
      group("keyword", "keyword atrule important deleted tag directive")
      group("function", "function function-definition function-variable selector command")
      group("type", "class-name class builtin type namespace annotation decorator")
      group("literal", "number boolean constant symbol null char entity")
      group("string", "string regex attr-value inserted url heredoc cdata")
      group("property", "property attr-name variable parameter key flag option")
      group("comment", "comment prolog doctype hashbang")
      return (code, language) => {
        const grammar = Prism.languages[language]
        if (!Object.hasOwn(Prism.languages, language) || !grammar || typeof grammar !== "object") return {}
        const env = { language, grammar, code }
        Prism.hooks.run("before-tokenize", env)
        env.tokens = Prism.tokenize(env.code, env.grammar)
        Prism.hooks.run("after-tokenize", env)
        const groups = Object.create(null)
        let offset = 0
        function visit(token, inherited) {
          if (typeof token === "string") {
            if (!code.startsWith(token, offset)) throw new Error("Unexpected token text")
            if (inherited && token.length) (groups[inherited] ||= []).push(offset, token.length)
            offset += token.length
          } else if (Array.isArray(token)) {
            for (const child of token) visit(child, inherited)
          } else {
            const aliases = [].concat(token.alias || [])
            const role = roles[token.type] || aliases.map(alias => roles[alias]).find(Boolean)
            visit(token.content, role || inherited)
          }
        }
        visit(env.tokens)
        return offset === code.length ? groups : {}
      }
    })()
    """#
}
