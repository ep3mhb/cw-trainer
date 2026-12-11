import { describe, expect, it } from 'vitest';
import { rttyCanSend } from '../src/core/modems/rtty';
import { WEATHER_CITIES, WEATHER_REGIONS, searchWeatherCities, beaufort, compassPoint, liveBulletin, parseOpenMeteo, skyWords, weatherCity } from '../src/core/weather-live';

const sample = {
  current: { time: '2026-12-10T22:45', temperature_2m: -3.6, relative_humidity_2m: 63, pressure_msl: 1016.2, wind_speed_10m: 23, wind_direction_10m: 350, weather_code: 61 },
  daily: { temperature_2m_max: [27, 2.4], temperature_2m_min: [19, -5.2], weather_code: [1, 71] },
};

describe('live weather', () => {
  it('parses Open-Meteo, taking tomorrow from the second day', () => {
    const w = parseOpenMeteo(sample, 'tabriz');
    expect(w).toMatchObject({ cityId: 'tabriz', tempC: -3.6, code: 61, tomorrow: { maxC: 2.4, minC: -5.2, code: 71 } });
    expect(w?.atMs).toBe(Date.UTC(2026, 11, 10, 22, 45));
  });

  it('gives null for an answer with a value missing', () => {
    expect(parseOpenMeteo({ current: { ...sample.current, pressure_msl: null }, daily: sample.daily }, 'x')).toBeNull();
    expect(parseOpenMeteo('nonsense', 'x')).toBeNull();
  });

  it('words the sky, wind point and force', () => {
    expect(skyWords(0)).toBe('CLEAR');
    expect(skyWords(95)).toBe('THUNDERSTORMS');
    expect(compassPoint(350)).toBe('N');
    expect(compassPoint(225)).toBe('SW');
    expect(beaufort(0.5)).toBe(0);
    expect(beaufort(23)).toBe(6);
    expect(beaufort(70)).toBe(12);
  });

  it('writes a bulletin RTTY can send, credited to Open-Meteo', () => {
    const w = parseOpenMeteo(sample, 'tabriz');
    if (!w) throw new Error('parse');
    const text = liveBulletin(w, weatherCity('tabriz')!, new Date(Date.UTC(2026, 11, 10, 23, 0)));
    expect(text).toContain('TABRIZ WEATHER 102245 UTC');
    expect(text).toContain('SENT 2300 UTC. NEXT BULLETIN FOLLOWS');
    expect(text).toContain('TEMP MINUS 4 C');
    expect(text).toContain('WIND N 23 KNOTS, FORCE 6');
    expect(text).toContain('TOMORROW SNOW. MAX 2 C, MIN MINUS 5 C.');
    expect(text).toContain('OPEN-METEO.COM');
    for (const ch of text) if (ch !== '\n') expect(rttyCanSend(ch), ch).toBe(true);
  });

  it('has unique city ids and RTTY-safe names', () => {
    expect(new Set(WEATHER_CITIES.map((c) => c.id)).size).toBe(WEATHER_CITIES.length);
    for (const c of WEATHER_CITIES) for (const ch of c.name) expect(rttyCanSend(ch)).toBe(true);
  });

  it('lists the 205 cities of the r38 picker, by region', () => {
    expect(WEATHER_CITIES.length).toBe(205);
    const per = (r: string) => WEATHER_CITIES.filter((c) => c.region === r).length;
    expect(WEATHER_REGIONS.map(per)).toEqual([8, 34, 15, 21, 67, 32, 20, 6, 2]);
    for (const c of WEATHER_CITIES) {
      expect(Math.abs(c.lat)).toBeLessThanOrEqual(90);
      expect(Math.abs(c.lon)).toBeLessThanOrEqual(180);
      expect(c.id).toMatch(/^[a-z-]{2,30}$/); // the server's route pattern
      expect(c.country.length).toBeGreaterThan(1);
    }
  });

  it('has all 31 Iranian provincial capitals', () => {
    const capitals = ['Tehran', 'Mashhad', 'Isfahan', 'Karaj', 'Shiraz', 'Tabriz', 'Qom', 'Ahvaz', 'Kermanshah', 'Urmia', 'Rasht',
      'Zahedan', 'Hamadan', 'Kerman', 'Yazd', 'Ardabil', 'Bandar Abbas', 'Arak', 'Zanjan', 'Sanandaj', 'Qazvin', 'Khorramabad',
      'Gorgan', 'Sari', 'Bojnurd', 'Birjand', 'Ilam', 'Bushehr', 'Shahrekord', 'Yasuj', 'Semnan'];
    expect(capitals.length).toBe(31);
    for (const n of capitals) expect(WEATHER_CITIES.find((c) => c.label === n)?.country, n).toBe('Iran');
  });

  it('keeps every 0.16.0 city id, so saved choices still work', () => {
    const old = ['dubai', 'abu-dhabi', 'muscat', 'doha', 'manama', 'kuwait', 'riyadh', 'jeddah', 'baghdad', 'cairo', 'tehran', 'mashhad',
      'isfahan', 'shiraz', 'tabriz', 'bandar-abbas', 'rasht', 'istanbul', 'london', 'berlin', 'new-york', 'tokyo', 'sydney'];
    for (const id of old) expect(weatherCity(id), id).toBeDefined();
    expect(weatherCity('kuwait')?.label).toBe('Kuwait City');
    expect(weatherCity('dubai')?.country).toBe('United Arab Emirates');
  });

  it('searches as the mockup shows: names starting with the text first, then containing it', () => {
    expect(searchWeatherCities('sh').slice(0, 8).map((c) => c.label)).toEqual(
      ['Shahrekord', 'Sharjah', 'Shiraz', 'Ashgabat', 'Bushehr', 'Kermanshah', 'Kish', 'Mashhad']);
    expect(searchWeatherCities('san').map((c) => c.label)).toEqual(['San Francisco', 'San Jose', 'Sanandaj', 'Santiago', 'Santo Domingo']);
    expect(searchWeatherCities('SHIRAZ')[0]?.id).toBe('shiraz');
    expect(searchWeatherCities('  ')).toEqual([]);
    expect(searchWeatherCities('zzzz')).toEqual([]);
  });

  it('finds cities by country too', () => {
    // The 34 cities of Iran, then Tirana (which has "iran" inside its name).
    const iran = searchWeatherCities('iran');
    expect(iran.slice(0, 34).every((c) => c.country === 'Iran')).toBe(true);
    expect(iran[34]?.label).toBe('Tirana');
    expect(iran.length).toBe(35);
    expect(searchWeatherCities('costa').map((c) => c.label)).toEqual(['San Jose']);
    expect(searchWeatherCities('São Paulo')[0]?.label).toBe('Sao Paulo');
  });
});
