const { test, expect } = require('@playwright/test');
const dotenv = require('dotenv');
const path = require('path');
const { CarshareLoginPage, CarshareDashboardPage } = require('../pages/CarsharePage');

dotenv.config({ path: path.resolve(__dirname, '../.env') });

const BASE_URL       = process.env.BASE_URL            || 'https://app.mondofi.co';
const USER_NAME      = process.env.USER_NAME;
const PASSWORD       = process.env.PASSWORD;
const CARSHARE_EMAIL = process.env.CARSHARE_EMAIL;
const CARSHARE_PASS  = process.env.CARSHARE_PASSWORD;

test.use({ storageState: undefined });

// ═══════════════════════════════════════════════════════════════════════════════
//  SHARED CONSOLE HELPERS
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
// Runs AFTER fn() succeeds to catch failures the app shows without throwing.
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
  const raw      = stripAnsi(err.message || '');
  const lines    = raw.split('\n').map(l => l.trim()).filter(Boolean);

  // First line = headline error
  const firstLine = lines[0] || 'Unknown error';

  // All subsequent lines that carry useful info — skip JS stack frames and
  // bare "Error:" prefixes but keep everything else (locators, expected/received,
  // timeout counts, call log entries, etc.)
  const detailLines = lines.slice(1)
    .filter(l => !/^at\s+\S+\s*\(/.test(l) && l !== 'Error:')
    .slice(0, 12);

  const isUiIssue  = !!err.uiIssue;
  const isAutoStop = !!err.isShowStopper;

  const label = (isCritical || isAutoStop)
    ? `🚨  SHOW STOPPER  ─  ${name}`
    : isUiIssue
      ? `⚠   UI ISSUE  ─  ${name}`
      : `✖   STEP FAILED  ─  ${name}`;

  // Top border — solid red block for maximum visibility
  console.log('');
  console.log(`${C.red}${C.bold}${'▓'.repeat(W)}${C.reset}`);
  console.log(`${C.red}${C.bold}  ${label}${C.reset}`);
  console.log(`${C.red}${C.bold}${'▓'.repeat(W)}${C.reset}`);

  // Headline error message
  console.log(`\n  ${C.red}${C.bold}  ${firstLine}${C.reset}`);

  // Full error detail (locator, expected, received, timeout, call log…)
  if (detailLines.length > 0) {
    console.log(`\n  ${C.dim}${'─'.repeat(W - 2)}${C.reset}`);
    detailLines.forEach(l => {
      // Highlight "Expected" / "Received" lines in distinct colours
      if (/^Expected/i.test(l)) {
        console.log(`  ${C.green}  ${l}${C.reset}`);
      } else if (/^Received/i.test(l)) {
        console.log(`  ${C.red}  ${l}${C.reset}`);
      } else {
        console.log(`  ${C.yellow}  ${l}${C.reset}`);
      }
    });
  }

  // Page URL + duration
  console.log('');
  if (err.pageUrl) {
    console.log(`  ${C.cyan}  🌐  URL      : ${err.pageUrl}${C.reset}`);
  }
  console.log(`  ${C.dim}  ⏱  Duration : ${fmtDur(dur)}${C.reset}`);

  // Critical / continue notice
  if (isCritical || isAutoStop) {
    const reason = isAutoStop ? 'Session expired' : 'Login failed';
    console.log(`\n  ${C.yellow}${C.bold}  ⛔  ${reason} — remaining modules will be skipped${C.reset}`);
  } else {
    console.log(`\n  ${C.yellow}  ▷  Continuing with next module...${C.reset}`);
  }

  console.log(`${C.red}${C.bold}${'▓'.repeat(W)}${C.reset}\n`);
}

// ── Step runner ────────────────────────────────────────────────────────────────
function makeStepRunner(results, page) {
  let halted      = false;
  let haltReason  = '';

  // timeout: max ms a single step may run before it is forcibly failed.
  // Login gets 60 s (multiple redirects + networkidle waits).
  // All other steps default to 30 s — well above the longest observed run (~7 s).
  return async function step(name, fn, { critical = false, timeout = 30000 } = {}) {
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
        const dur            = Date.now() - t0;
        const msg            = stripAnsi(err.message || '').split('\n')[0].trim();
        const autoStopper    = !!err.isShowStopper;
        const effectiveCrit  = critical || autoStopper;

        // Attach live page URL if not already set by checkPageHealth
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
    }, { timeout });
  };
}

// ═══════════════════════════════════════════════════════════════════════════════
//  TEST
// ═══════════════════════════════════════════════════════════════════════════════

test.describe('Carshare', () => {
  test('Full navigation — all modules', async ({ page }) => {
    test.setTimeout(300000);

    const results = [];
    const step    = makeStepRunner(results, page);
    const loginPage     = new CarshareLoginPage(page);
    const dashboardPage = new CarshareDashboardPage(page);

    console.log(`\n${HR_THICK}`);
    console.log(`  ${C.bold}Carshare Navigation  ·  All Modules${C.reset}`);
    console.log(HR_THIN);
    console.log(`  ${'Module'.padEnd(28)}  Duration`);
    console.log(HR_THIN);

    // ── Login (critical — halts on failure) ────────────────────────────────────
    await step('Login', async () => {
      await loginPage.goto(BASE_URL);
      await loginPage.login(USER_NAME, PASSWORD);
      await loginPage.loginDaa(CARSHARE_EMAIL, CARSHARE_PASS);
      await loginPage.selectBuildingIfPrompted();

      if (!(await loginPage.hasReachedCarshare())) {
        throw new Error('Login did not reach the expected carshare app state');
      }
    }, { critical: true, timeout: 60000 });

    await step('Applications', async () => {
      await dashboardPage.openApplications();
      await expect(dashboardPage.deniedApplicationsTab).toBeVisible();
    });

    await step('Drivers', async () => {
      await dashboardPage.openDrivers();
      await expect(dashboardPage.deactivatedDriversTab).toBeVisible();
    });

    await step('Bookings', async () => {
      await dashboardPage.clickNavLink('Bookings');
      await expect(dashboardPage.navLink('Bookings')).toBeVisible();
    });

    await step('Cars', async () => {
      await dashboardPage.clickNavLink('Cars');
      await expect(dashboardPage.navLink('Cars')).toBeVisible();
    });

    await step('Pricing', async () => {
      await dashboardPage.clickNavLink('Pricing');
      await expect(dashboardPage.navLink('Pricing')).toBeVisible();
    });

    await step('Stations', async () => {
      await dashboardPage.clickNavLink('Stations');
      await expect(dashboardPage.navLink('Stations')).toBeVisible();
    });

    await step('Parking', async () => {
      await dashboardPage.clickNavLink('Parking');
      await expect(dashboardPage.navLink('Parking')).toBeVisible();
    });

    await step('Alerts', async () => {
      await dashboardPage.clickNavLink('Alerts');
      await expect(dashboardPage.navLink('Alerts')).toBeVisible();
    });

    await step('Fees', async () => {
      await dashboardPage.openFeesChain();
      await expect(dashboardPage.navLink('Inspection')).toBeVisible();
    });

    await step('Settings', async () => {
      await dashboardPage.clickNavLink('Settings');
      await expect(dashboardPage.navLink('Settings')).toBeVisible();
    });

    await step('Reports', async () => {
      await dashboardPage.clickNavLink('Reports');
      await expect(dashboardPage.navLink('Reports')).toBeVisible();
    });

    await step('Users', async () => {
      await dashboardPage.openUsers();
      await expect(dashboardPage.deactivatedUsersLink).toBeVisible();
    });

    await step('Manage', async () => {
      await dashboardPage.openManageFlow();
      await expect(dashboardPage.navLink('Mobile App URLs')).toBeVisible();
    });

    await step('Inbox', async () => {
      await dashboardPage.openInboxFlow();
      await expect(dashboardPage.tabLink('Former Users')).toBeVisible();
    });

    await step('View', async () => {
      await dashboardPage.openViewUserAppUsage();
      await expect(dashboardPage.userAppUsageHeading).toBeVisible();
    });

    await step('Dashboard', async () => {
      await dashboardPage.openDashboardViaLogo();
      await expect(dashboardPage.logo).toBeVisible();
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
