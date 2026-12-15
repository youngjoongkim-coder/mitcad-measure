const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const projectRoot = path.resolve(__dirname, "..");
const engineSource = process.env.MITCAD_RUNTIME_DIR && path.resolve(process.env.MITCAD_RUNTIME_DIR);
const mitcadSource = process.env.MITCAD_SOURCE_DIR && path.resolve(process.env.MITCAD_SOURCE_DIR);
const cliCandidates = engineSource && [
  path.join(engineSource, "mitcad-cli.exe"),
  path.join(engineSource, "bin", "mitcad-cli.exe")
];
if (!engineSource || !cliCandidates.some(candidate => fs.existsSync(candidate))) {
  throw new Error("Set MITCAD_RUNTIME_DIR to a MitCad runtime folder containing mitcad-cli.exe (or bin/mitcad-cli.exe).");
}

let electronRuntimeDirectory = process.env.ELECTRON_RUNTIME_DIR && path.resolve(process.env.ELECTRON_RUNTIME_DIR);
if (!electronRuntimeDirectory) {
  if (process.platform !== "win32") {
    throw new Error("Set ELECTRON_RUNTIME_DIR to an extracted Windows Electron runtime when building from Linux or macOS.");
  }
  const electronExecutable = require("electron");
  if (typeof electronExecutable !== "string" || !fs.existsSync(electronExecutable)) {
    throw new Error("Electron binary is missing. Run npm install first.");
  }
  electronRuntimeDirectory = path.dirname(electronExecutable);
}
if (!fs.existsSync(path.join(electronRuntimeDirectory, "electron.exe"))) {
  throw new Error("ELECTRON_RUNTIME_DIR must contain electron.exe.");
}

const outputDirectory = path.join(projectRoot, "dist", "win-portable");
const resourcesDirectory = path.join(outputDirectory, "resources");
const appDirectory = path.join(resourcesDirectory, "app");
const bundledEngineDirectory = path.join(resourcesDirectory, "engine");

fs.rmSync(outputDirectory, { recursive: true, force: true });
fs.mkdirSync(outputDirectory, { recursive: true });
fs.cpSync(electronRuntimeDirectory, outputDirectory, { recursive: true });
fs.cpSync(engineSource, bundledEngineDirectory, { recursive: true });
const mitcadLicense = [path.join(engineSource, "LICENSE"), mitcadSource && path.join(mitcadSource, "LICENSE")]
  .find(candidate => candidate && fs.existsSync(candidate));
if (!mitcadLicense) {
  throw new Error("The MitCad runtime or MITCAD_SOURCE_DIR must contain its LICENSE file.");
}
fs.copyFileSync(mitcadLicense, path.join(bundledEngineDirectory, "MITCAD-LICENSE"));
fs.mkdirSync(path.join(projectRoot, "dist", "installer"), { recursive: true });

fs.renameSync(path.join(outputDirectory, "electron.exe"), path.join(outputDirectory, "MitCad Measure.exe"));
fs.mkdirSync(appDirectory, { recursive: true });
for (const file of ["main.cjs", "preload.cjs", "cli-utils.cjs", "metrics.mjs", "cost-estimator.mjs", "index.html", "renderer.js", "styles.css", "LICENSE"]) {
  fs.copyFileSync(path.join(projectRoot, file), path.join(appDirectory, file));
}
fs.cpSync(path.join(projectRoot, "node_modules", "three"), path.join(appDirectory, "node_modules", "three"), {
  recursive: true
});
fs.writeFileSync(
  path.join(appDirectory, "package.json"),
  JSON.stringify({ name: "mitcad-measure", version: "0.1.0", main: "main.cjs" }, null, 2)
);
console.log(`Portable Windows app written to ${outputDirectory}`);

const iscc = process.env.ISCC_PATH || (process.platform === "win32" && [
  "C:\\Program Files (x86)\\Inno Setup 6\\ISCC.exe",
  "C:\\Program Files\\Inno Setup 6\\ISCC.exe"
].find(candidate => fs.existsSync(candidate)));
if (iscc && fs.existsSync(iscc)) {
  const setup = spawnSync(iscc, [path.join(projectRoot, "installer", "MitCadMeasure.iss")], { stdio: "inherit" });
  if (setup.error) throw setup.error;
  if (setup.status !== 0) throw new Error(`Inno Setup failed with exit code ${setup.status}.`);
} else {
  console.log("Portable executable is ready; install Inno Setup 6 to also create the setup.exe installer.");
}
