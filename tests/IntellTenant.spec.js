const { test, expect } = require('@playwright/test');
const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });
const {
  TenantPortalPage,
  TenantMailcatcherPage,
  AdminLoginPage,
  ApplicantsPage,
  RentalApplicationFormPage,
  RentalApprovalPage,
  ElevatorBookingPage,
} = require('../pages/IntellTenantPage');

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
  const raw        = stripAnsi(err.message || '');
  const lines      = raw.split('\n').map(l => l.trim()).filter(Boolean);
  const firstLine  = lines[0] || 'Unknown error';
  const detailLines = lines.slice(1)
    .filter(l => !/^at\s+\S+\s*\(/.test(l) && l !== 'Error:')
    .slice(0, 12);
  const isUiIssue  = !!err.uiIssue;
  const isAutoStop = !!err.isShowStopper;
  const label = (isCritical || isAutoStop)
    ? `🚨  SHOW STOPPER  ─  ${name}`
    : isUiIssue ? `⚠   UI ISSUE  ─  ${name}` : `✖   STEP FAILED  ─  ${name}`;

  console.log('');
  console.log(`${C.red}${C.bold}${'▓'.repeat(W)}${C.reset}`);
  console.log(`${C.red}${C.bold}  ${label}${C.reset}`);
  console.log(`${C.red}${C.bold}${'▓'.repeat(W)}${C.reset}`);
  console.log(`\n  ${C.red}${C.bold}  ${firstLine}${C.reset}`);
  if (detailLines.length > 0) {
    console.log(`\n  ${C.dim}${'─'.repeat(W - 2)}${C.reset}`);
    detailLines.forEach(l => {
      if (/^Expected/i.test(l)) console.log(`  ${C.green}  ${l}${C.reset}`);
      else if (/^Received/i.test(l)) console.log(`  ${C.red}  ${l}${C.reset}`);
      else console.log(`  ${C.yellow}  ${l}${C.reset}`);
    });
  }
  console.log('');
  if (err.pageUrl) console.log(`  ${C.cyan}  🌐  URL      : ${err.pageUrl}${C.reset}`);
  console.log(`  ${C.dim}  ⏱  Duration : ${fmtDur(dur)}${C.reset}`);
  if (isCritical || isAutoStop) {
    const reason = isAutoStop ? 'Session expired' : 'Login failed';
    console.log(`\n  ${C.yellow}${C.bold}  ⛔  ${reason} — remaining steps will be skipped${C.reset}`);
  } else {
    console.log(`\n  ${C.yellow}  ▷  Continuing with next step...${C.reset}`);
  }
  console.log(`${C.red}${C.bold}${'▓'.repeat(W)}${C.reset}\n`);
}

function makeStepRunner(results, page) {
  let halted = false, haltReason = '';

  // timeout: max ms a single step may run before it is forcibly failed.
  // Login/building-selection steps get 60 s; all others default to 45 s.
  return async function step(name, fn, { critical = false, timeout = 45000 } = {}) {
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
          haltReason = err.haltReason || (autoStopper ? 'session expired' : 'critical step failed');
          throw err;
        }
      }
    }, { timeout });
  };
}

// ═══════════════════════════════════════════════════════════════════════════════
//  TEST
// ═══════════════════════════════════════════════════════════════════════════════

test.describe('IntellTenant', () => {
  test('NewTenant E2E Flow', async ({ browser }) => {
    test.setTimeout(1800000);

    const baseEmail          = (process.env.EMAIL || '').trim();
    const email              = baseEmail;
    const firstName          = (process.env.FIRST_NAME || '').trim();
    const lastName           = (process.env.LAST_NAME || '').trim();
    const phone              = (process.env.PHONE_NUMBER || '').replace(/\s/g, '');
    const userName           = process.env.USER_NAME;
    const password           = process.env.PASSWORD;
    const buildingEmail      = process.env.ADMIN_EMAIL;
    const buildingPassword   = process.env.ADMIN_PASSWORD;
    const buildingName       = (process.env.BUILDING_NAME || 'Water Land').trim();
    const baseUrl            = process.env.BASE_URL;
    const mailcatcherUser    = process.env.MAILCATCHER_USER;
    const mailcatcherPass    = process.env.MAILCATCHER_PASS;
    const mailcatcherUrlEnv  = process.env.MAILCATCHER_URL || '';
    const mailcatcherHost    = mailcatcherUrlEnv.replace('https://', '');
    const mailcatcherUrl     = `https://${mailcatcherUser}:${encodeURIComponent(mailcatcherPass)}@${mailcatcherHost}`;

    const context = await browser.newContext({ permissions: ['geolocation'] });
    const page    = await context.newPage();
    const results = [];
    const step    = makeStepRunner(results, page);
    const tenantPortal = new TenantPortalPage(page);

    // Hoisted cross-step variables
    let pageMail, context1, page1, rentalPage, contextAdmin2, pageAdmin2;
    let mailcatcher, applicantsPage, rentalForm, rentalApproval;

    console.log(`\n${HR_THICK}`);
    console.log(`  ${C.bold}IntellTenant  ·  NewTenant E2E Flow${C.reset}`);
    console.log(`  ${C.dim}Email: ${email}${C.reset}`);
    console.log(HR_THIN);
    console.log(`  ${'Step'.padEnd(38)}  Duration`);
    console.log(HR_THIN);

    // ── Stage Login ────────────────────────────────────────────────────────────
    await step('Stage Login', async () => {
      await tenantPortal.stageLogin(baseUrl, userName, password);
    }, { critical: true, timeout: 60000 });

    // ── Select Building ────────────────────────────────────────────────────────
    await step('Select Building', async () => {
      await tenantPortal.selectBuilding(buildingName);
    }, { critical: true, timeout: 120000 });

    // ── Tenant Registration Form ───────────────────────────────────────────────
    await step('Tenant Registration Form', async () => {
      await tenantPortal.fillTenantRegistrationForm({ userName, password, firstName, lastName, email, phone });
    });

    // ── Select Suite & Submit Registration ─────────────────────────────────────
    await step('Select Suite & Submit Registration', async () => {
      await tenantPortal.selectSuiteAndSubmitRegistration();
    });

    // ── Verify Email via OTP ───────────────────────────────────────────────────
    await step('Verify Email via OTP', async () => {
      pageMail = await context.newPage();
      mailcatcher = new TenantMailcatcherPage(pageMail);
      const otpText = await mailcatcher.readVerificationOtp(email, mailcatcherUrl);
      await tenantPortal.submitOtp(otpText);
      // The mail-poll loop alone (up to 10 attempts x reload+waits) can approach the
      // 45s default on a slow mail server — bumped for headroom.
    }, { timeout: 90000 });

    // ── Fill Pre-Application Form ──────────────────────────────────────────────
    await step('Fill Pre-Application Form', async () => {
      await tenantPortal.fillPreApplicationForm();
      // Several chained fallback attempts (date picker, occupant fields, submit/ok/
      // agree buttons), each with its own 5-8s explicit wait — bumped for headroom.
    }, { timeout: 90000 });

    // ── Admin Login to Building Portal ─────────────────────────────────────────
    await step('Admin Login to Building Portal', async () => {
      context1 = await browser.newContext();
      page1    = await context1.newPage();
      applicantsPage = new ApplicantsPage(page1);
      await new AdminLoginPage(page1).loginWithRetry(baseUrl, userName, password, buildingEmail, buildingPassword);
    }, { critical: true });

    // ── View & Approve Applicant ───────────────────────────────────────────────
    await step('View & Approve Applicant', async () => {
      await applicantsPage.viewAndApproveApplicant(email);
      // Several sequential actions here (row lookup, approve/select dropdowns, this
      // fill+click) can each legitimately take up to the 30s global actionTimeout —
      // bumped past the 45s default so the step's own timeout can't fire mid-action
      // and mask a real per-action timeout with a generic "Test ended".
    }, { timeout: 90000 });

    // ── Schedule Viewing Appointment ───────────────────────────────────────────
    await step('Schedule Viewing Appointment', async () => {
      await applicantsPage.scheduleViewingAppointment();
    }, { timeout: 90000 });

    // ── Send Rental Application ────────────────────────────────────────────────
    await step('Send Rental Application', async () => {
      await applicantsPage.sendRentalApplication();
      await context1.close();
      await page.waitForTimeout(500);
    }, { timeout: 90000 });

    // ── Check Rental Application Email ─────────────────────────────────────────
    await step('Check Rental Application Email', async () => {
      await mailcatcher.openFreshRentalApplicationEmail(email);
      // Mail-poll loop alone (up to 15 attempts x reload+waits) can approach or
      // exceed the 45s default on a slow mail server — bumped for headroom.
    }, { timeout: 120000 });

    // ── Open & Agree Rental Application ───────────────────────────────────────
    await step('Open & Agree Rental Application', async () => {
      const found = await mailcatcher.findRentalApplicationLink();

      if (found.type === 'link') {
        const [newPage] = await Promise.all([
          context.waitForEvent('page', { timeout: 30000 }),
          found.el.click(),
        ]);
        rentalPage = newPage;
      } else {
        const [newPage2] = await Promise.all([
          context.waitForEvent('page', { timeout: 30000 }),
          pageMail.evaluate(url => window.open(url, '_blank'), found.value),
        ]);
        rentalPage = newPage2;
      }
      await rentalPage.waitForLoadState();
      await rentalPage.waitForTimeout(1500);

      rentalForm = new RentalApplicationFormPage(rentalPage, page);
      await rentalForm.agreeToTerms();
      // waitForEvent('page', {timeout:30000}) + the mail retry loop + agreeBtn's own
      // 15s wait can stack past the 45s default in the worst case — bumped for headroom.
    }, { timeout: 90000 });

    // ── Fill Rental Application Forms ──────────────────────────────────────────
    await step('Fill Rental Application Forms', async () => {
      await rentalForm.fillForms();
    }, { timeout: 120000 });

    // ── Admin2 Login & Rental Approval ─────────────────────────────────────────
    await step('Admin2 Login & Rental Approval', async () => {
      try {
        contextAdmin2 = await browser.newContext();
        pageAdmin2    = await contextAdmin2.newPage();
      } catch (e) {
        throw new Error(`Failed to create admin2 context: ${e.message}`);
      }
      rentalApproval = new RentalApprovalPage(pageAdmin2);
      await rentalApproval.approveLatestReceivedApplication(baseUrl, userName, password, buildingEmail, buildingPassword);
    }, { timeout: 120000 }); // must exceed the ~1-min "Received" status poll above

    // ── Sign & Submit Lease Agreement ──────────────────────────────────────────
    await step('Sign & Submit Lease Agreement', async () => {
      await rentalApproval.signAndSubmitLease();
      await contextAdmin2.close();
      await page.waitForTimeout(500);
      // Several named waits already sum close to the default 45s in the worst case
      // (loader hidden: up to 30s, plus the "Upcoming possessions" wait: 15s) before
      // even counting the date-picker/signature sub-flows — bumped for headroom.
    }, { timeout: 90000 });

    // ── Check Rental Approval Email ────────────────────────────────────────────
    await step('Check Rental Approval Email', async () => {
      await mailcatcher.openApprovedEmail();
    });

    // ── Book Elevator for Move-In ──────────────────────────────────────────────
    await step('Book Elevator for Move-In', async () => {
      const frameElement3 = await pageMail.waitForSelector('iframe');
      const frame3        = await frameElement3.contentFrame();
      await pageMail.waitForTimeout(800);

      const [elevatorPage] = await Promise.all([
        context.waitForEvent('page', { timeout: 20000 }),
        frame3.click('xpath=//a[normalize-space()="BOOK AN ELEVATOR"]'),
      ]);
      await new ElevatorBookingPage(elevatorPage).bookEarliestAvailableSlot();
      // Explicit 20s wait for the new page + up to 5 sequential slot-picking fallback
      // checks (3-5s each) can approach the 45s default — bumped for headroom.
    }, { timeout: 90000 });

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
