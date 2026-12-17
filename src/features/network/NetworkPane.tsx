/** S-07 Network: what the tab Library shows for the chip "Network". Title and chips are drawn by S-02. */
import { useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

import { db, deleteNetworkFolder, listNetworkFolders, useLive, type NetworkFolderRow } from '@/db';
import { openFiles } from '@/features/library/actions';
import { openAppSettings, openWifiSettings } from '@/services/phoneSettings';
import { t } from '@/i18n';
import { router } from '@/services/router';
import { smb } from '@/sources/smb';
import {
  Button, Dialog, Empty, Group, IconButton, IconWell, MenuSheet, MoreButton, Note, Row, SectionTitle, Spinner, useBottomSpace, useColors,
} from '@/ui';

import { useServers, type ServerLine } from './servers';

export function NetworkPane() {
  const c = useColors();
  const servers = useServers();
  // The round mark of the pull is for a pull only: the button beside the title turns by itself.
  const [pulled, setPulled] = useState(false);
  if (pulled && !servers.searching) setPulled(false);
  const searchable = servers.availability === null || servers.availability === 'ready';
  return (
    <ScrollView
      testID="network"
      contentContainerStyle={{ paddingTop: 4, paddingBottom: useBottomSpace() }}
      refreshControl={
        <RefreshControl
          refreshing={pulled}
          enabled={servers.availability !== 'notOnThisPhone'}
          onRefresh={() => {
            setPulled(true);
            servers.refresh();
          }}
          colors={[c.accent]}
          tintColor={c.accent}
          progressBackgroundColor={c.surface}
        />
      }
    >
      <SectionTitle
        title={t('library:s07.servers')}
        right={
          !searchable ? null : servers.searching ? (
            <View style={styles.well}>{servers.lines.length ? <Spinner label={t('library:s07.looking')} /> : null}</View>
          ) : (
            <IconButton icon="refresh" size={20} color="ink2" label={t('actions.searchAgain')} onPress={servers.refresh} />
          )
        }
      />
      <Servers {...servers} />
      <Folders />
    </ScrollView>
  );
}

function Servers({ availability, searching, lines }: ReturnType<typeof useServers>) {
  if (availability === 'notOnThisPhone') return <Note tone="card" icon="info" text={t('library:s07.iosServersTitle')} sub={t('library:s07.iosServersBody')} />;
  if (availability === 'noWifi') {
    return (
      <Empty icon="wifiOff" title={t('casting:s10.noWifi.title')} body={t('casting:s10.noWifi.body')}>
        <Button full label={t('casting:s10.noWifi.action')} onPress={() => void openWifiSettings()} />
      </Empty>
    );
  }
  if (availability === 'needsPermission') {
    return (
      <Empty icon="lock" title={t('casting:s10.localNetwork.title')} body={t('casting:s10.localNetwork.body')}>
        <Button full label={t('actions.openSettings')} onPress={() => void openAppSettings()} />
      </Empty>
    );
  }
  if (lines.length) {
    return (
      <Group inset={78}>
        {lines.map((line) => (
          <Server key={line.server.id} line={line} off={!searching && !line.online} />
        ))}
      </Group>
    );
  }
  if (!searching) return <Note tone="card" icon="server" text={t('library:s07.noneTitle')} sub={t('library:s07.noneBody')} live />;
  return (
    <Group>
      <Row lead={<View style={styles.well}><Spinner /></View>} title={t('library:s07.looking')} />
    </Group>
  );
}

/** One that is off can be opened all the same: S-08 looks for it again and says what to do. */
function Server({ line: { server }, off }: { line: ServerLine; off: boolean }) {
  return (
    <Row
      lead={<IconWell icon="server" />}
      title={server.name}
      sub={off ? t('library:s07.offline') : (server.brand ?? server.ip)}
      dim={off}
      chevron={!off}
      onPress={() => router.push({ pathname: '/network/folder', params: { server: server.id } })}
    />
  );
}

function Folders() {
  const folders = useLive(() => listNetworkFolders(db), [], ['network_folders']);
  const [menu, setMenu] = useState(false);
  const [asking, setAsking] = useState(false);
  // Still drawn while the sheet or the question goes away.
  const [chosen, setChosen] = useState<NetworkFolderRow | null>(null);
  if (!smb.available) {
    return (
      <>
        <SectionTitle title={t('library:s07.foldersIos')} style={styles.next} />
        <Note tone="card" icon="folder" text={t('library:s07.iosFoldersBody')} />
        <Button kind="secondary" icon="folderOpen" label={t('actions.openFromFiles')} onPress={() => void openFiles()} style={styles.files} />
      </>
    );
  }
  return (
    <>
      <SectionTitle title={t('library:s07.folders')} style={styles.next} />
      <Group inset={78}>
        {folders.map((f) => (
          <Row
            key={f.id}
            lead={<IconWell icon="folder" />}
            title={f.name}
            sub={f.host}
            onPress={() => router.push({ pathname: '/network/folder', params: { folder: f.id } })}
            right={
              <MoreButton
                name={f.name}
                onPress={() => {
                  setChosen(f);
                  setMenu(true);
                }}
              />
            }
          />
        ))}
        <Row lead={<IconWell icon="plus" tone="accent" />} title={t('library:s07.addFolder')} action onPress={() => router.push('/network/add')} />
      </Group>
      {chosen ? (
        <>
          <MenuSheet
            visible={menu}
            onClose={() => setMenu(false)}
            title={chosen.name}
            items={[
              { icon: 'pencil', label: t('actions.edit'), onPress: () => router.push({ pathname: '/network/add', params: { id: chosen.id } }) },
              { icon: 'trash', label: t('library:s09.remove'), danger: true, onPress: () => setAsking(true) },
            ]}
          />
          <RemoveFolder folder={chosen} visible={asking} onClose={() => setAsking(false)} />
        </>
      ) : null}
    </>
  );
}

/** "Remove “Family videos”?", here and in S-09. */
export function RemoveFolder({ folder, visible, onClose, onRemoved }: { folder: Pick<NetworkFolderRow, 'id' | 'name'>; visible: boolean; onClose: () => void; onRemoved?: () => void }) {
  return (
    <Dialog
      visible={visible}
      danger
      title={t('library:s09.removeTitle', { name: folder.name })}
      body={t('library:s09.removeBody')}
      confirmLabel={t('actions.remove')}
      onCancel={onClose}
      onConfirm={() => {
        deleteNetworkFolder(db, folder.id);
        // The password goes with it. Nothing to tell the person if the safe is already empty.
        void smb.forget(folder.id).catch(() => undefined);
        onClose();
        onRemoved?.();
      }}
    />
  );
}

const styles = StyleSheet.create({
  well: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  next: { marginTop: 14 },
  files: { marginHorizontal: 16, marginTop: 8 },
});
