import * as oidc from "openid-client";

export interface GoogleOAuthTransaction {
  state: string;
  nonce: string;
  codeVerifier: string;
  prompt?: "login";
  maxAge?: number;
}

export interface GoogleIdentity {
  subject: string;
  email: string;
  name: string;
  avatarUrl: string | null;
  authTime?: number;
}

export interface GoogleOAuthProvider {
  isConfigured(): boolean;
  createAuthorizationUrl(
    transaction: GoogleOAuthTransaction,
  ): Promise<string>;
  exchangeAuthorizationCode(
    callbackParameters: URLSearchParams,
    transaction: GoogleOAuthTransaction,
  ): Promise<GoogleIdentity>;
}

function googleClientConfiguration():
  | { clientId: string; clientSecret: string; callbackUrl: URL }
  | undefined {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  const callbackValue = process.env.GOOGLE_CALLBACK_URL?.trim();
  if (!clientId || !clientSecret || !callbackValue) {
    return undefined;
  }

  let callbackUrl: URL;
  try {
    callbackUrl = new URL(callbackValue);
  } catch {
    return undefined;
  }
  if (
    !["http:", "https:"].includes(callbackUrl.protocol) ||
    (process.env.NODE_ENV === "production" && callbackUrl.protocol !== "https:")
  ) {
    return undefined;
  }
  return { clientId, clientSecret, callbackUrl };
}

export class GoogleOidcProvider implements GoogleOAuthProvider {
  private configurationPromise:
    | ReturnType<typeof oidc.discovery>
    | undefined;

  isConfigured(): boolean {
    return googleClientConfiguration() !== undefined;
  }

  async createAuthorizationUrl(
    transaction: GoogleOAuthTransaction,
  ): Promise<string> {
    const configuration = googleClientConfiguration();
    if (!configuration) {
      throw new Error("Google OAuth configuration is incomplete.");
    }

    const client = await this.getClient(configuration);
    const codeChallenge = await oidc.calculatePKCECodeChallenge(
      transaction.codeVerifier,
    );
    const parameters = {
      redirect_uri: configuration.callbackUrl.href,
      response_type: "code",
      scope: "openid email profile",
      state: transaction.state,
      nonce: transaction.nonce,
      code_challenge: codeChallenge,
      code_challenge_method: "S256",
      ...(transaction.prompt ? { prompt: transaction.prompt } : {}),
      ...(transaction.maxAge !== undefined
        ? { max_age: String(transaction.maxAge) }
        : {}),
    };
    return oidc.buildAuthorizationUrl(client, parameters).href;
  }

  async exchangeAuthorizationCode(
    callbackParameters: URLSearchParams,
    transaction: GoogleOAuthTransaction,
  ): Promise<GoogleIdentity> {
    const configuration = googleClientConfiguration();
    if (!configuration) {
      throw new Error("Google OAuth configuration is incomplete.");
    }

    const callbackUrl = new URL(configuration.callbackUrl.href);
    callbackUrl.search = callbackParameters.toString();
    const tokens = await oidc.authorizationCodeGrant(
      await this.getClient(configuration),
      callbackUrl,
      {
        expectedState: transaction.state,
        expectedNonce: transaction.nonce,
        pkceCodeVerifier: transaction.codeVerifier,
        idTokenExpected: true,
      },
    );
    const claims = tokens.claims();
    const audience = claims?.aud;
    const validAudience =
      typeof audience === "string"
        ? audience === configuration.clientId
        : Array.isArray(audience) && audience.includes(configuration.clientId);

    if (
      !claims ||
      claims.iss !== "https://accounts.google.com" ||
      !validAudience ||
      typeof claims.exp !== "number" ||
      claims.exp <= Math.floor(Date.now() / 1000) ||
      typeof claims.sub !== "string" ||
      !claims.sub ||
      typeof claims.email !== "string" ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(claims.email) ||
      claims.email_verified !== true ||
      (Array.isArray(audience) &&
        audience.length > 1 &&
        claims.azp !== configuration.clientId)
    ) {
      throw new Error("Google ID token claims are invalid.");
    }

    const name =
      typeof claims.name === "string" && claims.name.trim()
        ? claims.name.trim()
        : claims.email;
    const avatarUrl =
      typeof claims.picture === "string" &&
      /^https:\/\/[^/]+/.test(claims.picture)
        ? claims.picture
        : null;

    return {
      subject: claims.sub,
      email: claims.email.trim().toLowerCase(),
      name,
      avatarUrl,
      ...(typeof claims.auth_time === "number"
        ? { authTime: claims.auth_time }
        : {}),
    };
  }

  private async getClient(configuration: {
    clientId: string;
    clientSecret: string;
    callbackUrl: URL;
  }): Promise<oidc.Configuration> {
    if (!this.configurationPromise) {
      this.configurationPromise = oidc.discovery(
        new URL("https://accounts.google.com"),
        configuration.clientId,
        { client_secret: configuration.clientSecret },
      );
    }
    return this.configurationPromise;
  }
}

export const googleOidcProvider = new GoogleOidcProvider();
