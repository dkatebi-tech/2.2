import test from 'node:test'
import assert from 'node:assert/strict'
import { fetchWeatherSnapshot } from './weather.js'

const daily = {
  time: ['2026-12-21'],
  weather_code: [2],
  temperature_2m_max: [24.5],
  temperature_2m_min: [16],
  precipitation_sum: [0],
  wind_speed_10m_max: [18]
}

test('creates a daily weather snapshot from the forecast API', async () => {
  let requestedUrl
  const result = await fetchWeatherSnapshot({
    latitude: 24.7,
    longitude: 46.7,
    reportDate: '2026-12-21',
    now: new Date('2026-12-21T12:00:00Z'),
    fetchImpl: async url => {
      requestedUrl = url
      return { ok: true, json: async () => ({ daily }) }
    }
  })

  assert.equal(requestedUrl.hostname, 'api.open-meteo.com')
  assert.equal(result.temperatureMaxC, 24.5)
  assert.equal(result.weatherCode, 2)
})

test('rejects invalid coordinates before making a request', async () => {
  let called = false
  await assert.rejects(
    fetchWeatherSnapshot({
      latitude: 91,
      longitude: 46,
      reportDate: '2026-12-21',
      now: new Date('2026-12-21T12:00:00Z'),
      fetchImpl: async () => { called = true }
    }),
    /خط العرض/
  )
  assert.equal(called, false)
})

test('reports dates with no API data instead of fabricating a snapshot', async () => {
  await assert.rejects(
    fetchWeatherSnapshot({
      latitude: 24.7,
      longitude: 46.7,
      reportDate: '2026-12-21',
      now: new Date('2026-12-21T12:00:00Z'),
      fetchImpl: async () => ({ ok: true, json: async () => ({ daily: { time: [] } }) })
    }),
    /لا تتوفر بيانات/
  )
})

test('uses the archive API for dates outside the recent forecast window', async () => {
  let requestedUrl
  const result = await fetchWeatherSnapshot({
    latitude: 24.7,
    longitude: 46.7,
    reportDate: '2026-12-01',
    now: new Date('2026-12-21T12:00:00Z'),
    fetchImpl: async url => {
      requestedUrl = url
      return { ok: true, json: async () => ({ daily: { ...daily, time: ['2026-12-01'] } }) }
    }
  })

  assert.equal(requestedUrl.hostname, 'archive-api.open-meteo.com')
  assert.equal(result.reportDate, '2026-12-01')
})
