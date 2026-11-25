import { prisma } from "../config/prisma";
import type { GoogleIdentity } from "./google-oauth.service";
import { HttpError } from "./http-error";

export interface PublicUserProfile {
  id: string;
  email: string;
  name: string;
  avatarUrl: string | null;
  hasGoogleAccount: boolean;
  hasPassword: boolean;
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "P2002"
  );
}

export function toPublicUserProfile(user: {
  id: string;
  email: string;
  name: string;
  avatarUrl: string | null;
  googleAccountId: string | null;
  passwordHash: string | null;
}): PublicUserProfile {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    avatarUrl: user.avatarUrl,
    hasGoogleAccount: user.googleAccountId !== null,
    hasPassword: user.passwordHash !== null,
  };
}

export async function findOrCreateGoogleUser(
  identity: GoogleIdentity,
): Promise<PublicUserProfile> {
  const existing = await prisma.user.findUnique({
    where: { googleAccountId: identity.subject },
    select: {
      id: true,
      email: true,
      name: true,
      avatarUrl: true,
      googleAccountId: true,
      passwordHash: true,
    },
  });
  if (existing) {
    if (existing.email.toLowerCase() !== identity.email.toLowerCase()) {
      throw new HttpError(409, "Google account email does not match the linked account.");
    }
    const updated = await prisma.user.update({
      where: { id: existing.id },
      data: { email: identity.email, name: identity.name, avatarUrl: identity.avatarUrl },
      select: {
        id: true,
        email: true,
        name: true,
        avatarUrl: true,
        googleAccountId: true,
        passwordHash: true,
      },
    });
    return toPublicUserProfile(updated);
  }

  try {
    const created = await prisma.user.create({
      data: {
        googleAccountId: identity.subject,
        email: identity.email,
        name: identity.name,
        avatarUrl: identity.avatarUrl,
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
    return toPublicUserProfile(created);
  } catch (error) {
    if (!isUniqueConstraintError(error)) {
      throw error;
    }

    const racedLogin = await prisma.user.findUnique({
      where: { googleAccountId: identity.subject },
      select: {
        id: true,
        email: true,
        name: true,
        avatarUrl: true,
        googleAccountId: true,
        passwordHash: true,
      },
    });
    if (
      racedLogin &&
      racedLogin.email.toLowerCase() === identity.email.toLowerCase()
    ) {
      return toPublicUserProfile(racedLogin);
    }
    throw new HttpError(409, "This Google account could not be linked safely.");
  }
}

export async function findUserProfile(userId: string): Promise<PublicUserProfile | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      email: true,
      name: true,
      avatarUrl: true,
      googleAccountId: true,
      passwordHash: true,
    },
  });
  return user ? toPublicUserProfile(user) : null;
}

export async function findGoogleAccountId(
  userId: string,
): Promise<string | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { googleAccountId: true },
  });
  return user?.googleAccountId ?? null;
}
