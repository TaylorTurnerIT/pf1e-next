/**
 * Zero-dependency PNG decoder/encoder and YIQ NTSC perceptual pixel-diff utility.
 *
 * Implements RFC 2083 PNG chunk parsing, zlib IDAT inflation, all five PNG
 * scanline unfilter modes (None, Sub, Up, Average, Paeth), and the exact YIQ
 * perceptual color-delta metric matching Mapbox `pixelmatch` (with optional
 * anti-aliasing detection and RGBA diff mask generation).
 */

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      if (c & 1) c = 0xedb8_8320 ^ (c >>> 1);
      else c >>>= 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

/**
 * Compute standard PNG CRC-32 checksum over a byte buffer.
 *
 * @param {Uint8Array} buf
 * @returns {number}
 */
function crc32(buf) {
  let c = 0xffff_ffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffff_ffff) >>> 0;
}

/**
 * Predict byte value using the PNG Paeth filter (RFC 2083 Section 6.6).
 *
 * @param {number} a - Left pixel byte
 * @param {number} b - Above pixel byte
 * @param {number} c - Upper-left pixel byte
 * @returns {number}
 */
function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/**
 * Extract a sample of size `bitDepth` bits (1, 2, 4, or 8) from a scanline.
 *
 * @param {Uint8Array} row
 * @param {number} index
 * @param {number} bitDepth
 * @returns {number}
 */
function readSample(row, index, bitDepth) {
  if (bitDepth === 8) return row[index];
  const samplesPerByte = 8 / bitDepth;
  const byteIndex = Math.floor(index / samplesPerByte);
  const offsetInByte = index % samplesPerByte;
  const shift = 8 - bitDepth * (offsetInByte + 1);
  const mask = (1 << bitDepth) - 1;
  return (row[byteIndex] >>> shift) & mask;
}

/**
 * Scale an integer sample of `bitDepth` bits to the 0..255 byte range.
 *
 * @param {number} sample
 * @param {number} bitDepth
 * @returns {number}
 */
function scaleSampleToByte(sample, bitDepth) {
  if (bitDepth === 8) return sample;
  const maxVal = (1 << bitDepth) - 1;
  return Math.round((sample * 255) / maxVal);
}

/**
 * Decode a PNG buffer into a normalized 8-bit RGBA image `{ width, height, data }`.
 * Supports non-interlaced grayscale (0), RGB (2), indexed/palette (3),
 * grayscale+alpha (4), and RGBA (6) PNGs at 8-bit (plus 1/2/4-bit grayscale/indexed).
 *
 * @param {Buffer | Uint8Array} input
 * @returns {{ width: number, height: number, data: Uint8Array }}
 */
export function decodePng(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  if (buf.length < 33 || !buf.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error("Invalid PNG: missing or corrupt signature.");
  }

  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let compressionMethod = 0;
  let filterMethod = 0;
  let interlaceMethod = 0;
  let sawIhdr = false;
  let sawIend = false;
  /** @type {Buffer | null} */
  let palette = null;
  /** @type {Buffer | null} */
  let trns = null;
  /** @type {Buffer[]} */
  const idatChunks = [];

  while (offset + 8 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString("ascii");
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    const crcEnd = dataEnd + 4;
    if (crcEnd > buf.length) {
      throw new Error(`Invalid PNG: truncated ${type} chunk.`);
    }

    const chunkData = buf.subarray(dataStart, dataEnd);
    switch (type) {
      case "IHDR":
        if (length !== 13) throw new Error(`Invalid PNG: unexpected IHDR length ${length}.`);
        width = chunkData.readUInt32BE(0);
        height = chunkData.readUInt32BE(4);
        bitDepth = chunkData[8];
        colorType = chunkData[9];
        compressionMethod = chunkData[10];
        filterMethod = chunkData[11];
        interlaceMethod = chunkData[12];
        sawIhdr = true;
        break;
      case "PLTE":
        palette = Buffer.from(chunkData);
        break;
      case "tRNS":
        trns = Buffer.from(chunkData);
        break;
      case "IDAT":
        idatChunks.push(chunkData);
        break;
      case "IEND":
        sawIend = true;
        break;
      default:
        break;
    }

    offset = crcEnd;
    if (sawIend) break;
  }

  if (!sawIhdr) throw new Error("Invalid PNG: missing IHDR chunk.");
  if (!sawIend) throw new Error("Invalid PNG: missing IEND chunk.");
  if (width <= 0 || height <= 0) throw new Error(`Invalid PNG dimensions: ${width}x${height}.`);
  if (compressionMethod !== 0) throw new Error(`Unsupported PNG compression method: ${compressionMethod}.`);
  if (filterMethod !== 0) throw new Error(`Unsupported PNG filter method: ${filterMethod}.`);
  if (interlaceMethod !== 0) throw new Error(`Unsupported interlaced PNG (interlaceMethod=${interlaceMethod}).`);

  let channels;
  switch (colorType) {
    case 0:
      channels = 1;
      break;
    case 2:
      channels = 3;
      break;
    case 3:
      channels = 1;
      break;
    case 4:
      channels = 2;
      break;
    case 6:
      channels = 4;
      break;
    default:
      throw new Error(`Unsupported PNG color type: ${colorType}.`);
  }

  const validBitDepth = (
    bitDepth === 8
    || ((colorType === 0 || colorType === 3) && (bitDepth === 1 || bitDepth === 2 || bitDepth === 4))
    || (bitDepth === 16 && colorType !== 3)
  );
  if (!validBitDepth) {
    throw new Error(`Unsupported PNG bitDepth=${bitDepth} for colorType=${colorType}.`);
  }

  if (colorType === 3 && (!palette || palette.length % 3 !== 0)) {
    throw new Error("Invalid indexed PNG: missing or malformed PLTE chunk.");
  }

  const inflated = zlib.inflateSync(Buffer.concat(idatChunks));
  const bytesPerPixelFilter = Math.max(1, Math.ceil((channels * bitDepth) / 8));
  const scanlineBytes = Math.ceil((width * channels * bitDepth) / 8);
  const expectedBytes = height * (scanlineBytes + 1);
  if (inflated.length < expectedBytes) {
    throw new Error(`Corrupt PNG IDAT stream: expected ${expectedBytes} bytes, got ${inflated.length}.`);
  }

  const decoded = new Uint8Array(height * scanlineBytes);
  for (let y = 0; y < height; y += 1) {
    const srcRowStart = y * (scanlineBytes + 1);
    const filterType = inflated[srcRowStart];
    const dstRowStart = y * scanlineBytes;
    const prevRowStart = (y - 1) * scanlineBytes;

    for (let x = 0; x < scanlineBytes; x += 1) {
      const raw = inflated[srcRowStart + 1 + x];
      const left = x >= bytesPerPixelFilter ? decoded[dstRowStart + x - bytesPerPixelFilter] : 0;
      const up = y > 0 ? decoded[prevRowStart + x] : 0;
      const upLeft = y > 0 && x >= bytesPerPixelFilter ? decoded[prevRowStart + x - bytesPerPixelFilter] : 0;

      let recon;
      switch (filterType) {
        case 0:
          recon = raw;
          break;
        case 1:
          recon = (raw + left) & 0xff;
          break;
        case 2:
          recon = (raw + up) & 0xff;
          break;
        case 3:
          recon = (raw + Math.floor((left + up) / 2)) & 0xff;
          break;
        case 4:
          recon = (raw + paethPredictor(left, up, upLeft)) & 0xff;
          break;
        default:
          throw new Error(`Unsupported PNG scanline filter type ${filterType} at row ${y}.`);
      }
      decoded[dstRowStart + x] = recon;
    }
  }

  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * scanlineBytes;
    const row = decoded.subarray(rowStart, rowStart + scanlineBytes);
    for (let x = 0; x < width; x += 1) {
      const dst = (y * width + x) * 4;
      if (colorType === 6 && bitDepth === 8) {
        const src = x * 4;
        rgba[dst] = row[src];
        rgba[dst + 1] = row[src + 1];
        rgba[dst + 2] = row[src + 2];
        rgba[dst + 3] = row[src + 3];
      }
      else if (colorType === 2 && bitDepth === 8) {
        const src = x * 3;
        rgba[dst] = row[src];
        rgba[dst + 1] = row[src + 1];
        rgba[dst + 2] = row[src + 2];
        rgba[dst + 3] = 255;
      }
      else if (colorType === 4 && bitDepth === 8) {
        const src = x * 2;
        const gray = row[src];
        rgba[dst] = gray;
        rgba[dst + 1] = gray;
        rgba[dst + 2] = gray;
        rgba[dst + 3] = row[src + 1];
      }
      else if (colorType === 0 && bitDepth <= 8) {
        const gray = scaleSampleToByte(readSample(row, x, bitDepth), bitDepth);
        let alpha = 255;
        if (trns && trns.length >= 2) {
          const transVal = trns.readUInt16BE(0);
          if (readSample(row, x, bitDepth) === transVal) alpha = 0;
        }
        rgba[dst] = gray;
        rgba[dst + 1] = gray;
        rgba[dst + 2] = gray;
        rgba[dst + 3] = alpha;
      }
      else if (colorType === 3) {
        const idx = readSample(row, x, bitDepth);
        const palOff = idx * 3;
        rgba[dst] = palette[palOff] ?? 0;
        rgba[dst + 1] = palette[palOff + 1] ?? 0;
        rgba[dst + 2] = palette[palOff + 2] ?? 0;
        rgba[dst + 3] = trns && idx < trns.length ? trns[idx] : 255;
      }
      else if (bitDepth === 16) {
        // Take high byte of each 16-bit channel for 8-bit perceptual comparison
        const src = x * channels * 2;
        switch (colorType) {
          case 0: {
            const g = row[src];
            rgba[dst] = g;
            rgba[dst + 1] = g;
            rgba[dst + 2] = g;
            rgba[dst + 3] = 255;
            break;
          }
          case 2:
            rgba[dst] = row[src];
            rgba[dst + 1] = row[src + 2];
            rgba[dst + 2] = row[src + 4];
            rgba[dst + 3] = 255;
            break;
          case 4: {
            const g = row[src];
            rgba[dst] = g;
            rgba[dst + 1] = g;
            rgba[dst + 2] = g;
            rgba[dst + 3] = row[src + 2];
            break;
          }
          default:
            rgba[dst] = row[src];
            rgba[dst + 1] = row[src + 2];
            rgba[dst + 2] = row[src + 4];
            rgba[dst + 3] = row[src + 6];
            break;
        }
      }
    }
  }

  return { width, height, data: rgba };
}

/**
 * Wrap a PNG chunk type and payload with length and CRC-32.
 *
 * @param {string} type
 * @param {Buffer} data
 * @returns {Buffer}
 */
function buildChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

/**
 * Encode an 8-bit RGBA image `{ width, height, data }` as a valid PNG buffer.
 *
 * @param {{ width: number, height: number, data: Uint8Array | Buffer }} image
 * @returns {Buffer}
 */
export function encodePngRgba({ width, height, data }) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new Error(`Invalid PNG encode dimensions: ${width}x${height}.`);
  }
  const expectedLen = width * height * 4;
  if (!data || data.length !== expectedLen) {
    throw new Error(`Invalid RGBA buffer length: expected ${expectedLen}, got ${data?.length ?? 0}.`);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const stride = width * 4;
  const raw = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y += 1) {
    const rowOut = y * (stride + 1);
    raw[rowOut] = 0; // filter type None
    const rowIn = y * stride;
    for (let i = 0; i < stride; i += 1) {
      raw[rowOut + 1 + i] = data[rowIn + i];
    }
  }

  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    PNG_SIGNATURE,
    buildChunk("IHDR", ihdr),
    buildChunk("IDAT", idat),
    buildChunk("IEND", Buffer.alloc(0)),
  ]);
}

/* -------------------------------------------------------------------------- */
/*  Exact YIQ NTSC Perceptual Color Difference (matching Mapbox `pixelmatch`) */
/* -------------------------------------------------------------------------- */

function rgb2y(r, g, b) {
  return r * 0.29889531 + g * 0.58662247 + b * 0.11448223;
}

function rgb2i(r, g, b) {
  return r * 0.59597799 - g * 0.2741761 - b * 0.32180189;
}

function rgb2q(r, g, b) {
  return r * 0.21147017 - g * 0.52261711 + b * 0.31114694;
}

function blendOverWhite(c, alphaNorm) {
  return 255 + (c - 255) * alphaNorm;
}

/**
 * Compute squared perceptual YIQ color delta between two RGBA pixels at `pos`.
 *
 * @param {Uint8Array} img1
 * @param {Uint8Array} img2
 * @param {number} pos
 * @param {boolean} yOnly
 * @returns {number}
 */
function colorDelta(img1, img2, pos, yOnly = false) {
  let r1 = img1[pos];
  let g1 = img1[pos + 1];
  let b1 = img1[pos + 2];
  let a1 = img1[pos + 3];

  let r2 = img2[pos];
  let g2 = img2[pos + 1];
  let b2 = img2[pos + 2];
  let a2 = img2[pos + 3];

  if (a1 === a2 && r1 === r2 && g1 === g2 && b1 === b2) return 0;

  if (a1 < 255) {
    a1 /= 255;
    r1 = blendOverWhite(r1, a1);
    g1 = blendOverWhite(g1, a1);
    b1 = blendOverWhite(b1, a1);
  }
  if (a2 < 255) {
    a2 /= 255;
    r2 = blendOverWhite(r2, a2);
    g2 = blendOverWhite(g2, a2);
    b2 = blendOverWhite(b2, a2);
  }

  const y1 = rgb2y(r1, g1, b1);
  const y2 = rgb2y(r2, g2, b2);
  const y = y1 - y2;
  if (yOnly) return y;

  const i = rgb2i(r1, g1, b1) - rgb2i(r2, g2, b2);
  const q = rgb2q(r1, g1, b1) - rgb2q(r2, g2, b2);
  return 0.5053 * y * y + 0.299 * i * i + 0.1957 * q * q;
}

/**
 * Determine if pixel `(x1, y1)` in `img` has >= 3 adjacent pixels with identical RGBA.
 *
 * @param {Uint8Array} img
 * @param {number} x1
 * @param {number} y1
 * @param {number} width
 * @param {number} height
 * @returns {boolean}
 */
function hasManySiblings(img, x1, y1, width, height) {
  const x0 = Math.max(x1 - 1, 0);
  const y0 = Math.max(y1 - 1, 0);
  const x2 = Math.min(x1 + 1, width - 1);
  const y2 = Math.min(y1 + 1, height - 1);
  const pos = (y1 * width + x1) * 4;
  let zeroes = x1 === x0 || x1 === x2 || y1 === y0 || y1 === y2 ? 1 : 0;

  for (let x = x0; x <= x2; x += 1) {
    for (let y = y0; y <= y2; y += 1) {
      if (x === x1 && y === y1) continue;
      const pos2 = (y * width + x) * 4;
      if (
        img[pos] === img[pos2]
        && img[pos + 1] === img[pos2 + 1]
        && img[pos + 2] === img[pos2 + 2]
        && img[pos + 3] === img[pos2 + 3]
      ) {
        zeroes += 1;
      }
      if (zeroes > 2) return true;
    }
  }
  return false;
}

/**
 * Check if pixel `(x1, y1)` is likely an anti-aliased edge pixel (V. Vysniauskas 2009).
 *
 * @param {Uint8Array} img
 * @param {number} x1
 * @param {number} y1
 * @param {number} width
 * @param {number} height
 * @param {Uint8Array} img2
 * @returns {boolean}
 */
function isAntialiased(img, x1, y1, width, height, img2) {
  const x0 = Math.max(x1 - 1, 0);
  const y0 = Math.max(y1 - 1, 0);
  const x2 = Math.min(x1 + 1, width - 1);
  const y2 = Math.min(y1 + 1, height - 1);
  const pos = (y1 * width + x1) * 4;
  let zeroes = x1 === x0 || x1 === x2 || y1 === y0 || y1 === y2 ? 1 : 0;
  let min = 0;
  let max = 0;
  let minX = 0;
  let minY = 0;
  let maxX = 0;
  let maxY = 0;

  for (let x = x0; x <= x2; x += 1) {
    for (let y = y0; y <= y2; y += 1) {
      if (x === x1 && y === y1) continue;
      // Compare pixel (x1, y1) against neighbor (x, y)
      const neighborPos = (y * width + x) * 4;
      const r1 = img[pos];
      const g1 = img[pos + 1];
      const b1 = img[pos + 2];
      const r2 = img[neighborPos];
      const g2 = img[neighborPos + 1];
      const b2 = img[neighborPos + 2];
      const lumaDiff = rgb2y(r1, g1, b1) - rgb2y(r2, g2, b2);

      if (lumaDiff === 0) {
        zeroes += 1;
        if (zeroes > 2) return false;
      }
      else if (lumaDiff < min) {
        min = lumaDiff;
        minX = x;
        minY = y;
      }
      else if (lumaDiff > max) {
        max = lumaDiff;
        maxX = x;
        maxY = y;
      }
    }
  }

  if (min === 0 || max === 0) return false;
  return (
    (hasManySiblings(img, minX, minY, width, height) && hasManySiblings(img2, minX, minY, width, height))
    || (hasManySiblings(img, maxX, maxY, width, height) && hasManySiblings(img2, maxX, maxY, width, height))
  );
}

/**
 * Compare two decoded RGBA images using YIQ perceptual pixel-diff.
 *
 * @param {{ width: number, height: number, data: Uint8Array }} imgA
 * @param {{ width: number, height: number, data: Uint8Array }} imgB
 * @param {object} [options]
 * @param {number} [options.threshold=0.1] - Matching sensitivity (0 = exact, 1 = loose)
 * @param {number} [options.maxDiffPct=0] - Maximum allowed differing pixel percentage (0..100)
 * @param {boolean} [options.includeAA=true] - Count anti-aliased pixels as diffs when true
 * @param {boolean} [options.createDiffMask=false] - Populate `diffMask` RGBA buffer
 * @returns {{
 *   width: number,
 *   height: number,
 *   totalPixels: number,
 *   diffPixels: number,
 *   aaPixels: number,
 *   diffPct: number,
 *   threshold: number,
 *   maxDelta: number,
 *   maxDiffPct: number,
 *   passed: boolean,
 *   diffMask: Uint8Array | null,
 * }}
 */
export function diffRgba(imgA, imgB, {
  threshold = 0.1,
  maxDiffPct = 0,
  includeAA = true,
  createDiffMask = false,
} = {}) {
  if (imgA.width !== imgB.width || imgA.height !== imgB.height) {
    throw new Error(
      `Image dimensions mismatch: expected ${imgA.width}x${imgA.height}, got ${imgB.width}x${imgB.height}.`,
    );
  }
  const { width, height } = imgA;
  const totalPixels = width * height;
  const maxDelta = 35215 * threshold * threshold;
  const diffMask = createDiffMask ? new Uint8Array(totalPixels * 4) : null;

  let diffPixels = 0;
  let aaPixels = 0;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const pos = (y * width + x) * 4;
      const delta = colorDelta(imgA.data, imgB.data, pos, false);

      if (delta > maxDelta) {
        if (!includeAA && (isAntialiased(imgA.data, x, y, width, height, imgB.data) || isAntialiased(imgB.data, x, y, width, height, imgA.data))) {
          aaPixels += 1;
          if (diffMask) {
            diffMask[pos] = 255;
            diffMask[pos + 1] = 255;
            diffMask[pos + 2] = 0;
            diffMask[pos + 3] = 255;
          }
        }
        else {
          diffPixels += 1;
          if (diffMask) {
            diffMask[pos] = 255;
            diffMask[pos + 1] = 0;
            diffMask[pos + 2] = 0;
            diffMask[pos + 3] = 255;
          }
        }
      }
      else if (diffMask) {
        const luma = rgb2y(imgA.data[pos], imgA.data[pos + 1], imgA.data[pos + 2]);
        const alpha = imgA.data[pos + 3] / 255;
        const faded = Math.round(blendOverWhite(luma, 0.1 * alpha));
        diffMask[pos] = faded;
        diffMask[pos + 1] = faded;
        diffMask[pos + 2] = faded;
        diffMask[pos + 3] = 255;
      }
    }
  }

  const diffPct = totalPixels > 0 ? Number(((diffPixels / totalPixels) * 100).toFixed(6)) : 0;
  const passed = diffPct <= maxDiffPct;

  return {
    width,
    height,
    totalPixels,
    diffPixels,
    aaPixels,
    diffPct,
    threshold,
    maxDelta,
    maxDiffPct,
    passed,
    diffMask,
  };
}

/**
 * Decode and perceptually compare two PNG buffers.
 *
 * @param {Buffer | Uint8Array} bufA
 * @param {Buffer | Uint8Array} bufB
 * @param {object} [options]
 * @returns {ReturnType<typeof diffRgba>}
 */
export function diffPngBuffers(bufA, bufB, options = {}) {
  const imgA = decodePng(bufA);
  const imgB = decodePng(bufB);
  return diffRgba(imgA, imgB, options);
}

/**
 * Compare two PNG files on disk and optionally write an RGBA diff mask PNG when pixels differ.
 *
 * @param {string} baselinePath
 * @param {string} actualPath
 * @param {object} [options]
 * @param {number} [options.threshold=0.1]
 * @param {number} [options.maxDiffPct=0]
 * @param {boolean} [options.includeAA=true]
 * @param {string | null} [options.diffOutputPath=null]
 * @returns {ReturnType<typeof diffRgba> & { diffOutputPath: string | null }}
 */
export function diffPngFiles(baselinePath, actualPath, {
  threshold = 0.1,
  maxDiffPct = 0,
  includeAA = true,
  diffOutputPath = null,
} = {}) {
  const bufA = fs.readFileSync(baselinePath);
  const bufB = fs.readFileSync(actualPath);
  const result = diffPngBuffers(bufA, bufB, {
    threshold,
    maxDiffPct,
    includeAA,
    createDiffMask: Boolean(diffOutputPath),
  });

  let writtenDiffPath = null;
  if (diffOutputPath && result.diffMask && result.diffPixels > 0) {
    fs.mkdirSync(path.dirname(diffOutputPath), { recursive: true });
    fs.writeFileSync(
      diffOutputPath,
      encodePngRgba({ width: result.width, height: result.height, data: result.diffMask }),
    );
    writtenDiffPath = diffOutputPath;
  }

  return {
    ...result,
    diffOutputPath: writtenDiffPath,
  };
}
