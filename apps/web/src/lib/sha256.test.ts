import { afterEach, describe, expect, it } from "vitest";
import { sha256, sha256HexBytes } from "./sha256";

const originalCrypto = Object.getOwnPropertyDescriptor(globalThis, "crypto");

afterEach(() => {
  if (originalCrypto) Object.defineProperty(globalThis, "crypto", originalCrypto);
});

const subtle = globalThis.crypto.subtle;
const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join("");
const webCryptoSha = async (bytes: Uint8Array<ArrayBuffer>) =>
  hex(new Uint8Array(await subtle.digest("SHA-256", bytes)));

describe("sha256 fallback", () => {
  it("matches FIPS 180-4 test vectors", () => {
    expect(hex(sha256(new Uint8Array()))).toBe(
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    );
    expect(hex(sha256(new TextEncoder().encode("abc")))).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });

  it("matches Web Crypto across block-boundary lengths", async () => {
    for (const length of [55, 56, 63, 64, 65, 119, 1000, 70_001]) {
      const bytes = Uint8Array.from({ length }, (_, index) => (index * 31 + 7) & 0xff);
      expect(hex(sha256(bytes)), `length ${length}`).toBe(await webCryptoSha(bytes));
    }
  });

  it("hashes without crypto.subtle, as on a plain-HTTP origin", async () => {
    const bytes = new TextEncoder().encode("sourcemap");
    const expected = await webCryptoSha(bytes);
    Object.defineProperty(globalThis, "crypto", {
      value: { getRandomValues: () => undefined },
      configurable: true,
      writable: true,
    });
    expect(await sha256HexBytes(bytes.buffer)).toBe(expected);
  });
});
