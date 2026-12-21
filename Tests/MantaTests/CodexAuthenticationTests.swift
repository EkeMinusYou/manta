import Foundation
import Testing

@testable import Manta

struct CodexAuthenticationTests {
    @Test func logsInBeforeResumingAndAnswersRefreshDuringRun() throws {
        var reads = 0
        let authentication = CodexAuthentication {
            reads += 1
            return ["accessToken": "fixture-\(reads)", "chatgptAccountId": "fixture-account"]
        }
        try withWire(#"""
            IFS= read -r resume
            case "$resume" in *'"method":"thread/resume"'*'"threadId":"saved"'*) ;; *) exit 4 ;; esac
            printf '%s\n' '{"id":"first","method":"account/chatgptAuthTokens/refresh","params":{"reason":"unauthorized","previousAccountId":"fixture-account"}}'
            IFS= read -r refresh
            case "$refresh" in *'"id":"first"'*'"accessToken":"fixture-2"'*'"chatgptAccountId":"fixture-account"'*) ;; *) exit 5 ;; esac
            printf '%s\n' '{"id":3,"result":{"thread":{"id":"saved"}}}'
            IFS= read -r turn
            case "$turn" in *'"method":"turn/start"'*) ;; *) exit 6 ;; esac
            printf '%s\n' '{"id":4,"result":{"turn":{"id":"turn"}}}'
            printf '%s\n' '{"id":9,"method":"account/chatgptAuthTokens/refresh","params":{"reason":"unauthorized"}}'
            IFS= read -r refresh
            case "$refresh" in *'"id":9'*'"accessToken":"fixture-3"'*'"chatgptAccountId":"fixture-account"'*) ;; *) exit 7 ;; esac
            printf '%s\n' '{"method":"item/agentMessage/delta","params":{"threadId":"saved","itemId":"answer","delta":"Ready"}}'
            printf '%s\n' '{"method":"turn/completed","params":{"threadId":"saved","turn":{"status":"completed"}}}'
            """#) { wire in
            var answer = ""
            try CodexTurn(wire: wire, authentication: authentication) { event in
                if case .text(let text) = event { answer += text }
            }.run(cwd: FileManager.default.temporaryDirectory, choice: Choice(), session: "saved", prompt: "Hello")
            #expect(answer == "Ready")
        }
        #expect(reads == 3)
        #expect(CodexAuthentication.arguments(linked: true) == ["-c", #"cli_auth_credentials_store="ephemeral""#, "app-server"])
    }

    enum RefreshFailure: CaseIterable {
        case missing, changed, unchanged
    }

    @Test(arguments: RefreshFailure.allCases)
    func stopsWhenSourceCannotSupplyFreshTokens(_ failure: RefreshFailure) throws {
        var reads = 0
        let authentication = CodexAuthentication {
            reads += 1
            if reads == 1 || failure == .unchanged {
                return ["accessToken": "fixture-1", "chatgptAccountId": "fixture-account"]
            }
            if failure == .changed {
                return ["accessToken": "fixture-2", "chatgptAccountId": "other-account"]
            }
            throw AgentFailure(message: "synthetic-secret")
        }

        try withWire(#"""
            IFS= read -r start
            printf '%s\n' '{"id":8,"method":"account/chatgptAuthTokens/refresh","params":{"previousAccountId":"fixture-account"}}'
            IFS= read -r refresh
            case "$refresh" in *'"error"'*'"id":8'*) ;; *) exit 4 ;; esac
            printf '%s\n' '{"id":3,"result":{"thread":{"id":"saved"}}}'
            """#) { wire in
            do {
                try CodexTurn(wire: wire, authentication: authentication) { _ in }
                    .run(cwd: FileManager.default.temporaryDirectory, choice: Choice(), session: nil, prompt: "Hello")
                Issue.record("Expected the run to stop during authentication")
            } catch let error as CodexAuthentication.Failure {
                #expect(error == (failure == .changed ? .accountChanged : .refresh))
                #expect(!error.localizedDescription.contains("synthetic-secret"))
            }
        }
        #expect(reads == 2)
    }

    private func withWire(_ script: String, test: (AgentWire) throws -> Void) throws {
        let login = #"""
            IFS= read -r initialize
            case "$initialize" in *'"method":"initialize"'*'"experimentalApi":true'*) ;; *) exit 1 ;; esac
            printf '%s\n' '{"id":1,"result":{}}'
            IFS= read -r initialized
            case "$initialized" in *'"method":"initialized"'*) ;; *) exit 2 ;; esac
            IFS= read -r login
            case "$login" in *'"method":"account/login/start"'*'"accessToken":"fixture-1"'*'"chatgptAccountId":"fixture-account"'*'"type":"chatgptAuthTokens"'*) ;; *) exit 3 ;; esac
            printf '%s\n' '{"id":2,"result":{"type":"chatgptAuthTokens"}}'
            """#
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/bin/sh")
        process.arguments = ["-eu", "-c", login + "\n" + script]
        let wire = AgentWire(process: process)
        try process.run()
        defer {
            wire.close()
            if process.isRunning { process.terminate() }
            process.waitUntilExit()
        }
        try test(wire)
    }
}
