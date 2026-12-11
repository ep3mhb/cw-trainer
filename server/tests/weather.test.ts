/**
 * Live weather for A0WX: the server's Open-Meteo fetch, cache and route.
 */

import { describe, expect, it } from 'vitest';
import { WeatherService, WEATHER_RETRY_MS, WEATHER_TTL_MS } from '../src/weather';
import { world } from './helpers';

const sample = {
  current: { time: '2026-12-10T22:45', temperature_2m: 21.4, relative_humidity_2m: 63, pressure_msl: 1016.2, wind_speed_10m: 9.7, wind_direction_10m: 315, weather_code: 2 },
  daily: { temperature_2m_max: [27, 26.6], temperature_2m_min: [19, 18.2], weather_code: [1, 3] },
};

function fakeFetch(answers: (() => unknown)[]) {
  const calls: string[] = [];
  const fn = async (url: string) => {
    calls.push(url);
    const a = answers.shift();
    if (!a) throw new Error('offline');
    const body = a();
    if (body instanceof Error) throw body;
    return { ok: true, status: 200, json: async () => body };
  };
  return { fn, calls };
}

describe('WeatherService', () => {
  it('fetches a known city from Open-Meteo and parses it', async () => {
    const f = fakeFetch([() => sample]);
    const w = await new WeatherService(f.fn, () => 0).forCity('dubai');
    expect(f.calls[0]).toContain('api.open-meteo.com/v1/forecast');
    expect(f.calls[0]).toContain('latitude=25.27');
    expect(w).toMatchObject({ cityId: 'dubai', tempC: 21.4, windKn: 9.7, tomorrow: { maxC: 26.6, minC: 18.2, code: 3 } });
  });

  it('refuses an unknown city without fetching', async () => {
    const f = fakeFetch([() => sample]);
    expect(await new WeatherService(f.fn, () => 0).forCity('atlantis')).toBeNull();
    expect(f.calls).toHaveLength(0);
  });

  it('reuses an answer for its lifetime, then asks again', async () => {
    let t = 0;
    const f = fakeFetch([() => sample, () => sample]);
    const s = new WeatherService(f.fn, () => t);
    await s.forCity('tehran'); t = WEATHER_TTL_MS - 1; await s.forCity('tehran');
    expect(f.calls).toHaveLength(1);
    t = WEATHER_TTL_MS + 1; await s.forCity('tehran');
    expect(f.calls).toHaveLength(2);
  });

  it('answers null when Open-Meteo fails, and retries after a minute', async () => {
    let t = 0;
    const f = fakeFetch([() => new Error('down'), () => sample]);
    const s = new WeatherService(f.fn, () => t);
    expect(await s.forCity('muscat')).toBeNull();
    t = WEATHER_RETRY_MS - 1; expect(await s.forCity('muscat')).toBeNull();
    expect(f.calls).toHaveLength(1);
    t = WEATHER_RETRY_MS + 1; expect(await s.forCity('muscat')).not.toBeNull();
  });
});

describe('GET /api/weather/:city', () => {
  it('answers 200 with the weather, 503 when there is none, 404 for a bad path', async () => {
    const w = world();
    w.api.weather = new WeatherService(fakeFetch([() => sample]).fn, () => 0);
    const ok = await w.api.handle({ method: 'GET', path: '/api/weather/dubai', token: null, body: null });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ cityId: 'dubai', tempC: 21.4 });
    const none = await w.api.handle({ method: 'GET', path: '/api/weather/atlantis', token: null, body: null });
    expect(none.status).toBe(503);
    const badPath = await w.api.handle({ method: 'GET', path: '/api/weather/Dubai!', token: null, body: null });
    expect(badPath.status).toBe(404);
  });
});

describe('r38 city list on the server', () => {
  it('serves a new city (Shahrekord) and still refuses one not in the list', async () => {
    const f = fakeFetch([() => sample]);
    const svc = new WeatherService(f.fn, () => 0);
    expect(await svc.forCity('shahrekord')).not.toBeNull();
    expect(f.calls[0]).toContain('latitude=32.33');
    expect(await svc.forCity('atlantis')).toBeNull();
    expect(f.calls.length).toBe(1);
  });
});
