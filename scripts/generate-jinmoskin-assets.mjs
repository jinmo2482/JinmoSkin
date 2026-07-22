import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const GENERATOR_VERSION = "1";
const GENERATION_DATE = "2026-07-22";
const REPOSITORY_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const EXPECTED_ENCODER_VERSIONS = Object.freeze({
  sharp: "0.35.3",
  vips: "8.18.3",
  webp: "1.6.0",
});
const WEBP_OPTIONS = Object.freeze({
  lossless: true,
  effort: 6,
  alphaQuality: 100,
});

const OUTPUT_PATHS = Object.freeze({
  markSvg: "assets/branding/jinmoskin-mark.svg",
  markWebp: "assets/branding/jinmoskin-mark.webp",
  brandProvenance: "assets/branding/PROVENANCE.md",
  background: "themes/builtin/jinmo-midnight/assets/background.webp",
  preview: "themes/builtin/jinmo-midnight/preview.webp",
  themeProvenance: "themes/builtin/jinmo-midnight/PROVENANCE.md",
});

const MARK_SIZE = 1024;
const BACKGROUND_SIZE = Object.freeze({ width: 2400, height: 1350 });
const PREVIEW_SIZE = Object.freeze({ width: 1200, height: 675 });

const MARK_CONTOURS = Object.freeze([
  Object.freeze({
    color: "#52e6d8",
    width: 78,
    svgPath: "M230 220H740V470C740 660 640 790 450 790H250",
    points: contourPoints({
      start: [230, 220],
      lines: [[740, 220], [740, 470]],
      curve: [[740, 660], [640, 790], [450, 790]],
      end: [250, 790],
    }),
  }),
  Object.freeze({
    color: "#779bff",
    width: 62,
    svgPath: "M310 340H620V475C620 570 570 650 470 650H330",
    points: contourPoints({
      start: [310, 340],
      lines: [[620, 340], [620, 475]],
      curve: [[620, 570], [570, 650], [470, 650]],
      end: [330, 650],
    }),
  }),
  Object.freeze({
    color: "#b48cff",
    width: 46,
    svgPath: "M390 455H510V485C510 515 495 535 465 535H410",
    points: contourPoints({
      start: [390, 455],
      lines: [[510, 455], [510, 485]],
      curve: [[510, 515], [495, 535], [465, 535]],
      end: [410, 535],
    }),
  }),
]);

function parseArguments(args) {
  let outputRoot = REPOSITORY_ROOT;
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === "--output-root") {
      const value = args[index + 1];
      if (!value || value.startsWith("--")) {
        throw new Error("--output-root requires a directory path");
      }
      outputRoot = resolve(value);
      index += 1;
      continue;
    }
    if (argument?.startsWith("--output-root=")) {
      const value = argument.slice("--output-root=".length);
      if (!value) throw new Error("--output-root requires a directory path");
      outputRoot = resolve(value);
      continue;
    }
    if (argument === "--help") {
      process.stdout.write(
        "Usage: node scripts/generate-jinmoskin-assets.mjs [--output-root <directory>]\n",
      );
      return null;
    }
    throw new Error(`Unknown argument: ${argument}`);
  }
  return { outputRoot };
}

function contourPoints({ start, lines, curve, end }) {
  const points = [{ x: start[0], y: start[1] }];
  for (const [x, y] of lines) points.push({ x, y });
  const curveStart = points.at(-1);
  if (!curveStart) throw new Error("Contour curve has no starting point");
  const [controlOne, controlTwo, curveEnd] = curve;
  for (let step = 1; step <= 96; step += 1) {
    const t = step / 96;
    const inverse = 1 - t;
    points.push({
      x: Math.round(
        inverse ** 3 * curveStart.x +
        3 * inverse ** 2 * t * controlOne[0] +
        3 * inverse * t ** 2 * controlTwo[0] +
        t ** 3 * curveEnd[0],
      ),
      y: Math.round(
        inverse ** 3 * curveStart.y +
        3 * inverse ** 2 * t * controlOne[1] +
        3 * inverse * t ** 2 * controlTwo[1] +
        t ** 3 * curveEnd[1],
      ),
    });
  }
  points.push({ x: end[0], y: end[1] });
  return Object.freeze(points.map(Object.freeze));
}

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function parseHexColor(value, alpha = 255) {
  if (!/^#[0-9a-f]{6}$/i.test(value)) throw new Error(`Invalid color: ${value}`);
  return Object.freeze({
    red: Number.parseInt(value.slice(1, 3), 16),
    green: Number.parseInt(value.slice(3, 5), 16),
    blue: Number.parseInt(value.slice(5, 7), 16),
    alpha,
  });
}

function createCanvas(width, height, opaque = false) {
  const pixels = new Uint8Array(width * height * 4);
  if (opaque) {
    for (let index = 3; index < pixels.length; index += 4) pixels[index] = 255;
  }
  return { width, height, pixels };
}

function blendPixel(canvas, x, y, color, opacity = 255) {
  const pixelX = Math.round(x);
  const pixelY = Math.round(y);
  if (pixelX < 0 || pixelY < 0 || pixelX >= canvas.width || pixelY >= canvas.height) return;
  const sourceAlpha = Math.max(0, Math.min(255, Math.round(color.alpha * opacity / 255)));
  if (sourceAlpha === 0) return;
  const index = (pixelY * canvas.width + pixelX) * 4;
  const destinationAlpha = canvas.pixels[index + 3];
  const outputAlpha = sourceAlpha + Math.round(destinationAlpha * (255 - sourceAlpha) / 255);
  if (outputAlpha === 0) return;
  for (let channel = 0; channel < 3; channel += 1) {
    const source = channel === 0 ? color.red : channel === 1 ? color.green : color.blue;
    const destination = canvas.pixels[index + channel];
    const premultiplied = source * sourceAlpha +
      Math.round(destination * destinationAlpha * (255 - sourceAlpha) / 255);
    canvas.pixels[index + channel] = Math.round(premultiplied / outputAlpha);
  }
  canvas.pixels[index + 3] = outputAlpha;
}

function stampDisc(mask, bounds, centerX, centerY, radius, opacity) {
  const edge = 1.25;
  const innerRadius = Math.max(0, radius - edge);
  const outerRadius = radius + edge;
  const innerSquared = innerRadius ** 2;
  const outerSquared = outerRadius ** 2;
  const startX = Math.max(bounds.left, Math.floor(centerX - outerRadius));
  const endX = Math.min(bounds.right, Math.ceil(centerX + outerRadius));
  const startY = Math.max(bounds.top, Math.floor(centerY - outerRadius));
  const endY = Math.min(bounds.bottom, Math.ceil(centerY + outerRadius));
  for (let y = startY; y <= endY; y += 1) {
    for (let x = startX; x <= endX; x += 1) {
      const deltaX = x - centerX;
      const deltaY = y - centerY;
      const distanceSquared = deltaX ** 2 + deltaY ** 2;
      if (distanceSquared > outerSquared) continue;
      const coverage = distanceSquared <= innerSquared
        ? 1
        : (outerSquared - distanceSquared) / (outerSquared - innerSquared);
      const maskIndex = (y - bounds.top) * bounds.width + x - bounds.left;
      mask[maskIndex] = Math.max(mask[maskIndex], Math.round(opacity * coverage));
    }
  }
}

function drawStroke(canvas, points, width, color, opacity = 255) {
  const radius = width / 2;
  const margin = radius + 2;
  const bounds = {
    left: Math.max(0, Math.floor(Math.min(...points.map((point) => point.x)) - margin)),
    right: Math.min(canvas.width - 1, Math.ceil(Math.max(...points.map((point) => point.x)) + margin)),
    top: Math.max(0, Math.floor(Math.min(...points.map((point) => point.y)) - margin)),
    bottom: Math.min(canvas.height - 1, Math.ceil(Math.max(...points.map((point) => point.y)) + margin)),
  };
  bounds.width = bounds.right - bounds.left + 1;
  bounds.height = bounds.bottom - bounds.top + 1;
  if (bounds.width < 1 || bounds.height < 1) return;
  const mask = new Uint8Array(bounds.width * bounds.height);
  const spacing = Math.max(1, radius / 3);
  for (let index = 1; index < points.length; index += 1) {
    const previous = points[index - 1];
    const current = points[index];
    const deltaX = current.x - previous.x;
    const deltaY = current.y - previous.y;
    const steps = Math.max(1, Math.ceil(Math.hypot(deltaX, deltaY) / spacing));
    for (let step = 0; step <= steps; step += 1) {
      const amount = step / steps;
      stampDisc(
        mask,
        bounds,
        previous.x + deltaX * amount,
        previous.y + deltaY * amount,
        radius,
        opacity,
      );
    }
  }
  for (let y = bounds.top; y <= bounds.bottom; y += 1) {
    for (let x = bounds.left; x <= bounds.right; x += 1) {
      const maskOpacity = mask[(y - bounds.top) * bounds.width + x - bounds.left];
      if (maskOpacity > 0) blendPixel(canvas, x, y, color, maskOpacity);
    }
  }
}

function transformPoints(points, scale, offsetX, offsetY) {
  return points.map((point) => ({
    x: offsetX + point.x * scale,
    y: offsetY + point.y * scale,
  }));
}

function renderMark() {
  const canvas = createCanvas(MARK_SIZE, MARK_SIZE);
  const shadow = parseHexColor("#020611", 92);
  for (const contour of MARK_CONTOURS) {
    drawStroke(
      canvas,
      transformPoints(contour.points, 1, 0, 16),
      contour.width + 8,
      shadow,
    );
  }
  for (const contour of MARK_CONTOURS) {
    drawStroke(canvas, contour.points, contour.width, parseHexColor(contour.color));
  }
  return canvas;
}

function radialWeight(x, y, centerX, centerY, radius) {
  const deltaX = x - centerX;
  const deltaY = y - centerY;
  const normalized = (deltaX ** 2 + deltaY ** 2) / (radius ** 2);
  if (normalized >= 1) return 0;
  const weight = 1 - normalized;
  return weight * weight;
}

function renderBackground(width, height) {
  const canvas = createCanvas(width, height, true);
  for (let y = 0; y < height; y += 1) {
    const normalizedY = y / (height - 1);
    for (let x = 0; x < width; x += 1) {
      const normalizedX = x / (width - 1);
      const cyanGlow = radialWeight(normalizedX, normalizedY, 0.84, 0.24, 0.48);
      const violetGlow = radialWeight(normalizedX, normalizedY, 0.94, 0.8, 0.42);
      const horizonGlow = radialWeight(normalizedX, normalizedY, 0.62, 0.52, 0.7);
      const index = (y * width + x) * 4;
      canvas.pixels[index] = Math.min(255, Math.round(
        6 + 9 * normalizedX + 5 * normalizedY +
        16 * cyanGlow + 48 * violetGlow + 6 * horizonGlow,
      ));
      canvas.pixels[index + 1] = Math.min(255, Math.round(
        10 + 14 * normalizedX + 6 * normalizedY +
        50 * cyanGlow + 27 * violetGlow + 10 * horizonGlow,
      ));
      canvas.pixels[index + 2] = Math.min(255, Math.round(
        24 + 22 * normalizedX + 11 * normalizedY +
        58 * cyanGlow + 70 * violetGlow + 22 * horizonGlow,
      ));
    }
  }

  const scaleX = width / BACKGROUND_SIZE.width;
  const scaleY = height / BACKGROUND_SIZE.height;
  const gridColor = parseHexColor("#9eb8ff", 28);
  const gridStart = Math.round(width * 0.46);
  const gridStep = Math.max(24, Math.round(96 * scaleX));
  for (let x = gridStart; x < width; x += gridStep) {
    drawStroke(canvas, [{ x, y: 0 }, { x, y: height }], Math.max(1.5, 2 * scaleX), gridColor);
  }
  for (let y = 0; y < height; y += gridStep) {
    drawStroke(
      canvas,
      [{ x: gridStart, y }, { x: width, y }],
      Math.max(1.5, 2 * scaleY),
      gridColor,
    );
  }

  const strandColors = [
    parseHexColor("#52e6d8", 34),
    parseHexColor("#779bff", 30),
    parseHexColor("#b48cff", 26),
  ];
  for (let index = 0; index < strandColors.length; index += 1) {
    drawStroke(canvas, [
      { x: width * (0.46 + index * 0.035), y: height * 1.04 },
      { x: width * (0.98 + index * 0.02), y: height * (0.05 + index * 0.08) },
    ], Math.max(2, (7 - index) * scaleX), strandColors[index]);
  }

  const contourScale = 1.22 * scaleX;
  const contourOffsetX = 1320 * scaleX;
  const contourOffsetY = 110 * scaleY;
  for (let index = 0; index < MARK_CONTOURS.length; index += 1) {
    const contour = MARK_CONTOURS[index];
    const color = parseHexColor(contour.color, 52 - index * 8);
    drawStroke(
      canvas,
      transformPoints(contour.points, contourScale, contourOffsetX, contourOffsetY),
      contour.width * contourScale,
      color,
    );
  }
  return canvas;
}

function markSvg() {
  const shadowPaths = MARK_CONTOURS.map((contour) =>
    `    <path d="${contour.svgPath}" stroke-width="${contour.width + 8}" />`
  ).join("\n");
  const colorPaths = MARK_CONTOURS.map((contour) =>
    `  <path d="${contour.svgPath}" stroke="${contour.color}" stroke-width="${contour.width}" />`
  ).join("\n");
  return [
    "<?xml version=\"1.0\" encoding=\"UTF-8\"?>",
    `<svg xmlns="http://www.w3.org/2000/svg" width="${MARK_SIZE}" height="${MARK_SIZE}" viewBox="0 0 ${MARK_SIZE} ${MARK_SIZE}" role="img" aria-labelledby="title desc">`,
    "  <title id=\"title\">JinmoSkin layered contour mark</title>",
    "  <desc id=\"desc\">Three original nested contour strokes representing adaptable visual layers.</desc>",
    "  <g fill=\"none\" stroke=\"#020611\" stroke-opacity=\"0.36\" stroke-linecap=\"round\" stroke-linejoin=\"round\" transform=\"translate(0 16)\">",
    shadowPaths,
    "  </g>",
    "  <g fill=\"none\" stroke-linecap=\"round\" stroke-linejoin=\"round\">",
    colorPaths,
    "  </g>",
    "</svg>",
    "",
  ].join("\n");
}

function assertEncoderVersions() {
  for (const [name, expected] of Object.entries(EXPECTED_ENCODER_VERSIONS)) {
    const actual = sharp.versions[name];
    if (actual !== expected) {
      throw new Error(
        `Deterministic encoder version mismatch for ${name}: expected ${expected}, received ${actual ?? "missing"}`,
      );
    }
  }
}

async function encodeLosslessWebp(canvas) {
  return sharp(canvas.pixels, {
    raw: { width: canvas.width, height: canvas.height, channels: 4 },
  }).webp(WEBP_OPTIONS).toBuffer();
}

function assetRecord(path, bytes, canvas) {
  return Object.freeze({
    path,
    bytes: bytes.length,
    sha256: sha256(bytes),
    ...(canvas
      ? {
          width: canvas.width,
          height: canvas.height,
          rawRgbaSha256: sha256(canvas.pixels),
        }
      : {}),
  });
}

function markdownTable(records) {
  return [
    "| File | Bytes | SHA-256 | Raw RGBA SHA-256 |",
    "|---|---:|---|---|",
    ...records.map((record) =>
      `| \`${record.path}\` | ${record.bytes} | \`${record.sha256}\` | ${record.rawRgbaSha256 ? `\`${record.rawRgbaSha256}\`` : "n/a"} |`
    ),
  ].join("\n");
}

function brandProvenance(records) {
  return [
    "# JinmoSkin brand asset provenance",
    "",
    `- Generation date: ${GENERATION_DATE}`,
    `- Generator: \`scripts/generate-jinmoskin-assets.mjs\` (spec version ${GENERATOR_VERSION})`,
    `- Encoder: Sharp ${EXPECTED_ENCODER_VERSIONS.sharp}, libvips ${EXPECTED_ENCODER_VERSIONS.vips}, WebP ${EXPECTED_ENCODER_VERSIONS.webp}`,
    "- Inputs: fixed geometric coordinates and colors embedded in the generator",
    "- Network access: none",
    "- Random input: none",
    "- Fonts: none",
    "- Third-party visual material: none",
    "",
    "The layered contour mark is an original procedural placeholder for JinmoSkin. It does not use or represent an OpenAI, ChatGPT, or Codex logo, and this provenance record makes no trademark-right claim.",
    "",
    "These generated SVG and WebP files are made available under the repository's MIT License. The repository root `LICENSE` contains the applicable terms and upstream attribution that must remain with substantial copies.",
    "",
    "## Recorded outputs",
    "",
    markdownTable(records),
    "",
    "The raw RGBA hash is the encoder-independent visual target for the raster mark. The encoded hash is the expected byte identity for the pinned encoder versions above.",
    "",
  ].join("\n");
}

function themeProvenance(records) {
  return [
    "# Jinmo Midnight asset provenance",
    "",
    `- Generation date: ${GENERATION_DATE}`,
    `- Generator: \`scripts/generate-jinmoskin-assets.mjs\` (spec version ${GENERATOR_VERSION})`,
    `- Encoder: Sharp ${EXPECTED_ENCODER_VERSIONS.sharp}, libvips ${EXPECTED_ENCODER_VERSIONS.vips}, WebP ${EXPECTED_ENCODER_VERSIONS.webp}`,
    `- Background parameters: ${BACKGROUND_SIZE.width}x${BACKGROUND_SIZE.height}, fixed dark gradient, fixed grid, fixed contour geometry`,
    `- Preview parameters: ${PREVIEW_SIZE.width}x${PREVIEW_SIZE.height}, rendered from the same normalized fixed geometry`,
    "- WebP mode: lossless, effort 6, alpha quality 100",
    "- Network access: none",
    "- Random input: none",
    "- Fonts: none",
    "- Third-party visual material: none",
    "",
    "The background and preview are original procedural placeholder assets created for JinmoSkin. They contain no person, character, third-party logo, official product screenshot, or remote image.",
    "",
    "These generated WebP files are made available under the repository's MIT License. The repository root `LICENSE` contains the applicable terms and upstream attribution that must remain with substantial copies.",
    "",
    "## Recorded outputs",
    "",
    markdownTable(records),
    "",
    "The raw RGBA hashes define the deterministic visual result. The encoded hashes define byte identity for the pinned encoder versions above.",
    "",
  ].join("\n");
}

async function writeOutput(outputRoot, relativePath, bytes) {
  const destination = resolve(outputRoot, ...relativePath.split("/"));
  await mkdir(dirname(destination), { recursive: true });
  await writeFile(destination, bytes);
}

export async function generateJinmoSkinAssets(outputRoot = REPOSITORY_ROOT) {
  assertEncoderVersions();
  sharp.cache(false);
  sharp.concurrency(1);
  sharp.simd(false);

  const svgBytes = Buffer.from(markSvg(), "utf8");
  const markCanvas = renderMark();
  const backgroundCanvas = renderBackground(BACKGROUND_SIZE.width, BACKGROUND_SIZE.height);
  const previewCanvas = renderBackground(PREVIEW_SIZE.width, PREVIEW_SIZE.height);
  const [markBytes, backgroundBytes, previewBytes] = await Promise.all([
    encodeLosslessWebp(markCanvas),
    encodeLosslessWebp(backgroundCanvas),
    encodeLosslessWebp(previewCanvas),
  ]);

  const markSvgRecord = assetRecord(OUTPUT_PATHS.markSvg, svgBytes);
  const markWebpRecord = assetRecord(OUTPUT_PATHS.markWebp, markBytes, markCanvas);
  const backgroundRecord = assetRecord(OUTPUT_PATHS.background, backgroundBytes, backgroundCanvas);
  const previewRecord = assetRecord(OUTPUT_PATHS.preview, previewBytes, previewCanvas);
  const brandProvenanceBytes = Buffer.from(
    brandProvenance([markSvgRecord, markWebpRecord]),
    "utf8",
  );
  const themeProvenanceBytes = Buffer.from(
    themeProvenance([backgroundRecord, previewRecord]),
    "utf8",
  );

  const outputs = [
    [OUTPUT_PATHS.markSvg, svgBytes],
    [OUTPUT_PATHS.markWebp, markBytes],
    [OUTPUT_PATHS.brandProvenance, brandProvenanceBytes],
    [OUTPUT_PATHS.background, backgroundBytes],
    [OUTPUT_PATHS.preview, previewBytes],
    [OUTPUT_PATHS.themeProvenance, themeProvenanceBytes],
  ];
  for (const [path, bytes] of outputs) await writeOutput(outputRoot, path, bytes);

  return Object.freeze({
    generatorVersion: GENERATOR_VERSION,
    outputRoot: resolve(outputRoot),
    encoder: EXPECTED_ENCODER_VERSIONS,
    files: Object.freeze(outputs.map(([path, bytes]) => Object.freeze({
      path,
      bytes: bytes.length,
      sha256: sha256(bytes),
    }))),
    visualHashes: Object.freeze({
      [OUTPUT_PATHS.markWebp]: markWebpRecord.rawRgbaSha256,
      [OUTPUT_PATHS.background]: backgroundRecord.rawRgbaSha256,
      [OUTPUT_PATHS.preview]: previewRecord.rawRgbaSha256,
    }),
  });
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : null;
if (invokedPath === fileURLToPath(import.meta.url)) {
  const options = parseArguments(process.argv.slice(2));
  if (options) {
    generateJinmoSkinAssets(options.outputRoot)
      .then((result) => process.stdout.write(`${JSON.stringify(result, null, 2)}\n`))
      .catch((error) => {
        process.stderr.write(`${JSON.stringify({
          error: {
            code: "JINMOSKIN_ASSET_GENERATION_FAILED",
            message: error instanceof Error ? error.message : String(error),
          },
        })}\n`);
        process.exitCode = 1;
      });
  }
}
