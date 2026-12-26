import Darwin
import Foundation

// Driver for playback-proxy-relisten.test.ts: the real `PlaybackHttpServer` loses its listening socket the way a
// suspended app does (the listener is never told), then `checkListening()` runs as it does when the app comes back.
// Prints one JSON line with what a client got at the same URL before the loss, during it, and after the check.

final class OneSegmentFetcher: ChunkFetcher {
  func getObject(_ key: String) throws -> Data { Data("segment \(key)".utf8) }
  func prefetch(_ key: String) throws {}
  func shutdown() {}
}

/// The response body of one GET, or nil when nothing accepts the connection.
func get(port: UInt16, path: String) -> String? {
  let fd = socket(AF_INET, SOCK_STREAM, 0)
  defer { close(fd) }
  var timeout = timeval(tv_sec: 2, tv_usec: 0)
  setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &timeout, socklen_t(MemoryLayout<timeval>.size))
  var addr = sockaddr_in()
  addr.sin_family = sa_family_t(AF_INET)
  addr.sin_port = port.bigEndian
  addr.sin_addr.s_addr = inet_addr("127.0.0.1")
  let rc = withUnsafePointer(to: &addr) {
    $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { connect(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) }
  }
  guard rc == 0 else { return nil }
  let req = "GET \(path) HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n"
  _ = req.withCString { send(fd, $0, strlen($0), 0) }
  var data = Data()
  var buf = [UInt8](repeating: 0, count: 4096)
  while true {
    let n = recv(fd, &buf, buf.count, 0)
    if n <= 0 { break }
    data.append(contentsOf: buf[0..<n])
  }
  let text = String(decoding: data, as: UTF8.self)
  return text.range(of: "\r\n\r\n").map { String(text[$0.upperBound...]) }
}

/// Stops every socket of this process listening on `port`; how many there were. A listener is the socket bound to
/// `port` that has no peer (macOS does not support reading SO_ACCEPTCONN). It is disconnected, not closed:
/// Network.framework guards the descriptor, and the system kills a process that closes it; `shutdown` leaves it serving.
func killListeningSocket(port: UInt16) -> Int {
  var killed = 0
  for fd in 0..<Int32(getdtablesize()) {
    var addr = sockaddr_in()
    var addrLen = socklen_t(MemoryLayout<sockaddr_in>.size)
    let rc = withUnsafeMutablePointer(to: &addr) {
      $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { getsockname(fd, $0, &addrLen) }
    }
    guard rc == 0, UInt16(bigEndian: addr.sin_port) == port else { continue }
    var peer = sockaddr_storage()
    var peerLen = socklen_t(MemoryLayout<sockaddr_storage>.size)
    let connected = withUnsafeMutablePointer(to: &peer) {
      $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { getpeername(fd, $0, &peerLen) }
    }
    guard connected != 0, errno == ENOTCONN else { continue }
    precondition(disconnectx(fd, sae_associd_t(SAE_ASSOCID_ANY), sae_connid_t(SAE_CONNID_ANY)) == 0, "disconnectx: \(errno)")
    killed += 1
  }
  return killed
}

let server = PlaybackHttpServer(fetcher: OneSegmentFetcher())
try server.start()
let port = server.port
let path = "/playback/object/seg-1.m4s"
let before = get(port: port, path: path)
let killed = killListeningSocket(port: port)
Thread.sleep(forTimeInterval: 0.5)
let lost = get(port: port, path: path)
server.checkListening()
var after: String?
let deadline = Date().addingTimeInterval(10)
while after == nil && Date() < deadline {
  Thread.sleep(forTimeInterval: 0.1)
  after = get(port: port, path: path)
}
// A check while the server answers must leave it serving.
server.checkListening()
Thread.sleep(forTimeInterval: 1.5)
let healthy = get(port: port, path: path)
let report: [String: Any] = [
  "killed": killed, "before": before ?? NSNull(), "lost": lost ?? NSNull(), "after": after ?? NSNull(),
  "healthy": healthy ?? NSNull(), "samePort": server.port == port,
]
print(String(decoding: try JSONSerialization.data(withJSONObject: report), as: UTF8.self))
server.stop()
