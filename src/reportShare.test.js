import test from 'node:test'
import assert from 'node:assert/strict'
import {createReportShareUrl,reportShareMessage} from './reportShare.js'

test('creates an in-app deep link for a valid report ID',()=>{
 assert.equal(
  createReportShareUrl('https://staging.example','/index.html?token=not-shared#secret','123e4567-e89b-42d3-a456-426614174000'),
  'https://staging.example/index.html?report=123e4567-e89b-42d3-a456-426614174000'
 )
 assert.throws(()=>createReportShareUrl('https://staging.example','https://other.example','123e4567-e89b-42d3-a456-426614174000'),/داخل التطبيق/)
 assert.throws(()=>createReportShareUrl('https://staging.example','/','invalid'),/غير صالح/)
})

test('shares only the approved report title fields, not report details',()=>{
 assert.equal(
  reportShareMessage({report_date:'2026-12-21',details:{work:'private'}},{name:'Project A'}),
  'تقرير يومي معتمد: Project A · 2026-12-21'
 )
})
