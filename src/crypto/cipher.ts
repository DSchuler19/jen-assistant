import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  scryptSync,
} from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const ALGORITHM = "aes-256-gcm";
const KEY_BYTES = 32;
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;
const VERSION_PREFIX = "v1";

export class VaultCipher {
  private readonly key: Buffer;

  public constructor(key: Buffer) {
    if (key.length !== KEY_BYTES) {
      throw new Error(
        `Invalid master key length: expected ${KEY_BYTES} bytes, got ${key.length}.`
      );
    }
    this.key = Buffer.from(key);
  }

  public static fromPassphrase(passphrase: string, salt: Buffer): VaultCipher {
    const derived = scryptSync(passphrase, salt, KEY_BYTES);
    return new VaultCipher(derived);
  }

  public static loadOrCreate(keyFilePath: string): VaultCipher {
    const envKey = process.env["JEN_MASTER_KEY"];
    if (envKey && envKey.trim().length > 0) {
      const salt = Buffer.from("jen-local-vault-static-salt-v1", "utf8");
      return VaultCipher.fromPassphrase(envKey.trim(), salt);
    }

    if (existsSync(keyFilePath)) {
      const rawHex = readFileSync(keyFilePath, "utf8").trim();
      const key = Buffer.from(rawHex, "hex");
      return new VaultCipher(key);
    }

    mkdirSync(dirname(keyFilePath), { recursive: true });
    const freshKey = randomBytes(KEY_BYTES);
    writeFileSync(keyFilePath, freshKey.toString("hex"), {
      encoding: "utf8",
      mode: 0o600,
    });
    return new VaultCipher(freshKey);
  }

  public encrypt(plaintext: string): string {
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv(ALGORITHM, this.key, iv, {
      authTagLength: AUTH_TAG_BYTES,
    });
    const encrypted = Buffer.concat([
      cipher.update(plaintext, "utf8"),
      cipher.final(),
    ]);
    const authTag = cipher.getAuthTag();

    return [
      VERSION_PREFIX,
      iv.toString("base64"),
      authTag.toString("base64"),
      encrypted.toString("base64"),
    ].join(":");
  }

  public decrypt(payload: string): string {
    const parts = payload.split(":");
    if (parts.length !== 4 || parts[0] !== VERSION_PREFIX) {
      throw new Error("Invalid encrypted payload format.");
    }

    const [, ivB64, tagB64, dataB64] = parts;
    if (!ivB64 || !tagB64 || dataB64 === undefined) {
      throw new Error("Malformed encrypted payload segments.");
    }

    const iv = Buffer.from(ivB64, "base64");
    const authTag = Buffer.from(tagB64, "base64");
    const encrypted = Buffer.from(dataB64, "base64");

    const decipher = createDecipheriv(ALGORITHM, this.key, iv, {
      authTagLength: AUTH_TAG_BYTES,
    });
    decipher.setAuthTag(authTag);

    const decrypted = Buffer.concat([
      decipher.update(encrypted),
      decipher.final(),
    ]);
    return decrypted.toString("utf8");
  }
}
