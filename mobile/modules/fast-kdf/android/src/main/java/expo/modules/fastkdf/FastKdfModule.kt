package expo.modules.fastkdf

import android.util.Base64
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import javax.crypto.Mac
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.PBEKeySpec
import javax.crypto.spec.SecretKeySpec

/**
 * PBKDF2-HMAC-SHA256 with Android's own crypto (design 10 §4.3), so checking a password takes well under a second
 * instead of the 10+ seconds scrypt takes in JavaScript. Bytes go in and out as base64 (no wrapping).
 *
 * The JavaScript side checks this against known answers before trusting it (setNativePbkdf2 in @ims/shared).
 */
class FastKdfModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("FastKdf")

    // Runs off the UI thread (an async function), so the screen stays smooth while it works.
    AsyncFunction("pbkdf2Sha256") { password: String, salt: String, rounds: Int, length: Int ->
      require(rounds in 1..10_000_000 && length in 1..1024) { "Bad PBKDF2 settings." }
      val passwordBytes = Base64.decode(password, Base64.NO_WRAP)
      val saltBytes = Base64.decode(salt, Base64.NO_WRAP)
      val key = try {
        // The system's PBKDF2 (BoringSSL, the fastest) turns the password's characters into bytes itself, so it is
        // only used when every byte is plain ASCII: then the bytes are the same whichever way it turns them.
        if (passwordBytes.all { it >= 0 }) systemPbkdf2(passwordBytes, saltBytes, rounds, length)
        else hmacPbkdf2(passwordBytes, saltBytes, rounds, length)
      } catch (error: Exception) {
        // Older Android (before 8.0) has no PBKDF2WithHmacSHA256: the written-out one gives the same bytes.
        hmacPbkdf2(passwordBytes, saltBytes, rounds, length)
      }
      Base64.encodeToString(key, Base64.NO_WRAP)
    }
  }

  private fun systemPbkdf2(password: ByteArray, salt: ByteArray, rounds: Int, length: Int): ByteArray {
    val chars = CharArray(password.size) { password[it].toInt().toChar() }
    val spec = PBEKeySpec(chars, salt, rounds, length * 8)
    try {
      return SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).encoded
    } finally {
      spec.clearPassword()
    }
  }

  /** PBKDF2 (RFC 8018) written out over HMAC-SHA256, for any bytes. */
  private fun hmacPbkdf2(password: ByteArray, salt: ByteArray, rounds: Int, length: Int): ByteArray {
    val mac = Mac.getInstance("HmacSHA256")
    // An HMAC key may not be empty for SecretKeySpec; an empty password is the same as one zero byte in HMAC.
    mac.init(SecretKeySpec(if (password.isEmpty()) ByteArray(1) else password, "HmacSHA256"))
    val size = mac.macLength
    val out = ByteArray(length)
    var block = 1
    var done = 0
    while (done < length) {
      mac.update(salt)
      mac.update(byteArrayOf((block ushr 24).toByte(), (block ushr 16).toByte(), (block ushr 8).toByte(), block.toByte()))
      var u = mac.doFinal()
      val t = u.copyOf()
      for (i in 1 until rounds) {
        u = mac.doFinal(u)
        for (k in t.indices) t[k] = (t[k].toInt() xor u[k].toInt()).toByte()
      }
      val take = minOf(size, length - done)
      System.arraycopy(t, 0, out, done, take)
      done += take
      block++
    }
    return out
  }
}
