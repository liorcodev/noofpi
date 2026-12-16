import { DoofpiClientError, DoofpiError } from "doofpi";
import { describe, expect, it } from "vitest";
import { classifyError } from "../src/classify-error";
import { safeDoofpi } from "../src/runtime/safe-doofpi";
import { toDoofpiError } from "../src/server/to-doofpi-error";

const clientError = (status: number) =>
  new DoofpiClientError({ message: "failed", status });
const timeout = () => new DOMException("timed out", "TimeoutError");

describe("classifyError", () => {
  it("tells the API's answer, a missing answer and anything else apart", () => {
    expect(classifyError(clientError(404))).toBe("client");
    expect(classifyError(new TypeError("fetch failed"))).toBe("network");
    expect(classifyError(timeout())).toBe("network");
    expect(classifyError(new Error("boom"))).toBe("unknown");
    expect(classifyError(new DOMException("stopped", "AbortError"))).toBe(
      "unknown",
    );
  });
});

describe("safeDoofpi", () => {
  it("returns the data of a call that succeeds", async () => {
    expect(await safeDoofpi(async () => 42)).toEqual({ data: 42 });
  });

  it("passes an error the API answered with through", async () => {
    const error = clientError(403);
    const result = await safeDoofpi(async () => Promise.reject(error));
    expect(result).toEqual({ error });
  });

  it("turns a lost connection or a timeout into status 0", async () => {
    for (const thrown of [new TypeError("fetch failed"), timeout()]) {
      const result = await safeDoofpi(async () => Promise.reject(thrown));
      expect("error" in result && result.error.status).toBe(0);
    }
  });

  it("turns anything else into status 500", async () => {
    const result = await safeDoofpi(async () => Promise.reject(new Error("x")));
    expect("error" in result && result.error.status).toBe(500);
  });
});

describe("safeDoofpi callbacks", () => {
  it("runs onSuccess with the data, then finally", async () => {
    const calls: unknown[] = [];
    const result = await safeDoofpi(async () => 42, {
      onSuccess: (data) => calls.push(["success", data]),
      onError: () => calls.push("error"),
      finally: () => calls.push("finally"),
    });
    expect(result).toEqual({ data: 42 });
    expect(calls).toEqual([["success", 42], "finally"]);
  });

  it("runs onError with the error, then finally", async () => {
    const error = clientError(403);
    const calls: unknown[] = [];
    const result = await safeDoofpi(async () => Promise.reject(error), {
      onSuccess: () => calls.push("success"),
      onError: (e) => calls.push(["error", e]),
      finally: () => calls.push("finally"),
    });
    expect(result).toEqual({ error });
    expect(calls).toEqual([["error", error], "finally"]);
  });

  it("awaits async callbacks in order", async () => {
    const calls: string[] = [];
    await safeDoofpi(async () => 1, {
      onSuccess: async () => {
        await Promise.resolve();
        calls.push("success");
      },
      finally: () => {
        calls.push("finally");
      },
    });
    expect(calls).toEqual(["success", "finally"]);
  });

  it("runs finally even when a callback throws", async () => {
    let finished = false;
    await expect(
      safeDoofpi(async () => 1, {
        onSuccess: () => {
          throw new Error("callback failed");
        },
        finally: () => {
          finished = true;
        },
      }),
    ).rejects.toThrow("callback failed");
    expect(finished).toBe(true);
  });
});

describe("toDoofpiError", () => {
  it("keeps the status of the API's answer and picks the message by status", () => {
    const options = {
      messages: { 401: "Wrong password" },
      fallback: "Try again",
    };
    const known = toDoofpiError(clientError(401), options);
    expect(known).toBeInstanceOf(DoofpiError);
    expect([known.status, known.message]).toEqual([401, "Wrong password"]);
    const other = toDoofpiError(clientError(409), options);
    expect([other.status, other.message]).toEqual([409, "Try again"]);
    expect(toDoofpiError(clientError(500)).message).toBe("Unexpected error");
  });

  it("answers 503 without an answer and 500 for anything else", () => {
    expect(toDoofpiError(new TypeError("fetch failed")).status).toBe(503);
    expect(toDoofpiError(timeout()).status).toBe(503);
    expect(toDoofpiError(new Error("boom")).status).toBe(500);
  });
});
