import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "./context/AuthContext";
import { ToastProvider } from "./context/ToastContext";
import { ApiError } from "./services/api-client";
import { authenticationService } from "./services/authentication.service";
import * as dashboardService from "./services/dashboard.service";
import {
  getMockEmailRecords,
  getMockDashboardSummary,
  mockSenders,
} from "./mocks/mock-data";
import * as emailService from "./services/emails.service";
import * as senderService from "./services/senders.service";
import { AppRoutes } from "./routes/AppRoutes";

beforeEach(() => {
  vi.spyOn(authenticationService, "currentUser").mockRejectedValue(
    new ApiError("Not signed in.", 401),
  );
  vi.spyOn(dashboardService, "getDashboardSummary").mockResolvedValue(
    getMockDashboardSummary(),
  );
  vi.spyOn(emailService, "getRecentEmailRecords").mockResolvedValue(
    getMockEmailRecords().slice(0, 5),
  );
  vi.spyOn(emailService, "searchEmailRecords").mockImplementation(
    async (filters) => {
      const records = getMockEmailRecords()
        .filter(
          (email) =>
            (!filters.statuses || filters.statuses.includes(email.status)) &&
            (!filters.status || email.status === filters.status) &&
            (!filters.senderId || email.senderId === filters.senderId) &&
            (!filters.subject ||
              email.subject
                .toLowerCase()
                .includes(filters.subject.toLowerCase())) &&
            (!filters.recipientEmail ||
              email.recipientEmail.toLowerCase() ===
                filters.recipientEmail.toLowerCase()),
        )
        .sort((left, right) => left.scheduledAt.localeCompare(right.scheduledAt));
      const page = filters.page ?? 1;
      const pageSize = filters.pageSize ?? 20;
      return {
        items: records.slice((page - 1) * pageSize, page * pageSize),
        page,
        pageSize,
        total: records.length,
      };
    },
  );
  vi.spyOn(senderService, "getSenders").mockResolvedValue(mockSenders);
});

function renderApp(initialPath = "/") {
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <ToastProvider>
        <AuthProvider>
          <AppRoutes />
        </AuthProvider>
      </ToastProvider>
    </MemoryRouter>,
  );
}

describe("application routes", () => {
  it("redirects unauthenticated visitors to the local sign-in page", async () => {
    renderApp();

    expect(
      await screen.findByRole("heading", { name: "Welcome back" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Enter local test workspace" }),
    ).toBeInTheDocument();
  });

  it("opens backend-backed local test access without creating an authenticated user", async () => {
    const user = userEvent.setup();
    renderApp("/login");

    await user.click(
      await screen.findByRole("button", {
        name: "Enter local test workspace",
      }),
    );

    expect(
      await screen.findByRole("heading", { name: "Good morning" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Fictional test data only")).toBeInTheDocument();
  });

  it("supports scheduled-email pagination and recipient search", async () => {
    const user = userEvent.setup();
    renderApp("/login");
    await user.click(
      await screen.findByRole("button", {
        name: "Enter local test workspace",
      }),
    );
    await user.click(
      await screen.findByRole("link", { name: "Scheduled emails" }),
    );

    expect(await screen.findByText("Page 1 of 2")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Next page" }));
    expect(screen.getByText("Page 2 of 2")).toBeInTheDocument();

    await user.type(
      screen.getByRole("searchbox", { name: "Search emails" }),
      "contact15@example.com",
    );
    expect(screen.getByText("Showing 1–1 of 1 emails")).toBeInTheDocument();
    expect(screen.getByText("contact15@example.com")).toBeInTheDocument();
  });

  it("rejects non-example.com recipients in the compose preview", async () => {
    const user = userEvent.setup();
    renderApp("/login");
    await user.click(
      await screen.findByRole("button", {
        name: "Enter local test workspace",
      }),
    );

    await user.click(
      await screen.findByRole("button", { name: /^Compose/ }),
    );
    expect(
      await screen.findByRole("heading", { name: "Compose a test email" }),
    ).toBeInTheDocument();

    await user.type(screen.getByLabelText("Subject"), "Sandbox check");
    await user.type(screen.getByLabelText("Recipients"), "person@example.org");
    await user.type(screen.getByLabelText("Email body"), "Preview only");
    await user.click(
      screen.getByRole("button", { name: "Review test schedule" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Use fictional addresses at example.com only.",
    );
  });
});
