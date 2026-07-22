import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  COMMERCIAL_ASSET_POLICY_PATH,
  CommercialAssetError,
  DESKTOP_COMMERCIAL_PROFILE,
  verifyCommercialAssetPayload,
  verifyCommercialAssetSource,
} from "./commercial-assets.js";

interface CliOptions {
  readonly workspaceRoot: string;
  readonly policyPath: string;
  readonly profile: string;
  readonly payloadRoot?: string;
}

function optionValue(
  args: readonly string[],
  name: string,
): string | undefined {
  const positions = args
    .map((value, index) => value === name ? index : -1)
    .filter((index) => index >= 0);
  if (positions.length > 1) {
    throw new Error(`Commercial asset option may appear only once: ${name}`);
  }
  const index = positions[0];
  if (index === undefined) return undefined;
  const value = args[index + 1];
  if (!value || value.startsWith("--")) {
    throw new Error(`Commercial asset option requires a value: ${name}`);
  }
  return value;
}

function parseOptions(args: readonly string[]): CliOptions {
  const allowed = new Set(["--workspace", "--policy", "--profile", "--payload"]);
  for (let index = 0; index < args.length; index += 2) {
    const name = args[index];
    if (!name || !allowed.has(name)) {
      throw new Error(`Unknown commercial asset option: ${name ?? "missing"}`);
    }
    if (!args[index + 1] || args[index + 1]!.startsWith("--")) {
      throw new Error(`Commercial asset option requires a value: ${name}`);
    }
  }
  const workspaceRoot = resolve(optionValue(args, "--workspace") ?? ".");
  const policyPath = optionValue(args, "--policy") ?? COMMERCIAL_ASSET_POLICY_PATH;
  const profile = optionValue(args, "--profile") ?? DESKTOP_COMMERCIAL_PROFILE;
  const payload = optionValue(args, "--payload");
  return {
    workspaceRoot,
    policyPath,
    profile,
    ...(payload ? { payloadRoot: resolve(payload) } : {}),
  };
}

export async function runCommercialAssetVerification(
  args: readonly string[],
): Promise<void> {
  const options = parseOptions(args);
  if (options.payloadRoot) {
    const result = await verifyCommercialAssetPayload({
      workspaceRoot: options.workspaceRoot,
      policyPath: options.policyPath,
      profile: options.profile,
      payloadRoot: options.payloadRoot,
    });
    process.stdout.write(`${JSON.stringify({ mode: "payload", ...result })}\n`);
    return;
  }
  const result = await verifyCommercialAssetSource({
    workspaceRoot: options.workspaceRoot,
    policyPath: options.policyPath,
    profile: options.profile,
  });
  process.stdout.write(`${JSON.stringify({
    mode: "source",
    profile: result.profile.id,
    filesVerified: result.filesVerified,
    distributableFiles: result.distributableFiles,
    themesVerified: result.profile.themes.length,
  })}\n`);
}

async function main(): Promise<void> {
  try {
    await runCommercialAssetVerification(process.argv.slice(2));
  } catch (error) {
    const code = error instanceof CommercialAssetError
      ? error.code
      : "COMMERCIAL_ASSET_VERIFICATION_FAILED";
    process.stderr.write(`${JSON.stringify({
      error: {
        code,
        message: error instanceof Error
          ? error.message
          : "Commercial asset verification failed",
        ...(error instanceof CommercialAssetError && error.assetPath
          ? { path: error.assetPath }
          : {}),
      },
    })}\n`);
    process.exitCode = 1;
  }
}

const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(resolve(entry)).href) {
  void main();
}
