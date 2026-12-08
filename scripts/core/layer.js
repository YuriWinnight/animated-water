export class AnimatedWaterLayer extends InteractionLayer {
  static get layerOptions() {
    return foundry.utils.mergeObject(super.layerOptions, {
      name: "pf1eAnimatedWater",
      zIndex: 250
    });
  }

  async _draw() {
    await super._draw();
  }

  activate({ tool = "select", interaction = false } = {}) {
    if (interaction) return super.activate({ tool });
    const controls = ui.controls;
    const initialize = controls?.initialize;
    if (controls && initialize) controls.initialize = () => {};
    try {
      canvas.tokens?.activate({ tool: "select" });
    } finally {
      if (controls && initialize) controls.initialize = initialize;
    }
    initialize?.call(controls, { layer: this.constructor.layerOptions.name, tool: "select" });
    return this;
  }

  _deactivate() {
    window.PF1EAnimatedWater?.interaction?.onDeactivate();
    return super._deactivate();
  }

  _onClickRight() {
    const editor = window.PF1EAnimatedWater?.interaction;
    if (editor?.mode === "detect") editor.cancel({ returnToTokens: true });
    else editor?.pointer?.interrupt();
  }
}

export class AnimatedWaterEffectsLayer extends CanvasLayer {
  // Между обычными тайлами (0) и рисунками/токенами (500/750) PrimaryCanvasGroup.
  static PRIMARY_SORT_ORDER = 400;

  static get layerOptions() {
    return foundry.utils.mergeObject(super.layerOptions, {
      name: "pf1eAnimatedWaterEffects",
      zIndex: 100
    });
  }

  async _draw() {
    this.eventMode = "none";
    this.interactiveChildren = false;
    if (this.parent) {
      this.parent.sortDirty = true;
      this.parent.sortChildren();
    }
  }

  async _tearDown() {
    window.PF1EAnimatedWater?.renderer?.destroy();
  }
}

export class AnimatedWaterSubmersionLayer extends CanvasLayer {
  // Интерфейсная группа гарантированно находится над PrimaryCanvasGroup с токенами.

  static get layerOptions() {
    return foundry.utils.mergeObject(super.layerOptions, {
      name: "pf1eAnimatedWaterSubmersion",
      zIndex: 110
    });
  }

  async _draw() {
    this.zIndex = 110;
    this.eventMode = "none";
    this.interactiveChildren = false;
    if (this.parent) {
      this.parent.sortDirty = true;
      this.parent.sortChildren();
    }
  }
}
