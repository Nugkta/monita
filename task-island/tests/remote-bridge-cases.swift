import Foundation

@main
struct RemoteBridgeCases {
    @MainActor static func main() throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let model = LiveModel(stateDirectory: directory, persist: false)
        let thread = "11111111-1111-4111-8111-111111111111"
        let url = "codex://threads/\(thread)?hostId=remote-control%3Aenv_fixture"
        let result = "result:22222222-2222-4222-8222-222222222222"
        var completions = 0
        model.onAttentionEvent = { event in
            precondition(event == .completed, "Remote activity triggered an input alert")
            completions += 1
        }

        func check(_ stage: String, _ state: LiveState, age: Double = 0, reason: String? = nil) throws {
            guard let line = readLine() else { fatalError("Missing snapshot for \(stage)") }
            precondition(!line.contains("PRIVATE_BODY"), "Log body leaked into the bridge")
            let snapshot = try JSONDecoder().decode(LiveSnapshot.self, from: Data(line.utf8))
            model.apply(snapshot, nowMs: snapshot.generatedAt)
            guard !model.isStale, model.tasks.count == 1, let task = model.tasks.first else {
                fatalError("Expected one accepted remote task at \(stage)")
            }
            precondition(task.id == "codex:" + thread && task.sourceURL == url && LiveModel.canOpen(task), stage)
            precondition(task.state == state && model.displayState(task) == state, stage)
            precondition(task.observedAt == snapshot.generatedAt - age && task.availabilityReason == reason, stage)
            precondition(model.count(.running) == (state == .running ? 1 : 0), stage)
            precondition(model.recentActivity == (state == .unknown ? [task] : []), stage)
            let finished = state == .review
            precondition(task.resultKey == (finished ? result : nil), stage)
            precondition(model.pendingResults.count == (finished ? 1 : 0) && completions == model.pendingResults.count, stage)
            if finished {
                precondition(model.pendingResults.first?.task.resultKey == result &&
                             model.pendingResults.first?.task.sourceURL == url, stage)
            }
        }

        try check("Accepted start", .running)
        try check("90 seconds", .running, age: 90_000)
        try check("Expired", .unknown, age: 90_001, reason: "stale-cache")
        try check("Fresh activity", .running)
        try check("Disconnected", .unknown, age: 1_000, reason: "remote-disconnected")
        try check("Resumed", .running)
        try check("Unrelated completion", .running, age: 1_000)
        try check("Matching completion", .review)
        try check("Repeated completion", .review, age: 1_000)
        precondition(readLine() == nil, "Unexpected extra bridge snapshot")
        print("PASS: Remote Codex activity, expiry, reconnect and one review across the TypeScript and Swift bridge.")
    }
}
