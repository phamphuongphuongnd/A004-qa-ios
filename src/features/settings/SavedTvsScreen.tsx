/** "Saved TVs" (S-26): the TVs someone has cast to, each with "⋮". What it does: savedTvs.ts. */
import { useState } from 'react';

import { db, renameDevice } from '@/db';
import { t } from '@/i18n';
import { Dialog, Empty, Group, IconWell, MenuSheet, MoreButton, NameDialog, Row, Screen, TopBar } from '@/ui';

import { testMyTv } from './page';
import { useSavedTvs, type SavedTv } from './savedTvs';

export function SavedTvsScreen() {
  const { tvs, forget } = useSavedTvs();
  const [menu, setMenu] = useState<SavedTv | null>(null);
  const [renaming, setRenaming] = useState<SavedTv | null>(null);
  return (
    <>
      <Screen scroll narrow header={<TopBar title={t('settings:s26.savedTvs')} />}>
        {tvs.length ? (
          <Group inset={78} style={{ marginTop: 8 }}>
            {tvs.map((tv) => (
              <Row key={tv.id} lead={<IconWell icon="tv" />} title={tv.name} sub={tv.line} right={<MoreButton name={tv.name} onPress={() => setMenu(tv)} />} />
            ))}
          </Group>
        ) : (
          <Empty icon="tv" title={t('settings:savedTvs.empty')} body={t('settings:savedTvs.emptyBody')} />
        )}
      </Screen>
      <MenuSheet
        visible={!!menu}
        onClose={() => setMenu(null)}
        title={menu?.name}
        items={
          menu
            ? [
                { icon: 'pencil', label: t('actions.rename'), onPress: () => setRenaming(menu) },
                { icon: 'ok', label: t('actions.testMyTv'), onPress: () => testMyTv(menu.id) },
                { icon: 'trash', danger: true, label: t('casting:s10.options.forget'), onPress: () => forget.ask(menu) },
              ]
            : []
        }
      />
      <NameDialog
        key={renaming?.id}
        visible={!!renaming}
        title={t('renameTv.title')}
        confirmLabel={t('actions.rename')}
        initial={renaming?.name}
        check={(name) => (name ? null : t('renameTv.error'))}
        onConfirm={(name) => {
          if (renaming) renameDevice(db, renaming.id, name);
          setRenaming(null);
        }}
        onCancel={() => setRenaming(null)}
      />
      <Dialog
        visible={!!forget.asking}
        danger
        title={forget.asking?.title ?? ''}
        body={forget.asking?.body}
        confirmLabel={t('actions.forget')}
        onConfirm={() => void forget.confirm()}
        onCancel={forget.cancel}
      />
    </>
  );
}
