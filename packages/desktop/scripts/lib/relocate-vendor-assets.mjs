/**
 * Make an Expo web export SHIPPABLE: move `assets/node_modules/` (where Metro
 * puts library assets such as the react-navigation icons) to
 * `assets/vendor-modules/` and rewrite every reference.
 *
 * Why: the root `.gitignore` carries `node_modules/` and `npm pack` always
 * drops nested `node_modules`, so those files never reached the published
 * orchestrator. The hub then 404'd them, the desktop OTA (all-or-nothing)
 * aborted forever, and /viewer/dominevo lacked the same icons (planning#1228).
 *
 * PURE node:fs / node:path. Run it BEFORE the manifest is written so the
 * digests describe the final bytes.
 */
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

export const FROM_SEGMENT = "assets/node_modules/";
export const TO_SEGMENT = "assets/vendor-modules/";

const TEXT_EXT = /\.(js|mjs|cjs|html|css|json|txt|map|webmanifest)$/i;

function walk(dir, visit) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, visit);
    else visit(full);
  }
}

/** Returns the number of text files rewritten (0 when there was nothing to move). */
export function relocateVendorAssets(root) {
  const from = join(root, "assets", "node_modules");
  if (existsSync(from)) {
    const to = join(root, "assets", "vendor-modules");
    rmSync(to, { recursive: true, force: true });
    mkdirSync(dirname(to), { recursive: true });
    renameSync(from, to);
  }
  let rewritten = 0;
  walk(root, (file) => {
    if (!TEXT_EXT.test(file)) return;
    const text = readFileSync(file, "utf8");
    if (!text.includes(FROM_SEGMENT)) return;
    writeFileSync(file, text.split(FROM_SEGMENT).join(TO_SEGMENT));
    rewritten += 1;
  });
  return rewritten;
}

if (
  process.argv[1] &&
  import.meta.url === new URL(`file://${process.argv[1]}`).href
) {
  const dir = process.argv[2];
  if (!dir) throw new Error("usage: relocate-vendor-assets.mjs <export dir>");
  console.log(
    `relocated vendor assets in ${dir}: ${relocateVendorAssets(dir)} file(s) rewritten`,
  );
}
