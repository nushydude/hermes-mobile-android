import { clearGatewayAlerts, eraseGatewayAlerts } from "./notifications";
import { clearNtfySubscription } from "./ntfyClient";
import { vacuumPreferences } from "./preferenceDatabase";
import { clearSinceYouLeftHistory } from "./preferences";
import { appManager } from "./state";
import { fleetStore } from "./state/fleetStore";
import { opsStore } from "./state/opsStore";
import { projectsStore } from "./state/projectsStore";
import { taskStore } from "./state/taskStore";
import { eraseTemporaryFiles } from "./temporaryFiles";

const LEFT_OVER =
  "Some of its data could not be removed. Try again, or clear this app's storage in Android settings.";

async function eraseSaved(origin: string) {
  const results = await Promise.allSettled([
    taskStore.erase(origin),
    eraseGatewayAlerts(origin),
    (async () => {
      clearSinceYouLeftHistory(origin);
      vacuumPreferences();
    })(),
    // The files do not say whose they are, so only those of the connected gateway's drafts stay.
    (async () =>
      eraseTemporaryFiles(
        Object.values(appManager.getState().chats).flatMap((chat) =>
          (chat.draftAttachments ?? []).map((image) => image.uri),
        ),
      ))(),
  ]);
  if (results.some(({ status }) => status === "rejected")) throw new Error(LEFT_OVER);
  // Last, because the list of saved gateways is made from these rows.
  await appManager.eraseSavedGateway(origin);
}

/** Home does this when it is shown for another gateway, and setup replaces Home. */
function forgetLists() {
  for (const store of [fleetStore, opsStore, projectsStore]) store.reset();
}

/** Removes a gateway and all that this phone keeps of it. After a failure it can be called again. */
export async function eraseGateway(origin: string) {
  if (appManager.getConfiguredOrigin() === origin) {
    await clearNtfySubscription();
    await appManager.disconnect();
    forgetLists();
  }
  await eraseSaved(origin);
}

/** Connects to a gateway. Resolves to a reason when the previous one could not be erased. */
export async function connectGateway(
  next: { baseUrl: string; token: string },
  erasePrevious = false,
): Promise<string | null> {
  const previous = appManager.getConfiguredOrigin();
  await appManager.configure({ ...next, discardUnsent: erasePrevious });
  if (!previous || previous === appManager.getConfiguredOrigin()) return null;
  if (!erasePrevious) {
    await clearGatewayAlerts(previous).catch(() => {});
    return null;
  }
  forgetLists();
  try {
    await clearNtfySubscription();
    await eraseSaved(previous);
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : LEFT_OVER;
  }
}
