import { randomBytes } from "node:crypto";
import { domainToASCII } from "node:url";
import bcrypt from "bcryptjs";
import { prisma } from "../config/prisma";
import { HttpError } from "./http-error";
import {
  toPublicUserProfile,
  type PublicUserProfile,
} from "./user-account.service";

const BCRYPT_ROUNDS = 12;
const MAX_PASSWORD_BYTES = 72;
const dummyPasswordHash = bcrypt.hash(
  randomBytes(32).toString("base64url"),
  BCRYPT_ROUNDS,
);

export function normalizeEmail(email: string): string {
  const trimmedEmail = email.trim().toLowerCase();
  const atIndex = trimmedEmail.lastIndexOf("@");
  if (atIndex <= 0) {
    return trimmedEmail;
  }
  const localPart = trimmedEmail.slice(0, atIndex);
  const domain = trimmedEmail.slice(atIndex + 1);
  return `${localPart}@${domainToASCII(domain).toLowerCase() || domain}`;
}

export function isValidEmail(email: string): boolean {
  if (Buffer.byteLength(email, "utf8") > 254 || /\s/.test(email)) {
    return false;
  }
  const atIndex = email.indexOf("@");
  if (atIndex <= 0 || atIndex !== email.lastIndexOf("@")) {
    return false;
  }

  const localPart = email.slice(0, atIndex);
  const domain = domainToASCII(email.slice(atIndex + 1));
  if (
    Buffer.byteLength(localPart, "utf8") > 64 ||
    localPart.startsWith(".") ||
    localPart.endsWith(".") ||
    localPart.includes("..") ||
    !/^[\p{L}\p{N}.!#$%&'*+/=?^_`{|}~-]+$/u.test(localPart) ||
    domain.length > 253
  ) {
    return false;
  }

  const labels = domain.split(".");
  return (
    labels.length >= 2 &&
    labels.every(
      (label) =>
        label.length > 0 &&
        label.length <= 63 &&
        /^[A-Z0-9](?:[A-Z0-9-]*[A-Z0-9])?$/i.test(label),
    )
  );
}

export function isValidPasswordForRegistration(password: string): boolean {
  return (
    password.length >= 12 &&
    Buffer.byteLength(password, "utf8") <= MAX_PASSWORD_BYTES
  );
}

export function validatePassword(password: unknown): string {
  if (
    typeof password !== "string" ||
    !isValidPasswordForRegistration(password)
  ) {
    throw new HttpError(
      400,
      "Password must be at least 12 characters and no more than 72 UTF-8 bytes.",
    );
  }
  return password;
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "P2002"
  );
}

export async function registerWithPassword(
  email: string,
  password: string,
): Promise<void> {
  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
  const normalizedEmail = normalizeEmail(email);
  try {
    await prisma.user.create({
      data: {
        email: normalizedEmail,
        name: normalizedEmail.slice(0, normalizedEmail.indexOf("@")),
        passwordHash,
      },
    });
  } catch (error) {
    if (!isUniqueConstraintError(error)) {
      throw error;
    }
  }
}

export async function loginWithPassword(
  email: string,
  password: string,
): Promise<PublicUserProfile | null> {
  const normalizedEmail = normalizeEmail(email);
  const user = await prisma.user.findFirst({
    where: {
      passwordHash: { not: null },
      email: {
        equals: normalizedEmail,
        mode: "insensitive",
      },
    },
    select: {
      id: true,
      email: true,
      name: true,
      avatarUrl: true,
      googleAccountId: true,
      passwordHash: true,
    },
  });

  const passwordHash = user?.passwordHash ?? (await dummyPasswordHash);
  const passwordMatches =
    Buffer.byteLength(password, "utf8") <= MAX_PASSWORD_BYTES &&
    (await bcrypt.compare(password, passwordHash));
  if (!user?.passwordHash || !passwordMatches) {
    return null;
  }
  return toPublicUserProfile(user);
}

export async function setPasswordForGoogleUser(
  userId: string,
  googleAccountId: string,
  password: string,
): Promise<void> {
  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
  try {
    const result = await prisma.user.updateMany({
      where: {
        id: userId,
        googleAccountId,
      },
      data: { passwordHash },
    });
    if (result.count !== 1) {
      throw new HttpError(
        409,
        "A Google-authenticated account is required to set a password.",
      );
    }
  } catch (error) {
    if (!isUniqueConstraintError(error)) {
      throw error;
    }
    throw new HttpError(
      409,
      "A password account already exists for this email address.",
    );
  }
}

export function validateRegistration(
  email: unknown,
  password: unknown,
): { email: string; password: string } {
  if (typeof email !== "string" || !isValidEmail(email.trim())) {
    throw new HttpError(400, "Enter a valid email address.");
  }
  return {
    email: email.trim(),
    password: validatePassword(password),
  };
}
