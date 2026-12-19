// Build and zip the plugin for a handheld test deploy, laid out the way
// build_files/install-decky-plugin.sh installs it in the image: the shared
// armada_apps engine, catalog, icons, templates and data included.
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const sharedEngine = join(rootDir, "..", "shared", "armada-apps", "py_modules", "armada_apps");
const buildDir = join(rootDir, "build");
const stagingDir = join(buildDir, "armada-emulation");
const zipPath = join(buildDir, "armada-emulation.zip");

const run = (command, args, options = {}) => {
  const result = spawnSync(command, args, { stdio: "inherit", ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
};

if (!process.argv.includes("--skip-build")) {
  if (process.platform === "win32") {
    run("cmd.exe", ["/d", "/s", "/c", "npm run build"], { cwd: rootDir });
  } else {
    run("npm", ["run", "build"], { cwd: rootDir });
  }
}

rmSync(buildDir, { recursive: true, force: true });
mkdirSync(stagingDir, { recursive: true });

const skipPycache = (source) => !source.includes("__pycache__");
const layerDocs = join(rootDir, "data", "layers");
const stockVersions = join(rootDir, "data", "stock", "versions.json");
const skip = (source) => skipPycache(source) && source !== stockVersions
  && !(source.startsWith(layerDocs) && source.endsWith("README.md"));
const copy = (entry, required = true) => {
  const source = join(rootDir, entry);
  if (!existsSync(source)) {
    if (required) throw new Error(`Missing required plugin item: ${entry}`);
    return;
  }
  cpSync(source, join(stagingDir, entry), { recursive: true, filter: skip });
};

for (const entry of ["plugin.json", "package.json", "main.py", "py_modules", "dist"]) copy(entry);
for (const entry of ["catalog.json", "icons", "templates", "data"]) copy(entry, false);
cpSync(sharedEngine, join(stagingDir, "py_modules", "armada_apps"), { recursive: true, filter: skipPycache });
for (const name of readdirSync(join(stagingDir, "dist"))) {
  if (name.endsWith(".map")) rmSync(join(stagingDir, "dist", name));
}

if (process.platform === "win32") {
  run("tar", ["-a", "-cf", zipPath, "-C", buildDir, "armada-emulation"]);
} else {
  run("zip", ["-qr", zipPath, "armada-emulation"], { cwd: buildDir });
}

rmSync(stagingDir, { recursive: true, force: true });
console.log(`Package created at ${zipPath}`);
