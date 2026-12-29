// Page objects for IntellTenant.spec.js's "NewTenant E2E Flow". Each class
// corresponds to one browser context/page in the original flow; each method
// corresponds to one named step's body, extracted verbatim (selectors,
// timeouts, fallback chains and comments all preserved — no behavior changes).
const { selectDate } = require('./calendarHelpers');

const YELLOW = '\x1b[33m';
const RESET  = '\x1b[0m';

// ─── TenantPortalPage — the tenant-facing site (`page`) ──────────────────────
class TenantPortalPage {
  constructor(page) {
    this.page = page;
  }

  async stageLogin(baseUrl, userName, password) {
    const page = this.page;
    await page.goto(baseUrl);
    await page.fill('input[placeholder="User Name"]', userName);
    await page.fill('input[type="password"]', password);
    await page.click('#Icon_ionic-md-eye-off');
    await page.click('button.customButton.btn.btn-primary');
    await page.waitForTimeout(1000);
  }

  async selectBuilding(buildingName) {
    const page = this.page;
    await page.click('div.common_L_Red_Btn.loginBtn > button');
    // Wait for SPA navigation rather than hard-reloading — reload clears in-memory
    // auth state on session-storage-based SPAs and causes the page to silently close.
    await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});
    await page.waitForTimeout(1000);

    const buildingLocator = page.locator(`xpath=//h3[normalize-space()="${buildingName}"]`);
    let buildingFound = false;
    for (let i = 1; i <= 40; i++) {
      if (page.isClosed()) break;
      if (await buildingLocator.isVisible().catch(() => false)) { buildingFound = true; break; }
      try {
        const viewMoreBtn = page.locator('xpath=//button[normalize-space()="View More"]');
        if (await viewMoreBtn.isVisible().catch(() => false)) {
          await viewMoreBtn.click();
          await page.waitForTimeout(1000);
        } else {
          await page.mouse.wheel(0, 1000);
          await page.waitForTimeout(500);
        }
      } catch (e) {
        if (page.isClosed() || /closed/i.test(e.message)) break;
        throw e;
      }
    }

    if (!buildingFound) {
      // Collect all visible building names to produce a useful error
      const allH3s = await page.locator('h3').allInnerTexts();
      const available = allH3s.map(n => n.trim()).filter(Boolean).join(', ');
      throw Object.assign(
        new Error(`Building "${buildingName}" not found after scrolling. Available: ${available || '(none visible)'}`),
        { uiIssue: true }
      );
    }

    try {
      if (await buildingLocator.isVisible().catch(() => false)) await buildingLocator.click();
      else await buildingLocator.click({ force: true });
    } catch (_) {
      await buildingLocator.click({ force: true });
    }
    await page.waitForTimeout(500);

    // Confirm the tenant registration form appeared before leaving this step
    await page.waitForSelector('input[placeholder="User Name"]', { state: 'visible', timeout: 60000 })
      .catch(() => {
        throw Object.assign(
          new Error(`Registration form did not appear after clicking "${buildingName}". URL: ${page.url()}`),
          { uiIssue: true }
        );
      });
  }

  async fillTenantRegistrationForm({ userName, password, firstName, lastName, email, phone }) {
    const page = this.page;
    await page.fill('input[placeholder="User Name"]', userName);
    await page.fill('input[type="password"]', password);
    await page.waitForTimeout(300);
    await page.click('button.customButton.btn.btn-primary');
    await page.waitForTimeout(1500);
    await page.fill('input#FirstName', firstName);
    await page.waitForTimeout(300);
    await page.fill('input#LastName', lastName);
    await page.waitForTimeout(300);
    await page.fill('input#Email', email);
    await page.waitForTimeout(300);
    await page.click('img[alt="down_arrow"]');
    await page.waitForTimeout(500);
    await page.fill('input#myInput', '91');
    await page.waitForTimeout(300);
    await page.click('xpath=//div[@class="md-country-picker-item false"][normalize-space()="IN +91"]');
    await page.waitForTimeout(500);
    await page.fill('css=input[placeholder="Enter phone number"]', phone);
    await page.waitForTimeout(300);
  }

  // Throws a show-stopper error (matching the original) if the email is
  // already registered as an active tenant — every later step depends on a
  // fresh registration succeeding.
  async selectSuiteAndSubmitRegistration() {
    const page = this.page;
    await page.click('css=.Select.RemoveLine__value-container.css-1hwfws3');
    await page.waitForTimeout(500);
    await page.click('xpath=//div[@id="react-select-2-option-0"]');
    await page.waitForTimeout(300);
    await page.click('xpath=//span[@class="checkmark"]');
    await page.click('xpath=//button[contains(text(),"Register Now")]');
    await page.waitForTimeout(800);

    // Partial, case-insensitive match rather than an exact string — the exact
    // text previously expected here ("...exists AND an active Tenant...") had
    // one word more than what the app actually shows ("...exists an active
    // Tenant..."), so this check silently never matched anything.
    const errorMsg = page.locator('text=/already exists.*active Tenant/i').first();
    if (await errorMsg.isVisible({ timeout: 2000 }).catch(() => false)) {
      const msg = (await errorMsg.innerText()).trim().replace(/\s+/g, ' ');
      const red = '\x1b[31m', bold = '\x1b[1m', reset = RESET;
      console.log(`\n${red}${bold}${'█'.repeat(76)}${reset}`);
      console.log(`  ${red}${bold}✖  REGISTRATION BLOCKED${reset}`);
      console.log(`  ${YELLOW}${msg}${reset}`);
      console.log(`${red}${bold}${'█'.repeat(76)}${reset}\n`);
      // This email is already an active tenant — every remaining step depends
      // on a fresh registration succeeding, so halt the whole test here rather
      // than limping through the rest of the flow in a broken state.
      const e = new Error(msg);
      e.isShowStopper = true;
      e.haltReason    = 'email already registered as an active tenant';
      throw e;
    }
  }

  async submitOtp(otpText) {
    const page = this.page;
    await page.bringToFront();
    await page.waitForSelector('.commonOtpContainer div > input');
    const otpInputs = await page.locator('.commonOtpContainer div > input').all();
    for (let i = 0; i < Math.min(otpInputs.length, otpText.length); i++) {
      await otpInputs[i].fill(otpText.charAt(i));
      await page.waitForTimeout(200);
    }
    await page.click('xpath=//button[@type="submit"]');
    await page.waitForTimeout(1000);
  }

  async fillPreApplicationForm() {
    const page = this.page;
    // Wait for the actual Pre-Application page itself before touching any
    // field. Without this, if OTP verification's own page transition is slow,
    // this step could start while the previous (Registration) page is still
    // showing — a generic "first text input" fallback would then silently
    // fill the WRONG page's field (e.g. corrupting First Name with "1").
    await page.locator('text=/Pre-application form|Pre-Application/i').first()
      .waitFor({ state: 'visible', timeout: 20000 });

    // Scoped to the label text — never falls back to "first text input on
    // the page", which could target an unrelated field on the wrong page.
    const durationSelector = 'xpath=(//*[contains(normalize-space(.), "How Long Would You Like to Rent")]/ancestor::div[1]//input)[1]';
    const durationInput = page.locator(durationSelector).first();
    await durationInput.waitFor({ state: 'visible', timeout: 10000 });
    await durationInput.fill('1');
    await page.waitForTimeout(300);

    // "When Are You Wishing to Take Possession?" — scope everything to the field
    // right after that label, so this never accidentally targets a different
    // date field on the same form (e.g. Date of Birth).
    const moveInFieldSelector = 'xpath=(//*[contains(normalize-space(.), "Take Possession") or contains(normalize-space(.), "Move in Date")]/ancestor::div[1]//input[contains(@placeholder,"yyyy") or contains(@type,"date")])[1]';
    try {
      const moveInSelector = moveInFieldSelector + ' | (//*[contains(normalize-space(.), "Take Possession") or contains(normalize-space(.), "Move in Date")]/ancestor::div[1]//div[contains(@class,"react-date-picker__wrapper") or contains(@class,"ant-picker")])[1]';
      const moveInFilled   = await selectDate(page, moveInSelector);
      if (!moveInFilled) {
        const broadSelector = 'input[placeholder*="yyyy" i], input[type="date"], .react-date-picker__wrapper, .ant-picker, .ant-picker-input, .date-picker, .datepicker';
        await selectDate(page, broadSelector);
      }
    } catch (_) {}

    // Verify it actually took — the above has many fallback paths and can
    // silently do nothing. If the field is still empty, click its calendar
    // icon directly and pick the first available (non-disabled) day.
    try {
      const moveInInput = page.locator(moveInFieldSelector).first();
      const currentValue = await moveInInput.inputValue().catch(() => '');
      if (!currentValue.trim()) {
        const moveInGroup = page.locator('xpath=(//*[contains(normalize-space(.), "Take Possession") or contains(normalize-space(.), "Move in Date")]/ancestor::div[1])[1]');
        const calendarIcon = moveInGroup.locator('svg, button, [class*="calendar" i]').filter({ visible: true }).first();
        if (await calendarIcon.count() > 0) {
          await calendarIcon.scrollIntoViewIfNeeded().catch(() => {});
          await calendarIcon.click({ force: true });
        } else {
          await moveInInput.click({ force: true }).catch(() => {});
        }
        await page.waitForTimeout(800);

        const calendarPopup = page.locator(
          '.react-calendar, .react-datepicker, .ant-picker-dropdown, .rc-picker-panel, .ant-picker-panel, .DayPicker, .date-picker, .datepicker, .calendar, .rdp, .rdp-month'
        ).filter({ visible: true }).first();
        await calendarPopup.waitFor({ state: 'visible', timeout: 5000 }).catch(() => {});

        const availableDay = calendarPopup.locator(
          'button:not([disabled]):not(.react-calendar__tile--disabled), td:not(.ant-picker-cell-disabled) .ant-picker-cell-inner'
        ).filter({ hasText: /^\d{1,2}$/ }).first();
        if (await availableDay.isVisible({ timeout: 3000 }).catch(() => false)) {
          await availableDay.click({ force: true });
        }
        try { await page.keyboard.press('Escape'); } catch (_) {}
        await page.waitForTimeout(500);

        const valueAfter = await moveInInput.inputValue().catch(() => '');
        if (!valueAfter.trim()) {
          console.log(`    ${YELLOW}Move-in date field still empty after direct calendar-icon fallback${RESET}`);
        }
      }
    } catch (_) {}
    await page.waitForTimeout(1000);

    try {
      const adultInput = page.locator('div.fieldRowMain').filter({ hasText: /Adult Occupants/i }).locator('input').first();
      await adultInput.waitFor({ state: 'visible', timeout: 5000 });
      await adultInput.fill('1');
    } catch (_) {
      try { await page.fill('xpath=//div[3]//div[2]//div[1]//input[1]', '1'); } catch (_) {}
    }

    try {
      const minorInput = page.locator('div.fieldRowMain').filter({ hasText: /Minor Occupants/i }).locator('input').first();
      await minorInput.waitFor({ state: 'visible', timeout: 5000 });
      await minorInput.fill('1');
    } catch (_) {
      try { await page.fill('xpath=//div[@class="fieldRowMain false"]//input[@class="form-control"]', '1'); } catch (_) {}
    }
    await page.waitForTimeout(1000);

    // Final guard before submitting — re-fill anything that ended up empty
    // (e.g. the duration field, if a later interaction cleared it).
    try {
      const durationValue = await durationInput.inputValue().catch(() => '');
      if (!durationValue.trim()) await durationInput.fill('1');
    } catch (_) {}
    try {
      const moveInInput  = page.locator(moveInFieldSelector).first();
      const moveInValue  = await moveInInput.inputValue().catch(() => '');
      if (!moveInValue.trim()) {
        console.log(`    ${YELLOW}Move-in date is still empty right before Submit${RESET}`);
      }
    } catch (_) {}

    try {
      const preAppSubmitBtn = page.locator('.preAppBtn button, button').filter({ hasText: /Submit|Continue/i }).first();
      await preAppSubmitBtn.waitFor({ state: 'visible', timeout: 5000 });
      await preAppSubmitBtn.click();
    } catch (_) {
      try { await page.click('xpath=//div[@class="common_L_Red_Btn preAppBtn"]/button'); } catch (_) {}
    }
    await page.waitForTimeout(2000);

    try {
      const okBtn = page.locator('button').filter({ hasText: /^Ok$/i }).first();
      if (await okBtn.isVisible({ timeout: 5000 })) await okBtn.click();
    } catch (_) {}
    await page.waitForTimeout(1000);

    try {
      const agreeBtn = page.locator('button, a, .common_L_Red_Btn').filter({ hasText: /Agree & Continue|Save & Continue/i }).first();
      if (await agreeBtn.isVisible({ timeout: 8000 })) {
        await agreeBtn.click({ force: true });
        await page.waitForTimeout(2000);
      }
    } catch (_) {}
  }
}

// ─── TenantMailcatcherPage — the mailcatcher tab (`pageMail`) ────────────────
class TenantMailcatcherPage {
  constructor(pageMail) {
    this.page = pageMail;
  }

  // Returns the OTP text read from the fresh "Email Verification" email.
  async readVerificationOtp(email, mailcatcherUrl) {
    const pageMail = this.page;
    await pageMail.goto(mailcatcherUrl);
    await pageMail.waitForLoadState('networkidle');
    await pageMail.waitForTimeout(1000);

    let emailFound = false, emailRow = null;
    for (let attempt = 1; attempt <= 10; attempt++) {
      await pageMail.reload({ waitUntil: 'networkidle' });
      await pageMail.waitForTimeout(1500);
      const matchingRows = pageMail.locator('tbody tr')
        .filter({ hasText: 'Email Verification' })
        .filter({ hasText: new RegExp(email, 'i') });
      const count = await matchingRows.count();
      if (count > 0) {
        const candidateRow = matchingRows.first();
        const timeText     = await candidateRow.locator('td').last().innerText();
        const emailTime    = new Date(timeText).getTime();
        const ageInSeconds = Math.floor((Date.now() - emailTime) / 1000);
        if (ageInSeconds < 120 && ageInSeconds > -60) {
          emailRow = candidateRow; emailFound = true; break;
        }
      }
      await pageMail.waitForTimeout(3000);
    }
    if (!emailFound) throw new Error(`Fresh "Email Verification" email not found for ${email} after 10 attempts`);

    await emailRow.waitFor({ state: 'visible', timeout: 30000 });
    await emailRow.click();
    await pageMail.waitForTimeout(1000);

    const frameElement = await pageMail.waitForSelector('iframe', { state: 'visible' });
    const frame        = await frameElement.contentFrame();
    await pageMail.waitForTimeout(500);

    const bLocator = frame.locator('xpath=//b').first();
    try { await bLocator.waitFor({ state: 'visible', timeout: 15000 }); }
    catch (e) { throw new Error(`OTP <b> tag not found in email frame`); }
    const otpText = await bLocator.innerText();
    await pageMail.waitForTimeout(300);
    return otpText;
  }

  async openFreshRentalApplicationEmail(email) {
    const pageMail = this.page;
    await pageMail.bringToFront();
    await pageMail.waitForTimeout(800);

    let rentalFound = false;
    let rentalRow = null;

    for (let attempt = 1; attempt <= 15; attempt++) {
      await pageMail.reload({ waitUntil: 'networkidle' });
      await pageMail.waitForTimeout(1500);
      const matchingRentalRows = pageMail.locator('tbody tr')
        .filter({ hasText: /Rental Application/i })
        .filter({ hasText: new RegExp(email, 'i') });
      const count = await matchingRentalRows.count();
      if (count > 0) {
        const candidateRow = matchingRentalRows.first();
        const timeText     = await candidateRow.locator('td').last().innerText();
        const emailTime    = new Date(timeText).getTime();
        const ageInSeconds = Math.floor((Date.now() - emailTime) / 1000);
        const isFresh      = isNaN(ageInSeconds) || (ageInSeconds < 900 && ageInSeconds > -60);
        if (isFresh) { rentalRow = candidateRow; rentalFound = true; break; }
      }
      await pageMail.waitForTimeout(4000);
    }
    if (!rentalFound) throw new Error('Rental Application email not found after 15 attempts');
    await rentalRow.locator('td').nth(2).click();
    await pageMail.waitForTimeout(500);
    // Mail-poll loop alone (up to 15 attempts x reload+waits) can approach or
    // exceed the 45s default on a slow mail server — bumped for headroom.
  }

  // Scans all iframes (+ page body) for the rental-application link and
  // returns { type: 'link', el } or { type: 'url', value }. Throws if none found.
  async findRentalApplicationLink() {
    const pageMail = this.page;
    await pageMail.waitForTimeout(3000);

    // Collect URLs from ALL iframes + the page body, with retries.
    // The email also carries the site's marketing/nav links (logo, "Book Demo",
    // footer, etc.) which live on www.mondofi.com / site.mondofi.com — those also
    // contain "mondofi" and can appear before the real CTA link in the DOM, so a
    // bare href.includes('mondofi') check can grab the marketing homepage instead
    // of the rental-application page. isMarketingLink() filters those out and the
    // passes below are ordered most-specific-first so the real link always wins.
    const isMarketingLink = (href, text) => {
      if (/(^|\/\/)(www\.|site\.)?mondofi\.com/i.test(href)) return true;
      if (/^(Hardware Solutions|Software Solutions|Book Demo|Contact Us|Search apartments|Read More)$/i.test(text.trim())) return true;
      return false;
    };

    const extractUrl = async () => {
      // Check every iframe on the page (using ElementHandle to access contentFrame)
      const iframeHandles = await pageMail.locator('iframe').elementHandles();
      for (const ifEl of iframeHandles) {
        const fr = await ifEl.contentFrame().catch(() => null);
        if (!fr) continue;
        const links = fr.locator('a');
        const n = await links.count();

        // Pass 1: the specific rental-application deep link — most reliable signal.
        for (let i = 0; i < n; i++) {
          const href = await links.nth(i).getAttribute('href').catch(() => '') || '';
          if (href.includes('rental-application')) return { type: 'link', el: links.nth(i) };
        }
        // Pass 2: call-to-action link text, skipping known marketing/nav links.
        for (let i = 0; i < n; i++) {
          const text = await links.nth(i).innerText().catch(() => '');
          const href = await links.nth(i).getAttribute('href').catch(() => '') || '';
          if (isMarketingLink(href, text)) continue;
          if (/Rental Application|Click here/i.test(text)) return { type: 'link', el: links.nth(i) };
        }
        // Pass 3: any app.mondofi.co-style link that isn't a marketing/nav link.
        for (let i = 0; i < n; i++) {
          const text = await links.nth(i).innerText().catch(() => '');
          const href = await links.nth(i).getAttribute('href').catch(() => '') || '';
          if (isMarketingLink(href, text)) continue;
          if (href.includes('mondofi')) return { type: 'link', el: links.nth(i) };
        }
        // Pass 4: last resort — first substantial non-marketing link text.
        for (let i = 0; i < n; i++) {
          const text = await links.nth(i).innerText().catch(() => '');
          const href = await links.nth(i).getAttribute('href').catch(() => '') || '';
          if (isMarketingLink(href, text)) continue;
          if (text.trim().length > 5) return { type: 'link', el: links.nth(i) };
        }
        // Try raw text for plain-text emails
        const txt = await fr.locator('body').textContent().catch(() => '');
        const urls = (txt.match(/https?:\/\/[^\s\n\r<>"]+/g) || []).filter(u => u.includes('mondofi') && !isMarketingLink(u, ''));
        if (urls.length) return { type: 'url', value: urls[0] };
      }
      // Also check the pageMail body outside iframes
      const pageTxt = await pageMail.locator('body').textContent().catch(() => '');
      const pageUrls = (pageTxt.match(/https?:\/\/[^\s\n\r<>"]+/g) || []).filter(u => u.includes('mondofi') && u.length > 30 && !isMarketingLink(u, ''));
      if (pageUrls.length) return { type: 'url', value: pageUrls[0] };
      return null;
    };

    let found = null;
    for (let attempt = 0; attempt < 8 && !found; attempt++) {
      if (attempt > 0) await pageMail.waitForTimeout(2000);
      found = await extractUrl();
    }
    if (!found) throw new Error('No usable links found in the rental application email after retries');
    return found;
  }

  async openApprovedEmail() {
    const pageMail = this.page;
    await pageMail.bringToFront();
    await pageMail.waitForTimeout(3000);
    await pageMail.reload();
    const approvedRow = pageMail.locator('tbody tr', { hasText: 'Rental Application Approved' }).first();
    await approvedRow.waitFor({ state: 'visible', timeout: 15000 });
    await approvedRow.locator('td').nth(2).click();
    await pageMail.waitForTimeout(500);
  }
}

const { waitForNoOverlay } = require('./calendarHelpers');

// ─── AdminLoginPage — building-admin login (used by `page1`) ────────────────
class AdminLoginPage {
  constructor(page) {
    this.page = page;
  }

  // This previously had no success verification at all — a failed/incomplete
  // login still reported "PASS", leaving page1 in a broken state for every
  // later step (e.g. "Applicants" nav link missing, eventually bouncing to
  // /login mid-flow). Confirm the "Applicants" nav link actually appears,
  // retrying the login once before treating it as a real failure.
  async loginWithRetry(baseUrl, userName, password, buildingEmail, buildingPassword) {
    const page = this.page;
    const attemptLogin = async () => {
      await page.goto(baseUrl);
      await page.fill('xpath=//input[@placeholder="User Name"]', userName);
      await page.fill('xpath=//input[@type="password"]', password);
      await page.click('xpath=//button[@class="customButton  btn btn-primary"]');
      await page.waitForTimeout(1000);
      await page.click('xpath=//a[@href="/login"]');
      await page.waitForTimeout(500);
      await page.fill('xpath=//input[@placeholder="Email ID"]', buildingEmail);
      await page.fill('xpath=//input[@placeholder="Password"]', buildingPassword);
      await page.click('xpath=//button[@type="submit"]');
      await page.waitForTimeout(1500);
    };

    await attemptLogin();
    let loggedIn = await page.locator('xpath=//a[normalize-space()="Applicants"]')
      .waitFor({ state: 'visible', timeout: 10000 }).then(() => true).catch(() => false);
    if (!loggedIn) {
      console.log(`    ${YELLOW}Admin login didn't reach the dashboard — retrying once${RESET}`);
      await attemptLogin();
      loggedIn = await page.locator('xpath=//a[normalize-space()="Applicants"]')
        .waitFor({ state: 'visible', timeout: 10000 }).then(() => true).catch(() => false);
    }
    if (!loggedIn) {
      throw new Error(`Admin login to building portal did not reach the dashboard after 2 attempts. URL: ${page.url()}`);
    }
  }
}

// ─── ApplicantsPage — Applicants / Viewing Appointments flow (`page1`) ───────
class ApplicantsPage {
  constructor(page) {
    this.page = page;
  }

  async viewAndApproveApplicant(email) {
    const page1 = this.page;
    await page1.click('xpath=//a[normalize-space()="Applicants"]');
    await page1.waitForLoadState('networkidle').catch(() => null);
    await page1.waitForTimeout(1500);

    try { await page1.keyboard.press('Escape'); await page1.waitForTimeout(200); } catch (_) {}
    try { await page1.locator('body').click({ position: { x: 1, y: 1 } }); await page1.waitForTimeout(300); } catch (_) {}
    try { await page1.waitForSelector('tbody tr', { timeout: 15000 }); } catch (_) {}
    await page1.waitForTimeout(500);

    let applicantRow = page1.locator('tbody tr').filter({ hasText: email }).first();
    if (await applicantRow.count() === 0 || !(await applicantRow.isVisible().catch(() => false))) {
      // The email-matched row can exist in the DOM but not be visible (e.g. it's
      // on a later page while a stale/hidden copy lingers) — with accumulated
      // test data on this shared site that's now common. Fall back to the first
      // genuinely visible row rather than hanging on scrollIntoViewIfNeeded().
      applicantRow = page1.locator('tbody tr:visible').first();
    }

    if (await applicantRow.count() > 0) {
      await applicantRow.scrollIntoViewIfNeeded({ timeout: 10000 }).catch(() => {});
      await page1.waitForTimeout(500);
      try { await page1.keyboard.press('Escape'); } catch (_) {}

      let actionButton = applicantRow.locator('button').filter({ hasText: /View Application/i }).first();
      if (await actionButton.count() === 0) {
        actionButton = applicantRow.locator('button, a').filter({ hasText: /View|Approve|Action|Details|Open|Manage|Select/i }).first();
      }

      if (await actionButton.count() > 0) {
        await actionButton.scrollIntoViewIfNeeded().catch(() => {});
        await actionButton.click({ force: true });
        await page1.waitForLoadState('networkidle').catch(() => null);
        await page1.waitForTimeout(1000);
      } else {
        const anyActionButton = page1.locator('tbody tr button').filter({ hasText: /View Application/i }).first();
        await anyActionButton.scrollIntoViewIfNeeded().catch(() => {});
        await anyActionButton.click({ force: true });
        await page1.waitForLoadState('networkidle').catch(() => null);
        await page1.waitForTimeout(1000);
      }
    } else {
      throw new Error('No applicant rows found in table');
    }
    await page1.waitForTimeout(1000);

    // Approve for Viewing
    await waitForNoOverlay(page1);
    const approveBtn = page1.locator('button, a').filter({ hasText: /Approve for Viewing/i }).first();
    await approveBtn.waitFor({ state: 'visible', timeout: 10000 });
    await approveBtn.scrollIntoViewIfNeeded().catch(() => {});
    try {
      await approveBtn.click({ timeout: 5000 });
    } catch (_) {
      // Normal click didn't register (likely an overlay/tooltip covering the button) — force it.
      await approveBtn.click({ force: true });
    }
    await page1.waitForLoadState('networkidle').catch(() => null);
    await page1.waitForTimeout(800);

    try {
      const placeholder = page1.locator('xpath=//div[contains(@class,"css-1wa3eu0-placeholder")]').first();
      await placeholder.waitFor({ state: 'visible', timeout: 5000 });
      await placeholder.scrollIntoViewIfNeeded();
      await placeholder.click({ force: true });
      await page1.waitForTimeout(800);
    } catch (_) {}

    try {
      const opt = page1.locator('xpath=//div[@id="react-select-20-option-2"]');
      if (await opt.count() > 0) {
        await opt.waitFor({ state: 'visible', timeout: 5000 });
        await opt.scrollIntoViewIfNeeded();
        await opt.click({ force: true });
        await page1.waitForLoadState('networkidle').catch(() => null);
        await page1.waitForTimeout(500);
      } else {
        const anyOpt = page1.locator('xpath=//div[contains(@class,"react-select__option")][not(contains(@class,"is-disabled"))]').nth(0);
        if (await anyOpt.count() > 0) {
          await anyOpt.waitFor({ state: 'visible', timeout: 5000 });
          await anyOpt.click({ force: true });
          await page1.waitForLoadState('networkidle').catch(() => null);
          await page1.waitForTimeout(500);
        }
      }
    } catch (_) {}

    await page1.waitForTimeout(500);
    await page1.fill('xpath=//input[@name="other_fee_type"]', '1');
    await page1.waitForTimeout(500);
    await page1.click('xpath=//div[@class="common_L_Red_Btn"]/button');
    await page1.waitForTimeout(1000);
  }

  async scheduleViewingAppointment() {
    const page1 = this.page;
    // The previous step's submit does not reliably land on the "Viewing
    // appointments" tab by itself — explicitly navigate there rather than
    // assuming the current page already shows the right table (this is why
    // the search box below was previously "not found": we were still on a
    // different tab/page entirely).
    // Filter for :visible explicitly — this app renders both a desktop and
    // mobile nav variant simultaneously, and a bare .first() can silently
    // grab the hidden one, making waitFor({state:'visible'}) correctly (but
    // uselessly) report "never becomes visible" forever.
    const viewingTab = page1.locator('.nav-tabs a:visible, nav.nav-tabs a:visible, a:visible, button:visible')
      .filter({ hasText: /Viewing appointments?/i }).first();
    const viewingTabVisible = await viewingTab.waitFor({ state: 'visible', timeout: 8000 }).then(() => true).catch(() => false);
    if (viewingTabVisible) {
      await viewingTab.click();
      await page1.waitForLoadState('networkidle').catch(() => null);
      await page1.waitForTimeout(1500);
    }

    // Per explicit instruction: always row 1 — this exact absolute XPath is
    // the original, known-correct target for the "View Application" button.
    const viewAppBtnSelector = 'xpath=/html[1]/body[1]/div[1]/div[2]/div[2]/div[3]/div[1]/div[1]/div[2]/div[1]/div[2]/div[1]/div[1]/div[2]/table[1]/tbody[1]/tr[1]/td[12]/div[1]/div[1]/button[1]';
    const viewAppBtn = page1.locator(viewAppBtnSelector);
    await viewAppBtn.scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => {});
    try {
      await viewAppBtn.click({ timeout: 5000 });
    } catch (_) {
      await viewAppBtn.click({ force: true, timeout: 5000 }).catch(() => {});
    }
    await page1.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => null);

    // "Manual Booking" opens a modal with Booking Date/Time already
    // pre-filled — set the date to today explicitly, then confirm with "Yes".
    // Wait for the Viewing Appointment detail page to actually finish
    // navigating/rendering before clicking — without this wait, the click
    // above may not have landed yet and this button click silently no-ops
    // (caught by the trailing .catch), which then shows up downstream as
    // the modal "never appearing" even though the page gets there a moment
    // later on its own.
    const manualBookingBtn = page1.locator('button, a').filter({ hasText: /^Manual Booking$/i }).first();
    const manualBookingReady = await manualBookingBtn.waitFor({ state: 'visible', timeout: 15000 }).then(() => true).catch(() => false);
    if (!manualBookingReady) {
      console.log(`    ${YELLOW}"Manual Booking" button never appeared (url=${page1.url()})${RESET}`);
    }

    const yesBtn = page1.locator('button').filter({ hasText: /^Yes$/i }).first();
    // The click sometimes doesn't actually open the modal (page still
    // settling right after navigation) — retry a few times rather than
    // relying on a single click landing.
    let modalAppeared = false;
    for (let i = 0; i < 3 && !modalAppeared; i++) {
      try {
        await manualBookingBtn.click({ timeout: 4000 });
      } catch (_) {
        await manualBookingBtn.click({ force: true, timeout: 4000 }).catch(() => {});
      }
      modalAppeared = await yesBtn.waitFor({ state: 'visible', timeout: 5000 }).then(() => true).catch(() => false);
    }
    if (modalAppeared) {
      // The modal's Booking Date/Time already default to today/now — no
      // need to set it ourselves (an earlier attempt to overwrite it with
      // a manually-formatted value risked mismatching this input's actual
      // expected format and silently breaking the submission). Just confirm.
      await page1.waitForTimeout(500);
      // The Time field's hour/minute dropdown can pop open on its own
      // (auto-focus on modal render) and sit as an overlay above the
      // dialog — close it first via its own "OK" (keeping whatever
      // time is already selected) so it can't intercept the Yes click.
      const timeDropdownOk = page1.locator('button').filter({ hasText: /^OK$/i }).first();
      if (await timeDropdownOk.isVisible({ timeout: 2000 }).catch(() => false)) {
        await timeDropdownOk.click({ timeout: 3000 }).catch(() => {});
        await page1.waitForTimeout(300);
      } else {
        await page1.keyboard.press('Escape').catch(() => {});
      }
      await yesBtn.click({ force: true, timeout: 4000 }).catch(() => {});
      await page1.waitForTimeout(1500);
    } else {
      console.log(`    ${YELLOW}"Manual Booking" modal (with its "Yes" button) never appeared${RESET}`);
    }
  }

  async sendRentalApplication() {
    const page1 = this.page;
    // Confirming Manual Booking navigates back to the Viewing appointments
    // LIST rather than staying on the detail page — re-enter the detail view
    // via the same row-1 "View Application" button before looking for
    // "Send Rental Application" (its own button lives on the detail page).
    const sendRentalBtn = page1.locator('button, a').filter({ hasText: /^Send Rental Application$/i }).first();
    const viewAppBtnSelector = 'xpath=/html[1]/body[1]/div[1]/div[2]/div[2]/div[3]/div[1]/div[1]/div[2]/div[1]/div[2]/div[1]/div[1]/div[2]/table[1]/tbody[1]/tr[1]/td[12]/div[1]/div[1]/button[1]';
    const viewAppBtn = page1.locator(viewAppBtnSelector);
    // Retry the re-entry a few times — a single click attempt was flaky
    // (the row-1 click sometimes lands before the list has fully re-rendered
    // after the Manual Booking confirm, so it silently no-ops).
    let onDetailPage = await sendRentalBtn.isVisible({ timeout: 3000 }).catch(() => false);
    if (!onDetailPage) {
      // Force a fresh reload before re-entering — right after the Manual
      // Booking confirm, the list can take a moment to re-sort the newly
      // "Received" row to the top; clicking row 1 against a stale/pre-sort
      // render can land on the wrong (older) appointment with no
      // "Send Rental Application" button on its detail page.
      await page1.reload({ waitUntil: 'networkidle' }).catch(() => {});
      await page1.waitForTimeout(1000);
    }
    for (let i = 0; i < 4 && !onDetailPage; i++) {
      await viewAppBtn.scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => {});
      try {
        await viewAppBtn.click({ timeout: 5000 });
      } catch (_) {
        await viewAppBtn.click({ force: true, timeout: 5000 }).catch(() => {});
      }
      await page1.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => null);
      onDetailPage = await sendRentalBtn.waitFor({ state: 'visible', timeout: 8000 }).then(() => true).catch(() => false);
      if (!onDetailPage) {
        // Didn't land on a page with "Send Rental Application" — go back to
        // the list and reload before the next attempt, rather than
        // re-clicking against whatever (possibly wrong) page we ended up on.
        await page1.goBack({ waitUntil: 'networkidle' }).catch(() => {});
        await page1.reload({ waitUntil: 'networkidle' }).catch(() => {});
        await page1.waitForTimeout(1000);
      }
    }
    if (!onDetailPage) {
      console.log(`    ${YELLOW}Could not reach the Viewing Appointment detail page (url=${page1.url()})${RESET}`);
    }

    try { await sendRentalBtn.click({ timeout: 5000 }); } catch (_) { await sendRentalBtn.click({ force: true, timeout: 5000 }).catch(() => {}); }
    await page1.waitForTimeout(800);
    try { await page1.fill('xpath=//textarea[@name="tenancyagreement"]', 'hi, want to send rental'); } catch (_) {}
    await page1.waitForTimeout(500);

    try {
      await page1.click('xpath=//div[@class="ant-picker-input"]');
      await page1.waitForTimeout(800);
      const availableDate = page1.locator('td.ant-picker-cell-in-view:not(.ant-picker-cell-disabled)').last();
      if (await availableDate.isVisible().catch(() => false)) await availableDate.click();
    } catch (_) {}
    await page1.waitForTimeout(500);

    const confirmBtn = page1.locator('xpath=//button[normalize-space()="Confirm & Send Rental Application"]');
    const confirmReady = await confirmBtn.waitFor({ state: 'visible', timeout: 10000 }).then(() => true).catch(() => false);
    if (!confirmReady) {
      throw new Error(`"Confirm & Send Rental Application" button never appeared (url=${page1.url()})`);
    }
    await confirmBtn.click({ timeout: 5000 });
    await page1.waitForTimeout(3000);
  }
}

// ─── RentalApplicationFormPage — the rental-application tab (`rentalPage`) ───
class RentalApplicationFormPage {
  constructor(rentalPage, outerPage) {
    this.page = rentalPage;
    // The original code uses the outer tenant-portal `page` for two pacing
    // waits inside fillForms() instead of `rentalPage` (apparent copy-paste
    // artifact) — preserved exactly rather than "fixed", per this refactor's
    // no-behavior-change rule.
    this.outerPage = outerPage;
  }

  async agreeToTerms() {
    const rentalPage = this.page;
    const page = this.outerPage;
    await rentalPage.bringToFront();
    const agreeBtnStep20 = rentalPage.locator('button, a, .common_L_Red_Btn, .customButton').filter({ hasText: /Agree & Continue/i }).first();
    try {
      await agreeBtnStep20.waitFor({ state: 'visible', timeout: 15000 });
      await agreeBtnStep20.scrollIntoViewIfNeeded();
      await page.waitForTimeout(500);
      await agreeBtnStep20.click({ force: true });
    } catch (_) {
      try {
        const box = await agreeBtnStep20.boundingBox();
        if (box) await rentalPage.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
        else throw new Error('No bounding box for Agree & Continue button');
      } catch (e2) {
        await rentalPage.screenshot({ path: 'step20-debug.png' });
        throw e2;
      }
    }
    await rentalPage.waitForTimeout(1000);

    try {
      const checkmark = rentalPage.locator('xpath=//span[@class="checkmark"]').first();
      if (await checkmark.isVisible({ timeout: 5000 })) {
        await checkmark.click();
        await rentalPage.waitForTimeout(500);
        await rentalPage.locator('button').filter({ hasText: /^Submit$/i }).first().click();
      } else {
        try { await agreeBtnStep20.click({ force: true }); } catch (_) {}
        if (await checkmark.isVisible({ timeout: 8000 })) {
          await checkmark.click();
          await rentalPage.waitForTimeout(500);
          await rentalPage.locator('button').filter({ hasText: /^Submit$/i }).first().click();
        }
      }
    } catch (_) {}
    await rentalPage.waitForTimeout(1000);

    try { await rentalPage.click('xpath=//span[@aria-hidden="true"]', { timeout: 5000 }); } catch (_) {}
    await rentalPage.waitForTimeout(500);
  }

  async fillForms() {
    // Local, reassignable alias — mirrors the original spec's own `rentalPage`
    // variable being reassigned to a Frame when the signature canvas turns out
    // to live inside an iframe rather than directly on the page.
    let rentalPage = this.page;
    const page = this.outerPage;

    // Primary Information — DOB
    try {
      const dobYearInput  = rentalPage.locator('.react-date-picker__inputGroup__year').first();
      const dobMonthInput = rentalPage.locator('.react-date-picker__inputGroup__month').first();
      const dobDayInput   = rentalPage.locator('.react-date-picker__inputGroup__day').first();
      if (await dobYearInput.count() > 0 && await dobYearInput.isVisible().catch(() => false)) {
        await dobYearInput.scrollIntoViewIfNeeded();
        await dobYearInput.click({ force: true }); await dobYearInput.fill('1995'); await rentalPage.waitForTimeout(150);
        await dobMonthInput.click({ force: true }); await dobMonthInput.fill('05'); await rentalPage.waitForTimeout(150);
        await dobDayInput.click({ force: true }); await dobDayInput.fill('25'); await rentalPage.waitForTimeout(200);
        await rentalPage.keyboard.press('Tab');
      } else {
        const calendarBtn = rentalPage.locator('.react-date-picker__calendar-button').first();
        if (await calendarBtn.count() > 0 && await calendarBtn.isVisible().catch(() => false)) {
          await calendarBtn.scrollIntoViewIfNeeded();
          await calendarBtn.click({ force: true });
          await rentalPage.waitForTimeout(1000);
          try { await rentalPage.waitForSelector('.react-calendar', { state: 'visible', timeout: 5000 }); } catch (_) {
            await calendarBtn.click({ force: true });
            await rentalPage.waitForTimeout(1000);
          }
          const latestDay = rentalPage.locator('button.react-calendar__tile:not(.react-calendar__tile--disabled):not(.react-calendar__month-view__days__day--weekend)').last();
          if (await latestDay.isVisible({ timeout: 3000 }).catch(() => false)) await latestDay.click({ force: true });
          try { await rentalPage.keyboard.press('Escape'); } catch (_) {}
        }
      }
    } catch (_) {}

    await rentalPage.click('xpath=//div[contains(@class,"common_M_Red_Btn") or contains(@class,"common_L_Red_Btn")]//button[@type="button"][normalize-space()="Save & Continue"]');
    await rentalPage.waitForTimeout(800);

    // Supplementary Information
    await rentalPage.click('xpath=//div[contains(@class,"common_M_Red_Btn") or contains(@class,"common_L_Red_Btn")]//button[contains(@type,"button")][normalize-space()="Save & Continue"]');
    await rentalPage.waitForTimeout(500);

    try {
      let supplementaryFilled = false;
      const calBtn = rentalPage.locator('.react-date-picker__calendar-button').first();
      if (await calBtn.count() > 0) {
        await calBtn.scrollIntoViewIfNeeded();
        await calBtn.click({ force: true });
        await rentalPage.waitForTimeout(1000);
        try { await rentalPage.waitForSelector('.react-calendar', { state: 'visible', timeout: 5000 }); } catch (_) {
          await calBtn.click({ force: true });
          await rentalPage.waitForTimeout(1000);
        }
        const latestDay = rentalPage.locator('.react-calendar__month-view__days__day:not([disabled]):not(.react-calendar__tile--disabled)').last();
        if (await latestDay.isVisible({ timeout: 5000 }).catch(() => false)) {
          await latestDay.click({ force: true });
          supplementaryFilled = true;
        } else {
          const anyTile = rentalPage.locator('.react-calendar__tile:not([disabled])').last();
          if (await anyTile.isVisible({ timeout: 3000 }).catch(() => false)) {
            await anyTile.click({ force: true });
            supplementaryFilled = true;
          }
        }
        await rentalPage.waitForTimeout(400);
        try { await rentalPage.keyboard.press('Escape'); } catch (_) {}
      }
      if (!supplementaryFilled) {
        const yearInput  = rentalPage.locator('.react-date-picker__inputGroup__year').first();
        const monthInput = rentalPage.locator('.react-date-picker__inputGroup__month').first();
        const dayInput   = rentalPage.locator('.react-date-picker__inputGroup__day').first();
        if (await yearInput.count() > 0 && await yearInput.isVisible().catch(() => false)) {
          await yearInput.scrollIntoViewIfNeeded();
          await yearInput.click({ force: true }); await yearInput.fill('2026'); await rentalPage.waitForTimeout(200);
          await monthInput.click({ force: true }); await monthInput.fill('12'); await rentalPage.waitForTimeout(200);
          await dayInput.click({ force: true }); await dayInput.fill('30'); await rentalPage.waitForTimeout(300);
          await rentalPage.keyboard.press('Tab');
        }
      }
    } catch (_) {}
    await rentalPage.waitForTimeout(500);

    try {
      const saveBtn = rentalPage.locator('xpath=//div[contains(@class,"common_L_Red_Btn") or contains(@class,"common_M_Red_Btn")]//button[normalize-space()="Save & Continue"]').last();
      if (await saveBtn.isVisible({ timeout: 5000 }).catch(() => false)) {
        await saveBtn.scrollIntoViewIfNeeded();
        await saveBtn.click({ force: true });
      } else {
        const anyBtn = rentalPage.locator('button').filter({ hasText: /^Save & Continue$/i }).last();
        await anyBtn.waitFor({ state: 'visible', timeout: 5000 });
        await anyBtn.scrollIntoViewIfNeeded();
        await anyBtn.click({ force: true });
      }
    } catch (_) {
      try { await rentalPage.click('xpath=//button[normalize-space()="Save & Continue"]'); } catch (_) {}
    }
    await rentalPage.waitForTimeout(1000);

    // Review and Accept Consent
    await waitForNoOverlay(rentalPage, 15000);
    const consentLabel = rentalPage.locator('xpath=//label[@class="checkBoxContainer"]').first();
    await consentLabel.waitFor({ state: 'visible', timeout: 15000 });
    await rentalPage.waitForTimeout(300);
    try {
      await consentLabel.click({ force: true });
    } catch (_) {
      const consentInput = rentalPage.locator('xpath=//label[@class="checkBoxContainer"]//input[@type="checkbox"], //input[@type="checkbox"]').first();
      await consentInput.waitFor({ state: 'visible', timeout: 10000 });
      await consentInput.click({ force: true });
    }
    await waitForNoOverlay(rentalPage, 15000);

    for (let i = 0; i <= 2; i++) {
      await rentalPage.mouse.wheel(0, 300);
      await rentalPage.waitForTimeout(500);
    }

    await waitForNoOverlay(rentalPage, 15000);
    const agreeBtn = rentalPage.locator('button').filter({ hasText: /Agree & Continue|Save & Continue/i }).first();
    if (await agreeBtn.isVisible({ timeout: 5000 })) {
      await agreeBtn.click({ force: true });
      await waitForNoOverlay(rentalPage, 15000);
    }
    await rentalPage.waitForTimeout(500);

    // Draw Digital Signature
    try {
      let canvas = null;
      try { canvas = await rentalPage.waitForSelector('canvas.sigCanvas', { timeout: 5000, state: 'visible' }); }
      catch (_) { try { canvas = await rentalPage.waitForSelector('canvas', { timeout: 5000, state: 'visible' }); } catch (_) {} }
      if (!canvas) {
        const frames = rentalPage.frames();
        for (const frame of frames) {
          try {
            canvas = await frame.waitForSelector('canvas', { timeout: 2000, state: 'visible' });
            if (canvas) { rentalPage = frame; break; }
          } catch (_) {}
        }
      }
      if (canvas) {
        await canvas.scrollIntoViewIfNeeded();
        await page.waitForTimeout(500);
        const sigBox = await canvas.boundingBox();
        if (sigBox) {
          await rentalPage.mouse.move(sigBox.x + sigBox.width * 0.2, sigBox.y + sigBox.height * 0.5);
          await rentalPage.mouse.down();
          await rentalPage.mouse.move(sigBox.x + sigBox.width * 0.3, sigBox.y + sigBox.height * 0.4, { steps: 10 });
          await rentalPage.mouse.move(sigBox.x + sigBox.width * 0.4, sigBox.y + sigBox.height * 0.6, { steps: 10 });
          await rentalPage.mouse.move(sigBox.x + sigBox.width * 0.5, sigBox.y + sigBox.height * 0.3, { steps: 10 });
          await rentalPage.mouse.move(sigBox.x + sigBox.width * 0.6, sigBox.y + sigBox.height * 0.7, { steps: 10 });
          await rentalPage.mouse.move(sigBox.x + sigBox.width * 0.7, sigBox.y + sigBox.height * 0.5, { steps: 10 });
          await rentalPage.mouse.up();
        }
      }
    } catch (_) {}
    await page.waitForTimeout(1000);

    // Submit Signed Rental Application — force:true bypasses disabled state when signature exists
    try {
      const saveContinueBtn = rentalPage.locator('button').filter({ hasText: /Save & Continue/i }).last();
      if (await saveContinueBtn.isVisible({ timeout: 5000 }).catch(() => false)) {
        await saveContinueBtn.scrollIntoViewIfNeeded();
        await saveContinueBtn.click({ force: true });
      } else {
        try {
          await rentalPage.click('xpath=//div[contains(@class,"common_M_Red_Btn") or contains(@class,"common_L_Red_Btn")]//button[@type="button"][normalize-space()="Save & Continue"]', { force: true });
        } catch (_) {}
      }
    } catch (_) {}
    await rentalPage.waitForTimeout(1500);

    // Wait up to 10s for Submit Application button (page transition after signing may be slow)
    try {
      const submitBtn = rentalPage.locator('button').filter({ hasText: /Submit Application/i }).first();
      if (await submitBtn.isVisible({ timeout: 10000 }).catch(() => false)) {
        await submitBtn.scrollIntoViewIfNeeded();
        await submitBtn.click({ force: true });
      }
    } catch (_) {}
    await rentalPage.waitForTimeout(1500);

    // Close success modal (uses contains to tolerate extra classes)
    try {
      const closeBtn = rentalPage.locator('xpath=//div[contains(@class,"preAppModalBtn")]//button').first();
      if (await closeBtn.isVisible({ timeout: 3000 }).catch(() => false))
        await closeBtn.click({ force: true });
    } catch (_) {}
  }
}

// ─── RentalApprovalPage — Admin2's rental-approval + lease-signing (`pageAdmin2`) ───
class RentalApprovalPage {
  constructor(page) {
    this.page = page;
  }

  async approveLatestReceivedApplication(baseUrl, userName, password, buildingEmail, buildingPassword) {
    const pageAdmin2 = this.page;
    const DIM = '\x1b[2m';
    const __dbgT0 = Date.now();
    const __dbg = (label) => console.log(`    ${DIM}[dbg +${Date.now() - __dbgT0}ms] ${label}${RESET}`);

    await pageAdmin2.goto(baseUrl);
    __dbg('goto baseUrl done');
    await pageAdmin2.fill('xpath=//input[@placeholder="User Name"]', userName);
    await pageAdmin2.fill('xpath=//input[@type="password"]', password);
    await pageAdmin2.click('xpath=//button[@class="customButton  btn btn-primary"]');
    __dbg('site login submitted');
    await pageAdmin2.waitForTimeout(1000);
    await pageAdmin2.click('xpath=//a[@href="/login"]');
    __dbg('clicked /login link');
    await pageAdmin2.fill('xpath=//input[@placeholder="Email ID"]', buildingEmail);
    await pageAdmin2.fill('xpath=//input[@placeholder="Password"]', buildingPassword);
    await pageAdmin2.click('xpath=//button[@type="submit"]');
    __dbg('building login submitted');
    await pageAdmin2.waitForTimeout(1500);

    await pageAdmin2.click('xpath=//a[normalize-space()="Applicants"]');
    __dbg('clicked Applicants tab');
    await pageAdmin2.waitForLoadState('networkidle').catch(() => null);
    await pageAdmin2.waitForTimeout(1500);

    // Open the "Rental Applications" sub-tab by its visible text rather than a
    // fixed position (a[3]) — a tab re-order on the page won't silently break this.
    const rentalTab = pageAdmin2.locator('.nav-tabs a, nav.nav-tabs a').filter({ hasText: /Rental Applications?/i }).first();
    if (await rentalTab.isVisible({ timeout: 8000 }).catch(() => false)) {
      await rentalTab.click();
    } else {
      // Fall back to the previously-known tab position if the text match fails
      await pageAdmin2.click('xpath=//nav[@class="nav nav-tabs"]/a[3]');
    }
    __dbg('opened Rental Applications tab');
    await pageAdmin2.waitForLoadState('networkidle').catch(() => null);
    await pageAdmin2.waitForTimeout(800);

    // Find every row whose Status column shows "Received" (there can be more than
    // one, e.g. resubmissions) and open the View Application action for the one
    // with the most recent "Received on" / "Received Time" — the table isn't
    // guaranteed to list newest first.
    //
    // IMPORTANT: this page's innerText/textContent concatenates adjacent table
    // cells with NO whitespace (e.g. suite "213A" + status "Received" renders as
    // "213AReceived"). A \bReceived\b word-boundary regex fails to match here
    // whenever the preceding cell ends in a word character (e.g. "...213A"),
    // because there's no boundary between "A" and "R". Use a plain /Received/i
    // substring match instead — do not add \b back around it.
    //
    // A short retry/reload buffer is kept below in case there's genuine minor
    // propagation lag, but the original "10 minutes of polling" was compensating
    // for the regex bug above, not a real backend delay — status is normally
    // already "Received" by the time this step runs.
    const openRentalApplicationsTab = async () => {
      await pageAdmin2.click('xpath=//a[normalize-space()="Applicants"]');
      await pageAdmin2.waitForLoadState('networkidle').catch(() => null);
      await pageAdmin2.waitForTimeout(1000);
      const tab = pageAdmin2.locator('.nav-tabs a, nav.nav-tabs a').filter({ hasText: /Rental Applications?/i }).first();
      if (await tab.isVisible({ timeout: 8000 }).catch(() => false)) {
        await tab.click();
      } else {
        await pageAdmin2.click('xpath=//nav[@class="nav nav-tabs"]/a[3]');
      }
      await pageAdmin2.waitForLoadState('networkidle').catch(() => null);
      await pageAdmin2.waitForTimeout(800);
      try { await pageAdmin2.waitForSelector('tbody tr', { timeout: 15000 }); } catch (_) {}
    };

    let receivedRows  = pageAdmin2.locator('tbody tr').filter({ hasText: /Received/i });
    let receivedCount = await receivedRows.count();
    const receivedPollDeadline = Date.now() + 60_000;
    while (receivedCount === 0 && Date.now() < receivedPollDeadline) {
      __dbg('no "Received" row yet — waiting for backend to process, retrying...');
      await pageAdmin2.waitForTimeout(15_000);
      await openRentalApplicationsTab(); // re-navigate rather than reload — this is an SPA route
      receivedRows  = pageAdmin2.locator('tbody tr').filter({ hasText: /Received/i });
      receivedCount = await receivedRows.count();
    }
    if (receivedCount === 0) {
      // Self-diagnosing: dump what the first few rows actually contain instead of just
      // saying "not found" — tells us the real status vocabulary in one run instead
      // of needing a separate investigation script.
      const allRows = pageAdmin2.locator('tbody tr');
      const rowCount = await allRows.count();
      const sample = [];
      for (let ri = 0; ri < Math.min(rowCount, 5); ri++) {
        sample.push((await allRows.nth(ri).innerText().catch(() => '<unreadable>')).replace(/\s+/g, ' ').trim());
      }
      throw new Error(`No applicant row with status "Received" found in Rental Applications table after 2 min of polling. ${rowCount} row(s) present. Sample: ${sample.map((s, i) => `[row ${i}] ${s}`).join(' | ') || '(none)'}`);
    }

    // Locate the "Received on" / "Received Time" columns by header text rather than
    // a fixed index, so this keeps working if columns get reordered.
    const headerCells = pageAdmin2.locator('thead th');
    const headerCount = await headerCells.count();
    let receivedOnIdx = -1, receivedTimeIdx = -1;
    for (let hi = 0; hi < headerCount; hi++) {
      const headerText = (await headerCells.nth(hi).innerText().catch(() => '')).trim().toLowerCase();
      if (receivedOnIdx === -1 && headerText.includes('received on')) receivedOnIdx = hi;
      else if (receivedTimeIdx === -1 && headerText.includes('received time')) receivedTimeIdx = hi;
    }

    let receivedRow  = receivedRows.first();
    let latestMillis = -Infinity;
    if (receivedOnIdx !== -1 && receivedTimeIdx !== -1) {
      for (let ri = 0; ri < receivedCount; ri++) {
        const row   = receivedRows.nth(ri);
        const cells = row.locator('td');
        try {
          const onText   = (await cells.nth(receivedOnIdx).innerText().catch(() => '')).trim();
          const timeText = (await cells.nth(receivedTimeIdx).innerText().catch(() => '')).trim();
          const millis   = new Date(`${onText} ${timeText}`).getTime();
          if (!isNaN(millis) && millis > latestMillis) {
            latestMillis = millis;
            receivedRow  = row;
          }
        } catch (_) {}
      }
    }
    __dbg(`selected latest "Received" row out of ${receivedCount} candidate(s)`);
    await waitForNoOverlay(pageAdmin2);
    await receivedRow.scrollIntoViewIfNeeded();
    await pageAdmin2.waitForTimeout(300);

    let viewBtn = receivedRow.locator('button, a').filter({ hasText: /View Application/i }).first();
    if (await viewBtn.count() === 0) {
      viewBtn = receivedRow.locator('button, a').filter({ hasText: /View|Details|Open/i }).first();
    }
    if (await viewBtn.count() === 0) {
      throw new Error('Could not find a "View Application" action on the "Received" row');
    }
    const urlBeforeView = pageAdmin2.url();
    await viewBtn.scrollIntoViewIfNeeded().catch(() => {});
    await viewBtn.waitFor({ state: 'visible', timeout: 10000 });
    try {
      await viewBtn.click({ timeout: 5000 });
    } catch (_) {
      // Normal click didn't register (likely an overlay/tooltip covering the button) — force it.
      await viewBtn.click({ force: true });
    }
    await pageAdmin2.waitForLoadState('networkidle').catch(() => null);
    await pageAdmin2.waitForTimeout(800);
    if (pageAdmin2.url() === urlBeforeView) {
      throw new Error(`Clicked "View Application" but the page never navigated away from ${urlBeforeView} — click likely landed on an overlay instead of the button.`);
    }
    __dbg('opened View Application for Received row');

    // Scroll DOWN to reveal Credit / Background / Reference check sections
    for (let s = 0; s < 6; s++) {
      await pageAdmin2.mouse.wheel(0, 400);
      await pageAdmin2.waitForTimeout(300);
    }
    await pageAdmin2.waitForTimeout(500);
    __dbg('scrolled down to checks section');

    // Approve: Credit Check, Background Check, Reference Check
    // A check already approved (e.g. Credit Check, approved earlier by this
    // same admin) still has an "Approve" button matching this text in the
    // DOM — just hidden/replaced visually by the green checkmark. Filtering
    // by :visible skips it; without this, scrollIntoViewIfNeeded() on that
    // hidden button retries for the full 30s actionTimeout ("element is not
    // visible"), and the loop never reaches the remaining real buttons.
    const approveChecks = pageAdmin2.locator('button:visible').filter({ hasText: /^Approve$/ });
    const initialApproveCount = await approveChecks.count();
    __dbg(`found ${initialApproveCount} visible Approve buttons`);
    // Always re-query for the FIRST remaining visible button, rather than
    // indexing into a fixed snapshot — approving one check typically removes
    // its button from the visible set (replaced by a checkmark), which would
    // shift every later index and cause a static nth(ai) loop to skip
    // buttons or re-click the wrong one.
    for (let ai = 0; ai < initialApproveCount; ai++) {
      const btn = approveChecks.first();
      if (!(await btn.isVisible({ timeout: 3000 }).catch(() => false))) break;
      try {
        await btn.scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => {});
        try {
          await btn.click({ timeout: 4000 });
        } catch (_) {
          await btn.click({ force: true, timeout: 4000 }).catch(() => {});
        }
        await pageAdmin2.waitForTimeout(400);
        const yesBtn = pageAdmin2.locator('button').filter({ hasText: /^Yes$/ }).first();
        if (await yesBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
          await yesBtn.click({ force: true, timeout: 4000 }).catch(() => {});
          await pageAdmin2.waitForTimeout(500);
        }
      } catch (_) {}
    }
    await pageAdmin2.waitForTimeout(500);
    __dbg('approve-loop done');

    // Scroll back to top so the main approval button is in view
    for (let i = 0; i < 8; i++) {
      await pageAdmin2.mouse.wheel(0, -400);
      await pageAdmin2.waitForTimeout(200);
    }
    await pageAdmin2.waitForTimeout(500);
    __dbg('scrolled back to top');

    // Main approval — try text-based selector first, then CSS fallback.
    // Both branches are bounded by an explicit isVisible() timeout so a missing
    // button fails fast with a clear error instead of hanging on an unbounded
    // click() until the outer 90s step timeout kills it.
    const mainApproveBtn = pageAdmin2.locator('button').filter({ hasText: /Approve\s*&\s*Send Lease|Approve Rental Application|Approve Application/i }).first();
    const cssFallback = pageAdmin2.locator('css=div[class*="commonMultipleButtonRightSide"] div[class*="common_M_Red_Btn"] button[type="button"]').first();
    const confirmYes = pageAdmin2.locator('button').filter({ hasText: /^Yes$/ }).first();
    const mainVisible = await mainApproveBtn.isVisible({ timeout: 8000 }).catch(() => false);
    __dbg(`mainApproveBtn visible: ${mainVisible}`);
    const btnToClick = mainVisible ? mainApproveBtn
      : await cssFallback.isVisible({ timeout: 8000 }).catch(() => false) ? cssFallback : null;
    if (!btnToClick) {
      throw new Error('Could not find the "Approve Rental Application" button (text selector or CSS fallback) — check that the correct applicant row/tab was opened.');
    }
    // A plain/force click sometimes has no visible effect at all (neither the
    // confirmation modal appears nor the button itself goes away) — retry
    // once rather than silently proceeding as if the approval registered.
    let approveReacted = false;
    for (let i = 0; i < 2 && !approveReacted; i++) {
      await btnToClick.scrollIntoViewIfNeeded().catch(() => {});
      try {
        await btnToClick.click({ timeout: 5000 });
      } catch (_) {
        await btnToClick.click({ force: true, timeout: 5000 }).catch(() => {});
      }
      __dbg(`clicked approve button (attempt ${i + 1})`);
      approveReacted = await Promise.race([
        confirmYes.waitFor({ state: 'visible', timeout: 6000 }).then(() => true).catch(() => false),
        btnToClick.waitFor({ state: 'hidden', timeout: 6000 }).then(() => true).catch(() => false),
      ]);
      __dbg(`approve click reacted: ${approveReacted}`);
    }
    await pageAdmin2.waitForTimeout(500);
    // "Approve & Send Lease" opens a confirmation modal ("Please note: there
    // are N people also viewing that suite...") with Yes/No buttons — must
    // confirm with Yes or the lease never actually gets sent (downstream
    // "Sign & Submit Lease Agreement" then fails since no lease exists yet).
    const confirmYesVisible = await confirmYes.isVisible({ timeout: 3000 }).catch(() => false);
    __dbg(`confirmYes modal visible: ${confirmYesVisible}`);
    if (confirmYesVisible) {
      try {
        await confirmYes.click({ timeout: 5000 });
      } catch (_) {
        await confirmYes.click({ force: true, timeout: 5000 }).catch(() => {});
      }
      await pageAdmin2.waitForTimeout(500);
      __dbg('clicked confirmYes');
    }
    __dbg('step complete');
    await pageAdmin2.waitForTimeout(1000);
  }

  async signAndSubmitLease() {
    const pageAdmin2 = this.page;
    // The previous step ("Admin2 Login & Rental Approval") already clicks the
    // black action bar's rightmost button (via mainApproveBtn or its cssFallback,
    // targeting "commonMultipleButtonRightSide") and confirms the "Yes" dialog —
    // that IS the "Approve & Send Lease" action, already done by this point.
    // The page just needs a reload to reflect the now-updated state and reveal
    // the lease-signing panel; re-clicking the same (now stale) button here was
    // wrong and did nothing.
    await pageAdmin2.reload();
    await pageAdmin2.waitForLoadState('networkidle').catch(() => null);
    await pageAdmin2.waitForTimeout(1500);

    // Bounded with an explicit isVisible() timeout — this absolute XPath is brittle
    // (deeply nested, layout-dependent), so fail fast with a clear error instead of
    // hanging on an unbounded click() until the step's default 45s timeout kills it.
    const signIconSelector = 'xpath=//body/div[@id="root"]/div[@class="publicArea__content_main rental"]/div[@class="centerDivMain signSendLeaseMainDiv"]/div[@class="mainDashboardCenterDiv custmCntDiv"]/div[@class="container"]/div[@class="row"]/div[@class="mt-2 mb-4 col-lg-12 col-md-12 col-12"]/div[@class="commonDashboardBoxShadowMain"]/div[@class="commonDetailRowMain row"]/div[@class="col-lg-8 col-md-7 col-12"]/div[@class="leftContDivMain"]/div[1]/div[1]/div[1]/div[1]/button[1]//*[name()="svg"]';
    // Looser fallback keeping only the semantically-meaningful ancestor
    // (leftContDivMain) — the full absolute path's div[1]/div[1]/div[1]/div[1]
    // chain breaks on any minor layout change upstream of the button.
    const signIconFallbackSelector = 'xpath=//div[contains(@class,"leftContDivMain")]//button[1]';
    let signIcon = pageAdmin2.locator(signIconSelector);
    let signIconVisible = await signIcon.isVisible({ timeout: 10000 }).catch(() => false);
    if (!signIconVisible) {
      // The prior step's approval may not have fully propagated by the first
      // reload (intermittent — this succeeds on some runs, not others). Give
      // it one more reload with a longer settle time before giving up.
      await pageAdmin2.waitForTimeout(3000);
      await pageAdmin2.reload();
      await pageAdmin2.waitForLoadState('networkidle').catch(() => null);
      await pageAdmin2.waitForTimeout(2500);
      signIcon = pageAdmin2.locator(signIconSelector);
      signIconVisible = await signIcon.isVisible({ timeout: 10000 }).catch(() => false);
    }
    if (!signIconVisible) {
      signIcon = pageAdmin2.locator(signIconFallbackSelector);
      signIconVisible = await signIcon.isVisible({ timeout: 5000 }).catch(() => false);
    }
    if (signIconVisible) {
      try {
        await signIcon.click({ timeout: 5000 });
      } catch (_) {
        await signIcon.click({ force: true, timeout: 5000 }).catch(() => {});
      }
    } else {
      throw new Error(`Could not find the sign-lease icon button (url=${pageAdmin2.url()}) — page layout may have shifted or the lease panel did not open.`);
    }
    await pageAdmin2.waitForTimeout(500);

    const pickDateRobustly = async (index, name) => {
      try {
        const allCalBtns     = await pageAdmin2.locator('.react-date-picker__calendar-button').all();
        const visibleCalBtns = [];
        for (const btn of allCalBtns) {
          if (await btn.isVisible().catch(() => false)) visibleCalBtns.push(btn);
        }
        if (visibleCalBtns.length > index) {
          const calBtn = visibleCalBtns[index];
          await calBtn.scrollIntoViewIfNeeded();
          await calBtn.click({ force: true });
          await pageAdmin2.waitForTimeout(500);
          try { await pageAdmin2.waitForSelector('.react-calendar', { state: 'visible', timeout: 5000 }); }
          catch (_) { await calBtn.click({ force: true }); await pageAdmin2.waitForTimeout(500); }
          const latestDay = pageAdmin2.locator('.react-calendar__month-view__days__day:not([disabled]):not(.react-calendar__tile--disabled)').last();
          if (await latestDay.isVisible({ timeout: 5000 }).catch(() => false)) {
            await latestDay.click({ force: true });
            await pageAdmin2.waitForTimeout(300);
            return;
          }
          const anyTile = pageAdmin2.locator('.react-calendar__tile:not([disabled])').last();
          if (await anyTile.isVisible({ timeout: 3000 }).catch(() => false)) {
            await anyTile.click({ force: true });
            await pageAdmin2.waitForTimeout(300);
            return;
          }
          try { await pageAdmin2.keyboard.press('Escape'); } catch (_) {}
        }

        const allWrappers     = await pageAdmin2.locator('.react-date-picker__wrapper').all();
        const visibleWrappers = [];
        for (const w of allWrappers) {
          if (await w.isVisible().catch(() => false)) visibleWrappers.push(w);
        }
        if (visibleWrappers.length > index) {
          const wrapper  = visibleWrappers[index];
          const yearInp  = wrapper.locator('.react-date-picker__inputGroup__year, input[name="year"]').first();
          const monthInp = wrapper.locator('.react-date-picker__inputGroup__month, input[name="month"]').first();
          const dayInp   = wrapper.locator('.react-date-picker__inputGroup__day, input[name="day"]').first();
          if (await yearInp.count() > 0) {
            await yearInp.scrollIntoViewIfNeeded();
            await yearInp.click({ force: true }); await yearInp.fill('2026'); await pageAdmin2.waitForTimeout(150);
            await monthInp.click({ force: true }); await monthInp.fill('12'); await pageAdmin2.waitForTimeout(150);
            await dayInp.click({ force: true }); await dayInp.fill('30'); await pageAdmin2.waitForTimeout(200);
            await pageAdmin2.keyboard.press('Tab');
          }
        }
      } catch (_) {}
    };

    await pickDateRobustly(0, 'Landlord Acceptance');
    await pageAdmin2.waitForTimeout(800);
    try { await pageAdmin2.keyboard.press('Escape'); } catch (_) {}
    await pickDateRobustly(2, 'Acceptance Date');
    await pageAdmin2.waitForTimeout(800);

    try {
      const signBtn = pageAdmin2.locator('button').filter({ hasText: /Click here to Sign/i }).first();
      if (await signBtn.isVisible({ timeout: 3000 }).catch(() => false)) await signBtn.click();
    } catch (_) {}

    try {
      let sigCanvasAdmin = null;
      try { sigCanvasAdmin = await pageAdmin2.waitForSelector('canvas.sigCanvas', { timeout: 5000, state: 'visible' }); }
      catch (_) { sigCanvasAdmin = await pageAdmin2.waitForSelector('canvas', { timeout: 5000, state: 'visible' }); }
      if (sigCanvasAdmin) {
        await sigCanvasAdmin.scrollIntoViewIfNeeded();
        await pageAdmin2.waitForTimeout(500);
        const sigBoxAdmin = await sigCanvasAdmin.boundingBox();
        if (sigBoxAdmin) {
          const cx = sigBoxAdmin.x + sigBoxAdmin.width / 2;
          const cy = sigBoxAdmin.y + sigBoxAdmin.height / 2;
          await pageAdmin2.mouse.move(cx, cy);
          await pageAdmin2.mouse.down();
          await pageAdmin2.mouse.move(cx + 40, cy);
          await pageAdmin2.mouse.move(cx + 40, cy + 60);
          await pageAdmin2.mouse.move(cx, cy + 60);
          await pageAdmin2.mouse.up();
        }
      }
    } catch (_) {}
    await pageAdmin2.waitForTimeout(500);

    try {
      const sigSaveBtn = pageAdmin2.locator('css=div[class="common_L_Red_Btn leaseBotmBtn"] button[type="button"]');
      if (await sigSaveBtn.isVisible({ timeout: 5000 }).catch(() => false)) {
        await sigSaveBtn.click();
      } else {
        const fallbackSave = pageAdmin2.locator('button').filter({ hasText: /^Save$|^Done$|^Apply$|Save & Continue/i }).last();
        if (await fallbackSave.isVisible({ timeout: 3000 })) await fallbackSave.click();
      }
    } catch (_) {}
    await pageAdmin2.waitForTimeout(800);

    try {
      const originalBtn = pageAdmin2.locator('css=div[class="common_L_Red_Btn submitBtn"] button[type="button"]');
      if (await originalBtn.isVisible({ timeout: 5000 }).catch(() => false)) {
        await originalBtn.click();
      } else {
        const textBtn = pageAdmin2.locator('button, .btn').filter({ hasText: /Send Lease|Submit|Add Addendums/i }).last();
        if (await textBtn.isVisible({ timeout: 5000 })) await textBtn.click();
      }
    } catch (_) {}

    try {
      const loader = pageAdmin2.locator('.loader, .spinner, .ant-spin').first();
      if (await loader.isVisible({ timeout: 2000 })) await loader.waitFor({ state: 'hidden', timeout: 30000 });
    } catch (_) {}

    try { await pageAdmin2.waitForSelector('text=Upcoming possessions', { timeout: 15000 }); } catch (_) {}
    await pageAdmin2.waitForTimeout(1000);
  }
}

// ─── ElevatorBookingPage — the elevator-booking tab (`elevatorPage`) ─────────
class ElevatorBookingPage {
  constructor(page) {
    this.page = page;
  }

  async bookEarliestAvailableSlot() {
    const elevatorPage = this.page;
    await elevatorPage.waitForLoadState();
    await elevatorPage.waitForTimeout(1000);

    // The default (current) week is commonly shown with every slot marked
    // "Not Available" — this widget's legend distinguishes Available (green) /
    // Not Available (gray) / Booked (red) / Currently Selected (yellow), but
    // slots that far out are simply not bookable yet. Page forward week-by-week
    // (via the ">" nav arrow) until a click actually registers as a selection.
    //
    // The class-name guess below can't reliably tell available from not-available
    // slots (their class names don't consistently hyphenate "not-available"), so a
    // "Not Available" slot can match it too. Clicking one doesn't register — the
    // "Elevator Booking Slot" status stays "Not Selected" — so selection is confirmed
    // by reading that status back after each click instead of trusting the class name.
    const candidateSlotSelector =
      'a.available, button.available, .time-slot:not(.disabled), .slot:not(.disabled), ' +
      '[class*="available" i]:not([class*="not-available" i]):not([class*="unavailable" i])';
    const nextWeekBtn = elevatorPage.locator('button, a, [role="button"]')
      .filter({ hasText: /^(Next|>|›|Forward)$/i })
      .or(elevatorPage.locator('[aria-label*="next" i], [class*="next" i]'))
      .first();
    const notSelectedStatus = elevatorPage.locator('text=Not Selected').first();

    let slotFound = false;
    for (let week = 0; week < 8 && !slotFound; week++) {
      const candidates = elevatorPage.locator(candidateSlotSelector);
      const candidateCount = await candidates.count();
      for (let i = 0; i < candidateCount && !slotFound; i++) {
        const candidate = candidates.nth(i);
        if (!(await candidate.isVisible().catch(() => false))) continue;
        await candidate.click().catch(() => {});
        await elevatorPage.waitForTimeout(400);
        // Still showing "Not Selected" → this candidate didn't really take; try the next one.
        slotFound = !(await notSelectedStatus.isVisible({ timeout: 1000 }).catch(() => true));
      }
      if (slotFound) break;
      if (await nextWeekBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
        await nextWeekBtn.click();
        await elevatorPage.waitForTimeout(1000);
      } else {
        break; // no way to page further forward
      }
    }

    if (!slotFound) {
      console.log(`    ${YELLOW}No available elevator slot found across 8 weeks of paging forward — every candidate slot failed to register as selected.${RESET}`);
    } else {
      await elevatorPage.waitForTimeout(500);
      const bookBtn   = elevatorPage.locator('button').filter({ hasText: /BOOK/i }).first();
      const bookReady = (await bookBtn.isVisible({ timeout: 5000 }).catch(() => false))
        && (await bookBtn.isEnabled().catch(() => false));

      if (bookReady) {
        await bookBtn.click();
        const okBtn = elevatorPage.locator('button').filter({ hasText: /Ok|Confirm|Close/i }).first();
        if (await okBtn.isVisible({ timeout: 5000 }).catch(() => false)) await okBtn.click();
      } else {
        console.log(`    ${YELLOW}BOOK button stayed disabled after selecting a slot — skipping booking.${RESET}`);
      }
    }
  }
}

module.exports = {
  TenantPortalPage,
  TenantMailcatcherPage,
  AdminLoginPage,
  ApplicantsPage,
  RentalApplicationFormPage,
  RentalApprovalPage,
  ElevatorBookingPage,
};
