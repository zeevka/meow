export const DEFAULT_CUSTOM_CATEGORY_COLOR = "#6b5b4b";

export const CUSTOM_CATEGORY_CHIP_CLASS =
  "bg-ink/6 text-ink border border-ink/16";

function parseHexColor(hex: string) {
  const normalized = normalizeCategoryColor(hex);
  const match = normalized.match(/^#([0-9a-f]{6})$/i);
  if (!match) {
    return null;
  }

  const value = match[1];
  return {
    r: Number.parseInt(value.slice(0, 2), 16),
    g: Number.parseInt(value.slice(2, 4), 16),
    b: Number.parseInt(value.slice(4, 6), 16),
  };
}

export function normalizeCategoryColor(color: string | null | undefined) {
  const value = (color ?? "").trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(value)) {
    return value;
  }

  return DEFAULT_CUSTOM_CATEGORY_COLOR;
}

export function customCategoryColorStyles(color: string | null | undefined) {
  const parsed = parseHexColor(color ?? DEFAULT_CUSTOM_CATEGORY_COLOR);
  if (!parsed) {
    return {
      chipStyle: undefined,
      dotStyle: undefined,
    };
  }

  const rgb = `${parsed.r}, ${parsed.g}, ${parsed.b}`;
  return {
    chipStyle: {
      backgroundColor: `rgba(${rgb}, 0.14)`,
      borderColor: `rgba(${rgb}, 0.34)`,
      color: `rgb(${rgb})`,
    },
    dotStyle: {
      backgroundColor: `rgb(${rgb})`,
    },
  };
}

export function getCategoryDisplay(
  categoryId: string | null,
  categories: { id: string; label: string; color?: string | null }[] = [],
): {
  label: string;
  chipClass: string;
  chipStyle?: { backgroundColor: string; borderColor: string; color: string };
} | null {
  if (!categoryId) {
    return null;
  }

  const match = categories.find((cat) => cat.id === categoryId);
  if (!match) {
    return null;
  }

  const { chipStyle } = customCategoryColorStyles(match.color);
  return {
    label: match.label,
    chipClass: CUSTOM_CATEGORY_CHIP_CLASS,
    chipStyle,
  };
}
