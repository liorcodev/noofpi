import { DoofpiClientError, DoofpiError } from "doofpi";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "vue";
import { z } from "zod";
import { classifyError } from "../src/classify-error";
import { createCookieJar } from "../src/cookies";
import {
  defineErrorPlugin,
  onDoofpiError,
  useTranslatedSchema,
} from "../src/runtime/doofpi-errors";
import { useDoofpiForm } from "../src/runtime/form";
import { createI18n, I18N_KEY } from "../src/runtime/i18n";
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

  it("passes on the message, issues and details.key below 500, never the upstream error", () => {
    const issues = [
      { code: "custom", path: ["name"], message: "Taken" },
    ] as any;
    const upstream = (status: number) =>
      new DoofpiClientError({
        message: "Taken",
        status,
        issues,
        details: { key: "errors.taken", reason: "private" },
      });
    const known = toDoofpiError(upstream(409));
    expect([known.message, known.issues, known.details, known.error]).toEqual([
      "Taken",
      issues,
      { key: "errors.taken" },
      undefined,
    ]);
    const broken = toDoofpiError(upstream(500));
    expect([broken.message, broken.issues, broken.details]).toEqual([
      "Unexpected error",
      undefined,
      undefined,
    ]);
  });
});

describe("global error handler", () => {
  afterEach(() => vi.unstubAllGlobals());

  const fail =
    (status: number, extra: object = {}) =>
    () =>
      Promise.reject(
        new DoofpiClientError({ message: "Plain text", status, ...extra }),
      );

  const messages = {
    errors: {
      taken: "Nom pris",
      generic: "Erreur",
      status: { 401: "Connectez-vous" },
    },
    validation: {
      too_small: "Au moins {minimum}",
      name: { taken: "Ce nom est pris" },
    },
    titles: { save: "Échec" },
  };

  /** An app with `i18n` and the plugin, as a browser would run it */
  const setup = () => {
    vi.stubGlobal("window", {});
    const app = createApp({});
    app.provide(
      I18N_KEY,
      createI18n({
        config: { locales: ["fr"], defaultLocale: "fr" },
        catalog: { fr: messages },
        locale: "fr",
        cookies: createCookieJar({}),
      }),
    );
    const shown: object[] = [];
    defineErrorPlugin((text) => shown.push(text))({
      app,
      router: {} as any,
      server: false,
    });
    return { app, shown };
  };

  it("runs only for calls without their own onError", async () => {
    vi.stubGlobal("window", {});
    const seen: unknown[] = [];
    const remove = onDoofpiError((error, title) =>
      seen.push([error.status, title]),
    );
    await safeDoofpi(fail(403), { errorTitle: "Delete failed" });
    await safeDoofpi(fail(404), { onError: () => {} });
    remove();
    await safeDoofpi(fail(403));
    expect(seen).toEqual([[403, "Delete failed"]]);
  });

  it("shows details.key, then the status text, then the generic one", async () => {
    const { shown } = setup();
    await safeDoofpi(fail(401, { details: { key: "errors.taken" } }), {
      errorTitle: "titles.save",
    });
    await safeDoofpi(fail(401));
    await safeDoofpi(fail(418), { errorTitle: "Plain title" });
    expect(shown).toEqual([
      { title: "Échec", description: "Nom pris" },
      { title: "Connectez-vous" },
      { title: "Plain title", description: "Erreur" },
    ]);
  });

  it("translates schema and server issues by field and rule", async () => {
    const { app, shown } = setup();
    const schema = z.object({ name: z.string().min(2, "Too short") });
    const form = app.runWithContext(() =>
      useDoofpiForm(schema, {
        initial: { name: "a" },
        onSubmit: fail(409, {
          issues: [
            {
              code: "custom",
              path: ["name"],
              message: "Taken",
              params: { rule: "taken" },
            },
          ],
        }),
      }),
    );
    await form.submit();
    expect(form.errors.value).toEqual({ name: ["Au moins 2"] });
    form.values.name = "abc";
    await form.submit();
    expect(form.errors.value).toEqual({ name: ["Ce nom est pris"] });
    // Field errors show under their fields, so without an `errorTitle` there is nothing more to show
    expect(shown).toEqual([]);
  });

  it("leaves a schema as it is without i18n", () => {
    const schema = z.string().min(2, "Too short");
    expect(useTranslatedSchema(schema)).toBe(schema);
  });
});
