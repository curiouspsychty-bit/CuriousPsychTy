import crypto from 'crypto';
import dns from 'dns/promises';
import fs from 'fs';
import net from 'net';
import path from 'path';
import { Type } from '@google/genai';
import JSZip from 'jszip';
import type {
  ReferenceCategory,
  ReferenceItem,
  ReferencePreviewKind,
  ReferenceProcessingStatus,
} from '../src/types/studio.ts';
import {
  FREE_TIER_TEXT_MODELS,
  UPLOADS_DIR,
  ensureMediaDirSafe,
  ensureStorageDirs,
  executeWithGeminiFailover,
  getGeminiClientForRole,
  withGeminiRetry,
} from './aiService.ts';

export interface SupportedFormatSpec {
  ext: string;
  mime: string;
  category: ReferenceCategory;
  previewKind: ReferencePreviewKind;
  label: string;
  folderLabel: string;
}

const BLOCKED_EXECUTABLE_EXTENSIONS = new Set([
  '.exe',
  '.bat',
  '.cmd',
  '.sh',
  '.msi',
  '.dll',
  '.scr',
  '.vbs',
  '.ps1',
  '.app',
  '.com',
  '.pif',
  '.jar',
]);

export const SUPPORTED_REFERENCE_FORMATS: Record<string, SupportedFormatSpec> = {
  // Documents
  '.pdf': { ext: '.pdf', mime: 'application/pdf', category: 'Research Documents', previewKind: 'pdf', label: 'PDF Document', folderLabel: 'PDF' },
  '.doc': { ext: '.doc', mime: 'application/msword', category: 'Research Documents', previewKind: 'office', label: 'Word Document (.doc)', folderLabel: 'DOC' },
  '.docx': {
    ext: '.docx',
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    category: 'Research Documents',
    previewKind: 'office',
    label: 'Word Document (.docx)',
    folderLabel: 'DOCX',
  },
  '.txt': { ext: '.txt', mime: 'text/plain', category: 'Transcripts', previewKind: 'text', label: 'Text File', folderLabel: 'TXT' },
  '.md': { ext: '.md', mime: 'text/markdown', category: 'Articles', previewKind: 'text', label: 'Markdown', folderLabel: 'MD' },
  '.rtf': { ext: '.rtf', mime: 'application/rtf', category: 'Research Documents', previewKind: 'text', label: 'Rich Text (.rtf)', folderLabel: 'RTF' },

  // Images
  '.png': { ext: '.png', mime: 'image/png', category: 'Images', previewKind: 'image', label: 'PNG Image', folderLabel: 'PNG' },
  '.jpg': { ext: '.jpg', mime: 'image/jpeg', category: 'Images', previewKind: 'image', label: 'JPEG Image', folderLabel: 'JPG' },
  '.jpeg': { ext: '.jpeg', mime: 'image/jpeg', category: 'Images', previewKind: 'image', label: 'JPEG Image', folderLabel: 'JPEG' },
  '.webp': { ext: '.webp', mime: 'image/webp', category: 'Images', previewKind: 'image', label: 'WebP Image', folderLabel: 'WEBP' },
  '.gif': { ext: '.gif', mime: 'image/gif', category: 'Images', previewKind: 'image', label: 'GIF Image', folderLabel: 'GIF' },
  '.svg': { ext: '.svg', mime: 'image/svg+xml', category: 'Images', previewKind: 'image', label: 'SVG Vector', folderLabel: 'SVG' },

  // Audio
  '.mp3': { ext: '.mp3', mime: 'audio/mp3', category: 'Audio', previewKind: 'audio', label: 'MP3 Audio', folderLabel: 'MP3' },
  '.wav': { ext: '.wav', mime: 'audio/wav', category: 'Audio', previewKind: 'audio', label: 'WAV Audio', folderLabel: 'WAV' },
  '.m4a': { ext: '.m4a', mime: 'audio/mp4', category: 'Audio', previewKind: 'audio', label: 'M4A Audio', folderLabel: 'M4A' },
  '.aac': { ext: '.aac', mime: 'audio/aac', category: 'Audio', previewKind: 'audio', label: 'AAC Audio', folderLabel: 'AAC' },
  '.ogg': { ext: '.ogg', mime: 'audio/ogg', category: 'Audio', previewKind: 'audio', label: 'OGG Audio', folderLabel: 'OGG' },

  // Videos
  '.mp4': { ext: '.mp4', mime: 'video/mp4', category: 'Videos', previewKind: 'video', label: 'MP4 Video', folderLabel: 'MP4' },
  '.mov': { ext: '.mov', mime: 'video/quicktime', category: 'Videos', previewKind: 'video', label: 'MOV Video', folderLabel: 'MOV' },
  '.webm': { ext: '.webm', mime: 'video/webm', category: 'Videos', previewKind: 'video', label: 'WebM Video', folderLabel: 'WEBM' },
  '.avi': { ext: '.avi', mime: 'video/x-msvideo', category: 'Videos', previewKind: 'video', label: 'AVI Video', folderLabel: 'AVI' },
  '.mkv': { ext: '.mkv', mime: 'video/x-matroska', category: 'Videos', previewKind: 'video', label: 'MKV Video', folderLabel: 'MKV' },

  // Presentations
  '.ppt': { ext: '.ppt', mime: 'application/vnd.ms-powerpoint', category: 'Presentations', previewKind: 'office', label: 'PowerPoint (.ppt)', folderLabel: 'PPT' },
  '.pptx': {
    ext: '.pptx',
    mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    category: 'Presentations',
    previewKind: 'office',
    label: 'PowerPoint (.pptx)',
    folderLabel: 'PPTX',
  },

  // Spreadsheets
  '.xls': { ext: '.xls', mime: 'application/vnd.ms-excel', category: 'Spreadsheets', previewKind: 'office', label: 'Excel (.xls)', folderLabel: 'XLS' },
  '.xlsx': {
    ext: '.xlsx',
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    category: 'Spreadsheets',
    previewKind: 'office',
    label: 'Excel (.xlsx)',
    folderLabel: 'XLSX',
  },
  '.csv': { ext: '.csv', mime: 'text/csv', category: 'Spreadsheets', previewKind: 'text', label: 'CSV Spreadsheet', folderLabel: 'CSV' },

  // 3D Models
  '.glb': { ext: '.glb', mime: 'model/gltf-binary', category: '3D Models', previewKind: '3d', label: 'GLB 3D Model', folderLabel: 'GLB' },
  '.gltf': { ext: '.gltf', mime: 'model/gltf+json', category: '3D Models', previewKind: '3d', label: 'GLTF 3D Model', folderLabel: 'GLTF' },
  '.obj': { ext: '.obj', mime: 'text/plain', category: '3D Models', previewKind: '3d', label: 'OBJ 3D Model', folderLabel: 'OBJ' },
  '.fbx': { ext: '.fbx', mime: 'application/octet-stream', category: '3D Models', previewKind: '3d', label: 'FBX 3D Model', folderLabel: 'FBX' },

  // Web & Code
  '.html': { ext: '.html', mime: 'text/html', category: 'Code & Web', previewKind: 'code', label: 'HTML File', folderLabel: 'HTML' },
  '.htm': { ext: '.htm', mime: 'text/html', category: 'Code & Web', previewKind: 'code', label: 'HTM File', folderLabel: 'HTM' },
  '.css': { ext: '.css', mime: 'text/css', category: 'Code & Web', previewKind: 'code', label: 'CSS Stylesheet', folderLabel: 'CSS' },
  '.js': { ext: '.js', mime: 'text/javascript', category: 'Code & Web', previewKind: 'code', label: 'JavaScript', folderLabel: 'JS' },
  '.json': { ext: '.json', mime: 'application/json', category: 'Code & Web', previewKind: 'code', label: 'JSON Data', folderLabel: 'JSON' },
  '.xml': { ext: '.xml', mime: 'application/xml', category: 'Code & Web', previewKind: 'code', label: 'XML Document', folderLabel: 'XML' },
};

export function getSupportedExtensionList(): string[] {
  return Object.keys(SUPPORTED_REFERENCE_FORMATS);
}

function buildGenericSafeFormatSpec(ext: string, originalName: string): SupportedFormatSpec {
  const cleanExt = ext || '.bin';
  const upper = cleanExt.replace(/^\./, '').toUpperCase() || 'FILE';
  return {
    ext: cleanExt,
    mime: 'application/octet-stream',
    category: 'Other References',
    previewKind: 'other',
    label: `${upper} File (${originalName})`,
    folderLabel: upper,
  };
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCharCode(Number(dec)));
}

function stripHtmlToReadableText(html: string): string {
  return decodeXmlEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<\/(p|div|h[1-6]|li|tr|br|section|article)>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/[ \t]+/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
  );
}

function stripRtfToText(rtf: string): string {
  return rtf
    .replace(/\{\\\*[\s\S]*?\}/g, ' ')
    .replace(/\\par[d]?/g, '\n')
    .replace(/\\tab/g, '\t')
    .replace(/\\'[0-9a-fA-F]{2}/g, ' ')
    .replace(/\\[a-zA-Z]+-?\d* ?/g, '')
    .replace(/[{}]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractLegacyBinaryReadableStrings(buffer: Buffer): string {
  const asciiMatches = buffer.toString('latin1').match(/[\x20-\x7E\n\r\t]{6,}/g) ?? [];
  const filtered = asciiMatches
    .map((s) => s.trim())
    .filter((s) => /[a-zA-Z]{3,}/.test(s) && !/^(Microsoft|Root Entry|Word\.Document|PowerPoint|Workbook)/i.test(s));
  const unique = Array.from(new Set(filtered));
  return unique.join('\n').slice(0, 25000);
}

async function extractDocxText(buffer: Buffer): Promise<string> {
  const zip = await JSZip.loadAsync(buffer);
  const docFile = zip.file('word/document.xml');
  if (!docFile) throw new Error('word/document.xml not found inside DOCX archive.');
  const xml = await docFile.async('string');
  const paragraphs = xml
    .replace(/<\/w:p>/g, '\n')
    .replace(/<w:tab[^>]*\/>/g, '\t')
    .replace(/<[^>]+>/g, '')
    .replace(/\n{3,}/g, '\n\n');
  return decodeXmlEntities(paragraphs).trim();
}

async function extractPptxText(buffer: Buffer): Promise<string> {
  const zip = await JSZip.loadAsync(buffer);
  const slideNames = Object.keys(zip.files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
    .sort((a, b) => {
      const nA = Number(a.match(/\d+/)?.[0] || 0);
      const nB = Number(b.match(/\d+/)?.[0] || 0);
      return nA - nB;
    });

  if (slideNames.length === 0) {
    throw new Error('No slides found inside PPTX archive.');
  }

  const sections: string[] = [];
  for (const slideName of slideNames) {
    const num = slideName.match(/\d+/)?.[0] || '?';
    const xml = await zip.file(slideName)!.async('string');
    const text = decodeXmlEntities(
      xml
        .replace(/<\/a:p>/g, '\n')
        .replace(/<[^>]+>/g, ' ')
        .replace(/[ \t]+/g, ' ')
        .replace(/\n{2,}/g, '\n')
        .trim()
    );

    const noteName = `ppt/notesSlides/notesSlide${num}.xml`;
    let notesText = '';
    if (zip.file(noteName)) {
      const noteXml = await zip.file(noteName)!.async('string');
      notesText = decodeXmlEntities(
        noteXml.replace(/<\/a:p>/g, '\n').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
      );
    }

    sections.push(
      `[Slide ${num}]\n${text || '(No slide text)'}${notesText ? `\nSpeaker Notes: ${notesText}` : ''}`
    );
  }
  return sections.join('\n\n');
}

async function extractXlsxText(buffer: Buffer): Promise<string> {
  const zip = await JSZip.loadAsync(buffer);
  const sharedStrings: string[] = [];
  const sharedFile = zip.file('xl/sharedStrings.xml');
  if (sharedFile) {
    const ssXml = await sharedFile.async('string');
    const siMatches = ssXml.match(/<si[\s\S]*?<\/si>/g) ?? [];
    for (const si of siMatches) {
      sharedStrings.push(decodeXmlEntities(si.replace(/<[^>]+>/g, '').trim()));
    }
  }

  const sheetNames = Object.keys(zip.files)
    .filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(name))
    .sort((a, b) => {
      const nA = Number(a.match(/\d+/)?.[0] || 0);
      const nB = Number(b.match(/\d+/)?.[0] || 0);
      return nA - nB;
    });

  if (sheetNames.length === 0) {
    throw new Error('No worksheet XML files found inside XLSX archive.');
  }

  const out: string[] = [];
  for (const sName of sheetNames) {
    const sheetXml = await zip.file(sName)!.async('string');
    const rowMatches = sheetXml.match(/<row[\s\S]*?<\/row>/g) ?? [];
    const rowsText: string[] = [];
    for (const row of rowMatches.slice(0, 250)) {
      const cells = row.match(/<c[\s\S]*?<\/c>/g) ?? [];
      const rowVals: string[] = [];
      for (const cell of cells) {
        const isShared = /t="s"/.test(cell);
        const valMatch = cell.match(/<v>([\s\S]*?)<\/v>/) || cell.match(/<t[^>]*>([\s\S]*?)<\/t>/);
        if (!valMatch) continue;
        const rawVal = decodeXmlEntities(valMatch[1].trim());
        if (isShared) {
          const idx = Number(rawVal);
          rowVals.push(Number.isFinite(idx) && sharedStrings[idx] !== undefined ? sharedStrings[idx] : rawVal);
        } else {
          rowVals.push(rawVal);
        }
      }
      if (rowVals.length > 0) rowsText.push(rowVals.join(' | '));
    }
    out.push(`[${path.basename(sName, '.xml').toUpperCase()}]\n${rowsText.join('\n')}`);
  }
  return out.join('\n\n');
}

async function uploadAndProcessWithGeminiFileApi(params: {
  filePath: string;
  mimeType: string;
  displayName: string;
  model: string;
  prompt: string;
  role: 'analysis' | 'assistant';
}): Promise<string> {
  const { ai, credential } = getGeminiClientForRole(params.role);
  if (!ai) {
    throw new Error(credential.error || 'Gemini API key is not configured for multimodal extraction.');
  }

  const uploaded = await ai.files.upload({
    file: params.filePath,
    config: {
      mimeType: params.mimeType,
      displayName: params.displayName,
    },
  });

  try {
    let current = uploaded;
    const deadline = Date.now() + 90_000;
    while (current.state === 'PROCESSING' && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 2000));
      current = await ai.files.get({ name: current.name! });
    }
    if (current.state === 'FAILED') {
      throw new Error('Gemini File API failed while processing this media file.');
    }

    const response = await withGeminiRetry(() =>
      ai.models.generateContent({
        model: params.model,
        contents: [
          {
            fileData: {
              fileUri: current.uri!,
              mimeType: current.mimeType || params.mimeType,
            },
          },
          { text: params.prompt },
        ],
      })
    );

    return (response.text ?? '').trim();
  } finally {
    if (uploaded.name) {
      ai.files.delete({ name: uploaded.name }).catch(() => {
        // Ignore cleanup failure
      });
    }
  }
}

export async function generateAiReferenceTitleAndLabel(params: {
  fileName?: string;
  url?: string;
  mimeType?: string;
  defaultTitle: string;
  defaultLabel: string;
  category: ReferenceCategory;
  extractedText?: string;
  description?: string;
}): Promise<{ title: string; label: string; tags: string[] }> {
  const { ai } = getGeminiClientForRole('analysis');
  if (!ai) {
    return { title: params.defaultTitle, label: params.defaultLabel, tags: [] };
  }

  try {
    const contextSnippet = [
      params.fileName ? `Filename: ${params.fileName}` : '',
      params.url ? `Source URL: ${params.url}` : '',
      params.mimeType ? `MIME type: ${params.mimeType}` : '',
      `Default format label: ${params.defaultLabel}`,
      `Category: ${params.category}`,
      params.description ? `Verified metadata summary: ${params.description.slice(0, 400)}` : '',
      params.extractedText ? `Verified extracted snippet:\n${params.extractedText.slice(0, 1200)}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const { result: resp } = await executeWithGeminiFailover(
      'analysis',
      FREE_TIER_TEXT_MODELS,
      (client, model) =>
        client.models.generateContent({
          model,
          contents: `Generate a concise, recognizable folder entry title and format/source label using ONLY the verified metadata/content below. NEVER invent facts not present.\n\nRules:\n- title: 2 to 6 words, Title Case, no extension suffix (e.g. "Psychology Notes", "The Psychology of Human Behavior", "Cinematic Camera Movement").\n- label: short source/type label (e.g. "PDF", "YouTube", "MP4", "PNG", "MP3", "GLB", "Article", "DOCX").\n- tags: 2 to 4 concise tags grounded strictly in the provided text/metadata.\n\n${contextSnippet}`,
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING },
                label: { type: Type.STRING },
                tags: { type: Type.ARRAY, items: { type: Type.STRING } },
              },
              required: ['title', 'label'],
            },
          },
        })
    );

    const raw = (resp.text ?? '').trim();
    if (!raw) {
      return { title: params.defaultTitle, label: params.defaultLabel, tags: [] };
    }
    const parsed = JSON.parse(raw) as { title?: string; label?: string; tags?: string[] };
    const cleanTitle = (parsed.title || '').trim().slice(0, 80);
    const cleanLabel = (parsed.label || '').trim().slice(0, 24);
    const cleanTags = Array.isArray(parsed.tags)
      ? parsed.tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 5)
      : [];

    return {
      title: cleanTitle || params.defaultTitle,
      label: cleanLabel || params.defaultLabel,
      tags: cleanTags,
    };
  } catch {
    return { title: params.defaultTitle, label: params.defaultLabel, tags: [] };
  }
}

async function extractFilePayload(params: {
  ext: string;
  spec: SupportedFormatSpec;
  originalName: string;
  buffer: Buffer;
  size: number;
  targetPath: string;
  skipAiExtraction?: boolean;
  report: (stage: string) => void;
}): Promise<{
  processingStatus: ReferenceProcessingStatus;
  processingError?: string;
  extractedContent: string;
  aiAnalysis: string;
  description: string;
  transcript: string;
  previewSupported: boolean;
  limitationReason?: string;
}> {
  const { ext, spec } = params;
  let processingStatus: ReferenceProcessingStatus = 'ready';
  let processingError: string | undefined;
  let extractedContent = '';
  let aiAnalysis = '';
  let description = '';
  let transcript = '';
  let previewSupported = true;
  let limitationReason: string | undefined;

  if (params.skipAiExtraction) {
    previewSupported = ['image', 'audio', 'video', 'pdf', 'text', 'code'].includes(spec.previewKind);
    if (!previewSupported) {
      limitationReason =
        spec.previewKind === '3d'
          ? '3D model stored safely in Reference Library. Download to inspect in an external 3D viewer.'
          : 'File stored safely in Reference Library for download and project linking.';
    }
    return {
      processingStatus: 'ready',
      extractedContent: '',
      aiAnalysis: '',
      description: `${spec.label} stored (${Math.max(1, Math.round(params.size / 1024))} KB).`,
      transcript: '',
      previewSupported,
      limitationReason,
    };
  }

  try {
    if (['.txt', '.md', '.csv', '.json', '.xml', '.css', '.js', '.obj'].includes(ext)) {
      const rawText = params.buffer.toString('utf-8').trim();
      extractedContent = rawText.slice(0, 60000);
      transcript = ext === '.txt' || ext === '.md' ? extractedContent : '';
      description = `${spec.label} (${Math.max(1, Math.round(params.size / 1024))} KB) — extracted ${extractedContent.length.toLocaleString()} characters.`;
      if (ext === '.obj') {
        previewSupported = false;
        limitationReason = '3D OBJ mesh metadata & vertex headers stored; download file for full 3D viewport rendering.';
      }
    } else if (ext === '.gltf') {
      const rawText = params.buffer.toString('utf-8').trim();
      extractedContent = rawText.slice(0, 30000);
      previewSupported = false;
      limitationReason = 'GLTF 3D scene stored safely; inline 3D WebGL inspection is unavailable—download to open in Blender or a 3D viewer.';
      description = `${spec.label} (${Math.max(1, Math.round(params.size / 1024))} KB).`;
    } else if (ext === '.glb' || ext === '.fbx') {
      previewSupported = false;
      limitationReason = `${spec.folderLabel} 3D binary model preserved cleanly. Inline 3D viewport rendering is not enabled for binary meshes; download or link to a project anytime.`;
      description = `${spec.label} (${Math.max(1, Math.round(params.size / 1024))} KB).`;
    } else if (ext === '.html' || ext === '.htm') {
      const rawHtml = params.buffer.toString('utf-8');
      extractedContent = stripHtmlToReadableText(rawHtml).slice(0, 60000);
      description = `${spec.label} parsed into readable text (${extractedContent.length.toLocaleString()} chars).`;
    } else if (ext === '.rtf') {
      extractedContent = stripRtfToText(params.buffer.toString('utf-8')).slice(0, 60000);
      description = `${spec.label} converted to readable text.`;
    } else if (ext === '.svg') {
      const svgText = params.buffer.toString('utf-8');
      extractedContent = svgText.slice(0, 30000);
      description = `SVG vector asset (${Math.max(1, Math.round(params.size / 1024))} KB).`;
    } else if (ext === '.docx') {
      extractedContent = (await extractDocxText(params.buffer)).slice(0, 60000);
      description = `Word document extracted (${extractedContent.split(/\s+/).filter(Boolean).length.toLocaleString()} words).`;
    } else if (ext === '.pptx') {
      extractedContent = (await extractPptxText(params.buffer)).slice(0, 60000);
      description = 'PowerPoint presentation extracted across slides and speaker notes.';
    } else if (ext === '.xlsx') {
      extractedContent = (await extractXlsxText(params.buffer)).slice(0, 60000);
      description = 'Excel workbook extracted into structured sheet rows.';
    } else if (ext === '.doc' || ext === '.ppt' || ext === '.xls') {
      extractedContent = extractLegacyBinaryReadableStrings(params.buffer);
      previewSupported = Boolean(extractedContent);
      limitationReason = `Legacy ${ext.toUpperCase()} binary format stored; convert to ${ext}x for complete structured preview.`;
      description = extractedContent
        ? `Legacy Office file (${ext.toUpperCase()}) text segments extracted.`
        : `Legacy Office file (${ext.toUpperCase()}) stored.`;
    } else if (ext === '.pdf') {
      params.report('Analyzing content');
      const { ai, credential } = getGeminiClientForRole('analysis');
      if (ai) {
        if (params.size <= 18 * 1024 * 1024) {
          const { result: resp } = await executeWithGeminiFailover(
            'analysis',
            FREE_TIER_TEXT_MODELS,
            (client, activeModel) =>
              client.models.generateContent({
                model: activeModel,
                contents: {
                  parts: [
                    {
                      inlineData: {
                        mimeType: 'application/pdf',
                        data: params.buffer.toString('base64'),
                      },
                    },
                    {
                      text: 'Extract the readable text, core psychological concepts, structure/headings, and key takeaways from this PDF document cleanly so an AI writing assistant can reference it accurately.',
                    },
                  ],
                },
              })
          );
          extractedContent = (resp.text ?? '').trim();
        } else {
          extractedContent = await uploadAndProcessWithGeminiFileApi({
            filePath: params.targetPath,
            mimeType: 'application/pdf',
            displayName: params.originalName,
            model: 'gemini-4-hydrogen',
            prompt:
              'Extract the readable text, core psychological concepts, structure/headings, and key takeaways from this PDF document cleanly.',
            role: 'analysis',
          });
        }
        description = extractedContent
          ? `PDF analyzed and extracted via Gemini (${extractedContent.split(/\s+/).filter(Boolean).length.toLocaleString()} words).`
          : 'PDF stored (empty text extraction).';
      } else {
        extractedContent = extractLegacyBinaryReadableStrings(params.buffer);
        processingStatus = 'error';
        processingError = credential.error || 'Gemini API unavailable for full PDF parsing; basic text scan stored.';
        description = 'PDF uploaded with fallback scan.';
      }
    } else if (['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(ext)) {
      params.report('Analyzing content');
      const { ai, credential } = getGeminiClientForRole('analysis');
      if (ai && ['.png', '.jpg', '.jpeg', '.webp'].includes(ext) && params.size <= 18 * 1024 * 1024) {
        const { result: resp } = await executeWithGeminiFailover(
          'analysis',
          FREE_TIER_TEXT_MODELS,
          (client, activeModel) =>
            client.models.generateContent({
              model: activeModel,
              contents: {
                parts: [
                  {
                    inlineData: {
                      mimeType: spec.mime,
                      data: params.buffer.toString('base64'),
                    },
                  },
                  {
                    text: 'Analyze this reference image for CuriousPsychty (minimalist psychology creator studio). Describe: 1) Visual subject & composition, 2) Lighting, contrast & mood, 3) Any visible text/typography, 4) Psychological or creative storytelling takeaways.',
                  },
                ],
              },
            })
        );
        aiAnalysis = (resp.text ?? '').trim();
        extractedContent = aiAnalysis;
        description = aiAnalysis.split('\n')[0]?.slice(0, 220) || 'Image reference analyzed via Gemini Vision.';
      } else {
        description = `${spec.label} uploaded (${Math.max(1, Math.round(params.size / 1024))} KB).`;
        if (!ai) processingError = credential.error;
      }
    } else if (['.mp3', '.wav', '.m4a', '.aac', '.ogg'].includes(ext)) {
      params.report('Analyzing content');
      const { ai, credential } = getGeminiClientForRole('analysis');
      if (ai) {
        if (params.size <= 18 * 1024 * 1024) {
          const { result: resp } = await executeWithGeminiFailover(
            'analysis',
            ['gemini-3.5-transcribe', ...FREE_TIER_TEXT_MODELS],
            (client, activeModel) =>
              client.models.generateContent({
                model: activeModel,
                contents: {
                  parts: [
                    {
                      inlineData: {
                        mimeType: spec.mime,
                        data: params.buffer.toString('base64'),
                      },
                    },
                    { text: 'Transcribe this audio accurately. Preserve Taglish or English phrasing naturally.' },
                  ],
                },
              })
          );
          transcript = (resp.text ?? '').trim();
        } else {
          transcript = await uploadAndProcessWithGeminiFileApi({
            filePath: params.targetPath,
            mimeType: spec.mime,
            displayName: params.originalName,
            model: 'gemini-3.5-transcribe',
            prompt: 'Transcribe this audio accurately. Preserve Taglish or English phrasing naturally.',
            role: 'analysis',
          });
        }
        extractedContent = transcript;
        description = transcript
          ? `Audio transcribed via Gemini (${transcript.split(/\s+/).filter(Boolean).length.toLocaleString()} words).`
          : 'Audio uploaded (empty transcript returned).';
      } else {
        processingStatus = 'error';
        processingError = credential.error || 'Gemini API required for audio transcription.';
        description = `${spec.label} stored without transcription.`;
      }
    } else if (['.mp4', '.mov', '.webm', '.avi', '.mkv'].includes(ext)) {
      params.report('Analyzing content');
      const { ai, credential } = getGeminiClientForRole('analysis');
      const geminiVideoMime =
        ext === '.mp4' || ext === '.mov' || ext === '.webm' ? spec.mime : null;

      if (ai && geminiVideoMime) {
        const analysisText = await uploadAndProcessWithGeminiFileApi({
          filePath: targetPathFallback(params.targetPath),
          mimeType: geminiVideoMime,
          displayName: params.originalName,
          model: 'gemini-4-hydrogen',
          prompt:
            'Analyze this video reference for a CuriousPsychty creator: 1) Provide a clean spoken transcript/summary, 2) Key visual style, pacing, and hooks, 3) Core psychological or storytelling insights.',
          role: 'analysis',
        });
        extractedContent = analysisText;
        transcript = analysisText;
        aiAnalysis = analysisText;
        description = `Video processed & analyzed via Gemini (${analysisText.split(/\s+/).filter(Boolean).length.toLocaleString()} words extracted).`;
      } else {
        description = `${spec.label} uploaded (${(params.size / (1024 * 1024)).toFixed(2)} MB).`;
        if (!ai) {
          processingStatus = 'error';
          processingError = credential.error || 'Gemini API unavailable for video analysis.';
        } else if (!geminiVideoMime) {
          previewSupported = true;
          limitationReason = `Stored ${ext.toUpperCase()} video for download/playback; automated Gemini video parsing currently supports MP4, MOV, and WebM containers.`;
        }
      }
    } else {
      previewSupported = false;
      limitationReason = `File (${spec.folderLabel}) preserved safely in centralized storage. Inline preview and automated text extraction are unavailable for this format; download or link to a project anytime.`;
      description = `${spec.label} preserved in Reference Library (${Math.max(1, Math.round(params.size / 1024))} KB).`;
    }
  } catch (err) {
    processingStatus = 'error';
    processingError = (err as Error).message || 'File processing failed.';
    if (!description) {
      description = `${spec.label} uploaded, but content extraction encountered an error.`;
    }
  }

  return {
    processingStatus,
    processingError,
    extractedContent,
    aiAnalysis,
    description,
    transcript,
    previewSupported,
    limitationReason,
  };
}

function targetPathFallback(p: string): string {
  return p;
}

export async function processAndStoreUploadedFile(params: {
  originalName: string;
  tempPath?: string;
  buffer: Buffer;
  size: number;
  projectId?: string;
  sourceKind?: 'upload' | 'camera';
  fileHandlingMode?: 'ai_label_and_extract' | 'extract_only' | 'store_only';
  onProgress?: (stage: string) => void;
}): Promise<{ ok: true; item: ReferenceItem } | { ok: false; fileName: string; error: string }> {
  const report = (stage: string) => {
    try {
      params.onProgress?.(stage);
    } catch {
      // Ignore callback error
    }
  };

  report('Preparing file');
  const ext = path.extname(params.originalName).toLowerCase();
  if (BLOCKED_EXECUTABLE_EXTENSIONS.has(ext)) {
    return {
      ok: false,
      fileName: params.originalName,
      error: `Blocked potentially unsafe executable format "${ext}".`,
    };
  }

  const spec = SUPPORTED_REFERENCE_FORMATS[ext] ?? buildGenericSafeFormatSpec(ext, params.originalName);

  ensureStorageDirs();
  const safeBaseName = path
    .basename(params.originalName, ext)
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .slice(0, 60);
  const storedFileName = `ref_${Date.now()}_${crypto.randomBytes(5).toString('hex')}_${safeBaseName || 'file'}${ext}`;
  const targetPath = path.resolve(UPLOADS_DIR, storedFileName);
  ensureMediaDirSafe(UPLOADS_DIR, targetPath);

  fs.writeFileSync(targetPath, params.buffer);

  const fileUrl = `/api/media/uploads/${storedFileName}`;
  const now = new Date().toISOString();
  const baseTitle = path.basename(params.originalName, ext).replace(/[_-]+/g, ' ').trim() || params.originalName;
  const handling = params.fileHandlingMode ?? 'ai_label_and_extract';

  report(handling === 'store_only' ? 'Storing file' : 'Extracting content');

  const extracted = await extractFilePayload({
    ext,
    spec,
    originalName: params.originalName,
    buffer: params.buffer,
    size: params.size,
    targetPath,
    skipAiExtraction: handling === 'store_only',
    report,
  });

  let finalTitle = baseTitle;
  let finalLabel = spec.folderLabel;
  let aiTags: string[] = [];

  if (handling === 'ai_label_and_extract') {
    report('Generating AI title & label');
    const aiMeta = await generateAiReferenceTitleAndLabel({
      fileName: params.originalName,
      mimeType: spec.mime,
      defaultTitle: baseTitle,
      defaultLabel: spec.folderLabel,
      category: spec.category,
      extractedText: extracted.extractedContent,
      description: extracted.description,
    });
    finalTitle = aiMeta.title;
    finalLabel = aiMeta.label;
    aiTags = aiMeta.tags;
  }

  report('Saving to Reference Library');

  const item: ReferenceItem = {
    id: `ref_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
    projectId: params.projectId || undefined,
    title: finalTitle,
    url: '',
    creator: params.sourceKind === 'camera' ? 'Camera Capture' : 'Uploaded File',
    category: spec.category,
    description: extracted.description,
    transcript: extracted.transcript,
    imageUrl: spec.previewKind === 'image' ? fileUrl : undefined,
    notes: '',
    tags: Array.from(new Set([spec.folderLabel, spec.category, ...aiTags])),
    createdAt: now,
    updatedAt: now,
    fileName: params.originalName,
    fileType: spec.ext.replace('.', '').toUpperCase() || spec.folderLabel,
    folderLabel: finalLabel,
    aiSuggestedTitle: finalTitle,
    aiSuggestedLabel: finalLabel,
    userEditedTitle: false,
    userEditedLabel: false,
    sourceKind: params.sourceKind || 'upload',
    mimeType: spec.mime,
    fileSize: params.size,
    uploadedAt: now,
    processingStatus: extracted.processingStatus,
    processingError: extracted.processingError,
    extractedContent: extracted.extractedContent,
    fileUrl,
    previewKind: spec.previewKind,
    previewSupported: extracted.previewSupported,
    limitationReason: extracted.limitationReason,
    aiAnalysis: extracted.aiAnalysis || undefined,
    selectedForAi: extracted.processingStatus === 'ready',
  };

  return { ok: true, item };
}

export async function replaceReferenceFile(params: {
  existing: ReferenceItem;
  originalName: string;
  buffer: Buffer;
  size: number;
  sha256: string;
  fileHandlingMode?: 'ai_label_and_extract' | 'extract_only' | 'store_only';
}): Promise<{ ok: true; updated: ReferenceItem; oldFileUrl?: string } | { ok: false; error: string }> {
  const ext = path.extname(params.originalName).toLowerCase();
  if (BLOCKED_EXECUTABLE_EXTENSIONS.has(ext)) {
    return { ok: false, error: `Blocked potentially unsafe executable format "${ext}".` };
  }
  const spec = SUPPORTED_REFERENCE_FORMATS[ext] ?? buildGenericSafeFormatSpec(ext, params.originalName);

  ensureStorageDirs();
  const safeBaseName = path
    .basename(params.originalName, ext)
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .slice(0, 60);
  const storedFileName = `ref_${Date.now()}_${crypto.randomBytes(5).toString('hex')}_${safeBaseName || 'file'}${ext}`;
  const targetPath = path.resolve(UPLOADS_DIR, storedFileName);
  ensureMediaDirSafe(UPLOADS_DIR, targetPath);
  fs.writeFileSync(targetPath, params.buffer);

  const fileUrl = `/api/media/uploads/${storedFileName}`;
  const now = new Date().toISOString();
  const baseTitle = path.basename(params.originalName, ext).replace(/[_-]+/g, ' ').trim() || params.originalName;
  const handling = params.fileHandlingMode ?? 'ai_label_and_extract';

  const extracted = await extractFilePayload({
    ext,
    spec,
    originalName: params.originalName,
    buffer: params.buffer,
    size: params.size,
    targetPath,
    skipAiExtraction: handling === 'store_only',
    report: () => {},
  });

  let suggestedTitle = baseTitle;
  let suggestedLabel = spec.folderLabel;
  if (handling === 'ai_label_and_extract') {
    const aiMeta = await generateAiReferenceTitleAndLabel({
      fileName: params.originalName,
      mimeType: spec.mime,
      defaultTitle: baseTitle,
      defaultLabel: spec.folderLabel,
      category: spec.category,
      extractedText: extracted.extractedContent,
      description: extracted.description,
    });
    suggestedTitle = aiMeta.title;
    suggestedLabel = aiMeta.label;
  }

  const updated: ReferenceItem = {
    ...params.existing,
    // Strictly preserve user-edited title and label!
    title: params.existing.userEditedTitle ? params.existing.title : suggestedTitle,
    folderLabel: params.existing.userEditedLabel ? params.existing.folderLabel : suggestedLabel,
    aiSuggestedTitle: suggestedTitle,
    aiSuggestedLabel: suggestedLabel,
    category: spec.category,
    description: extracted.description,
    transcript: extracted.transcript,
    imageUrl: spec.previewKind === 'image' ? fileUrl : undefined,
    fileName: params.originalName,
    fileType: spec.ext.replace('.', '').toUpperCase() || spec.folderLabel,
    mimeType: spec.mime,
    fileSize: params.size,
    uploadedAt: now,
    updatedAt: now,
    sha256: params.sha256,
    processingStatus: extracted.processingStatus,
    processingError: extracted.processingError,
    extractedContent: extracted.extractedContent,
    fileUrl,
    previewKind: spec.previewKind,
    previewSupported: extracted.previewSupported,
    limitationReason: extracted.limitationReason,
    aiAnalysis: extracted.aiAnalysis || params.existing.aiAnalysis,
  };

  return { ok: true, updated, oldFileUrl: params.existing.fileUrl };
}

function isPrivateOrUnsafeIp(ip: string): boolean {
  const clean = ip.replace(/^::ffff:/i, '');
  if (net.isIPv4(clean)) {
    const parts = clean.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a >= 224) return true;
    return false;
  }
  if (net.isIPv6(clean)) {
    const low = clean.toLowerCase();
    if (low === '::1' || low === '::') return true;
    if (low.startsWith('fc') || low.startsWith('fd') || low.startsWith('fe80')) return true;
    return false;
  }
  return true;
}

export async function assertSafeExternalHttpUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Enter a valid http:// or https:// URL.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http:// and https:// URLs are supported.');
  }
  const hostname = parsed.hostname.toLowerCase();
  if (
    !hostname ||
    hostname === 'localhost' ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    throw new Error('Localhost and internal network addresses are blocked for security.');
  }
  if (net.isIP(hostname) && isPrivateOrUnsafeIp(hostname)) {
    throw new Error('Private or loopback IP addresses are blocked for security.');
  }
  const records = await dns.lookup(hostname, { all: true }).catch(() => []);
  if (records.length === 0) {
    throw new Error(`Could not resolve hostname "${hostname}".`);
  }
  for (const rec of records) {
    if (isPrivateOrUnsafeIp(rec.address)) {
      throw new Error('Destination resolves to a private or restricted IP address.');
    }
  }
  return parsed;
}

function extractYouTubeIdFromUrl(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl.trim());
    const host = u.hostname.toLowerCase();
    if (!host.includes('youtube.com') && host !== 'youtu.be') return null;
    if (host === 'youtu.be') {
      const id = u.pathname.replace(/^\//, '').split('/')[0];
      return /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
    }
    const v = u.searchParams.get('v');
    if (v && /^[a-zA-Z0-9_-]{11}$/.test(v)) return v;
    const match = u.pathname.match(/\/(?:shorts|embed|live)\/([a-zA-Z0-9_-]{11})/);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

export async function ingestReferenceFromUrl(params: {
  url: string;
  projectId?: string;
  youtubeApiKey?: string;
  youtubeBearerToken?: string;
  fileHandlingMode?: 'ai_label_and_extract' | 'extract_only' | 'store_only';
}): Promise<{ ok: true; item: ReferenceItem } | { ok: false; error: string }> {
  let safeUrl: URL;
  try {
    safeUrl = await assertSafeExternalHttpUrl(params.url);
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }

  const now = new Date().toISOString();
  const handling = params.fileHandlingMode ?? 'ai_label_and_extract';
  const ytVideoId = extractYouTubeIdFromUrl(safeUrl.toString());

  if (ytVideoId) {
    let title = `YouTube Video (${ytVideoId})`;
    let creator = 'YouTube';
    let description = '';
    let thumbnailUrl = `https://i.ytimg.com/vi/${ytVideoId}/hqdefault.jpg`;
    let tags: string[] = ['YouTube'];
    let limitationReason: string | undefined;

    if (params.youtubeBearerToken || params.youtubeApiKey) {
      try {
        const q = new URLSearchParams({ part: 'snippet,statistics', id: ytVideoId });
        const headers: Record<string, string> = {};
        if (params.youtubeBearerToken) {
          headers.Authorization = `Bearer ${params.youtubeBearerToken}`;
        } else if (params.youtubeApiKey) {
          q.set('key', params.youtubeApiKey);
        }
        const ytRes = await fetch(`https://www.googleapis.com/youtube/v3/videos?${q.toString()}`, { headers });
        if (ytRes.ok) {
          const ytJson = (await ytRes.json()) as {
            items?: Array<{
              snippet?: {
                title?: string;
                channelTitle?: string;
                description?: string;
                tags?: string[];
                thumbnails?: { maxres?: { url?: string }; high?: { url?: string }; medium?: { url?: string } };
              };
            }>;
          };
          const vid = ytJson.items?.[0]?.snippet;
          if (vid) {
            title = vid.title || title;
            creator = vid.channelTitle || creator;
            description = (vid.description || '').slice(0, 900);
            thumbnailUrl =
              vid.thumbnails?.maxres?.url ||
              vid.thumbnails?.high?.url ||
              vid.thumbnails?.medium?.url ||
              thumbnailUrl;
            tags = Array.from(new Set(['YouTube', ...(vid.tags || []).slice(0, 5)]));
          }
        } else {
          limitationReason = `YouTube API returned HTTP ${ytRes.status}; link saved with thumbnail preview.`;
        }
      } catch {
        limitationReason = 'Could not reach YouTube Data API; link saved with thumbnail preview.';
      }
    } else {
      limitationReason = 'YouTube video stored via link preview. Connect YouTube API for full video description metadata.';
    }

    let suggestedTitle = title;
    let suggestedLabel = 'YouTube';
    if (handling === 'ai_label_and_extract') {
      const aiMeta = await generateAiReferenceTitleAndLabel({
        url: safeUrl.toString(),
        defaultTitle: title,
        defaultLabel: 'YouTube',
        category: 'YouTube Videos',
        description: `${title} by ${creator}. ${description}`,
      });
      suggestedTitle = aiMeta.title;
      suggestedLabel = 'YouTube';
      tags = Array.from(new Set([...tags, ...aiMeta.tags]));
    }

    return {
      ok: true,
      item: {
        id: `ref_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
        projectId: params.projectId || undefined,
        title: suggestedTitle,
        url: safeUrl.toString(),
        creator,
        category: 'YouTube Videos',
        description,
        transcript: '',
        imageUrl: thumbnailUrl,
        notes: '',
        tags,
        createdAt: now,
        updatedAt: now,
        fileType: 'YouTube',
        folderLabel: suggestedLabel,
        aiSuggestedTitle: suggestedTitle,
        aiSuggestedLabel: suggestedLabel,
        userEditedTitle: false,
        userEditedLabel: false,
        sourceKind: 'youtube',
        processingStatus: 'ready',
        extractedContent: description ? `${title}\nChannel: ${creator}\n\n${description}` : '',
        previewKind: 'link',
        previewSupported: true,
        limitationReason,
        selectedForAi: true,
      },
    };
  }

  // Generic safe web / remote file URL inspection
  let pageTitle = safeUrl.hostname.replace(/^www\./, '');
  let description = '';
  let extractedContent = '';
  let category: ReferenceCategory = 'Articles';
  let previewKind: ReferencePreviewKind = 'link';
  let folderLabel = 'Link';
  let fileType = 'URL';
  let imageUrl: string | undefined;
  let limitationReason: string | undefined;
  let mimeType: string | undefined;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const resp = await fetch(safeUrl.toString(), {
      method: 'GET',
      redirect: 'manual',
      signal: controller.signal,
      headers: {
        'User-Agent': 'CuriousPsychTyStudio/1.0 ReferenceFetcher',
        Accept: 'text/html,application/xhtml+xml,text/plain,application/json,image/*,application/pdf;q=0.8,*/*;q=0.5',
      },
    });

    if (resp.status >= 300 && resp.status < 400) {
      limitationReason = 'Link uses a redirect; URL reference stored directly without following external redirects.';
    } else if (!resp.ok) {
      limitationReason = `Remote server responded HTTP ${resp.status}. URL reference preserved cleanly; direct content download was not permitted.`;
    } else {
      mimeType = resp.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() || '';
      const contentLen = Number(resp.headers.get('content-length') || '0');
      if (contentLen > 4 * 1024 * 1024) {
        limitationReason = 'Remote resource exceeds 4 MB link inspection cap; saved as a direct external reference link.';
      } else if (mimeType.startsWith('image/')) {
        category = 'Images';
        previewKind = 'image';
        imageUrl = safeUrl.toString();
        folderLabel = mimeType.split('/')[1]?.toUpperCase() || 'IMG';
        fileType = folderLabel;
        pageTitle = path.basename(safeUrl.pathname) || pageTitle;
        description = `External image link (${mimeType}).`;
      } else if (mimeType === 'application/pdf') {
        category = 'Research Documents';
        previewKind = 'link';
        folderLabel = 'PDF';
        fileType = 'PDF';
        pageTitle = path.basename(safeUrl.pathname) || pageTitle;
        limitationReason = 'Remote PDF link saved. Download and upload locally if you want full Gemini page text extraction.';
      } else if (mimeType.includes('text/html') || mimeType.includes('text/plain') || mimeType.includes('application/json')) {
        const text = (await resp.text()).slice(0, 200_000);
        if (mimeType.includes('text/html')) {
          const titleMatch = text.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
          if (titleMatch?.[1]) {
            pageTitle = decodeXmlEntities(titleMatch[1].replace(/\s+/g, ' ').trim()).slice(0, 120);
          }
          const metaDesc =
            text.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i)?.[1] ||
            text.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i)?.[1] ||
            '';
          description = decodeXmlEntities(metaDesc.trim()).slice(0, 500);
          extractedContent = stripHtmlToReadableText(text).slice(0, 20000);
          folderLabel = 'Article';
          fileType = 'WEB';
        } else {
          extractedContent = text.slice(0, 20000);
          category = mimeType.includes('json') ? 'Code & Web' : 'Articles';
          folderLabel = mimeType.includes('json') ? 'JSON' : 'TXT';
          fileType = folderLabel;
          description = `${folderLabel} URL content extracted (${extractedContent.length.toLocaleString()} chars).`;
        }
      } else {
        limitationReason = `Remote resource (${mimeType || 'external'}) stored as a URL reference; direct file downloading is not supported for this source.`;
      }
    }
  } catch (err) {
    limitationReason = `Saved URL reference. Direct fetch unavailable (${(err as Error).message || 'network timeout'}).`;
  } finally {
    clearTimeout(timeout);
  }

  let suggestedTitle = pageTitle;
  let suggestedLabel = folderLabel;
  let aiTags: string[] = [];
  if (handling === 'ai_label_and_extract') {
    const aiMeta = await generateAiReferenceTitleAndLabel({
      url: safeUrl.toString(),
      mimeType,
      defaultTitle: pageTitle,
      defaultLabel: folderLabel,
      category,
      description,
      extractedText: extractedContent,
    });
    suggestedTitle = aiMeta.title;
    suggestedLabel = aiMeta.label;
    aiTags = aiMeta.tags;
  }

  return {
    ok: true,
    item: {
      id: `ref_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
      projectId: params.projectId || undefined,
      title: suggestedTitle,
      url: safeUrl.toString(),
      creator: safeUrl.hostname.replace(/^www\./, ''),
      category,
      description: description || `Web reference from ${safeUrl.hostname}`,
      transcript: '',
      imageUrl,
      notes: '',
      tags: Array.from(new Set([suggestedLabel, ...aiTags])),
      createdAt: now,
      updatedAt: now,
      fileType,
      folderLabel: suggestedLabel,
      aiSuggestedTitle: suggestedTitle,
      aiSuggestedLabel: suggestedLabel,
      userEditedTitle: false,
      userEditedLabel: false,
      sourceKind: 'url',
      mimeType,
      processingStatus: 'ready',
      extractedContent,
      previewKind,
      previewSupported: Boolean(extractedContent || imageUrl),
      limitationReason,
      selectedForAi: true,
    },
  };
}

const VALID_REFERENCE_CATEGORIES = new Set<ReferenceCategory>([
  'YouTube Videos',
  'Transcripts',
  'Thumbnails',
  'Images',
  'Screenshots',
  'Articles',
  'Research Documents',
  'Audio',
  'Videos',
  'Presentations',
  'Spreadsheets',
  '3D Models',
  'Code & Web',
  'Other References',
]);

export function normalizeReferenceTags(input?: string[] | string): string[] {
  const rawList = Array.isArray(input)
    ? input
    : typeof input === 'string'
    ? input.split(/[\n,]+/g)
    : [];
  const cleaned = rawList
    .map((t) => (typeof t === 'string' ? t.trim() : ''))
    .filter((t) => t.length > 0 && t.length <= 48);
  return Array.from(new Set(cleaned)).slice(0, 12);
}

export function findDuplicateTextReference(
  existingReferences: ReferenceItem[],
  title: string,
  content: string
): { duplicate?: ReferenceItem; reason?: 'title' | 'content'; sha256: string } {
  const normalizedContent = content.trim().replace(/\r\n/g, '\n');
  const sha256 = crypto.createHash('sha256').update(normalizedContent, 'utf8').digest('hex');
  const normalizedTitle = title.trim().toLowerCase();

  for (const r of existingReferences) {
    if (r.archivedAt) continue;
    if (r.sha256 && r.sha256 === sha256) {
      return { duplicate: r, reason: 'content', sha256 };
    }
    if (r.title.trim().toLowerCase() === normalizedTitle) {
      return { duplicate: r, reason: 'title', sha256 };
    }
  }
  return { sha256 };
}

export function createTextReferenceItem(params: {
  title: string;
  content: string;
  description?: string;
  category?: string;
  folderLabel?: string;
  tags?: string[] | string;
  projectId?: string;
  creator?: string;
  selectedForAi?: boolean;
  allowDuplicate?: boolean;
  existingReferences?: ReferenceItem[];
}):
  | { ok: true; item: ReferenceItem }
  | { ok: false; error: string; duplicate?: ReferenceItem; reason?: 'title' | 'content' } {
  const cleanTitle = typeof params.title === 'string' ? params.title.trim() : '';
  const cleanContent =
    typeof params.content === 'string' ? params.content.trim().replace(/\r\n/g, '\n') : '';

  if (!cleanTitle) {
    return { ok: false, error: 'Reference title is required.' };
  }
  if (cleanTitle.length > 180) {
    return { ok: false, error: 'Reference title must be 180 characters or fewer.' };
  }
  if (!cleanContent) {
    return { ok: false, error: 'Reference text content is required.' };
  }
  if (cleanContent.length > 250_000) {
    return { ok: false, error: 'Text content exceeds the 250,000-character limit.' };
  }

  const dupCheck = findDuplicateTextReference(
    params.existingReferences ?? [],
    cleanTitle,
    cleanContent
  );
  if (!params.allowDuplicate && dupCheck.duplicate) {
    const why =
      dupCheck.reason === 'content'
        ? 'An identical text reference already exists in your Reference Library'
        : `A reference titled "${dupCheck.duplicate.title}" already exists in your Reference Library`;
    return {
      ok: false,
      error: `${why}.`,
      duplicate: dupCheck.duplicate,
      reason: dupCheck.reason,
    };
  }

  const rawCat = typeof params.category === 'string' ? params.category.trim() : '';
  const category: ReferenceCategory = VALID_REFERENCE_CATEGORIES.has(rawCat as ReferenceCategory)
    ? (rawCat as ReferenceCategory)
    : 'Research Documents';

  const cleanLabel =
    typeof params.folderLabel === 'string' && params.folderLabel.trim()
      ? params.folderLabel.trim().slice(0, 32)
      : 'Note';

  const cleanDesc =
    typeof params.description === 'string' && params.description.trim()
      ? params.description.trim().slice(0, 600)
      : cleanContent.slice(0, 220).replace(/\s+/g, ' ');

  const tags = normalizeReferenceTags(params.tags);
  const nowIso = new Date().toISOString();

  const item: ReferenceItem = {
    id: `ref_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
    projectId: params.projectId?.trim() || undefined,
    title: cleanTitle,
    url: '',
    creator: params.creator?.trim() || 'CEO / Studio Note',
    category,
    description: cleanDesc,
    transcript: cleanContent.slice(0, 24000),
    notes: '',
    tags: tags.length > 0 ? tags : [cleanLabel],
    createdAt: nowIso,
    updatedAt: nowIso,
    fileType: cleanLabel,
    fileSize: Buffer.byteLength(cleanContent, 'utf8'),
    uploadedAt: nowIso,
    processingStatus: 'ready',
    extractedContent: cleanContent,
    previewKind: 'text',
    previewSupported: true,
    sourceKind: 'note',
    folderLabel: cleanLabel,
    aiSuggestedTitle: cleanTitle,
    aiSuggestedLabel: cleanLabel,
    userEditedTitle: true,
    userEditedLabel: Boolean(params.folderLabel && params.folderLabel.trim()),
    selectedForAi: params.selectedForAi !== false,
    sha256: dupCheck.sha256,
  };

  return { ok: true, item };
}


