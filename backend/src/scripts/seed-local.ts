import "dotenv/config";
import { prisma, disconnectDatabase } from "../config/prisma";
import {
  isLocalTestApiEnabled,
  LOCAL_TEST_GOOGLE_ACCOUNT_ID,
} from "../config/runtime";
import { errorMessage } from "../utils/safe-error";

function senderSeed(account: "primary" | "secondary") {
  const prefix = `ETHEREAL_${account.toUpperCase()}`;
  const email =
    process.env[`${prefix}_EMAIL`] ||
    `reachinbox-${account}@ethereal.email`;

  return {
    id: `local-test-sender-${account}`,
    displayName: `ReachInbox ${account} test sender`,
    emailAddress: email,
    smtpUsername: process.env[`${prefix}_USERNAME`] || "not-configured",
    smtpCredentialRef: `ethereal:${account}`,
    hourlyLimit: 5,
    minimumDelaySeconds: 10,
    isActive: true,
  };
}

async function seedLocalTestData(): Promise<void> {
  if (process.env.NODE_ENV !== "development" || !isLocalTestApiEnabled()) {
    throw new Error(
      "Local seed requires NODE_ENV=development and LOCAL_TEST_API_ENABLED=true.",
    );
  }

  const user = await prisma.user.upsert({
    where: { googleAccountId: LOCAL_TEST_GOOGLE_ACCOUNT_ID },
    update: {
      email: "reachinbox-local-test-user@example.com",
      name: "ReachInbox Local Test User",
    },
    create: {
      googleAccountId: LOCAL_TEST_GOOGLE_ACCOUNT_ID,
      email: "reachinbox-local-test-user@example.com",
      name: "ReachInbox Local Test User",
    },
    select: { id: true },
  });

  for (const account of ["primary", "secondary"] as const) {
    const sender = senderSeed(account);
    await prisma.sender.upsert({
      where: {
        id_ownerUserId: {
          id: sender.id,
          ownerUserId: user.id,
        },
      },
      update: {
        displayName: sender.displayName,
        emailAddress: sender.emailAddress,
        smtpUsername: sender.smtpUsername,
        smtpCredentialRef: sender.smtpCredentialRef,
        hourlyLimit: sender.hourlyLimit,
        minimumDelaySeconds: sender.minimumDelaySeconds,
        isActive: true,
      },
      create: {
        ...sender,
        ownerUserId: user.id,
      },
      select: { id: true },
    });
  }

  console.info("Local test user and Ethereal sender references are ready.");
}

seedLocalTestData()
  .catch((error: unknown) => {
    console.error(`Local seed failed: ${errorMessage(error)}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    try {
      await disconnectDatabase();
    } catch (error) {
      console.error(`Local seed cleanup failed: ${errorMessage(error)}`);
      process.exitCode = 1;
    }
  });
