import { Link } from "react-router-dom";

type LegalPageKind = "privacy" | "terms";

const privacySections = [
  {
    title: "Information handled",
    paragraphs: [
      "When Google sign-in is configured, the application receives the basic OpenID Connect profile needed to authenticate you: your Google account identifier, email address, name, and profile image when provided. The application does not request Gmail access.",
      "Workspace records can include sender metadata, fictional @example.com recipients, message subject and body, requested schedule, and delivery status. Do not enter real recipient data, sensitive personal information, or confidential message content.",
    ],
  },
  {
    title: "Storage and connected services",
    paragraphs: [
      "The backend uses PostgreSQL as its source of truth, Redis/BullMQ for background jobs, and Elasticsearch for a rebuildable search index. Deployment operators control the infrastructure, access, and retention settings; this demo does not promise a fixed retention period.",
      "If Slack is connected, its integration credentials are stored encrypted by the backend. Notifications are disabled by default; if an operator explicitly enables publishing, event summaries may be posted to the configured Slack test channel. Google and Slack process information under their own privacy terms.",
    ],
  },
  {
    title: "Security and your choices",
    paragraphs: [
      "Authentication is required for account-owned workspace records. Keep credentials private and disconnect integrations when they are no longer needed. This assignment demo has not been independently assessed for production privacy or regulatory compliance.",
    ],
  },
];

const termsSections = [
  {
    title: "Demo scope",
    paragraphs: [
      "ReachInbox Email Scheduler is provided as an assignment and development demonstration. Scheduling is restricted to fictional @example.com recipients and supported test-only delivery modes. It is not a service for sending real email.",
      "Attachments may be previewed locally in the browser, but they are not uploaded or attached to scheduled jobs. Rich-text controls, archive/delete actions, and production delivery are unsupported.",
    ],
  },
  {
    title: "Account and integrations",
    paragraphs: [
      "You are responsible for protecting your sign-in and integration credentials and for activity performed through your account. Connecting Google or Slack does not authorize the application to access unrelated provider data; Google sign-in requests basic identity scopes.",
      "Slack notification publishing depends on server-side configuration and may contact Slack when explicitly enabled by an operator. Do not configure production notification publishing for this demo without authorization.",
    ],
  },
  {
    title: "Availability and legal review",
    paragraphs: [
      "The application is provided for evaluation and development without a guarantee of availability or fitness for production use. Before public or commercial deployment, the operator must obtain appropriate legal, privacy, security, and operational review and publish contact and jurisdiction details.",
    ],
  },
];

export function LegalPage({ kind }: { kind: LegalPageKind }) {
  const isPrivacy = kind === "privacy";
  const sections = isPrivacy ? privacySections : termsSections;
  return (
    <main className="min-h-screen bg-slate-50 px-4 py-10 sm:px-6">
      <article className="mx-auto max-w-3xl rounded-xl border border-slate-200 bg-white p-6 shadow-sm sm:p-10">
        <nav aria-label="Legal pages" className="mb-8 flex gap-4 text-sm">
          <Link className="font-medium text-emerald-700 hover:underline" to="/login">
            Back to login
          </Link>
          <Link className="text-slate-600 hover:underline" to="/privacy">
            Privacy
          </Link>
          <Link className="text-slate-600 hover:underline" to="/terms">
            Terms
          </Link>
        </nav>
        <p className="text-xs font-semibold uppercase tracking-wide text-emerald-700">
          ReachInbox · Development demo
        </p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight text-slate-900">
          {isPrivacy ? "Privacy Policy" : "Terms of Use"}
        </h1>
        <p className="mt-3 text-sm leading-6 text-slate-500">
          This notice describes the current assignment demo, not a production
          service. It requires review and operator-specific details before
          public production use.
        </p>
        <div className="mt-8 space-y-7">
          {sections.map((section) => (
            <section key={section.title}>
              <h2 className="text-base font-semibold text-slate-900">
                {section.title}
              </h2>
              {section.paragraphs.map((paragraph) => (
                <p
                  className="mt-2 text-sm leading-6 text-slate-600"
                  key={paragraph}
                >
                  {paragraph}
                </p>
              ))}
            </section>
          ))}
        </div>
      </article>
    </main>
  );
}
