/**
 * Shader for Tremorsense to hide token artwork
 *
 * @see Issue #1975
 *
 * @internal
 * @hideconstructor
 */
export class MaskOutlineFilter extends foundry.canvas.rendering.filters.OutlineOverlayFilter {
  /** @inheritdoc */
  static defaultUniforms = {
    ...super.defaultUniforms,
    fillColor: [0, 0, 0],
  };

  /**
   * Fragment shader that masks the base with a black base color and then displays a ripple and outline effect on top.
   *
   * @override
   */
  static createFragmentShader() {
    return `
      varying vec2 vTextureCoord;
      varying vec2 vFilterCoord;
      uniform sampler2D uSampler;

      uniform vec2 thickness;
      uniform vec4 outlineColor;
      uniform vec4 fillColor;
      uniform vec4 filterClamp;
      uniform float alphaThreshold;
      uniform float time;
      uniform bool knockout;
      uniform bool wave;

      ${this.CONSTANTS}
      ${this.WAVE()}

      float getOutlineAlpha() {
        if ( (thickness.x == 0.0) || (thickness.y == 0.0) ) {
          return 0.0;
        }

        vec4 curColor;
        float maxAlpha = 0.0;
        vec2 displaced;
        for ( float angle = 0.0; angle <= TWOPI; angle += ${this.#quality.toFixed(7)} ) {
            displaced.x = vTextureCoord.x + thickness.x * cos(angle);
            displaced.y = vTextureCoord.y + thickness.y * sin(angle);
            curColor = texture2D(uSampler, clamp(displaced, filterClamp.xy, filterClamp.zw));
            curColor.a = clamp((curColor.a - 0.6) * 2.5, 0.0, 1.0);
            maxAlpha = max(maxAlpha, curColor.a);
        }
        return maxAlpha;
      }

      void main(void) {
        float dist = distance(vFilterCoord, vec2(0.5)) * 2.0;
        vec4 ownColor = texture2D(uSampler, vTextureCoord);

        float w = wave ? 1.0 : 0.0;
        vec4 wColor = outlineColor *
                          wcos(0.0, 1.0, dist * 75.0,
                              -time * 0.01 + 3.0 * dot(vec4(1.0), ownColor)) *
                          0.66 * (1.0 - dist) * w;

        float texAlpha = smoothstep(alphaThreshold, 1.0, ownColor.a);
        float oAlpha = getOutlineAlpha() * (1.0 - texAlpha);

        float fillMask = texAlpha * (1.0 - step(0.01, oAlpha));
        vec3 blendedColor = mix(ownColor.rgb, fillColor.rgb, fillMask);
        vec4 baseMask = vec4(blendedColor, texAlpha);

        vec4 texColor = mix(baseMask, baseMask + wColor, w * wColor.a) * texAlpha;

        vec4 oColor = vec4(vec3(outlineColor) * oAlpha, oAlpha);
        gl_FragColor = texColor + oColor;
      }
    `;
  }

  /**
   * Quality of the outline according to performance mode.
   *
   * @returns {number} The angle step in radians for the outline calculation.
   */
  static get #quality() {
    switch (canvas.performance.mode) {
      case CONST.CANVAS_PERFORMANCE_MODES.LOW:
        return (Math.PI * 2) / 10;
      case CONST.CANVAS_PERFORMANCE_MODES.MED:
        return (Math.PI * 2) / 20;
      default:
        return (Math.PI * 2) / 30;
    }
  }
}
