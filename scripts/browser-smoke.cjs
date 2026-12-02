const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const { createHash } = require('node:crypto');
const { chromium, firefox, webkit } = require('playwright');
const { id, keccak256 } = require('ethers');

const root = path.resolve(__dirname, '..');
const evidenceDir = path.join(root, 'out/crown/browser');
const screenshotDir = path.join(evidenceDir, 'screenshots');
const publicMode = process.argv.includes('--public');
const engineName = process.argv.includes('--engine') ? process.argv[process.argv.indexOf('--engine') + 1] : 'chromium';
const browserType = { chromium, firefox, webkit }[engineName];
if (!browserType) throw new Error(`Unsupported browser engine: ${engineName}`);
const port = Number(process.env.MANDAVEX_BROWSER_TEST_PORT ?? 4175);
const previewUrl = publicMode ? 'https://mandavex.github.io/protocol/' : `http://127.0.0.1:${port}/`;
const server = publicMode ? null : spawn(process.execPath, [path.join(root, 'scripts/dev-server.cjs')], {
  cwd: root, stdio: 'ignore', windowsHide: true, env: { ...process.env, MANDAVEX_PREVIEW_PORT: String(port) },
});

async function waitForServer() {
  if (publicMode) return;
  for (let attempt = 0; attempt < 100; attempt++) {
    if (server.exitCode !== null) throw new Error(`Preview server exited with ${server.exitCode}`);
    try {
      const response = await fetch(previewUrl);
      if (response.ok) return;
    } catch { /* wait for the loopback server */ }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('Local preview did not start');
}

async function run() {
  await waitForServer();
  fs.mkdirSync(screenshotDir, { recursive: true });
  const configResponse = await fetch(new URL('production-config.json', previewUrl));
  if (!configResponse.ok) throw new Error('Production configuration unavailable for this build.');
  const { enabled, proofDeployments, guardAddress, independentHumanReview } = await configResponse.json();
  if (typeof enabled !== 'boolean') throw new Error('Production configuration has no activation flag.');
  const browser = await browserType.launch({ headless: true });
  const results = [];
  try {
    const viewports = engineName === 'chromium' ? [
      { name: '320', width: 320, height: 780 },
      { name: '375', width: 375, height: 812 },
      { name: '390', width: 390, height: 844 },
      { name: '768', width: 768, height: 1024 },
      { name: '1024', width: 1024, height: 900 },
      { name: '1440', width: 1440, height: 900 },
      { name: '1920', width: 1920, height: 1080 },
    ] : [
      { name: '320', width: 320, height: 780 },
      { name: '390', width: 390, height: 844 },
      { name: '768', width: 768, height: 1024 },
      { name: '1440', width: 1440, height: 900 },
    ];
    for (const viewport of viewports) {
      const page = await browser.newPage({ viewport: { width: viewport.width, height: viewport.height } });
      const pageErrors = [];
      page.on('pageerror', (error) => pageErrors.push(error.message));
      await page.goto(previewUrl, { waitUntil: 'domcontentloaded' });
      await page.getByRole('button', { name: 'Valid signed action' }).waitFor({ timeout: 30000 });
      const mode = await page.locator('#arena-mode').innerText();
      if (!mode.includes('browser-side EVM')) throw new Error(`${viewport.name}: ${mode}`);
      await page.getByRole('heading', { name: 'Mission Control' }).waitFor();
      await page.getByRole('link', { name: 'Binance Agentic Wallet guide' }).waitFor();
      await page.getByRole('heading', { name: 'Proof Explorer' }).waitFor();
      const artifactHash = id('MANDAVEX browser integrity fixture');
      const artifactCompare = page.getByRole('button', { name: 'Compare file' });
      const artifact = page.locator('#artifact-check-file');
      await page.getByLabel('Expected Keccak-256').fill(artifactHash);
      if (await artifactCompare.isEnabled()) throw new Error(`${viewport.name}: comparison enabled without a file`);
      await artifact.setInputFiles({ name: 'evidence.txt', mimeType: 'text/plain', buffer: Buffer.from('MANDAVEX browser integrity fixture') });
      await artifactCompare.click();
      await page.getByText(`File matches the supplied digest. ${artifactHash}`, { exact: true }).waitFor();
      await artifact.setInputFiles({ name: 'evidence.txt', mimeType: 'text/plain', buffer: Buffer.from('Different file') });
      await artifactCompare.click();
      await page.getByText(`File differs from the supplied digest. ${id('Different file')}`, { exact: true }).waitFor();
      if (!(await page.getByRole('navigation', { name: 'Main navigation' }).isVisible())) throw new Error(`${viewport.name}: navigation unavailable`);
      if (await page.locator('[data-starter-task]').count() !== 5) throw new Error(`${viewport.name}: expected five public starter task templates`);
      await page.getByRole('button', { name: 'Prepare F50-01' }).click();
      const preparedStarter = await page.evaluate(() => ({
        action: document.querySelector('#production-action')?.value,
        taskId: document.querySelector('#production-task-id')?.value,
        executor: document.querySelector('#production-executor')?.value,
        status: document.querySelector('#starter-task-status')?.textContent,
      }));
      if (preparedStarter.action !== 'submit' || !/^0x[0-9a-f]{64}$/i.test(preparedStarter.taskId) || preparedStarter.executor !== '' || !preparedStarter.status.includes('F50-01 selected')) {
        throw new Error(`${viewport.name}: starter task selection did not prepare a scoped submission ${JSON.stringify(preparedStarter)}`);
      }
      await page.getByRole('button', { name: 'Prepare F50-02' }).click();
      const checksum = page.getByRole('region', { name: 'Release checksum report' });
      const releaseUrl = 'https://example.org/releases/checksum-fixture';
      const releaseFile = Buffer.from('Local smoke-test release artifact\n');
      const publishedDigest = createHash('sha256').update(releaseFile).digest('hex');
      await checksum.getByLabel('Public release URL').fill(releaseUrl);
      await checksum.getByLabel('Published SHA-256 digest').fill('0'.repeat(64));
      await checksum.getByLabel('Downloaded public release file').setInputFiles({ name: 'release.txt', mimeType: 'text/plain', buffer: releaseFile });
      await checksum.getByRole('button', { name: 'Create report' }).click();
      await checksum.getByText('The file differs from the supplied SHA-256 digest. The report records the mismatch.', { exact: true }).waitFor();
      await checksum.getByLabel('Published SHA-256 digest').fill(publishedDigest);
      if (await checksum.getByRole('button', { name: 'Prepare submission' }).isVisible()) throw new Error(`${viewport.name}: edited checksum inputs retained a stale report`);
      await checksum.getByRole('button', { name: 'Create report' }).click();
      await checksum.getByText('The file matches the supplied SHA-256 digest. Download the report to share its exact bytes.', { exact: true }).waitFor();
      const downloadEvent = page.waitForEvent('download');
      await checksum.getByRole('link', { name: 'Download report' }).click();
      const download = await downloadEvent;
      const report = fs.readFileSync(await download.path());
      const reportText = report.toString('utf8');
      if (!reportText.includes(releaseUrl) || !reportText.includes('Observed SHA-256 = ' + publishedDigest) || !reportText.includes('Result = Match')) {
        throw new Error(`${viewport.name}: downloaded checksum report does not record the reproduced digest`);
      }
      let checksumScreenshot;
      if (!publicMode && engineName === 'chromium' && ['390', '1440'].includes(viewport.name)) {
        const output = path.join(screenshotDir, `libertas-checksum-${viewport.name}.png`);
        await checksum.screenshot({ path: output });
        checksumScreenshot = path.relative(root, output).replaceAll(path.sep, '/');
      }
      await checksum.getByRole('button', { name: 'Prepare submission' }).click();
      if (await page.locator('#production-artifact-hash').inputValue() !== keccak256(report) ||
          await page.locator('#production-action').inputValue() !== 'submit' ||
          !/^0x[0-9a-f]{64}$/i.test(await page.locator('#production-task-id').inputValue())) {
        throw new Error(`${viewport.name}: checksum submission does not bind the exact downloaded report bytes`);
      }
      await page.waitForFunction((expected) => document.querySelector('#production-status')?.textContent.startsWith(expected), enabled ? 'READY' : 'BLOCKED', { timeout: 10000 });
      if ((await page.locator('#production-prepare').isEnabled()) !== enabled || (await page.locator('#production-execute').isEnabled()) !== enabled) {
        throw new Error(`${viewport.name}: production controls do not match the release configuration`);
      }
      if ((await page.locator('#production-revoke').isEnabled()) !== enabled) throw new Error(`${viewport.name}: revocation release gate mismatch`);
      const hasProofDeployment = Array.isArray(proofDeployments) && proofDeployments.length > 0;
      if (!enabled && !hasProofDeployment) {
        await page.waitForFunction(() => document.querySelector('#proof-status')?.textContent.includes('after a verified Guard'));
        if (await page.locator('#proof-verify').isEnabled()) throw new Error(`${viewport.name}: proof verification enabled without a reviewed deployment`);
      }
      if (enabled) {
        await page.locator('#guard-link').waitFor({ state: 'visible' });
        if (await page.locator('#guard-link').getAttribute('href') !== `https://bscscan.com/address/${guardAddress}#code` ||
            !hasProofDeployment || !proofDeployments.some((entry) => entry.guardAddress.toLowerCase() === guardAddress.toLowerCase()) ||
            !(await page.locator('#proof-verify').isEnabled())) {
          throw new Error(`${viewport.name}: verified Guard is missing from Mission Control or Proof Explorer`);
        }
        if (independentHumanReview === false &&
            !(await page.locator('#mission-status').innerText()).includes('Independent human review pending')) {
          throw new Error(`${viewport.name}: limited release assurance disclosure missing`);
        }
      }

      const accessibility = await page.evaluate(() => {
        const unnamed = [...document.querySelectorAll('button, a, input, select, textarea')]
          .filter((element) => !element.disabled && !(element.getAttribute('aria-label') || element.getAttribute('aria-labelledby') || element.labels?.length || element.innerText?.trim() || element.getAttribute('title')))
          .map((element) => `${element.tagName.toLowerCase()}#${element.id}`);
        const imagesWithoutAlt = [...document.images].filter((image) => !image.hasAttribute('alt')).map((image) => image.src);
        return { language: document.documentElement.lang, unnamed, imagesWithoutAlt };
      });
      if (!accessibility.language) throw new Error(`${viewport.name}: document language missing`);
      if (accessibility.unnamed.length) throw new Error(`${viewport.name}: controls have no accessible name ${JSON.stringify(accessibility.unnamed)}`);
      if (accessibility.imagesWithoutAlt.length) throw new Error(`${viewport.name}: images lack alt attributes ${JSON.stringify(accessibility.imagesWithoutAlt)}`);
      await page.keyboard.press('Tab');
      const focus = await page.evaluate(() => {
        const active = document.activeElement;
        const style = getComputedStyle(active);
        return { tag: active.tagName, visible: active.matches(':focus-visible'), outlineWidth: style.outlineWidth, outlineStyle: style.outlineStyle };
      });
      if (!focus.visible || focus.outlineStyle === 'none' || parseFloat(focus.outlineWidth) < 1) throw new Error(`${viewport.name}: keyboard focus indicator missing ${JSON.stringify(focus)}`);

      const bounds = await page.evaluate(() => {
        const actions = document.querySelector('.hero .actions').getBoundingClientRect();
        const foot = document.querySelector('.heroFoot').getBoundingClientRect();
        const overflowers = [...document.querySelectorAll('body *')].map((element) => {
          const rect = element.getBoundingClientRect();
          return { element: `${element.tagName.toLowerCase()}${element.id ? `#${element.id}` : ''}${element.className && typeof element.className === 'string' ? `.${element.className.trim().replace(/\s+/g, '.')}` : ''}`, left: Math.round(rect.left), right: Math.round(rect.right), width: Math.round(rect.width) };
        }).filter((item) => item.left < -1 || item.right > innerWidth + 1).slice(0, 12);
        return { width: document.documentElement.scrollWidth, viewport: innerWidth, actionsBottom: actions.bottom, footTop: foot.top, overflowers };
      });
      if (bounds.width > bounds.viewport + 1) throw new Error(`${viewport.name}: horizontal overflow ${JSON.stringify(bounds)}`);
      if (bounds.footTop < bounds.actionsBottom - 1) throw new Error(`${viewport.name}: hero footer overlaps actions ${JSON.stringify(bounds)}`);

      await page.getByRole('button', { name: 'Valid signed action' }).click();
      await page.waitForFunction(() => document.querySelector('#arena-result').textContent.includes('"result": "PASS"'), null, { timeout: 30000 });
      const valid = await page.locator('#arena-result').innerText();
      if (!valid.includes('ActionAuthorized') || !valid.includes('transactionHash')) throw new Error(`${viewport.name}: valid receipt missing`);

      await page.getByRole('button', { name: 'Permission-bound task handoff' }).click();
      await page.waitForFunction(() => {
        const text = document.querySelector('#arena-result').textContent;
        return text.includes('"result": "PASS"') && text.includes('Accepted');
      }, null, { timeout: 30000 });
      const collaboration = await page.locator('#arena-result').innerText();
      if (!['TaskTransition', 'OwnerAcceptance', 'IndependentReview'].every((value) => collaboration.includes(value))) {
        throw new Error(`${viewport.name}: task transition or close-mode evidence missing`);
      }

      await page.getByText('Local receipts', { exact: true }).click();
      const proof = await page.locator('#passport-evidence').innerText();
      const proofCount = await page.locator('#proof-explorer details').count();
      if (!proof.includes('2 local Arena runs') || proofCount < 3) {
        throw new Error(`${viewport.name}: local receipt list has ${proofCount} receipts with status "${proof}"`);
      }
      if (pageErrors.length) throw new Error(`${viewport.name}: page errors ${pageErrors.join('; ')}`);

      results.push({
        engine: engineName,
        viewport: `${viewport.width}x${viewport.height}`,
        size: `${viewport.width}x${viewport.height}`,
        horizontalOverflow: false,
        heroOverlap: false,
        runtime: mode,
        validExecutionAndReceipt: 'PASS',
        permissionBoundTaskAndReceipts: 'PASS',
        localArtifactMatchAndMismatch: 'PASS',
        missionControlAndWalletGuide: 'PASS',
        starterTaskSelectionAndReleaseGate: 'PASS',
        checksumReportAndCommitment: 'PASS',
        checksumScreenshot,
        localProofExplorerReceipts: proofCount,
        accessibleNamesAndKeyboardFocus: 'PASS',
        pageErrors,
      });
      await page.evaluate(() => window.scrollTo(0, 0));
      const engineSuffix = engineName === 'chromium' ? '' : `-${engineName}`;
      const screenshot = path.join(screenshotDir, `${publicMode ? 'public-release' : 'local-demo'}${engineSuffix}-${viewport.name}.png`);
      await page.screenshot({ path: screenshot, fullPage: true });
      results.at(-1).screenshot = path.relative(root, screenshot).replaceAll(path.sep, '/');
      await page.close();
    }
    if (!publicMode && engineName === 'chromium') {
      const judge = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
      const errors = [];
      judge.on('pageerror', (error) => errors.push(error.message));
      await judge.goto(new URL('?judge=1', previewUrl).href, { waitUntil: 'domcontentloaded' });
      await judge.getByRole('button', { name: 'Valid signed action' }).waitFor({ timeout: 30000 });
      if (!(await judge.locator('#judge-route').isVisible())) throw new Error('Judge route did not render');
      await judge.getByRole('button', { name: 'Run authorized action' }).click();
      await judge.waitForFunction(() => document.querySelector('#judge-evidence')?.textContent.includes('ActionAuthorized'), null, { timeout: 30000 });
      if (!(await judge.locator('.judgeDisclosure').innerText()).includes('Browser-isolated EVM')) throw new Error('Judge route lacks disclosure.');
      if (errors.length) throw new Error(`Judge route page errors: ${errors.join('; ')}`);
      const screenshot = path.join(screenshotDir, 'judge-route-1440.png');
      await judge.screenshot({ path: screenshot, fullPage: true });
      results.push({ engine: engineName, route: '/?judge=1', judgeExplanation: 'PASS', liveIsolatedEvmAction: 'PASS', productionDisclosure: 'PASS', pageErrors: errors, screenshot: path.relative(root, screenshot).replaceAll(path.sep, '/') });
      await judge.close();
    }
  } finally {
    await browser.close();
    server?.kill();
  }
  const evidence = {
    status: 'VERIFIED',
    observedAtUtc: new Date().toISOString(),
    engine: engineName,
    evidenceStatus: 'BROWSER SMOKE · ARENA TRANSACTIONS ARE LOCAL FIXTURES',
    baseUrl: previewUrl,
    productionTransactionsSent: false,
    results,
  };
  const evidencePath = path.join(evidenceDir, `browser-smoke-${publicMode ? 'public-' : ''}${engineName}.json`);
  fs.writeFileSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify({ ...evidence, evidenceFile: path.relative(root, evidencePath).replaceAll(path.sep, '/') }, null, 2)}\n`);
}

run().catch((error) => {
  server?.kill();
  console.error(error);
  process.exitCode = 1;
});
