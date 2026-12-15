import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { ThreeMFLoader } from "three/addons/loaders/3MFLoader.js";
import { STLExporter } from "three/addons/exporters/STLExporter.js";
import { measureSummary } from "./metrics.mjs";
import { DEFAULT_COST_SETTINGS, estimateProcesses } from "./cost-estimator.mjs";

const $ = selector => document.querySelector(selector);
const welcome = $("#welcome");
const workspace = $("#workspace");
const fileInput = $("#file-input");
const viewport = $("#viewport");
const viewerEmpty = $("#viewer-empty");
const progressToast = $("#progress-toast");
const progressText = $("#progress-text");
let renderer;
let scene;
let camera;
let controls;
let loadedObject;
let frameRequest;
let costSettings = structuredClone(DEFAULT_COST_SETTINGS);
let currentInfo;
let currentThickness;
let currentSurfaceAnalysis = { bodies: [], errors: [], skippedBodies: 0 };
let currentSourceFormat = ".step";
let currentFile;
let analysisSequence = 0;

function setProgress(message, visible = true) {
  progressText.textContent = message;
  progressToast.classList.toggle("hidden", !visible);
}

function createViewer() {
  if (renderer) return;
  scene = new THREE.Scene();
  scene.background = new THREE.Color("#101a22");
  camera = new THREE.PerspectiveCamera(42, 1, 0.01, 100000);
  camera.position.set(1.7, 1.35, 1.8);
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  viewport.appendChild(renderer.domElement);
  controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.minDistance = 0.005;
  controls.maxDistance = 100000;
  scene.add(new THREE.HemisphereLight(0xc8e3f0, 0x15212b, 2.1));
  const keyLight = new THREE.DirectionalLight(0xffffff, 3.2);
  keyLight.position.set(5, 8, 6);
  scene.add(keyLight);
  const fillLight = new THREE.DirectionalLight(0x75b9ff, 1.2);
  fillLight.position.set(-5, 2, -4);
  scene.add(fillLight);
  resizeViewer();
  window.addEventListener("resize", resizeViewer);
  const animate = () => {
    frameRequest = requestAnimationFrame(animate);
    controls.update();
    renderer.render(scene, camera);
  };
  animate();
}

function resizeViewer() {
  if (!renderer) return;
  const width = Math.max(1, viewport.clientWidth);
  const height = Math.max(1, viewport.clientHeight);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  renderer.setSize(width, height, false);
}

function frameObject(object) {
  const bounds = new THREE.Box3().setFromObject(object);
  if (bounds.isEmpty()) return;
  const center = bounds.getCenter(new THREE.Vector3());
  const size = bounds.getSize(new THREE.Vector3());
  const maxDimension = Math.max(size.x, size.y, size.z, 0.001);
  controls.target.copy(center);
  camera.position.copy(center).add(new THREE.Vector3(maxDimension * 1.65, maxDimension * 1.25, maxDimension * 1.7));
  camera.near = Math.max(maxDimension / 10000, 0.0001);
  camera.far = Math.max(maxDimension * 100, 1000);
  camera.updateProjectionMatrix();
  controls.minDistance = maxDimension / 1000;
  controls.maxDistance = maxDimension * 100;
  controls.update();
}

function formatNumber(value, digits = 3) {
  if (!Number.isFinite(value)) return "—";
  return new Intl.NumberFormat("ko-KR", { maximumFractionDigits: digits }).format(value);
}

function updateResults(result, file) {
  const info = result.info || {};
  const { dimensions: cadDimensions, volume, mass } = measureSummary(info);
  let dimensions = cadDimensions;
  if (!dimensions && loadedObject) {
    const box = new THREE.Box3().setFromObject(loadedObject);
    const size = box.getSize(new THREE.Vector3());
    dimensions = [size.x, size.y, size.z];
    $("#size-note").textContent = "표시 메쉬 기준 · mm";
  } else {
    $("#size-note").textContent = "X × Y × Z · mm";
  }
  if (dimensions) {
    $("#size-value").textContent = dimensions.map(value => formatNumber(value, 3)).join(" × ");
  }
  $("#volume-value").textContent = volume === null ? "—" : formatNumber(volume / 1000, 3);
  $("#mass-value").textContent = mass === null ? "—" : formatNumber(mass, 3);

  const thickness = result.thickness || {};
  const wallNotFound = !thickness.error && typeof thickness.thinnest !== "number";
  $("#thin-value").textContent = typeof thickness.thinnest === "number"
    ? `${formatNumber(thickness.thinnest, 3)} mm`
    : wallNotFound ? "벽 감지 없음" : "분석 오류";
  $("#thick-value").textContent = typeof thickness.thickest === "number"
    ? `${formatNumber(thickness.thickest, 3)} mm`
    : wallNotFound ? "벽 감지 없음" : "분석 오류";
  const extension = file.name.split(".").pop().toUpperCase();
  $("#file-name").textContent = file.name;
  $("#file-format").textContent = `${extension} · ${result.sourceFormat === ".mitcad" ? "NATIVE DESIGN" : "IMPORTED MODEL"}`;
  $("#view-file-name").textContent = file.name;
  const meshInput = [".stl", ".obj", ".glb", ".gltf", ".3mf"].includes(result.sourceFormat);
  const notes = [];
  if (thickness.error) notes.push(`살두께 분석 오류: ${thickness.error}`);
  else if (wallNotFound) notes.push("반대쪽 표면을 만나는 레이를 찾지 못했습니다. 열린 메쉬나 비솔리드 형상인지 확인하세요.");
  notes.push(meshInput
    ? "메쉬 입력은 원본 삼각형 해상도와 폐쇄 여부에 따라 체적·살두께 정확도가 달라집니다."
    : "STEP·IGES 형상의 체적·외형 크기는 CAD 커널의 정확 형상 기준입니다. 살두께는 표면 샘플링으로 계산됩니다.");
  if (mass === null) notes.push("중량을 계산하지 못했습니다. 닫힌 솔리드와 유효한 재질 밀도가 필요합니다.");
  else notes.push("설정 밀도는 재질 정보가 없는 형상에 적용되며, 지정된 재질의 밀도가 우선합니다.");
  $("#engine-warning").textContent = notes.join(" ");
  $("#engine-warning").classList.remove("hidden");
  $("#raw-result").textContent = JSON.stringify({ info, thickness: result.thickness }, null, 2);
}

function currencyFormatter(currency) {
  return new Intl.NumberFormat("ko-KR", {
    style: "currency",
    currency,
    maximumFractionDigits: currency === "KRW" || currency === "JPY" ? 0 : 2
  });
}

function renderCostResults() {
  if (!currentInfo) return;
  const estimate = estimateProcesses(
    currentInfo, currentThickness, currentSurfaceAnalysis, costSettings, currentSourceFormat
  );
  const formatter = currencyFormatter(estimate.currency);
  $("#cost-context").textContent =
    `${estimate.material.label} · ${formatNumber(estimate.quantity, 0)}개 · 신뢰도 ${estimate.confidence}`;
  const list = $("#process-list");
  list.replaceChildren();
  estimate.routes.forEach((route, index) => {
    const card = document.createElement("article");
    card.className = "process-card";
    const heading = document.createElement("div");
    heading.className = "process-top";
    const name = document.createElement("strong");
    name.textContent = route.name;
    const rank = document.createElement("span");
    rank.className = "process-rank";
    rank.textContent = index === 0 ? "추천 후보" : `후보 ${index + 1}`;
    const fit = document.createElement("em");
    fit.textContent = `${route.fitScore}%`;
    heading.append(name, rank, fit);

    const score = document.createElement("div");
    score.className = "process-score";
    const scoreBar = document.createElement("span");
    scoreBar.style.width = `${route.fitScore}%`;
    score.appendChild(scoreBar);

    const costs = document.createElement("div");
    costs.className = "process-bottom";
    const cycle = document.createElement("span");
    cycle.textContent = `사이클 ${formatNumber(route.cycleMinutes, 1)}분/개`;
    const unitCost = document.createElement("strong");
    unitCost.textContent = formatter.format(route.unitCost);
    costs.append(cycle, unitCost);

    const details = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = `로트 합계 ${formatter.format(route.lotCost)} · 근거 보기`;
    const reasons = document.createElement("ul");
    for (const reason of route.reasons) {
      const item = document.createElement("li");
      item.textContent = reason;
      reasons.appendChild(item);
    }
    const setup = document.createElement("li");
    setup.textContent = `셋업비 ${formatter.format(route.setupCost)} / 로트 포함`;
    reasons.appendChild(setup);
    details.append(summary, reasons);
    card.append(heading, score, costs, details);
    list.appendChild(card);
  });
  $("#cost-warning").textContent = estimate.warnings.join(" ");
}

function populateCostSettings() {
  $("#cost-currency").value = costSettings.currency;
  $("#cost-quantity").value = costSettings.quantity;
  $("#cost-material").value = costSettings.material;
  $("#cost-density").value = costSettings.density;
  $("#density").value = costSettings.density;
  $("#cost-material-price").value = costSettings.materialPricePerKg;
  for (const [process, rate] of Object.entries(costSettings.rates)) {
    document.querySelector(`[data-rate="${process}"]`).value = rate.hourly;
    document.querySelector(`[data-setup="${process}"]`).value = rate.setup;
  }
}

function collectCostSettings() {
  const rates = {};
  for (const process of Object.keys(DEFAULT_COST_SETTINGS.rates)) {
    rates[process] = {
      hourly: Number(document.querySelector(`[data-rate="${process}"]`).value),
      setup: Number(document.querySelector(`[data-setup="${process}"]`).value)
    };
  }
  return {
    currency: $("#cost-currency").value,
    quantity: Number($("#cost-quantity").value),
    material: $("#cost-material").value,
    density: Number($("#cost-density").value),
    materialPricePerKg: Number($("#cost-material-price").value),
    rates
  };
}

function processEstimateInBackground(result, sequence) {
  currentInfo = result.info;
  currentThickness = result.thickness;
  currentSourceFormat = result.sourceFormat;
  currentSurfaceAnalysis = { bodies: [], errors: [], skippedBodies: 0 };
  renderCostResults();
  setProgress("원가 예측용 표면 특성 검사 중…");
  window.mitcad.inspectSurfaces(result.analysisId).then(surfaceAnalysis => {
    if (sequence !== analysisSequence) return;
    currentSurfaceAnalysis = surfaceAnalysis;
    renderCostResults();
    setProgress("", false);
  }).catch(error => {
    if (sequence !== analysisSequence) return;
    $("#cost-warning").textContent = `표면 분석 실패: ${error.message}`;
    setProgress("", false);
  });
}

async function showPreview(url) {
  createViewer();
  viewerEmpty.classList.remove("hidden");
  if (loadedObject) {
    scene.remove(loadedObject);
    loadedObject = null;
  }
  const loader = new GLTFLoader();
  const gltf = await loader.loadAsync(url);
  loadedObject = gltf.scene;
  loadedObject.traverse(node => {
    if (node.isMesh) {
      node.castShadow = true;
      node.receiveShadow = true;
      if (node.material) {
        node.material.side = THREE.DoubleSide;
        node.material.needsUpdate = true;
      }
    }
  });
  scene.add(loadedObject);
  frameObject(loadedObject);
  viewerEmpty.classList.add("hidden");
}

async function asStlBytes(file) {
  if (!file || !file.name.toLowerCase().endsWith(".3mf")) return undefined;
  setProgress("3MF 메쉬 변환 중…");
  const url = URL.createObjectURL(file);
  try {
    const object = await new ThreeMFLoader().loadAsync(url);
    object.updateMatrixWorld(true);
    const bytes = new STLExporter().parse(object, { binary: true });
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function openModel(file) {
  if (!file) return;
  const density = Number($("#density").value);
  if (!Number.isFinite(density) || density <= 0) {
    window.alert("밀도는 0보다 큰 값이어야 합니다.");
    return;
  }
  const sequence = ++analysisSequence;
  currentFile = file;
  const cliPath = await window.mitcad.getCliPath();
  if (!cliPath) {
    window.alert("먼저 엔진 연결에서 MitCad의 mitcad-cli.exe를 선택하세요.");
    await chooseCli();
    if (!(await window.mitcad.getCliPath())) return;
  }
  welcome.classList.add("hidden");
  workspace.classList.remove("hidden");
  $("#file-name").textContent = file.name;
  $("#view-file-name").textContent = file.name;
  $("#engine-warning").classList.add("hidden");
  $("#viewer-empty").classList.remove("hidden");
  setProgress("파일 분석 준비 중…");
  try {
    const filePath = window.mitcad.getPathForFile(file);
    const cached = await window.mitcad.hasCachedDesign(filePath);
    const stlBytes = !cached ? await asStlBytes(file) : undefined;
    const result = await window.mitcad.analyzeModel({
      filePath,
      density,
      stlBytes
    });
    await showPreview(result.previewUrl);
    if (sequence !== analysisSequence) return;
    updateResults(result, file);
    processEstimateInBackground(result, sequence);
  } catch (error) {
    if (sequence !== analysisSequence) return;
    setProgress("", false);
    $("#viewer-empty").classList.add("hidden");
    $("#engine-warning").textContent = error.message || "파일을 분석하지 못했습니다.";
    $("#engine-warning").classList.remove("hidden");
  }
}

async function chooseCli() {
  try {
    const cliPath = await window.mitcad.chooseCli();
    if (cliPath) $("#engine-button").textContent = "엔진 연결됨";
  } catch (error) {
    window.alert(`MitCad CLI 연결에 실패했습니다.\n${error.message}`);
  }
}

$("#open-button").addEventListener("click", () => fileInput.click());
$("#welcome-open").addEventListener("click", () => fileInput.click());
$("#engine-button").addEventListener("click", chooseCli);
fileInput.addEventListener("change", () => openModel(fileInput.files[0]));
$("#fit-button").addEventListener("click", () => loadedObject && frameObject(loadedObject));
$("#reset-button").addEventListener("click", () => loadedObject && frameObject(loadedObject));
window.mitcad.onProgress(message => setProgress(message));
$("#cost-settings-button").addEventListener("click", () => $("#cost-settings-dialog").showModal());
$("#cost-settings-close").addEventListener("click", () => $("#cost-settings-dialog").close());
$("#cost-settings-cancel").addEventListener("click", () => $("#cost-settings-dialog").close());
$("#cost-settings-save").addEventListener("click", async () => {
  try {
    const previousDensity = costSettings.density;
    costSettings = await window.mitcad.saveCostSettings(collectCostSettings());
    populateCostSettings();
    if (currentInfo) renderCostResults();
    $("#cost-settings-dialog").close();
    if (currentFile && previousDensity !== costSettings.density) openModel(currentFile);
  } catch (error) {
    window.alert(error.message);
  }
});
$("#cost-material").addEventListener("change", () => {
  const densityByMaterial = { steel: 7.85, stainless: 8.0, aluminum: 2.7, titanium: 4.43, brass: 8.5, plastic: 1.2 };
  const density = densityByMaterial[$("#cost-material").value];
  if (density) {
    $("#cost-density").value = density;
  }
});
$("#density").addEventListener("change", async () => {
  const density = Number($("#density").value);
  if (!Number.isFinite(density) || density <= 0) {
    window.alert("밀도는 0보다 큰 값이어야 합니다.");
    $("#density").value = costSettings.density;
    return;
  }
  $("#cost-density").value = density;
  costSettings = { ...costSettings, density };
  if (currentInfo) renderCostResults();
  try {
    costSettings = await window.mitcad.saveCostSettings(costSettings);
  } catch (error) {
    window.alert(error.message);
  }
  if (currentFile) openModel(currentFile);
});
window.addEventListener("keydown", event => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "o") {
    event.preventDefault();
    fileInput.click();
  }
});

const dropZone = $("#drop-zone");
for (const type of ["dragenter", "dragover"]) {
  dropZone.addEventListener(type, event => {
    event.preventDefault();
    dropZone.classList.add("dragging");
  });
}
for (const type of ["dragleave", "drop"]) {
  dropZone.addEventListener(type, event => {
    event.preventDefault();
    dropZone.classList.remove("dragging");
  });
}
document.body.addEventListener("dragover", event => event.preventDefault());
document.body.addEventListener("drop", event => {
  event.preventDefault();
  openModel(event.dataTransfer.files[0]);
});

Promise.all([window.mitcad.getCliPath(), window.mitcad.isBundledEngine(), window.mitcad.getCostSettings()])
  .then(([cliPath, bundled, savedSettings]) => {
    if (savedSettings) {
      costSettings = {
        ...structuredClone(DEFAULT_COST_SETTINGS),
        ...savedSettings,
        rates: { ...structuredClone(DEFAULT_COST_SETTINGS.rates), ...savedSettings.rates }
      };
    }
    populateCostSettings();
    if (cliPath) $("#engine-button").textContent = bundled ? "내장 엔진" : "엔진 연결됨";
  });
