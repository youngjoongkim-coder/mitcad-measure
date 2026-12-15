function vector3(value) {
  if (Array.isArray(value) && value.length >= 3) {
    const result = value.slice(0, 3).map(Number);
    return result.every(Number.isFinite) ? result : null;
  }
  if (value && typeof value === "object" && ["x", "y", "z"].every(key => Number.isFinite(Number(value[key])))) {
    return [Number(value.x), Number(value.y), Number(value.z)];
  }
  return null;
}

function boundsSize(bounds) {
  if (!bounds || typeof bounds !== "object") return null;
  const min = vector3(bounds.min || bounds.minimum);
  const max = vector3(bounds.max || bounds.maximum);
  return min && max ? max.map((value, index) => value - min[index]) : null;
}

function findBounds(value) {
  if (!value || typeof value !== "object") return null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findBounds(item);
      if (found) return found;
    }
    return null;
  }
  for (const [key, child] of Object.entries(value)) {
    if (/^(bbox|bounds|bounding_box|boundingBox)$/i.test(key)) {
      const found = boundsSize(child);
      if (found) return found;
    }
  }
  for (const child of Object.values(value)) {
    const found = findBounds(child);
    if (found) return found;
  }
  return null;
}

function findNumber(object, keyPattern) {
  if (!object || typeof object !== "object") return null;
  if (Array.isArray(object)) {
    for (const value of object) {
      const found = findNumber(value, keyPattern);
      if (found !== null) return found;
    }
    return null;
  }
  for (const [key, value] of Object.entries(object)) {
    if (keyPattern.test(key) && typeof value === "number" && Number.isFinite(value)) return value;
  }
  for (const value of Object.values(object)) {
    const found = findNumber(value, keyPattern);
    if (found !== null) return found;
  }
  return null;
}

export function measureSummary(info) {
  const physical = info?.properties || info?.physical_properties || {};
  const total = physical.total || {};
  return {
    dimensions: boundsSize(total.bbox) || findBounds(physical) || findBounds(info),
    volume: Number.isFinite(total.volume)
      ? total.volume
      : findNumber(physical, /^(volume|volume_mm3)$/i) ?? findNumber(info, /^(volume|volume_mm3)$/i),
    mass: Number.isFinite(total.mass)
      ? total.mass
      : findNumber(physical, /^(mass_kg|mass)$/i) ?? findNumber(info, /^(mass_kg|mass)$/i)
  };
}
