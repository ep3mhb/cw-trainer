/**
 * The A0WX city picker on the Settings tab (r38, Mohammad approved the
 * mockup 11 Dec 2026: "use this style, example is Dubai"). One line names
 * the city A0WX reports, with the city in the accent colour; a search box
 * finds a city by its name or its country; "Show all 205 cities" lists them
 * by region for anyone who would rather browse. Works by touch and by keys
 * (arrows, Enter, Escape). What is typed stays in the browser: only the
 * chosen city's id is ever sent, as before.
 */

import { WEATHER_CITIES, WEATHER_REGIONS, foldForSearch, searchWeatherCities, weatherCity, type WeatherCity } from '../core/weather-live';
import { clear, el } from './dom';

export function cityPicker(options: { value: string; onChange: (id: string) => void }): HTMLElement {
  let current = weatherCity(options.value) ?? WEATHER_CITIES[0] as WeatherCity;
  let matches: WeatherCity[] = [];
  let active = 0;

  const cityName = el('b', { class: 'city-now-name' });
  const country = el('span');
  const now = el('p', { class: 'city-now', 'aria-live': 'polite' }, 'A0WX reports the weather for ', cityName, country);
  const input = el('input', {
    type: 'text', class: 'city-search', placeholder: 'Type a city or country, e.g. Shiraz',
    'aria-label': 'Find a city', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false',
    role: 'combobox', 'aria-expanded': 'false', 'aria-controls': 'city-results', 'aria-autocomplete': 'list',
  }) as HTMLInputElement;
  const clearBtn = el('button', { type: 'button', class: 'city-clear', 'aria-label': 'Clear', text: '×', hidden: true });
  const results = el('ul', { class: 'city-results', id: 'city-results', role: 'listbox', hidden: true });
  const none = el('p', { class: 'city-none hint', hidden: true });
  const box = el('div', { class: 'city-box' }, input, clearBtn, results, none);
  const chips = el('div', { class: 'city-all-body' });
  const all = el('details', { class: 'city-all' }, el('summary', { text: `Show all ${String(WEATHER_CITIES.length)} cities` }), chips);

  const showNow = (): void => {
    cityName.textContent = current.label;
    country.textContent = `, ${current.country}.`;
    for (const b of chips.querySelectorAll<HTMLButtonElement>('button[data-id]')) {
      b.setAttribute('aria-pressed', String(b.dataset['id'] === current.id));
    }
  };

  const choose = (c: WeatherCity): void => {
    current = c;
    options.onChange(c.id);
    input.value = '';
    closeList();
    showNow();
  };

  const closeList = (): void => {
    matches = [];
    results.hidden = true;
    none.hidden = true;
    clearBtn.hidden = input.value === '';
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  };

  /** The city name with the typed part in the accent colour. */
  const marked = (label: string, q: string): Node[] => {
    const i = q ? foldForSearch(label.replace(/[^A-Za-z0-9 ]/g, ' ')).indexOf(q) : -1;
    if (i < 0) return [document.createTextNode(label)];
    return [document.createTextNode(label.slice(0, i)), el('mark', { text: label.slice(i, i + q.length) }), document.createTextNode(label.slice(i + q.length))];
  };

  const renderList = (): void => {
    const q = foldForSearch(input.value);
    clearBtn.hidden = input.value === '';
    matches = searchWeatherCities(input.value);
    active = 0;
    clear(results);
    if (!q) { closeList(); return; }
    if (matches.length === 0) {
      results.hidden = true;
      none.hidden = false;
      none.textContent = `No city in the list matches “${input.value.trim()}”. Try another spelling, or open Show all ${String(WEATHER_CITIES.length)} cities.`;
      input.setAttribute('aria-expanded', 'false');
      return;
    }
    none.hidden = true;
    matches.forEach((c, i) => {
      const li = el('li', { role: 'option', id: `city-opt-${c.id}`, 'data-i': i },
        el('span', { class: 'city-opt-name' }, ...marked(c.label, q)),
        el('span', { class: 'city-opt-country', text: c.country }));
      // pointerdown, not click: the input's blur would close the list first.
      li.addEventListener('pointerdown', (e) => { e.preventDefault(); });
      li.addEventListener('click', () => { choose(c); });
      results.append(li);
    });
    results.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    markActive();
  };

  const markActive = (): void => {
    const items = results.children;
    for (let i = 0; i < items.length; i++) items[i]?.setAttribute('aria-selected', String(i === active));
    const a = items[active] as HTMLElement | undefined;
    if (a) { input.setAttribute('aria-activedescendant', a.id); a.scrollIntoView({ block: 'nearest' }); }
  };

  input.addEventListener('input', renderList);
  input.addEventListener('focus', () => { if (input.value) renderList(); });
  input.addEventListener('blur', () => { setTimeout(closeList, 150); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' && matches.length) { active = (active + 1) % matches.length; markActive(); e.preventDefault(); }
    else if (e.key === 'ArrowUp' && matches.length) { active = (active - 1 + matches.length) % matches.length; markActive(); e.preventDefault(); }
    else if (e.key === 'Enter') { const c = matches[active]; if (c) { choose(c); e.preventDefault(); } }
    else if (e.key === 'Escape') { input.value = ''; closeList(); }
    // The key pad listens for keys on the page; typing a city must not key Morse.
    e.stopPropagation();
  });
  clearBtn.addEventListener('pointerdown', (e) => { e.preventDefault(); });
  clearBtn.addEventListener('click', () => { input.value = ''; closeList(); input.focus(); });

  for (const region of WEATHER_REGIONS) {
    const row = el('div', { class: 'city-chips' });
    for (const c of WEATHER_CITIES.filter((x) => x.region === region)) {
      const b = el('button', { type: 'button', class: 'city-chip', 'data-id': c.id, title: c.country, text: c.label });
      b.addEventListener('click', () => { choose(c); });
      row.append(b);
    }
    chips.append(el('h3', { class: 'city-region', text: region }), row);
  }

  showNow();
  return el('div', { class: 'city-picker' }, el('div', { class: 'engraved city-caption', text: 'City' }), now, box, all);
}
