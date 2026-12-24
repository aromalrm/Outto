// Builds the extension into extension/dist (load it unpacked in chrome://extensions) and,
// where `zip` is installed, extension/outto-extension.zip for the Chrome Web Store.
// OUTTO_URL sets the Outto address it signs in to first; people can change it in the popup.
import { build } from "esbuild";
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { execSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const dir = dirname(fileURLToPath(import.meta.url));
const out = join(dir, "dist");
const url = (process.env.OUTTO_URL ?? process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000").replace(/\/$/, "");

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
await build({
  entryPoints: ["background", "popup", "content"].map((n) => join(dir, "src", `${n}.ts`)),
  outdir: out,
  bundle: true,
  format: "iife",
  target: "chrome116",
  minify: true,
  define: { DEFAULT_OUTTO_URL: JSON.stringify(url) },
  logLevel: "warning",
});
cpSync(join(dir, "static"), out, { recursive: true });
try {
  execSync("zip -qr ../outto-extension.zip .", { cwd: out, stdio: "ignore" });
  console.log(`extension built for ${url}: extension/dist and extension/outto-extension.zip`);
} catch {
  console.log(`extension built for ${url}: extension/dist`);
}
