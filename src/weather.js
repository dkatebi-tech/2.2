const forecastEndpoint = 'https://api.open-meteo.com/v1/forecast'
const archiveEndpoint = 'https://archive-api.open-meteo.com/v1/archive'
const dailyFields = [
  'weather_code',
  'temperature_2m_max',
  'temperature_2m_min',
  'precipitation_sum',
  'wind_speed_10m_max'
].join(',')

export async function fetchWeatherSnapshot({
  latitude,
  longitude,
  reportDate,
  now = new Date(),
  fetchImpl = globalThis.fetch
}) {
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) {
    throw new Error('إحداثيات خط العرض للمشروع غير صالحة.')
  }
  if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    throw new Error('إحداثيات خط الطول للمشروع غير صالحة.')
  }
  if (!isValidDate(reportDate)) throw new Error('تاريخ التقرير غير صالح لطلب الطقس.')
  if (typeof fetchImpl !== 'function') throw new Error('خدمة الطقس غير متاحة في هذا المتصفح.')

  const daysFromToday = Math.floor(
    (Date.parse(`${reportDate}T00:00:00Z`) - Date.parse(`${now.toISOString().slice(0, 10)}T00:00:00Z`))
      / 86_400_000
  )
  const isArchive = daysFromToday < -5
  const url = new URL(isArchive ? archiveEndpoint : forecastEndpoint)
  url.search = new URLSearchParams({
    latitude: String(latitude),
    longitude: String(longitude),
    daily: dailyFields,
    timezone: 'auto',
    ...(isArchive
      ? { start_date: reportDate, end_date: reportDate }
      : { past_days: '5', forecast_days: '16' })
  }).toString()

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 10000)
  let response
  try {
    response = await fetchImpl(url, { signal: controller.signal })
  } finally {
    clearTimeout(timeout)
  }
  if (!response.ok) throw new Error(`تعذر جلب بيانات الطقس (HTTP ${response.status}).`)
  const payload = await response.json()
  const index = payload.daily?.time?.indexOf(reportDate) ?? -1
  if (index < 0) throw new Error('لا تتوفر بيانات طقس لهذا التاريخ والموقع.')

  return {
    source: isArchive ? 'Open-Meteo archive' : 'Open-Meteo forecast',
    reportDate,
    latitude,
    longitude,
    retrievedAt: new Date().toISOString(),
    weatherCode: at(payload.daily.weather_code, index),
    temperatureMaxC: at(payload.daily.temperature_2m_max, index),
    temperatureMinC: at(payload.daily.temperature_2m_min, index),
    precipitationMm: at(payload.daily.precipitation_sum, index),
    windSpeedMaxKmh: at(payload.daily.wind_speed_10m_max, index)
  }
}

function at(values, index) {
  return Array.isArray(values) ? values[index] ?? null : null
}

function isValidDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  return new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value
}
