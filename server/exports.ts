import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import {
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  TextRun,
  AlignmentType,
  BorderStyle,
} from 'docx';
import type { VerifiedCitation } from '../src/types/caseleaf.ts';

function sanitizeWinAnsi(text: string): string {
  // pdf-lib standard fonts only support WinAnsi; keep clean printable fallback for Devanagari or rare symbols
  return text
    .replace(/\u20B9/g, 'INR ')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF]/g, '');
}

function stripMarkdown(md: string): string {
  return md
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/\*(.*?)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1');
}

function wrapLines(text: string, maxChars: number): string[] {
  const out: string[] = [];
  for (const para of text.split(/\r?\n/)) {
    const trimmed = para.trim();
    if (!trimmed) {
      out.push('');
      continue;
    }
    const words = trimmed.split(/\s+/);
    let line = '';
    for (const w of words) {
      if ((line + ' ' + w).trim().length > maxChars) {
        if (line) out.push(line);
        line = w;
      } else {
        line = (line + ' ' + w).trim();
      }
    }
    if (line) out.push(line);
  }
  return out;
}

export async function generateResearchPdf(params: {
  caseTitle: string;
  matterNumber: string;
  reportTitle: string;
  contentMarkdown: string;
  citations: VerifiedCitation[];
  gaps: string[];
  contraryNotes: string[];
}): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  const fontBody = await pdf.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const fontSerif = await pdf.embedFont(StandardFonts.TimesRomanBold);

  const forest = rgb(0.086, 0.267, 0.188);
  const gold = rgb(0.71, 0.58, 0.286);
  const ink = rgb(0.1, 0.13, 0.11);
  const muted = rgb(0.38, 0.44, 0.4);

  let page = pdf.addPage([595, 842]);
  const margin = 52;
  let y = 788;

  const ensureSpace = (needed: number) => {
    if (y - needed < 56) {
      page = pdf.addPage([595, 842]);
      y = 790;
    }
  };

  // Header band
  page.drawText('CASELEAF AI', { x: margin, y, size: 9, font: fontBold, color: gold });
  y -= 20;
  page.drawText(sanitizeWinAnsi(params.reportTitle || 'Legal Research Memorandum'), {
    x: margin,
    y,
    size: 18,
    font: fontSerif,
    color: forest,
  });
  y -= 16;
  page.drawText(
    sanitizeWinAnsi(
      `${params.caseTitle}${params.matterNumber ? `  |  Matter: ${params.matterNumber}` : ''}  |  ${new Date().toISOString().slice(0, 10)}`
    ),
    { x: margin, y, size: 9, font: fontBody, color: muted }
  );
  y -= 12;
  page.drawLine({
    start: { x: margin, y },
    end: { x: 543, y },
    thickness: 1,
    color: gold,
  });
  y -= 22;

  const cleanText = sanitizeWinAnsi(stripMarkdown(params.contentMarkdown));
  const lines = wrapLines(cleanText, 84);
  for (const line of lines) {
    ensureSpace(16);
    if (line === '') {
      y -= 6;
      continue;
    }
    page.drawText(line, { x: margin, y, size: 10, font: fontBody, color: ink });
    y -= 14;
  }

  if (params.contraryNotes.length > 0) {
    y -= 12;
    ensureSpace(28);
    page.drawText('Contrary Evidence & Conflicts Noted', {
      x: margin,
      y,
      size: 12,
      font: fontBold,
      color: forest,
    });
    y -= 16;
    for (const note of params.contraryNotes) {
      for (const l of wrapLines(`- ${sanitizeWinAnsi(note)}`, 82)) {
        ensureSpace(14);
        page.drawText(l, { x: margin + 6, y, size: 9.5, font: fontBody, color: ink });
        y -= 13;
      }
    }
  }

  if (params.gaps.length > 0) {
    y -= 12;
    ensureSpace(28);
    page.drawText('Evidentiary Gaps & Uncertainties', {
      x: margin,
      y,
      size: 12,
      font: fontBold,
      color: forest,
    });
    y -= 16;
    for (const gap of params.gaps) {
      for (const l of wrapLines(`- ${sanitizeWinAnsi(gap)}`, 82)) {
        ensureSpace(14);
        page.drawText(l, { x: margin + 6, y, size: 9.5, font: fontBody, color: muted });
        y -= 13;
      }
    }
  }

  if (params.citations.length > 0) {
    y -= 16;
    ensureSpace(36);
    page.drawLine({
      start: { x: margin, y: y + 6 },
      end: { x: 543, y: y + 6 },
      thickness: 0.75,
      color: rgb(0.82, 0.86, 0.82),
    });
    page.drawText('Verified References Appendix', {
      x: margin,
      y: y - 10,
      size: 12,
      font: fontBold,
      color: forest,
    });
    y -= 28;
    for (const c of params.citations) {
      ensureSpace(44);
      const header = `[${c.number}] ${sanitizeWinAnsi(c.sourceTitle)} (v${c.versionNumber}, p.${c.pageNumber}${c.clauseLabel ? `, ${sanitizeWinAnsi(c.clauseLabel)}` : ''})`;
      page.drawText(header, { x: margin, y, size: 9.5, font: fontBold, color: forest });
      y -= 13;
      const quoteLines = wrapLines(`"${sanitizeWinAnsi(c.quote)}"`, 80);
      for (const ql of quoteLines) {
        ensureSpace(12);
        page.drawText(ql, { x: margin + 10, y, size: 8.8, font: fontBody, color: ink });
        y -= 12;
      }
      y -= 5;
    }
  }

  const allPages = pdf.getPages();
  allPages.forEach((p, idx) => {
    p.drawText(
      `Caseleaf AI  -  Research aid only; verify original documents before filing.  Page ${idx + 1} of ${allPages.length}`,
      { x: margin, y: 28, size: 7.5, font: fontBody, color: muted }
    );
  });

  const bytes = await pdf.save();
  return Buffer.from(bytes);
}

export async function generateResearchDocx(params: {
  caseTitle: string;
  matterNumber: string;
  reportTitle: string;
  contentMarkdown: string;
  citations: VerifiedCitation[];
  gaps: string[];
  contraryNotes: string[];
}): Promise<Buffer> {
  const children: Paragraph[] = [
    new Paragraph({
      children: [new TextRun({ text: 'CASELEAF AI', bold: true, color: '9F7F38', size: 18 })],
      spacing: { after: 80 },
    }),
    new Paragraph({
      text: params.reportTitle || 'Legal Research Memorandum',
      heading: HeadingLevel.HEADING_1,
      spacing: { after: 100 },
    }),
    new Paragraph({
      children: [
        new TextRun({
          text: `${params.caseTitle}${params.matterNumber ? `  ·  Matter: ${params.matterNumber}` : ''}  ·  Generated ${new Date().toISOString().slice(0, 10)}`,
          color: '55665C',
          size: 18,
        }),
      ],
      border: { bottom: { color: 'B59449', style: BorderStyle.SINGLE, size: 6, space: 6 } },
      spacing: { after: 240 },
    }),
  ];

  const blocks = stripMarkdown(params.contentMarkdown).split(/\r?\n\r?\n/);
  for (const block of blocks) {
    const trimmed = block.trim();
    if (!trimmed) continue;
    children.push(
      new Paragraph({
        children: [new TextRun({ text: trimmed.replace(/\n/g, ' '), size: 21, color: '17211C' })],
        spacing: { after: 140, line: 290 },
        alignment: AlignmentType.LEFT,
      })
    );
  }

  if (params.contraryNotes.length > 0) {
    children.push(
      new Paragraph({
        text: 'Contrary Evidence & Conflicts Noted',
        heading: HeadingLevel.HEADING_2,
        spacing: { before: 200, after: 100 },
      })
    );
    for (const note of params.contraryNotes) {
      children.push(
        new Paragraph({
          text: note,
          bullet: { level: 0 },
          spacing: { after: 60 },
        })
      );
    }
  }

  if (params.gaps.length > 0) {
    children.push(
      new Paragraph({
        text: 'Evidentiary Gaps & Uncertainties',
        heading: HeadingLevel.HEADING_2,
        spacing: { before: 200, after: 100 },
      })
    );
    for (const gap of params.gaps) {
      children.push(
        new Paragraph({
          text: gap,
          bullet: { level: 0 },
          spacing: { after: 60 },
        })
      );
    }
  }

  if (params.citations.length > 0) {
    children.push(
      new Paragraph({
        text: 'Verified References Appendix',
        heading: HeadingLevel.HEADING_2,
        spacing: { before: 260, after: 120 },
      })
    );
    for (const c of params.citations) {
      children.push(
        new Paragraph({
          children: [
            new TextRun({
              text: `[${c.number}] ${c.sourceTitle} (v${c.versionNumber}, p.${c.pageNumber}${c.clauseLabel ? `, ${c.clauseLabel}` : ''})`,
              bold: true,
              color: '164430',
              size: 20,
            }),
          ],
          spacing: { before: 100, after: 40 },
        }),
        new Paragraph({
          children: [
            new TextRun({ text: `"${c.quote}"`, italics: true, color: '3A4A41', size: 19 }),
          ],
          indent: { left: 320 },
          spacing: { after: 80 },
        })
      );
    }
  }

  children.push(
    new Paragraph({
      children: [
        new TextRun({
          text: 'Research aid only. Verify all quotations against original signed records and authoritative law reporters before filing.',
          size: 16,
          color: '66756D',
          italics: true,
        }),
      ],
      spacing: { before: 320 },
    })
  );

  const doc = new Document({
    sections: [{ children }],
  });

  return Buffer.from(await Packer.toBuffer(doc));
}
