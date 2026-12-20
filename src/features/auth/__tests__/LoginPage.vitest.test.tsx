import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockApiFetch, mockLogin, mockNavigate } = vi.hoisted(() => ({
  mockApiFetch: vi.fn(),
  mockLogin: vi.fn(),
  mockNavigate: vi.fn(),
}));

vi.mock("@/utils/api", () => ({
  apiFetch: mockApiFetch,
}));

vi.mock("@/shared/contexts/AuthContext", () => ({
  useAuth: () => ({
    login: mockLogin,
  }),
}));

vi.mock("@/shared/contexts/ThemeContext", () => ({
  useTheme: () => ({
    appLogo: "",
  }),
}));

vi.mock("react-router-dom", async () => {
  const actual = await vi.importActual<typeof import("react-router-dom")>("react-router-dom");
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

vi.mock("@/utils/gsapSetup", () => ({
  gsap: {
    context: (fn: () => void) => {
      fn();
      return { revert: vi.fn() };
    },
    matchMedia: () => ({
      add: vi.fn(),
    }),
    timeline: () => {
      const tl = { from: () => tl };
      return tl;
    },
  },
}));

import LoginPage from "@/features/auth/pages/LoginPage";

describe("LoginPage validation and authentication flow", () => {
  beforeEach(() => {
    mockApiFetch.mockReset();
    mockLogin.mockReset();
    mockNavigate.mockReset();
  });

  it("blocks submission with Zod validation feedback when username is whitespace", async () => {
    const { container } = render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>,
    );

    const form = container.querySelector("form");
    expect(form).not.toBeNull();

    const usernameInput = screen.getByPlaceholderText("Enter your username");
    const passwordInput = screen.getByPlaceholderText("Enter password");

    fireEvent.change(usernameInput, { target: { value: "   " } });
    fireEvent.change(passwordInput, { target: { value: "secret123" } });
    fireEvent.submit(form!);

    await waitFor(() => {
      expect(screen.getByText("Username or email is required")).toBeInTheDocument();
    });
    expect(mockApiFetch).not.toHaveBeenCalled();
  });

  it("authenticates user and redirects to /erp on valid credentials", async () => {
    mockApiFetch.mockResolvedValueOnce({
      ok: true,
      data: {
        user: {
          id: "u1",
          username: "fc_admin",
          name: "FC Admin",
          role: "FC",
        },
        token: "jwt-token",
        dailyAuthKey: "pin-key",
      },
      error: null,
    });

    const { container } = render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>,
    );

    const form = container.querySelector("form")!;
    fireEvent.change(screen.getByPlaceholderText("Enter your username"), {
      target: { value: "fc_admin" },
    });
    fireEvent.change(screen.getByPlaceholderText("Enter password"), {
      target: { value: "ValidPass123!" },
    });
    fireEvent.submit(form);

    await waitFor(() => {
      expect(mockApiFetch).toHaveBeenCalledWith("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({
          username: "fc_admin",
          password: "ValidPass123!",
        }),
      });
      expect(mockLogin).toHaveBeenCalledWith(
        expect.objectContaining({ username: "fc_admin", role: "FC" }),
        "jwt-token",
        "pin-key",
      );
      expect(mockNavigate).toHaveBeenCalledWith("/erp");
    });
  });
});
