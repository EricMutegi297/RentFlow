import { createWorker } from 'tesseract.js';

type EnglishLanguageData = {
  langPath: string;
  gzip: boolean;
};

export type IdentityOcrStatus = 'likely_id' | 'manual_review' | 'not_scanned';
export type IdentityOcrResult = {
  status: IdentityOcrStatus;
  confidence?: number;
};

const englishLanguageData = require('@tesseract.js-data/eng') as EnglishLanguageData;
let queuedScan = Promise.resolve();

export function looksLikeKenyanIdentityCard(text: string) {
  const normalized = text.toLowerCase().replace(/[^a-z0-9]+/g, ' ');
  const hasIdentityLabel = /\b(identity card|national identity|id number|id no)\b/.test(normalized);
  const hasKenyanIssuer = /\brepublic of kenya\b/.test(normalized);
  const hasIdNumber = /\b\d{7,9}\b/.test(normalized);
  return hasIdentityLabel && (hasKenyanIssuer || hasIdNumber);
}

async function scanImage(buffer: Buffer): Promise<IdentityOcrResult> {
  const worker = await createWorker('eng', 1, {
    langPath: englishLanguageData.langPath,
    gzip: englishLanguageData.gzip,
    cacheMethod: 'none',
    errorHandler: () => undefined
  });
  try {
    const { data } = await worker.recognize(buffer);
    return {
      status: looksLikeKenyanIdentityCard(data.text) ? 'likely_id' : 'manual_review',
      confidence: Number.isFinite(data.confidence) ? Math.round(data.confidence) : undefined
    };
  } finally {
    await worker.terminate();
  }
}

export function inspectIdentityDocument(buffer: Buffer, mimeType: string): Promise<IdentityOcrResult> {
  if (mimeType === 'application/pdf') {
    return Promise.resolve({ status: 'not_scanned' });
  }

  const result = queuedScan.then(() => scanImage(buffer));
  queuedScan = result.then(() => undefined, () => undefined);
  return result;
}
