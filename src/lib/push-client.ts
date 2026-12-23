// Web Push client helpers. VAPID public key is fetched from the server.
import { PRELAUNCH_MODE } from "./launch-config";
import { savePushSubscription, deletePushSubscription, getRecapStatus } from "./api/push.functions";
import { track } from "./analytics";

function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const base64Std = (base64 + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64Std);
  const buf = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) buf[i] = raw.charCodeAt(i);
  return buf;
}

export type Recap = {
  key: string | null;
  subscription: PushSubscription | null;
  subscribed: boolean;
};

export async function readRecap(owner: string): Promise<Recap> {
  const paused = { key: null, subscription: null, subscribed: false };
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window))
    return paused;
  const reg = await navigator.serviceWorker.getRegistration("/sw.js");
  const subscription = (await reg?.pushManager?.getSubscription()) ?? null;
  if (PRELAUNCH_MODE && !subscription) return paused;
  const { subscribed, key } = await getRecapStatus({
    data: { owner, endpoint: subscription?.endpoint ?? null },
    signal: AbortSignal.timeout(5_000),
  });
  // An unrecognised device subscription must not be overwritten, or
  // unsubscribed, from a different account.
  if (subscription && !subscribed) return paused;
  return { key: PRELAUNCH_MODE ? null : key, subscription, subscribed };
}

export async function subscribeToPush(owner: string, key: string): Promise<Recap> {
  if (PRELAUNCH_MODE || !key) throw new Error("Recaps are paused.");
  const permission = await Notification.requestPermission();
  if (permission !== "granted") throw new Error("Permission required.");
  const reg = await navigator.serviceWorker.register("/sw.js");
  const subscription = await reg.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(key),
  });
  const { keys } = subscription.toJSON();
  await savePushSubscription({
    data: {
      owner,
      endpoint: subscription.endpoint,
      p256dh: keys?.p256dh ?? "",
      auth: keys?.auth ?? "",
    },
    signal: AbortSignal.timeout(6_000),
  });
  track("push_opt_in");
  return { key, subscription, subscribed: true };
}

export async function unsubscribeFromPush(owner: string, sub: PushSubscription): Promise<void> {
  await deletePushSubscription({
    data: { owner, endpoint: sub.endpoint },
    signal: AbortSignal.timeout(6_000),
  });
  if (!(await sub.unsubscribe())) {
    const reg = await navigator.serviceWorker.getRegistration("/sw.js");
    if ((await reg?.pushManager.getSubscription())?.endpoint === sub.endpoint)
      throw new Error("Device subscription removal unconfirmed.");
  }
}
