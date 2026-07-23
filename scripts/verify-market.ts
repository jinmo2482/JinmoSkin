import { createHash } from "node:crypto";
import { readFile, readdir, stat } from "node:fs/promises";
import { extname, relative, resolve } from "node:path";

const repositoryRoot = resolve(".");
const sourceRoot = resolve("apps/market-web/src");
const distRoot = resolve("apps/market-web/dist");
const policy = JSON.parse(await readFile(resolve("config/commercial-assets.json"), "utf8")) as {
  readonly files: readonly {
    readonly path: string;
    readonly classification: string;
    readonly sha256: string;
    readonly releaseTargets: readonly string[];
  }[];
};

async function filesUnder(root: string): Promise<readonly string[]> {
  const output: string[] = [];
  const visit = async (directory: string): Promise<void> => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = resolve(directory, entry.name);
      if (entry.isSymbolicLink()) throw new Error(`market verification rejects symbolic links: ${path}`);
      if (entry.isDirectory()) await visit(path);
      else if (entry.isFile()) output.push(path);
    }
  };
  if (!(await stat(root)).isDirectory()) throw new Error(`market directory is missing: ${root}`);
  await visit(root);
  return output.sort();
}

const forbiddenSourcePatterns = [
  ["dangerouslySetInnerHTML", "unsafe HTML rendering"],
  ["localStorage", "localStorage authentication state"],
  ["sessionStorage", "sessionStorage authentication state"],
  ["open-chatgpt-skin-icon", "blocked legacy logo"],
  ["docs/assets/", "blocked documentation media"],
] as const;

for (const path of await filesUnder(sourceRoot)) {
  const content = await readFile(path, "utf8");
  for (const [pattern, description] of forbiddenSourcePatterns) {
    if (content.includes(pattern)) throw new Error(`${description} found in ${relative(repositoryRoot, path)}`);
  }
  if (/url\(\s*["']?https?:/i.test(content) || /@import\s+["']?https?:/i.test(content)) {
    throw new Error(`external CSS resource found in ${relative(repositoryRoot, path)}`);
  }
  if (/<(?:script|img|source|link)\b[^>]*(?:src|href)\s*=\s*(?:["']https?:|\{\s*["']https?:)/i
    .test(content) || /\bfetch\s*\(\s*["']https?:/i.test(content)) {
    throw new Error(`external browser resource found in ${relative(repositoryRoot, path)}`);
  }
}

const allowedMediaHashes = new Set(policy.files
  .filter((file) => file.classification === "jinmoskin-distributable" &&
    file.releaseTargets.includes("market-web"))
  .map((file) => file.sha256));
const blockedHashes = new Set(policy.files
  .filter((file) => file.classification !== "jinmoskin-distributable")
  .map((file) => file.sha256));
const generatedCodeExtensions = new Set([".html", ".css", ".js", ".mjs"]);

for (const path of await filesUnder(distRoot)) {
  const bytes = await readFile(path);
  const hash = createHash("sha256").update(bytes).digest("hex");
  if (blockedHashes.has(hash)) {
    throw new Error(`market build contains a policy-excluded file: ${relative(distRoot, path)}`);
  }
  const extension = extname(path).toLowerCase();
  if (!generatedCodeExtensions.has(extension) && !allowedMediaHashes.has(hash)) {
    throw new Error(`market build contains an unapproved emitted asset: ${relative(distRoot, path)}`);
  }
  if (generatedCodeExtensions.has(extension)) {
    const content = bytes.toString("utf8");
    if (/unsafe-eval/i.test(content)) throw new Error("market build CSP must not use unsafe-eval");
    if (/data:(?:image|font|application\/(?:font|x-font|octet-stream))/i.test(content) ||
      /(?:URL\.)?createObjectURL\s*\(/.test(content)) {
      throw new Error(`market build contains inline or blob media: ${relative(distRoot, path)}`);
    }
    if (/<(?:script|img|source|link)\b[^>]*(?:src|href)=["']https?:/i.test(content) ||
      /url\(\s*["']?https?:/i.test(content)) {
      throw new Error(`market build contains an external resource dependency: ${relative(distRoot, path)}`);
    }
  }
}

process.stdout.write("JinmoSkin market source and static asset boundaries verified.\n");
