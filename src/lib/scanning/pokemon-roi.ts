import sharp from "sharp";

/**
 * Pokémon TCG Region-of-Interest (ROI) crops from the dewarped, upright card image.
 * Normalized coordinates are fractions of the full card image (0..1).
 */
export interface PokemonRoiBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface PokemonRoiCropImages {
  headerCropBase64: string | null;
  bottomLeftCropBase64: string | null;
  bottomRightCropBase64: string | null;
  footerCropBase64: string | null;
}

export interface PokemonRoiCrops extends PokemonRoiCropImages {
  boxes: {
    header_crop: PokemonRoiBox;
    bottom_left_crop: PokemonRoiBox;
    bottom_right_crop: PokemonRoiBox;
    footer_crop: PokemonRoiBox;
  };
  sourceWidth: number;
  sourceHeight: number;
}

/** Required normalized ROI definitions for Pokémon TCG identification. */
export const POKEMON_ROI_SPECS = {
  /** Top 15% of the card — card name, HP, stage. */
  header_crop: { left: 0, top: 0, width: 1, height: 0.15 },
  /** Bottom-left 25% width x 15% height — 2023-2026 set code box, card number, rarity symbol. */
  bottom_left_crop: { left: 0, top: 0.85, width: 0.25, height: 0.15 },
  /** Bottom-right 25% width x 15% height — legacy set symbol, card number, rarity symbol. */
  bottom_right_crop: { left: 0.75, top: 0.85, width: 0.25, height: 0.15 },
  /** Bottom-center copyright strip — copyright year (e.g. ©2025 Pokémon). */
  footer_crop: { left: 0.2, top: 0.92, width: 0.6, height: 0.08 },
} as const;

export type PokemonRoiName = keyof typeof POKEMON_ROI_SPECS;

const ROI_TARGET_WIDTH: Record<PokemonRoiName, number> = {
  header_crop: 1200,
  bottom_left_crop: 900,
  bottom_right_crop: 900,
  footer_crop: 1200,
};

function toPixelBox(
  spec: PokemonRoiBox,
  imageWidth: number,
  imageHeight: number
): PokemonRoiBox {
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

export function computePokemonRoiBoxes(
  imageWidth: number,
  imageHeight: number
): PokemonRoiCrops["boxes"] {
  return {
    header_crop: toPixelBox(POKEMON_ROI_SPECS.header_crop, imageWidth, imageHeight),
    bottom_left_crop: toPixelBox(
      POKEMON_ROI_SPECS.bottom_left_crop,
      imageWidth,
      imageHeight
    ),
    bottom_right_crop: toPixelBox(
      POKEMON_ROI_SPECS.bottom_right_crop,
      imageWidth,
      imageHeight
    ),
    footer_crop: toPixelBox(POKEMON_ROI_SPECS.footer_crop, imageWidth, imageHeight),
  };
}

async function extractEnhancedRoi(
  cardBuffer: Buffer,
  box: PokemonRoiBox,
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
 * Generates the four Pokémon identification ROI crops from a dewarped card image.
 * Returns nulls per crop instead of throwing so a crop failure never aborts a scan.
 */
export async function cropPokemonRois(
  cardBuffer: Buffer
): Promise<PokemonRoiCrops | null> {
  try {
    const meta = await sharp(cardBuffer, { failOn: "none" }).metadata();
    const sourceWidth = meta.width ?? 0;
    const sourceHeight = meta.height ?? 0;
    if (sourceWidth < 16 || sourceHeight < 16) return null;

    const boxes = computePokemonRoiBoxes(sourceWidth, sourceHeight);
    const [headerCropBase64, bottomLeftCropBase64, bottomRightCropBase64, footerCropBase64] =
      await Promise.all([
        extractEnhancedRoi(cardBuffer, boxes.header_crop, ROI_TARGET_WIDTH.header_crop),
        extractEnhancedRoi(
          cardBuffer,
          boxes.bottom_left_crop,
          ROI_TARGET_WIDTH.bottom_left_crop
        ),
        extractEnhancedRoi(
          cardBuffer,
          boxes.bottom_right_crop,
          ROI_TARGET_WIDTH.bottom_right_crop
        ),
        extractEnhancedRoi(cardBuffer, boxes.footer_crop, ROI_TARGET_WIDTH.footer_crop),
      ]);

    return {
      headerCropBase64,
      bottomLeftCropBase64,
      bottomRightCropBase64,
      footerCropBase64,
      boxes,
      sourceWidth,
      sourceHeight,
    };
  } catch {
    return null;
  }
}

/** Selects only the base64 crop fields for vision provider calls. */
export function pickPokemonRoiImages(
  crops: PokemonRoiCrops | null | undefined
): PokemonRoiCropImages | null {
  if (!crops) return null;
  return {
    headerCropBase64: crops.headerCropBase64,
    bottomLeftCropBase64: crops.bottomLeftCropBase64,
    bottomRightCropBase64: crops.bottomRightCropBase64,
    footerCropBase64: crops.footerCropBase64,
  };
}
