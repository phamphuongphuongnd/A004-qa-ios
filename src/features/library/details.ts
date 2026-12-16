/** The sheet "Details" (product.md §5.0) as lines of text. What is not known has no line. */
import { t } from '@/i18n';
import { formatName } from '@/media/names';
import type { MediaItem, MediaProfile } from '@/media/types';
import { formatClock, formatDate, formatSize } from '@/ui/format';

export interface DetailRow {
  key: 'name' | 'type' | 'format' | 'picture' | 'size' | 'date' | 'folder';
  label: string;
  value: string;
}

/** `profile`: null until it is read, or when it cannot be; the sheet shows the rest meanwhile. */
export function detailRows(item: MediaItem, profile: MediaProfile | null): DetailRow[] {
  const length = item.durationMs ?? profile?.durationMs;
  const kind = t(`kind.${item.kind === 'audio' ? 'music' : item.kind}`);
  const width = item.width ?? profile?.width;
  const height = item.height ?? profile?.height;
  const values: Record<DetailRow['key'], string | undefined> = {
    name: item.name,
    type: item.kind === 'photo' || !length ? kind : t(item.kind === 'video' ? 'library:item.typeVideo' : 'library:item.typeMusic', { duration: formatClock(length) }),
    format: formatName(item, profile),
    picture: item.kind !== 'audio' && width && height ? `${width} × ${height}` : undefined,
    size: formatSize(item.sizeBytes),
    date: item.modifiedAt ? formatDate(item.modifiedAt) : undefined,
    folder: item.folder ?? (item.source === 'library' && item.kind !== 'audio' ? t('unknown.folder') : undefined),
  };
  return (Object.keys(values) as DetailRow['key'][]).flatMap((key) => (values[key] ? [{ key, label: t(`library:item.${key}`), value: values[key] }] : []));
}
