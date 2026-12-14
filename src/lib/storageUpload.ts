import { useEffect, useState } from 'react';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { hasValidStorageBucket, storage, translateFriendlyError } from './firebase';
import { loadIdbValue, saveIdbValue } from './storageSync';

export const LOCAL_MEDIA_PREFIX = 'local-photo://';

export interface MediaUploadResult {
  url: string;
  savedLocally: boolean;
  notice?: string;
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Falha ao ler imagem capturada.'));
      }
    };
    reader.onerror = () => reject(reader.error || new Error('Falha ao ler imagem.'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Comprime imagens no navegador em JPEG leve para envio rápido ao Firebase Storage
 * e armazenamento local seguro em fallback.
 */
export async function compressImageToJpeg(
  input: Blob | File,
  maxSide = 720,
  quality = 0.78
): Promise<{ blob: Blob; dataUrl: string }> {
  try {
    const objectUrl = URL.createObjectURL(input);
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Não foi possível decodificar a imagem.'));
      el.src = objectUrl;
    }).finally(() => {
      URL.revokeObjectURL(objectUrl);
    });

    const naturalW = img.naturalWidth || 640;
    const naturalH = img.naturalHeight || 640;
    const scale = Math.min(1, maxSide / Math.max(naturalW, naturalH));
    const width = Math.max(120, Math.round(naturalW * scale));
    const height = Math.max(120, Math.round(naturalH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      const dataUrl = await blobToDataUrl(input);
      return { blob: input, dataUrl };
    }
    ctx.drawImage(img, 0, 0, width, height);

    const compressedBlob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((b) => resolve(b), 'image/jpeg', quality);
    });

    if (!compressedBlob) {
      const dataUrl = canvas.toDataURL('image/jpeg', quality);
      return { blob: input, dataUrl };
    }
    const dataUrl = await blobToDataUrl(compressedBlob);
    return { blob: compressedBlob, dataUrl };
  } catch {
    const dataUrl = await blobToDataUrl(input);
    return { blob: input, dataUrl };
  }
}

export async function saveLocalMedia(localKey: string, dataUrl: string): Promise<string> {
  const cleanKey = localKey.replace(/[^a-zA-Z0-9_-]/g, '_');
  await saveIdbValue(`media_${cleanKey}`, dataUrl);
  return `${LOCAL_MEDIA_PREFIX}${cleanKey}`;
}

export async function resolveMediaUrl(url?: string | null): Promise<string> {
  if (!url) return '';
  if (!url.startsWith(LOCAL_MEDIA_PREFIX)) return url;
  const key = url.slice(LOCAL_MEDIA_PREFIX.length);
  return await loadIdbValue<string>(`media_${key}`, '');
}

export function useResolvedMediaUrl(url?: string | null): string {
  const [resolved, setResolved] = useState<string>(() =>
    url && !url.startsWith(LOCAL_MEDIA_PREFIX) ? url : ''
  );

  useEffect(() => {
    if (!url) {
      setResolved('');
      return;
    }
    if (!url.startsWith(LOCAL_MEDIA_PREFIX)) {
      setResolved(url);
      return;
    }
    let cancelled = false;
    void resolveMediaUrl(url).then((localDataUrl) => {
      if (!cancelled) {
        setResolved(localDataUrl);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [url]);

  return resolved;
}

/**
 * Envia imagem comprimida para o Firebase Storage; se houver erro de rede, CORS,
 * permissão ou bucket (ex.: storage/unknown), salva localmente em JPEG comprimido
 * retornando referência curta `local-photo://...` (compatível com Firestore Rules)
 * para nunca travar o cadastro ou a solicitação.
 */
export async function uploadImageWithFallback(
  input: Blob | File,
  storagePath: string,
  localKey: string,
  timeoutMs = 10000
): Promise<MediaUploadResult> {
  const compressed = await compressImageToJpeg(input);

  if (!hasValidStorageBucket) {
    const localRef = await saveLocalMedia(localKey, compressed.dataUrl);
    return {
      url: localRef,
      savedLocally: true,
      notice:
        'Foto comprimida e salva localmente neste aparelho porque o armazenamento em nuvem não está configurado.',
    };
  }

  try {
    const storageRef = ref(storage, storagePath);
    const uploadTask = (async () => {
      await uploadBytes(storageRef, compressed.blob, {
        contentType: 'image/jpeg',
      });
      return await getDownloadURL(storageRef);
    })();

    let timerId = 0;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timerId = window.setTimeout(() => {
        reject(
          new Error(
            'Tempo esgotado ao enviar a foto para a nuvem. Salvando cópia local com segurança.'
          )
        );
      }, timeoutMs);
    });

    const downloadUrl = await Promise.race([uploadTask, timeoutPromise]).finally(() => {
      if (timerId) window.clearTimeout(timerId);
    });

    return { url: downloadUrl, savedLocally: false };
  } catch (err) {
    console.warn('Fallback local ativado para foto:', translateFriendlyError(err));
    const localRef = await saveLocalMedia(localKey, compressed.dataUrl);
    return {
      url: localRef,
      savedLocally: true,
      notice:
        'Não foi possível enviar a foto para a nuvem agora; ela foi comprimida e salva localmente com segurança neste aparelho.',
    };
  }
}

export async function uploadLivePhotoBlob(
  blob: Blob,
  storagePath: string,
  timeoutMs = 10000
): Promise<string> {
  const res = await uploadImageWithFallback(
    blob,
    storagePath,
    `live_${Date.now()}`,
    timeoutMs
  );
  return res.url;
}
