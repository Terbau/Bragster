// Which way a bus in Trondheim goes: most lines run through the centre, so the
// same line goes to it from one side of the road and from it on the other. The
// sign on the bus only says so now and then ("Hallset via sentrum"), but the
// route it drives always tells.

export interface RoutePlace {
  latitude: number | null;
  longitude: number | null;
}

/**
 * Between the main stops in Midtbyen: Prinsens gate, Kongens gate, Dronningens
 * gate, Olav Tryggvasons gate and Søndre gate
 */
const CENTRE = { latitude: 63.4318, longitude: 10.3955 };
/** Includes those stops, but not Trondheim S, Bakkegata or Skansen around them */
const CENTRE_METRES = 450;
/** Farther out, "sentrum" could just as well be another town's */
const CITY_METRES = 15_000;

const METRES_PER_DEGREE = 111_320;

const metresFromCentre = ({ latitude, longitude }: RoutePlace) =>
  latitude === null || longitude === null
    ? Number.POSITIVE_INFINITY
    : Math.hypot(
        latitude - CENTRE.latitude,
        (longitude - CENTRE.longitude) *
          Math.cos((CENTRE.latitude * Math.PI) / 180),
      ) * METRES_PER_DEGREE;

/**
 * Whether a bus goes to the centre of Trondheim, or comes from it, at one of
 * the stops on its route. Null in the centre itself, for lines that don't go
 * there, and outside Trondheim.
 */
export const sentrumDirection = (
  route: RoutePlace[],
  position: number,
): "to" | "from" | null => {
  const metres = route.map(metresFromCentre);
  const here = metres[position];
  if (here === undefined || here > CITY_METRES || here <= CENTRE_METRES) {
    return null;
  }
  const isCentre = (distance: number) => distance <= CENTRE_METRES;
  if (metres.slice(position + 1).some(isCentre)) return "to";
  return metres.slice(0, position).some(isCentre) ? "from" : null;
};
