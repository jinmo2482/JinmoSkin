import { MarketDatabase } from "./database.js";

const database = new MarketDatabase({
  path: process.env.JINMOSKIN_DATABASE_PATH ?? "data/jinmoskin.sqlite",
});
try {
  database.migrate();
  process.stdout.write("JinmoSkin market migrations complete.\n");
} finally {
  database.close();
}
