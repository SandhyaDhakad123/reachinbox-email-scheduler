import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { getSlackTokenEncryptionKey } from "../config/slack";

const NONCE_BYTES = 12;

export function encryptSlackToken(token: string, ownerUserId: string): string {
  if (!token) {
    throw new Error("Slack access token is empty.");
  }
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv(
    "aes-256-gcm",
    getSlackTokenEncryptionKey(),
    nonce,
  );
  cipher.setAAD(Buffer.from(ownerUserId, "utf8"));
  const ciphertext = Buffer.concat([
    cipher.update(token, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return [
    "v1",
    nonce.toString("base64url"),
    tag.toString("base64url"),
    ciphertext.toString("base64url"),
  ].join(".");
}

export function decryptSlackToken(
  encrypted: string,
  ownerUserId: string,
): string {
  const [version, nonceValue, tagValue, ciphertextValue, extra] =
    encrypted.split(".");
  if (
    version !== "v1" ||
    !nonceValue ||
    !tagValue ||
    ciphertextValue === undefined ||
    extra !== undefined
  ) {
    throw new Error("Stored Slack token has an unsupported format.");
  }

  const nonce = Buffer.from(nonceValue, "base64url");
  const tag = Buffer.from(tagValue, "base64url");
  const ciphertext = Buffer.from(ciphertextValue, "base64url");
  if (nonce.length !== NONCE_BYTES || tag.length !== 16 || ciphertext.length === 0) {
    throw new Error("Stored Slack token is malformed.");
  }

  const decipher = createDecipheriv(
    "aes-256-gcm",
    getSlackTokenEncryptionKey(),
    nonce,
  );
  decipher.setAAD(Buffer.from(ownerUserId, "utf8"));
  decipher.setAuthTag(tag);
  return Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]).toString("utf8");
}
