'use strict';

const STORAGE_KEY = 'lab4-weather-v1';
const FORECAST_API = 'https://api.open-meteo.com/v1/forecast';
const SEARCH_API = 'https://geocoding-api.open-meteo.com/v1/search';
const $ = selector => document.querySelector(selector);
const citiesElement = $('#cities');
const weatherElement = $('#weather');
const content = $('#weather-content');
const refreshButton = $('#refresh');
const dialog = $('#city-dialog');
const input = $('#city-input');
const suggestions = $('#city-suggestions');
const searchStatus = $('#search-status');
const fieldError = $('#city-error');
const reports = new Map();
const weatherRequests = new Map();

let locations = [];
let activeId = null;
let locating = false;
let refreshing = false;
let searchTimer;
let searchController;
let searchVersion = 0;
let results = [];
let selectedCity = null;
let highlighted = -1;

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function coordinatesValid(place) {
  return Number.isFinite(place?.latitude) && Math.abs(place.latitude) <= 90 &&
    Number.isFinite(place?.longitude) && Math.abs(place.longitude) <= 180;
}

function locationValid(place) {
  return coordinatesValid(place) && typeof place.id === 'string' &&
    (place.id === 'geo' || /^city-\d+$/.test(place.id)) &&
    typeof place.name === 'string' && place.name.length > 0 && place.name.length <= 200 &&
    typeof place.region === 'string' && place.region.length <= 300;
}

function storageWarning() {
  const warning = $('#storage-warning');
  warning.textContent = 'Браузер не разрешает сохранение данных. Прогноз работает, но после закрытия страницы города могут не сохраниться.';
  warning.hidden = false;
}

function restore() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (!saved || saved.version !== 1 || !Array.isArray(saved.locations)) return;
    const ids = new Set();
    locations = saved.locations.filter(place => {
      if (!locationValid(place) || ids.has(place.id)) return false;
      ids.add(place.id);
      return true;
    });
    activeId = locations.some(place => place.id === saved.activeId)
      ? saved.activeId : locations[0]?.id ?? null;
  } catch (error) {
    // Повреждённое хранилище не мешает начать работу заново.
    if (!(error instanceof SyntaxError)) storageWarning();
  }
}

function save() {
  try {
    // Погода не кэшируется: после открытия страницы всегда нужны новые запросы.
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, locations, activeId }));
  } catch {
    storageWarning();
  }
}

function temperature(value, unit = '°') {
  if (!Number.isFinite(value)) return '—';
  const rounded = Math.round(value);
  return `${rounded > 0 ? '+' : ''}${Object.is(rounded, -0) ? 0 : rounded}${unit}`;
}

function number(value, suffix = '') {
  return Number.isFinite(value) ? `${new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 }).format(value)}${suffix}` : '—';
}

function weather(code, isDay = 1) {
  if (code === 0) return { text: isDay ? 'Ясно' : 'Ясная ночь', icon: isDay ? '☀️' : '🌙' };
  if (code === 1) return { text: 'Преимущественно ясно', icon: isDay ? '🌤️' : '🌙' };
  if (code === 2) return { text: 'Переменная облачность', icon: '⛅' };
  if (code === 3) return { text: 'Пасмурно', icon: '☁️' };
  if ([45, 48].includes(code)) return { text: 'Туман', icon: '🌫️' };
  if ([51, 53, 55].includes(code)) return { text: 'Морось', icon: '🌦️' };
  if ([56, 57, 66, 67].includes(code)) return { text: 'Ледяной дождь', icon: '🌧️' };
  if ([61, 63, 65].includes(code)) return { text: 'Дождь', icon: '🌧️' };
  if ([71, 73, 75, 77, 85, 86].includes(code)) return { text: 'Снег', icon: '🌨️' };
  if ([80, 81, 82].includes(code)) return { text: 'Ливень', icon: '🌧️' };
  if ([95, 96, 99].includes(code)) return { text: 'Гроза', icon: '⛈️' };
  return { text: 'Нет данных об облачности', icon: '🌡️' };
}

function emoji(icon, className) {
  const element = node('span', className, icon);
  element.setAttribute('aria-hidden', 'true');
  return element;
}

function action(label, className, handler) {
  const button = node('button', className, label);
  button.type = 'button';
  button.addEventListener('click', handler);
  return button;
}

function renderCities() {
  citiesElement.replaceChildren();
  $('#city-count').textContent = locations.length;
  for (const place of locations) {
    const report = reports.get(place.id);
    const row = node('div', `city-row${place.id === activeId ? ' active' : ''}`);
    const select = action('', 'city-select', () => {
      activeId = place.id;
      save();
      render();
    });
    select.setAttribute('aria-pressed', String(place.id === activeId));
    const info = node('span', 'city-info');
    info.append(node('span', 'city-name', place.name), node('span', 'city-region', place.region || 'Ваше местоположение'));
    select.append(emoji(place.id === 'geo' ? '⌖' : '○', 'city-mark'), info);
    const value = report?.status === 'loading' ? '…' : report?.data ? temperature(report.data.current.temperature_2m) : '—';
    const temp = node('span', 'city-temp', value);
    temp.setAttribute('aria-hidden', 'true');
    select.append(temp);
    const remove = action('×', 'icon-button remove-city', () => removeLocation(place.id));
    remove.setAttribute('aria-label', `Удалить: ${place.name}`);
    remove.title = `Удалить: ${place.name}`;
    row.append(select, remove);
    citiesElement.append(row);
  }
}

function renderEmpty(title, description, icon = '🌤️', busy = false) {
  const section = node('section', 'empty-state');
  section.append(emoji(icon, 'empty-icon'), node('p', 'eyebrow', 'Прогноз на три дня'), node('h1', '', title));
  const message = node('p', '', description);
  message.setAttribute('role', 'status');
  section.append(message);
  if (busy) {
    const line = node('div', 'loading-line');
    line.setAttribute('aria-hidden', 'true');
    section.append(line);
  }
  section.append(action('Выбрать город', 'button primary', openDialog));
  content.append(section);
}

function renderForecast(data) {
  const heading = node('div', 'forecast-heading');
  heading.append(node('h2', '', 'Ближайшие три дня'), node('span', '', 'Макс. / мин. · °C'));
  const days = node('div', 'forecast');
  for (let i = 0; i < 3; i++) {
    const daily = data.daily;
    // Дата API уже локальная для выбранного города. UTC избегает сдвига в браузере.
    const date = new Date(`${daily.time[i]}T12:00:00Z`);
    const condition = weather(daily.weather_code[i]);
    const card = node('article', 'forecast-day');
    const dayHeading = node('div', 'day-heading');
    const label = i === 0 ? 'Сегодня' : i === 1 ? 'Завтра' : new Intl.DateTimeFormat('ru-RU', { weekday: 'long', timeZone: 'UTC' }).format(date);
    dayHeading.append(node('h3', '', label), node('span', 'day-date', new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(date)));
    const temperatures = node('div', 'day-temperatures');
    const high = node('span', '', temperature(daily.temperature_2m_max[i]));
    high.setAttribute('aria-label', `Максимум ${temperature(daily.temperature_2m_max[i], ' °C')}`);
    const low = node('span', 'day-low', temperature(daily.temperature_2m_min[i]));
    low.setAttribute('aria-label', `Минимум ${temperature(daily.temperature_2m_min[i], ' °C')}`);
    temperatures.append(high, low);
    card.append(dayHeading, emoji(condition.icon, 'day-emoji'), node('p', 'day-condition', condition.text), temperatures,
      node('p', 'day-rain', `Осадки ${number(daily.precipitation_probability_max?.[i], '%')}`));
    days.append(card);
  }
  content.append(heading, days);
}

function renderWeather() {
  content.replaceChildren();
  const place = locations.find(item => item.id === activeId);
  const report = reports.get(activeId);
  weatherElement.setAttribute('aria-busy', String(locating || report?.status === 'loading'));
  if (!place) {
    renderEmpty(locating ? 'Погода там, где вы' : 'Какая погода у вас?', locating
      ? 'Определяем ваше местоположение. Разрешите доступ в браузере или выберите город вручную.'
      : 'Добавьте свой город, чтобы увидеть погоду сейчас и спланировать ближайшие дни.', '🌤️', locating);
    return;
  }
  const heading = node('div', 'location-heading');
  const title = node('div');
  title.append(node('p', 'eyebrow', 'Прогноз погоды'), node('h1', '', place.name));
  if (place.region) title.append(node('p', 'location-detail', place.region));
  heading.append(title);
  if (report?.data) {
    const cityDate = new Date(`${report.data.daily.time[0]}T12:00:00Z`);
    heading.append(node('span', 'date-label', new Intl.DateTimeFormat('ru-RU', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(cityDate)));
  }
  content.append(heading);
  if (report?.status === 'error') {
    const banner = node('div', 'error-banner');
    banner.setAttribute('role', 'alert');
    banner.append(node('div', '', report.error + (report.data ? ' Ниже показан предыдущий прогноз.' : '')),
      action('Повторить запрос', 'button secondary', () => loadWeather(place)));
    content.append(banner);
  }
  if (!report?.data) {
    if (report?.status !== 'error') {
      const loading = node('div', 'current-card');
      loading.setAttribute('role', 'status');
      loading.append(node('p', '', 'Загружаем прогноз…'), node('div', 'loading-line'), node('div', 'loading-line'));
      content.append(loading);
    }
    return;
  }
  const data = report.data;
  const current = data.current;
  const condition = weather(current.weather_code, current.is_day);
  const card = node('section', 'current-card');
  card.setAttribute('aria-label', 'Погода сейчас');
  const top = node('div', 'current-top');
  const details = node('div');
  const now = node('p', 'now-label', report.status === 'loading' ? 'Обновляем прогноз…' : 'Сейчас');
  now.setAttribute('role', 'status');
  const degrees = node('div', 'temperature', temperature(current.temperature_2m, '°'));
  degrees.append(node('small', '', 'C'));
  details.append(now, degrees, node('p', 'condition', condition.text), node('p', 'feels-like', `Ощущается как ${temperature(current.apparent_temperature)}`));
  top.append(details, emoji(condition.icon, 'weather-emoji'));
  const metrics = node('dl', 'metrics');
  const values = [
    ['Ветер', number(current.wind_speed_10m, ' м/с')],
    ['Влажность', number(current.relative_humidity_2m, '%')],
    ['Осадки сегодня', number(data.daily.precipitation_probability_max?.[0], '%')]
  ];
  for (const [label, value] of values) {
    const metric = node('div');
    metric.append(node('dt', '', label), node('dd', '', value));
    metrics.append(metric);
  }
  card.append(top, metrics);
  content.append(card);
  renderForecast(data);
  const time = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' }).format(report.updatedAt);
  content.append(node('p', 'updated', `Загружено в ${time} по времени вашего устройства. Прогноз — по местному времени выбранного города.`));
}

function render() {
  renderCities();
  renderWeather();
  const loading = refreshing || [...reports.values()].some(report => report.status === 'loading');
  refreshButton.disabled = !locations.length || loading;
  refreshButton.classList.toggle('refreshing', loading);
  $('#refresh-label').textContent = loading ? 'Обновление…' : 'Обновить';
}

async function requestJSON(url, controller) {
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(url, { signal: controller.signal, cache: 'no-store' });
    if (!response.ok) throw new Error(`Сервис временно недоступен (HTTP ${response.status}). Повторите запрос позже.`);
    const data = await response.json();
    if (!data || data.error) throw new Error('Сервис не смог обработать запрос. Повторите попытку.');
    return data;
  } catch (error) {
    if (error.name === 'AbortError') throw new Error('Сервис не ответил вовремя. Повторите запрос.');
    if (error instanceof TypeError) throw new Error('Не удалось подключиться к сервису. Проверьте интернет и повторите запрос.');
    if (error instanceof SyntaxError) throw new Error('Сервис вернул некорректный ответ. Повторите запрос позже.');
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

function validForecast(data) {
  const daily = data.daily;
  return Number.isFinite(data.current?.temperature_2m) &&
    Array.isArray(daily?.time) && daily.time.length >= 3 &&
    daily.time.slice(0, 3).every(date => /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date))) &&
    ['weather_code', 'temperature_2m_max', 'temperature_2m_min'].every(key =>
      Array.isArray(daily[key]) && daily[key].length >= 3 && daily[key].slice(0, 3).every(Number.isFinite));
}

async function loadWeather(place) {
  weatherRequests.get(place.id)?.abort();
  const controller = new AbortController();
  weatherRequests.set(place.id, controller);
  const previous = reports.get(place.id);
  reports.set(place.id, { ...previous, status: 'loading', error: null });
  render();
  const url = new URL(FORECAST_API);
  url.search = new URLSearchParams({
    latitude: place.latitude, longitude: place.longitude,
    current: 'temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,is_day,wind_speed_10m',
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,wind_speed_10m_max',
    timezone: 'auto', wind_speed_unit: 'ms', forecast_days: '3'
  });
  try {
    const data = await requestJSON(url, controller);
    if (!validForecast(data)) throw new Error('Сервис вернул неполный прогноз. Повторите запрос позже.');
    if (weatherRequests.get(place.id) !== controller) return;
    reports.set(place.id, { status: 'success', data, updatedAt: new Date() });
  } catch (error) {
    if (weatherRequests.get(place.id) !== controller) return;
    reports.set(place.id, { ...previous, status: 'error', error: error.message });
  } finally {
    if (weatherRequests.get(place.id) === controller) {
      weatherRequests.delete(place.id);
      render();
    }
  }
}

async function refreshAll() {
  if (refreshing) return;
  refreshing = true;
  render();
  await Promise.allSettled(locations.map(loadWeather));
  refreshing = false;
  render();
}

function removeLocation(id) {
  const wasActive = activeId === id;
  weatherRequests.get(id)?.abort();
  weatherRequests.delete(id);
  reports.delete(id);
  locations = locations.filter(place => place.id !== id);
  if (wasActive) activeId = locations[0]?.id ?? null;
  save();
  render();
  // После перестроения списка фокус остаётся в доступном месте.
  (citiesElement.querySelector('.city-select') || $('#add-city')).focus();
  if (!locations.length) openDialog();
}

function clearSearch() {
  clearTimeout(searchTimer);
  searchController?.abort();
  searchController = null;
  searchVersion++;
  results = [];
  selectedCity = null;
  highlighted = -1;
  suggestions.replaceChildren();
  suggestions.hidden = true;
  input.setAttribute('aria-expanded', 'false');
  input.removeAttribute('aria-activedescendant');
}

function showFieldError(message) {
  fieldError.textContent = message;
  fieldError.hidden = !message;
  input.setAttribute('aria-invalid', String(Boolean(message)));
}

function openDialog() {
  if (dialog.open) return;
  clearSearch();
  input.value = '';
  showFieldError('');
  searchStatus.textContent = 'Введите хотя бы 2 символа.';
  dialog.showModal();
  input.focus();
}

function chooseCity(index) {
  const city = results[index];
  if (!city) return;
  selectedCity = city;
  input.value = city.name;
  suggestions.hidden = true;
  input.setAttribute('aria-expanded', 'false');
  input.removeAttribute('aria-activedescendant');
  showFieldError('');
  searchStatus.textContent = `Выбрано: ${city.name}${city.region ? ', ' + city.region : ''}.`;
}

function highlight(index) {
  highlighted = index;
  [...suggestions.children].forEach((item, position) => {
    item.setAttribute('aria-selected', String(position === index));
  });
  const option = suggestions.children[index];
  if (option) {
    input.setAttribute('aria-activedescendant', option.id);
    option.scrollIntoView({ block: 'nearest' });
  }
}

async function searchCities(query, version) {
  const controller = new AbortController();
  searchController = controller;
  const url = new URL(SEARCH_API);
  url.search = new URLSearchParams({ name: query, count: '10', language: 'ru', format: 'json' });
  searchStatus.textContent = 'Ищем города…';
  try {
    const data = await requestJSON(url, controller);
    if (version !== searchVersion) return;
    if (data.results !== undefined && !Array.isArray(data.results)) throw new Error('Сервис вернул некорректный список городов. Повторите поиск.');
    results = (data.results || []).filter(city => coordinatesValid(city) && Number.isInteger(city.id) &&
      typeof city.name === 'string' && /^PPL/.test(city.feature_code)).map(city => ({
      id: `city-${city.id}`, name: city.name,
      region: [...new Set([city.admin1, city.country].filter(Boolean))].join(', '),
      latitude: city.latitude, longitude: city.longitude
    }));
    suggestions.replaceChildren();
    results.forEach((city, index) => {
      const item = node('li', 'suggestion');
      item.id = `city-option-${index}`;
      item.setAttribute('role', 'option');
      item.setAttribute('aria-selected', 'false');
      item.append(node('strong', '', city.name), node('small', '', city.region));
      item.addEventListener('click', () => chooseCity(index));
      // Не теряем фокус поля при выборе мышью, клавиатура остаётся на combobox.
      item.addEventListener('mousedown', event => event.preventDefault());
      suggestions.append(item);
    });
    suggestions.hidden = !results.length;
    input.setAttribute('aria-expanded', String(Boolean(results.length)));
    searchStatus.textContent = results.length ? 'Выберите город из списка. Можно использовать клавиши ↑ и ↓.' : 'Совпадений нет.';
    if (!results.length) showFieldError('Город не найден. Проверьте название или попробуйте написать его латиницей.');
  } catch (error) {
    if (version !== searchVersion) return;
    searchStatus.textContent = 'Поиск недоступен.';
    showFieldError(error.message);
  }
}

input.addEventListener('input', () => {
  clearSearch();
  showFieldError('');
  const query = input.value.trim();
  if (query.length < 2) {
    searchStatus.textContent = 'Введите хотя бы 2 символа.';
    return;
  }
  searchStatus.textContent = 'Готовим поиск…';
  const version = searchVersion;
  searchTimer = setTimeout(() => searchCities(query, version), 300);
});

input.addEventListener('keydown', event => {
  if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && results.length) {
    event.preventDefault();
    suggestions.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    const next = event.key === 'ArrowDown' ? (highlighted + 1) % results.length : (highlighted <= 0 ? results.length : highlighted) - 1;
    highlight(next);
  } else if (event.key === 'Enter' && !suggestions.hidden && highlighted >= 0) {
    event.preventDefault();
    chooseCity(highlighted);
  } else if (event.key === 'Escape' && !suggestions.hidden) {
    event.preventDefault();
    event.stopPropagation();
    suggestions.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  }
});

$('#city-form').addEventListener('submit', event => {
  event.preventDefault();
  if (!selectedCity) {
    showFieldError('Выберите существующий город из выпадающего списка.');
    input.focus();
    return;
  }
  if (locations.some(place => place.id === selectedCity.id)) {
    showFieldError('Этот город уже добавлен. Выберите другой.');
    return;
  }
  const place = selectedCity;
  locations.push(place);
  activeId = place.id;
  locating = false;
  save();
  dialog.close();
  loadWeather(place);
  weatherElement.focus();
});

function geolocationFailed(error) {
  if (!locating || locations.length) return;
  locating = false;
  render();
  openDialog();
  const message = error?.code === 1
    ? 'Доступ к геопозиции отклонён. Выберите город вручную.'
    : error?.code === 3 ? 'Не удалось определить местоположение вовремя. Выберите город вручную.'
      : 'Геопозиция недоступна. Выберите город вручную.';
  $('#dialog-description').textContent = message;
}

function locate() {
  locating = true;
  render();
  if (!window.isSecureContext || !navigator.geolocation) {
    geolocationFailed();
    return;
  }
  navigator.geolocation.getCurrentPosition(position => {
    // Если за время запроса пользователь уже выбрал город, его выбор важнее.
    if (!locating || locations.length) return;
    const place = {
      id: 'geo', name: 'Текущее местоположение', region: '',
      latitude: position.coords.latitude, longitude: position.coords.longitude
    };
    if (!coordinatesValid(place)) return geolocationFailed();
    locating = false;
    locations.push(place);
    activeId = place.id;
    save();
    if (dialog.open) dialog.close();
    loadWeather(place);
  }, geolocationFailed, { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 });
}

$('#add-city').addEventListener('click', openDialog);
$('#close-dialog').addEventListener('click', () => dialog.close());
dialog.addEventListener('close', clearSearch);
refreshButton.addEventListener('click', refreshAll);

restore();
render();
if (locations.length) refreshAll();
else locate();
