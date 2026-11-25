import "express-session";

declare module "express-session" {
  interface SessionData {
    userId?: string;
    googleOAuth?: {
      state: string;
      nonce: string;
      codeVerifier: string;
      createdAt: number;
      purpose?: "password_setup";
      expectedUserId?: string;
      maxAge?: number;
    };
    passwordSetupReauth?: {
      userId: string;
      googleAccountId: string;
      verifiedAt: number;
    };
    slackOAuth?: {
      state: string;
      ownerUserId: string;
      channelId: string;
      createdAt: number;
    };
  }
}
