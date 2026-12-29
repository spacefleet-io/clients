package com.spacefleet.mobileupload

import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * Seals one SFV1 media object, byte for byte the format of `packages/media-crypto/src/format.ts`:
 * "SFV1" | salt(16) | nonce(12) | AES-256-GCM(u32LE length | u16LE padding length | data | padding) | tag(16).
 */
internal object Sfv1 {
    private val MAGIC = "SFV1".toByteArray(Charsets.US_ASCII)
    private const val SALT_BYTES = 16
    private const val NONCE_BYTES = 12
    private const val HEADER_BYTES = 6
    private const val TAG_BYTES = 16
    private val random = SecureRandom()

    /** [fill] writes the plain bytes straight into the buffer that is then sealed. */
    fun seal(libraryKey: ByteArray, length: Int, maxPadding: Int, fill: (ByteBuffer) -> Unit): ByteArray {
        require(libraryKey.size == 32) { "media_key_missing" }
        require(maxPadding in 0..0xffff) { "media_object_padding_invalid" }
        val padding = ByteArray(random.nextInt(maxPadding + 1)).also(random::nextBytes)
        val plain = ByteBuffer.allocate(HEADER_BYTES + length + padding.size).order(ByteOrder.LITTLE_ENDIAN)
        plain.putInt(length).putShort(padding.size.toShort())
        plain.limit(HEADER_BYTES + length)
        fill(plain)
        check(!plain.hasRemaining()) { "short_read" }
        plain.limit(plain.capacity())
        plain.put(padding)
        plain.flip()

        val salt = ByteArray(SALT_BYTES).also(random::nextBytes)
        val nonce = ByteArray(NONCE_BYTES).also(random::nextBytes)
        val master = hkdf(libraryKey, "sf-media-master-salt".toByteArray(), "sf-media-master")
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(hkdf(master, salt, "sf-media-v1"), "AES"), GCMParameterSpec(TAG_BYTES * 8, nonce))
        cipher.updateAAD(MAGIC)
        val out = ByteBuffer.allocate(MAGIC.size + SALT_BYTES + NONCE_BYTES + plain.remaining() + TAG_BYTES)
        out.put(MAGIC).put(salt).put(nonce)
        cipher.doFinal(plain, out)
        check(!out.hasRemaining()) { "media_object_encrypt_length_mismatch" }
        return out.array()
    }

    /** HKDF-SHA256 for one 32-byte key: a single expand block. */
    private fun hkdf(key: ByteArray, salt: ByteArray, info: String): ByteArray {
        val extracted = hmac(salt, key)
        return hmac(extracted, info.toByteArray() + 1)
    }

    private fun hmac(key: ByteArray, data: ByteArray): ByteArray =
        Mac.getInstance("HmacSHA256").run {
            init(SecretKeySpec(key, "HmacSHA256"))
            doFinal(data)
        }
}
