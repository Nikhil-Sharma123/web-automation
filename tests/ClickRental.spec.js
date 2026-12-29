const { test, expect } = require('@playwright/test');
const dotenv = require('dotenv');
const path = require('path');
const { RentalLoginPage, RentalDashboardPage } = require('../pages/RentalPage');

dotenv.config({ path: path.resolve(__dirname, '../.env') });

const BASE_URL     = process.env.BASE_URL     || 'https://app.mondofi.co';
const USER_NAME    = process.env.USER_NAME;
const PASSWORD     = process.env.PASSWORD;
const DAA_EMAIL    = process.env.DAA_EMAIL;
const DAA_PASSWORD = process.env.DAA_PASSWORD;

test.use({ storageState: undefined });

// ═══════════════════════════════════════════════════════════════════════════════
//  SHARED CONSOLE HELPERS  (identical to ClickCarshare.spec.js)
// ═══════════════════════════════════════════════════════════════════════════════

const C = {
  green:  '\x1b[32m',
  red:    '\x1b[31m',
  yellow: '\x1b[33m',
  cyan:   '\x1b[36m',
  bold:   '\x1b[1m',
  dim:    '\x1b[2m',
  reset:  '\x1b[0m',
};
const W          = 72;
const HR_THICK   = `${C.green}${'━'.repeat(W)}${C.reset}`;
const HR_THIN    = `${C.dim}${'─'.repeat(W)}${C.reset}`;
const ERR_BORDER = () => `${C.red}${C.bold}${'═'.repeat(W)}${C.reset}`;

const stripAnsi = s => String(s || '').replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '');
const fmtDur    = ms => ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(2)}s`;

// ── Silent UI health check ─────────────────────────────────────────────────────
async function checkPageHealth(page, stepName) {
  const url = page.url();

  // 1. Session expired — silently redirected to login
  if (!stepName.toLowerCase().startsWith('login') && url.includes('/login')) {
    const e = new Error('Session expired — page redirected to login');
    e.isShowStopper = true;
    e.pageUrl       = url;
    e.uiIssue       = true;
    throw e;
  }

  // 2. Hard 404 / "not found" content
  const has404 = await page.locator('text=/404|Page not found|Not Found/').first()
    .isVisible({ timeout: 300 }).catch(() => false);
  if (has404) {
    const e = new Error(`404 — Page not found after navigating to "${stepName}"`);
    e.pageUrl = url;
    e.uiIssue = true;
    throw e;
  }

  // 3. Visible error toast / alert banner
  const errorSels = [
    '.alert-danger',
    '[class*="toast-error"]',
    '[class*="error-toast"]',
    '[class*="toast"][class*="error"]',
    '[class*="notification-error"]',
    '[class*="snackbar-error"]',
  ];
  for (const sel of errorSels) {
    const visible = await page.locator(sel).first()
      .isVisible({ timeout: 200 }).catch(() => false);
    if (visible) {
      const txt = await page.locator(sel).first().textContent().catch(() => 'Error visible on page');
      const e   = new Error(`UI error on page: "${txt.trim().replace(/\s+/g, ' ').slice(0, 120)}"`);
      e.pageUrl = url;
      e.uiIssue = true;
      throw e;
    }
  }
}

// ── Error block printer ────────────────────────────────────────────────────────
function printErrorBlock(name, err, dur, isCritical) {
  const raw          = stripAnsi(err.message || '');
  const lines        = raw.split('\n').map(l => l.trim()).filter(Boolean);
  const firstLine    = lines[0] || 'Unknown error';
  const contextLines = lines.slice(1)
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
  contextLines.forEach(l => console.log(`  ${C.red}     ${l}${C.reset}`));

  if (err.pageUrl) {
    console.log(`  ${C.cyan}  🌐  Page URL  : ${err.pageUrl}${C.reset}`);
  }
  console.log(`  ${C.dim}  ⏱  Duration : ${fmtDur(dur)}${C.reset}`);

  if (isCritical || isAutoStop) {
    const reason = isAutoStop ? 'Session expired' : 'Login failed';
    console.log(`  ${C.yellow}${C.bold}  ⛔  ${reason} — remaining modules will be skipped${C.reset}`);
  } else {
    console.log(`  ${C.yellow}  ▷  Continuing with next module...${C.reset}`);
  }

  console.log(ERR_BORDER());
  console.log('');
}

// ── Step runner ────────────────────────────────────────────────────────────────
function makeStepRunner(results, page) {
  let halted     = false;
  let haltReason = '';

  return async function step(name, fn, { critical = false } = {}) {
    if (halted) {
      results.push({ name, status: 'skipped' });
      console.log(
        `  ${C.yellow}○${C.reset}  ${name.padEnd(26)}  ${C.dim}skipped (${haltReason})${C.reset}`
      );
      return;
    }

    return test.step(name, async () => {
      const t0 = Date.now();
      try {
        await fn();
        // Silent UI health check — catches session expiry, 404, error toasts
        if (!critical) await checkPageHealth(page, name);

        const dur = Date.now() - t0;
        results.push({ name, status: 'pass', dur });
        console.log(
          `  ${C.green}${C.bold}✓${C.reset}  ${C.bold}${name.padEnd(26)}${C.reset}` +
          `  ${C.dim}${fmtDur(dur)}${C.reset}`
        );
      } catch (err) {
        const dur           = Date.now() - t0;
        const msg           = stripAnsi(err.message || '').split('\n')[0].trim();
        const autoStopper   = !!err.isShowStopper;
        const effectiveCrit = critical || autoStopper;

        if (!err.pageUrl) err.pageUrl = page.url();

        results.push({ name, status: 'fail', dur, error: msg });

        const icon = err.uiIssue ? `${C.yellow}⚠${C.reset}` : `${C.red}${C.bold}✗${C.reset}`;
        console.log(
          `  ${icon}  ${C.red}${C.bold}${name.padEnd(26)}${C.reset}` +
          `  ${C.dim}${fmtDur(dur)}${C.reset}`
        );

        printErrorBlock(name, err, dur, effectiveCrit);

        if (effectiveCrit) {
          halted     = true;
          haltReason = autoStopper ? 'session expired' : 'login failed';
          throw err;
        }
      }
    });
  };
}

// ═══════════════════════════════════════════════════════════════════════════════
//  TEST
// ═══════════════════════════════════════════════════════════════════════════════

test.describe('ClickRental', () => {
  test('Full navigation — all modules', async ({ page }) => {
    test.setTimeout(600000);

    const results = [];
    const step    = makeStepRunner(results, page);
    const loginPage     = new RentalLoginPage(page);
    const dashboardPage = new RentalDashboardPage(page);

    console.log(`\n${HR_THICK}`);
    console.log(`  ${C.bold}ClickRental Navigation  ·  All Modules${C.reset}`);
    console.log(HR_THIN);
    console.log(`  ${'Module'.padEnd(28)}  Duration`);
    console.log(HR_THIN);

    // ── Login (critical — halts on failure) ────────────────────────────────────
    await step('Login', async () => {
      await loginPage.goto(BASE_URL);
      await loginPage.login(USER_NAME, PASSWORD);
      await loginPage.loginDaa(DAA_EMAIL, DAA_PASSWORD);
      await loginPage.selectBuildingIfPrompted();

      await expect(loginPage.dashboardLink).toBeVisible({ timeout: 15000 });
    }, { critical: true });

    // ── Dashboard ──────────────────────────────────────────────────────────────
    await step('Dashboard', async () => {
      await dashboardPage.openDashboard();
      await expect(dashboardPage.dashboardLink).toBeVisible();
    });

    // ── Applicants ─────────────────────────────────────────────────────────────
    await step('Applicants', async () => {
      await dashboardPage.openApplicants();
      await expect(dashboardPage.navTabs).toBeVisible({ timeout: 10000 });
      await dashboardPage.cycleTabs();
    });

    // ── Tenants ────────────────────────────────────────────────────────────────
    await step('Tenants', async () => {
      await dashboardPage.openTenants();
      await expect(dashboardPage.navTabs).toBeVisible({ timeout: 10000 });
      await dashboardPage.cycleTabs();
    });

    // ── Manage sub-items ───────────────────────────────────────────────────────
    const manageItems = [
      'Access Control',
      'Administrators',
      'Data',
      'Calendar',
      'Set Up',
      'Suites',
      'Assign Suites',
      'Banking Info',
      'MoPoints',
      'Amenity Bookings',
    ];

    for (const item of manageItems) {
      await step(`Manage › ${item}`, async () => {
        await dashboardPage.openManageItem(item);
        await expect(page).toHaveURL(/mondofi/, { timeout: 10000 });
      });
    }

    // ── Inbox ──────────────────────────────────────────────────────────────────
    await step('Inbox', async () => {
      await dashboardPage.openInbox();
      await expect(dashboardPage.inboxHeading).toBeVisible({ timeout: 10000 });
    });

    // ── Issues ─────────────────────────────────────────────────────────────────
    await step('Issues', async () => {
      await dashboardPage.openIssues();
      await expect(dashboardPage.issuesHeading).toBeVisible({ timeout: 10000 });
    });

    // ── View ───────────────────────────────────────────────────────────────────
    await step('View', async () => {
      await dashboardPage.openViewMenu();
      await expect(page).toHaveURL(/mondofi/, { timeout: 10000 });
    });

    // ── Financial ──────────────────────────────────────────────────────────────
    await step('Financial', async () => {
      await dashboardPage.openFinancialMenu();
      await expect(page).toHaveURL(/mondofi/, { timeout: 10000 });
    });

    // ── Car Share ──────────────────────────────────────────────────────────────
    await step('Car Share', async () => {
      await dashboardPage.openCarShare();
      await expect(dashboardPage.carShareHeading).toBeVisible({ timeout: 10000 });
    });

    // ── Summary ────────────────────────────────────────────────────────────────
    const passed  = results.filter(r => r.status === 'pass').length;
    const failed  = results.filter(r => r.status === 'fail').length;
    const skipped = results.filter(r => r.status === 'skipped').length;
    const total   = results.length;
    const totalSec = (results.reduce((s, r) => s + (r.dur || 0), 0) / 1000).toFixed(1);

    console.log(HR_THIN);
    if (failed === 0 && skipped === 0) {
      console.log(`  ${C.green}${C.bold}✔  All ${total} modules passed${C.reset}  ${C.dim}(${totalSec}s)${C.reset}`);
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
      throw new Error(`${failed} module(s) failed: ${names}`);
    }
  });
});
