import Foundation
import Testing
@testable import Manta

struct TransportImageTests {
    private static let png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC"

    @Test func codexSendsLocalImagesInOrder() throws {
        let fixture = try Fixture()
        defer { fixture.remove() }
        let secondImage = fixture.root.appendingPathComponent("second.png")
        try Data(contentsOf: fixture.image).write(to: secondImage)
        let request = try fixture.run(provider: .codex, prompt: "Describe the images.", images: [fixture.image, secondImage], script: #"""
        IFS= read -r initialize
        printf '%s\n' '{"id":1,"result":{}}'
        IFS= read -r initialized
        IFS= read -r start
        printf '%s\n' '{"id":2,"result":{"thread":{"id":"test"}}}'
        IFS= read -r turn
        printf '%s\n' "$turn" > request.json
        printf '%s\n' '{"id":3,"result":{"turn":{"id":"turn"}}}'
        printf '%s\n' '{"method":"turn/completed","params":{"threadId":"test","turn":{"status":"completed"}}}'
        """#)
        let input = try #require(dict(request["params"])["input"] as? [WireObject])
        #expect(input.map { str($0["type"]) } == ["text", "localImage", "localImage"])
        #expect(input.first?["text"] as? String == "Describe the images.")
        #expect(input.compactMap { $0["path"] as? String } == [fixture.image.path, secondImage.path])
    }

    @Test func claudeSendsAnImageOnlyMessage() throws {
        let fixture = try Fixture()
        defer { fixture.remove() }
        let request = try fixture.run(provider: .claude, prompt: "", images: [fixture.image], script: #"""
        IFS= read -r initialize
        id=$(printf '%s' "$initialize" | /usr/bin/sed -E 's/.*"request_id":"([^"]+)".*/\1/')
        printf '{"type":"control_response","response":{"request_id":"%s","subtype":"success"}}\n' "$id"
        IFS= read -r message
        printf '%s\n' "$message" > request.json
        printf '%s\n' '{"type":"result","subtype":"success","session_id":"test"}'
        """#)
        let message = dict(request["message"])
        let content = try #require(message["content"] as? [WireObject])
        #expect(content.map { str($0["type"]) } == ["image"])
        let source = dict(content.first?["source"])
        #expect(source["type"] as? String == "base64")
        #expect(source["media_type"] as? String == "image/png")
        #expect(source["data"] as? String == Self.png)
    }

    @Test(arguments: [true, false, nil] as [Bool?])
    func acpFollowsImageCapability(_ capability: Bool?) throws {
        let fixture = try Fixture()
        defer { fixture.remove() }
        let capabilities = capability.map { #"{"promptCapabilities":{"image":\#($0)}}"# } ?? "{}"
        let request = try fixture.run(provider: .go, prompt: "Describe the image.", images: [fixture.image], script: #"""
        IFS= read -r initialize
        printf '%s\n' '{"id":1,"result":{"agentInfo":{"name":"OpenCode","version":"2.6.3"},"agentCapabilities":\#(capabilities)}}'
        IFS= read -r session
        printf '%s\n' '{"id":2,"result":{"sessionId":"test"}}'
        IFS= read -r model
        printf '%s\n' '{"id":3,"result":{"configOptions":[{"id":"model","currentValue":"opencode-go/kimi-k3"}]}}'
        IFS= read -r prompt
        printf '%s\n' "$prompt" > request.json
        printf '%s\n' '{"id":4,"result":{"stopReason":"end_turn"}}'
        """#)
        let blocks = try #require(dict(request["params"])["prompt"] as? [WireObject])
        #expect(blocks.first?["text"] as? String == "Describe the image.")
        if capability == true {
            #expect(blocks.map { str($0["type"]) } == ["text", "image"])
            #expect(blocks.last?["mimeType"] as? String == "image/png")
            #expect(blocks.last?["data"] as? String == Self.png)
        } else {
            #expect(blocks.map { str($0["type"]) } == ["text", "text"])
            let fallback = str(blocks.last?["text"])
            #expect(fallback.hasSuffix(fixture.image.path))
            #expect(blocks.last?["data"] == nil)
        }
    }

    @Test func rejectsInvalidImageBeforeStartingAgent() throws {
        let fixture = try Fixture()
        defer { fixture.remove() }
        try Data("not a PNG".utf8).write(to: fixture.image)
        #expect(throws: AgentFailure.self) {
            try fixture.run(provider: .codex, prompt: "", images: [fixture.image], script: "touch started; exit 1")
        }
        #expect(!FileManager.default.fileExists(atPath: fixture.root.appendingPathComponent("started").path))
    }

    private struct Fixture {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        var image: URL { root.appendingPathComponent("添付 画像.png") }

        init() throws {
            let png = try #require(Data(base64Encoded: TransportImageTests.png))
            try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
            do {
                try png.write(to: image)
            } catch {
                remove()
                throw error
            }
        }

        func remove() {
            try? FileManager.default.removeItem(at: root)
        }

        func run(provider: Provider, prompt: String, images: [URL], script: String) throws -> WireObject {
            let cli = root.appendingPathComponent("fixture")
            try ("#!/bin/sh\nset -eu\n" + script + "\n").write(to: cli, atomically: true, encoding: .utf8)
            try FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: cli.path)
            let account = Account(provider: provider, name: "test")
            try FileManager.default.createDirectory(at: AgentRun.accountDirectory(account, home: root),
                                                    withIntermediateDirectories: true)
            try AgentRun().run(account: account, home: root, cwd: root, choice: Choice(accountID: account.id),
                               session: nil, prompt: prompt, executable: cli, images: images) { _ in }
            let request = try Data(contentsOf: root.appendingPathComponent("request.json"))
            return dict(try JSONSerialization.jsonObject(with: request))
        }
    }
}
