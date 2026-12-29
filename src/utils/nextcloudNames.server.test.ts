import { expect, it, vi } from "vitest";

const BASE = "https://cloud.example.com";
vi.mock("./nextcloud.server", () => ({
  getConnection: async () => ({ access_token: "t", base_url: BASE }),
  trimBaseUrl: (u: string) => u,
  filesById: async () => [],
  fileAtPath: async (_user: string, path: string) => {
    if (path === "/bad.pdf") throw new Error("Nextcloud lookup failed [503]");
    return { name: path.slice(1), path, file_id: "7", link_url: `${BASE}/f/7`, is_dir: false };
  },
}));

import { refreshNames } from "./nextcloudNames.server";

it("still repairs and reports the other files when one lookup fails", async () => {
  const rows = ["ok1.pdf", "bad.pdf", "ok2.pdf"].map((name) => ({
    id: name,
    display_name: name,
    link_url: `${BASE}/apps/files/?dir=%2F&scrollto=${name}`,
    external_id: null,
    external_path: null,
  }));
  const saved: string[] = [];
  const sb = {
    from: () => ({
      select: () => ({ eq: () => ({ in: async () => ({ data: rows, error: null }) }) }),
      update: () => ({
        eq: async (_col: string, id: string) => {
          saved.push(id);
          return { error: null };
        },
      }),
    }),
  };
  const done = await refreshNames(sb as never, "u", {
    attachments: rows.map((r) => r.id),
    imports: [],
  });
  expect(saved).toEqual(["ok1.pdf", "ok2.pdf"]);
  expect(done).toEqual({ attachments: ["ok1.pdf", "ok2.pdf"], imports: [] });
});
