import type { BoundedSearchOptions, PartialPlacesResultsCallback, PlaceSearchOptions } from 'places-shared/services';
import { buildNominatimSearchUrl, isNominatimResponse, parseNominatimResults, nominatimPlace, type INominatimResponse } from "places-nominatim/core";
export type { INominatimResponse, Address } from "places-nominatim/core";
import { Place } from "places-shared/place";
import { Coordinate, PlacesBoundingBox } from "places-shared/geo";
import { km } from "places-shared/units";
import { IPlaceExtensionSettings } from "places-shared/settings";
import { IPlacesService, parseNearQuery, lookupPlaceWithNearOrInQuery } from "places-shared/services";
import { logger } from "places-shared/utils";
import { loggedRequestUrl as requestUrl } from "places-shared/utils";
import { NominatimRateLimiter, NOMINATIM_HEADERS, NOMINATIM_BASE_URL } from "./NominatimRateLimiter";

export class NominatimApiService implements IPlacesService {
  extensionSettings: IPlaceExtensionSettings;

  constructor(extensionSettings: IPlaceExtensionSettings) {
    this.extensionSettings = extensionSettings;
  }

  public async lookupPlace(query: string, _onPartialResults?: PartialPlacesResultsCallback, options?: PlaceSearchOptions): Promise<Array<Place>> {
    return lookupPlaceWithNearOrInQuery(query, {
      search: (searchQuery) => this.executeSearch(searchQuery, options),
      geocodeLocation: (location, mode) => this.geocodeLocationBounds(location, mode),
      searchInBounds: (searchQuery, bounds) => this.lookupPlaceInBounds(searchQuery, bounds, undefined, options),
      combineFallbackQuery: (poi: string, location: string) => `${poi}, ${location}`,
      filterBoundedResults: true
    });
  }

  private async geocodeLocationBounds(location: string, mode: 'near' | 'in'): Promise<{ bounds: PlacesBoundingBox } | null> {
    await NominatimRateLimiter.wait();
    const url = buildNominatimSearchUrl(location, this.extensionSettings.country, { limit: 1, extratags: false });
    const response = await requestUrl({ url, headers: NOMINATIM_HEADERS });
    const data = parseNominatimResults(response.json);

    if (!data || data.length === 0 || !data[0].boundingbox) {
      return null;
    }

    const [minLat, maxLat, minLng, maxLng] = data[0].boundingbox.map(Number);
    const bounds = new PlacesBoundingBox(minLat, minLng, maxLat, maxLng);

    if (mode === 'near') {
      bounds.applyPaddingKm(km(0.5));
    }

    return { bounds };
  }

  public async lookupPlaceByCoordinates(coordinate: Coordinate): Promise<Place[]> {
    await NominatimRateLimiter.wait();
    const url = `${NOMINATIM_BASE_URL}/reverse?lat=${coordinate.latitude}&lon=${coordinate.longitude}&format=json&addressdetails=1&extratags=1&zoom=18&layer=poi`;

    const response = await requestUrl({ url, headers: NOMINATIM_HEADERS });
    const data: unknown = response.json;

    if (isNominatimResponse(data)) {
      return [nominatimPlace(data)];
    }

    return [];
  }

  public async lookupPlaceInBounds(query: string, bounds: PlacesBoundingBox, _onPartialResults?: PartialPlacesResultsCallback, options?: BoundedSearchOptions): Promise<Place[]> {
    try {
      await NominatimRateLimiter.wait();
      const parsedQuery = options?.literalName ? null : parseNearQuery(query);
      const searchQuery = parsedQuery
        ? `${parsedQuery.poi}, ${parsedQuery.location}`
        : query;

      const viewbox = `${bounds.minLng},${bounds.maxLat},${bounds.maxLng},${bounds.minLat}`;
      const url = buildNominatimSearchUrl(searchQuery, this.extensionSettings.country, { viewbox, bounded: true, osmExclusions: options?.osmExclusions });
      return await this.page(url, options);
    } catch (error) {
      logger.scope('Places').error('[Nominatim] lookupPlaceInBounds error:', error);

      throw error;
    }
  }

  private searchResults(data: INominatimResponse[], options?: PlaceSearchOptions): Place[] {
    return data.filter(item => !options?.osmExclusions?.some(({ key, value }) => {
      const tag = key === item.class ? item.type : item.extratags?.[key];

      return typeof tag === "string" && (value === "*" || tag === value);
    })).map(nominatimPlace);
  }

  private async executeSearch(query: string, options?: PlaceSearchOptions): Promise<Place[]> {
    await NominatimRateLimiter.wait();
    const url = buildNominatimSearchUrl(query, this.extensionSettings.country, options);
    return this.page(url, options);
  }

  private async page(url: string, options?: PlaceSearchOptions, excluded: number[] = []): Promise<Place[]> {
    const response = await requestUrl({ url, headers: NOMINATIM_HEADERS });
    const data = parseNominatimResults(response.json);
    const results = this.searchResults(data.filter(item => !excluded.includes(item.place_id)), options);
    if (results.length && data.length === 40 && excluded.length < 160) {
      const ids = [...excluded, ...data.map(item => item.place_id)];
      results[0].loadMoreResults = async () => {
        const next = new URL(url);
        next.searchParams.set("exclude_place_ids", ids.join(","));
        await NominatimRateLimiter.wait();
        return this.page(next.href, options, ids);
      };
    }
    return results;
  }
}
