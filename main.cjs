const { app, BrowserWindow, dialog, ipcMain, net, protocol } = require("electron");
const { spawn } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { parseJsonOutput } = require("./cli-utils.cjs");

protocol.registerSchemesAsPrivileged([
  { scheme: "mitcad-preview", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }
]);

let mainWindow;
const previews = new Map();
const inFlight = new Map();
const modelContexts = new Map();
let preferences = {};

function sendProgress(message) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("analysis-progress", message);
  }
}

function runCli(cliPath, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(cliPath, args, { cwd: path.dirname(cliPath), windowsHide: true, shell: false });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", chunk => { stdout += chunk; });
    child.stderr.on("data", chunk => { stderr += chunk; });
    child.once("error", reject);
    child.once("close", code => {
      if (code !== 0) {
        reject(new Error(stderr.trim() || stdout.trim() || `mitcad-cli exited with code ${code}`));
      } else {
        resolve(stdout.trim());
      }
    });
  });
}

function fileFingerprint(filePath, stat) {
  return crypto.createHash("sha256")
    .update(path.resolve(filePath))
    .update("\0")
    .update(String(stat.size))
    .update("\0")
    .update(String(stat.mtimeMs))
    .digest("hex");
}

function preferencesPath() {
  return path.join(app.getPath("userData"), "preferences.json");
}

async function savePreferences() {
  await fs.promises.mkdir(app.getPath("userData"), { recursive: true });
  await writeCacheFile(preferencesPath(), JSON.stringify(preferences, null, 2));
}

function safeNumber(value, label) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) {
    throw new Error(`${label} must be a positive number.`);
  }
  return number;
}

async function writeCacheFile(filePath, data) {
  const pendingPath = `${filePath}.${crypto.randomUUID()}.tmp`;
  await fs.promises.writeFile(pendingPath, data);
  await fs.promises.rename(pendingPath, filePath);
}

async function isNonEmptyFile(filePath) {
  try {
    const stat = await fs.promises.stat(filePath);
    return stat.isFile() && stat.size > 0;
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

async function hasCachedDesign(filePath) {
  const stat = await fs.promises.stat(filePath);
  const fingerprint = fileFingerprint(filePath, stat);
  const designPath = path.join(app.getPath("userData"), "model-cache", fingerprint, "model.mitcad");
  return isNonEmptyFile(designPath);
}

async function analyzeModel({ filePath, density, stlBytes }) {
  const cliPath = global.cliPath;
  if (!cliPath || !fs.existsSync(cliPath)) {
    throw new Error("Select the MitCad mitcad-cli.exe executable first.");
  }
  const extension = path.extname(filePath).toLowerCase();
  const supported = new Set([".mitcad", ".step", ".stp", ".iges", ".igs", ".brep", ".stl", ".obj", ".gltf", ".glb", ".3mf"]);
  if (!supported.has(extension)) {
    throw new Error(`Unsupported file format: ${extension || "(no extension)"}`);
  }
  const stat = await fs.promises.stat(filePath);
  const fingerprint = fileFingerprint(filePath, stat);
  const densityValue = safeNumber(density, "Density");
  const cacheRoot = path.join(app.getPath("userData"), "model-cache");
  const jobDir = path.join(cacheRoot, fingerprint);
  const designPath = extension === ".mitcad" ? path.resolve(filePath) : path.join(jobDir, "model.mitcad");
  await fs.promises.mkdir(jobDir, { recursive: true });

  const work = async () => {
    if (extension !== ".mitcad" && !(await isNonEmptyFile(designPath))) {
      let importPath = path.resolve(filePath);
      if (extension === ".3mf") {
        if (!stlBytes || !stlBytes.byteLength) {
          throw new Error("3MF conversion failed. Reopen the file and try again.");
        }
        importPath = path.join(jobDir, "converted.stl");
        await fs.promises.writeFile(importPath, Buffer.from(stlBytes));
      }
      sendProgress("MitCad 엔진으로 형상 가져오는 중…");
      const pendingDesignPath = path.join(jobDir, `model-${crypto.randomUUID()}.mitcad`);
      const imported = await runCli(cliPath, ["import", importPath, "--save", pendingDesignPath, "--json"]);
      parseJsonOutput(imported, "Import");
      await fs.promises.rename(pendingDesignPath, designPath);
    }

    const infoPath = path.join(jobDir, `info-${densityValue}.json`);
    const thicknessPath = path.join(jobDir, "thickness.json");
    const glbPath = path.join(jobDir, "preview.glb");
    const infoArgs = [
      "info", designPath, "--json", "--properties", "--density", String(densityValue),
      "--result-store", path.join(cacheRoot, "result-store")
    ];
    sendProgress("정확 형상 기준 치수와 질량 계산 중…");
    let info;
    if (await isNonEmptyFile(infoPath)) {
      info = JSON.parse(await fs.promises.readFile(infoPath, "utf8"));
    } else {
      info = parseJsonOutput(await runCli(cliPath, infoArgs), "Properties");
      await writeCacheFile(infoPath, JSON.stringify(info));
    }
    modelContexts.set(fingerprint, { designPath, jobDir, cacheRoot, cliPath, bodies: info.properties?.bodies || [] });

    sendProgress("두께 샘플 분석 중…");
    let thickness;
    if (await isNonEmptyFile(thicknessPath)) {
      thickness = JSON.parse(await fs.promises.readFile(thicknessPath, "utf8"));
    } else {
      const requestPath = path.join(jobDir, "thickness-request.json");
      const answerPath = path.join(jobDir, "thickness-answer.json");
      const scriptPath = path.join(jobDir, "empty-script.json");
      await fs.promises.writeFile(requestPath, JSON.stringify({
        query: "thickness_analysis",
        bodies: [],
        rules: false,
        minimum: 0.8,
        deviation: 0.02,
        triangles: false
      }));
      await fs.promises.writeFile(scriptPath, "[]");
      await runCli(cliPath, [
        "run", scriptPath, "--open", designPath, "--query", requestPath, answerPath, "--json"
      ]);
      thickness = JSON.parse(await fs.promises.readFile(answerPath, "utf8"));
      await writeCacheFile(thicknessPath, JSON.stringify(thickness));
    }

    sendProgress("빠른 3D 미리보기 준비 중…");
    if (!(await isNonEmptyFile(glbPath))) {
      const pendingGlbPath = path.join(jobDir, `preview-${crypto.randomUUID()}.glb`);
      await runCli(cliPath, ["export", designPath, pendingGlbPath, "--refinement", "low", "--json"]);
      await fs.promises.rename(pendingGlbPath, glbPath);
    }
    const previewId = crypto.randomUUID();
    previews.set(previewId, glbPath);
    sendProgress("완료");
    return {
      previewUrl: `mitcad-preview://${previewId}/model.glb`,
      analysisId: fingerprint,
      info,
      thickness,
      density: densityValue,
      sourceFormat: extension
    };
  };

  const key = `${fingerprint}:${densityValue}`;
  if (inFlight.has(key)) return inFlight.get(key);
  const promise = work().finally(() => inFlight.delete(key));
  inFlight.set(key, promise);
  return promise;
}

async function inspectBodySurfaces(context, body) {
  const uidHash = crypto.createHash("sha256").update(body.uid).digest("hex").slice(0, 16);
  const cachePath = path.join(context.jobDir, `surfaces-${uidHash}.json`);
  if (await isNonEmptyFile(cachePath)) {
    return JSON.parse(await fs.promises.readFile(cachePath, "utf8"));
  }
  const requestPath = path.join(context.jobDir, `surfaces-${uidHash}-request.json`);
  const answerPath = path.join(context.jobDir, `surfaces-${uidHash}-answer.json`);
  const scriptPath = path.join(context.jobDir, "empty-script.json");
  await fs.promises.writeFile(requestPath, JSON.stringify({
    query: "faces",
    body: body.uid,
    geometry: true,
    limit: 256
  }));
  await runCli(context.cliPath, [
    "run", scriptPath, "--open", context.designPath, "--query", requestPath, answerPath,
    "--result-store", path.join(context.cacheRoot, "result-store"), "--json"
  ]);
  const answer = JSON.parse(await fs.promises.readFile(answerPath, "utf8"));
  if (answer.error) throw new Error(String(answer.error));
  const faces = Array.isArray(answer) ? answer : answer.faces || [];
  const summary = {
    uid: body.uid,
    name: body.name || body.uid,
    totalFaces: Number(answer.total) || Number(body.faces) || faces.length,
    sampledFaces: faces.length,
    planesCount: faces.filter(face => face.surface === "plane").length,
    cylindersCount: faces.filter(face => face.surface === "cylinder").length,
    faces: faces.map(face => ({ surface: face.surface, area: face.area })),
    cylinders: faces
      .filter(face => face.surface === "cylinder")
      .map(face => ({ axis: face.axis, radius: face.radius, area: face.area }))
  };
  await writeCacheFile(cachePath, JSON.stringify(summary));
  return summary;
}

async function inspectModelSurfaces(analysisId) {
  const context = modelContexts.get(analysisId);
  if (!context) throw new Error("Open the model again before calculating process costs.");
  const bodies = [...context.bodies]
    .filter(body => typeof body.uid === "string")
    .sort((a, b) => Number(b.volume || 0) - Number(a.volume || 0));
  const selected = bodies.slice(0, 24);
  const results = new Array(selected.length);
  const errors = [];
  let cursor = 0;
  const worker = async () => {
    while (cursor < selected.length) {
      const index = cursor++;
      const body = selected[index];
      sendProgress(`공정 예측용 곡면 분석 중… ${index + 1}/${selected.length}`);
      try {
        results[index] = await inspectBodySurfaces(context, body);
      } catch (error) {
        errors.push(`${body.name || body.uid}: ${error.message}`);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(3, selected.length) }, worker));
  return {
    bodies: results.filter(Boolean),
    errors,
    skippedBodies: Math.max(0, bodies.length - selected.length),
    totalBodies: bodies.length
  };
}

function validateCostSettings(settings) {
  const currencies = new Set(["KRW", "USD", "EUR", "JPY"]);
  const materials = new Set(["auto", "steel", "stainless", "aluminum", "titanium", "brass", "plastic"]);
  const rateNames = ["milling", "turning", "sheet", "casting", "forging", "additive"];
  if (!settings || !currencies.has(settings.currency) || !materials.has(settings.material)) {
    throw new Error("Invalid currency or material setting.");
  }
  const quantity = Number(settings.quantity);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10000000) {
    throw new Error("Production quantity must be an integer from 1 to 10,000,000.");
  }
  const density = safeNumber(settings.density, "Density");
  const materialPricePerKg = Number(settings.materialPricePerKg);
  if (!Number.isFinite(materialPricePerKg) || materialPricePerKg < 0) {
    throw new Error("Material price must be zero or greater.");
  }
  const rates = {};
  for (const name of rateNames) {
    const hourly = Number(settings.rates?.[name]?.hourly);
    const setup = Number(settings.rates?.[name]?.setup);
    if (![hourly, setup].every(value => Number.isFinite(value) && value >= 0)) {
      throw new Error(`Invalid hourly or setup rate for ${name}.`);
    }
    rates[name] = { hourly, setup };
  }
  return { currency: settings.currency, quantity, material: settings.material, density, materialPricePerKg, rates };
}

function findBundledCliPath() {
  return [
    path.join(process.resourcesPath, "engine", "bin", "mitcad-cli.exe"),
    path.join(process.resourcesPath, "engine", "mitcad-cli.exe")
  ].find(candidate => fs.existsSync(candidate)) || "";
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1050,
    minHeight: 700,
    backgroundColor: "#0b1118",
    title: "MitCad Measure",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  mainWindow.loadFile(path.join(__dirname, "index.html"));
}

app.whenReady().then(async () => {
  try {
    preferences = JSON.parse(await fs.promises.readFile(preferencesPath(), "utf8"));
  } catch {
    preferences = {};
  }
  global.bundledCliPath = findBundledCliPath();
  global.cliPath = global.bundledCliPath
    ? global.bundledCliPath
    : process.env.MITCAD_CLI_PATH || preferences.cliPath || "";
  protocol.handle("mitcad-preview", request => {
    const previewId = new URL(request.url).hostname;
    const filePath = previews.get(previewId);
    if (!filePath) return new Response("Preview not found", { status: 404 });
    return net.fetch(pathToFileURL(filePath).toString());
  });
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

ipcMain.handle("choose-cli", async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: "MitCad CLI 선택",
    properties: ["openFile"],
    filters: [{ name: "MitCad CLI", extensions: ["exe"] }]
  });
  if (result.canceled || !result.filePaths[0]) return null;
  const cliPath = result.filePaths[0];
  await runCli(cliPath, ["--version"]);
  global.cliPath = cliPath;
  preferences.cliPath = cliPath;
  await savePreferences();
  return cliPath;
});

ipcMain.handle("get-cli-path", () => global.cliPath || "");
ipcMain.handle("is-bundled-engine", () => Boolean(global.bundledCliPath && global.cliPath === global.bundledCliPath));
ipcMain.handle("get-cost-settings", () => preferences.costSettings || null);
ipcMain.handle("save-cost-settings", async (_event, input) => {
  preferences.costSettings = validateCostSettings(input);
  await savePreferences();
  return preferences.costSettings;
});
ipcMain.handle("has-cached-design", (_event, filePath) => hasCachedDesign(filePath));
ipcMain.handle("analyze-model", (_event, input) => analyzeModel(input));
ipcMain.handle("inspect-surfaces", (_event, analysisId) => inspectModelSurfaces(analysisId));
