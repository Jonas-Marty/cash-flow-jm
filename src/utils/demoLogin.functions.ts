import { createServerFn } from "@tanstack/react-start";
import * as z from "zod";
import { createDemoLoginToken, existingDemoLogins } from "./demoLogin.server";

// Public, like the login page that calls them; demoLogin.server.ts refuses
// everything outside the dev stack.

export const listDemoLogins = createServerFn({ method: "GET" }).handler(() => existingDemoLogins());

export const startDemoLogin = createServerFn({ method: "POST" })
  .inputValidator((d: { email: string }) => z.object({ email: z.string().max(200) }).parse(d))
  .handler(async ({ data }) => ({ tokenHash: await createDemoLoginToken(data.email) }));
