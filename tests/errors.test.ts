import { DoofpiClientError, DoofpiError } from "doofpi";
import { describe, expect, it } from "vitest";
import { classifyError } from "../src/classify-error";
import { safeFetch } from "../src/runtime/safe-fetch";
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

describe("safeFetch", () => {
  it("returns the data of a call that succeeds", async () => {
    expect(await safeFetch(async () => 42)).toEqual({ data: 42 });
  });

  it("passes an error the API answered with through", async () => {
    const error = clientError(403);
    const result = await safeFetch(async () => Promise.reject(error));
    expect(result).toEqual({ error });
  });

  it("turns a lost connection or a timeout into status 0", async () => {
    for (const thrown of [new TypeError("fetch failed"), timeout()]) {
      const result = await safeFetch(async () => Promise.reject(thrown));
      expect("error" in result && result.error.status).toBe(0);
    }
  });

  it("turns anything else into status 500", async () => {
    const result = await safeFetch(async () => Promise.reject(new Error("x")));
    expect("error" in result && result.error.status).toBe(500);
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
