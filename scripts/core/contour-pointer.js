// Keep a single pointer owner. Foundry's generic drag manager otherwise competes
// with the polygon preview when a second click is interpreted as a double click.
export class ContourPointer {
  constructor(editor) {
    this.editor = editor;
    this.events = new AbortController();
    const options = { capture: true, signal: this.events.signal };
    for (const name of ["pointerdown", "pointermove", "pointerup", "pointercancel", "pointerout", "blur"]) {
      window.addEventListener(name, event => this[name](event), options);
    }
    this.tick = this.tick.bind(this);
    canvas.app.ticker.add(this.tick);
  }

  destroy() {
    this.events.abort();
    canvas.app?.ticker?.remove(this.tick);
  }

  point(event) {
    return canvas.canvasCoordinatesFromClient({ x: event.clientX, y: event.clientY });
  }

  endpoint(point, event) {
    const walls = canvas.walls;
    return walls._getWallEndpointCoordinates(point, { snap: walls._forceSnap || !event.shiftKey });
  }

  pointerdown(event) {
    const editor = this.editor;
    if (event.target !== editor.view || event.isPrimary === false || editor.locked || editor.preview?.visible === false) return;
    if (event.button === 2) {
      this.interrupt();
      return;
    }
    if (event.button !== 0 || this.press) return;
    event.stopImmediatePropagation();
    editor.view.setPointerCapture?.(event.pointerId);
    const point = this.point(event);
    if (editor.mode === "detect") return editor.handleCanvasClick(point);
    this.cursor = event;
    this.press = { id: event.pointerId, point, start: this.endpoint(point, event) };
    if (editor.mode === "edit") {
      if (!editor.handleDragStart(point)) {
        this.press = null;
        editor.handleCanvasClick(point);
      }
      return;
    }
    const last = editor.points.at(-1);
    if (last && (this.chain || event.ctrlKey || event.metaKey || this.near(last, point))) {
      this.press.start = last;
    }
    this.preview(point);
  }

  near(vertex, point) {
    return Math.hypot(vertex[0] - point.x, vertex[1] - point.y) * canvas.stage.scale.x <= 8;
  }

  pointermove(event) {
    if (event.isPrimary === false || this.editor.locked || this.editor.mode === "detect" || this.editor.preview?.visible === false) return;
    if (this.press && event.pointerId !== this.press.id) return;
    if (this.press && !(event.buttons & 1)) return this.interrupt();
    this.cursor = (this.press || event.target === this.editor.view) ? event : null;
    if (this.cursor) this.preview(this.point(event));
  }

  preview(point) {
    const editor = this.editor;
    this.lastPoint = point;
    if (editor.draggedVertex) editor.handleDragMove(point);
    else if (editor.mode === "edit") editor.handleHover(point);
    else if (this.press || this.chain) {
      editor.hoverPoint = point;
      editor._drawPreview(point, this.press?.start);
    }
  }

  // Reproject the stationary cursor throughout animatePan, including after the
  // last mousemove. Foundry handles the edge distance, pan speed and throttling.
  tick() {
    if (!this.cursor || this.editor.locked || (!this.press && !this.chain)) return;
    const { clientX: x, clientY: y } = this.cursor;
    if (x < 50 || y < 50 || x > window.innerWidth - 50 || y > window.innerHeight - 50) {
      canvas._onDragCanvasPan({ x, y });
    }
    const point = this.point(this.cursor);
    if (point.x !== this.lastPoint?.x || point.y !== this.lastPoint?.y) this.preview(point);
  }

  pointerup(event) {
    if (event.button !== 0 || this.press?.id !== event.pointerId) return;
    const editor = this.editor;
    const press = this.press;
    this.press = null;
    if (editor.locked) return;
    const point = this.point(event);
    const end = this.endpoint(point, event);
    this.cursor = event;
    if (editor.mode === "edit") {
      if (!editor.dragMoved && this.near([press.point.x, press.point.y], point)) {
        return editor.handleDragCancel();
      }
      return editor.handleDragDrop({ x: end[0], y: end[1] });
    }
    const points = editor.points;
    const last = points.at(-1);
    const same = (a, b) => a && a[0] === b[0] && a[1] === b[1];
    const click = Math.hypot(point.x - press.point.x, point.y - press.point.y) * canvas.stage.scale.x < 3;
    const now = performance.now();
    if (click && !event.ctrlKey && !event.metaKey && points.length >= 3 && this.near(last, point)
      && this.lastClick != null && now - this.lastClick < 300) {
      return editor.saveContour();
    }
    this.lastClick = click && !event.ctrlKey && !event.metaKey ? now : null;
    // Each segment belongs to the same contour. A disconnected drag cannot
    // start a different polygon or overwrite already placed segments.
    if (last && !same(last, press.start)) return this.interrupt();
    if ((click && !this.chain && !(last && (event.ctrlKey || event.metaKey))) || same(press.start, end)) {
      editor._drawPreview();
      return;
    }
    if (points.length >= 3 && (same(points[0], end) || this.near(points[0], point))) {
      return editor.saveContour();
    }
    editor._recordHistory();
    if (!last) points.push(press.start);
    points.push(end);
    this.chain = event.ctrlKey || event.metaKey;
    editor.hoverPoint = null;
    editor._drawPreview();
  }

  pointercancel(event) {
    if (event.pointerId === this.press?.id) this.interrupt();
  }

  pointerout(event) {
    if (!event.relatedTarget && !this.press) this.cursor = null;
  }

  blur(event) {
    if (event.target === window) this.interrupt();
  }

  interrupt() {
    this.press = this.cursor = this.lastClick = null;
    this.chain = false;
    const editor = this.editor;
    if (editor.draggedVertex) {
      const moved = editor.dragMoved;
      editor.handleDragCancel();
      if (moved) editor.undo();
    }
    editor.hoverPoint = null;
    editor._drawPreview();
  }
}
