// Notifications on this phone. They come straight from your PC, never through a push service: at once while the app
// is connected, and otherwise when the system lets the app look, every 15 minutes at best.
import * as BackgroundTask from 'expo-background-task';
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import * as TaskManager from 'expo-task-manager';
import { AppState, Platform } from 'react-native';

import { b64d, Connection } from '../protocol';
import { ask, fresh } from './notices';
import { getIdentity, listPcs } from './storage';

const TASK = 'notices';
const EVERY_MIN = 15; // the least the system allows
const CHANNEL = 'notices';
const here = Platform.OS !== 'web';
const key = (pc: string) => `notices.seen.${pc}`;

export async function seen(pc: string): Promise<number | null> {
  return here ? Number(await SecureStore.getItemAsync(key(pc))) || null : null;
}

async function allowed(): Promise<boolean> {
  if (Platform.OS === 'android') {
    // Android only asks once there is a channel.
    await Notifications.setNotificationChannelAsync(CHANNEL, {
      name: 'From your PC', importance: Notifications.AndroidImportance.HIGH,
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE,
    });
  }
  let now = await Notifications.getPermissionsAsync();
  if (!now.granted && now.canAskAgain && AppState.currentState === 'active') now = await Notifications.requestPermissionsAsync();
  return now.granted;
}

let queue: Promise<void> = Promise.resolve();

/** Show what this phone hasn't shown yet. One at a time, so that nothing rings twice. */
export function show(pc: string, all: unknown): Promise<void> {
  const next = queue.then(async () => {
    if (!here || !Array.isArray(all) || !all.length) return; // nothing to ask permission for
    if (!(await allowed())) return;
    if (!(await TaskManager.isTaskRegisteredAsync(TASK))) await BackgroundTask.registerTaskAsync(TASK, { minimumInterval: EVERY_MIN });
    for (const n of fresh(all, await seen(pc))) {
      await Notifications.scheduleNotificationAsync({
        identifier: `${pc}.${n.id}`, content: { title: n.title, body: n.text, sound: 'default' },
        trigger: Platform.OS === 'android' ? { channelId: CHANNEL } : null,
      });
      await SecureStore.setItemAsync(key(pc), String(n.id));
    }
  });
  queue = next.catch(() => {});
  return queue;
}

async function look(): Promise<void> {
  const identity = await getIdentity();
  await Promise.all((await listPcs()).map(async (pc) => {
    const line = new Connection(identity, b64d(pc.serverKey));
    try {
      const ready = await line.connect(pc.hosts, pc.port);
      if (ready.heyagent?.notices) await show(pc.id, await ask(line, await seen(pc.id)));
    } catch {
      // not at home, or the PC is off: next time
    } finally {
      line.close();
    }
  }));
}

if (here) {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
  });
  TaskManager.defineTask(TASK, async () => {
    try {
      await look();
      return BackgroundTask.BackgroundTaskResult.Success;
    } catch {
      return BackgroundTask.BackgroundTaskResult.Failed;
    }
  });
}
