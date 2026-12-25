import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';
import { DebugLog } from '../domain/redact';

export const BG_TASK_NAME = 'rainy-token-ccgo-sync';

let defined = false;
export function defineBackgroundTask() {
  if (defined) return;
  defined = true;
  try {
    TaskManager.defineTask(BG_TASK_NAME, async () => {
      try {
        const { syncCcgo } = await import('./refresh');
        await syncCcgo('incremental');
        return BackgroundTask.BackgroundTaskResult.Success;
      } catch (e: any) {
        // Credential/parse failures: do not retry-loop (mirrors original Worker policy).
        if (e?.kind === 'invalid-credential' || e?.kind === 'parse' || e?.kind === 'credential-changed') {
          return BackgroundTask.BackgroundTaskResult.Success;
        }
        return BackgroundTask.BackgroundTaskResult.Failed;
      }
    });
  } catch (e) {
    DebugLog.warn('background', 'defineTask unavailable: ' + (e as Error)?.name);
  }
}

export async function registerBackgroundSync(enabled: boolean) {
  defineBackgroundTask();
  try {
    if (!enabled) {
      await BackgroundTask.unregisterTaskAsync(BG_TASK_NAME).catch(() => undefined);
      return;
    }
    const status = await BackgroundTask.getStatusAsync();
    if (status === BackgroundTask.BackgroundTaskStatus.Available) {
      await BackgroundTask.registerTaskAsync(BG_TASK_NAME, { minimumInterval: 480 });
    }
  } catch (e) {
    DebugLog.warn('background', 'register unavailable: ' + (e as Error)?.name);
  }
}

// Define at module scope so TaskManager registers before components mount.
try { defineBackgroundTask(); } catch { /* unavailable on this platform */ }
