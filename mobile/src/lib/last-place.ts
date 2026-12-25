import AsyncStorage from "@react-native-async-storage/async-storage";
import { type Coordinates, TRONDHEIM } from "./bus-utils";

/**
 * About where the phone was last, so searches start from there before it's
 * known where it is now. Only kept on the phone.
 */

const KEY = "bragster.last-place";
/** Not kept again before it has moved about this much, some kilometres */
const MOVED_DEGREES = 0.03;

let last: Coordinates = TRONDHEIM;
let isKnown = false;

void AsyncStorage.getItem(KEY)
  .then((stored) => {
    if (stored && !isKnown) last = JSON.parse(stored);
  })
  .catch(() => {});

export const getLastPlace = () => last;

export function rememberPlace({ latitude, longitude }: Coordinates) {
  const hasMoved =
    Math.abs(latitude - last.latitude) > MOVED_DEGREES ||
    Math.abs(longitude - last.longitude) > MOVED_DEGREES;
  if (isKnown && !hasMoved) return;
  isKnown = true;
  last = { latitude, longitude };
  void AsyncStorage.setItem(KEY, JSON.stringify(last)).catch(() => {});
}
