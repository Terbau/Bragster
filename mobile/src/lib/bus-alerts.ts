import { AppState } from "react-native";
import {
  BusLiveActivity,
  type JourneyAlert,
} from "../../modules/bus-live-activity";
import { getAlertPreferences } from "./bus-preferences";

/**
 * Alerts about a bus or a trip, like "Get off next". A Live Activity's own
 * alert only gets to an Apple Watch, so they're sent as notifications, which
 * other watches show too.
 */

/**
 * Sends the alert as a notification. Resolves with whether it was: if not,
 * the Live Activity should say it, and if it was, it shouldn't, or the phone
 * makes a sound twice. With the app open, it's already on the screen.
 */
export async function sendBusAlert(alert: JourneyAlert): Promise<boolean> {
  if (
    !BusLiveActivity ||
    !getAlertPreferences().asNotifications ||
    AppState.currentState === "active"
  ) {
    return false;
  }
  try {
    return await BusLiveActivity.sendAlert(alert);
  } catch {
    return false;
  }
}

/** Asks to send notifications if they're wanted. iOS only asks once. */
export async function requestBusAlerts(): Promise<boolean> {
  if (!BusLiveActivity || !getAlertPreferences().asNotifications) return false;
  try {
    return await BusLiveActivity.requestAlertPermission();
  } catch {
    return false;
  }
}
