import nodemailer, { type SendMailOptions } from "nodemailer";
import type { EmailJob, Sender } from "../generated/prisma/client";
import { DeliveryError, type DeliveryFailureKind } from "./delivery-error";

const ETHEREAL_SMTP_HOST = "smtp.ethereal.email";
const ETHEREAL_SMTP_PORT = 587;

export interface EtherealDeliveryResult {
  messageId: string;
  previewUrl: string | null;
}

export interface EmailDeliveryService {
  send(
    emailJob: EmailJob,
    sender: Sender,
  ): Promise<EtherealDeliveryResult>;
}

interface EtherealCredentials {
  username: string;
  password: string;
  email: string;
}

function configuredAccountNames(): Set<string> {
  return new Set(
    (process.env.ETHEREAL_TEST_ACCOUNTS || "primary,secondary")
      .split(",")
      .map((account) => account.trim().toLowerCase())
      .filter(Boolean),
  );
}

function credentialsForSender(sender: Sender): EtherealCredentials {
  const referenceMatch = /^ethereal:([a-z0-9][a-z0-9_-]*)$/.exec(
    sender.smtpCredentialRef,
  );
  const accountName = referenceMatch?.[1];

  if (!accountName || !configuredAccountNames().has(accountName)) {
    throw new DeliveryError(
      "permanent",
      "Sender does not reference a configured Ethereal test account.",
    );
  }

  const prefix = `ETHEREAL_${accountName.toUpperCase()}`;
  const username = process.env[`${prefix}_USERNAME`];
  const password = process.env[`${prefix}_PASSWORD`];
  const email = process.env[`${prefix}_EMAIL`];

  if (!username || !password || !email) {
    throw new DeliveryError(
      "permanent",
      `Ethereal test credentials are incomplete for account "${accountName}".`,
    );
  }

  if (
    !email.toLowerCase().endsWith("@ethereal.email") ||
    sender.smtpUsername !== username ||
    sender.emailAddress.toLowerCase() !== email.toLowerCase()
  ) {
    throw new DeliveryError(
      "permanent",
      "Sender record does not match its configured Ethereal test account.",
    );
  }

  return { username, password, email };
}

function failureKind(error: unknown): DeliveryFailureKind {
  if (error instanceof DeliveryError) {
    return error.kind;
  }

  if (typeof error === "object" && error !== null) {
    if ("code" in error && error.code === "EAUTH") {
      return "permanent";
    }

    if (!("command" in error)) {
      return "ambiguous";
    }

    const command = String(error.command).toUpperCase();
    if (
      ["CONN", "EHLO", "STARTTLS", "AUTH", "MAIL FROM", "RCPT TO"].includes(
        command,
      )
    ) {
      return "definite";
    }
  }

  return "ambiguous";
}

export const etherealEmailDelivery: EmailDeliveryService = {
  async send(emailJob, sender) {
    const credentials = credentialsForSender(sender);
    const transport = nodemailer.createTransport({
      host: ETHEREAL_SMTP_HOST,
      port: ETHEREAL_SMTP_PORT,
      secure: false,
      requireTLS: true,
      auth: {
        user: credentials.username,
        pass: credentials.password,
      },
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
      tls: {
        servername: ETHEREAL_SMTP_HOST,
      },
      disableFileAccess: true,
      disableUrlAccess: true,
      logger: false,
      debug: false,
    });

    const message: SendMailOptions = {
      from: {
        name: sender.displayName,
        address: credentials.email,
      },
      to: emailJob.recipientEmail,
      subject: emailJob.subject,
      text: emailJob.body,
    };

    try {
      const result = await transport.sendMail(message);

      if (!result.messageId) {
        throw new DeliveryError(
          "ambiguous",
          "SMTP accepted the message without returning a message identifier.",
        );
      }

      const previewUrl = nodemailer.getTestMessageUrl(result);
      return {
        messageId: result.messageId,
        previewUrl: typeof previewUrl === "string" ? previewUrl : null,
      };
    } catch (error) {
      if (error instanceof DeliveryError) {
        throw error;
      }

      const kind = failureKind(error);
      throw new DeliveryError(
        kind,
        kind === "definite"
          ? "Ethereal SMTP failed before accepting message data."
          : "Ethereal SMTP outcome is ambiguous; automatic resend is unsafe.",
      );
    } finally {
      transport.close();
    }
  },
};
