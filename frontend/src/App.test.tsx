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
  window.history.replaceState({}, "", "/");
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
  vi.spyOn(emailService, "getEmailRecordById").mockImplementation(async (id) => {
    const record = getMockEmailRecords().find((email) => email.id === id);
    if (!record) {
      throw new ApiError("Email job was not found.", 404);
    }
    return record;
  });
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
  it("authenticates with email and password and opens the dashboard", async () => {
    const user = userEvent.setup();
    vi.spyOn(authenticationService, "login").mockResolvedValue({
      id: "manual-user",
      email: "manual@example.com",
      name: "Manual User",
      avatarUrl: null,
      hasGoogleAccount: false,
      hasPassword: true,
    });
    renderApp("/login");

    await user.type(
      screen.getByRole("textbox", { name: "Email ID" }),
      "manual@example.com",
    );
    const password = screen.getByLabelText("Password");
    await user.type(password, "correct horse battery");
    await user.click(screen.getByRole("button", { name: "Show password" }));
    expect(password).toHaveAttribute("type", "text");
    await user.click(screen.getByRole("button", { name: "Hide password" }));
    expect(password).toHaveAttribute("type", "password");
    await user.click(screen.getByRole("button", { name: "Login" }));

    expect(authenticationService.login).toHaveBeenCalledWith(
      "manual@example.com",
      "correct horse battery",
    );
    expect(await screen.findByText("Good morning")).toBeInTheDocument();
  });

  it("submits a valid new account and returns to login without revealing duplicate status", async () => {
    const user = userEvent.setup();
    vi.spyOn(authenticationService, "register").mockResolvedValue();
    renderApp("/login");

    await user.click(screen.getByRole("button", { name: "Sign up" }));
    await user.type(
      screen.getByRole("textbox", { name: "Email ID" }),
      "new-user@example.com",
    );
    await user.type(screen.getByLabelText("Password"), "a sufficiently long password");
    await user.click(screen.getByRole("button", { name: "Create account" }));

    expect(authenticationService.register).toHaveBeenCalledWith(
      "new-user@example.com",
      "a sufficiently long password",
    );
    expect(await screen.findByRole("heading", { name: "Login" })).toBeInTheDocument();
    const registrationMessage = screen.getByText(
      /If registration succeeded/,
    );
    expect(registrationMessage).toHaveTextContent(
      "sign in with your email and password.",
    );
  });

  it("renders the public login page while the session probe is pending", () => {
    vi.spyOn(authenticationService, "currentUser").mockReturnValue(
      new Promise(() => {}),
    );

    renderApp("/login");

    expect(screen.getByRole("heading", { name: "Login" })).toBeInTheDocument();
    expect(
      screen.queryByText("Checking your session…"),
    ).not.toBeInTheDocument();
  });

  it("keeps protected pages behind the pending session check", () => {
    vi.spyOn(authenticationService, "currentUser").mockReturnValue(
      new Promise(() => {}),
    );

    renderApp("/scheduled");

    expect(
      screen.getByRole("status", { name: "Checking your session" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("region", { name: "Scheduled" }),
    ).not.toBeInTheDocument();
  });

  it("renders the login page immediately at the root while checking the session", () => {
    vi.spyOn(authenticationService, "currentUser").mockReturnValue(
      new Promise(() => {}),
    );

    renderApp("/");

    expect(screen.getByRole("heading", { name: "Login" })).toBeInTheDocument();
    expect(
      screen.queryByRole("status", { name: "Checking your session" }),
    ).not.toBeInTheDocument();
  });

  it("redirects unauthenticated visitors to the local sign-in page", async () => {
    renderApp("/scheduled");

    expect(
      await screen.findByRole("heading", { name: "Login" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Enter local test workspace" }),
    ).toBeInTheDocument();
  });

  it("opens local test access on Scheduled without creating an authenticated user", async () => {
    const user = userEvent.setup();
    renderApp("/login");

    await user.click(
      await screen.findByRole("button", {
        name: "Enter local test workspace",
      }),
    );

    expect(await screen.findByRole("region", { name: "Scheduled" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Scheduled" })).toHaveAttribute(
      "aria-current",
      "page",
    );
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
      await screen.findByRole("link", { name: "Scheduled" }),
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
    expect(await screen.findByLabelText("Subject")).toBeInTheDocument();

    await user.type(screen.getByLabelText("Subject"), "Sandbox check");
    await user.type(screen.getByLabelText("Recipients"), "person@example.org");
    await user.type(screen.getByLabelText("Email body"), "Preview only");
    await user.click(
      screen.getByRole("button", { name: "Schedule" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Use fictional addresses at example.com only.",
    );
  });

  it("opens the accessible Send Later picker with local-time presets", async () => {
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

    await user.click(await screen.findByRole("button", { name: "Send Later" }));
    expect(screen.getByRole("dialog", { name: "Send Later" })).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Tomorrow, 10:00 AM" }),
    );
    const selected = screen.getByLabelText("Date and time") as HTMLInputElement;
    expect(new Date(selected.value).getHours()).toBe(10);
    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(
      screen.queryByRole("dialog", { name: "Send Later" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(/Scheduled for .* · Local timezone/),
    ).toBeInTheDocument();
  });

  it("rejects recipient-list files containing non-fictional addresses", async () => {
    const user = userEvent.setup();
    const { container } = renderApp("/login");
    await user.click(
      await screen.findByRole("button", {
        name: "Enter local test workspace",
      }),
    );
    await user.click(
      await screen.findByRole("button", { name: /^Compose/ }),
    );
    await screen.findByLabelText("Subject");
    const list = new File(["person@outside.test"], "recipients.txt", {
      type: "text/plain",
    });
    const listInput = container.querySelector<HTMLInputElement>(
      'input[accept=".txt,.csv,text/plain,text/csv"]',
    );
    if (!listInput) {
      throw new Error("Recipient-list input was not rendered.");
    }
    await user.upload(listInput, list);

    expect(
      await screen.findByText(
        "Lists may contain fictional @example.com addresses only, with no headers.",
      ),
    ).toBeInTheDocument();
  });

  it("opens a safe plain-text details page without sender addresses", async () => {
    const user = userEvent.setup();
    renderApp("/login");
    await user.click(
      await screen.findByRole("button", {
        name: "Enter local test workspace",
      }),
    );
    await user.click(
      await screen.findByRole("link", { name: "Scheduled" }),
    );
    await user.click(
      await screen.findByRole("link", {
        name: "Open email: Welcome to the sandbox",
      }),
    );

    expect(
      await screen.findByRole("heading", { name: "Welcome to the sandbox" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Sender address hidden for test-sender privacy"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Delete unavailable" }),
    ).toBeDisabled();
    expect(
      screen.getByText("Attachments are not supported"),
    ).toBeInTheDocument();
  });
});
