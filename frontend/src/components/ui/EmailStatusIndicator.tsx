import { Clock3 } from "lucide-react";
import type { EmailRecord } from "../../types/api";
import { formatDateTime } from "../../utils/format";
import { StatusBadge } from "./StatusBadge";

export function EmailStatusIndicator({ email }: { email: EmailRecord }) {
  if (email.status === "SCHEDULED" || email.status === "DEFERRED") {
    return (
      <span className="email-status email-status-scheduled">
        <Clock3 aria-hidden="true" className="size-3.5 shrink-0" />
        {formatDateTime(email.scheduledAt)}
      </span>
    );
  }
  if (email.status === "SENT") {
    return <span className="email-status email-status-sent">Sent</span>;
  }
  return <StatusBadge status={email.status} />;
}
