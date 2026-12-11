/**
 * Live weather for the A0WX practice broadcast (Mohammad, 10 Dec 2026:
 * "need now"). The server fetches current conditions and tomorrow's
 * forecast from Open-Meteo (open-meteo.com, free, no key; data under
 * CC BY 4.0, so every bulletin and the Help credit it) for the city the
 * member picks in Settings, and A0WX sends them. When the fetch fails, or
 * the app is offline, A0WX falls back to its made-up practice reports.
 *
 * Pure: no network, no DOM. The server parses with `parseOpenMeteo`; the
 * app turns the result into RTTY text with `liveBulletin`.
 */

import { WX_CALL, bulletinTime } from './weather-rtty';

export interface WeatherCity {
  id: string;
  /** As sent in RTTY: capitals, letters and spaces only. */
  name: string;
  /** As shown in the app, e.g. "Dubai". */
  label: string;
  /** As shown in the app, e.g. "United Arab Emirates". */
  country: string;
  /** The group it is listed under in "Show all cities". */
  region: string;
  lat: number;
  lon: number;
}

/** Groups for "Show all cities", in display order. */
export const WEATHER_REGIONS = Object.freeze([
  'United Arab Emirates', 'Iran', 'Other Gulf states', 'Middle East and neighbours', 'Europe',
  'North and Central America', 'South America', 'Asia and Pacific', 'Africa',
] as const);

type Row = readonly [label: string, country: string, lat: number, lon: number, id?: string];

/**
 * The 205 cities of the r38 city picker (Mohammad approved the mockup,
 * 11 Dec 2026): UAE 8, Iran 34 (all 31 provincial capitals plus Kish,
 * Qeshm and Chabahar), other Gulf states 15, Middle East and neighbours 21,
 * Europe 67, North and Central America 32, South America 20, Asia and
 * Pacific 6, Africa 2. Coordinates are fixed here, so the server never
 * looks a place name up and members' typing never leaves the browser.
 * Ids of the first 23 cities (0.16.0) are kept, so saved choices still work.
 */
const ROWS: Record<(typeof WEATHER_REGIONS)[number], readonly Row[]> = {
  'United Arab Emirates': [
    ['Dubai', 'United Arab Emirates', 25.27, 55.30], ['Abu Dhabi', 'United Arab Emirates', 24.45, 54.38],
    ['Sharjah', 'United Arab Emirates', 25.35, 55.39], ['Ajman', 'United Arab Emirates', 25.41, 55.44],
    ['Umm Al Quwain', 'United Arab Emirates', 25.56, 55.55], ['Ras Al Khaimah', 'United Arab Emirates', 25.79, 55.94],
    ['Fujairah', 'United Arab Emirates', 25.12, 56.33], ['Al Ain', 'United Arab Emirates', 24.21, 55.74],
  ],
  Iran: [
    ['Tehran', 'Iran', 35.69, 51.39], ['Mashhad', 'Iran', 36.30, 59.61], ['Isfahan', 'Iran', 32.65, 51.67],
    ['Karaj', 'Iran', 35.84, 50.94], ['Shiraz', 'Iran', 29.59, 52.58], ['Tabriz', 'Iran', 38.08, 46.29],
    ['Qom', 'Iran', 34.64, 50.88], ['Ahvaz', 'Iran', 31.32, 48.67], ['Kermanshah', 'Iran', 34.31, 47.07],
    ['Urmia', 'Iran', 37.55, 45.08], ['Rasht', 'Iran', 37.28, 49.58], ['Zahedan', 'Iran', 29.50, 60.86],
    ['Hamadan', 'Iran', 34.80, 48.51], ['Kerman', 'Iran', 30.28, 57.08], ['Yazd', 'Iran', 31.90, 54.37],
    ['Ardabil', 'Iran', 38.25, 48.29], ['Bandar Abbas', 'Iran', 27.18, 56.27], ['Arak', 'Iran', 34.09, 49.69],
    ['Zanjan', 'Iran', 36.67, 48.48], ['Sanandaj', 'Iran', 35.31, 47.00], ['Qazvin', 'Iran', 36.27, 50.00],
    ['Khorramabad', 'Iran', 33.49, 48.36], ['Gorgan', 'Iran', 36.84, 54.43], ['Sari', 'Iran', 36.56, 53.06],
    ['Bojnurd', 'Iran', 37.47, 57.33], ['Birjand', 'Iran', 32.87, 59.22], ['Ilam', 'Iran', 33.64, 46.42],
    ['Bushehr', 'Iran', 28.92, 50.84], ['Shahrekord', 'Iran', 32.33, 50.86], ['Yasuj', 'Iran', 30.67, 51.59],
    ['Semnan', 'Iran', 35.58, 53.39], ['Kish', 'Iran', 26.54, 53.98], ['Qeshm', 'Iran', 26.96, 56.27],
    ['Chabahar', 'Iran', 25.29, 60.64],
  ],
  'Other Gulf states': [
    ['Muscat', 'Oman', 23.59, 58.41], ['Salalah', 'Oman', 17.02, 54.09], ['Sohar', 'Oman', 24.35, 56.71],
    ['Nizwa', 'Oman', 22.93, 57.53], ['Sur', 'Oman', 22.57, 59.53], ['Doha', 'Qatar', 25.29, 51.53],
    ['Manama', 'Bahrain', 26.23, 50.59], ['Kuwait City', 'Kuwait', 29.38, 47.99, 'kuwait'],
    ['Riyadh', 'Saudi Arabia', 24.71, 46.68], ['Jeddah', 'Saudi Arabia', 21.49, 39.19], ['Mecca', 'Saudi Arabia', 21.42, 39.83],
    ['Medina', 'Saudi Arabia', 24.47, 39.61], ['Dammam', 'Saudi Arabia', 26.43, 50.10], ['Tabuk', 'Saudi Arabia', 28.38, 36.57],
    ['Abha', 'Saudi Arabia', 18.22, 42.51],
  ],
  'Middle East and neighbours': [
    ['Baghdad', 'Iraq', 33.31, 44.37], ['Basra', 'Iraq', 30.51, 47.78], ['Erbil', 'Iraq', 36.19, 44.01],
    ['Najaf', 'Iraq', 32.03, 44.35], ['Karbala', 'Iraq', 32.62, 44.02], ['Amman', 'Jordan', 31.95, 35.93],
    ['Beirut', 'Lebanon', 33.89, 35.50], ['Damascus', 'Syria', 33.51, 36.29], ['Cairo', 'Egypt', 30.04, 31.24],
    ['Alexandria', 'Egypt', 31.20, 29.92], ['Istanbul', 'Turkey', 41.01, 28.98], ['Ankara', 'Turkey', 39.93, 32.86],
    ['Baku', 'Azerbaijan', 40.41, 49.87], ['Yerevan', 'Armenia', 40.18, 44.51], ['Tbilisi', 'Georgia', 41.72, 44.79],
    ['Kabul', 'Afghanistan', 34.56, 69.21], ['Herat', 'Afghanistan', 34.35, 62.20], ['Karachi', 'Pakistan', 24.86, 67.01],
    ['Islamabad', 'Pakistan', 33.68, 73.05], ['Lahore', 'Pakistan', 31.55, 74.34], ['Ashgabat', 'Turkmenistan', 37.96, 58.33],
  ],
  Europe: [
    ['London', 'United Kingdom', 51.51, -0.13], ['Paris', 'France', 48.86, 2.35], ['Berlin', 'Germany', 52.52, 13.40],
    ['Amsterdam', 'Netherlands', 52.37, 4.90], ['Rome', 'Italy', 41.90, 12.50], ['Madrid', 'Spain', 40.42, -3.70],
    ['Moscow', 'Russia', 55.76, 37.62], ['Manchester', 'United Kingdom', 53.48, -2.24], ['Birmingham', 'United Kingdom', 52.49, -1.89],
    ['Edinburgh', 'United Kingdom', 55.95, -3.19], ['Glasgow', 'United Kingdom', 55.86, -4.25], ['Dublin', 'Ireland', 53.35, -6.26],
    ['Marseille', 'France', 43.30, 5.37], ['Lyon', 'France', 45.76, 4.84], ['Nice', 'France', 43.70, 7.27],
    ['Hamburg', 'Germany', 53.55, 9.99], ['Munich', 'Germany', 48.14, 11.58], ['Frankfurt', 'Germany', 50.11, 8.68],
    ['Cologne', 'Germany', 50.94, 6.96], ['Rotterdam', 'Netherlands', 51.92, 4.48], ['Brussels', 'Belgium', 50.85, 4.35],
    ['Luxembourg', 'Luxembourg', 49.61, 6.13], ['Zurich', 'Switzerland', 47.38, 8.54], ['Geneva', 'Switzerland', 46.20, 6.14],
    ['Bern', 'Switzerland', 46.95, 7.45], ['Vienna', 'Austria', 48.21, 16.37], ['Milan', 'Italy', 45.46, 9.19],
    ['Naples', 'Italy', 40.85, 14.27], ['Venice', 'Italy', 45.44, 12.32], ['Palermo', 'Italy', 38.12, 13.36],
    ['Barcelona', 'Spain', 41.39, 2.17], ['Valencia', 'Spain', 39.47, -0.38], ['Seville', 'Spain', 37.39, -5.98],
    ['Lisbon', 'Portugal', 38.72, -9.14], ['Porto', 'Portugal', 41.15, -8.61], ['Copenhagen', 'Denmark', 55.68, 12.57],
    ['Oslo', 'Norway', 59.91, 10.75], ['Bergen', 'Norway', 60.39, 5.32], ['Stockholm', 'Sweden', 59.33, 18.07],
    ['Gothenburg', 'Sweden', 57.71, 11.97], ['Helsinki', 'Finland', 60.17, 24.94], ['Reykjavik', 'Iceland', 64.15, -21.94],
    ['Warsaw', 'Poland', 52.23, 21.01], ['Krakow', 'Poland', 50.06, 19.94], ['Prague', 'Czechia', 50.08, 14.44],
    ['Bratislava', 'Slovakia', 48.15, 17.11], ['Budapest', 'Hungary', 47.50, 19.04], ['Bucharest', 'Romania', 44.43, 26.10],
    ['Sofia', 'Bulgaria', 42.70, 23.32], ['Athens', 'Greece', 37.98, 23.73], ['Thessaloniki', 'Greece', 40.64, 22.94],
    ['Belgrade', 'Serbia', 44.79, 20.45], ['Zagreb', 'Croatia', 45.81, 15.98], ['Ljubljana', 'Slovenia', 46.06, 14.51],
    ['Sarajevo', 'Bosnia and Herzegovina', 43.86, 18.41], ['Tirana', 'Albania', 41.33, 19.82], ['Skopje', 'North Macedonia', 42.00, 21.43],
    ['Kyiv', 'Ukraine', 50.45, 30.52], ['Odesa', 'Ukraine', 46.48, 30.73], ['Minsk', 'Belarus', 53.90, 27.56],
    ['Vilnius', 'Lithuania', 54.69, 25.28], ['Riga', 'Latvia', 56.95, 24.11], ['Tallinn', 'Estonia', 59.44, 24.75],
    ['Chisinau', 'Moldova', 47.01, 28.86], ['Nicosia', 'Cyprus', 35.19, 33.38], ['Valletta', 'Malta', 35.90, 14.51],
    ['Saint Petersburg', 'Russia', 59.93, 30.34],
  ],
  'North and Central America': [
    ['New York', 'United States', 40.71, -74.01], ['Washington', 'United States', 38.91, -77.04], ['Toronto', 'Canada', 43.65, -79.38],
    ['Los Angeles', 'United States', 34.05, -118.24], ['Boston', 'United States', 42.36, -71.06], ['Chicago', 'United States', 41.88, -87.63],
    ['Miami', 'United States', 25.76, -80.19], ['Atlanta', 'United States', 33.75, -84.39], ['Houston', 'United States', 29.76, -95.37],
    ['Dallas', 'United States', 32.78, -96.80], ['Denver', 'United States', 39.74, -104.99], ['Phoenix', 'United States', 33.45, -112.07],
    ['San Francisco', 'United States', 37.77, -122.42], ['Seattle', 'United States', 47.61, -122.33], ['Las Vegas', 'United States', 36.17, -115.14],
    ['Anchorage', 'United States', 61.22, -149.90], ['Honolulu', 'United States', 21.31, -157.86], ['Montreal', 'Canada', 45.50, -73.57],
    ['Ottawa', 'Canada', 45.42, -75.70], ['Vancouver', 'Canada', 49.28, -123.12], ['Calgary', 'Canada', 51.05, -114.07],
    ['Halifax', 'Canada', 44.65, -63.58], ['Mexico City', 'Mexico', 19.43, -99.13], ['Guadalajara', 'Mexico', 20.67, -103.35],
    ['Monterrey', 'Mexico', 25.69, -100.32], ['Cancun', 'Mexico', 21.16, -86.85], ['Havana', 'Cuba', 23.11, -82.37],
    ['Guatemala City', 'Guatemala', 14.63, -90.51], ['San Jose', 'Costa Rica', 9.93, -84.08], ['Panama City', 'Panama', 8.98, -79.52],
    ['Kingston', 'Jamaica', 17.97, -76.79], ['Santo Domingo', 'Dominican Republic', 18.49, -69.93],
  ],
  'South America': [
    ['Sao Paulo', 'Brazil', -23.55, -46.63], ['Rio de Janeiro', 'Brazil', -22.91, -43.17], ['Brasilia', 'Brazil', -15.79, -47.88],
    ['Salvador', 'Brazil', -12.97, -38.50], ['Manaus', 'Brazil', -3.12, -60.02], ['Buenos Aires', 'Argentina', -34.60, -58.38],
    ['Cordoba', 'Argentina', -31.42, -64.18], ['Mendoza', 'Argentina', -32.89, -68.84], ['Santiago', 'Chile', -33.45, -70.67],
    ['Punta Arenas', 'Chile', -53.16, -70.91], ['Lima', 'Peru', -12.05, -77.04], ['Cusco', 'Peru', -13.53, -71.97],
    ['Bogota', 'Colombia', 4.71, -74.07], ['Medellin', 'Colombia', 6.24, -75.58], ['Caracas', 'Venezuela', 10.48, -66.90],
    ['Quito', 'Ecuador', -0.18, -78.47], ['Guayaquil', 'Ecuador', -2.19, -79.89], ['La Paz', 'Bolivia', -16.50, -68.15],
    ['Asuncion', 'Paraguay', -25.26, -57.58], ['Montevideo', 'Uruguay', -34.90, -56.16],
  ],
  'Asia and Pacific': [
    ['Tokyo', 'Japan', 35.68, 139.69], ['Beijing', 'China', 39.90, 116.41], ['Delhi', 'India', 28.61, 77.21],
    ['Mumbai', 'India', 19.08, 72.88], ['Singapore', 'Singapore', 1.35, 103.82], ['Sydney', 'Australia', -33.87, 151.21],
  ],
  Africa: [
    ['Johannesburg', 'South Africa', -26.20, 28.05], ['Nairobi', 'Kenya', -1.29, 36.82],
  ],
};

/**
 * Cities a member can choose from. A fixed list, so no place name a member
 * types ever goes to a third party, and the server can cache per city. The
 * server checks the requested id against this same list.
 */
export const WEATHER_CITIES: readonly WeatherCity[] = Object.freeze(
  WEATHER_REGIONS.flatMap((region) => ROWS[region].map(([label, country, lat, lon, id]): WeatherCity => ({
    id: id ?? label.toLowerCase().replace(/ /g, '-'),
    name: label.toUpperCase(),
    label, country, region, lat, lon,
  }))),
);

export const DEFAULT_WEATHER_CITY = 'dubai';

/** Lower case, accents and punctuation gone, for matching what a member types. */
export function foldForSearch(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Cities matching what the member typed, best first: city names that start
 * with it, then a later word of the name ("Jose" finds San Jose), then
 * cities of a country that starts with it ("iran"), then names containing
 * it anywhere. Each group alphabetical. Empty text finds nothing.
 */
export function searchWeatherCities(text: string): WeatherCity[] {
  const q = foldForSearch(text);
  if (!q) return [];
  const wordStart = (s: string): boolean => s.startsWith(q) || s.split(' ').some((w) => w.startsWith(q));
  const rank = (c: WeatherCity): number => {
    const name = foldForSearch(c.label);
    if (name.startsWith(q)) return 0;
    if (wordStart(name)) return 1;
    if (wordStart(foldForSearch(c.country))) return 2;
    if (name.includes(q)) return 3;
    return -1;
  };
  return WEATHER_CITIES
    .map((c) => ({ c, r: rank(c) }))
    .filter((x) => x.r >= 0)
    .sort((a, b) => a.r - b.r || a.c.label.localeCompare(b.c.label))
    .map((x) => x.c);
}

export function weatherCity(id: string): WeatherCity | undefined {
  return WEATHER_CITIES.find((c) => c.id === id);
}

/** What the server sends the app: a city's weather at one moment. */
export interface LiveWeather {
  cityId: string;
  /** When Open-Meteo's current values are for, ms since 1970 (UTC). */
  atMs: number;
  tempC: number;
  humidityPct: number;
  pressureHpa: number;
  windKn: number;
  windFromDeg: number;
  code: number;
  tomorrow: { maxC: number; minC: number; code: number };
}

/** The Open-Meteo forecast request for a city: current values and two days. */
export function openMeteoUrl(city: WeatherCity): string {
  const q = new URLSearchParams({
    latitude: city.lat.toFixed(2),
    longitude: city.lon.toFixed(2),
    current: 'temperature_2m,relative_humidity_2m,pressure_msl,wind_speed_10m,wind_direction_10m,weather_code',
    daily: 'temperature_2m_max,temperature_2m_min,weather_code',
    wind_speed_unit: 'kn',
    timezone: 'UTC',
    forecast_days: '2',
  });
  return `https://api.open-meteo.com/v1/forecast?${q.toString()}`;
}

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** Open-Meteo's answer as LiveWeather, or null when anything needed is missing. */
export function parseOpenMeteo(json: unknown, cityId: string): LiveWeather | null {
  if (typeof json !== 'object' || json === null) return null;
  const j = json as { current?: Record<string, unknown>; daily?: Record<string, unknown> };
  const c = j.current;
  const d = j.daily;
  if (!c || !d) return null;
  const at = typeof c.time === 'string' ? Date.parse(`${c.time}Z`) : NaN;
  const pick = (k: string, i: number): number | null => {
    const a = d[k];
    return Array.isArray(a) ? num(a[i]) : null;
  };
  const values = {
    tempC: num(c.temperature_2m), humidityPct: num(c.relative_humidity_2m), pressureHpa: num(c.pressure_msl),
    windKn: num(c.wind_speed_10m), windFromDeg: num(c.wind_direction_10m), code: num(c.weather_code),
    maxC: pick('temperature_2m_max', 1), minC: pick('temperature_2m_min', 1), tCode: pick('weather_code', 1),
  };
  if (!Number.isFinite(at) || Object.values(values).some((v) => v === null)) return null;
  const v = values as Record<keyof typeof values, number>;
  return {
    cityId, atMs: at, tempC: v.tempC, humidityPct: v.humidityPct, pressureHpa: v.pressureHpa,
    windKn: v.windKn, windFromDeg: v.windFromDeg, code: v.code,
    tomorrow: { maxC: v.maxC, minC: v.minC, code: v.tCode },
  };
}

/** WMO weather code in words, as a bulletin says it. */
export function skyWords(code: number): string {
  if (code === 0) return 'CLEAR';
  if (code === 1) return 'MAINLY CLEAR';
  if (code === 2) return 'PARTLY CLOUDY';
  if (code === 3) return 'OVERCAST';
  if (code === 45 || code === 48) return 'FOG';
  if (code >= 51 && code <= 57) return 'DRIZZLE';
  if (code >= 61 && code <= 67) return 'RAIN';
  if (code >= 71 && code <= 77) return 'SNOW';
  if (code >= 80 && code <= 82) return 'RAIN SHOWERS';
  if (code === 85 || code === 86) return 'SNOW SHOWERS';
  if (code >= 95) return 'THUNDERSTORMS';
  return 'NO REPORT';
}

const POINTS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const;
/** The eight compass points, for where the wind blows from. */
export function compassPoint(deg: number): string {
  return POINTS[Math.round((((deg % 360) + 360) % 360) / 45) % 8] as string;
}

/** Wind in knots on the Beaufort scale, as sea bulletins give it. */
export function beaufort(kn: number): number {
  const limits = [1, 4, 7, 11, 17, 22, 28, 34, 41, 48, 56, 64];
  const i = limits.findIndex((l) => kn < l);
  return i === -1 ? 12 : i;
}

const hhmm = (d: Date): string => `${String(d.getUTCHours()).padStart(2, '0')}${String(d.getUTCMinutes()).padStart(2, '0')}`;

const signed = (n: number): string => (Math.round(n) < 0 ? `MINUS ${String(-Math.round(n))}` : String(Math.round(n)));

/** One live bulletin, in the same shape as the practice one. Characters RTTY can send only. */
export function liveBulletin(w: LiveWeather, city: WeatherCity, sentAt: Date): string {
  const lines: string[] = [];
  lines.push('RYRYRYRYRYRYRYRYRYRY');
  lines.push(`CQ CQ CQ DE ${WX_CALL} ${WX_CALL} ${WX_CALL}`);
  lines.push('RTTY PRACTICE WEATHER BROADCAST');
  // The time the weather was observed: Open-Meteo's 15-minute slot, in UTC
  // (Mohammad, 11 Dec 2026). The time the bulletin went out is in the sign-off.
  lines.push(`${city.name} WEATHER ${bulletinTime(new Date(w.atMs))} UTC`);
  lines.push(`SKY ${skyWords(w.code)}. TEMP ${signed(w.tempC)} C. HUMIDITY ${String(Math.round(w.humidityPct))} PCT.`);
  lines.push(`WIND ${compassPoint(w.windFromDeg)} ${String(Math.round(w.windKn))} KNOTS, FORCE ${String(beaufort(w.windKn))}. PRESSURE ${String(Math.round(w.pressureHpa))} HPA.`);
  lines.push(`TOMORROW ${skyWords(w.tomorrow.code)}. MAX ${signed(w.tomorrow.maxC)} C, MIN ${signed(w.tomorrow.minC)} C.`);
  lines.push('LIVE DATA FROM OPEN-METEO.COM');
  lines.push(`SENT ${hhmm(sentAt)} UTC. NEXT BULLETIN FOLLOWS DE ${WX_CALL}`);
  lines.push('NNNN');
  return `${lines.join('\n')}\n\n`;
}
