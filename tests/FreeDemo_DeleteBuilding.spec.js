const { test, expect } = require('@playwright/test');
require('dotenv').config();
const {
  DemoStageLoginPage,
  CreateDemoBuildingPage,
  SuperAdminApprovalPage,
  MailcatcherPage,
  ConfirmAccountPage,
} = require('../pages/FreeDemoPage');
const { SuperAdminLoginPage, BuildingsPage } = require('../pages/SuperAdminPage');

// ═══════════════════════════════════════════════════════════════════════════════
//  SHARED CONSOLE HELPERS
// ═══════════════════════════════════════════════════════════════════════════════

const C = {
  green:  '\x1b[32m', red:    '\x1b[31m', yellow: '\x1b[33m',
  cyan:   '\x1b[36m', bold:   '\x1b[1m',  dim:    '\x1b[2m',  reset:  '\x1b[0m',
};
const W          = 72;
const HR_THICK   = `${C.green}${'━'.repeat(W)}${C.reset}`;
const HR_THIN    = `${C.dim}${'─'.repeat(W)}${C.reset}`;
const ERR_BORDER = () => `${C.red}${C.bold}${'═'.repeat(W)}${C.reset}`;
const stripAnsi  = s => String(s || '').replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '');
const fmtDur     = ms => ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(2)}s`;

async function checkPageHealth(page, stepName) {
  let url;
  try { url = page.url(); } catch (_) { return; }

  if (!stepName.toLowerCase().startsWith('login') && url.includes('/login')) {
    const e = new Error('Session expired — page redirected to login');
    e.isShowStopper = true; e.pageUrl = url; e.uiIssue = true;
    throw e;
  }

  const has404 = await page.locator('text=/404|Page not found|Not Found/')
    .first().isVisible({ timeout: 300 }).catch(() => false);
  if (has404) {
    const e = new Error(`404 — Page not found after "${stepName}"`);
    e.pageUrl = url; e.uiIssue = true; throw e;
  }

  const errorSels = [
    '.alert-danger', '[class*="toast-error"]', '[class*="error-toast"]',
    '[class*="toast"][class*="error"]', '[class*="notification-error"]', '[class*="snackbar-error"]',
  ];
  for (const sel of errorSels) {
    const visible = await page.locator(sel).first().isVisible({ timeout: 200 }).catch(() => false);
    if (visible) {
      const txt = await page.locator(sel).first().textContent().catch(() => 'Error visible on page');
      const e   = new Error(`UI error: "${txt.trim().replace(/\s+/g, ' ').slice(0, 120)}"`);
      e.pageUrl = url; e.uiIssue = true; throw e;
    }
  }
}

function printErrorBlock(name, err, dur, isCritical) {
  const raw       = stripAnsi(err.message || '');
  const lines     = raw.split('\n').map(l => l.trim()).filter(Boolean);
  const firstLine = lines[0] || 'Unknown error';
  const ctxLines  = lines.slice(1)
    .filter(l => /locator|selector|expected|received|timeout|waiting|url/i.test(l))
    .slice(0, 3);
  const isUiIssue  = !!err.uiIssue;
  const isAutoStop = !!err.isShowStopper;
  const banner = (isCritical || isAutoStop)
    ? `  ${C.red}${C.bold}🚨  SHOW STOPPER  ─  ${name}${C.reset}`
    : isUiIssue
      ? `  ${C.yellow}${C.bold}⚠   UI ISSUE  ─  ${name}${C.reset}`
      : `  ${C.red}${C.bold}✗   ERROR  ─  ${name}${C.reset}`;

  console.log('');
  console.log(ERR_BORDER());
  console.log(banner);
  console.log(ERR_BORDER());
  console.log(`  ${C.red}${C.bold}  ✖  ${firstLine}${C.reset}`);
  ctxLines.forEach(l => console.log(`  ${C.red}     ${l}${C.reset}`));
  if (err.pageUrl) console.log(`  ${C.cyan}  🌐  Page URL  : ${err.pageUrl}${C.reset}`);
  console.log(`  ${C.dim}  ⏱  Duration : ${fmtDur(dur)}${C.reset}`);
  if (isCritical || isAutoStop) {
    const reason = isAutoStop ? 'Session expired' : 'Critical step failed';
    console.log(`  ${C.yellow}${C.bold}  ⛔  ${reason} — remaining steps will be skipped${C.reset}`);
  } else {
    console.log(`  ${C.yellow}  ▷  Continuing with next step...${C.reset}`);
  }
  console.log(ERR_BORDER());
  console.log('');
}

function makeStepRunner(results, page) {
  let halted = false, haltReason = '';

  return async function step(name, fn, { critical = false } = {}) {
    if (halted) {
      results.push({ name, status: 'skipped' });
      console.log(`  ${C.yellow}○${C.reset}  ${name.padEnd(36)}  ${C.dim}skipped (${haltReason})${C.reset}`);
      return;
    }

    return test.step(name, async () => {
      const t0 = Date.now();
      try {
        await fn();
        if (!critical) await checkPageHealth(page, name);
        const dur = Date.now() - t0;
        results.push({ name, status: 'pass', dur });
        console.log(
          `  ${C.green}${C.bold}✓${C.reset}  ${C.bold}${name.padEnd(36)}${C.reset}` +
          `  ${C.dim}${fmtDur(dur)}${C.reset}`
        );
      } catch (err) {
        const dur           = Date.now() - t0;
        const msg           = stripAnsi(err.message || '').split('\n')[0].trim();
        const autoStopper   = !!err.isShowStopper;
        const effectiveCrit = critical || autoStopper;
        if (!err.pageUrl) { try { err.pageUrl = page.url(); } catch (_) {} }
        results.push({ name, status: 'fail', dur, error: msg });
        const icon = err.uiIssue ? `${C.yellow}⚠${C.reset}` : `${C.red}${C.bold}✗${C.reset}`;
        console.log(
          `  ${icon}  ${C.red}${C.bold}${name.padEnd(36)}${C.reset}` +
          `  ${C.dim}${fmtDur(dur)}${C.reset}`
        );
        printErrorBlock(name, err, dur, effectiveCrit);
        if (effectiveCrit) {
          halted     = true;
          haltReason = autoStopper ? 'session expired' : 'critical step failed';
          throw err;
        }
      }
    });
  };
}

// ═══════════════════════════════════════════════════════════════════════════════
//  TEST
// ═══════════════════════════════════════════════════════════════════════════════

test.setTimeout(720000);

test.describe('FreeDemo + DeleteBuilding', () => {
  test('Free Demo + Delete Buildings combined flow', async ({ browser }) => {

    const baseUrl              = process.env.BASE_URL               || 'https://app.mondofi.co';
    const userName             = process.env.USER_NAME;
    const password             = process.env.PASSWORD;
    const demoEmail            = process.env.DEMO_EMAIL             || 'Financy@mailinator.com';
    const demoShortname        = process.env.DEMO_SHORTNAME         || 'FL123';
    const demoFirstName        = process.env.DEMO_FIRST_NAME        || 'Financy';
    const demoLastName         = process.env.DEMO_LAST_NAME         || 'World';
    const demoBuildingName     = process.env.DEMO_BUILDING_NAME     || 'Financy world';
    const demoPhone            = process.env.DEMO_PHONE             || '9996004439';
    const demoAddress          = process.env.DEMO_ADDRESS           || 'Canada';
    const demoBuildingPassword = process.env.DEMO_BUILDING_PASSWORD;
    const superAdminUrl        = process.env.SUPER_ADMIN_URL        || 'https://sadmin.mondofi.co/';
    const superAdminEmail      = process.env.SUPER_ADMIN_EMAIL;
    const superAdminPassword   = process.env.SUPER_ADMIN_PASSWORD;
    const mailcatcherUser      = process.env.MAILCATCHER_USER;
    const mailcatcherPass      = process.env.MAILCATCHER_PASS;
    const mailcatcherUrlEnv    = process.env.MAILCATCHER_URL        || 'https://ws.mondofi.co/mailcatcher';
    const mailcatcherHost      = mailcatcherUrlEnv.replace('https://', '');
    const mailcatcherUrl       = `https://${mailcatcherUser}:${encodeURIComponent(mailcatcherPass)}@${mailcatcherHost}`;

    const context = await browser.newContext({ permissions: ['geolocation'] });
    const page    = await context.newPage();
    const results = [];
    const step    = makeStepRunner(results, page);

    const stageLogin = new DemoStageLoginPage(page);
    const demoForm    = new CreateDemoBuildingPage(page);

    let confirmPage;

    console.log(`\n${HR_THICK}`);
    console.log(`  ${C.bold}FreeDemo + DeleteBuilding  ·  Combined Flow${C.reset}`);
    console.log(HR_THIN);
    console.log(`  ${'Step'.padEnd(38)}  Duration`);
    console.log(HR_THIN);

    // ── Part 1: Stage Login & Submit Demo Form ─────────────────────────────────
    await step('Part 1 · Stage Login & Demo Form', async () => {
      await stageLogin.login(baseUrl, userName, password);
      await demoForm.open();
      await demoForm.fillAndSubmit({
        firstName: demoFirstName,
        lastName: demoLastName,
        email: demoEmail,
        phone: demoPhone,
        buildingName: demoBuildingName,
        shortName: demoShortname,
        address: demoAddress,
        password: demoBuildingPassword,
      });
    }, { critical: true });

    // ── Part 2: Super Admin Approval ───────────────────────────────────────────
    await step('Part 2 · Super Admin Approval', async () => {
      const contextSuper = await browser.newContext();
      const pageSuper    = await contextSuper.newPage();
      try {
        await new SuperAdminApprovalPage(pageSuper)
          .approveFirstPendingBuilding(superAdminUrl, superAdminEmail, superAdminPassword);
      } finally {
        await contextSuper.close();
      }
    });

    // ── Part 3: Mailcatcher Verification ───────────────────────────────────────
    await step('Part 3 · Mailcatcher Verification', async () => {
      const pageMail = await context.newPage();
      const mailcatcher = new MailcatcherPage(pageMail);

      const mailRow = await mailcatcher.findConfirmationEmail(mailcatcherUrl, demoEmail);
      if (!mailRow) throw new Error('Confirmation Instructions email not found in Mailcatcher after 15 attempts');

      const emailFrame = await mailcatcher.openEmailFrame(mailRow);
      if (!emailFrame) throw new Error('Could not access email body iframe');

      const pagePromise = context.waitForEvent('page', { timeout: 30000 });
      await emailFrame.click('xpath=//td[@class="button-td button-td-primary"]');
      try {
        const newPage = await pagePromise;
        await newPage.waitForLoadState('domcontentloaded').catch(() => {});
        confirmPage = newPage;
      } catch (_) {
        await pageMail.waitForLoadState('networkidle').catch(() => {});
        confirmPage = pageMail;
      }
    }, { critical: true });

    // ── Part 4: New Building Login ─────────────────────────────────────────────
    await step('Part 4 · New Building Login', async () => {
      if (!confirmPage) throw new Error('confirmPage not available — previous step may have failed');
      await new ConfirmAccountPage(confirmPage).login(demoEmail, demoBuildingPassword);
    });

    // ── Part 5: Super Admin Deactivate & Delete ────────────────────────────────
    await step('Part 5 · Super Admin Deactivate & Delete', async () => {
      const contextDelete = await browser.newContext();
      const pageDelete    = await contextDelete.newPage();
      try {
        const deleteLogin     = new SuperAdminLoginPage(pageDelete);
        const buildingsPage   = new BuildingsPage(pageDelete);

        await deleteLogin.goto(superAdminUrl);
        await deleteLogin.login(superAdminEmail, superAdminPassword);

        for (let i = 0; i < 3; i++) {
          await buildingsPage.openBuildingsTab();
          await buildingsPage.openFirstBuildingView();

          if (await buildingsPage.isNoDataShown()) {
            await buildingsPage.goBackToList();
            continue;
          }

          await buildingsPage.deactivateCurrentBuilding();
          await buildingsPage.openDeactivatedBuildingsTab();

          if (!(await buildingsPage.tryOpenFirstDeactivatedBuildingView())) continue;

          await buildingsPage.deleteCurrentBuilding();
          break;
        }
      } finally {
        await contextDelete.close();
      }
    });

    // ── Summary ────────────────────────────────────────────────────────────────
    const passed   = results.filter(r => r.status === 'pass').length;
    const failed   = results.filter(r => r.status === 'fail').length;
    const skipped  = results.filter(r => r.status === 'skipped').length;
    const total    = results.length;
    const totalSec = (results.reduce((s, r) => s + (r.dur || 0), 0) / 1000).toFixed(1);

    console.log(HR_THIN);
    if (failed === 0 && skipped === 0) {
      console.log(`  ${C.green}${C.bold}✔  All ${total} steps passed${C.reset}  ${C.dim}(${totalSec}s)${C.reset}`);
    } else {
      console.log(
        `  ${C.red}${C.bold}✗  ${failed} FAILED  ` +
        `${C.green}✓ ${passed} passed  ` +
        `${skipped > 0 ? `${C.yellow}○ ${skipped} skipped  ` : ''}` +
        `${C.dim}(${totalSec}s)${C.reset}`
      );
    }
    console.log(`${failed > 0 ? C.red : C.green}${'━'.repeat(W)}${C.reset}\n`);

    if (failed > 0) {
      const names = results.filter(r => r.status === 'fail').map(r => r.name).join(', ');
      throw new Error(`${failed} step(s) failed: ${names}`);
    }
  });
});
