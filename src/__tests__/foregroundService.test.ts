import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * L6 "Lỗi mở" (docs/lanes/L6.md): with `mediaPlayback` alone, Android takes the service out of the foreground after
 * 10 minutes of pause (MediaSessionRecord.TEMP_USER_ENGAGED_TIMEOUT_MS → ActiveServices
 * .notifyInactiveMediaForegroundServiceLocked) and the phone loses the TV mid-session. Android only applies that rule
 * when the type is exactly mediaPlayback, so the service declares a second type, `connectedDevice` — serving files to a
 * device over Wi-Fi. Three places must agree or the failure only shows on a device, after 10 minutes, screen off:
 * the module manifest, the call to startForeground, and the permissions the app ships with.
 */
const root = join(__dirname, '..', '..');
const native = join(root, 'modules', 'tvbeam-playback', 'android', 'src', 'main');
const manifest = readFileSync(join(native, 'AndroidManifest.xml'), 'utf8');
const service = readFileSync(
  join(native, 'java/com/mandaglobalvn/tvbeam/playback/CastingService.kt'),
  'utf8',
);

describe('casting foreground service: two types, so a long pause does not lose the TV (L6)', () => {
  it('declares mediaPlayback and connectedDevice in the module manifest', () => {
    expect(manifest).toContain('android:foregroundServiceType="mediaPlayback|connectedDevice"');
    expect(manifest).toContain('android.permission.FOREGROUND_SERVICE_CONNECTED_DEVICE');
  });

  it('passes both types to startForeground, not mediaPlayback alone', () => {
    expect(service).toMatch(
      /FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK\s+or\s+ServiceInfo\.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE/,
    );
    expect(service).not.toMatch(/startForeground\([^)]*FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK\)/);
  });

  it('ships the permission and the one connectedDevice requires (declare or runtime)', () => {
    const app = JSON.parse(readFileSync(join(root, 'app.json'), 'utf8')) as {
      expo: { android: { permissions: string[]; blockedPermissions: string[] } };
    };
    const { permissions, blockedPermissions } = app.expo.android;
    expect(permissions).toContain('android.permission.FOREGROUND_SERVICE_CONNECTED_DEVICE');
    expect(blockedPermissions).not.toContain('android.permission.FOREGROUND_SERVICE_CONNECTED_DEVICE');
    // One of these declared permissions is the runtime prerequisite for connectedDevice (developer.android.com FGS types).
    expect(permissions).toEqual(
      expect.arrayContaining([
        expect.stringMatching(
          /CHANGE_WIFI_MULTICAST_STATE|CHANGE_WIFI_STATE|CHANGE_NETWORK_STATE|NFC|TRANSMIT_IR|BLUETOOTH_/,
        ),
      ]),
    );
  });
});
