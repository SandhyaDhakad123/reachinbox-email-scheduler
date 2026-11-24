import { prisma } from "../config/prisma";
import { LOCAL_TEST_GOOGLE_ACCOUNT_ID } from "../config/runtime";
import { HttpError } from "./http-error";

export async function getLocalTestOwner(): Promise<{ id: string }> {
  const owner = await prisma.user.findUnique({
    where: { googleAccountId: LOCAL_TEST_GOOGLE_ACCOUNT_ID },
    select: { id: true },
  });

  if (!owner) {
    throw new HttpError(503, "Development test identity is not seeded.");
  }
  return owner;
}
