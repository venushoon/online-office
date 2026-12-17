import { uid } from './date.js';

// 첨부 제한 (Firebase Storage/Blaze 없이 Firestore 문서에 직접 저장)
// Firestore 문서 상한 1MB를 넘지 않도록 항목당 총량을 제한합니다.
export const MAX_PHOTOS = 3;
export const MAX_ATTACHMENTS = 6;
export const MAX_PHOTO_BYTES = 200 * 1024; // 압축 후 장당 목표
export const MAX_FILE_BYTES = 500 * 1024; // 직접 첨부 가능한 파일 크기
export const MAX_TOTAL_BYTES = 700 * 1024; // 항목당 첨부 총량 (원본 기준)

export function formatBytes(bytes) {
  if (!bytes && bytes !== 0) return '';
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)}KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)}MB`;
}

// dataURL 문자열이 차지하는 실제 바이트 수 (base64는 원본의 약 4/3)
export function dataUrlBytes(dataUrl) {
  if (!dataUrl) return 0;
  const comma = dataUrl.indexOf(',');
  const b64 = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
  const padding = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((b64.length * 3) / 4) - padding);
}

export function attachmentsBytes(attachments = []) {
  return attachments.reduce((sum, a) => sum + (a.size || dataUrlBytes(a.dataUrl)), 0);
}

// 첨부 목록이 제한 안에 있는지 검사. 문제 있으면 안내 문구, 없으면 ''
export function validateAttachments(attachments = []) {
  const photos = attachments.filter((a) => a.kind === 'photo');
  if (photos.length > MAX_PHOTOS) return `사진은 항목당 ${MAX_PHOTOS}장까지 첨부할 수 있어요.`;
  if (attachments.length > MAX_ATTACHMENTS) return `첨부는 항목당 ${MAX_ATTACHMENTS}개까지 가능해요.`;
  const bigFile = attachments.find((a) => a.kind === 'file' && (a.size || 0) > MAX_FILE_BYTES);
  if (bigFile) return `"${bigFile.name}"은(는) ${formatBytes(MAX_FILE_BYTES)}를 넘어 직접 첨부할 수 없어요. 공유드라이브에 올리고 링크로 첨부해 주세요.`;
  if (attachmentsBytes(attachments) > MAX_TOTAL_BYTES) {
    return `첨부 총량이 ${formatBytes(MAX_TOTAL_BYTES)}를 넘어요. 사진을 줄이거나 큰 파일은 공유드라이브 링크로 첨부해 주세요.`;
  }
  return '';
}

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('파일을 읽지 못했어요.'));
    reader.readAsDataURL(file);
  });
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('사진을 열지 못했어요. 다른 사진으로 시도해 주세요.'));
    img.src = src;
  });
}

// 사진 압축: 긴 변 최대 1600px, JPEG 품질·크기를 줄여 장당 200KB 이하 목표
export async function compressPhoto(file, maxBytes = MAX_PHOTO_BYTES) {
  const originalUrl = await readAsDataUrl(file);
  const img = await loadImage(originalUrl);
  let scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
  let dataUrl = '';
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const width = Math.max(1, Math.round(img.naturalWidth * scale));
    const height = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff'; // 투명 PNG가 검게 되는 것 방지
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    let quality = 0.82;
    dataUrl = canvas.toDataURL('image/jpeg', quality);
    while (dataUrlBytes(dataUrl) > maxBytes && quality > 0.4) {
      quality -= 0.12;
      dataUrl = canvas.toDataURL('image/jpeg', quality);
    }
    if (dataUrlBytes(dataUrl) <= maxBytes) break;
    scale *= 0.8;
  }
  return {
    id: uid(),
    kind: 'photo',
    name: file.name || '사진.jpg',
    type: 'image/jpeg',
    size: dataUrlBytes(dataUrl),
    dataUrl,
  };
}

export async function fileToAttachment(file) {
  if (file.size > MAX_FILE_BYTES) {
    throw new Error(`"${file.name}"은(는) ${formatBytes(file.size)}라 직접 첨부할 수 없어요(${formatBytes(MAX_FILE_BYTES)} 이하만 가능). 공유드라이브에 올리고 링크로 첨부해 주세요.`);
  }
  const dataUrl = await readAsDataUrl(file);
  return {
    id: uid(),
    kind: 'file',
    name: file.name,
    type: file.type || 'application/octet-stream',
    size: file.size,
    dataUrl,
  };
}

export function linkToAttachment(rawUrl, rawName) {
  let url = (rawUrl || '').trim();
  if (!url) throw new Error('링크 주소를 입력해 주세요.');
  if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error('링크 주소 형식이 맞지 않아요. 주소를 확인해 주세요.');
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error('http 또는 https 링크만 첨부할 수 있어요.');
  }
  return {
    id: uid(),
    kind: 'link',
    name: (rawName || '').trim() || parsed.hostname,
    url: parsed.href,
    size: 0,
  };
}

// 공유드라이브 자동 업로드: 로그인한 선생님 계정 권한으로 폴더에 올리고 링크 첨부로 바꾼다
export function driveFolderId(raw) {
  const text = (raw || '').trim();
  const match = text.match(/folders\/([A-Za-z0-9_-]+)/) || text.match(/[?&]id=([A-Za-z0-9_-]+)/);
  return match ? match[1] : text;
}

export async function uploadAttachmentToDrive(attachment, folderId, accessToken) {
  const blob = await (await fetch(attachment.dataUrl)).blob();
  const metadata = { name: attachment.name, parents: [folderId] };
  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
  form.append('file', blob, attachment.name);
  const res = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id,name,webViewLink', {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}` },
    body: form,
  });
  if (!res.ok) throw new Error(`공유드라이브 업로드에 실패했어요 (${res.status}). 폴더 권한을 확인해 주세요.`);
  const file = await res.json();
  return {
    id: attachment.id,
    kind: 'link',
    name: attachment.name,
    url: file.webViewLink || `https://drive.google.com/file/d/${file.id}/view`,
    size: 0,
  };
}

export const MAX_DRIVE_FILE_BYTES = 20 * 1024 * 1024;

export async function rawFileAttachment(file, kind) {
  if (file.size > MAX_DRIVE_FILE_BYTES) {
    throw new Error(`"${file.name}"은(는) ${formatBytes(file.size)}라 첨부할 수 없어요(${formatBytes(MAX_DRIVE_FILE_BYTES)} 이하만 가능).`);
  }
  return {
    id: uid(), kind, name: file.name || '첨부', type: file.type || 'application/octet-stream',
    size: file.size, dataUrl: await readAsDataUrl(file), pendingDrive: true,
  };
}

export async function uploadViaAppsScript(attachment, uploadUrl, folderId, idToken) {
  const res = await fetch(uploadUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({
      idToken, folderId, name: attachment.name, type: attachment.type, dataUrl: attachment.dataUrl,
    }),
  });
  const result = await res.json().catch(() => null);
  if (!res.ok || !result?.ok) throw new Error(result?.error || `첨부 업로드에 실패했어요 (${res.status}).`);
  return { id: attachment.id, kind: 'link', name: attachment.name, url: result.url, size: 0 };
}
