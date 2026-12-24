import sharp from "sharp";
import {
  getGameConfig,
  getGameConfigId,
  type GameConfigId,
  type GameRoiBox,
  type GameRoiSide,
} from "@/config/games";

export interface GameRoiCropImage {
  name: string;
  label: string;
  base64: string;
  box: GameRoiBox;
  side: GameRoiSide;
}

export interface GameRoiCropsResult {
  gameSlug: GameConfigId;
  crops: GameRoiCropImage[];
  boxes: Record<string, GameRoiBox>;
  sourceWidth: number;
  sourceHeight: number;
}

function toPixelBox(
  spec: GameRoiBox,
  imageWidth: number,
  imageHeight: number
): GameRoiBox {
  const left = Math.max(0, Math.min(imageWidth - 1, Math.floor(spec.left * imageWidth)));
  const top = Math.max(0, Math.min(imageHeight - 1, Math.floor(spec.top * imageHeight)));
  const width = Math.max(
    1,
    Math.min(imageWidth - left, Math.round(spec.width * imageWidth))
  );
  const height = Math.max(
    1,
    Math.min(imageHeight - top, Math.round(spec.height * imageHeight))
  );
  return { left, top, width, height };
}

export function computeGameRoiBoxes(
  gameSlug: string | null | undefined,
  imageWidth: number,
  imageHeight: number,
  side: GameRoiSide = "front"
): Record<string, GameRoiBox> {
  const config = getGameConfig(gameSlug);
  if (!config) return {};
  const boxes: Record<string, GameRoiBox> = {};
  for (const spec of config.rois) {
    if ((spec.side ?? "front") !== side) continue;
    boxes[spec.name] = toPixelBox(spec.box, imageWidth, imageHeight);
  }
  return boxes;
}

async function extractEnhancedRoi(
  cardBuffer: Buffer,
  box: GameRoiBox,
  targetWidth: number
): Promise<string | null> {
  try {
    if (box.width < 8 || box.height < 8) return null;
    const out = await sharp(cardBuffer, { failOn: "none" })
      .extract(box)
      .resize({ width: targetWidth, withoutEnlargement: false })
      .sharpen({ sigma: 1.0 })
      .jpeg({ quality: 92, chromaSubsampling: "4:4:4" })
      .toBuffer();
    return out.toString("base64");
  } catch {
    return null;
  }
}

/**
 * Generates the game-specific ROI crops from a dewarped, upright card image.
 * Crop failures return no image for that ROI and never abort the scan.
 */
export async function cropGameRois(
  cardBuffer: Buffer,
  gameSlug: string | null | undefined,
  side: GameRoiSide = "front"
): Promise<GameRoiCropsResult | null> {
  const config = getGameConfig(gameSlug);
  if (!config) return null;

  try {
    const meta = await sharp(cardBuffer, { failOn: "none" }).metadata();
    const sourceWidth = meta.width ?? 0;
    const sourceHeight = meta.height ?? 0;
    if (sourceWidth < 16 || sourceHeight < 16) return null;

    const boxes = computeGameRoiBoxes(config.id, sourceWidth, sourceHeight, side);
    const specs = config.rois.filter((spec) => (spec.side ?? "front") === side);
    const results = await Promise.all(
      specs.map(async (spec) => {
        const box = boxes[spec.name];
        if (!box) return null;
        const base64 = await extractEnhancedRoi(
          cardBuffer,
          box,
          spec.targetWidth ?? 900
        );
        if (!base64) return null;
        return {
          name: spec.name,
          label: spec.label,
          base64,
          box,
          side,
        } satisfies GameRoiCropImage;
      })
    );

    return {
      gameSlug: config.id,
      crops: results.filter((crop): crop is GameRoiCropImage => crop !== null),
      boxes,
      sourceWidth,
      sourceHeight,
    };
  } catch {
    return null;
  }
}

export function getGameCropSpecs(
  gameSlug: string | null | undefined,
  side: GameRoiSide = "front"
) {
  const config = getGameConfig(gameSlug);
  if (!config) return [];
  return config.rois.filter((spec) => (spec.side ?? "front") === side);
}

export function resolveGameRoiSide(value: unknown): GameRoiSide {
  return value === "back" ? "back" : "front";
}

export function isConfiguredGameId(value: unknown): value is GameConfigId {
  return getGameConfigId(typeof value === "string" ? value : null) !== null;
}
