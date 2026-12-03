import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { coverage } from './coverage'
import { operationBatch, operationModel } from './operation'
import { importScenario } from './validation'

// Recorded from the v0.1.0 engine (commit c42f65f) before any v0.2 change.
const golden = JSON.parse(readFileSync(new URL('./__fixtures__/v01-golden.json', import.meta.url), 'utf8'))
const plain = (value: unknown) => JSON.parse(JSON.stringify(value))

describe.each(Object.keys(golden))('v0.1 compatibility: %s', name => {
  const expected = golden[name]
  const scenario = importScenario(JSON.stringify(expected.envelope))

  it('imports the schema 1 scenario without changing its objects or run settings', () => {
    expect(scenario.locations).toEqual(expected.envelope.scenario.locations)
    expect(scenario.profiles).toEqual(expected.envelope.scenario.profiles)
    const { complexity: _removed, ...settings } = expected.envelope.scenario.settings
    expect(scenario.settings).toMatchObject(settings)
  })

  it('reproduces v0.1 coverage statistics exactly', () => {
    const actual = plain(coverage(scenario, ['earliest', 'random']))
    actual.forEach((row: { cells: object[] }, p: number) => row.cells.forEach((cell, i) => expect(cell).toMatchObject(expected.coverage[p].cells[i])))
  })

  it('reproduces v0.1 operation runs and batch statistics exactly', () => {
    const model = operationModel(scenario)
    for (const row of expected.runs) {
      const run = model(row.policy, row.trial, true)
      expect(plain({ delivered: run.delivered, completionTime: run.completionTime, elapsed: run.elapsed, sorties: run.sorties,
        termination: run.termination, deliveries: run.trace!.deliveries })).toEqual({ delivered: row.delivered, completionTime: row.completionTime,
        elapsed: row.elapsed, sorties: row.sorties, termination: row.termination, deliveries: row.deliveries })
      expect(plain(run.aircraft)).toMatchObject(row.aircraft)
      expect(run.accountingError).toBe(0)
    }
    operationBatch(scenario, ['earliest', 'random'], 20).forEach((row, p) => {
      const { policy, completed, completion, unresolved, meanDelivered } = row
      expect(plain({ policy, completed, completion, unresolved, meanDelivered })).toEqual(expected.batch[p])
    })
  })
})
