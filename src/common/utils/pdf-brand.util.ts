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
 * Loads the agency PDF banner logo bytes from backend assets or sibling
 * frontend public directory, caching the Buffer in memory.
 */
export function loadBrandLogoBytes(): Uint8Array | null {
  if (cachedLogoBytes !== undefined) {
    return cachedLogoBytes;
  }

  const candidates = [
    path.resolve(process.cwd(), 'assets/pdf-brand-logo.jpg'),
    path.resolve(__dirname, '../../../assets/pdf-brand-logo.jpg'),
    path.resolve(process.cwd(), 'assets/brand-logo.png'),
    path.resolve(__dirname, '../../../assets/brand-logo.png'),
    path.resolve(process.cwd(), '../dailyFly/public/logo.png'),
    path.resolve(__dirname, '../../../../dailyFly/public/logo.png'),
  ];

  for (const candidate of candidates) {
    try {
      if (existsSync(candidate)) {
        cachedLogoBytes = new Uint8Array(readFileSync(candidate));
        return cachedLogoBytes;
      }
    } catch {
      // Try next candidate
    }
  }

  cachedLogoBytes = null;
  return null;
}

/**
 * Embeds the PNG or JPEG brand logo into the PDFDocument based on image header bytes.
 */
export async function embedBrandLogo(
  pdfDoc: PDFDocument,
): Promise<PDFImage | null> {
  const bytes = loadBrandLogoBytes();
  if (!bytes || bytes.length < 8) return null;

  try {
    if (
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47
    ) {
      return await pdfDoc.embedPng(bytes);
    }

    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
      return await pdfDoc.embedJpg(bytes);
    }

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

function formatDisplayWebsite(rawWebsite?: string | null): string {
  const trimmed = (rawWebsite || '').trim();
  if (!trimmed) return 'daily-fly.com';
  return (
    trimmed.replace(/^https?:\/\//i, '').replace(/\/+$/, '') || 'daily-fly.com'
  );
}

/**
 * Formats numbers cleanly with thousand separators and 2 decimal places.
 * Pass empty string `''` for `currency` when currency is shown in a column header.
 */
export function formatPdfMoney(
  value: string | number | null | undefined,
  currency: string = 'BDT',
): string {
  const num = Number(value ?? 0);
  const safeNum = Number.isFinite(num) ? num : 0;
  const formatted = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(safeNum);
  if (!currency) return formatted;
  const cleanCurrency = sanitizePdfText(currency).toUpperCase();
  return cleanCurrency ? `${formatted} ${cleanCurrency}` : formatted;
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
  agencyWebsite?: string | null;
  documentTitle: string;
  documentNumberLabel: string;
  documentNumberValue: string;
  metaSummaryText: string;
  statusBadge?: { label: string; tone: 'green' | 'gold' | 'rose' };
}

/**
 * Draws the letterhead with the horizontal Daily Fly logo on the LEFT and
 * Phone / Address / Email / daily-fly.com on the RIGHT, followed by a sleek
 * Document Title & Reference Strip cleanly separating header from page body.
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
    agencyWebsite,
    documentTitle,
    documentNumberLabel,
    documentNumberValue,
    metaSummaryText,
    statusBadge,
  } = opts;

  drawTopAccentBar(page);

  const topY = A4_HEIGHT - 14;

  // 1. LEFT SIDE: Horizontal Brand Logo (centered vertically with contact block)
  let logoCenterY = topY - 34;
  let visibleBottomY = topY - 58;
  let logoEndX = PDF_MARGIN_X + 200;
  if (logo) {
    const dims = logo.scaleToFit(215, 74);
    const logoY = topY - dims.height;
    page.drawImage(logo, {
      x: PDF_MARGIN_X,
      y: logoY,
      width: dims.width,
      height: dims.height,
    });
    logoCenterY = logoY + dims.height / 2;
    // Banner JPG includes outer white padding (~16pt); align divider closely beneath visible artwork
    visibleBottomY = logoY + Math.min(14, dims.height * 0.2);
    logoEndX = PDF_MARGIN_X + dims.width;
  } else {
    page.drawText(
      sanitizePdfText(agencyName || 'Daily Fly Travel & Tours', fontBold),
      {
        x: PDF_MARGIN_X,
        y: topY - 26,
        size: 16,
        font: fontBold,
        color: BRAND_COLORS.forestGreen,
      },
    );
    page.drawText('Explore the world with us', {
      x: PDF_MARGIN_X,
      y: topY - 42,
      size: 9,
      font: fontBold,
      color: BRAND_COLORS.goldDark,
    });
    logoCenterY = topY - 32;
    visibleBottomY = topY - 48;
  }

  // 2. RIGHT SIDE: Phone, Website (www.daily-fly.com), Email, then 1-line Address
  const rightMaxWidth = Math.max(220, PDF_RIGHT_X - logoEndX - 14);
  const rightLines: string[] = [];
  if (agencyPhone?.trim()) {
    rightLines.push(agencyPhone.trim());
  }
  rightLines.push(formatDisplayWebsite(agencyWebsite));
  if (agencyEmail?.trim()) {
    rightLines.push(agencyEmail.trim());
  }
  if (agencyAddress?.trim()) {
    rightLines.push(agencyAddress.trim());
  }

  const lineStep = 12;
  const blockSpan = (rightLines.length - 1) * lineStep;
  // Vertically center the 4-line text stack cleanly against the logo's center axis
  let rightY = logoCenterY + blockSpan / 2 - 2.5;
  let lastRightLineY = rightY;

  for (const rawLine of rightLines) {
    const cleanLine = sanitizePdfText(rawLine, fontRegular);
    let lineSize = 8.5;
    while (
      lineSize > 6.8 &&
      fontRegular.widthOfTextAtSize(cleanLine, lineSize) > rightMaxWidth
    ) {
      lineSize -= 0.3;
    }

    const singleLine =
      wrapPdfLines(cleanLine, fontRegular, lineSize, rightMaxWidth, 1)[0] || '';

    drawRightAlignedText(page, singleLine, {
      rightX: PDF_RIGHT_X,
      y: rightY,
      size: lineSize,
      font: fontRegular,
      color: BRAND_COLORS.textDark,
    });

    lastRightLineY = rightY;
    rightY -= lineStep;
  }

  // 3. Letterhead Divider Rule (tightly spaced beneath both sides)
  const dividerY = Math.min(visibleBottomY, lastRightLineY) - 10;
  page.drawLine({
    start: { x: PDF_MARGIN_X, y: dividerY },
    end: { x: PDF_RIGHT_X, y: dividerY },
    thickness: 1.2,
    color: BRAND_COLORS.forestGreen,
  });
  page.drawLine({
    start: { x: PDF_MARGIN_X, y: dividerY - 2 },
    end: { x: PDF_MARGIN_X + 210, y: dividerY - 2 },
    thickness: 2.2,
    color: BRAND_COLORS.gold,
  });

  // 4. Clean Document Title & Reference Strip below Letterhead
  const bandHeight = 46;
  const bandTopY = dividerY - 12;
  const bandBottomY = bandTopY - bandHeight;

  page.drawRectangle({
    x: PDF_MARGIN_X,
    y: bandBottomY,
    width: PDF_CONTENT_WIDTH,
    height: bandHeight,
    color: BRAND_COLORS.softGreen,
    borderColor: BRAND_COLORS.borderLight,
    borderWidth: 0.6,
  });
  page.drawRectangle({
    x: PDF_MARGIN_X,
    y: bandBottomY,
    width: 4.5,
    height: bandHeight,
    color: BRAND_COLORS.forestGreen,
  });

  // Left inside band: Document Title + Invoice/Quote Number
  page.drawText(sanitizePdfText(documentTitle.toUpperCase(), fontBold), {
    x: PDF_MARGIN_X + 16,
    y: bandTopY - 19,
    size: 14.5,
    font: fontBold,
    color: BRAND_COLORS.forestGreen,
  });
  page.drawText(
    sanitizePdfText(`${documentNumberLabel} ${documentNumberValue}`, fontBold),
    {
      x: PDF_MARGIN_X + 16,
      y: bandBottomY + 10,
      size: 9.2,
      font: fontBold,
      color: BRAND_COLORS.goldDark,
    },
  );

  // Right inside band: Status Badge + Date Summary
  if (statusBadge) {
    const pillText = sanitizePdfText(statusBadge.label.toUpperCase(), fontBold);
    const pillTextWidth = fontBold.widthOfTextAtSize(pillText, 8);
    const pillWidth = pillTextWidth + 18;
    const pillX = PDF_RIGHT_X - pillWidth - 12;
    const pillBg =
      statusBadge.tone === 'green'
        ? BRAND_COLORS.forestGreen
        : statusBadge.tone === 'rose'
          ? BRAND_COLORS.crimson
          : BRAND_COLORS.gold;
    const pillY = bandTopY - 22;

    page.drawRectangle({
      x: pillX,
      y: pillY,
      width: pillWidth,
      height: 16,
      color: pillBg,
    });
    page.drawText(pillText, {
      x: pillX + (pillWidth - pillTextWidth) / 2,
      y: pillY + 5,
      size: 8,
      font: fontBold,
      color: BRAND_COLORS.white,
    });
  }

  drawRightAlignedText(page, metaSummaryText, {
    rightX: PDF_RIGHT_X - 12,
    y: bandBottomY + 10,
    size: 8.5,
    font: fontRegular,
    color: BRAND_COLORS.textDark,
  });

  return bandBottomY - 18;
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
    agencyWebsite?: string | null;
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

  const site = formatDisplayWebsite(opts.agencyWebsite);
  const leftText = `${sanitizePdfText(opts.agencyName, fontBold)}  •  ${site}  •  ${sanitizePdfText(opts.subtitle, fontRegular)}`;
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
