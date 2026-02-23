import fsp from "node:fs/promises";
import { bundleAsync } from "lightningcss";

const INPUT = "css/pf1.css";
const OUTPUT = "dist/pf1.css";
const OUTPUT_DEV = "public/pf1.css";

console.log(`Writing ${OUTPUT}`);

const { code, map } = await bundleAsync({
  filename: INPUT,
  minify: true,
  sourceMap: true,
  analyzeDependencies: false,
});

const p0 = fsp.writeFile(OUTPUT, code);
const p1 = fsp.writeFile(`${OUTPUT}.map`, map);
const p2 = fsp.writeFile(OUTPUT_DEV, code);
const p3 = fsp.writeFile(`${OUTPUT_DEV}.map`, map);
await Promise.all([p0, p1, p2, p3]);
