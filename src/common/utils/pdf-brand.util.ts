import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument, PDFFont, PDFImage, PDFPage, rgb, RGB } from 'pdf-lib';

export const A4_WIDTH = 595.28;
export const A4_HEIGHT = 841.89;
export const PDF_MARGIN_X = 44;
export const PDF_RIGHT_X = A4_WIDTH - PDF_MARGIN_X;
export const PDF_CONTENT_WIDTH = PDF_RIGHT_X - PDF_MARGIN_X;

export const BRAND_COLORS = {
  deepGreen: rgb(0.024, 0.141, 0.086), // #062416
  forestGreen: rgb(0.039, 0.227, 0.137), // #0A3A23
  gold: rgb(0.851, 0.51, 0.169), // #D9822B
  goldDark: rgb(0.749, 0.435, 0.118), // #BF6F1E
  softGreen: rgb(0.929, 0.969, 0.945), // #EDF7F1
  softGold: rgb(0.996, 0.953, 0.886), // #FEF3E2
  softSurface: rgb(0.976, 0.98, 0.984), // #F9FAFB
  white: rgb(1, 1, 1),
  textDark: rgb(0.08, 0.11, 0.15),
  textMuted: rgb(0.39, 0.43, 0.48),
  borderLight: rgb(0.86, 0.89, 0.88),
  crimson: rgb(0.75, 0.15, 0.18),
  softRose: rgb(0.996, 0.945, 0.949),
};

const __dirname = path.dirname(fileURLToPath(import.meta.url));
let cachedLogoBytes: Uint8Array | null | undefined;

/**
 * Loads the agency logo bytes from frontend public/logo.png first (live brand
 * asset), falling back to backend assets/brand-logo.png for standalone hosts.
 */
export function loadBrandLogoBytes(): Uint8Array | null {
  if (cachedLogoBytes !== undefined) {
    return cachedLogoBytes;
  }

  const candidates = [
    path.resolve(process.cwd(), '../dailyFly/public/logo.png'),
    path.resolve(__dirname, '../../../../dailyFly/public/logo.png'),
    path.resolve(process.cwd(), 'assets/brand-logo.png'),
    path.resolve(__dirname, '../../../assets/brand-logo.png'),
  ];

  for (const candidate of candidates) {
    try {
      if (existsSync(candidate)) {
        cachedLogoBytes = new Uint8Array(readFileSync(candidate));
        return cachedLogoBytes;
      }
    } catch {
      // Try next fallback candidate
    }
  }

  cachedLogoBytes = null;
  return null;
}

/**
 * Embeds the PNG brand logo into the given PDFDocument when available.
 */
export async function embedBrandLogo(
  pdfDoc: PDFDocument,
): Promise<PDFImage | null> {
  const bytes = loadBrandLogoBytes();
  if (!bytes) return null;
  try {
    return await pdfDoc.embedPng(bytes);
  } catch {
    return null;
  }
}

/**
 * Sanitizes strings so pdf-lib's StandardFonts WinAnsi encoder never throws
 * on unsupported Unicode glyphs (such as currency symbols or emojis).
 */
export function sanitizePdfText(
  input: string | null | undefined,
  font?: PDFFont,
): string {
  if (!input) return '';
  const normalized = String(input)
    .replace(/\r\n/g, '\n')
    .replace(/৳/g, 'BDT ')
    .replace(/→/g, '->')
    .replace(/←/g, '<-')
    .replace(/✓|✔/g, 'OK')
    .replace(/\s+\n/g, '\n');

  if (!font) {
    return normalized.replace(/[^\x20-\x7E\xA0-\xFF\n]/g, ' ');
  }

  let safe = '';
  for (const ch of normalized) {
    if (ch === '\n') {
      safe += ch;
      continue;
    }
    try {
      font.encodeText(ch);
      safe += ch;
    } catch {
      safe += ' ';
    }
  }
  return safe.trim();
}

/**
 * Formats numbers cleanly with thousand separators and 2 decimal places.
 */
export function formatPdfMoney(
  value: string | number | null | undefined,
  currency = 'BDT',
): string {
  const num = Number(value ?? 0);
  const safeNum = Number.isFinite(num) ? num : 0;
  const formatted = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(safeNum);
  const cleanCurrency = sanitizePdfText(currency || 'BDT').toUpperCase();
  return `${formatted} ${cleanCurrency}`;
}

/**
 * Wraps text into lines guaranteed to fit inside `maxWidth`.
 */
export function wrapPdfLines(
  text: string | null | undefined,
  font: PDFFont,
  fontSize: number,
  maxWidth: number,
  maxLines?: number,
): string[] {
  const sanitized = sanitizePdfText(text, font);
  if (!sanitized) return [];

  const paragraphs = sanitized.split('\n');
  const lines: string[] = [];

  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) {
      if (lines.length > 0) lines.push('');
      continue;
    }

    const words = trimmed.split(/\s+/);
    let current = '';

    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
        current = candidate;
      } else {
        if (current) {
          lines.push(current);
          current = word;
        } else {
          // Break single oversized token
          let chunk = '';
          for (const char of word) {
            if (font.widthOfTextAtSize(chunk + char, fontSize) <= maxWidth) {
              chunk += char;
            } else {
              if (chunk) lines.push(chunk);
              chunk = char;
            }
          }
          current = chunk;
        }
      }
    }

    if (current) {
      lines.push(current);
    }
  }

  if (maxLines && lines.length > maxLines) {
    const clipped = lines.slice(0, maxLines);
    const lastIdx = clipped.length - 1;
    let last = clipped[lastIdx] || '';
    while (
      last.length > 3 &&
      font.widthOfTextAtSize(`${last}...`, fontSize) > maxWidth
    ) {
      last = last.slice(0, -1).trimEnd();
    }
    clipped[lastIdx] = `${last}...`;
    return clipped;
  }

  return lines;
}

/**
 * Draws text right-aligned ending at `rightX`.
 */
export function drawRightAlignedText(
  page: PDFPage,
  text: string,
  opts: {
    rightX: number;
    y: number;
    size: number;
    font: PDFFont;
    color: RGB;
  },
): void {
  const safe = sanitizePdfText(text, opts.font);
  const textWidth = opts.font.widthOfTextAtSize(safe, opts.size);
  page.drawText(safe, {
    x: opts.rightX - textWidth,
    y: opts.y,
    size: opts.size,
    font: opts.font,
    color: opts.color,
  });
}

/**
 * Draws the top emerald + gold brand accent bars at the very top of a page.
 */
export function drawTopAccentBar(page: PDFPage): void {
  page.drawRectangle({
    x: 0,
    y: A4_HEIGHT - 6,
    width: A4_WIDTH,
    height: 6,
    color: BRAND_COLORS.forestGreen,
  });
  page.drawRectangle({
    x: 0,
    y: A4_HEIGHT - 8.5,
    width: A4_WIDTH,
    height: 2.5,
    color: BRAND_COLORS.gold,
  });
}

export interface BrandedHeaderOptions {
  page: PDFPage;
  fontRegular: PDFFont;
  fontBold: PDFFont;
  logo: PDFImage | null;
  agencyName: string;
  agencyAddress?: string | null;
  agencyPhone?: string | null;
  agencyEmail?: string | null;
  documentTitle: string;
  documentNumberLabel: string;
  documentNumberValue: string;
  metaLines: Array<{ label: string; value: string }>;
  statusBadge?: { label: string; tone: 'green' | 'gold' | 'rose' };
}

/**
 * Draws the cohesive Daily Fly branded letterhead (logo + agency identity on
 * the left, document badge & key metadata on the right) and returns the next Y.
 */
export function drawBrandedHeader(opts: BrandedHeaderOptions): number {
  const {
    page,
    fontRegular,
    fontBold,
    logo,
    agencyName,
    agencyAddress,
    agencyPhone,
    agencyEmail,
    documentTitle,
    documentNumberLabel,
    documentNumberValue,
    metaLines,
    statusBadge,
  } = opts;

  drawTopAccentBar(page);

  const topY = A4_HEIGHT - 26;
  let textStartX = PDF_MARGIN_X;

  // Left: Brand Logo + Agency Identity
  let logoBottomY = topY;
  if (logo) {
    const dims = logo.scaleToFit(74, 70);
    page.drawImage(logo, {
      x: PDF_MARGIN_X,
      y: topY - dims.height + 4,
      width: dims.width,
      height: dims.height,
    });
    logoBottomY = topY - dims.height + 4;
    textStartX = PDF_MARGIN_X + dims.width + 12;
  }

  const leftMaxWidth = 342 - textStartX;
  let leftY = topY - 12;

  const nameLines = wrapPdfLines(
    agencyName || 'Daily Fly Travel & Tours',
    fontBold,
    13.5,
    Math.max(120, leftMaxWidth),
    2,
  );
  for (const line of nameLines) {
    page.drawText(line, {
      x: textStartX,
      y: leftY,
      size: 13.5,
      font: fontBold,
      color: BRAND_COLORS.forestGreen,
    });
    leftY -= 15.5;
  }

  page.drawText('Explore the world with us', {
    x: textStartX,
    y: leftY + 1,
    size: 8.5,
    font: fontBold,
    color: BRAND_COLORS.goldDark,
  });
  leftY -= 12.5;

  if (agencyAddress) {
    const addrLines = wrapPdfLines(
      agencyAddress,
      fontRegular,
      8.2,
      Math.max(120, leftMaxWidth),
      2,
    );
    for (const line of addrLines) {
      page.drawText(line, {
        x: textStartX,
        y: leftY,
        size: 8.2,
        font: fontRegular,
        color: BRAND_COLORS.textMuted,
      });
      leftY -= 11;
    }
  }

  const contactLine = [agencyPhone, agencyEmail].filter(Boolean).join('  •  ');
  if (contactLine) {
    const contactWrapped = wrapPdfLines(
      contactLine,
      fontRegular,
      8.2,
      Math.max(120, leftMaxWidth),
      2,
    );
    for (const line of contactWrapped) {
      page.drawText(line, {
        x: textStartX,
        y: leftY,
        size: 8.2,
        font: fontRegular,
        color: BRAND_COLORS.textMuted,
      });
      leftY -= 11;
    }
  }

  // Right: Document Badge & Metadata
  const badgeWidth = 192;
  const badgeHeight = 25;
  const badgeX = PDF_RIGHT_X - badgeWidth;
  const badgeY = topY - badgeHeight + 2;

  page.drawRectangle({
    x: badgeX,
    y: badgeY,
    width: badgeWidth,
    height: badgeHeight,
    color: BRAND_COLORS.deepGreen,
  });
  page.drawRectangle({
    x: badgeX,
    y: badgeY,
    width: 4,
    height: badgeHeight,
    color: BRAND_COLORS.gold,
  });

  drawRightAlignedText(page, documentTitle.toUpperCase(), {
    rightX: PDF_RIGHT_X - 10,
    y: badgeY + 8,
    size: 10.5,
    font: fontBold,
    color: BRAND_COLORS.white,
  });

  let rightY = badgeY - 14;
  page.drawText(sanitizePdfText(documentNumberLabel, fontRegular), {
    x: badgeX,
    y: rightY,
    size: 8.8,
    font: fontRegular,
    color: BRAND_COLORS.textMuted,
  });
  drawRightAlignedText(page, documentNumberValue, {
    rightX: PDF_RIGHT_X,
    y: rightY,
    size: 9.5,
    font: fontBold,
    color: BRAND_COLORS.forestGreen,
  });
  rightY -= 13;

  for (const item of metaLines) {
    page.drawText(sanitizePdfText(item.label, fontRegular), {
      x: badgeX,
      y: rightY,
      size: 8.3,
      font: fontRegular,
      color: BRAND_COLORS.textMuted,
    });
    drawRightAlignedText(page, item.value, {
      rightX: PDF_RIGHT_X,
      y: rightY,
      size: 8.3,
      font: fontBold,
      color: BRAND_COLORS.textDark,
    });
    rightY -= 12.5;
  }

  if (statusBadge) {
    const pillText = sanitizePdfText(statusBadge.label.toUpperCase(), fontBold);
    const pillWidth = fontBold.widthOfTextAtSize(pillText, 7.8) + 16;
    const pillBg =
      statusBadge.tone === 'green'
        ? BRAND_COLORS.softGreen
        : statusBadge.tone === 'rose'
          ? BRAND_COLORS.softRose
          : BRAND_COLORS.softGold;
    const pillColor =
      statusBadge.tone === 'green'
        ? BRAND_COLORS.forestGreen
        : statusBadge.tone === 'rose'
          ? BRAND_COLORS.crimson
          : BRAND_COLORS.goldDark;

    const pillY = rightY - 4;
    page.drawRectangle({
      x: PDF_RIGHT_X - pillWidth,
      y: pillY,
      width: pillWidth,
      height: 15,
      color: pillBg,
    });
    drawRightAlignedText(page, pillText, {
      rightX: PDF_RIGHT_X - 8,
      y: pillY + 4.5,
      size: 7.8,
      font: fontBold,
      color: pillColor,
    });
    rightY = pillY - 6;
  }

  const dividerY = Math.min(logoBottomY, leftY, rightY) - 10;
  page.drawLine({
    start: { x: PDF_MARGIN_X, y: dividerY },
    end: { x: PDF_RIGHT_X, y: dividerY },
    thickness: 1.2,
    color: BRAND_COLORS.forestGreen,
  });
  page.drawLine({
    start: { x: PDF_MARGIN_X, y: dividerY - 2 },
    end: { x: PDF_MARGIN_X + 120, y: dividerY - 2 },
    thickness: 2,
    color: BRAND_COLORS.gold,
  });

  return dividerY - 20;
}

/**
 * Draws the standardized Daily Fly footer across each generated page.
 */
export function drawBrandedFooter(
  page: PDFPage,
  fontRegular: PDFFont,
  fontBold: PDFFont,
  opts: {
    agencyName: string;
    subtitle: string;
    pageNumber: number;
    totalPages: number;
  },
): void {
  page.drawLine({
    start: { x: PDF_MARGIN_X, y: 40 },
    end: { x: PDF_RIGHT_X, y: 40 },
    thickness: 0.6,
    color: BRAND_COLORS.borderLight,
  });

  const leftText = `${sanitizePdfText(opts.agencyName, fontBold)}  •  ${sanitizePdfText(opts.subtitle, fontRegular)}`;
  page.drawText(leftText, {
    x: PDF_MARGIN_X,
    y: 26,
    size: 7.8,
    font: fontRegular,
    color: BRAND_COLORS.textMuted,
  });

  drawRightAlignedText(page, `Page ${opts.pageNumber} of ${opts.totalPages}`, {
    rightX: PDF_RIGHT_X,
    y: 26,
    size: 7.8,
    font: fontBold,
    color: BRAND_COLORS.forestGreen,
  });
}
