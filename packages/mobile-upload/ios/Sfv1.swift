import CryptoKit
import Foundation

/// Seals one SFV1 media object, byte for byte the format of `packages/media-crypto/src/format.ts`:
/// "SFV1" | salt(16) | nonce(12) | AES-256-GCM(u32LE length | u16LE padding length | data | padding) | tag(16).
enum Sfv1 {
  private static let magic = Data("SFV1".utf8)

  static func seal(libraryKey: Data, data: Data, maxPadding: Int) throws -> Data {
    guard libraryKey.count == 32 else { throw UploadError("media_key_missing") }
    guard (0...0xffff).contains(maxPadding) else { throw UploadError("media_object_padding_invalid") }
    let paddingBytes = Int.random(in: 0...maxPadding)
    let padding = paddingBytes == 0 ? Data() : randomBytes(paddingBytes)
    var plain = Data(capacity: 6 + data.count + padding.count)
    withUnsafeBytes(of: UInt32(data.count).littleEndian) { plain.append(contentsOf: $0) }
    withUnsafeBytes(of: UInt16(padding.count).littleEndian) { plain.append(contentsOf: $0) }
    plain.append(data)
    plain.append(padding)

    let salt = randomBytes(16)
    let nonce = AES.GCM.Nonce()
    let master = derive(SymmetricKey(data: libraryKey), salt: Data("sf-media-master-salt".utf8), info: "sf-media-master")
    let box = try AES.GCM.seal(
      plain, using: derive(master, salt: salt, info: "sf-media-v1"), nonce: nonce, authenticating: magic)
    var out = Data(capacity: magic.count + salt.count + 12 + plain.count + 16)
    out.append(magic)
    out.append(salt)
    out.append(contentsOf: nonce)
    out.append(box.ciphertext)
    out.append(box.tag)
    return out
  }

  private static func derive(_ key: SymmetricKey, salt: Data, info: String) -> SymmetricKey {
    HKDF<SHA256>.deriveKey(inputKeyMaterial: key, salt: salt, info: Data(info.utf8), outputByteCount: 32)
  }

  private static func randomBytes(_ count: Int) -> Data {
    var bytes = Data(count: count)
    let status = bytes.withUnsafeMutableBytes { SecRandomCopyBytes(kSecRandomDefault, count, $0.baseAddress!) }
    precondition(status == errSecSuccess, "no secure random bytes")
    return bytes
  }
}
