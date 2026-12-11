/**
 * Where A0WX's bulletins come from (Mohammad, 10 Dec 2026): live weather for
 * the city the member picked in Settings, fetched by our server from
 * Open-Meteo; the made-up practice reports when that fails or the app is
 * offline. The city choice is a preference of this browser, kept in
 * localStorage like the session token, and it is the only thing the
 * request carries.
 */

import { DEFAULT_WEATHER_CITY, liveBulletin, weatherCity, type LiveWeather } from '../core/weather-live';
import { weatherBulletin } from '../core/weather-rtty';
import type { Random } from '../core/random';
import { api } from './api';

const KEY = 'cw.weatherCity';
const REUSE_MS = 60_000;
let last: { cityId: string; at: number; w: LiveWeather } | null = null;
let failedUntil = 0;

export function readWeatherCity(): string {
  try {
    const id = window.localStorage.getItem(KEY);
    return id && weatherCity(id) ? id : DEFAULT_WEATHER_CITY;
  } catch {
    return DEFAULT_WEATHER_CITY;
  }
}

export function writeWeatherCity(id: string): void {
  try { window.localStorage.setItem(KEY, id); } catch { /* private mode: the default stays */ }
}

/** The next bulletin's text, and whether it carries live data. Never throws. */
export async function nextWeatherBulletin(random: Random): Promise<{ text: string; live: boolean }> {
  const city = weatherCity(readWeatherCity());
  if (city && Date.now() >= failedUntil) {
    try {
      // About one request per bulletin; the server's 5-minute cache answers
      // most of them, so the observation is as fresh as Open-Meteo has it.
      let w = last && last.cityId === city.id && Date.now() - last.at < REUSE_MS ? last.w : null;
      if (!w) {
        w = await api.weather(city.id);
        last = { cityId: city.id, at: Date.now(), w };
      }
      return { text: liveBulletin(w, city, new Date()), live: true };
    } catch {
      // Ask again only after a minute, not at every bulletin.
      last = null;
      failedUntil = Date.now() + 60_000;
    }
  }
  return { text: weatherBulletin(random, new Date()), live: false };
}
