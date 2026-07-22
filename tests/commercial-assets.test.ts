import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  createCommercialThemeCatalog,
  DESKTOP_COMMERCIAL_PROFILE,
  getCommercialAssetProfile,
  parseCommercialAssetPolicy,
  readCommercialAssetPolicy,
  sha256,
  verifyCommercialAssetPayload,
  verifyCommercialAssetSource,
  type CommercialAssetPolicy,
} from "../scripts/commercial-assets.js";

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) =>
    rm(root, { recursive: true, force: true })
  ));
});

function png(marker: number): Uint8Array {
  return Uint8Array.from([
    0x89,
    0x50,
    0x4e,
    0x47,
    0x0d,
    0x0a,
    0x1a,
    0x0a,
    marker,
  ]);
}

function webp(marker: number): Uint8Array {
  return Uint8Array.from([
    0x52,
    0x49,
    0x46,
    0x46,
    0,
    0,
    0,
    0,
    0x57,
    0x45,
    0x42,
    0x50,
    marker,
  ]);
}

function json(value: unknown): Uint8Array {
  return Buffer.from(`${JSON.stringify(value, null, 2)}\n`);
}

async function writeBytes(
  root: string,
  path: string,
  bytes: Uint8Array | string,
): Promise<void> {
  const target = join(root, ...path.split("/"));
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, bytes);
}

type MutablePolicy = {
  schemaVersion: number;
  monitoredRoots: string[];
  files: Array<{
    path: string;
    classification: string;
    sha256: string;
    mediaType: string | null;
    releaseTargets: string[];
  }>;
  themes: Array<{
    id: string;
    path: string;
    classification: string;
    releaseTargets: string[];
  }>;
  profiles: Record<string, {
    assetPaths: string[];
    themeIds: string[];
    rootNotices: string[];
  }>;
};

interface SourceFixture {
  readonly root: string;
  readonly policyPath: string;
  readonly policy: MutablePolicy;
}

async function createSourceFixture(): Promise<SourceFixture> {
  const root = await mkdtemp(join(tmpdir(), "jinmoskin-commercial-assets-"));
  roots.push(root);
  const background = webp(3);
  const preview = webp(4);
  const themeDocument = json({
    schemaVersion: 3,
    kind: "theme",
    id: "jinmo-midnight",
    version: "1.0.0",
    assets: { background: "assets/background.webp" },
    rights: {
      licenseId: "MIT",
      attribution: "JinmoSkin Contributors",
      localOnly: false,
    },
  });
  const themeManifest = json({
    schemaVersion: 1,
    themeId: "jinmo-midnight",
    themeVersion: "1.0.0",
    files: {
      "theme.json": {
        bytes: themeDocument.length,
        sha256: sha256(themeDocument),
      },
      "assets/background.webp": {
        bytes: background.length,
        sha256: sha256(background),
      },
      "preview.webp": {
        bytes: preview.length,
        sha256: sha256(preview),
      },
    },
  });
  const values = new Map<string, Uint8Array | string>([
    ["LICENSE", "MIT License\n"],
    ["THIRD_PARTY_NOTICES.md", "# Complete notices\n"],
    [
      "assets/branding/jinmoskin-mark.svg",
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><path fill="#123456" d="M2 2h28v28H2z"/></svg>\n',
    ],
    ["assets/blocked.png", png(1)],
    ["docs/assets/demo.png", png(2)],
    [
      "themes/catalog.json",
      json({
        schemaVersion: 1,
        builtins: [{
          id: "jinmo-midnight",
          path: "builtin/jinmo-midnight",
        }, {
          id: "upstream-fixture",
          path: "builtin/upstream-fixture",
        }],
        recipes: [],
      }),
    ],
    ["themes/builtin/jinmo-midnight/theme.json", themeDocument],
    ["themes/builtin/jinmo-midnight/manifest.json", themeManifest],
    ["themes/builtin/jinmo-midnight/LICENSE.md", "MIT License\nJinmoSkin provenance\n"],
    ["themes/builtin/jinmo-midnight/PROVENANCE.md", "Generated without third-party assets\n"],
    ["themes/builtin/jinmo-midnight/assets/background.webp", background],
    ["themes/builtin/jinmo-midnight/preview.webp", preview],
  ]);
  for (const [path, bytes] of values) await writeBytes(root, path, bytes);

  const distributable = new Set([
    "LICENSE",
    "THIRD_PARTY_NOTICES.md",
    "assets/branding/jinmoskin-mark.svg",
    "themes/builtin/jinmo-midnight/theme.json",
    "themes/builtin/jinmo-midnight/manifest.json",
    "themes/builtin/jinmo-midnight/LICENSE.md",
    "themes/builtin/jinmo-midnight/PROVENANCE.md",
    "themes/builtin/jinmo-midnight/assets/background.webp",
    "themes/builtin/jinmo-midnight/preview.webp",
  ]);
  const policy: MutablePolicy = {
    schemaVersion: 1,
    monitoredRoots: ["assets", "themes", "docs/assets"],
    files: await Promise.all([...values].map(async ([path]) => ({
      path,
      classification: path === "assets/blocked.png"
        ? "blocked"
        : path === "docs/assets/demo.png" || path === "themes/catalog.json"
        ? "development-demo"
        : "jinmoskin-distributable",
      sha256: sha256(await readFile(join(root, ...path.split("/")))),
      mediaType: path.endsWith(".svg")
        ? "image/svg+xml"
        : path.endsWith(".png")
        ? "image/png"
        : path.endsWith(".webp")
        ? "image/webp"
        : null,
      releaseTargets: distributable.has(path)
        ? [DESKTOP_COMMERCIAL_PROFILE]
        : [],
    }))),
    themes: [{
      id: "jinmo-midnight",
      path: "themes/builtin/jinmo-midnight",
      classification: "jinmoskin-distributable",
      releaseTargets: [DESKTOP_COMMERCIAL_PROFILE],
    }],
    profiles: {
      [DESKTOP_COMMERCIAL_PROFILE]: {
        assetPaths: [
          "assets/branding/jinmoskin-mark.svg",
        ],
        themeIds: ["jinmo-midnight"],
        rootNotices: ["LICENSE", "THIRD_PARTY_NOTICES.md"],
      },
    },
  };
  const policyPath = "config/commercial-assets.json";
  await writeBytes(root, policyPath, `${JSON.stringify(policy, null, 2)}\n`);
  return { root, policyPath, policy };
}

async function savePolicy(fixture: SourceFixture): Promise<void> {
  await writeBytes(
    fixture.root,
    fixture.policyPath,
    `${JSON.stringify(fixture.policy, null, 2)}\n`,
  );
}

function policyFile(fixture: SourceFixture, path: string) {
  return fixture.policy.files.find((entry) => entry.path === path)!;
}

async function replacePolicyFile(
  fixture: SourceFixture,
  path: string,
  bytes: Uint8Array | string,
): Promise<void> {
  await writeBytes(fixture.root, path, bytes);
  policyFile(fixture, path).sha256 = sha256(
    await readFile(join(fixture.root, ...path.split("/"))),
  );
  await savePolicy(fixture);
}

async function walk(root: string, current = root): Promise<string[]> {
  const files: string[] = [];
  for (const entry of await readdir(current, { withFileTypes: true })) {
    const path = join(current, entry.name);
    if (entry.isDirectory()) files.push(...await walk(root, path));
    else if (entry.isFile()) files.push(relative(root, path).split(sep).join("/"));
  }
  return files.sort();
}

async function writeReleaseManifest(
  payloadRoot: string,
  themes: readonly string[] = ["jinmo-midnight"],
): Promise<void> {
  const files: Record<string, { bytes: number; sha256: string }> = {};
  for (const path of (await walk(payloadRoot)).filter((entry) =>
    entry !== "release-manifest.json"
  )) {
    const bytes = await readFile(join(payloadRoot, ...path.split("/")));
    files[path] = { bytes: bytes.length, sha256: sha256(bytes) };
  }
  await writeBytes(payloadRoot, "release-manifest.json", json({
    schemaVersion: 1,
    product: "JinmoSkin",
    themes,
    files,
  }));
}

async function createPayload(fixture: SourceFixture): Promise<string> {
  const payloadRoot = await mkdtemp(join(tmpdir(), "jinmoskin-commercial-payload-"));
  roots.push(payloadRoot);
  const policy = parseCommercialAssetPolicy(fixture.policy);
  const profile = getCommercialAssetProfile(policy);
  for (const file of profile.releaseFiles) {
    const target = join(payloadRoot, ...file.path.split("/"));
    await mkdir(dirname(target), { recursive: true });
    await copyFile(join(fixture.root, ...file.path.split("/")), target);
  }
  const sourceCatalog = JSON.parse(await readFile(
    join(fixture.root, "themes", "catalog.json"),
    "utf8",
  ));
  await writeBytes(
    payloadRoot,
    "themes/catalog.json",
    json(createCommercialThemeCatalog(sourceCatalog, profile)),
  );
  await writeBytes(payloadRoot, "JinmoSkin.cmd", "@echo off\n");
  await writeReleaseManifest(payloadRoot);
  return payloadRoot;
}

describe("commercial asset source policy", () => {
  it("strictly verifies a fully classified distributable source tree", async () => {
    const fixture = await createSourceFixture();
    const result = await verifyCommercialAssetSource({
      workspaceRoot: fixture.root,
      policyPath: fixture.policyPath,
    });

    expect(result).toMatchObject({
      filesVerified: 12,
      distributableFiles: 9,
      profile: {
        id: DESKTOP_COMMERCIAL_PROFILE,
        themes: [{ id: "jinmo-midnight", catalogPath: "builtin/jinmo-midnight" }],
      },
    });
    await expect(readCommercialAssetPolicy(fixture.root, fixture.policyPath))
      .resolves.toMatchObject({ schemaVersion: 1 });
  });

  it("rejects unknown monitored files and hash drift", async () => {
    const unknown = await createSourceFixture();
    await writeBytes(unknown.root, "assets/unclassified.png", png(9));
    await expect(verifyCommercialAssetSource({
      workspaceRoot: unknown.root,
      policyPath: unknown.policyPath,
    })).rejects.toMatchObject({
      code: "COMMERCIAL_ASSET_UNKNOWN",
      assetPath: "assets/unclassified.png",
    });

    const changed = await createSourceFixture();
    await writeBytes(changed.root, "assets/branding/jinmoskin-mark.svg", "<svg></svg>");
    await expect(verifyCommercialAssetSource({
      workspaceRoot: changed.root,
      policyPath: changed.policyPath,
    })).rejects.toMatchObject({
      code: "COMMERCIAL_ASSET_HASH_MISMATCH",
      assetPath: "assets/branding/jinmoskin-mark.svg",
    });
  });

  it.each([
    ["duplicate", "assets/blocked.png", "assets/blocked.png", "COMMERCIAL_ASSET_DUPLICATE"],
    ["case collision", "Assets/Blocked.png", "assets/blocked.png", "COMMERCIAL_ASSET_CASE_COLLISION"],
  ] as const)("rejects %s policy paths", async (_label, changedPath, sourcePath, code) => {
    const fixture = await createSourceFixture();
    const source = structuredClone(policyFile(fixture, sourcePath));
    source.path = changedPath;
    fixture.policy.files.push(source);
    await savePolicy(fixture);

    await expect(readCommercialAssetPolicy(fixture.root, fixture.policyPath))
      .rejects.toMatchObject({ code });
  });

  it("rejects symbolic links anywhere below a monitored root", async () => {
    const fixture = await createSourceFixture();
    const target = join(fixture.root, "outside-fixture");
    await mkdir(target);
    const link = join(fixture.root, "assets", "linked-fixture");
    await symlink(target, link, process.platform === "win32" ? "junction" : "dir");

    await expect(verifyCommercialAssetSource({
      workspaceRoot: fixture.root,
      policyPath: fixture.policyPath,
    })).rejects.toMatchObject({
      code: "COMMERCIAL_ASSET_SYMLINK",
      assetPath: "assets/linked-fixture",
    });
  });

  it("allows release targets only on jinmoskin-distributable entries", async () => {
    const fixture = await createSourceFixture();
    policyFile(fixture, "assets/blocked.png").releaseTargets = [
      DESKTOP_COMMERCIAL_PROFILE,
    ];
    await savePolicy(fixture);

    await expect(readCommercialAssetPolicy(fixture.root, fixture.policyPath))
      .rejects.toMatchObject({
        code: "COMMERCIAL_ASSET_TARGET_FORBIDDEN",
        assetPath: "assets/blocked.png",
      });
  });

  it("requires profile paths, theme IDs, and root notices to resolve to distributable entries", async () => {
    const fixture = await createSourceFixture();
    fixture.policy.profiles[DESKTOP_COMMERCIAL_PROFILE]!.assetPaths.push(
      "assets/blocked.png",
    );
    await savePolicy(fixture);

    await expect(readCommercialAssetPolicy(fixture.root, fixture.policyPath))
      .rejects.toMatchObject({
        code: "COMMERCIAL_ASSET_PROFILE_INVALID",
        assetPath: "assets/blocked.png",
      });

    const notices = await createSourceFixture();
    notices.policy.profiles[DESKTOP_COMMERCIAL_PROFILE]!.rootNotices = ["LICENSE"];
    policyFile(notices, "THIRD_PARTY_NOTICES.md").releaseTargets = [];
    await savePolicy(notices);
    await expect(readCommercialAssetPolicy(notices.root, notices.policyPath))
      .rejects.toMatchObject({ code: "COMMERCIAL_ASSET_PROFILE_INVALID" });
  });

  it.each([
    ["script", '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'],
    ["remote href", '<svg xmlns="http://www.w3.org/2000/svg"><image href="https://example.com/a.png"/></svg>'],
    ["font", '<svg xmlns="http://www.w3.org/2000/svg"><text font-family="Example">JS</text></svg>'],
  ])("rejects distributable SVG containing %s", async (_label, svg) => {
    const fixture = await createSourceFixture();
    await replacePolicyFile(
      fixture,
      "assets/branding/jinmoskin-mark.svg",
      svg,
    );

    await expect(verifyCommercialAssetSource({
      workspaceRoot: fixture.root,
      policyPath: fixture.policyPath,
    })).rejects.toMatchObject({
      code: "COMMERCIAL_ASSET_MEDIA_INVALID",
      assetPath: "assets/branding/jinmoskin-mark.svg",
    });
  });

  it("rejects a distributable image whose extension, declaration, and magic bytes disagree", async () => {
    const fixture = await createSourceFixture();
    await replacePolicyFile(
      fixture,
      "themes/builtin/jinmo-midnight/assets/background.webp",
      png(7),
    );

    await expect(verifyCommercialAssetSource({
      workspaceRoot: fixture.root,
      policyPath: fixture.policyPath,
    })).rejects.toMatchObject({
      code: "COMMERCIAL_ASSET_MEDIA_INVALID",
      assetPath: "themes/builtin/jinmo-midnight/assets/background.webp",
    });
  });
});

describe("commercial release payload policy", () => {
  it("verifies manifest, catalog, notices, themes, paths, and hashes", async () => {
    const fixture = await createSourceFixture();
    const payloadRoot = await createPayload(fixture);

    await expect(verifyCommercialAssetPayload({
      workspaceRoot: fixture.root,
      policyPath: fixture.policyPath,
      payloadRoot,
    })).resolves.toMatchObject({
      profile: DESKTOP_COMMERCIAL_PROFILE,
      assetsVerified: 9,
      themesVerified: 1,
    });
  });

  it("rejects a blocked file even after it is renamed outside monitored roots", async () => {
    const fixture = await createSourceFixture();
    const payloadRoot = await createPayload(fixture);
    await writeBytes(
      payloadRoot,
      "renamed/innocent.png",
      await readFile(join(fixture.root, "assets", "blocked.png")),
    );
    await writeReleaseManifest(payloadRoot);

    await expect(verifyCommercialAssetPayload({
      workspaceRoot: fixture.root,
      policyPath: fixture.policyPath,
      payloadRoot,
    })).rejects.toMatchObject({
      code: "COMMERCIAL_PAYLOAD_HASH_FORBIDDEN",
      assetPath: "renamed/innocent.png",
    });
  });

  it("rejects unknown monitored payload paths", async () => {
    const fixture = await createSourceFixture();
    const payloadRoot = await createPayload(fixture);
    await writeBytes(payloadRoot, "assets/unapproved.png", png(8));
    await writeReleaseManifest(payloadRoot);

    await expect(verifyCommercialAssetPayload({
      workspaceRoot: fixture.root,
      policyPath: fixture.policyPath,
      payloadRoot,
    })).rejects.toMatchObject({
      code: "COMMERCIAL_PAYLOAD_ASSET_UNAPPROVED",
      assetPath: "assets/unapproved.png",
    });
  });

  it("rejects known distributable files that are outside the selected profile", async () => {
    const fixture = await createSourceFixture();
    await writeBytes(fixture.root, "AUTHORING.md", "development source only\n");
    fixture.policy.files.push({
      path: "AUTHORING.md",
      classification: "jinmoskin-distributable",
      sha256: sha256(await readFile(join(fixture.root, "AUTHORING.md"))),
      mediaType: null,
      releaseTargets: [],
    });
    await savePolicy(fixture);
    const payloadRoot = await createPayload(fixture);
    await copyFile(
      join(fixture.root, "AUTHORING.md"),
      join(payloadRoot, "AUTHORING.md"),
    );
    await writeReleaseManifest(payloadRoot);

    await expect(verifyCommercialAssetPayload({
      workspaceRoot: fixture.root,
      policyPath: fixture.policyPath,
      payloadRoot,
    })).rejects.toMatchObject({
      code: "COMMERCIAL_PAYLOAD_ASSET_UNAPPROVED",
      assetPath: "AUTHORING.md",
    });
  });

  it("requires root notices in the payload and release manifest", async () => {
    const fixture = await createSourceFixture();
    const payloadRoot = await createPayload(fixture);
    await rm(join(payloadRoot, "THIRD_PARTY_NOTICES.md"));
    await writeReleaseManifest(payloadRoot);

    await expect(verifyCommercialAssetPayload({
      workspaceRoot: fixture.root,
      policyPath: fixture.policyPath,
      payloadRoot,
    })).rejects.toMatchObject({
      code: "COMMERCIAL_PAYLOAD_NOTICE_MISSING",
      assetPath: "THIRD_PARTY_NOTICES.md",
    });
  });

  it("requires release-manifest and themes/catalog to contain the exact approved theme IDs", async () => {
    const manifestFixture = await createSourceFixture();
    const manifestPayload = await createPayload(manifestFixture);
    await writeReleaseManifest(manifestPayload, ["jinmo-midnight", "blocked-theme"]);
    await expect(verifyCommercialAssetPayload({
      workspaceRoot: manifestFixture.root,
      policyPath: manifestFixture.policyPath,
      payloadRoot: manifestPayload,
    })).rejects.toMatchObject({ code: "COMMERCIAL_PAYLOAD_MANIFEST_INVALID" });

    const catalogFixture = await createSourceFixture();
    const catalogPayload = await createPayload(catalogFixture);
    await writeBytes(
      catalogPayload,
      "themes/catalog.json",
      json({
        schemaVersion: 1,
        builtins: [
          { id: "jinmo-midnight", path: "builtin/jinmo-midnight" },
          { id: "blocked-theme", path: "builtin/blocked-theme" },
        ],
        recipes: [],
      }),
    );
    await writeReleaseManifest(catalogPayload);
    await expect(verifyCommercialAssetPayload({
      workspaceRoot: catalogFixture.root,
      policyPath: catalogFixture.policyPath,
      payloadRoot: catalogPayload,
    })).rejects.toMatchObject({ code: "COMMERCIAL_PAYLOAD_CATALOG_INVALID" });
  });

  it("rejects a payload file omitted from or altered after release-manifest generation", async () => {
    const fixture = await createSourceFixture();
    const payloadRoot = await createPayload(fixture);
    await writeBytes(payloadRoot, "JinmoSkin.cmd", "tampered\n");

    await expect(verifyCommercialAssetPayload({
      workspaceRoot: fixture.root,
      policyPath: fixture.policyPath,
      payloadRoot,
    })).rejects.toMatchObject({
      code: "COMMERCIAL_PAYLOAD_MANIFEST_INVALID",
      assetPath: "JinmoSkin.cmd",
    });
  });
});
