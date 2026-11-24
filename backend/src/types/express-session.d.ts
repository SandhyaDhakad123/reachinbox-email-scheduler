import "express-session";

declare module "express-session" {
  interface SessionData {
    userId?: string;
    googleOAuth?: {
      state: string;
      nonce: string;
      codeVerifier: string;
      createdAt: number;
    };
    slackOAuth?: {
      state: string;
      ownerUserId: string;
      channelId: string;
      createdAt: number;
    };
  }
}
