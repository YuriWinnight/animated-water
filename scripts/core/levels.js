// Levels 4 (Foundry 11) stores floors as [bottom, top, name], often as strings.
function height(value) {
  return value != null && String(value).trim() !== "" && Number.isFinite(Number(value)) ? Number(value) : null;
}

// Keep the GM's choice local to this scene and session, never in a global setting.
const placements = new WeakMap();

export function normalizeHeight(area) {
  const elevation = height(area.elevation);
  const rangeTop = height(area.rangeTop);
  if (area.heightMode === "all") return { heightMode: "all", elevation: null, rangeTop: null };
  if (area.heightMode === "manual" && elevation !== null && rangeTop !== null && elevation <= rangeTop) {
    return { heightMode: "manual", elevation, rangeTop };
  }
  return { heightMode: "floor", elevation, rangeTop: null };
}

export function parsePlacement(choice, bottom, top) {
  if (choice === "auto") return null;
  if (choice === "all") return normalizeHeight({ heightMode: "all" });
  if (choice === "manual") {
    if (height(bottom) === null || height(top) === null) throw new Error("Укажите обе границы высоты.");
    if (Number(bottom) > Number(top)) throw new Error("Верхняя граница должна быть не ниже нижней.");
    return normalizeHeight({ heightMode: "manual", elevation: bottom, rangeTop: top });
  }
  if (height(choice) === null) throw new Error("Выберите этаж Levels.");
  return normalizeHeight({ elevation: choice });
}

export function setPlacement(value) {
  if (value) placements.set(canvas.scene, value);
  else placements.delete(canvas.scene);
}

export function newPlacement(levels = waterLevels()) {
  return (levels && placements.get(canvas.scene)) ?? normalizeHeight({ elevation: levels?.configured ? levels.current : null });
}

export function waterLevels(scene = canvas.scene) {
  if (!game.modules?.get("levels")?.active || !scene) return null;
  const flags = scene.flags?.levels;
  const ui = globalThis.CONFIG?.Levels?.UI;
  const base = height(flags?.backgroundElevation) ?? 0;
  const ranges = new Map();
  for (const row of flags?.sceneLevels ?? []) {
    const bottom = height(row?.[0]);
    if (bottom !== null) ranges.set(bottom, { bottom, top: height(row[1]), name: row[2] });
  }
  const selected = ui?.rangeEnabled ? height(ui.range?.[0]) : null;
  if (selected !== null && !ranges.has(selected)) {
    ranges.set(selected, { bottom: selected, top: height(ui.range[1]) });
  }
  // A raised prop inside a configured floor must not split it into two floors.
  const configured = [...ranges.values()];
  for (const tile of scene.tiles ?? []) {
    const data = tile.flags?.levels;
    const bottom = height(data?.rangeBottom);
    const top = height(data?.rangeTop);
    if (bottom === null || top === null || ranges.has(bottom)) continue;
    if (configured.some(f => bottom >= f.bottom && (f.top === null || bottom <= f.top))) continue;
    ranges.set(bottom, { bottom, top });
  }
  const configuredFloors = ranges.size > 0;
  const floors = [...ranges.values()].sort((a, b) => b.bottom - a.bottom);
  const floorAt = (z) => floors.find(f => z >= f.bottom && (f.top === null || z <= f.top))?.bottom ?? z;
  const background = floorAt(base);
  const tokenHeight = token => height(token?.document?.elevation) ?? base;
  const tokenFloor = token => floorAt(tokenHeight(token));
  const token = canvas.tokens?.controlled?.[0] ?? globalThis.CONFIG?.Levels?.currentToken;
  const viewer = token && (canvas.tokens?.controlled?.length || selected === null) ? token : null;
  const current = viewer ? tokenFloor(viewer) : selected ?? background;
  const areaFloor = area => floorAt(height(area?.elevation) ?? base);
  const label = z => {
    const floor = ranges.get(z);
    const name = floor?.name || (z === background ? "Фон" : "Этаж");
    return `${name} (${z}${floor?.top != null ? " … " + floor.top : ""})`;
  };
  const unrestricted = area => area.heightMode === "all" || (!configuredFloors && area.heightMode !== "manual");
  const inRange = (area, z) => z >= area.elevation && z <= area.rangeTop;
  const visible = area => {
    if (unrestricted(area)) return true;
    if (area.heightMode !== "manual") return areaFloor(area) === current;
    if (viewer) return inRange(area, tokenHeight(viewer));
    // The Levels panel shows an entire floor, not a token at the floor's bottom.
    return area.elevation <= (ranges.get(current)?.top ?? current) && area.rangeTop >= current;
  };
  return {
    current, background, configured: configuredFloors, label, visible, unrestricted,
    areaLabel(area) {
      if (unrestricted(area)) return "Все этажи";
      if (area.heightMode === "manual") return `Высота ${area.elevation} … ${area.rangeTop}`;
      return label(areaFloor(area));
    },
    picker(area = null) {
      const placement = area ?? placements.get(scene);
      const manual = placement?.heightMode === "manual";
      const bottom = placement && !manual && placement.heightMode !== "all" ? areaFloor(placement) : current;
      const choices = [];
      if (!area) choices.push({ value: "auto", label: configuredFloors ? "Текущий этаж" : "Автоматически (все этажи)" });
      choices.push({ value: "all", label: "Все этажи" });
      if (configuredFloors) {
        const values = new Set([background, ...ranges.keys(), current, bottom]);
        for (const z of [...values].sort((a,b) => a-b)) choices.push({ value: String(z), label: label(z) });
      } else if (placement && !manual && placement.heightMode !== "all") {
        choices.push({ value: String(bottom), label: `Этаж (${bottom}) · нет диапазонов Levels` });
      }
      choices.push({ value: "manual", label: "Ввести высоты вручную" });
      const choice = !placement ? "auto" : manual ? "manual" : placement.heightMode === "all" ? "all" : String(bottom);
      return { choices, choice, manual, bottom: manual ? placement.elevation : bottom,
        top: manual ? placement.rangeTop : ranges.get(bottom)?.top ?? bottom };
    },
    matchesToken(area, token) {
      if (unrestricted(area)) return true;
      if (configuredFloors && tokenFloor(token) !== current) return false;
      return area.heightMode !== "manual" || inRange(area, tokenHeight(token));
    },
    matches(mesh) {
      if (!configuredFloors) return true;
      if (mesh === canvas.primary?.background) return background === current;
      const doc = mesh.object?.document;
      const bottom = height(doc?.flags?.levels?.rangeBottom);
      if (bottom !== null) return floorAt(bottom) === current;
      return !doc?.overhead && current === background;
    }
  };
}
