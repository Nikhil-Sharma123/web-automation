const { test, expect } = require('@playwright/test');
require('dotenv').config();
const {
  TenantSiteLoginPage,
  BuildingSearchPage,
  TenantRegistrationPage,
  AdminPortalPage,
  TenantMailcatcherPage,
  RentalApplicationPage,
  Admin2Page,
} = require('../pages/TenantPage');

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

// Scans the page for any visible error/alert banner at the moment a step failed —
// run in the catch block so the console shows not just the exception (e.g. a
// locator timeout) but also whatever the app itself was displaying when it happened.
async function scanForPageAlert(page) {
  const selectors = [
    '.alert-danger', '[class*="toast-error"]', '[class*="error-toast"]',
    '[class*="toast"][class*="error"]', '[class*="notification-error"]', '[class*="snackbar-error"]',
    '[role="alert"]', '.ant-message-error', '.ant-notification-notice-error',
    '.Toastify__toast--error', '.MuiAlert-standardError', '.swal2-popup',
    // Broader, class-name-agnostic fallbacks — e.g. an "Invalid OTP" banner
    // rendered by this app's own custom toast component doesn't match any of
    // the specific library class names above, so this catches it by text instead.
    'text=/Invalid OTP/i', 'text=/Incorrect OTP/i',
    '[class*="toast" i]', '[class*="notification" i]', '[class*="snackbar" i]',
  ];
  for (const sel of selectors) {
    const loc = page.locator(sel).first();
    const visible = await loc.isVisible({ timeout: 300 }).catch(() => false);
    if (!visible) continue;
    const txt = await loc.textContent().catch(() => '');
    const clean = (txt || '').trim().replace(/\s+/g, ' ').slice(0, 200);
    if (clean) return clean;
  }
  return null;
}

function printErrorBlock(name, err, dur) {
  const raw       = stripAnsi(err.message || '');
  const lines     = raw.split('\n').map(l => l.trim()).filter(Boolean);
  const firstLine = lines[0] || 'Unknown error';
  const ctxLines  = lines.slice(1)
    .filter(l => /locator|selector|expected|received|timeout|waiting|url/i.test(l))
    .slice(0, 3);
  const banner = `  ${C.red}${C.bold}🛑  TEST STOPPED  ─  ${name}${C.reset}`;

  console.log('');
  console.log(ERR_BORDER());
  console.log(banner);
  console.log(ERR_BORDER());
  console.log(`  ${C.red}${C.bold}  ✖  ${firstLine}${C.reset}`);
  ctxLines.forEach(l => console.log(`  ${C.red}     ${l}${C.reset}`));
  if (err.pageAlert) console.log(`  ${C.yellow}${C.bold}  ⚠  Page Alert : "${err.pageAlert}"${C.reset}`);
  if (err.pageUrl) console.log(`  ${C.cyan}  🌐  Page URL  : ${err.pageUrl}${C.reset}`);
  console.log(`  ${C.dim}  ⏱  Duration : ${fmtDur(dur)}${C.reset}`);
  console.log(`  ${C.yellow}${C.bold}  ⛔  Remaining steps will be skipped${C.reset}`);
  console.log(ERR_BORDER());
  console.log('');
}

// Every step halts the whole test on its first failure — a failed assertion,
// an unmatched condition, or an element that never showed up all throw the
// same way, so there's nothing to special-case here.
function makeStepRunner(results, page) {
  let halted = false, haltReason = '';

  return async function step(name, fn) {
    if (halted) {
      results.push({ name, status: 'skipped' });
      console.log(`  ${C.yellow}○${C.reset}  ${name.padEnd(36)}  ${C.dim}skipped (${haltReason})${C.reset}`);
      return;
    }

    return test.step(name, async () => {
      const t0 = Date.now();
      try {
        await fn();
        await checkPageHealth(page, name);
        const dur = Date.now() - t0;
        results.push({ name, status: 'pass', dur });
        console.log(
          `  ${C.green}${C.bold}✓${C.reset}  ${C.bold}${name.padEnd(36)}${C.reset}` +
          `  ${C.dim}${fmtDur(dur)}${C.reset}`
        );
      } catch (err) {
        const dur = Date.now() - t0;
        const msg = stripAnsi(err.message || '').split('\n')[0].trim();
        if (!err.pageUrl) { try { err.pageUrl = page.url(); } catch (_) {} }
        if (!err.pageAlert) { err.pageAlert = await scanForPageAlert(page).catch(() => null); }
        results.push({ name, status: 'fail', dur, error: msg });
        console.log(
          `  ${C.red}${C.bold}✗${C.reset}  ${C.red}${C.bold}${name.padEnd(36)}${C.reset}` +
          `  ${C.dim}${fmtDur(dur)}${C.reset}`
        );
        printErrorBlock(name, err, dur);
        halted     = true;
        haltReason = err.isShowStopper ? 'session expired' : 'step failed';
        throw err;
      }
    });
  };
}

// ═══════════════════════════════════════════════════════════════════════════════
//  TEST
// ═══════════════════════════════════════════════════════════════════════════════

test.describe('Tenant', () => {
  test('Tenant Registration Flow', async ({ page, context }) => {
    let {
      BASE_URL, USER_NAME, PASSWORD,
      FIRST_NAME, LAST_NAME, EMAIL, PHONE_NUMBER,
      MAILCATCHER_URL, MAILCATCHER_USER, MAILCATCHER_PASS,
      ADMIN_EMAIL, ADMIN_PASSWORD, BUILDING_NAME,
    } = process.env;

    BASE_URL = BASE_URL.trim();
    // Admin2's own approve-button poll window alone can now run up to 20
    // minutes (pushed out deliberately — confirmed live the backend can take
    // that long to finish processing a fresh submission) — the previous
    // 600000ms (10 min) test-level budget didn't leave room for that plus
    // everything else, so Playwright's own timeout was killing the test
    // mid-wait ("Test ended") before the step's own logic ever got to decide
    // pass/fail on its own terms.
    test.setTimeout(1800000);

    const uniqueEmail = EMAIL || 'test@mondofi.co';

    // Hoisted cross-step variables — set by one step, read by a later one.
    let pageMail, rentalPage, contextAdmin2, pageAdmin2;
    let mailcatcher, rentalApplicationPage, admin2Page;

    const results = [];
    const step    = makeStepRunner(results, page);

    const siteLogin       = new TenantSiteLoginPage(page);
    const buildingSearch  = new BuildingSearchPage(page);
    const registration    = new TenantRegistrationPage(page);
    const adminPortal     = new AdminPortalPage(page);

    console.log(`\n${HR_THICK}`);
    console.log(`  ${C.bold}Tenant Registration  ·  Full E2E Flow${C.reset}`);
    console.log(`  ${C.dim}Email: ${uniqueEmail}${C.reset}`);
    console.log(HR_THIN);
    console.log(`  ${'Step'.padEnd(38)}  Duration`);
    console.log(HR_THIN);

    // ── Stage Login ────────────────────────────────────────────────────────────
    await step('Stage Login', async () => {
      await siteLogin.stageLogin(BASE_URL, USER_NAME, PASSWORD);
    });

    // ── Find Rental World Building ─────────────────────────────────────────────
    await step('Find Rental World Building', async () => {
      await buildingSearch.findAndContactBuilding(BUILDING_NAME, USER_NAME, PASSWORD);
    });

    // ── Fill & Register Tenant Form ────────────────────────────────────────────
    await step('Fill & Register Tenant Form', async () => {
      await registration.fillAndRegister({
        userName: USER_NAME, password: PASSWORD,
        firstName: FIRST_NAME, lastName: LAST_NAME, email: uniqueEmail, phone: PHONE_NUMBER,
        buildingName: BUILDING_NAME,
      });
    });

    // ── Extract OTP from Mailcatcher ───────────────────────────────────────────
    mailcatcher = new TenantMailcatcherPage(context, {
      mailcatcherUrl: MAILCATCHER_URL, mailcatcherUser: MAILCATCHER_USER, mailcatcherPass: MAILCATCHER_PASS,
    });

    let otp = '';
    await step('Extract OTP from Mailcatcher', async () => {
      otp = await mailcatcher.extractOtp(uniqueEmail);
      if (!otp) throw new Error(`Failed to extract OTP for ${uniqueEmail} after 3 attempts`);
    });

    // ── Verify OTP ─────────────────────────────────────────────────────────────
    await step('Verify OTP', async () => {
      await page.bringToFront();
      await expect(page.getByText(/Please Verify Email/i)).toBeVisible({ timeout: 15000 });

      // A wrong/expired OTP shows an "Invalid OTP" toast and leaves this same
      // modal open rather than throwing on its own — without this check the step
      // would silently "pass" and a later, unrelated step would fail confusingly
      // instead of reporting the actual cause. This can happen even with a
      // correctly-extracted code: a second "Email Verification" email can arrive
      // moments later and invalidate the first one's OTP server-side (observed
      // directly — two such emails 2 minutes apart in one run). Re-extract a
      // fresh code and retry once before giving up.
      let otpRejected = await registration.attemptOtpVerification(otp);
      if (otpRejected) {
        const freshOtp = await mailcatcher.extractOtp(uniqueEmail);
        if (freshOtp && freshOtp !== otp) {
          otp = freshOtp;
          await page.bringToFront();
          otpRejected = await registration.attemptOtpVerification(otp);
        }
      }

      if (otpRejected) {
        const e = new Error(`OTP verification rejected — "${otp}" was not accepted (Invalid OTP)`);
        e.pageAlert = 'Invalid OTP';
        throw e;
      }
    });

    // ── Fill Pre-Application Form ──────────────────────────────────────────────
    await step('Fill Pre-Application Form', async () => {
      await registration.fillPreApplicationForm();
    });

    // ── Admin Approval ─────────────────────────────────────────────────────────
    await step('Admin Approval', async () => {
      await adminPortal.loginAsAdmin(BASE_URL, ADMIN_EMAIL, ADMIN_PASSWORD);
      await adminPortal.approveApplicantForViewing(uniqueEmail);
    });

    // ── Manual Booking ─────────────────────────────────────────────────────────
    await step('Manual Booking', async () => {
      await adminPortal.manualBooking(uniqueEmail);
    });

    // ── Send Rental Application ────────────────────────────────────────────────
    await step('Send Rental Application', async () => {
      await adminPortal.sendRentalApplication(uniqueEmail);
    });

    // ── Check Rental Application Email ─────────────────────────────────────────
    await step('Check Rental Application Email', async () => {
      pageMail = await context.newPage();
      await mailcatcher.findLatestRentalApplicationEmail(pageMail, uniqueEmail);
    });

    // ── Open & Agree Rental Application ────────────────────────────────────────
    await step('Open & Agree Rental Application', async () => {
      const rentalUrl = await mailcatcher.fetchRentalApplicationUrl(pageMail, uniqueEmail);

      // Open the tokenized link in a brand-new, isolated browser context rather
      // than a tab within the shared context — that shared context still carries
      // the admin's login session, and this link's own JWT token is meant to
      // authenticate independently of any existing (admin) session cookie.
      const rentalContext = await context.browser().newContext();
      rentalPage = await rentalContext.newPage();
      rentalApplicationPage = new RentalApplicationPage(rentalPage);

      await rentalApplicationPage.openAndAgree(rentalUrl, BASE_URL, USER_NAME, PASSWORD);
    });

    // ── Fill Rental Application Forms ──────────────────────────────────────────
    await step('Fill Rental Application Forms', async () => {
      await rentalApplicationPage.fillForms();
    });

    // ── Admin2 Login & Rental Approval ─────────────────────────────────────────
    await step('Admin2 Login & Rental Approval', async () => {
      contextAdmin2 = await context.browser().newContext();
      pageAdmin2    = await contextAdmin2.newPage();
      admin2Page    = new Admin2Page(pageAdmin2);

      await admin2Page.login(BASE_URL, USER_NAME, PASSWORD, ADMIN_EMAIL, ADMIN_PASSWORD);
      await admin2Page.approveRentalApplication(uniqueEmail);
    });

    // ── Sign & Submit Lease Agreement ──────────────────────────────────────────
    await step('Sign & Submit Lease Agreement', async () => {
      await admin2Page.signAndSubmitLease(uniqueEmail, contextAdmin2);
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
