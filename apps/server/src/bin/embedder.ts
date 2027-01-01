import { main } from "../smartSearch/embedderMain.ts";

process.exit(await main(process.argv.slice(2)));
