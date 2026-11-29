import React from 'react';
import {
  FileText,
  FileSpreadsheet,
  FileImage,
  FileArchive,
  FileCode,
  FileVideo,
  FileAudio,
  Paperclip,
} from 'lucide-react';

export interface EssayAttachment {
  url: string;
  name: string;
  size: number;
  type: string;
}

export const BLOCKED_SUBMISSION_EXTENSIONS = new Set([
  'exe',
  'msi',
  'dll',
  'com',
  'scr',
  'pif',
  'cpl',
  'msc',
  'vbs',
  'vbe',
  'jse',
  'wsf',
  'wsh',
  'hta',
  'reg',
]);

export const MAX_SUBMISSION_FILE_SIZE_BYTES = 50 * 1024 * 1024; // 50 MB / tệp
export const MAX_UPLOAD_FILE_SIZE_BYTES = 100 * 1024 * 1024; // 100 MB / tệp

export interface QueuedUploadFile {
  file: File;
  title: string;
}

export function getFileExtension(nameOrType?: string, fallbackUrl?: string): string {
  const cleanType = (nameOrType || '').trim().toLowerCase();
  if (cleanType && !cleanType.includes('/') && !cleanType.includes('.')) {
    return cleanType;
  }
  const source = cleanType.includes('.') ? cleanType : (fallbackUrl || '').split('?')[0].split('#')[0];
  if (source.includes('.')) {
    return source.split('.').pop()?.toLowerCase() || '';
  }
  return cleanType;
}

export function validateUploadFile(file: File, maxBytes = MAX_UPLOAD_FILE_SIZE_BYTES): string | null {
  const ext = file.name.includes('.') ? file.name.split('.').pop()?.toLowerCase() || '' : '';
  if (ext && BLOCKED_SUBMISSION_EXTENSIONS.has(ext)) {
    return `Tệp "${file.name}" có định dạng .${ext} không được phép tải lên vì lý do bảo mật.`;
  }
  if (file.size > maxBytes) {
    const limitMb = Math.round(maxBytes / (1024 * 1024));
    return `Tệp "${file.name}" vượt quá dung lượng tối đa ${limitMb}MB.`;
  }
  return null;
}

export function validateSubmissionFile(file: File): string | null {
  return validateUploadFile(file, MAX_SUBMISSION_FILE_SIZE_BYTES);
}

export function mergeQueuedFiles(
  existing: QueuedUploadFile[],
  incoming: FileList | File[],
  options?: { stripExtFromTitle?: boolean; maxBytes?: number }
): { next: QueuedUploadFile[]; errors: string[]; addedCount: number } {
  const seen = new Set(existing.map((q) => `${q.file.name}::${q.file.size}::${q.file.lastModified}`));
  const next = [...existing];
  const errors: string[] = [];
  let addedCount = 0;

  for (const file of Array.from(incoming)) {
    const err = validateUploadFile(file, options?.maxBytes ?? MAX_UPLOAD_FILE_SIZE_BYTES);
    if (err) {
      errors.push(err);
      continue;
    }
    const sig = `${file.name}::${file.size}::${file.lastModified}`;
    if (seen.has(sig)) continue;
    seen.add(sig);
    const defaultTitle = options?.stripExtFromTitle
      ? file.name.replace(/\.[^.]+$/, '') || file.name
      : file.name;
    next.push({ file, title: defaultTitle });
    addedCount += 1;
  }

  return { next, errors, addedCount };
}

export function formatFileSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function getFileIcon(type?: string, name?: string, sizeClass = 'h-5 w-5'): React.ReactNode {
  const ext = getFileExtension(name || type, name);
  if (['xls', 'xlsx', 'ods', 'csv', 'tsv'].includes(ext)) {
    return <FileSpreadsheet className={`${sizeClass} text-emerald-600 shrink-0`} />;
  }
  if (['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'svg', 'heic', 'ico'].includes(ext) || (type || '').includes('image')) {
    return <FileImage className={`${sizeClass} text-amber-600 shrink-0`} />;
  }
  if (['zip', 'rar', '7z', 'tar', 'gz', 'tgz', 'bz2'].includes(ext)) {
    return <FileArchive className={`${sizeClass} text-purple-600 shrink-0`} />;
  }
  if (['mp4', 'webm', 'mov', 'avi', 'mkv', 'm4v'].includes(ext) || (type || '').includes('video')) {
    return <FileVideo className={`${sizeClass} text-pink-600 shrink-0`} />;
  }
  if (['mp3', 'wav', 'ogg', 'm4a', 'aac', 'flac'].includes(ext) || (type || '').includes('audio')) {
    return <FileAudio className={`${sizeClass} text-indigo-600 shrink-0`} />;
  }
  if (
    [
      'py', 'java', 'kt', 'c', 'cpp', 'h', 'hpp', 'cs', 'js', 'jsx', 'ts', 'tsx',
      'html', 'htm', 'css', 'scss', 'php', 'go', 'rs', 'dart', 'swift', 'sql',
      'json', 'xml', 'yaml', 'yml', 'sh', 'bat', 'ipynb', 'md',
    ].includes(ext)
  ) {
    return <FileCode className={`${sizeClass} text-cyan-600 shrink-0`} />;
  }
  if (['pdf'].includes(ext) || (type || '').includes('pdf')) {
    return <FileText className={`${sizeClass} text-rose-600 shrink-0`} />;
  }
  if (['doc', 'docx', 'ppt', 'pptx', 'odt', 'odp', 'rtf', 'txt'].includes(ext)) {
    return <FileText className={`${sizeClass} text-blue-600 shrink-0`} />;
  }
  return <Paperclip className={`${sizeClass} text-gray-500 shrink-0`} />;
}

export function parseEssayResponse(raw: string | undefined | null): {
  text: string;
  attachment: EssayAttachment | null;
  attachments: EssayAttachment[];
} {
  if (!raw) return { text: '', attachment: null, attachments: [] };
  try {
    const trimmed = raw.trim();
    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object' && ('attachment' in parsed || 'attachments' in parsed || parsed.text !== undefined)) {
        const list: EssayAttachment[] = [];
        const seen = new Set<string>();
        const pushUnique = (item: any) => {
          if (item && typeof item === 'object' && item.url && !seen.has(String(item.url))) {
            seen.add(String(item.url));
            list.push({
              url: String(item.url),
              name: String(item.name || 'Tệp đính kèm'),
              size: Number(item.size || 0),
              type: String(item.type || ''),
            });
          }
        };
        if (Array.isArray(parsed.attachments)) {
          parsed.attachments.forEach(pushUnique);
        }
        if (parsed.attachment) {
          pushUnique(parsed.attachment);
        }
        return {
          text: typeof parsed.text === 'string' ? parsed.text : '',
          attachment: list[0] || null,
          attachments: list,
        };
      }
    }
  } catch {}
  return { text: raw, attachment: null, attachments: [] };
}

export function serializeEssayResponse(
  text: string,
  attachmentsOrSingle: EssayAttachment[] | EssayAttachment | null | undefined
): string {
  const attachments = Array.isArray(attachmentsOrSingle)
    ? attachmentsOrSingle
    : attachmentsOrSingle
    ? [attachmentsOrSingle]
    : [];
  if (attachments.length === 0) return text;
  return JSON.stringify({ text, attachments });
}
