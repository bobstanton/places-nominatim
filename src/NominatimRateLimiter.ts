import { FixedIntervalRateLimiter } from "places-shared/services";

const NOMINATIM_USER_AGENT = "ObsidianPlacesPlugin/1.0 (https://github.com/bobstanton/places-nominatim)";

export const NOMINATIM_HEADERS = {
  "User-Agent": NOMINATIM_USER_AGENT,
  "Accept": "application/json"
};

export { NOMINATIM_BASE_URL } from "places-nominatim/core";

export const NominatimRateLimiter = new FixedIntervalRateLimiter(1100);
