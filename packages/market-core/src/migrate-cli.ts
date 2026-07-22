import { isAbsolute, resolve } from "node:path";
import { MarketDatabase } from "./database.js";

const workingRoot = resolve(process.env.INIT_CWD ?? process.cwd());
try {
  process.loadEnvFile?.(resolve(workingRoot, ".env"));
} catch (error) {
  if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
}
const configuredPath = process.env.JINMOSKIN_DATABASE_PATH ?? "data/jinmoskin.sqlite";
const database = new MarketDatabase({
  path: configuredPath === ":memory:" || isAbsolute(configuredPath)
    ? configuredPath
    : resolve(workingRoot, configuredPath),
});
try {
  database.migrate();
  process.stdout.write("JinmoSkin market migrations complete.\n");
} finally {
  database.close();
}
