import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";
import { z } from "zod";

const root = fileURLToPath(new URL("../../../", import.meta.url));

const packageJson = z.object({
  version: z.string(),
  dependencies: z.record(z.string(), z.string()).optional(),
});

function packageAt(path: string): z.infer<typeof packageJson> {
  return packageJson.parse(JSON.parse(readFileSync(`${root}${path}`, "utf8")));
}

/**
 * The package ships the web app as `npm run build` built it (web/.next), and
 * a build runs only on the Next.js that built it: on another, a page that
 * sends its browser elsewhere answers 500 (Invalid URL, issue #462).
 */
describe("the web app the package ships", () => {
  it("runs on the Next.js that built it: the package depends on exactly the version installed here", () => {
    expect(packageAt("package.json").dependencies?.next).toBe(
      packageAt("node_modules/next/package.json").version,
    );
  });
});
