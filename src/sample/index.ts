/**
 * Sample data for dev builds: `if (__DEV__) (require('@/sample') as typeof import('@/sample')).loadSampleData(db, Date.now())`.
 * Always behind `__DEV__` and `require`, so that none of it is in the release bundle (scripts/check-release-bundle).
 */
export { LARGE_COUNT, loadLargeData, loadSampleData, removeSampleData } from './load';
export {
  SAMPLE_ALBUMS, SAMPLE_NAS_FILM, SAMPLE_NAS_SUBTITLE, SAMPLE_NOW, SAMPLE_SONGS, SAMPLE_TVS, SAMPLE_VIDEOS, samplePhotos,
} from './sampleData';

if (!__DEV__) throw new Error('Sample data is for dev builds only');
