import { main } from "../storage/copyMain.ts";

process.exitCode = await main(process.argv.slice(2));
