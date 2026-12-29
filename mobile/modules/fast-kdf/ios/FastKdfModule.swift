import CommonCrypto
import ExpoModulesCore

/**
 * PBKDF2-HMAC-SHA256 with Apple's own CommonCrypto (design 10 §4.3), so checking a password takes well under a second
 * instead of the 10+ seconds scrypt takes in JavaScript. Bytes go in and out as base64.
 *
 * The JavaScript side checks this against known answers before trusting it (setNativePbkdf2 in @ims/shared).
 */
public class FastKdfModule: Module {
  public func definition() -> ModuleDefinition {
    Name("FastKdf")

    AsyncFunction("pbkdf2Sha256") { (password: String, salt: String, rounds: Int, length: Int) throws -> String in
      guard rounds >= 1, rounds <= 10_000_000, length >= 1, length <= 1024,
            let passwordData = Data(base64Encoded: password),
            let saltData = Data(base64Encoded: salt) else {
        throw FastKdfException()
      }
      var key = [UInt8](repeating: 0, count: length)
      let status: Int32 = passwordData.withUnsafeBytes { passwordBytes in
        saltData.withUnsafeBytes { saltBytes in
          CCKeyDerivationPBKDF(
            CCPBKDFAlgorithm(kCCPBKDF2),
            passwordBytes.baseAddress?.assumingMemoryBound(to: CChar.self), passwordData.count,
            saltBytes.baseAddress?.assumingMemoryBound(to: UInt8.self), saltData.count,
            CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA256), UInt32(rounds),
            &key, length
          )
        }
      }
      guard Int(status) == kCCSuccess else {
        throw FastKdfException()
      }
      return Data(key).base64EncodedString()
    }
  }
}

internal final class FastKdfException: Exception {
  override var reason: String {
    "The password could not be checked."
  }
}
