// tsc rewrites "./x.ts" to "./x.js" in emitted JavaScript but not in .d.ts files,
// so the declarations would point at files that are not in dist. Rewrite them too.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";

for (const name of readdirSync("dist").filter((n) => n.endsWith(".d.ts"))) {
  const path = `dist/${name}`;
  const text = readFileSync(path, "utf8");
  const fixed = text.replace(/(from\s+["']\.{1,2}\/[^"']+)\.ts(["'])/g, "$1.js$2");
  if (fixed !== text) writeFileSync(path, fixed);
}
