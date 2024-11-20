import { MeasuredTemplatePF } from "./measure.mjs";
import { throttle } from "@utils";

/**
 * A helper class for building MeasuredTemplates for PF1 spells and abilities
 *
 * @augments {MeasuredTemplate}
 */
export class AbilityTemplate extends MeasuredTemplatePF {
  /**
   * Preview movement and rotation re-render throttle time in milliseconds.
   *
   * @private
   */
  static RENDER_THROTTLE = 30;

  /**
   * A factory method to create an AbilityTemplate instance using provided data
   *
   * @param {object} data - Data used to create the template
   * @param {"cone" | "circle" | "rect" | "ray"} data.type - The type of template
   * @param {number} data.distance - The distance/size of the template
   * @param {string} [data.texture=null] - Path to template texture
   * @param {string} [data.color=game.user.color] - Template color
   * @param {object} [data.flags] - Additional flags stored on the template
   * @returns {AbilityTemplate|null} - The template object, or null if the data does not produce a template
   */
  static fromData(data) {
    const type = data.type;
    const distance = data.distance;
    const flags = data.flags;
    if (!type) return null;
    if (!distance) return null;
    if (!canvas.scene) return null;
    if (!["cone", "circle", "rect", "ray"].includes(type)) return null;

    // Prepare template data
    const templateData = {
      t: type,
      distance: distance || 5,
      direction: 0,
      x: 0,
      y: 0,
      flags,
      fillColor: data.color ? data.color : game.user.color,
      texture: data.texture ? data.texture : null,
      _id: foundry.utils.randomID(16),
    };

    // Additional type-specific data
    switch (type) {
      case "cone":
        templateData.angle = game.settings.get("pf1", "measureStyle")
          ? game.canvas.grid.isHexagonal
            ? 60
            : CONFIG.MeasuredTemplate.defaults.angle
          : CONFIG.MeasuredTemplate.defaults.originalAngle;
        break;

      case "rect":
        templateData.distance = Math.sqrt(Math.pow(distance, 2) + Math.pow(distance, 2));
        templateData.direction = 45;
        break;

      case "ray":
        templateData.width = CONFIG.MeasuredTemplate.defaults.width;
        break;

      default:
        break;
    }

    // Return the template constructed from the item data
    const cls = CONFIG.MeasuredTemplate.documentClass;
    const template = new cls(templateData, { parent: canvas.scene });
    const object = new this(template);
    return object;
  }

  /* -------------------------------------------- */

  /**
   * Creates a preview of the spell template
   *
   * @override
   * @param {Event} _event - The initiating click event
   * @returns {Promise<object>} - Result
   */
  async drawPreview(_event) {
    const initialLayer = canvas.activeLayer;
    await this.draw();
    this.active = true;
    this.layer.activate();
    this.layer.preview.addChild(this);
    return this.activatePreviewListeners(initialLayer);
  }

  /* -------------------------------------------- */

  /**
   * Activate listeners for the template preview
   *
   * @param {CanvasLayer} initialLayer  The initially active CanvasLayer to re-activate after the workflow is complete
   * @returns {Promise<object>} Returns result object
   */
  activatePreviewListeners(initialLayer) {
    return new Promise((resolve) => {
      const handlers = {};

      const pfStyle = game.settings.get("pf1", "measureStyle") === true;

      const _clear = () => {
        if (this.destroyed) return;
        this.destroy();
      };

      const throttleRefresh = throttle(() => {
        this.refresh();
        canvas.app.render();
      }, this.constructor.RENDER_THROTTLE);

      // Update placement (mouse-move)
      handlers.mm = (event) => {
        event.stopPropagation();
        const center = event.data.getLocalPosition(this.layer);
        const snapMode =
          CONST.GRID_SNAPPING_MODES.CENTER | CONST.GRID_SNAPPING_MODES.EDGE_MIDPOINT | CONST.GRID_SNAPPING_MODES.CORNER;
        const pos = canvas.grid.getSnappedPoint(center, { mode: snapMode });
        this.document.x = pos.x;
        this.document.y = pos.y;
        throttleRefresh();
      };

      // Cancel the workflow (right-click)
      handlers.rc = (event, canResolve = true) => {
        event.preventDefault();
        event.stopPropagation();

        this.layer.preview.removeChildren();
        canvas.stage.off("pointermove", handlers.mm);
        canvas.stage.off("pointerdown", handlers.lc);
        canvas.app.view.removeEventListener("contextmenu", handlers.rc);
        canvas.app.view.removeEventListener("wheel", handlers.mw);
        // Clear highlight
        this.active = false;
        const hl = canvas.interface.grid.getHighlightLayer(this.highlightId);
        hl.clear();
        _clear();

        initialLayer.activate();
        if (canResolve) resolve({ result: false });
      };

      // Confirm the workflow (left-click)
      handlers.lc = async (event) => {
        event.preventDefault();
        event.stopPropagation();

        handlers.rc(event, false);

        // Create the template
        const result = {
          result: this.document.distance != 0, // Only if template size is creater than 0
          place: async () => {
            const [doc] = await canvas.scene.createEmbeddedDocuments("MeasuredTemplate", [
              this.document.toObject(false),
            ]);
            this.document = doc;
            return doc;
          },
          delete: () => {
            return this.document.delete();
          },
        };
        _clear();
        resolve(result);
      };

      // Rotate the template by 3 degree increments (mouse-wheel)
      handlers.mw = (event) => {
        event.preventDefault(); // Prevent browser zoom
        event.stopPropagation(); // Prevent other handlers

        let delta, snap;
        if (event.ctrlKey) {
          delta = canvas.dimensions.distance * -Math.sign(event.deltaY);
          this.document.distance += delta;
          if (this.document.distance < 0) this.document.distance = 0;
        } else {
          if (pfStyle && this.document.t === "cone") {
            delta = game.canvas.grid.isHexagonal ? 60 : 90;
            snap = event.shiftKey ? delta : game.canvas.grid.isHexagonal ? 30 : 45;
          } else {
            delta = canvas.grid.type > CONST.GRID_TYPES.SQUARE ? 30 : 15;
            snap = event.shiftKey ? delta : 5;
          }
          if (this.document.t === "rect") {
            snap = Math.sqrt(Math.pow(5, 2) + Math.pow(5, 2));
            this.document.distance += snap * -Math.sign(event.deltaY);
          } else {
            this.document.direction += snap * Math.sign(event.deltaY);
          }
        }

        throttleRefresh();
      };

      // Activate listeners
      if (this.controlIcon) this.controlIcon.removeAllListeners();
      canvas.stage.on("pointermove", handlers.mm);
      canvas.stage.on("pointerdown", handlers.lc);
      canvas.app.view.addEventListener("contextmenu", handlers.rc);
      canvas.app.view.addEventListener("wheel", handlers.mw);
      this.hitArea = new PIXI.Polygon([]);
    });
  }

  refresh() {
    if (!this.template) return;
    if (!canvas.scene) return;

    return super.refresh();
  }
}
