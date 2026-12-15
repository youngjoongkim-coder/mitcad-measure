export const DEFAULT_COST_SETTINGS = {
  currency: "KRW",
  quantity: 10,
  material: "auto",
  density: 7.85,
  materialPricePerKg: 3500,
  rates: {
    milling: { hourly: 65000, setup: 50000 },
    turning: { hourly: 55000, setup: 40000 },
    sheet: { hourly: 50000, setup: 120000 },
    casting: { hourly: 45000, setup: 2500000 },
    forging: { hourly: 80000, setup: 3500000 },
    additive: { hourly: 30000, setup: 30000 }
  }
};

const MATERIALS = {
  steel: { density: 7.85, label: "강철" },
  stainless: { density: 8.0, label: "스테인리스강" },
  aluminum: { density: 2.7, label: "알루미늄" },
  titanium: { density: 4.43, label: "티타늄" },
  brass: { density: 8.5, label: "황동" },
  plastic: { density: 1.2, label: "플라스틱" }
};

const PROCESS_LABELS = {
  milling: "CNC 밀링·드릴링",
  turning: "CNC 선반",
  sheet: "판금·절곡",
  casting: "주조",
  forging: "단조",
  additive: "3D 프린팅"
};

function finite(value, fallback = 0) {
  return Number.isFinite(value) ? value : fallback;
}

function clamp(value, min = 0, max = 100) {
  return Math.max(min, Math.min(max, value));
}

function unitVector(vector) {
  if (!Array.isArray(vector) || vector.length < 3) return null;
  const length = Math.hypot(Number(vector[0]), Number(vector[1]), Number(vector[2]));
  return length > 0 ? vector.slice(0, 3).map(value => Number(value) / length) : null;
}

function axisConcentration(cylinders) {
  const axes = cylinders.map(face => unitVector(face.axis)).filter(Boolean);
  if (!axes.length) return 0;
  let best = 0;
  for (const axis of axes) {
    const aligned = axes.filter(other =>
      Math.abs(axis[0] * other[0] + axis[1] * other[1] + axis[2] * other[2]) >= 0.96
    ).length;
    best = Math.max(best, aligned / axes.length);
  }
  return best;
}

function classifyMaterial(name) {
  const text = String(name || "").toLowerCase();
  if (/stainless|inox|sus|스테인리스/.test(text)) return "stainless";
  if (/alumin|aluminium|aluminum|al\b|알루미늄/.test(text)) return "aluminum";
  if (/titan|ti-6|티타늄/.test(text)) return "titanium";
  if (/brass|copper|황동|구리/.test(text)) return "brass";
  if (/plastic|polymer|resin|abs|pla|플라스틱|수지/.test(text)) return "plastic";
  if (/steel|iron|carbon|강철|철/.test(text)) return "steel";
  return null;
}

function resolvedMaterial(settings, bodies) {
  if (settings.material && settings.material !== "auto" && MATERIALS[settings.material]) {
    return {
      id: settings.material,
      label: MATERIALS[settings.material].label,
      density: finite(settings.density, MATERIALS[settings.material].density),
      detected: true
    };
  }
  const sourcedBody = bodies.find(body => body.material_name || body.material);
  const foundMaterial = classifyMaterial(sourcedBody?.material_name || sourcedBody?.material);
  const id = foundMaterial || "steel";
  return {
    id,
    label: foundMaterial ? (sourcedBody.material_name || MATERIALS[id].label) : `${MATERIALS[id].label} (기본 가정)`,
    density: finite(sourcedBody?.density, finite(settings.density, MATERIALS[id].density)),
    detected: Boolean(foundMaterial)
  };
}

function scoreReasons(facts, scores) {
  const metal = facts.material.id !== "plastic";
  return {
    milling: [
      metal ? "금속 솔리드의 절삭 가공 후보" : "플라스틱 블록 가공 후보",
      `${facts.faceCount}개 면 · ${facts.edgeCount}개 모서리`,
      facts.stockRemovalRatio > 0.55 ? "블록에서 제거할 재료 비율이 높아 가공시간 증가" : "외형 대비 재료 제거량이 보통 이하"
    ],
    turning: [
      facts.cylinderCount > 0 ? `원통면 ${facts.cylinderCount}개 감지` : "원통면이 없어 선반 적합성이 낮음",
      facts.axisShare > 0.65 ? "원통면 축 방향이 한 축으로 정렬됨" : "회전 대칭 근거가 약함",
      facts.circularSection ? "단면 외형이 회전체에 가까움" : "단면 외형이 회전체와 다를 수 있음"
    ],
    sheet: [
      facts.thinEnvelope ? "외형의 두께/길이 비율이 낮음" : "박판 외형 근거가 약함",
      facts.planeRatio > 0.55 ? "평면 면적 비율이 높음" : "평면 면적 비율이 낮거나 표본이 제한됨",
      facts.thinWall ? `최소 두께 ${facts.minimumWall.toFixed(2)} mm` : "얇은 벽 측정 근거가 낮음"
    ],
    casting: [
      metal ? "선택/감지 소재가 주조 가능 금속으로 분류됨" : "플라스틱 소재는 금속 주조 점수에서 제외됨",
      facts.solidRatio > 0.18 && facts.solidRatio < 0.82 ? "외형 대비 체적이 복잡한 순형상 후보" : "체적 비율이 전형적인 주조 형상과 다를 수 있음",
      facts.quantity >= 100 ? "수량이 높아 금형비 분산에 유리" : "소량은 금형비 부담이 큼"
    ],
    forging: [
      metal ? "금속 소재 단조 후보" : "플라스틱 소재는 단조 대상이 아님",
      facts.solidRatio > 0.48 ? "외형 대비 체적이 높아 단조 소재 이용에 유리" : "복잡한 빈 공간/제거 형상은 단조와 맞지 않을 수 있음",
      facts.faceCount < 60 ? "형상 면 수가 비교적 적음" : "복잡한 표면 형상으로 후가공 가능성 증가"
    ],
    additive: [
      facts.quantity <= 20 ? "소량 생산에서 금형비 부담이 없음" : "대량 생산은 적층 시간이 불리할 수 있음",
      facts.faceCount > 80 ? "세부 면이 많아 적층 제조의 형상 자유도가 유리" : "형상 복잡도 이점이 제한적일 수 있음",
      facts.thinWall ? "얇은 벽이 있어 방향·지지대 검토 필요" : "최소 벽 두께가 적층 제조 범위에 들어가는지 확인 필요"
    ]
  };
}

export function estimateProcesses(info, thickness, surfaceAnalysis, settings = DEFAULT_COST_SETTINGS, sourceFormat = ".step") {
  const properties = info?.properties || {};
  const total = properties.total || {};
  const bodies = Array.isArray(properties.bodies) ? properties.bodies : [];
  const bounds = total.bbox || {};
  const size = Array.isArray(bounds.size)
    ? bounds.size.map(value => finite(value))
    : Array.isArray(bounds.min) && Array.isArray(bounds.max)
      ? bounds.max.map((value, index) => finite(value) - finite(bounds.min[index]))
      : [0, 0, 0];
  const sortedSize = [...size].sort((a, b) => b - a);
  const [longest, middle, shortest] = sortedSize;
  const volume = finite(total.volume);
  const area = finite(total.area);
  const boxVolume = size.reduce((product, dimension) => product * Math.max(dimension, 0), 1);
  const solidRatio = boxVolume > 0 ? clamp(volume / boxVolume, 0, 1) : 0;
  const cylinders = surfaceAnalysis?.bodies?.flatMap(body => body.cylinders || []) || [];
  const sampledFaces = surfaceAnalysis?.bodies?.flatMap(body => body.faces || []) || [];
  const allSurfaceCount = surfaceAnalysis?.bodies?.reduce((sum, body) => sum + finite(body.totalFaces), 0) || 0;
  const cylinderCount = surfaceAnalysis?.bodies?.reduce((sum, body) => sum + finite(body.cylindersCount), 0) || 0;
  const planeCount = surfaceAnalysis?.bodies?.reduce((sum, body) => sum + finite(body.planesCount), 0) || 0;
  const sampleArea = sampledFaces.reduce((sum, face) => sum + finite(face.area), 0);
  const planeArea = sampledFaces
    .filter(face => face.surface === "plane")
    .reduce((sum, face) => sum + finite(face.area), 0);
  const material = resolvedMaterial(settings, bodies);
  const minimumWall = typeof thickness?.thinnest === "number" ? thickness.thinnest : Infinity;
  const thinWall = minimumWall <= 3.2;
  const thinEnvelope = longest > 0 && shortest / longest < 0.1;
  const circularSection = middle > 0 && shortest / middle > 0.78;
  const axisShare = axisConcentration(cylinders);
  const stockVolume = boxVolume * 1.12;
  const stockRemovalRatio = stockVolume > 0 ? clamp((stockVolume - volume) / stockVolume, 0, 1) : 0;
  const quantity = Math.max(1, Math.floor(finite(settings.quantity, 1)));
  const faceCount = finite(total.faces, bodies.reduce((sum, body) => sum + finite(body.faces), 0));
  const edgeCount = finite(total.edges, bodies.reduce((sum, body) => sum + finite(body.edges), 0));
  const surfaceCoverage = bodies.length ? Math.min(1, (surfaceAnalysis?.bodies?.length || 0) / bodies.length) : 0;
  const metal = material.id !== "plastic";
  const isMesh = [".stl", ".obj", ".glb", ".gltf", ".3mf"].includes(sourceFormat);
  const massKg = Number.isFinite(total.mass) ? total.mass : volume * material.density * 1e-6;
  const facts = {
    material,
    quantity,
    faceCount,
    edgeCount,
    cylinderCount,
    planeCount,
    axisShare,
    circularSection,
    thinEnvelope,
    thinWall,
    minimumWall,
    solidRatio,
    stockRemovalRatio,
    planeRatio: sampleArea > 0 ? planeArea / sampleArea : 0,
    massKg
  };

  const fitScores = {
    milling: clamp(68 + Math.min(faceCount, 200) * 0.06 + stockRemovalRatio * 15 - (solidRatio > 0.9 ? 8 : 0) - (metal ? 0 : 8)),
    turning: clamp(8 + Math.min(cylinderCount, 12) * 4 + axisShare * 24 + (circularSection ? 24 : 0) - (metal ? 0 : 18)),
    sheet: clamp(8 + (thinEnvelope ? 42 : 0) + facts.planeRatio * 25 + (thinWall ? 18 : 0) - (metal ? 0 : 10)),
    casting: clamp(28 + (metal ? 12 : -24) + (solidRatio > 0.18 && solidRatio < 0.82 ? 24 : 0) + Math.min(faceCount, 100) * 0.08 + (quantity >= 100 ? 12 : quantity >= 20 ? 5 : -8)),
    forging: clamp(20 + (metal ? 14 : -25) + (solidRatio > 0.48 ? 25 : 0) + (faceCount < 60 ? 16 : -8) + (quantity >= 100 ? 12 : -4)),
    additive: clamp(40 + (quantity <= 20 ? 20 : quantity <= 100 ? 8 : -15) + Math.min(faceCount, 250) * 0.12 + (solidRatio < 0.4 ? 12 : 0))
  };
  const reasons = scoreReasons(facts, fitScores);
  const removalRates = {
    aluminum: 12000,
    steel: 4000,
    stainless: 2500,
    titanium: 1200,
    brass: 7000,
    plastic: 18000
  };
  const machineTimes = {
    milling: 14 + (stockVolume - volume) / removalRates[material.id],
    turning: 12 + (stockVolume - volume) / (removalRates[material.id] * 1.3),
    sheet: 8 + Math.sqrt(Math.max(area, 0)) / 22,
    casting: 22 + volume / 18000,
    forging: 16 + volume / 14000,
    additive: 8 + volume / (material.id === "plastic" ? 1600 : 450)
  };
  const allowances = { milling: 1.12, turning: 1.12, sheet: 1.08, casting: 1.1, forging: 1.15, additive: 1.08 };
  const cheapest = Math.min(...Object.values(settings.rates).map(rate => {
    const hourly = Math.max(0, finite(rate.hourly));
    const setup = Math.max(0, finite(rate.setup));
    return hourly / 60 + setup / quantity;
  }));
  const routes = Object.keys(PROCESS_LABELS).map(id => {
    const rate = settings.rates[id] || { hourly: 0, setup: 0 };
    const hourly = Math.max(0, finite(rate.hourly));
    const setup = Math.max(0, finite(rate.setup));
    const cycleMinutes = Math.max(0, machineTimes[id]);
    const stockMassKg = (id === "milling" || id === "turning")
      ? stockVolume * material.density * 1e-6
      : massKg * allowances[id];
    const materialCost = stockMassKg * Math.max(0, finite(settings.materialPricePerKg));
    const machineCost = hourly * cycleMinutes / 60;
    const unitCost = materialCost + machineCost + setup / quantity;
    const costEfficiency = unitCost > 0 ? cheapest / (hourly * cycleMinutes / 60 + setup / quantity || unitCost) * 100 : 100;
    const fit = fitScores[id];
    const score = Math.round(fit * 0.78 + clamp(costEfficiency) * 0.22);
    return {
      id,
      name: PROCESS_LABELS[id],
      fitScore: Math.round(fit),
      score,
      cycleMinutes,
      setupCost: setup,
      unitCost,
      lotCost: unitCost * quantity,
      reasons: reasons[id]
    };
  }).sort((a, b) => b.score - a.score || a.unitCost - b.unitCost);

  const warnings = [];
  if (!material.detected) warnings.push("STEP 재질을 확인하지 못해 선택 소재 또는 강철 기본값을 사용했습니다.");
  if (isMesh) warnings.push("메쉬 입력의 공정 적합도는 면 형상 분석이 제한되어 신뢰도가 낮습니다.");
  if (surfaceAnalysis?.skippedBodies > 0) warnings.push(`${surfaceAnalysis.skippedBodies}개 바디는 표면 분석 표본에서 제외되었습니다.`);
  if (surfaceAnalysis?.errors?.length) warnings.push(`일부 표면 특성을 읽지 못했습니다: ${surfaceAnalysis.errors.length}건.`);
  warnings.push("공정 점수와 비용은 형상 기반 휴리스틱 및 편집 가능한 예시 요율이며, 공차·표면처리·공급업체 견적을 대체하지 않습니다.");

  return {
    material,
    quantity,
    currency: settings.currency,
    dimensions: size,
    volume,
    massKg,
    fitData: { solidRatio, cylinderCount, planeCount, axisShare, surfaceCoverage },
    confidence: !isMesh && surfaceCoverage >= 0.9 && !surfaceAnalysis?.errors?.length ? "보통" : "낮음",
    warnings,
    routes,
    recommended: routes[0]?.id || null
  };
}
