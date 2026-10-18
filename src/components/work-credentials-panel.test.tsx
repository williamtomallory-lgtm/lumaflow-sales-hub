import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { WorkCredentialsPanel } from "./work-credentials-panel";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function metadataResponse(entries: unknown[] = []) {
  return Response.json({ data: { entries, protected: true } });
}

it("shows metadata only and keeps the password field masked", async () => {
  const fetch = vi.fn().mockResolvedValue(metadataResponse([{ id: "one", website: "https://example.com", username: "alice@example.com", password: "secret-password", createdAt: "2026-10-15T12:00:00.000Z", remembered: true }]));
  vi.stubGlobal("fetch", fetch);
  render(<WorkCredentialsPanel />);
  expect(await screen.findByText("https://example.com")).toBeInTheDocument();
  expect(screen.getByText("alice@example.com · 已保护")).toBeInTheDocument();
  expect(screen.queryByText("secret-password")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Add" }));
  const password = screen.getByLabelText("Password");
  expect(password).toHaveAttribute("type", "password");
  fireEvent.click(screen.getByRole("button", { name: "显示密码" }));
  expect(password).toHaveAttribute("type", "text");
  expect(screen.getByRole("button", { name: "隐藏密码" })).toBeInTheDocument();
});

it("sends only the requested save payload and never writes browser storage", async () => {
  const fetch = vi.fn().mockResolvedValueOnce(metadataResponse()).mockResolvedValueOnce(Response.json({ data: { entry: { id: "saved", website: "https://ca.attitudeliving.com", username: "new@example.com", createdAt: "2026-10-15T12:01:00.000Z", remembered: true } } }));
  vi.stubGlobal("fetch", fetch);
  const setItem = vi.spyOn(window.localStorage, "setItem");
  render(<WorkCredentialsPanel defaultWebsite="https://ca.attitudeliving.com" />);
  fireEvent.click(await screen.findByRole("button", { name: "Add" }));
  fireEvent.change(screen.getByLabelText("Username or email"), { target: { value: "new@example.com" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "a-strong-password" } });
  fireEvent.click(screen.getByRole("button", { name: "Enter" }));
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  expect(fetch.mock.calls[1]?.[0]).toBe("/api/v1/work/credentials");
  expect(JSON.parse(fetch.mock.calls[1]?.[1]?.body)).toEqual({ website: "https://ca.attitudeliving.com", username: "new@example.com", password: "a-strong-password", remember: true });
  expect(setItem).not.toHaveBeenCalled();
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(screen.queryByDisplayValue("a-strong-password")).not.toBeInTheDocument();
  expect(screen.getByText("凭据已保存")).toBeInTheDocument();
});

it("keeps the dialog open on a server error and clears the password on cancel", async () => {
  const fetch = vi.fn().mockResolvedValueOnce(metadataResponse()).mockResolvedValueOnce(Response.json({ error: { message: "凭据保存失败" } }, { status: 422 }));
  vi.stubGlobal("fetch", fetch);
  const setItem = vi.spyOn(window.localStorage, "setItem");
  render(<WorkCredentialsPanel />);
  fireEvent.click(await screen.findByRole("button", { name: "Add" }));
  fireEvent.change(screen.getByLabelText("Website"), { target: { value: "https://example.com" } });
  fireEvent.change(screen.getByLabelText("Username or email"), { target: { value: "alice" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "a-strong-password" } });
  fireEvent.click(screen.getByRole("button", { name: "Enter" }));
  await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("凭据保存失败"));
  expect(screen.getByRole("dialog")).toBeInTheDocument();
  expect(screen.getByLabelText("Password")).toHaveValue("a-strong-password");
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Add" }));
  expect(screen.getByLabelText("Password")).toHaveValue("");
  expect(setItem).not.toHaveBeenCalled();
});
