export class RegionDocumentPF extends foundry.documents.RegionDocument {
  /**
   * Determine tokens residing within the template bounds, based on either grid highlight logic or token center.
   *
   * @public
   * @returns {Set<pf1.canvas.TokenPF>} Tokens sufficiently within the region.
   */
  getTokensWithin() {
    /** @type {Set<pf1.canvas.TokenPF>} */
    const tokens = new Set();

    /** @type {pf1.canvas.TokenPF[]} */
    const relevantTokens = canvas.tokens.placeables
      .filter((t) => this.levels.size ? this.levels.has(t.document.level) : true);

    for (const shape of this.shapes) {
      // TODO: Test against vision points and ensure ~third of them are inside the template instead.
      for (const t of relevantTokens) {
        if (shape.testPoint(t.center)) {
          tokens.add(t);
        }
        else if (t.document.isLarge) {
          const cells = t.getOccupiedCells({ center: true });
          if (cells.some((c) => shape.testPoint(c)))
            tokens.add(t);
        }
      }
    }

    return tokens;
  }
}
