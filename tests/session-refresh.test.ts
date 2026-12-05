import { afterEach, describe, expect, it, vi } from "vitest";
import { ref } from "vue";
import { refreshSession } from "../src/runtime/session";

afterEach(() => vi.unstubAllGlobals());

const browser = (response: Partial<Response> & { json?: () => unknown }) => {
  const fetchMock = vi.fn(async () => response);
  vi.stubGlobal("window", {});
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
};

describe("refreshSession", () => {
  it("loads the exposed data into the state, sending the cookie", async () => {
    const fetchMock = browser({
      ok: true,
      json: async () => ({ data: { user: { id: "u1" } } }),
    });
    const state = ref<unknown>({});
    await refreshSession(state);
    expect(state.value).toEqual({ user: { id: "u1" } });
    expect(fetchMock).toHaveBeenCalledWith("/_noofpi/session", {
      headers: { accept: "application/json" },
      credentials: "same-origin",
    });
  });

  it("empties the state when the visitor has no session", async () => {
    browser({ ok: true, json: async () => ({}) });
    const state = ref<unknown>({ user: { id: "u1" } });
    await refreshSession(state);
    expect(state.value).toEqual({});
  });

  it("keeps the old state and throws when the request fails", async () => {
    browser({ ok: false, status: 500 });
    const state = ref<unknown>({ user: { id: "u1" } });
    await expect(refreshSession(state)).rejects.toThrow("(500)");
    expect(state.value).toEqual({ user: { id: "u1" } });
  });

  it("does nothing on the server", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const state = ref<unknown>({ a: 1 });
    await refreshSession(state);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(state.value).toEqual({ a: 1 });
  });
});
