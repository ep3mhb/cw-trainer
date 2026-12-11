/**
 * Live weather for the A0WX practice broadcast (app src/core/weather-live.ts).
 * The server asks Open-Meteo, not each browser, so members' addresses never
 * reach a third party and one answer per city serves everyone for a while.
 */

import { openMeteoUrl, parseOpenMeteo, weatherCity, type LiveWeather } from '../../src/core/weather-live';

/** How long one city's answer is reused. Open-Meteo's current values move every 15 minutes; with the app's own 1-minute reuse a bulletin's data is at most about 20 minutes old. */
export const WEATHER_TTL_MS = 5 * 60_000;
/** After a failed fetch, how long before trying that city again. */
export const WEATHER_RETRY_MS = 60_000;
const FETCH_TIMEOUT_MS = 6_000;

type FetchFn = (url: string, init: { signal: AbortSignal }) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

export class WeatherService {
  private readonly cache = new Map<string, { at: number; data: LiveWeather | null }>();
  private readonly pending = new Map<string, Promise<LiveWeather | null>>();

  constructor(
    private readonly fetchFn: FetchFn = (url, init) => fetch(url, init),
    private readonly now: () => number = () => Date.now(),
    private readonly log: (line: string) => void = () => undefined,
  ) {}

  /** A city's weather; null when the city is unknown or Open-Meteo did not answer. */
  async forCity(cityId: string): Promise<LiveWeather | null> {
    const city = weatherCity(cityId);
    if (!city) return null;
    const hit = this.cache.get(city.id);
    if (hit && this.now() - hit.at < (hit.data ? WEATHER_TTL_MS : WEATHER_RETRY_MS)) return hit.data;
    let p = this.pending.get(city.id);
    if (!p) {
      p = this.fetchCity(city.id).finally(() => this.pending.delete(city.id));
      this.pending.set(city.id, p);
    }
    return p;
  }

  private async fetchCity(cityId: string): Promise<LiveWeather | null> {
    const city = weatherCity(cityId);
    if (!city) return null;
    let data: LiveWeather | null = null;
    try {
      const res = await this.fetchFn(openMeteoUrl(city), { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
      if (res.ok) data = parseOpenMeteo(await res.json(), city.id);
      else this.log(`weather ${city.id}: Open-Meteo answered ${String(res.status)}`);
    } catch (e) {
      this.log(`weather ${city.id}: ${e instanceof Error ? e.message : String(e)}`);
    }
    this.cache.set(city.id, { at: this.now(), data });
    return data;
  }
}
