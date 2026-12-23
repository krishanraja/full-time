import { describe, expect, it } from "vitest";
import { Route } from "@/routes/index";

const { validateSearch, loaderDeps } = Route.options as unknown as {
  validateSearch: (search: Record<string, unknown>) => Record<string, unknown>;
  loaderDeps: (input: { search: Record<string, unknown> }) => unknown;
};

// TanStack retains other search values alongside validated keys and embeds
// loader dependencies in the delivered HTML.
const key = (search: Record<string, unknown>) =>
  JSON.parse(JSON.stringify(loaderDeps({ search: { ...search, ...validateSearch(search) } })));

describe("Today document key", () => {
  it("omits account callbacks, tracking values, email and unrelated parameters", () => {
    const drop = "1070a696-8a20-4a09-a52b-012345678901";
    expect(
      key({
        code: "private",
        access_token: "private",
        email: "private",
        other: true,
        pundit: "gaffer",
        drop,
      }),
    ).toEqual({ pundit: "gaffer", drop });
  });

  it.each(["-".repeat(36), ["27851007-32d3-40fd-b4bb-56a4997b3335"], "bad", null])(
    "omits a malformed or non-scalar match and voice %#",
    (drop) => {
      expect(key({ drop, pundit: ["zen", "gaffer"] })).toEqual({});
    },
  );
});
