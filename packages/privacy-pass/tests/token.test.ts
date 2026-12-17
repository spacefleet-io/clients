import { sha256 } from "@noble/hashes/sha2.js";
import { describe, expect, it } from "vitest";
import { base64UrlToBytes, bytesToBase64Url, bytesToHex, hexToBytes } from "../src/bytes";
import {
  CHALLENGE_DIGEST,
  ISSUER_NAME,
  TOKEN_CHALLENGE,
  TOKEN_LENGTH,
  buildToken,
  keyIdOfModulus,
  keyIdOfSpki,
  parsePrivateTokenAuthorization,
  parsePrivateTokenChallenges,
  parseToken,
  privateTokenAuthorization,
  rsaPssSpki,
  tokenMatchesChallenge,
} from "../src/token";

describe("token codec", () => {
  it("fixes the challenge bytes and digest", () => {
    console.log("[token] phase: challenge");
    expect(bytesToHex(TOKEN_CHALLENGE)).toBe(
      `0002${(ISSUER_NAME.length).toString(16).padStart(4, "0")}${Buffer.from(ISSUER_NAME).toString("hex")}000000`,
    );
    expect(bytesToHex(CHALLENGE_DIGEST)).toBe(bytesToHex(sha256(TOKEN_CHALLENGE)));
  });

  it("builds and parses 2+32+32+32+256 = 354 byte tokens", () => {
    console.log("[token] phase: build/parse");
    const nonce = new Uint8Array(32).fill(7);
    const keyId = new Uint8Array(32).fill(9);
    const authenticator = new Uint8Array(256).fill(3);
    const token = buildToken(nonce, keyId, authenticator);
    expect(TOKEN_LENGTH).toBe(354);
    expect(token.length).toBe(354);
    const parsed = parseToken(token)!;
    expect(parsed.tokenType).toBe(2);
    expect(parsed.nonce).toEqual(nonce);
    expect(parsed.challengeDigest).toEqual(CHALLENGE_DIGEST);
    expect(parsed.keyId).toEqual(keyId);
    expect(parsed.authenticator).toEqual(authenticator);
    expect(parsed.authenticatorInput.length).toBe(98);
    expect(parseToken(token.subarray(1))).toBeNull();
  });

  it("round trips base64url and refuses foreign characters", () => {
    console.log("[token] phase: base64url");
    for (const length of [0, 1, 2, 3, 4, 31, 354]) {
      const bytes = Uint8Array.from({ length }, (_, i) => (i * 37 + 11) & 0xff);
      const encoded = bytesToBase64Url(bytes);
      expect(encoded).toBe(Buffer.from(bytes).toString("base64url"));
      expect(base64UrlToBytes(encoded)).toEqual(bytes);
    }
    expect(() => base64UrlToBytes("ab+/")).toThrow();
    expect(() => base64UrlToBytes("abcde")).toThrow();
  });

  it("builds and parses the PrivateToken Authorization header", () => {
    console.log("[token] phase: header");
    const token = new Uint8Array(TOKEN_LENGTH).fill(1);
    const header = privateTokenAuthorization(token);
    expect(header).toBe(`PrivateToken token="${bytesToBase64Url(token)}"`);
    expect(parsePrivateTokenAuthorization(header)).toEqual(token);
    expect(parsePrivateTokenAuthorization(header.replace("PrivateToken", "privatetoken"))).toEqual(token);
    expect(parsePrivateTokenAuthorization("Bearer abc")).toBeNull();
    expect(parsePrivateTokenAuthorization('PrivateToken token="a b"')).toBeNull();
    expect(parsePrivateTokenAuthorization('PrivateToken token=""')).toBeNull();
    expect(parsePrivateTokenAuthorization(undefined)).toBeNull();
  });

  it("builds the RSASSA-PSS SPKI exactly as RFC 9578 section 6.5 shows it (hash AlgorithmIdentifiers without NULL)", () => {
    console.log("[token] phase: spki layout");
    const spki = rsaPssSpki(new Uint8Array(256).fill(0xab));
    // RFC 9578 section 6.5 asn1parse dump: SEQUENCE l=338, algorithm SEQUENCE l=61, rsassaPss OID, params l=48.
    const prefix = "30820152303d06092a864886f70d01010a3030a00d300b0609608648016503040202a11a301806092a864886f70d010108300b0609608648016503040202a2030201300382010f00";
    expect(bytesToHex(spki.subarray(0, prefix.length / 2))).toBe(prefix);
    expect(spki.length).toBe(342);
    expect(bytesToHex(keyIdOfSpki(spki))).toBe(bytesToHex(keyIdOfModulus(new Uint8Array(256).fill(0xab))));
    expect(keyIdOfSpki(spki).length).toBe(32);
  });

  /** @req META-ANON-17 */
  it("reads the WWW-Authenticate challenges and matches a token only to its own key and challenge", () => {
    console.log("[token] phase: challenges");
    const spkiA = rsaPssSpki(new Uint8Array(256).fill(0xab));
    const spkiB = rsaPssSpki(new Uint8Array(256).fill(0xcd));
    const entry = (spki: Uint8Array, challenge = TOKEN_CHALLENGE) =>
      `PrivateToken challenge="${bytesToBase64Url(challenge)}", token-key="${bytesToBase64Url(spki)}"`;
    // The metadata service's format: one entry per key, joined by ", ".
    const header = `${entry(spkiB)}, ${entry(spkiA)}`;
    const parsed = parsePrivateTokenChallenges(header);
    console.log("[token] challenges", parsed.length);
    expect(parsed).toEqual([
      { challenge: TOKEN_CHALLENGE, tokenKey: spkiB },
      { challenge: TOKEN_CHALLENGE, tokenKey: spkiA },
    ]);
    // Parameter order, padding and scheme case do not matter; an entry missing a parameter is left out.
    const reordered = `privatetoken token-key="${bytesToBase64Url(spkiA)}=", challenge="${bytesToBase64Url(TOKEN_CHALLENGE)}", max-age="10", PrivateToken challenge="abc"`;
    expect(parsePrivateTokenChallenges(reordered)).toEqual([{ challenge: TOKEN_CHALLENGE, tokenKey: spkiA }]);
    expect(parsePrivateTokenChallenges(null)).toEqual([]);
    expect(parsePrivateTokenChallenges('Bearer realm="x"')).toEqual([]);

    const tokenA = buildToken(new Uint8Array(32).fill(1), keyIdOfSpki(spkiA), new Uint8Array(256).fill(2));
    expect(tokenMatchesChallenge(header, tokenA)).toBe(true);
    expect(tokenMatchesChallenge(header, bytesToBase64Url(tokenA))).toBe(true);
    expect(tokenMatchesChallenge(entry(spkiB), tokenA)).toBe(false);
    expect(tokenMatchesChallenge(entry(spkiA, new Uint8Array([0, 2, 0, 1, 0x78, 0, 0, 0])), tokenA)).toBe(false);
    expect(tokenMatchesChallenge(undefined, tokenA)).toBe(false);
    expect(tokenMatchesChallenge(header, tokenA.subarray(1))).toBe(false);
    expect(tokenMatchesChallenge(header, "not base64url!")).toBe(false);
  });
});
