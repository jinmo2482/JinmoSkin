import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadThemeDirectory } from "@open-chatgpt-skin/theme-core";

const roots: string[] = [];
const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) =>
    rm(root, { recursive: true, force: true })
  ));
});

async function createThemeDirectory(
  assets: Record<string, unknown>,
  files: Readonly<Record<string, Uint8Array>>,
): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "ocs-directory-"));
  roots.push(root);
  const base = JSON.parse(await readFile(
    resolve("themes/builtin/mountain-mist/theme.json"),
    "utf8",
  )) as Record<string, unknown>;
  await writeFile(join(root, "theme.json"), `${JSON.stringify({
    ...base,
    id: "directory-test",
    name: "Directory Test",
    version: "1.0.0",
    assets,
  }, null, 2)}\n`, "utf8");
  for (const [name, bytes] of Object.entries(files)) {
    const path = join(root, ...name.split("/"));
    await mkdir(join(path, ".."), { recursive: true });
    await writeFile(path, bytes);
  }
  return root;
}

describe("loadThemeDirectory", () => {
  it("loads the validated mountain-mist bundle", async () => {
    const bundle = await loadThemeDirectory(resolve("themes/builtin/mountain-mist"));
    expect(bundle.theme).toMatchObject({ id: "mountain-mist", version: "1.3.0" });
    expect(bundle.files.has("assets/background.webp")).toBe(true);
  });

  it("rejects unsafe theme documents before reading referenced files", async () => {
    const root = await mkdtemp(join(tmpdir(), "ocs-directory-"));
    roots.push(root);
    await mkdir(join(root, "assets"));
    await writeFile(join(root, "theme.json"), JSON.stringify({
      schemaVersion: 1,
      kind: "theme",
      id: "bad-theme",
      name: "bad",
      version: "1.0.0",
      author: "test",
      assets: { background: "../secret.webp" },
    }));
    await expect(loadThemeDirectory(root)).rejects.toMatchObject({
      code: "THEME_SCHEMA_INVALID",
    });
  });

  it("loads an independent profile avatar and all four suggestion icons", async () => {
    const files = Object.fromEntries([
      "background",
      "profile-avatar",
      "suggestion-1",
      "suggestion-2",
      "suggestion-3",
      "suggestion-4",
    ].map((name) => [`assets/${name}.png`, png]));
    const root = await createThemeDirectory({
      background: "assets/background.png",
      profileAvatar: "assets/profile-avatar.png",
      suggestionIcons: {
        card1: "assets/suggestion-1.png",
        card2: "assets/suggestion-2.png",
        card3: "assets/suggestion-3.png",
        card4: "assets/suggestion-4.png",
      },
    }, files);

    const bundle = await loadThemeDirectory(root);

    expect([...bundle.files.keys()].sort()).toEqual(Object.keys(files).sort());
  });

  it("reads a file referenced by multiple slots only once", async () => {
    const root = await createThemeDirectory({
      background: "assets/shared.png",
      portrait: "assets/shared.png",
      profileAvatar: "assets/shared.png",
      suggestionIcons: {
        card1: "assets/shared.png",
        card2: "assets/shared.png",
        card3: "assets/shared.png",
        card4: "assets/shared.png",
      },
    }, { "assets/shared.png": png });

    const bundle = await loadThemeDirectory(root);

    expect([...bundle.files.keys()]).toEqual(["assets/shared.png"]);
  });

  it("reports a stable error for a missing declared asset", async () => {
    const root = await createThemeDirectory({
      background: "assets/background.png",
      profileAvatar: "assets/missing.png",
    }, { "assets/background.png": png });

    await expect(loadThemeDirectory(root)).rejects.toMatchObject({
      code: "ASSET_MISSING",
      message: "missing declared asset: assets/missing.png",
    });
  });

  it("rejects case-folded path collisions", async () => {
    const files: Record<string, Uint8Array> = { "assets/shared.png": png };
    if (process.platform !== "win32") files["assets/SHARED.png"] = png;
    const root = await createThemeDirectory({
      background: "assets/shared.png",
      profileAvatar: "assets/SHARED.png",
    }, files);

    await expect(loadThemeDirectory(root)).rejects.toMatchObject({
      code: "ASSET_PATH_COLLISION",
    });
  });

  it.each([
    "../secret.png",
    "/absolute.png",
    "assets/../secret.png",
    "assets/CON.png",
  ])("rejects an unsafe declared path before file access: %s", async (path) => {
    const root = await createThemeDirectory({ background: path }, {});

    await expect(loadThemeDirectory(root)).rejects.toMatchObject({
      code: "THEME_SCHEMA_INVALID",
    });
  });
});
