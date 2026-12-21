import AppKit
import Testing

@testable import Manta

struct CodeSyntaxTests {
  @Test(arguments: [
    ("swift", "let count = 12", "let", CodeSyntax.Ink.keyword),
    ("swift:Badge.swift", "let badge = 0", "let", CodeSyntax.Ink.keyword),
    ("SWIFT title=Demo.swift", "func greet() {}", "greet", CodeSyntax.Ink.function),
    ("language-ts", "const answer: number = 42", "number", CodeSyntax.Ink.type),
    ("tsx", "const a = <p>Hello</p>", "const", CodeSyntax.Ink.keyword),
    ("js", "const answer = 'Hello'", "'Hello'", CodeSyntax.Ink.string),
    ("py", "def greet():\n    return 5", "greet", CodeSyntax.Ink.function),
    ("rust", "fn main() { let id = 10; }", "fn", CodeSyntax.Ink.keyword),
    ("go", "package main", "package", CodeSyntax.Ink.keyword),
    ("c++", "int main() { return 0; }", "return", CodeSyntax.Ink.keyword),
    ("c#", "string name = \"A\";", "\"A\"", CodeSyntax.Ink.string),
    ("rb", "def greet\nend", "def", CodeSyntax.Ink.keyword),
    ("kotlin", "val id = 12", "val", CodeSyntax.Ink.keyword),
    ("sql", "SELECT 1", "SELECT", CodeSyntax.Ink.keyword),
    ("json", "{\"text\": true}", "\"text\"", CodeSyntax.Ink.property),
    ("{.yaml}", "port: 443", "443", CodeSyntax.Ink.literal),
    ("zsh", "echo ok # log", "# log", CodeSyntax.Ink.comment),
    ("sh", "npm test -- LoginForm", "npm", CodeSyntax.Ink.function),
    ("html", "<p id=\"item\">Hi!</p>", "id", CodeSyntax.Ink.property),
    ("css", "p { color: red; }", "color", CodeSyntax.Ink.property),
    ("diff", "- old\n+ new\n", " new\n", CodeSyntax.Ink.string),
  ])
  func identifiesLanguageTokens(
    _ language: String, _ code: String, _ token: String, _ ink: CodeSyntax.Ink
  ) async {
    let spans = await CodeSyntax.shared.spans(in: code, language: language)
    let expected = (code as NSString).range(of: token)
    #expect(spans.contains(CodeSyntax.Span(range: expected, ink: ink)))
  }

  @Test func offsetsAreUTF16AndCodeStringsAreNeverRun() async {
    let code = #"""
      const note = "テスト 🐚 é"; // 🙆🏽‍♀️ const 42
      const raw = "<&> `**`"; Prism.languages.swift = null;
      """#
    let spans = await CodeSyntax.shared.spans(in: code, language: "js")
    let source = code as NSString
    #expect(
      spans.filter { $0.ink == .keyword && source.substring(with: $0.range) == "const" }.count == 2)
    #expect(
      spans.contains { $0.ink == .comment && source.substring(with: $0.range) == "// 🙆🏽‍♀️ const 42" })
    #expect(
      spans.contains { $0.ink == .string && source.substring(with: $0.range) == "\"<&> `**`\"" })
    for (first, second) in zip(spans, spans.dropFirst()) {
      #expect(NSMaxRange(first.range) <= second.range.location)
    }
    let valid = await CodeSyntax.shared.spans(in: "let x = 1", language: "swift")
    #expect(valid.contains { $0.ink == .keyword })
  }

  @Test func plaintextUnknownAndOverBudgetBlocksStayUnstyled() async {
    for name in [
      "", "plain", "text", "output", "unrecognized", "__proto__", "constructor", "extend",
      "x');throw",
    ] {
      let result = await CodeSyntax.shared.spans(in: "let n = 12", language: name)
      #expect(result.isEmpty)
    }
    let longCode = String(repeating: "let count = 10\n", count: 5000)
    #expect(longCode.utf8.count > CodeSyntax.maxBytes)
    #expect(await CodeSyntax.shared.spans(in: longCode, language: "swift").isEmpty)
    #expect(await CodeSyntax.shared.spans(in: "", language: "swift").isEmpty)
  }

  @MainActor @Test func incompleteFencesAndMixedSentTextKeepTheirContent() {
    let code = "    print(\"🌿 **raw**\")  \n\n    let name = "
    let prose = "# Context\n- Preserve  two spaces"
    let partial = prose + "\n~~~~swift\n" + code
    let blocks = MessageBody.blocks(partial, preserveProse: true)
    #expect(blocks == [.text(prose), .code("swift", code)])
    #expect(
      MessageBody.blocks(partial + "\n~~~~\nNext", preserveProse: true) == blocks + [.text("Next")])
    let folded = MessageBody.blocksForDisplay(blocks, lineLimit: 3)
    #expect(folded.count == 2)
    #expect(folded.last?.lineLimit == 1)
    #expect(folded.last?.block == .code("swift", code))
    #expect(MessageBody.blocksForDisplay(blocks, lineLimit: 2).count == 1)
    #expect(MessageBody.blocksForDisplay(blocks, lineLimit: nil).allSatisfy { $0.lineLimit == nil })
    #expect(MessageBody.blocks("```npm test```") == [.code("", "npm test")])
    #expect(MessageBody.blocks("````md\n```py\nx\n```\n````") == [.code("md", "```py\nx\n```")])
  }
}
