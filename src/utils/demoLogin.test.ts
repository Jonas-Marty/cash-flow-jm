import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEMO_USERS } from "../../scripts/dev/seed/household";
import { DEMO_LOGINS } from "@/lib/demoLogin";
import { isDevSupabaseUrl } from "@/lib/env";
import { createDemoLoginToken, existingDemoLogins } from "./demoLogin.server";

const { listUsers, generateLink } = vi.hoisted(() => ({
  listUsers: vi.fn(),
  generateLink: vi.fn(),
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { auth: { admin: { listUsers, generateLink } } },
}));

// Hosts only: docsParity reads every full URL in src/ as a host the app contacts.
const url = (host: string) => `https://${host}`;
const DEV = url("dev-cash-flow-supabase.example.ch");
const PROD = url("cash-flow-supabase.example.ch");

beforeEach(() => {
  const emails = ["lea@demo.invalid", "admin@demo.invalid", "real@example.ch"];
  listUsers.mockReset().mockResolvedValue({
    data: { users: emails.map((email) => ({ email })) },
    error: null,
  });
  generateLink
    .mockReset()
    .mockResolvedValue({ data: { properties: { hashed_token: "tok" } }, error: null });
});
afterEach(() => vi.unstubAllEnvs());

describe("isDevSupabaseUrl", () => {
  it.each([DEV, url("dev.localhost:8000"), url("supabase.dev.example.ch")])("%s", (u) => {
    expect(isDevSupabaseUrl(u)).toBe(true);
  });
  it.each([PROD, url("devices.example.ch"), url("example.ch/dev"), "", undefined])(
    "not %s",
    (u) => {
      expect(isDevSupabaseUrl(u)).toBe(false);
    },
  );
});

describe("demo login", () => {
  it("offers the demo users that exist, on dev", async () => {
    vi.stubEnv("SUPABASE_URL", DEV);
    expect(await existingDemoLogins()).toEqual(["lea@demo.invalid", "admin@demo.invalid"]);
    expect(await createDemoLoginToken("lea@demo.invalid")).toBe("tok");
  });

  it.each([PROD, ""])("does nothing when the server's Supabase is %j", async (u) => {
    vi.stubEnv("SUPABASE_URL", u);
    expect(await existingDemoLogins()).toEqual([]);
    await expect(createDemoLoginToken("lea@demo.invalid")).rejects.toThrow("not available");
    expect(listUsers).not.toHaveBeenCalled();
    expect(generateLink).not.toHaveBeenCalled();
  });

  it.each(["real@example.ch", "max@demo.invalid", "someone@demo.invalid"])(
    "refuses %s: not a demo user, or not seeded",
    async (email) => {
      vi.stubEnv("SUPABASE_URL", DEV);
      await expect(createDemoLoginToken(email)).rejects.toThrow("not available");
      expect(generateLink).not.toHaveBeenCalled();
    },
  );

  it("knows every user the seed creates", () => {
    expect(DEMO_LOGINS).toEqual(expect.arrayContaining(DEMO_USERS.map((u) => u.email)));
  });
});
