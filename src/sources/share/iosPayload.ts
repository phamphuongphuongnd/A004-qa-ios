import type { NativeEntry } from '../native';

interface IosFile {
  path?: string;
  fileName?: string;
  mimeType?: string;
  fileSize?: number | string | null;
  width?: number | string | null;
  height?: number | string | null;
  duration?: number | string | null;
}

const number = (v: unknown) => (v === null || v === undefined || v === '' ? undefined : Number(v));

/** What expo-share-intent's iPhone module sends: JSON text with copies of the files in the app's shared folder. */
export function iosShareEntries(value: unknown): NativeEntry[] {
  let data: { files?: IosFile[] };
  try {
    data = typeof value === 'string' ? (JSON.parse(value) as typeof data) : (value as typeof data);
  } catch {
    return [];
  }
  return (data?.files ?? []).flatMap((f) => {
    if (!f.path) return [];
    const uri = f.path.startsWith('file://') ? f.path : `file://${encodeURI(f.path)}`;
    return [
      {
        uri, name: f.fileName, mime: f.mimeType, sizeBytes: number(f.fileSize), width: number(f.width), height: number(f.height),
        durationMs: number(f.duration), kept: true, // our own copy
      },
    ];
  });
}
