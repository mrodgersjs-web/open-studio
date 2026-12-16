import Foundation
import Network

/// Raw TCP reachability check. Unlike URLSession it is not subject to App Transport Security,
/// and unlike WKWebView it reports a refused or unroutable connection quickly.
enum TCPProbe {
    enum Outcome: Sendable, Equatable {
        case reachable(ms: Int)
        case unreachable(String)
    }

    static func probe(_ base: URL, timeout: TimeInterval = 4) async -> Outcome {
        guard let host = base.host else { return .unreachable("No host in address") }
        let defaultPort = base.scheme?.lowercased() == "https" ? 443 : 80
        guard let port = NWEndpoint.Port(rawValue: UInt16(base.port ?? defaultPort)) else {
            return .unreachable("Invalid port")
        }
        let start = ContinuousClock.now
        return await withCheckedContinuation { (cont: CheckedContinuation<Outcome, Never>) in
            let connection = NWConnection(host: NWEndpoint.Host(host), port: port, using: .tcp)
            let gate = OnceGate()
            @Sendable func finish(_ outcome: Outcome) {
                guard gate.claim() else { return }
                connection.cancel()
                cont.resume(returning: outcome)
            }
            connection.stateUpdateHandler = { state in
                switch state {
                case .ready:
                    let d = ContinuousClock.now - start
                    let ms = Int(d.components.seconds * 1000 + d.components.attoseconds / 1_000_000_000_000_000)
                    finish(.reachable(ms: ms))
                case .failed(let error):
                    finish(.unreachable(describe(error)))
                case .waiting(let error):
                    // Refused / no route: surface now instead of waiting for the system to retry.
                    finish(.unreachable(describe(error)))
                default: break
                }
            }
            connection.start(queue: .global(qos: .userInitiated))
            DispatchQueue.global().asyncAfter(deadline: .now() + timeout) {
                finish(.unreachable("No answer within \(Int(timeout)) seconds"))
            }
        }
    }

    private static func describe(_ error: NWError) -> String {
        switch error {
        case .posix(let code):
            switch code {
            case .ECONNREFUSED: return "Connection refused (nothing is listening there)"
            case .EHOSTUNREACH, .ENETUNREACH: return "No route to host"
            case .ETIMEDOUT: return "Connection timed out"
            default: return "Network error: \(code)"
            }
        default: return error.localizedDescription
        }
    }
}

/// Thread-safe one-shot flag.
final class OnceGate: @unchecked Sendable {
    private let lock = NSLock()
    private var done = false
    func claim() -> Bool {
        lock.lock(); defer { lock.unlock() }
        if done { return false }
        done = true
        return true
    }
}
