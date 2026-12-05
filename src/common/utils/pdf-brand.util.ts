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
  deepIndigo: rgb(0.067, 0.055, 0.2), // #110E33
  midnightIndigo: rgb(0.118, 0.106, 0.294), // #1E1B4B
  royalIndigo: rgb(0.192, 0.18, 0.506), // #312E81
  sunsetCoral: rgb(0.851, 0.282, 0.059), // #D9480F
  coralDark: rgb(0.722, 0.231, 0.039), // #B83B0A
  peachHighlight: rgb(0.992, 0.729, 0.455), // #FDBA74
  softIndigo: rgb(0.933, 0.949, 1), // #EEF2FF
  softCoral: rgb(1, 0.969, 0.929), // #FFF7ED
  softSurface: rgb(0.973, 0.976, 0.988), // #F8F9FC
  settledGreen: rgb(0.055, 0.502, 0.357), // #0E805B
  white: rgb(1, 1, 1),
  textDark: rgb(0.094, 0.118, 0.173),
  textMuted: rgb(0.392, 0.431, 0.494),
  borderLight: rgb(0.878, 0.894, 0.945),
  crimson: rgb(0.75, 0.15, 0.18),
  softRose: rgb(0.996, 0.945, 0.949),
};

const __dirname = path.dirname(fileURLToPath(import.meta.url));
let cachedLogoBytes: Uint8Array | null | undefined;

/**
 * Optionally loads an explicit PDF brand image if placed in backend assets.
 * Returns null by default so Softilo Fly renders its clean typographic letterhead.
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
 * Embeds the PNG or JPEG brand image into the PDFDocument if present.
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
  if (!trimmed) return 'softilofly.com';
  return (
    trimmed.replace(/^https?:\/\//i, '').replace(/\/+$/, '') || 'softilofly.com'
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
 * Draws the top Midnight Indigo + Sunset Coral accent bars on every page.
 */
export function drawTopAccentBar(page: PDFPage): void {
  page.drawRectangle({
    x: 0,
    y: A4_HEIGHT - 5.5,
    width: A4_WIDTH,
    height: 5.5,
    color: BRAND_COLORS.deepIndigo,
  });
  page.drawRectangle({
    x: 0,
    y: A4_HEIGHT - 8,
    width: A4_WIDTH,
    height: 2.5,
    color: BRAND_COLORS.sunsetCoral,
  });
}

export interface BrandedHeaderOptions {
  page: PDFPage;
  fontRegular: PDFFont;
  fontBold: PDFFont;
  fontItalic?: PDFFont;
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
 * Draws the modern Softilo Fly typographic letterhead on the LEFT and
 * Phone / Website / Email / Address on the RIGHT, followed by a dark
 * Midnight Indigo document banner with Sunset Coral accent bar.
 */
export function drawBrandedHeader(opts: BrandedHeaderOptions): number {
  const {
    page,
    fontRegular,
    fontBold,
    fontItalic,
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

  const topY = A4_HEIGHT - 22;

  // 1. LEFT SIDE: Typographic Softilo Fly Brand Identity (or optional image if supplied)
  let brandCenterY = topY - 26;
  let visibleBottomY = topY - 52;
  let brandEndX = PDF_MARGIN_X + 205;

  if (logo) {
    const dims = logo.scaleToFit(200, 64);
    const logoY = topY - dims.height;
    page.drawImage(logo, {
      x: PDF_MARGIN_X,
      y: logoY,
      width: dims.width,
      height: dims.height,
    });
    brandCenterY = logoY + dims.height / 2;
    visibleBottomY = logoY - 4;
    brandEndX = PDF_MARGIN_X + dims.width;
  } else {
    const cleanAgency = sanitizePdfText(
      agencyName || 'Softilo Fly',
      fontBold,
    ).trim();
    const isSoftiloFly = cleanAgency.toLowerCase().startsWith('softilo fly');

    if (isSoftiloFly) {
      const primaryWord = 'Softilo';
      const accentWord = 'Fly';
      const wordSize = 22;
      const primaryWidth = fontBold.widthOfTextAtSize(primaryWord, wordSize);

      page.drawText(primaryWord, {
        x: PDF_MARGIN_X,
        y: topY - 20,
        size: wordSize,
        font: fontBold,
        color: BRAND_COLORS.midnightIndigo,
      });
      page.drawText(accentWord, {
        x: PDF_MARGIN_X + primaryWidth + 4,
        y: topY - 20,
        size: wordSize,
        font: fontBold,
        color: BRAND_COLORS.sunsetCoral,
      });
      page.drawText('TRAVEL & TOURS', {
        x: PDF_MARGIN_X,
        y: topY - 33,
        size: 8,
        font: fontBold,
        color: BRAND_COLORS.textMuted,
      });
      page.drawText('Explore the world with us', {
        x: PDF_MARGIN_X,
        y: topY - 45,
        size: 8.5,
        font: fontItalic || fontRegular,
        color: BRAND_COLORS.coralDark,
      });
    } else {
      const nameLines = wrapPdfLines(cleanAgency, fontBold, 18, 230, 1);
      page.drawText(nameLines[0] || 'Softilo Fly', {
        x: PDF_MARGIN_X,
        y: topY - 22,
        size: 18,
        font: fontBold,
        color: BRAND_COLORS.midnightIndigo,
      });
      page.drawText('Explore the world with us', {
        x: PDF_MARGIN_X,
        y: topY - 38,
        size: 8.5,
        font: fontItalic || fontRegular,
        color: BRAND_COLORS.coralDark,
      });
    }

    brandCenterY = topY - 27;
    visibleBottomY = topY - 50;
  }

  // 2. RIGHT SIDE: Contact Details Stack
  const rightMaxWidth = Math.max(220, PDF_RIGHT_X - brandEndX - 14);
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

  const lineStep = 11.5;
  const blockSpan = (rightLines.length - 1) * lineStep;
  let rightY = brandCenterY + blockSpan / 2 - 2;
  let lastRightLineY = rightY;

  for (let i = 0; i < rightLines.length; i++) {
    const cleanLine = sanitizePdfText(rightLines[i], fontRegular);
    let lineSize = 8.4;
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
      font: i === 0 ? fontBold : fontRegular,
      color: i === 0 ? BRAND_COLORS.midnightIndigo : BRAND_COLORS.textDark,
    });

    lastRightLineY = rightY;
    rightY -= lineStep;
  }

  // 3. Crisp Divider Rule
  const dividerY = Math.min(visibleBottomY, lastRightLineY) - 10;
  page.drawLine({
    start: { x: PDF_MARGIN_X, y: dividerY },
    end: { x: PDF_RIGHT_X, y: dividerY },
    thickness: 0.8,
    color: BRAND_COLORS.borderLight,
  });

  // 4. Executive Dark Midnight Indigo Document Hero Banner
  const bandHeight = 50;
  const bandTopY = dividerY - 10;
  const bandBottomY = bandTopY - bandHeight;

  page.drawRectangle({
    x: PDF_MARGIN_X,
    y: bandBottomY,
    width: PDF_CONTENT_WIDTH,
    height: bandHeight,
    color: BRAND_COLORS.deepIndigo,
  });
  page.drawRectangle({
    x: PDF_MARGIN_X,
    y: bandBottomY,
    width: 5,
    height: bandHeight,
    color: BRAND_COLORS.sunsetCoral,
  });

  // Left inside dark banner: Document Title + Reference Number
  page.drawText(sanitizePdfText(documentTitle.toUpperCase(), fontBold), {
    x: PDF_MARGIN_X + 16,
    y: bandTopY - 21,
    size: 14.5,
    font: fontBold,
    color: BRAND_COLORS.white,
  });
  page.drawText(
    sanitizePdfText(`${documentNumberLabel} ${documentNumberValue}`, fontBold),
    {
      x: PDF_MARGIN_X + 16,
      y: bandBottomY + 11,
      size: 9.2,
      font: fontBold,
      color: BRAND_COLORS.peachHighlight,
    },
  );

  // Right inside dark banner: Status Pill + Date/Ref Summary
  if (statusBadge) {
    const pillText = sanitizePdfText(statusBadge.label.toUpperCase(), fontBold);
    const pillTextWidth = fontBold.widthOfTextAtSize(pillText, 7.8);
    const pillWidth = pillTextWidth + 18;
    const pillX = PDF_RIGHT_X - pillWidth - 14;
    const pillBg =
      statusBadge.tone === 'green'
        ? BRAND_COLORS.settledGreen
        : statusBadge.tone === 'rose'
          ? BRAND_COLORS.crimson
          : BRAND_COLORS.sunsetCoral;
    const pillY = bandTopY - 23;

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
      size: 7.8,
      font: fontBold,
      color: BRAND_COLORS.white,
    });
  }

  drawRightAlignedText(page, metaSummaryText, {
    rightX: PDF_RIGHT_X - 14,
    y: bandBottomY + 11,
    size: 8.4,
    font: fontRegular,
    color: BRAND_COLORS.softIndigo,
  });

  return bandBottomY - 18;
}

/**
 * Draws the standardized Softilo Fly footer across each generated page.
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
    thickness: 0.7,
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
    color: BRAND_COLORS.midnightIndigo,
  });
}
