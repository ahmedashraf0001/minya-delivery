import { describe, expect, it } from "vitest";
import { unexpectedError } from "../src/shared/http.js";

describe("unexpectedError", () => {
  it("tells the apps to try again when the database did not answer in time", async () => {
    const res = unexpectedError(new DOMException("timed out", "TimeoutError"), "corr-1");
    expect(res.status).toBe(503);
    expect(res.headers.get("Retry-After")).toBe("2");
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("upstream_unavailable");
  });

  it("keeps 500 for real faults", async () => {
    const res = unexpectedError(new Error("boom"), "corr-2");
    expect(res.status).toBe(500);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("internal");
  });
});
