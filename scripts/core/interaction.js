import { MODULE_ID, SOURCE_TYPES } from "../constants.js";
import { WaterDetector } from "./detector.js";
import { WaterStore } from "./store.js";
import { newPlacement, normalizeHeight, waterLevels } from "./levels.js";
import { ContourPointer } from "./contour-pointer.js";

export class WaterInteractionController {
  constructor() {
    this.mode = null;
    this.points = [];
    this.editArea = null;
    this.draggedVertex = null;
    this.hoveredVertex = null;
    this.hoverPoint = null;
    this.preview = null;
    this.view = null;
    this.busy = false;
    this.operationVersion = 0;
    this.history = [];
    this.dragHistoryRecorded = false;
    this.dragStartPoint = null;
    this.dragMoved = false;
    this._onKeyDown = this._onKeyDown.bind(this);
    this._onControlClick = this._onControlClick.bind(this);
  }

  startDraw() {
    return this._start("draw");
  }

  startDetect() {
    return this._start("detect");
  }

  startEdit(area) {
    return this._start("edit", area);
  }

  async _start(mode, area = null) {
    if (this.locked || (this.mode === mode && (mode !== "edit" || area.id === this.editArea?.id))) return;
    if (this.dirty && !await this.requestLeave()) return;
    this.cancel();
    if (!canvas?.ready || !game.user?.isGM) return;
    const levels = waterLevels();
    this.placement = area ? normalizeHeight(area) : newPlacement(levels);
    this.drawingFloor = levels?.current;
    if (canvas.activeLayer !== canvas.pf1eAnimatedWater) {
      canvas.pf1eAnimatedWater?.activate({ tool: mode, interaction: true });
    } else if (ui.controls?.control?.name === MODULE_ID) {
      ui.controls.initialize({ control: MODULE_ID, tool: mode });
    }
    this.mode = mode;
    this.editArea = area ? foundry.utils.deepClone(area) : null;
    this.originalGeometry = area ? JSON.stringify(area.geometry) : null;
    this.view = canvas.app.view;
    this.view.classList.add("pf1e-aw-crosshair");
    window.addEventListener("keydown", this._onKeyDown, true);
    window.addEventListener("click", this._onControlClick, true);
    this.pointer = new ContourPointer(this);
    this._ensurePreview();
    this.syncFloor();
    this._drawPreview();
    this._renderManager();
  }

  syncFloor({ placementChanged = false } = {}) {
    if (!this.preview) return;
    const levels = waterLevels();
    if (this.mode === "edit") {
      const stored = WaterStore.getAreas().find(area => area.id === this.editArea.id);
      if (stored) this.placement = normalizeHeight(stored);
    } else if (!this.busy && (placementChanged || (!this.points.length && !this.pointer?.press))) {
      this.placement = newPlacement(levels);
      this.drawingFloor = levels?.current;
    }
    // A GM can trace a visible map while placing the result on another floor.
    this.preview.visible = !levels || levels.visible(this.placement)
      || (this.mode !== "edit" && this.drawingFloor === levels.current);
    if (!this.preview.visible) this.pointer?.interrupt();
  }

  get locked() {
    return Boolean(this.busy || this.asking || this.saving);
  }

  get dirty() {
    if (this.mode === "draw") return this.points.length > 0;
    return this.mode === "edit" && !!this.editArea
      && this.originalGeometry !== JSON.stringify(this.editArea.geometry);
  }

  async _onControlClick(event) {
    const target = event.target.closest?.("#controls .scene-control, #controls .control-tool");
    if (!target || target.dataset.control === MODULE_ID || ["manager", "water-snap"].includes(target.dataset.tool)) return;
    if (!this.dirty && !this.asking && !this.saving) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (this.locked || target.dataset.tool === this.mode) return;
    if (await this.requestLeave({ returnToTokens: target.dataset.tool === "toggle-submersion" })) {
      const key = target.dataset.control ? "control" : "tool";
      const buttons = document.querySelectorAll(key === "tool" ? "#tools-panel-animated-water [data-tool]" : "#controls .scene-control");
      Array.from(buttons).find(el => el.dataset[key] === target.dataset[key])?.click();
    }
  }

  async requestLeave({ returnToTokens = false } = {}) {
    if (this.asking || this.saving) return false;
    this.pointer?.interrupt();
    if (this.dirty) {
      const version = this.operationVersion;
      this.asking = true;
      let choice;
      try {
        choice = await Dialog.wait({
          title: "Несохранённый контур",
          content: "<p>Сохранить изменения водной области перед выходом?</p>",
          buttons: {
            save: { label: "Сохранить" },
            discard: { label: "Не сохранять" },
            stay: { label: "Продолжить работу" }
          },
          default: "stay",
          close: () => "stay"
        }, { width: 490 });
      } finally {
        this.asking = false;
      }
      if (version !== this.operationVersion) return false;
      if (choice === "save") return this.saveContour({ returnToTokens });
      if (choice !== "discard") return false;
    }
    this.cancel({ returnToTokens });
    this._renderManager();
    return true;
  }

  async onDeactivate() {
    if (!this.mode || this.asking || this.saving) return;
    if (!canvas.ready || !this.dirty) {
      this.cancel();
      this._renderManager();
      return;
    }
    // Keyboard shortcuts and other modules can activate a layer without a click.
    if (!await this.requestLeave() && canvas.ready && this.mode) {
      canvas.pf1eAnimatedWater.activate({ tool: this.mode, interaction: true });
    }
  }

  cancel({ returnToTokens = false } = {}) {
    const previewAreaId = this.mode === "edit" ? this.editArea?.id : null;
    this.operationVersion += 1;
    this.view?.classList.remove("pf1e-aw-crosshair", "pf1e-aw-busy");
    window.removeEventListener("keydown", this._onKeyDown, true);
    window.removeEventListener("click", this._onControlClick, true);
    this.pointer?.destroy();
    this.pointer = null;
    this.preview?.parent?.removeChild(this.preview);
    this.preview?.destroy();
    this.preview = null;
    this.view = null;
    this.mode = null;
    this.points = [];
    this.editArea = null;
    this.draggedVertex = null;
    this.hoveredVertex = null;
    this.hoverPoint = null;
    this.busy = false;
    this.history = [];
    this.dragHistoryRecorded = false;
    this.dragStartPoint = null;
    this.dragMoved = false;
    if (previewAreaId) window.PF1EAnimatedWater?.renderer?.clearAreaPreview?.(previewAreaId);
    if (returnToTokens && canvas?.ready && canvas.activeLayer === canvas.pf1eAnimatedWater) {
      canvas.pf1eAnimatedWater.activate();
    }
  }

  _ensurePreview() {
    this.preview = new PIXI.Graphics();
    this.preview.name = `${MODULE_ID}-preview`;
    canvas.interface.addChild(this.preview);
  }

  async handleCanvasClick(point) {
    if (this.busy) return;
    if (this.mode === "detect") {
      await this._detect(point);
      return;
    }
    if (this.mode === "edit") {
      const vertex = this._nearestVertex(point);
      if (vertex) return;
      const onlyPolygon = this.editArea.geometry.polygons.length === 1
        ? this.editArea.geometry.polygons[0]
        : null;
      if (onlyPolygon && onlyPolygon.outer.length < 3 && !(onlyPolygon.holes ?? []).length) {
        this._recordHistory();
        onlyPolygon.outer.push([point.x, point.y]);
        this.hoveredVertex = {
          polygonIndex: 0,
          ring: "outer",
          ringIndex: -1,
          pointIndex: onlyPolygon.outer.length - 1
        };
        this._drawPreview();
        this._previewEditedGeometry();
        this._renderManager();
        return;
      }
      const segment = this._nearestSegment(point);
      if (!segment) return;
      const polygon = this.editArea.geometry.polygons[segment.polygonIndex];
      const points = segment.ring === "outer" ? polygon.outer : polygon.holes[segment.ringIndex];
      this._recordHistory();
      points.splice(segment.insertIndex, 0, [segment.point.x, segment.point.y]);
      this.hoveredVertex = {
        polygonIndex: segment.polygonIndex,
        ring: segment.ring,
        ringIndex: segment.ringIndex,
        pointIndex: segment.insertIndex
      };
      this._drawPreview();
      this._previewEditedGeometry();
      this._renderManager();
    }
  }

  handleHover(point) {
    this.hoverPoint = { x: point.x, y: point.y };
    if (this.mode === "edit" && !this.draggedVertex) this.hoveredVertex = this._nearestVertex(point);
    this._drawPreview(this.hoverPoint);
  }

  handleDragStart(point) {
    if (this.mode !== "edit") return false;
    this.draggedVertex = this._nearestVertex(point);
    this.hoveredVertex = this.draggedVertex;
    this.dragHistoryRecorded = false;
    this.dragStartPoint = this.draggedVertex ? { x: point.x, y: point.y } : null;
    this.dragMoved = false;
    return Boolean(this.draggedVertex);
  }

  handleDragMove(point) {
    if (this.mode === "edit" && this.draggedVertex) {
      this.hoverPoint = { x: point.x, y: point.y };
      if (!this.dragMoved && this.dragStartPoint) {
        const scale = canvas.stage.scale.x || 1;
        const distance = Math.hypot(point.x - this.dragStartPoint.x, point.y - this.dragStartPoint.y);
        if (distance < (1 / scale)) return;
      }
      this.dragMoved = true;
      if (!this.dragHistoryRecorded) {
        this._recordHistory();
        this.dragHistoryRecorded = true;
      }
      const { polygonIndex, ring, ringIndex, pointIndex } = this.draggedVertex;
      const polygon = this.editArea.geometry.polygons[polygonIndex];
      const points = ring === "outer" ? polygon.outer : polygon.holes[ringIndex];
      points[pointIndex] = [point.x, point.y];
      this.hoveredVertex = this.draggedVertex;
      this._drawPreview();
    }
  }

  handleDragDrop(point) {
    this.handleDragMove(point);
    const moved = this.dragMoved;
    this.draggedVertex = null;
    this.dragHistoryRecorded = false;
    this.dragStartPoint = null;
    this.dragMoved = false;
    if (moved) this._previewEditedGeometry();
  }

  handleDragCancel() {
    this.draggedVertex = null;
    this.dragHistoryRecorded = false;
    this.dragStartPoint = null;
    this.dragMoved = false;
  }

  async _onKeyDown(event) {
    if (!this.mode || this.asking || this.saving || event.target?.closest?.("input, textarea, select, [contenteditable=true]")) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopImmediatePropagation?.();
      await this.requestLeave({ returnToTokens: true });
      return;
    }
    if (this.preview?.visible === false) return;
    const undoKey = event.code === "KeyZ" || ["z", "я"].includes(event.key.toLowerCase());
    if ((event.ctrlKey || event.metaKey) && !event.shiftKey && undoKey
      && (this.mode === "draw" || this.mode === "edit")) {
      event.preventDefault();
      event.stopPropagation?.();
      this.undo();
      return;
    }
    if (this.mode === "draw" && event.key === "Backspace") {
      event.preventDefault();
      this.undo();
      return;
    }
    if (this.mode === "edit" && event.key === "Delete") {
      event.preventDefault();
      event.stopImmediatePropagation?.();
      if (this.pointer) this.pointer.press = null;
      await this._deleteHoveredVertex();
      return;
    }
  }

  _recordHistory() {
    if (this.mode === "draw") this.history.push({ points: foundry.utils.deepClone(this.points) });
    else if (this.mode === "edit" && this.editArea) {
      this.history.push({ geometry: foundry.utils.deepClone(this.editArea.geometry) });
    }
    if (this.history.length > 100) this.history.shift();
  }

  undo() {
    if (this.locked) return false;
    if (this.pointer) this.pointer.press = null;
    const previous = this.history.pop();
    if (!previous) return false;
    if (this.mode === "draw" && previous.points) {
      this.points = previous.points;
      if (!this.points.length) this.pointer?.interrupt();
    }
    else if (this.mode === "edit" && previous.geometry && this.editArea) {
      this.editArea.geometry = previous.geometry;
      this.draggedVertex = null;
      this.hoveredVertex = null;
      this.dragHistoryRecorded = false;
      this.dragStartPoint = null;
      this.dragMoved = false;
    }
    this._drawPreview(this.hoverPoint);
    if (this.mode === "edit") {
      this._previewEditedGeometry();
      this._renderManager();
    }
    return true;
  }

  async saveContour({ returnToTokens = true } = {}) {
    if (this.locked) return false;
    const version = this.operationVersion;
    this.saving = true;
    try {
      if (this.mode === "draw" && this.points.length) {
        await WaterStore.addArea({
          name: `Ручная область ${WaterStore.getAreas().length + 1}`,
          source: SOURCE_TYPES.POLYGON,
          ...this.placement,
          geometry: { polygons: [{ outer: this.points, holes: [] }] }
        });
      } else if (this.mode === "edit" && this.editArea) {
        const saved = await WaterStore.updateArea(this.editArea.id, { geometry: this.editArea.geometry });
        if (saved === null) throw new Error("Область больше не существует на этой сцене.");
      } else return false;
      if (version !== this.operationVersion) return false;
      this.cancel({ returnToTokens });
      this._renderManager();
      return true;
    } catch (error) {
      ui.notifications.error(`Не удалось сохранить контур. ${error.message}`);
      return false;
    } finally {
      this.saving = false;
    }
  }

  _renderManager() {
    const manager = Object.values(ui.windows ?? {}).find((application) =>
      application?.id === "animated-water-manager"
      || application?.options?.id === "animated-water-manager"
    );
    manager?.render(false);
  }

  async _detect(point) {
    if (this.busy) return;
    const view = this.view;
    const operationVersion = ++this.operationVersion;
    this.busy = true;
    view?.classList.add("pf1e-aw-busy");
    try {
      const tolerance = game.settings.get(MODULE_ID, "detectionTolerance");
      const result = await WaterDetector.detect(point, tolerance);
      if (operationVersion !== this.operationVersion) return;
      await WaterStore.addArea({
        name: `Определённая область ${WaterStore.getAreas().length + 1}`,
        source: SOURCE_TYPES.FLOOD_FILL,
        ...this.placement,
        geometry: { polygons: result.polygons }
      });
      this.cancel({ returnToTokens: true });
    } catch (error) {
      if (operationVersion !== this.operationVersion) return;
      console.error(`${MODULE_ID} | Ошибка определения воды`, error);
      ui.notifications.error(error.message);
    } finally {
      view?.classList.remove("pf1e-aw-busy");
      if (operationVersion === this.operationVersion) this.busy = false;
    }
  }

  _nearestVertex(point) {
    const scale = canvas.stage.scale.x || 1;
    const maximum = 14 / scale;
    let nearest = null;
    let nearestDistance = maximum;
    this.editArea.geometry.polygons.forEach((polygon, polygonIndex) => {
      const rings = [{ ring: "outer", ringIndex: -1, points: polygon.outer }]
        .concat((polygon.holes ?? []).map((points, ringIndex) => ({ ring: "hole", ringIndex, points })));
      for (const entry of rings) {
        entry.points.forEach((vertex, pointIndex) => {
          const distance = Math.hypot(vertex[0] - point.x, vertex[1] - point.y);
          if (distance < nearestDistance) {
            nearestDistance = distance;
            nearest = { polygonIndex, ring: entry.ring, ringIndex: entry.ringIndex, pointIndex };
          }
        });
      }
    });
    return nearest;
  }

  _nearestSegment(point) {
    const maximum = 12 / (canvas.stage.scale.x || 1);
    let nearest = null;
    let nearestDistance = maximum;
    this.editArea.geometry.polygons.forEach((polygon, polygonIndex) => {
      const rings = [{ ring: "outer", ringIndex: -1, points: polygon.outer }]
        .concat((polygon.holes ?? []).map((points, ringIndex) => ({ ring: "hole", ringIndex, points })));
      for (const entry of rings) {
        for (let index = 0; index < entry.points.length; index += 1) {
          const start = entry.points[index];
          const end = entry.points[(index + 1) % entry.points.length];
          const dx = end[0] - start[0];
          const dy = end[1] - start[1];
          const lengthSquared = (dx * dx) + (dy * dy);
          const t = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1,
            (((point.x - start[0]) * dx) + ((point.y - start[1]) * dy)) / lengthSquared
          ));
          const projected = { x: start[0] + (t * dx), y: start[1] + (t * dy) };
          const distance = Math.hypot(point.x - projected.x, point.y - projected.y);
          if (distance < nearestDistance) {
            nearestDistance = distance;
            nearest = {
              polygonIndex,
              ring: entry.ring,
              ringIndex: entry.ringIndex,
              insertIndex: index + 1,
              point: projected
            };
          }
        }
      }
    });
    return nearest;
  }

  async _deleteHoveredVertex() {
    const vertex = this.hoveredVertex;
    if (!vertex || !this.editArea) return false;
    const polygon = this.editArea.geometry.polygons[vertex.polygonIndex];
    const points = vertex.ring === "outer" ? polygon?.outer : polygon?.holes?.[vertex.ringIndex];
    if (!points?.[vertex.pointIndex]) return false;
    this._recordHistory();
    points.splice(vertex.pointIndex, 1);
    this.hoveredVertex = null;
    this.draggedVertex = null;
    this.dragHistoryRecorded = false;
    this.dragStartPoint = null;
    this.dragMoved = false;

    const remainingPoints = this.editArea.geometry.polygons.reduce((sum, entry) => sum
      + entry.outer.length
      + (entry.holes ?? []).reduce((holeSum, hole) => holeSum + hole.length, 0), 0);
    if (!remainingPoints) {
      const areaId = this.editArea.id;
      this.cancel({ returnToTokens: true });
      await WaterStore.deleteArea(areaId);
      this._renderManager();
      return true;
    }

    this._drawPreview();
    this._previewEditedGeometry();
    this._renderManager();
    return true;
  }

  _previewEditedGeometry() {
    if (this.mode !== "edit" || !this.editArea) return;
    window.PF1EAnimatedWater?.renderer?.previewArea?.(this.editArea.id, {
      geometry: foundry.utils.deepClone(this.editArea.geometry)
    });
  }

  _drawPreview(pointer = null, start = null) {
    if (!this.preview) return;
    this.preview.clear();
    const drawRing = (points, closed = true) => {
      if (!points.length) return;
      this.preview.lineStyle(3 / (canvas.stage.scale.x || 1), 0x43cfff, 0.95);
      this.preview.moveTo(points[0][0], points[0][1]);
      points.slice(1).forEach(([x, y]) => this.preview.lineTo(x, y));
      if (closed && points.length >= 3) this.preview.lineTo(points[0][0], points[0][1]);
      const radius = 5 / (canvas.stage.scale.x || 1);
      for (const [x, y] of points) this.preview.beginFill(0xffffff).drawCircle(x, y, radius).endFill();
    };
    if (this.mode === "draw") {
      const fixed = !this.points.length && start ? [start] : this.points;
      const previewPoints = pointer && fixed.length ? fixed.concat([[pointer.x, pointer.y]]) : fixed;
      drawRing(previewPoints, false);
    } else if (this.mode === "edit") {
      for (const polygon of this.editArea.geometry.polygons) {
        drawRing(polygon.outer);
        for (const hole of polygon.holes ?? []) drawRing(hole);
      }
      if (this.hoveredVertex) {
        const polygon = this.editArea.geometry.polygons[this.hoveredVertex.polygonIndex];
        const points = this.hoveredVertex.ring === "outer"
          ? polygon.outer
          : polygon.holes[this.hoveredVertex.ringIndex];
        const point = points?.[this.hoveredVertex.pointIndex];
        if (point) {
          const radius = 8 / (canvas.stage.scale.x || 1);
          this.preview.beginFill(0xff4d4d, 1).drawCircle(point[0], point[1], radius).endFill();
        }
      }
    }
  }
}
