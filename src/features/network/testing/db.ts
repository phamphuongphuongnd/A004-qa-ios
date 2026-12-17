/** `@/db` for the screens of this folder: the one of src/features/library, and the network folders. */
import { testDbModule } from '@/features/library/testing/db';
import * as folders from '@/db/repos/networkFolders';
import { markTablesChanged } from '@/db/useLive';

const told = <A extends unknown[], R>(write: (...a: A) => R) => (...a: A): R => {
  const r = write(...a);
  markTablesChanged(['network_folders']);
  return r;
};
export const networkDbModule = () => ({
  ...testDbModule(),
  ...folders,
  addNetworkFolder: told(folders.addNetworkFolder),
  updateNetworkFolder: told(folders.updateNetworkFolder),
  deleteNetworkFolder: told(folders.deleteNetworkFolder),
});
