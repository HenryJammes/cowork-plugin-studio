import { mkdtemp, readFile, rm } from 'node:fs/promises'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { unzipSync } from 'fflate'
import { build } from 'vite'
import { createCowork } from '../runner/cowork.ts'
import { createRunner } from '../runner/server.ts'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

async function saved(page: Page, name: string) {
  const pending = page.waitForEvent('download')
  await button(page, name).click()
  return readFile(await (await pending).path())
}

async function addTest(page: Page, request: string, value: string) {
  await button(page, 'Add test').click()
  await page.getByLabel('Test request').last().fill(request)
  await page.getByLabel('Check value').last().fill(value)
}

test('tests are written, kept out of the ZIP, exported and compared without a network connection', async ({ page }) => {
  await page.goto('/')
  await button(page, 'Skip tour').click()
  await button(page, 'Evals').click()
  await addTest(page, 'Summarize the launch meeting', 'Owner')
  await page.getByLabel('Target seconds').fill('20')
  await page.getByText('Hold-out test').click()
  await expect(page.getByRole('button', { name: /Privacy details: Saved/ })).toBeVisible()
  await page.reload()
  await expect(page.getByText('Summarize the launch meeting').first()).toBeVisible()

  const files = unzipSync(await saved(page, 'Download ZIP'))
  expect(Object.values(files).some(bytes => Buffer.from(bytes).includes('launch meeting'))).toBe(false)
  const [exported] = JSON.parse((await saved(page, 'Export tests')).toString())
  expect(exported).toMatchObject({ id: 'test-1', critical: ['contains: Owner'], targetSeconds: 20, holdOut: true })
  expect(exported.utterance).toContain('# Meeting summary')

  await button(page, 'Run').click()
  await expect(page.getByText('This site can’t run tests')).toBeVisible()
  await expect(button(page, 'Run tests')).toHaveCount(0)

  await page.getByRole('button', { name: /^Results/ }).click()
  const row = (outcome: string, seconds: number, credits: number | null) => JSON.stringify({
    case: { id: 'test-1', segment: exported.segment, model: '' }, outcome, duration_seconds: seconds, response_text: 'Owner: Sam', verdicts: [], tool_calls: [], usage: { credits },
  })
  const summary = JSON.stringify({ run: { models: ['model-a'], flags: ['reasoningEffort=low'] } })
  await page.getByLabel('Import results').setInputFiles([
    { name: 'results.jsonl', mimeType: 'application/json', buffer: Buffer.from([row('pass', 10, 4), row('fail', 30, null)].join('\n')) },
    { name: 'summary.json', mimeType: 'application/json', buffer: Buffer.from(summary) },
  ])
  const result = page.getByRole('row', { name: /model-a, low effort/ })
  await expect(result).toContainText('Version 1 (current)')
  await expect(result).toContainText('50%')
  await expect(result.getByRole('cell').nth(2)).toHaveText('Unknown')
  await expect(result.getByRole('cell').nth(3)).toHaveText('20 s')

  await button(page, 'Visual').click()
  await page.getByLabel('Description').fill('Summarize a meeting.')
  await button(page, 'Evals').click()
  await page.getByRole('button', { name: /^Results/ }).click()
  await expect(result).toContainText('Version 1')
  await expect(result).not.toContainText('current')
})

test.describe('local runner', () => {
  let folder: string, url: string, stop: () => void
  test.beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), 'studio-local-'))
    await build({ mode: 'runner', logLevel: 'error', build: { outDir: join(folder, 'site') } })
    process.env.FAKE_COWORK_DELAY = '120'
    const { server } = createRunner(createCowork([process.execPath, join(import.meta.dirname, 'fake-cowork.mjs')], join(folder, 'data')), join(folder, 'site'))
    await new Promise<void>(done => server.listen(0, '127.0.0.1', done))
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    stop = () => { server.close(); server.closeAllConnections() }
  })
  test.afterAll(async () => {
    stop()
    delete process.env.FAKE_COWORK_DELAY
    await rm(folder, { recursive: true, force: true })
  })

  test('runs compare models, respect the saved limit and show where the time went', async ({ page }) => {
    await page.goto(url)
    await button(page, 'Skip tour').click()
    await expect(page.getByText('Local runner')).toBeVisible()
    await button(page, 'Evals').click()
    await addTest(page, 'Which status code is current?', 'Blue-7')
    await button(page, 'Run').click()
    await expect(page.getByLabel('Credit limit')).toHaveValue('100')
    await expect(page.getByText('Different from your normal Cowork')).toHaveCount(0)
    await page.getByText('model-a', { exact: true }).click()
    await page.getByLabel('Runs per test').fill('2')
    await expect(page.getByText('4 turns')).toBeVisible()
    await expect(page.getByText('cost unknown')).toBeVisible()
    await button(page, 'Run tests').click()
    await expect(button(page, 'Stop')).toBeVisible()
    await expect(page.getByText('All tests finished.')).toBeVisible({ timeout: 20000 })
    await expect(page.getByRole('status').getByText('34.0 of 100 credits')).toBeVisible()
    await button(page, 'See results').click()

    const rows = page.locator('.eval-table tbody tr')
    await expect(rows).toHaveCount(2)
    await expect(rows.first()).toContainText('model-a, low effort')
    await expect(rows.first()).toContainText('100%')
    await expect(rows.last()).toContainText('No passes')
    await expect(page.getByText('Model writing took 15 s of 26 s').first()).toBeVisible()
    await page.locator('details.eval-card').first().click()
    await expect(page.getByText('Answered by model-a-full').first()).toBeVisible()

    await button(page, 'Run').click()
    await expect(page.getByText('about 34.0 credits')).toBeVisible()
    await page.getByText('No limit', { exact: true }).click()
    await expect(page.locator('.eval-run .eval-tag')).toHaveText('No limit')
    await page.reload()
    await expect(page.locator('.eval-run .eval-tag')).toHaveText('No limit')
    const files = unzipSync(await saved(page, 'Download ZIP'))
    expect(Object.values(files).some(bytes => /limit|Blue-7/i.test(Buffer.from(bytes).toString('latin1')))).toBe(false)
  })
})
