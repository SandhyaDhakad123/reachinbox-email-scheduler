export const isMockModeEnabled =
  import.meta.env.DEV && import.meta.env.VITE_MOCK_MODE === "true";

export const isLocalTestModeEnabled =
  import.meta.env.DEV && import.meta.env.VITE_LOCAL_TEST_MODE === "true";

export const isGoogleOAuthEnabled =
  import.meta.env.VITE_GOOGLE_OAUTH_ENABLED === "true";

export const isSlackOAuthEnabled =
  import.meta.env.VITE_SLACK_OAUTH_ENABLED === "true";
