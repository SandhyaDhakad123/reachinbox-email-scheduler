import { useCallback, useState } from "react";
import {
  CheckCircle2,
  MessageSquareText,
  Radio,
  ShieldCheck,
  Unplug,
} from "lucide-react";
import { Button } from "../components/ui/Button";
import { ConfirmDialog } from "../components/ui/ConfirmDialog";
import { ErrorState } from "../components/ui/ErrorState";
import { Input } from "../components/ui/Input";
import { LoadingSkeleton } from "../components/ui/LoadingSkeleton";
import { useToast } from "../context/useToast";
import { useAuth } from "../context/useAuth";
import { useAsyncData } from "../hooks/useAsyncData";
import {
  disconnectSlack,
  getSlackConnection,
  startSlackConnection,
} from "../services/slack.service";
import type { SlackConnectionState } from "../types/api";
import { isMockModeEnabled, isSlackOAuthEnabled } from "../utils/mode";

const disconnectedState: SlackConnectionState = {
  connected: false,
  connection: null,
};

const demoConnection: SlackConnectionState = {
  connected: true,
  connection: {
    workspaceId: "T-DEMO",
    workspaceName: "ReachInbox Sandbox",
    testChannelId: "C-EMAIL-TESTS",
    status: "CONNECTED",
    connectedAt: new Date().toISOString(),
  },
};

export function SlackIntegrationPage() {
  const { user, isLocalTestMode, hasLocalTestAccess } = useAuth();
  const loadConnection = useCallback(
    (signal: AbortSignal) =>
      isMockModeEnabled || !user
        ? Promise.resolve(disconnectedState)
        : getSlackConnection({ signal }),
    [user],
  );
  const { data, loading, error, reload } = useAsyncData(loadConnection);
  const [demoConnected, setDemoConnected] = useState(false);
  const [notificationPreview, setNotificationPreview] = useState(false);
  const [channelId, setChannelId] = useState("C0123456789");
  const [disconnectOpen, setDisconnectOpen] = useState(false);
  const [configurationMessage, setConfigurationMessage] = useState<string | null>(
    null,
  );
  const { showToast } = useToast();

  const connection = isMockModeEnabled
    ? demoConnected
      ? demoConnection
      : disconnectedState
    : data ?? disconnectedState;
  const connected = connection.connected;

  const connect = () => {
    setConfigurationMessage(null);
    if (isMockModeEnabled) {
      setDemoConnected(true);
      showToast("Demo Slack connection enabled locally. No Slack API was called.");
      return;
    }
    if (!user) {
      setConfigurationMessage(
        "Slack connection status and OAuth require a Google-authenticated session. Local test access is not an authenticated user.",
      );
      return;
    }
    if (!isSlackOAuthEnabled) {
      setConfigurationMessage(
        "Slack OAuth is not configured. Add the Slack app credentials and redirect URL to the backend before connecting.",
      );
      return;
    }
    startSlackConnection(channelId.trim());
  };

  const confirmDisconnect = async () => {
    setDisconnectOpen(false);
    setNotificationPreview(false);
    if (isMockModeEnabled) {
      setDemoConnected(false);
      showToast("Demo Slack connection removed.");
      return;
    }
    if (!user) {
      setConfigurationMessage("A Google-authenticated session is required to disconnect Slack.");
      return;
    }
    try {
      const result = await disconnectSlack();
      await reload();
      showToast(
        result.tokenRevoked
          ? "Slack connection removed and token revocation confirmed."
          : "Slack connection removed. Provider token revocation was not confirmed.",
      );
    } catch (cause) {
      showToast(
        cause instanceof Error ? cause.message : "Slack disconnect failed.",
        "error",
      );
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <p className="text-sm font-semibold text-teal-700">INTEGRATIONS</p>
        <h2 className="mt-1 text-2xl font-bold tracking-tight text-slate-950">
          Slack integration
        </h2>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-500">
          Connect a workspace for low-volume test lifecycle updates. This page
          never sends Slack messages during development or UI tests.
        </p>
      </div>

      {isMockModeEnabled && (
        <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-950">
          <ShieldCheck aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
          <p>
            <strong>Mock integration.</strong> Connect/disconnect and notification
            preferences below are local UI previews only; no OAuth redirect or
            external Slack request is made.
          </p>
        </div>
      )}

      {loading ? (
        <LoadingSkeleton label="Checking Slack connection" rows={3} />
      ) : error && !isMockModeEnabled ? (
        <section className="rounded-2xl border border-slate-200 bg-white">
          <ErrorState message={error} onRetry={reload} />
        </section>
      ) : (
        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-col gap-5 border-b border-slate-100 p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
            <div className="flex items-center gap-4">
              <span className="grid size-14 place-items-center rounded-2xl bg-[#4a154b]/10 text-[#4a154b]">
                <MessageSquareText aria-hidden="true" className="size-7" />
              </span>
              <div>
                <p className="text-xs font-bold uppercase tracking-wide text-slate-400">
                  Slack workspace
                </p>
                <h3 className="mt-1 text-lg font-bold text-slate-900">
                  {connected
                    ? connection.connection?.workspaceName ?? "Connected workspace"
                    : "Not connected"}
                </h3>
                <p className="mt-1 text-sm text-slate-500">
                  {connected
                    ? `Test channel ${connection.connection?.testChannelId}`
                    : "Connect a workspace to prepare test notifications."}
                </p>
              </div>
            </div>
            <span
              className={`inline-flex w-fit items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold ${
                connected
                  ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200"
                  : "bg-slate-100 text-slate-600 ring-1 ring-slate-200"
              }`}
            >
              <span
                className={`size-1.5 rounded-full ${
                  connected ? "bg-emerald-500" : "bg-slate-400"
                }`}
              />
              {connected ? "Connected" : "Not connected"}
            </span>
          </div>

          <div className="grid gap-8 p-5 sm:p-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(260px,0.85fr)]">
            <div>
              {!connected && (
                <div className="max-w-xl">
                  <Input
                    hint="Use the channel ID for a private test channel where the bot can post."
                    label="Test channel ID"
                    maxLength={32}
                    onChange={(event) => setChannelId(event.target.value)}
                    value={channelId}
                  />
                </div>
              )}
              {connected && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <InfoTile
                    label="Workspace"
                    value={connection.connection?.workspaceName ?? "Connected"}
                  />
                  <InfoTile
                    label="Test channel"
                    value={connection.connection?.testChannelId ?? "Not selected"}
                  />
                  <InfoTile
                    label="Connection status"
                    value={connection.connection?.status ?? "CONNECTED"}
                  />
                  <InfoTile label="Access scope" value="chat:write only" />
                </div>
              )}
              {configurationMessage && (
                <p
                  className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm leading-6 text-amber-900"
                  role="alert"
                >
                  {configurationMessage}
                </p>
              )}
              {!isMockModeEnabled && !user && hasLocalTestAccess && (
                <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm leading-6 text-amber-900">
                  Local test access is not a Google session. Slack connection status
                  and OAuth are intentionally unavailable in this sandbox.
                </p>
              )}
              {!isMockModeEnabled && user && !isSlackOAuthEnabled && !connected && (
                <p className="mt-4 rounded-xl bg-slate-50 p-3 text-sm leading-6 text-slate-600">
                  Slack OAuth is not configured. Set the client credentials,
                  redirect URL, and encryption key in the backend environment
                  before enabling the frontend flag.
                </p>
              )}
              <div className="mt-5 flex flex-wrap gap-2">
                {connected ? (
                  <Button
                    icon={<Unplug aria-hidden="true" className="size-4" />}
                    onClick={() => setDisconnectOpen(true)}
                    variant="secondary"
                  >
                    Disconnect workspace
                  </Button>
                ) : (
                  <Button
                    disabled={
                      !isMockModeEnabled && (!user || !isSlackOAuthEnabled)
                    }
                    icon={<MessageSquareText aria-hidden="true" className="size-4" />}
                    onClick={connect}
                  >
                    Connect to Slack
                  </Button>
                )}
              </div>
            </div>

            <aside className="rounded-2xl border border-slate-200 bg-slate-50 p-4 sm:p-5">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="font-bold text-slate-900">Test notifications</p>
                  <p className="mt-1 text-xs leading-5 text-slate-500">
                    Delivery updates contain only safe job metadata.
                  </p>
                </div>
                <Radio aria-hidden="true" className="size-5 text-slate-400" />
              </div>
              <div className="mt-5 flex items-center justify-between gap-3 rounded-xl bg-white p-3.5">
                <div>
                  <p className="text-sm font-semibold text-slate-700">
                    Simulated activity alerts
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    Disabled by default
                  </p>
                </div>
                {isMockModeEnabled ? (
                <button
                  aria-checked={notificationPreview}
                  aria-label="Toggle test notification preview"
                  className={`relative h-6 w-11 rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                    notificationPreview ? "bg-teal-700" : "bg-slate-300"
                  }`}
                  disabled={!connected || !isMockModeEnabled}
                  onClick={() =>
                    setNotificationPreview((enabled) => !enabled)
                  }
                  role="switch"
                  type="button"
                >
                  <span
                    className={`absolute top-0.5 size-5 rounded-full bg-white shadow transition-transform ${
                      notificationPreview ? "translate-x-5" : "translate-x-0.5"
                    }`}
                  />
                </button>
                ) : (
                  <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-600">
                    Backend controlled
                  </span>
                )}
              </div>
              <p className="mt-3 text-xs leading-5 text-slate-500">
                {isMockModeEnabled
                  ? "This switch changes the preview only; it cannot send Slack messages."
                  : isLocalTestMode && hasLocalTestAccess
                    ? "The local test workspace cannot authorize or send Slack messages."
                    : "Notification delivery is controlled by the backend and disabled in development."}
              </p>
              {notificationPreview && (
                <p className="mt-3 flex items-center gap-2 rounded-lg bg-teal-50 p-2.5 text-xs font-medium text-teal-800">
                  <CheckCircle2 aria-hidden="true" className="size-4" />
                  Preview preference enabled locally
                </p>
              )}
            </aside>
          </div>
        </section>
      )}

      <ConfirmDialog
        confirmLabel="Disconnect"
        message={
          isMockModeEnabled
            ? "Remove the preview Slack connection? No Slack API will be called."
            : "Remove the authenticated Slack connection? The backend will attempt provider token revocation."
        }
        onCancel={() => setDisconnectOpen(false)}
        onConfirm={confirmDisconnect}
        open={disconnectOpen}
        title="Disconnect Slack"
      />
    </div>
  );
}

function InfoTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-slate-50 p-3.5">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
        {label}
      </p>
      <p className="mt-1 break-words text-sm font-semibold text-slate-700">
        {value}
      </p>
    </div>
  );
}
