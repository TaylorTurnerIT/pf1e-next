import { describe, expect, it } from "vitest";
import {
  decodePng,
  diffPngBuffers,
  encodePngRgba,
// @ts-expect-error -- tools/foundry-harness/png-diff.mjs is an untyped Node ESM utility.
} from "../../tools/foundry-harness/png-diff.mjs";

function makeSolidRgba(width: number, height: number, r: number, g: number, b: number, a = 255): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    const pos = i * 4;
    data[pos] = r;
    data[pos + 1] = g;
    data[pos + 2] = b;
    data[pos + 3] = a;
  }
  return data;
}

describe("png-diff (zero-dependency PNG decoder + YIQ perceptual pixelmatch)", () => {
  it("reports exact 0% diff on identical PNG buffers", () => {
    const width = 8;
    const height = 6;
    const data = makeSolidRgba(width, height, 32, 64, 128, 255);
    const pngA = encodePngRgba({ width, height, data });
    const pngB = encodePngRgba({ width, height, data: new Uint8Array(data) });

    const res = diffPngBuffers(pngA, pngB, { threshold: 0.1, maxDiffPct: 0 });
    expect(res.width).toBe(width);
    expect(res.height).toBe(height);
    expect(res.totalPixels).toBe(48);
    expect(res.diffPixels).toBe(0);
    expect(res.diffPct).toBe(0);
    expect(res.passed).toBe(true);
  });

  it("detects an exact 1-pixel change and fails when maxDiffPct is 0", () => {
    const width = 10;
    const height = 10;
    const dataA = makeSolidRgba(width, height, 20, 24, 32, 255);
    const dataB = new Uint8Array(dataA);
    // Flip pixel (4, 5) to bright red
    const pos = (5 * width + 4) * 4;
    dataB[pos] = 240;
    dataB[pos + 1] = 20;
    dataB[pos + 2] = 20;

    const pngA = encodePngRgba({ width, height, data: dataA });
    const pngB = encodePngRgba({ width, height, data: dataB });

    const res = diffPngBuffers(pngA, pngB, { threshold: 0.1, maxDiffPct: 0, createDiffMask: true });
    expect(res.totalPixels).toBe(100);
    expect(res.diffPixels).toBe(1);
    expect(res.diffPct).toBe(1);
    expect(res.passed).toBe(false);
    expect(res.diffMask).not.toBeNull();

    // Changed pixel must be highlighted pure red in diff mask
    const mask = res.diffMask!;
    expect([mask[pos], mask[pos + 1], mask[pos + 2], mask[pos + 3]]).toEqual([255, 0, 0, 255]);

    // Diff mask must re-encode and decode cleanly to identical dimensions
    const maskPng = encodePngRgba({ width, height, data: mask });
    const decodedMask = decodePng(maskPng);
    expect(decodedMask.width).toBe(width);
    expect(decodedMask.height).toBe(height);
  });

  it("throws an explicit error on image dimension mismatch", () => {
    const pngA = encodePngRgba({ width: 8, height: 8, data: makeSolidRgba(8, 8, 10, 10, 10) });
    const pngB = encodePngRgba({ width: 9, height: 8, data: makeSolidRgba(9, 8, 10, 10, 10) });

    expect(() => diffPngBuffers(pngA, pngB)).toThrow(/dimensions mismatch.*8x8.*9x8/i);
  });

  it("respects YIQ perceptual threshold and maxDiffPct budget", () => {
    const width = 10;
    const height = 10;
    const dataA = makeSolidRgba(width, height, 100, 100, 100, 255);
    const dataB = new Uint8Array(dataA);
    // Subtle +3 channel shift on one pixel
    dataB[0] = 103;
    dataB[1] = 103;
    dataB[2] = 103;

    const pngA = encodePngRgba({ width, height, data: dataA });
    const pngB = encodePngRgba({ width, height, data: dataB });

    const strictRes = diffPngBuffers(pngA, pngB, { threshold: 0, maxDiffPct: 0 });
    expect(strictRes.diffPixels).toBe(1);
    expect(strictRes.passed).toBe(false);

    const tolerantRes = diffPngBuffers(pngA, pngB, { threshold: 0.1, maxDiffPct: 0 });
    expect(tolerantRes.diffPixels).toBe(0);
    expect(tolerantRes.passed).toBe(true);

    // Large difference passes only when maxDiffPct allows it
    const dataC = new Uint8Array(dataA);
    dataC[0] = 255;
    dataC[1] = 0;
    dataC[2] = 0;
    const pngC = encodePngRgba({ width, height, data: dataC });
    expect(diffPngBuffers(pngA, pngC, { threshold: 0.1, maxDiffPct: 0.5 }).passed).toBe(false);
    expect(diffPngBuffers(pngA, pngC, { threshold: 0.1, maxDiffPct: 1 }).passed).toBe(true);
  });

  it("handles alpha compositing over white and rejects corrupt PNG headers", () => {
    const white = encodePngRgba({ width: 2, height: 2, data: makeSolidRgba(2, 2, 255, 255, 255, 255) });
    const transparentBlack = encodePngRgba({ width: 2, height: 2, data: makeSolidRgba(2, 2, 0, 0, 0, 0) });
    expect(diffPngBuffers(white, transparentBlack, { threshold: 0, maxDiffPct: 0 }).diffPixels).toBe(0);

    const opaqueRed = encodePngRgba({ width: 2, height: 2, data: makeSolidRgba(2, 2, 255, 0, 0, 255) });
    expect(diffPngBuffers(transparentBlack, opaqueRed, { threshold: 0.1, maxDiffPct: 0 }).diffPixels).toBe(4);

    expect(() => decodePng(Buffer.from("not a png"))).toThrow(/invalid png/i);
  });
});
