import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';
import type { CaseRecord, SourceRecord } from '../src/types/caseleaf.ts';
import { computeSha256 } from './security.ts';
import { newId, readDb, saveDb, savePrivateBinaryFile } from './store.ts';
import { enqueueIngestionJob, runIngestionJob } from './ingestion.ts';

async function buildSampleAgreementPdf(): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const body = await pdf.embedFont(StandardFonts.Helvetica);

  const p1 = pdf.addPage([595, 842]);
  p1.drawText('MASTER SUPPLY & LOGISTICS AGREEMENT (EXCERPT)', { x: 48, y: 790, size: 14, font: bold, color: rgb(0.08, 0.25, 0.17) });
  p1.drawText('CONFIDENTIAL DRAFT COPY', { x: 180, y: 420, size: 28, font: bold, color: rgb(0.88, 0.88, 0.88), rotate: degrees(32) });

  const p1Lines = [
    'Between: Arvind Textiles LLP ("Claimant / Supplier"), Surat, Gujarat',
    'And: Kaveri Logistics Pvt. Ltd. ("Respondent / Logistics Partner"), Mumbai, Maharashtra',
    'Effective Date: 12 January 2024 | Jurisdiction: Mumbai Courts & Arbitration (India)',
    '',
    'Clause 1.1 Delivery Schedule & Target Window',
    'Kaveri Logistics shall dispatch cotton yarn consignments within 7 business days of purchase',
    'order confirmation. The 4-day express delivery benchmark mentioned in Annex B is an',
    'aspirational target only and shall not create an enforceable liquidated damages trigger.',
    '',
    'Clause 2.4 Freight Charges & Price Basis',
    'Base freight is agreed at INR 18,500 per container for the Surat to Nhava Sheva route,',
    'exclusive of applicable GST. Optional cold-storage warehousing services may be requested',
    'in writing at mutually agreed rates published prior to each quarter.',
    '',
    'Clause 4.2 Liability Cap & Exceptions',
    'Total aggregate liability of either party under this Agreement shall not exceed INR 12,00,000',
    '(Rupees Twelve Lakhs). PROVIDED THAT this limitation shall not apply to losses arising from',
    'gross negligence, wilful misconduct, or misappropriation of entrusted goods in transit.',
  ];
  let y = 755;
  for (const line of p1Lines) {
    p1.drawText(line, { x: 48, y, size: 10.5, font: line.startsWith('Clause') ? bold : body, color: rgb(0.12, 0.16, 0.14) });
    y -= 20;
  }

  const p2 = pdf.addPage([595, 842]);
  p2.drawText('MASTER SUPPLY & LOGISTICS AGREEMENT (EXCERPT)', { x: 48, y: 790, size: 14, font: bold, color: rgb(0.08, 0.25, 0.17) });
  p2.drawText('Clause 6.1 Force Majeure & Notice Requirement', { x: 48, y: 745, size: 11, font: bold, color: rgb(0.12, 0.16, 0.14) });
  const p2Lines = [
    'Neither party shall be liable for delay caused by flood, cyclone, port closure, or statutory',
    'curfew, subject to issuing written notice within 48 hours of the qualifying event.',
    '',
    'Clause 7.1 Arbitration',
    'Any dispute arising out of or in connection with this Agreement shall be referred to a sole',
    'arbitrator seated in Mumbai, governed by the Arbitration and Conciliation Act, 1996.',
    '',
    'Execution Block:',
    'Digitally signed by Vikram Arvind (Managing Partner, Arvind Textiles LLP) - 12 Jan 2024',
    'Digitally signed by Meera Kulkarni (Director, Kaveri Logistics Pvt. Ltd.) - 12 Jan 2024',
    'Page 2 of 2',
  ];
  y = 718;
  for (const line of p2Lines) {
    p2.drawText(line, { x: 48, y, size: 10.5, font: line.startsWith('Clause') ? bold : body, color: rgb(0.12, 0.16, 0.14) });
    y -= 20;
  }
  return Buffer.from(await pdf.save());
}

async function buildNoisyInvoicePdf(): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const body = await pdf.embedFont(StandardFonts.Helvetica);

  const p = pdf.addPage([595, 842]);
  p.drawText('SCANNED BY CAMSCANNER — COPY', { x: 95, y: 690, size: 11, font: body, color: rgb(0.65, 0.65, 0.65) });
  p.drawText('CONFIDENTIAL COPY', { x: 140, y: 400, size: 34, font: bold, color: rgb(0.86, 0.86, 0.86), rotate: degrees(28) });

  const lines = [
    'INVOICE NO: KL/2024/0892 (SCANNED SUPPLEMENT)',
    'Date: 29 August 2024 | Route: Surat to Nhava Sheva',
    'Vendor Name: [unclear: Kaveri Logist?cs Pvt. Ltd.]',
    'Consignment Ref: PO-AT-441 (Monsoon Season Batch)',
    '',
    'Line Item 1: Standard Container Freight — Quantity: 4 containers',
    'Unit Rate: TBD (rate blank on scanned sheet — confirm against rate card)',
    'Fuel Surcharge: [illegible: INR 14,???]',
    '',
    'Line Item 2: Optional Monsoon Tarpaulin Protection',
    'Status: Proposal requested by warehouse email; not formally confirmed.',
    '',
    'Claimed Total Payable: INR 1,92,000 (DISPUTED BY CLAIMANT)',
    'Note: Claimant alleges agreed freight was INR 18,500 per container under Clause 2.4,',
    'yielding INR 74,000 before GST, contradicting this supplemental invoice total.',
    '',
    'Page 1 of 1',
  ];
  let y = 650;
  for (const line of lines) {
    p.drawText(line, { x: 48, y, size: 10.5, font: line.startsWith('INVOICE') || line.startsWith('Claimed') ? bold : body, color: rgb(0.15, 0.17, 0.16) });
    y -= 24;
  }
  return Buffer.from(await pdf.save());
}

export async function loadFictionalSampleCaseForUser(userId: string): Promise<CaseRecord> {
  const db = readDb();

  // If user already loaded sample case, return existing copy
  const existing = db.cases.find((c) => c.ownerId === userId && c.isSample);
  if (existing) return existing;

  const now = new Date().toISOString();
  const sampleCase: CaseRecord = {
    id: newId(),
    ownerId: userId,
    title: 'Arvind Textiles v. Kaveri Logistics Pvt. Ltd.',
    matterNumber: 'ARB/MUM/2024/118',
    jurisdiction: 'India — Mumbai (Commercial Arbitration)',
    courtOrForum: 'Sole Arbitrator, Mumbai Seat',
    description:
      'Fictional commercial arbitration sample matter featuring contradictory freight invoices, an unsigned addendum, monsoon force-majeure notice dispute, noisy OCR artifacts, and Indian Contract Act notes.',
    dateFrom: '2024-01-01',
    dateTo: '2025-03-31',
    isSample: true,
    createdAt: now,
    updatedAt: now,
  };

  db.cases.unshift(sampleCase);
  db.caseMembers.push({ caseId: sampleCase.id, userId, role: 'owner' });

  const colContracts = { id: newId(), caseId: sampleCase.id, name: 'Contracts & Addenda', description: 'Primary supply agreement and proposed revisions', createdAt: now };
  const colEvidence = { id: newId(), caseId: sampleCase.id, name: 'Disputed Evidence & Scans', description: 'Noisy invoice scans and hearing transcript', createdAt: now };
  const colLaw = { id: newId(), caseId: sampleCase.id, name: 'Indian Law Notes', description: 'Statutory principles for research & student review', createdAt: now };
  db.collections.push(colContracts, colEvidence, colLaw);
  saveDb(db);

  // 1. Master Supply Agreement PDF
  const agreementPdf = await buildSampleAgreementPdf();
  const src1Id = newId();
  savePrivateBinaryFile(sampleCase.id, src1Id, 1, 'master_supply_agreement_2024.pdf', agreementPdf);
  const src1: SourceRecord = {
    id: src1Id,
    caseId: sampleCase.id,
    collectionId: colContracts.id,
    uploadedBy: userId,
    title: 'Master Supply & Logistics Agreement (2024)',
    fileName: 'master_supply_agreement_2024.pdf',
    docType: 'agreement',
    originKind: 'sample',
    jurisdiction: 'India — Mumbai',
    docDate: '2024-01-12',
    tags: ['contract', 'liability-cap', 'freight', 'signed'],
    mimeType: 'application/pdf',
    fileSizeBytes: agreementPdf.byteLength,
    sha256Hash: computeSha256(agreementPdf),
    currentVersion: 1,
    pageCount: 2,
    signatureStatus: 'signed_verified',
    status: 'queued',
    approvalStatus: 'approved',
    selectedForChat: true,
    createdAt: now,
    updatedAt: now,
    hasBinaryFile: true,
  };

  // 2. Noisy Scanned Invoice PDF (with missing unit price + watermark + contradictory amount!)
  const invoicePdf = await buildNoisyInvoicePdf();
  const src2Id = newId();
  savePrivateBinaryFile(sampleCase.id, src2Id, 1, 'noisy_invoice_kl_0892.pdf', invoicePdf);
  const src2: SourceRecord = {
    id: src2Id,
    caseId: sampleCase.id,
    collectionId: colEvidence.id,
    uploadedBy: userId,
    title: 'Scanned Invoice KL/2024/0892 (Noisy OCR)',
    fileName: 'noisy_invoice_kl_0892.pdf',
    docType: 'case_record',
    originKind: 'sample',
    jurisdiction: 'India — Mumbai',
    docDate: '2024-08-29',
    tags: ['invoice', 'disputed', 'noisy-scan', 'contradiction'],
    mimeType: 'application/pdf',
    fileSizeBytes: invoicePdf.byteLength,
    sha256Hash: computeSha256(invoicePdf),
    currentVersion: 1,
    pageCount: 1,
    signatureStatus: 'not_applicable',
    status: 'queued',
    approvalStatus: 'approved',
    selectedForChat: true,
    createdAt: now,
    updatedAt: now,
    hasBinaryFile: true,
  };

  // 3. Unsigned Addendum (tests never inferring signature!)
  const addendumText = `DRAFT ADDENDUM NO. 1 — PROPOSED FREIGHT REVISION
Date: 15 July 2024
Status: DRAFT FOR DISCUSSION ONLY — UNSIGNED

Proposal: The parties discuss revising the Surat to Nhava Sheva base freight from INR 18,500 per container to INR 29,000 per container effective 1 August 2024, citing monsoon highway diversions.

Note on Liability Cap: Claimant has NOT agreed to remove the Clause 4.2 gross negligence carve-out. This addendum remains a proposal only.

Execution:
For Arvind Textiles LLP: ____________________
Authorised Signatory (UNSIGNED — [pending signature])

For Kaveri Logistics Pvt. Ltd.: ____________________
Authorised Signatory (UNSIGNED — [pending signature])`;

  const src3Id = newId();
  const src3: SourceRecord = {
    id: src3Id,
    caseId: sampleCase.id,
    collectionId: colContracts.id,
    uploadedBy: userId,
    title: 'Unsigned Addendum No. 1 (Proposed Rate Revision)',
    fileName: 'unsigned_addendum_1.txt',
    docType: 'agreement',
    originKind: 'sample',
    jurisdiction: 'India — Mumbai',
    docDate: '2024-07-15',
    tags: ['unsigned', 'proposal', 'contradiction'],
    mimeType: 'text/plain',
    fileSizeBytes: Buffer.byteLength(addendumText, 'utf8'),
    sha256Hash: computeSha256(addendumText),
    currentVersion: 1,
    pageCount: 1,
    signatureStatus: 'unsigned',
    status: 'queued',
    approvalStatus: 'approved',
    selectedForChat: true,
    createdAt: now,
    updatedAt: now,
    hasBinaryFile: false,
  };

  // 4. Hearing Transcript with timestamps (contradicts notice timing!)
  const transcriptText = `[00:12] Arbitrator: Ms. Kulkarni, when did Kaveri Logistics first send written force majeure notice regarding the August 2024 Surat flooding?
[00:28] Witness (Meera Kulkarni, Respondent): Our operations manager sent a WhatsApp message on 19 August 2024, and a formal email on 22 August 2024. The storm closed the highway on 17 August 2024.
[00:54] Claimant Counsel: We put on record that Clause 6.1 required written notice within 48 hours of the qualifying event. A formal email five days later is outside the 48-hour period, and Respondent's pleading alleges notice was sent on 18 August 2024.
[01:18] Witness (Meera Kulkarni): I have not seen the 18 August record in our mail server; the formal notice I verified is dated 22 August 2024.`;

  const src4Id = newId();
  const src4: SourceRecord = {
    id: src4Id,
    caseId: sampleCase.id,
    collectionId: colEvidence.id,
    uploadedBy: userId,
    title: 'Tribunal Hearing Transcript (Cross-Examination Excerpt)',
    fileName: 'hearing_transcript_excerpt.txt',
    docType: 'transcript',
    originKind: 'sample',
    jurisdiction: 'India — Mumbai',
    docDate: '2024-11-08',
    tags: ['transcript', 'force-majeure', 'date-conflict'],
    mimeType: 'text/plain',
    fileSizeBytes: Buffer.byteLength(transcriptText, 'utf8'),
    sha256Hash: computeSha256(transcriptText),
    currentVersion: 1,
    pageCount: 1,
    signatureStatus: 'not_applicable',
    status: 'queued',
    approvalStatus: 'approved',
    selectedForChat: true,
    createdAt: now,
    updatedAt: now,
    hasBinaryFile: false,
  };

  // 5. Indian Contract Act Study Note (student explanation mode)
  const lawNoteText = `INDIAN CONTRACT ACT, 1872 — STUDY NOTE (SECTIONS 73 & 74)
Jurisdiction: India (Statutory Reference Summary — verify against Bare Act before court filing)

Section 73 (Compensation for loss or damage caused by breach of contract):
When a contract has been broken, the party who suffers by such breach is entitled to receive compensation for any loss or damage caused to him which naturally arose in the usual course of things from such breach, or which the parties knew when making the contract to be likely to result. Compensation is not given for remote or indirect loss.

Section 74 (Penalty / Liquidated Damages):
When a sum is named in the contract as the amount to be paid in case of breach, the complaining party is entitled to reasonable compensation not exceeding the amount named, even without strict proof of every rupee where loss is inherently difficult to quantify.

Note on Force Majeure:
Express force majeure clauses in commercial agreements are interpreted strictly according to their wording and notice conditions under Section 32 of the Indian Contract Act, rather than automatically invoking Section 56 frustration unless the contract itself becomes impossible.`;

  const src5Id = newId();
  const src5: SourceRecord = {
    id: src5Id,
    caseId: sampleCase.id,
    collectionId: colLaw.id,
    uploadedBy: userId,
    title: 'Indian Contract Act Study Note (Sections 32, 56, 73, 74)',
    fileName: 'indian_contract_act_note.md',
    docType: 'legislation',
    originKind: 'sample',
    jurisdiction: 'India',
    docDate: '2024-02-01',
    tags: ['student-note', 'damages', 'force-majeure'],
    mimeType: 'text/markdown',
    fileSizeBytes: Buffer.byteLength(lawNoteText, 'utf8'),
    sha256Hash: computeSha256(lawNoteText),
    currentVersion: 1,
    pageCount: 1,
    signatureStatus: 'not_applicable',
    status: 'queued',
    approvalStatus: 'approved',
    selectedForChat: true,
    createdAt: now,
    updatedAt: now,
    hasBinaryFile: false,
  };

  const d2 = readDb();
  d2.sources.push(src1, src2, src3, src4, src5);
  d2.sourceVersions.push(
    { id: newId(), sourceId: src3Id, versionNumber: 1, rawText: addendumText, cleanedText: addendumText, changeSummary: 'Initial draft addendum', createdAt: now },
    { id: newId(), sourceId: src4Id, versionNumber: 1, rawText: transcriptText, cleanedText: transcriptText, changeSummary: 'Initial hearing transcript excerpt', createdAt: now },
    { id: newId(), sourceId: src5Id, versionNumber: 1, rawText: lawNoteText, cleanedText: lawNoteText, changeSummary: 'Initial Indian law reference note', createdAt: now }
  );
  saveDb(d2);

  // Ingest all 5 sample sources cleanly so the user immediately sees Ready / Review badges and citations!
  for (const s of [src1, src2, src3, src4, src5]) {
    const job = enqueueIngestionJob(sampleCase.id, s.id, s.title, 'ingest');
    await runIngestionJob(job.id);
  }

  // Add default research templates for the sample case
  const d3 = readDb();
  if (!d3.templates.some((t) => t.userId === userId)) {
    d3.templates.push(
      {
        id: newId(),
        caseId: sampleCase.id,
        userId,
        name: 'Indian Arbitration Issue Matrix',
        mode: 'custom',
        promptBody:
          'Create a crisp table with columns: Issue, Claimant Position, Respondent Position, Supporting Clause/Exhibit, Contradiction or Gap.',
        createdAt: now,
      },
      {
        id: newId(),
        caseId: sampleCase.id,
        userId,
        name: 'Exam Brief (FIRAC Format)',
        mode: 'student_explanation',
        promptBody:
          'Present the matter in clear FIRAC format (Facts, Issue, Rule, Application, Conclusion) suitable for an LL.B. student exam.',
        createdAt: now,
      }
    );
    saveDb(d3);
  }

  return sampleCase;
}
