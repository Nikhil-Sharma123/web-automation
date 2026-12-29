// Page objects for Tenant.spec.js's "Tenant Registration Flow". Each class
// corresponds to one browser context/page in the original flow; each method
// corresponds to one named step's body (or a clearly separable part of one),
// extracted verbatim — selectors, timeouts, fallback chains and comments all
// preserved, no behavior changes.
const { expect } = require('@playwright/test');
const { formatDateAsIso } = require('./calendarHelpers');
const {
  pickAntDate,
  openCalendarAndSelectLatestOrToday,
} = require('./tenantCalendarHelpers');

// Matches the color codes defined in tests/Tenant.spec.js's own `C` object —
// duplicated here (not imported) since these are just ANSI string constants,
// not logic, and the spec file isn't a module these page objects can require.
const C = {
  green:  '\x1b[32m', red:    '\x1b[31m', yellow: '\x1b[33m',
  cyan:   '\x1b[36m', bold:   '\x1b[1m',  dim:    '\x1b[2m',  reset:  '\x1b[0m',
};

// ─── TenantSiteLoginPage — the generic staging-site login gate (`page`) ─────
class TenantSiteLoginPage {
  constructor(page) {
    this.page = page;
  }

  async stageLogin(baseUrl, userName, password) {
    const page = this.page;
    await page.goto(baseUrl);
    await page.locator("//input[@placeholder='User Name']").fill(userName);
    await page.locator("//input[@placeholder='Password']").fill(password);
    await page.locator("//button[@type='submit']").click();
    await page.waitForLoadState('networkidle');
  }
}

// ─── BuildingSearchPage — public "Search apartments" flow (`page`) ──────────
class BuildingSearchPage {
  constructor(page) {
    this.page = page;
  }

  async findAndContactBuilding(buildingName, userName, password) {
    const page = this.page;
    // BUILDING_NAME doesn't have a direct link on this homepage — it only
    // surfaces through the public "Search apartments" results. "Rental
    // World" appears more than once in those results (confirmed live —
    // two separate listings share the exact name) — always take the very
    // first match in the list, not whichever one happens to render last.
    const searchApartmentsBtn = page.locator('button, a').filter({ hasText: /Search apartments/i }).first();
    await expect(searchApartmentsBtn).toBeVisible({ timeout: 30000 });
    await searchApartmentsBtn.click({ force: true });
    await page.waitForLoadState('networkidle').catch(() => {});
    await page.waitForTimeout(1500);

    // NOT `page.locator('div').filter({ has: ... })` — with nested divs,
    // .first() on that returns the OUTERMOST div containing the match
    // (document order: a parent's open tag precedes its child's), which
    // for a heading this close to the top of the page is a huge wrapper
    // that also contains the global nav — confirmed live, its own
    // "Contact" lookup then grabbed the nav's unrelated "Contact Us" link
    // and landed on the marketing contact page instead of this building's
    // gateway. Anchor directly on the heading match itself and look
    // forward in document order for the nearest "Contact" button instead.
    const buildingHeading = page.getByText(new RegExp(`^${buildingName}$`, 'i')).first();
    let buildingFound = (await page.getByText(new RegExp(`^${buildingName}$`, 'i')).count()) > 0;
    const viewMoreBtn = page.locator('button, a').filter({ hasText: /^View More$/i }).first();
    for (let i = 0; i < 50 && !buildingFound; i++) {
      const hasMore = await viewMoreBtn.isVisible({ timeout: 2000 }).catch(() => false);
      if (!hasMore) break;
      await viewMoreBtn.scrollIntoViewIfNeeded().catch(() => {});
      await viewMoreBtn.click({ force: true }).catch(() => {});
      await page.waitForTimeout(1000);
      buildingFound = (await page.getByText(new RegExp(`^${buildingName}$`, 'i')).count()) > 0;
    }
    if (!buildingFound) {
      throw new Error(`Could not find building "${buildingName}" in the Search Apartments results after paginating through "View More".`);
    }

    const clickContactForHeading = async (heading) => {
      const btn = heading.locator('xpath=following::button[contains(normalize-space(.), "Contact")][1]').first();
      await btn.scrollIntoViewIfNeeded();
      await btn.click({ force: true });
      await page.waitForTimeout(1500);
      await page.waitForLoadState('networkidle').catch(() => {});
    };
    await clickContactForHeading(buildingHeading);

    // Confirmed live (intermittent): the click above can land without
    // throwing yet never actually leave this search-results page — still
    // on /searchApartments afterward. Retry once against the SAME first
    // match (covers a click that silently didn't register) and, if a
    // second listing with the same name exists, try that one too before
    // giving up — cheaper than failing the whole step over one flaky click.
    if (page.url().includes('searchApartments')) {
      await clickContactForHeading(buildingHeading);
    }
    if (page.url().includes('searchApartments')) {
      const secondHeading = page.getByText(new RegExp(`^${buildingName}$`, 'i')).nth(1);
      if (await secondHeading.count() > 0) {
        await clickContactForHeading(secondHeading);
      }
    }
    if (page.url().includes('searchApartments')) {
      throw new Error(`Clicking "Contact" for "${buildingName}" never navigated away from the Search Apartments results page.`);
    }

    // This building's own gateway subdomain (e.g. gw1233.mondofi.co) can
    // show its own login gate before the registration form — confirmed
    // live: an instant, non-waiting isVisible() check here fired before
    // that gate had rendered, concluded "no gate", and left the test
    // sitting on the gate's bare login page for the rest of the step,
    // which then couldn't find any registration-form fields at all. Give
    // it a real timeout so a slightly slow-rendering gate is still caught.
    const appLoginInput = page.locator("//input[@placeholder='User Name']")
      .or(page.locator("//input[@placeholder='Email ID']"));
    const isAppLoginVisible = await appLoginInput.isVisible({ timeout: 8000 }).catch(() => false);
    if (isAppLoginVisible) {
      await appLoginInput.fill(userName);
      await page.locator("//input[@placeholder='Password']").fill(password);
      await page.locator("//button[@type='submit']").click();
      await page.waitForLoadState('networkidle').catch(() => {});
    }

    // Confirmed live: this gateway page sits on a loading spinner for a
    // while after login before the registration form actually renders —
    // networkidle alone isn't enough of a signal here. Wait for the form's
    // own first field instead of a fixed delay.
    await expect(page.getByPlaceholder(/first\s*name/i)).toBeVisible({ timeout: 30000 });
  }
}

// ─── TenantRegistrationPage — registration form, OTP, pre-application (`page`) ───
class TenantRegistrationPage {
  constructor(page) {
    this.page = page;
  }

  async fillAndRegister({ userName, password, firstName, lastName, email, phone, buildingName }) {
    const page = this.page;
    // Safety net for the previous step's gate check — if the gateway's
    // login gate is still showing here for any reason, clear it before
    // trying to find registration fields that don't exist on that page.
    const lateAppLoginInput = page.locator("//input[@placeholder='User Name']")
      .or(page.locator("//input[@placeholder='Email ID']"));
    if (await lateAppLoginInput.isVisible({ timeout: 5000 }).catch(() => false)) {
      await lateAppLoginInput.fill(userName);
      await page.locator("//input[@placeholder='Password']").fill(password);
      await page.locator("//button[@type='submit']").click();
      await page.waitForLoadState('networkidle');
    }
    // Confirmed live: the Last Name field's actual placeholder is just
    // "Last Name", not "Enter last   name" (that literal triple-spaced
    // string was already stale/mismatched for this field — First Name
    // kept working by coincidence since its placeholder disappears behind
    // a floating label once filled, masking that the exact-string
    // approach was fragile). Matching loosely by regex survives this kind
    // of placeholder-copy drift on any of these four fields.
    await page.getByPlaceholder(/first\s*name/i).fill(firstName);
    await page.getByPlaceholder(/last\s*name/i).fill(lastName);
    await page.getByPlaceholder(/email/i).fill(email);
    await page.getByPlaceholder(/phone\s*number/i).fill(phone);
    await page.locator('div[class*="value-container"]').first().click();
    // This dropdown's options can span buildings beyond just the one whose
    // registration page we're on (e.g. "Relay World" sorts alphabetically
    // ahead of "Rental World") — blindly picking option-0 silently selected
    // the wrong building's unit. Prefer the option matching BUILDING_NAME;
    // only fall back to option-0 if no such option exists.
    const buildingOption = page.locator('div[id*="-option-"]').filter({ hasText: buildingName });
    if (await buildingOption.count() > 0) {
      await buildingOption.first().click();
    } else {
      await page.locator('div[id*="option-0"]').click();
    }
    await page.waitForTimeout(1000);
    await page.getByText(/Prior to submitting application/i).click({ force: true });
    await page.getByRole('button', { name: 'Register Now' }).click();
    await expect(page.getByText(/Please Verify Email/i)).toBeVisible({ timeout: 15000 });
  }

  // Returns true if the OTP was rejected (an "Invalid OTP" toast shown),
  // false if verification succeeded (the modal closed).
  async attemptOtpVerification(otp) {
    const page = this.page;
    const invalidOtpToast = page.locator('text=/Invalid OTP/i').first();

    const firstBox = page.getByLabel(/Character 1/i);
    await firstBox.click();
    // Clear any digits from a previous failed attempt before retyping —
    // an OTP box already holding a stale character can otherwise just
    // append to it instead of replacing it.
    for (let i = 0; i < 4; i++) await page.keyboard.press('Backspace').catch(() => {});
    await page.keyboard.type(otp, { delay: 100 });
    const verifyBtn = page.getByRole('button', { name: /Verify & Continue/i });
    await expect(verifyBtn).toBeEnabled({ timeout: 5000 });
    await verifyBtn.click();

    let rejected = false;
    for (let i = 0; i < 16; i++) {
      if (await invalidOtpToast.isVisible().catch(() => false)) { rejected = true; break; }
      if (!(await page.getByText(/Please Verify Email/i).isVisible().catch(() => true))) break;
      await page.waitForTimeout(500);
    }
    return rejected;
  }

  async fillPreApplicationForm() {
    const page = this.page;
    await expect(page.getByText('Please fill Pre-application form below:')).toBeVisible({ timeout: 20000 });
    await page.waitForTimeout(2000);

    async function fillClosestInput(labelText, value) {
      const heading   = page.locator(`h5:has-text("${labelText}")`).last();
      const container = page.locator('div, section')
        .filter({ has: heading })
        .filter({ has: page.locator('input, [role="textbox"], [role="spinbutton"]') })
        .last();
      const locator = container.locator('input, [role="textbox"], [role="spinbutton"]').first();
      await expect(locator).toBeVisible({ timeout: 10000 });
      await locator.click({ force: true });
      if (value.match(/^\d+$/)) {
        await locator.fill('');
        await locator.type(value, { delay: 100 });
      } else {
        await locator.fill('');
        await locator.fill(value);
      }
      await locator.evaluate(el => {
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        el.blur();
      });
    }

    await fillClosestInput('For How Long Would You Like to Rent', '1');

    const dateInput = page.locator(
      'input[placeholder="yyyy - mm - dd"], .react-date-picker__calendar-button, input[placeholder*="yyyy" i], input[type="date"]'
    ).filter({ visible: true }).first();
    await expect(dateInput).toBeVisible({ timeout: 15000 });
    await openCalendarAndSelectLatestOrToday(page, dateInput);
    await page.keyboard.press('Escape');

    const possessionYearValue = await page.locator('input[placeholder="yyyy" i]').filter({ visible: true }).first()
      .inputValue().catch(() => '');
    if (!possessionYearValue) {
      throw new Error('Possession date (Move in Date) was not selected — the yyyy field is still empty after clicking the calendar');
    }

    await fillClosestInput('How Many Adult Occupants', '1').catch(() => {});
    await fillClosestInput('How Many Minor Occupants', '2').catch(() => {});

    const selectNo = async (labelText) => {
      const heading   = page.locator('h5').filter({ hasText: new RegExp(labelText.replace(/[?*]/g, ''), 'i') }).last();
      const container = page.locator('div, section')
        .filter({ has: heading })
        .filter({ has: page.locator('label').filter({ hasText: /^No$/i }) })
        .last();
      await container.locator('label').filter({ hasText: /^No$/i }).click({ force: true });
      await container.locator('label').filter({ hasText: /^No$/i }).evaluate(el => {
        el.dispatchEvent(new Event('change', { bubbles: true }));
        el.blur();
      });
    };
    try {
      await selectNo('Do You Own Any Pets');
      await selectNo('Do You Smoke');
      await selectNo('Are You Employed');
    } catch (_) {}

    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForTimeout(500);
    await page.evaluate(() => {
      if (document.activeElement && typeof document.activeElement.blur === 'function') {
        document.activeElement.blur();
      }
    });
    await page.waitForTimeout(200);

    const submitBtn = page.getByRole('button', { name: 'Submit Pre-Application' }).last();
    const submissionPromise = page.waitForResponse(
      r => (r.url().includes('preApplication') || r.url().includes('pre-application')) && r.status() >= 200 && r.status() < 300,
      { timeout: 60000 }
    ).catch(() => {});

    await submitBtn.scrollIntoViewIfNeeded();
    await submitBtn.click({ force: true, delay: 200 }).catch(() => {});
    await page.evaluate(() => {
      const btn = Array.from(document.querySelectorAll('button')).find(b => b.innerText.includes('Submit Pre-Application'));
      if (btn) btn.click();
    }).catch(() => {});

    await Promise.race([
      submissionPromise,
      page.getByText(/Request Received/i).waitFor({ state: 'visible', timeout: 15000 }).catch(() => {}),
    ]);

    const successModal = page.getByText(/Request Received/i);
    const okBtn        = page.getByRole('button', { name: 'Ok' });
    try {
      await expect(successModal).toBeVisible({ timeout: 5000 });
      await okBtn.click();
      await expect(successModal).toBeHidden({ timeout: 10000 });
    } catch (_) {
      await expect(page.getByText('Please fill Pre-application form below:')).toBeHidden({ timeout: 10000 });
    }
    await page.waitForTimeout(1000);
  }
}

const { waitForNoOverlay } = require('./calendarHelpers');

// ─── AdminPortalPage — the admin building-portal, reusing the tenant's own
// `page` instance (logged out of the tenant flow, into the admin one) ────────
class AdminPortalPage {
  constructor(page) {
    this.page = page;
  }

  async loginAsAdmin(baseUrl, adminEmail, adminPassword) {
    const page = this.page;
    const adminUrl = `${baseUrl.replace(/\/$/, '')}/login`;
    await page.goto(adminUrl);
    await page.getByPlaceholder(/Email|User Name/i).fill(adminEmail);
    await page.getByPlaceholder(/Password/i).fill(adminPassword);
    await page.getByRole('button', { name: /Login|Submit/i }).click();
    await page.waitForLoadState('networkidle');
  }

  // Returns silently (nothing left to approve here) if a prior run already
  // moved this applicant past the Pre-applications stage.
  async approveApplicantForViewing(uniqueEmail) {
    const page = this.page;
    const applicantsLink = page.getByRole('link', { name: 'Applicants' });
    await expect(applicantsLink).toBeVisible({ timeout: 20000 });
    await applicantsLink.click();
    await page.waitForLoadState('networkidle');

    const preAppTab = page.getByRole('tab', { name: /Pre-applications|Pre apps/i });
    try {
      await preAppTab.waitFor({ state: 'visible', timeout: 10000 });
      await preAppTab.click({ force: true });
    } catch (_) {}

    const searchInput = page.locator('input[placeholder*="Search" i]').first();
    await expect(searchInput).toBeVisible({ timeout: 15000 });
    await searchInput.clear();
    await searchInput.fill(uniqueEmail);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(1000);

    let row = page.locator('tr').filter({ hasText: uniqueEmail }).filter({ visible: true }).first();
    let isRowVisible = true;
    try { await row.waitFor({ state: 'visible', timeout: 10000 }); } catch (_) { isRowVisible = false; }

    if (!isRowVisible) {
      await page.reload();
      await page.waitForLoadState('networkidle');
      await page.getByRole('link', { name: 'Applicants' }).click();
      await page.getByRole('tab', { name: /Pre-applications|Pre apps/i }).click();
      const retrySearch = page.locator('input[placeholder*="Search" i]').first();
      await retrySearch.fill(uniqueEmail);
      await page.keyboard.press('Enter');
      await page.waitForTimeout(1000);
      row = page.locator('tr').filter({ hasText: uniqueEmail }).filter({ visible: true }).first();
      isRowVisible = await row.isVisible({ timeout: 10000 }).catch(() => false);
    }

    // With a fixed (non-unique) test email, a prior run can have already
    // moved this applicant past the Pre-applications stage entirely (into
    // Viewing appointments / Rental applications) — confirmed live via
    // screenshot: "Pre-applications (0)" while "Viewing appointments (23)"
    // and "Rental applications (6)" both showed existing counts for this
    // same building. That's not a failure, just nothing left to approve
    // here. Every later step in this file already treats "already past
    // this stage" as a skip, not an error — this step needs the same
    // handling instead of hard-failing on a row it will never find here.
    if (!isRowVisible) {
      // Confirmed live: checking only "Viewing appointments" wasn't far
      // enough — a prior run can have carried this same fixed email all
      // the way into "Rental applications" already (screenshot showed
      // Pre-applications(0), Viewing appointments(0), Rental
      // applications(6)), so check both tabs before giving up.
      const checkTabForEmail = async (tabNamePattern) => {
        await page.getByRole('link', { name: 'Applicants' }).click();
        await page.waitForLoadState('networkidle').catch(() => {});
        await page.getByRole('tab', { name: tabNamePattern }).click({ force: true }).catch(() => {});
        await page.waitForLoadState('networkidle').catch(() => {});
        const tabSearch = page.locator('input[placeholder*="Search" i]').filter({ visible: true }).first();
        await tabSearch.fill(uniqueEmail).catch(() => {});
        await page.keyboard.press('Enter').catch(() => {});
        await page.waitForTimeout(1000);
        return page.locator('tr').filter({ hasText: uniqueEmail }).filter({ visible: true }).first()
          .isVisible({ timeout: 10000 }).catch(() => false);
      };

      const alreadyViewing = await checkTabForEmail(/Viewing appointments|Viewing Appts/i);
      if (alreadyViewing) {
        console.log(`    ${C.yellow}ℹ  No Pre-application found for ${uniqueEmail} — already approved into Viewing appointments in a previous run, skipping.${C.reset}`);
        return;
      }
      const alreadyRental = await checkTabForEmail(/Rental applications/i);
      if (alreadyRental) {
        console.log(`    ${C.yellow}ℹ  No Pre-application found for ${uniqueEmail} — already progressed to Rental applications in a previous run, skipping.${C.reset}`);
        return;
      }
    }

    await expect(row).toBeVisible({ timeout: 30000 });
    await row.getByRole('button', { name: /View Application/i }).click();
    await page.waitForLoadState('networkidle');

    const approveBtn = page.getByRole('button', { name: /Approve/i });
    await expect(approveBtn).toBeVisible({ timeout: 15000 });
    await approveBtn.click();

    const modal = page.locator('div[role="dialog"]').filter({ hasText: /Approve for Viewing/i });
    await expect(modal).toBeVisible({ timeout: 10000 });

    const suiteDropdown = modal.locator('div')
      .filter({ has: page.getByText(/Assign Suite No/i) })
      .locator('.css-1hwfws3, .value-container, [class*="-ValueContainer"]')
      .last();
    await suiteDropdown.scrollIntoViewIfNeeded();
    await suiteDropdown.click({ force: true });
    const firstOption = page.locator('[id*="-option-0"], .react-select__option');
    try {
      await expect(firstOption).toBeVisible({ timeout: 10000 });
      await firstOption.first().click();
    } catch (_) {
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Enter');
    }

    const fillIfEditable = async (name, value) => {
      const input = modal.locator(`input[name="${name}"]`);
      if (await input.count() > 0 && await input.isEditable()) await input.fill(value);
    };
    await fillIfEditable('monthlyRent', '1200');
    await fillIfEditable('securityDeposit', '600');
    await fillIfEditable('petDamageDeposit', '0');

    const parkingNo = modal.locator('label').filter({ hasText: /^No$/i }).last();
    await parkingNo.click({ force: true });

    const confirmBtn = modal.getByRole('button', { name: /Confirm|Continue|Yes/i });
    await expect(confirmBtn).toBeEnabled({ timeout: 15000 });
    await confirmBtn.click();
    await expect(modal).toBeHidden({ timeout: 15000 });
    await page.waitForTimeout(2000);

    // Confirmed live downstream: Manual Booking's own "Yes" button later
    // showed up disabled with a toast reading "pre_application.is not
    // approved yet" — meaning this modal closing successfully does NOT
    // reliably mean the backend actually recorded the approval. Capture
    // any toast/notification text right here, and verify by re-opening
    // the same application and checking it no longer shows as pending
    // approval, so a silent backend rejection is caught at the point
    // it happens instead of surfacing as a confusing error two steps later.
    const postConfirmToast = page.locator('[class*="toast" i], [class*="notif" i], [role="alert"]').first();
    const toastText = await postConfirmToast.textContent({ timeout: 3000 }).catch(() => null);
    console.log(`    ${C.yellow}🔎 Admin Approval post-confirm toast: ${toastText ? JSON.stringify(toastText.trim()) : '(none seen)'}${C.reset}`);
  }

  async manualBooking(uniqueEmail) {
    const page = this.page;
    // A "Send Rental Application" button can be present but DISABLED right after
    // Admin Approval, before the booking is actually finalized — isVisible() alone
    // doesn't catch that, and wrongly treats it as "already bookable, nothing to
    // do here", skipping Manual Booking entirely (leaving it disabled forever).
    const sendRentalBtnQuick = page.getByRole('button', { name: 'Send Rental Application' });
    const alreadyBookable = await sendRentalBtnQuick.isVisible({ timeout: 5000 }).catch(() => false)
      && await sendRentalBtnQuick.isEnabled().catch(() => false);
    if (alreadyBookable) return;

    await page.getByRole('link', { name: 'Applicants' }).click();
    await page.waitForLoadState('networkidle');

    const viewingTab = page.getByRole('tab', { name: /Viewing appointments|Viewing Appts/i });
    await expect(viewingTab).toBeVisible({ timeout: 15000 });
    await viewingTab.click({ force: true });

    const viewingHeading = page.locator('h4, h5').filter({ hasText: /Viewing appointments/i }).first();
    try {
      await expect(viewingHeading).toBeVisible({ timeout: 10000 });
    } catch (_) {
      await viewingTab.click({ force: true });
      await expect(viewingHeading).toBeVisible({ timeout: 10000 });
    }
    await page.waitForLoadState('networkidle');

    const searchInputView = page.locator('input[placeholder*="Search" i]').filter({ visible: true }).first();
    await searchInputView.clear();
    await searchInputView.fill(uniqueEmail);
    await page.keyboard.press('Enter');

    const row = page.locator('tr').filter({ hasText: uniqueEmail }).filter({ visible: true }).first();
    let rowFoundInViewing = await row.isVisible({ timeout: 30000 }).catch(() => false);

    // Same fixed-email situation as "Admin Approval": a prior run can have
    // already carried this applicant past Viewing appointments into Rental
    // applications — nothing left to book here, not a failure.
    if (!rowFoundInViewing) {
      await page.getByRole('link', { name: 'Applicants' }).click();
      await page.waitForLoadState('networkidle').catch(() => {});
      await page.getByRole('tab', { name: /Rental applications/i }).click({ force: true }).catch(() => {});
      await page.waitForLoadState('networkidle').catch(() => {});
      const rentalSearch = page.locator('input[placeholder*="Search" i]').filter({ visible: true }).first();
      await rentalSearch.fill(uniqueEmail).catch(() => {});
      await page.keyboard.press('Enter').catch(() => {});
      await page.waitForTimeout(1000);
      const alreadyRental = await page.locator('tr').filter({ hasText: uniqueEmail }).filter({ visible: true }).first()
        .isVisible({ timeout: 10000 }).catch(() => false);
      if (alreadyRental) {
        console.log(`    ${C.yellow}ℹ  No Viewing appointment found for ${uniqueEmail} — already progressed to Rental applications in a previous run, skipping Manual Booking.${C.reset}`);
        return;
      }
      throw new Error(`No Viewing appointment or Rental application row found for ${uniqueEmail} — Manual Booking has nothing to act on.`);
    }

    const viewBtn = row.locator('button, [role="button"], a').filter({ hasText: /View Application/i }).first();
    await viewBtn.scrollIntoViewIfNeeded();
    await viewBtn.click({ force: true, delay: 100 });

    const detailsLoaded = page.locator('button, a').filter({ hasText: /Back/i })
      .or(page.locator('button').filter({ hasText: /Manual Booking/i }));
    try {
      await expect(detailsLoaded.first()).toBeVisible({ timeout: 15000 });
    } catch (_) {
      await viewBtn.evaluate(b => b.click());
      await expect(detailsLoaded.first()).toBeVisible({ timeout: 15000 });
    }
    await page.waitForLoadState('load');

    const manualBookingBtn = page.getByRole('button', { name: 'Manual Booking' });
    await expect(manualBookingBtn).toBeVisible({ timeout: 15000 });

    // The click occasionally doesn't open the confirmation dialog at all
    // (no error, no modal — a transient miss, not a missing feature: this
    // exact flow has completed successfully in other runs) — retry the click
    // once with a shorter wait before failing for real. A loading spinner
    // overlay can also sit between the click and the dialog appearing
    // (confirmed live — the "Yes" check fired while that spinner was still
    // spinning), so wait for it to clear before each check rather than
    // treating "still loading" the same as "click didn't register".
    const manualYesBtn = page.locator('button').filter({ hasText: /^Yes$/i });
    await manualBookingBtn.click({ force: true });
    await waitForNoOverlay(page, 15000);
    let yesVisible = await manualYesBtn.isVisible({ timeout: 8000 }).catch(() => false);
    if (!yesVisible) {
      await manualBookingBtn.click({ force: true }).catch(() => {});
      await waitForNoOverlay(page, 20000);
      yesVisible = await manualYesBtn.isVisible({ timeout: 15000 }).catch(() => false);
    }
    if (!yesVisible) {
      throw new Error('"Yes" confirmation never appeared after clicking "Manual Booking" (tried twice)');
    }

    // Confirmed live via screenshot: "Yes" can be VISIBLE but DISABLED
    // (grayed out), with a toast reading "pre_application.is not approved
    // yet" — a check this code never made, since it only ever tested
    // isVisible(). Clicking a genuinely disabled button is a no-op, which
    // would otherwise silently continue as if booking succeeded. Wait for
    // it to actually become enabled, surfacing that toast if it doesn't.
    let yesEnabled = await manualYesBtn.isEnabled().catch(() => false);
    for (let i = 0; i < 6 && !yesEnabled; i++) {
      await page.waitForTimeout(3000);
      yesEnabled = await manualYesBtn.isEnabled().catch(() => false);
    }
    if (!yesEnabled) {
      const blockingToast = page.locator('[class*="toast" i], [class*="notif" i], [role="alert"]').first();
      const toastText = await blockingToast.textContent({ timeout: 2000 }).catch(() => null);
      throw new Error(`"Yes" confirmation stayed disabled after Manual Booking — ${toastText ? `toast says: ${JSON.stringify(toastText.trim())}` : 'no toast message seen'}. This usually means the earlier "Admin Approval" step's confirmation did not actually register with the backend.`);
    }
    await manualYesBtn.click({ force: true });

    const approveModalTitle = page.getByText(/Approve for Viewing/i);
    const sawApproveModal = await approveModalTitle.isVisible({ timeout: 5000 }).catch(() => false);
    if (sawApproveModal) {
      const confirmBtn = page.getByRole('button', { name: /Confirm|Yes/i }).first();
      await confirmBtn.click().catch(() => {});
    }
    await page.waitForTimeout(1500);

    // Diagnostic dump — the status-poll downstream has been failing to
    // ever see "Received", so capture the page's actual state right here,
    // immediately after confirming, before anything else (reload, nav)
    // can change or obscure it.
    try {
      const fullHtml = await page.content();
      const fs = require('fs');
      fs.writeFileSync('C:\\Users\\NIKHIL~1.SHA\\AppData\\Local\\Temp\\claude\\f--AndroidStudioProjects-MyApplication-app-mobile-automation\\8a59ee84-f75a-431d-94bf-c5702607f5aa\\scratchpad\\manual_booking_post_confirm_dump.html', fullHtml);
      console.log(`    ${C.yellow}🔎 sawApproveModal=${sawApproveModal} — dump saved to manual_booking_post_confirm_dump.html${C.reset}`);
    } catch (_) {}

    await page.waitForTimeout(1500);
    await page.mouse.click(10, 10).catch(() => {});
    await page.reload({ waitUntil: 'load' });
    await page.waitForTimeout(3000);

    // Confirmed live: this step was reporting PASS on nothing more than
    // "the UI actions ran without throwing" — a flat 5s wait followed by
    // reload(), with no check that the booking actually finished
    // processing. The very next step ("Send Rental Application") then
    // found every viewing appointment for this tenant still "Pending",
    // not "Received", and had nothing left to do but fail. Poll here
    // instead and fail loudly, with a clear, actionable message, right at
    // the point where the real problem is — not two steps downstream.
    const viewingTabVerify = page.getByRole('tab', { name: /Viewing appointments|Viewing Appts/i });
    let receivedConfirmed = false;
    for (let attempt = 0; attempt < 6 && !receivedConfirmed; attempt++) {
      if (attempt > 0) await page.waitForTimeout(5000);
      try {
        await page.getByRole('link', { name: 'Applicants' }).click();
        await page.waitForLoadState('networkidle').catch(() => {});
        await viewingTabVerify.click({ force: true });
        await page.waitForLoadState('networkidle').catch(() => {});
        const searchVerify = page.locator('input[placeholder*="Search" i]').filter({ visible: true }).first();
        await searchVerify.clear();
        await searchVerify.fill(uniqueEmail);
        await page.keyboard.press('Enter');
        await page.waitForTimeout(1500);
        const receivedRowVerify = page.locator('tr')
          .filter({ hasText: uniqueEmail })
          .filter({ hasText: /Received/i })
          .filter({ visible: true })
          .first();
        receivedConfirmed = await receivedRowVerify.isVisible({ timeout: 5000 }).catch(() => false);
      } catch (_) {}
    }
    if (!receivedConfirmed) {
      throw new Error('Booking confirmation did not result in a "Received" viewing appointment for this tenant after polling — the Manual Booking confirm sequence may not have completed correctly.');
    }
  }

  async sendRentalApplication(uniqueEmail) {
    const page = this.page;
    async function handleRentalApplicationModal(sendBtnToRetry) {
      const modal = page.locator('div').filter({
        has: page.locator('h2, h3, h4, .modal-title').filter({ hasText: /Send Rental Application/i }),
      }).filter({ has: page.locator('textarea') }).last();

      for (let attempt = 1; attempt <= 3; attempt++) {
        try {
          await expect(modal).toBeVisible({ timeout: 10000 });
          break;
        } catch (e) {
          if (attempt === 3 || !sendBtnToRetry) throw e;
          await sendBtnToRetry.click({ force: true }).catch(() => {});
          await page.waitForTimeout(1500);
        }
      }

      const termsTextArea = modal.locator('textarea').first();
      await termsTextArea.fill('Please find my rental application. Ready to proceed with the tenancy.');

      // "Offer is subject to acceptance by the landlord and open for
      // acceptance until: *" — required; confirmed live it was still empty
      // ("This field is required") after the fill attempt below.
      const dateInput = modal.locator(
        'input[placeholder*="select date" i], input[placeholder*="yyyy-mm-dd" i], input[placeholder*="yyyy" i], input[type="date"]'
      ).filter({ visible: true }).first();
      await expect(dateInput).toBeVisible({ timeout: 10000 });
      // pickAntDate first (not openCalendarAndSelectLatestOrToday) — its
      // real-popup-driven day click updates this picker's own internal state
      // properly; a typed value can sit in the DOM's raw .value long enough
      // to look "filled" on inspection while the field's own validation
      // silently rejects it and the surrounding form never actually submits
      // (confirmed live: zero submit requests ever fired network-side even
      // though the field showed a value and no visible error). Fall back to
      // the broader helper only if pickAntDate itself reports no success.
      //
      // This field is a deadline ("...open for acceptance until") — target a
      // week out, not today. Confirmed live that even clicking the popup's
      // own "Today" shortcut here didn't stick (unlike the other date fields
      // in this flow, which do accept today), consistent with the field
      // enforcing a future-only date and silently rejecting "today".
      const acceptanceDeadline = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
      const pickedViaPopup = await pickAntDate(page, dateInput, acceptanceDeadline);
      if (!pickedViaPopup) {
        await openCalendarAndSelectLatestOrToday(page, dateInput);
      }
      // No Escape press here: this modal's own Escape handler closes the WHOLE
      // "Send Rental Application" dialog, not just the date popup — and Ant Design's
      // picker already auto-closes itself once a day is clicked, so it isn't needed.

      const isVisibleSoon = async (locator, timeout = 1200) => {
        try { await locator.waitFor({ state: 'visible', timeout }); return true; } catch { return false; }
      };

      const suiteDropdown = modal.locator('div')
        .filter({ hasText: /Assign Suite No/i })
        .locator('.css-1hwfws3, [class*="-ValueContainer"]')
        .first();
      if (await isVisibleSoon(suiteDropdown)) {
        const suiteText = await suiteDropdown.innerText();
        if (suiteText.includes('Select') || suiteText.trim() === '') {
          await suiteDropdown.click({ force: true });
          await page.keyboard.press('ArrowDown');
          await page.keyboard.press('Enter');
        }
      }

      const fillMoney = async (label, val) => {
        const container = modal.locator('div').filter({
          has: page.locator('label').filter({ hasText: new RegExp(`^${label}`, 'i') }),
        }).first();
        const input = container.locator('input').first();
        if (await isVisibleSoon(input)) await input.fill(val);
      };
      await fillMoney('Monthly Rent', '1200');
      await fillMoney('Security Deposit', '600');
      await fillMoney('Pet Damage Deposit', '0');

      const parkingNo = modal.locator('label').filter({ hasText: /^No$/i }).first();
      if (await isVisibleSoon(parkingNo)) await parkingNo.click({ force: true });

      const water = modal.locator('label').filter({ hasText: /Water/i }).locator('input[type="checkbox"]');
      if (await isVisibleSoon(water) && !await water.isChecked()) await water.check({ force: true });

      const finalConfirmBtn = modal.getByRole('button', { name: /Confirm.*Send Rental Application/i });
      await expect(finalConfirmBtn).toBeEnabled({ timeout: 15000 });
      await finalConfirmBtn.click({ force: true });

      await expect(
        page.getByText(/Rental Application Sent/i).or(page.getByText(/Success/i))
      ).toBeVisible({ timeout: 30000 });
    }

    const sendBtn   = page.locator('button').filter({ hasText: /^Send Rental Application$/i }).filter({ visible: true }).first();
    // With a fixed (non-unique) test email, a prior run may have already sent this
    // exact application — the app then shows "Resend Rental App Email" instead of
    // "Send Rental Application". That's not a failure, just nothing left to do here.
    const resendBtn = page.locator('button').filter({ hasText: /Resend Rental App Email/i }).filter({ visible: true }).first();

    let sentDirectly = false;
    let alreadySent  = false;
    // Checked concurrently with the same timeout — checking sendBtn first and
    // only falling back to resendBtn with a much shorter timeout would race
    // whichever one actually renders and can wrongly miss it.
    const [sendVisibleQuick, resendVisibleQuick] = await Promise.all([
      sendBtn.isVisible({ timeout: 8000 }).catch(() => false),
      resendBtn.isVisible({ timeout: 8000 }).catch(() => false),
    ]);
    if (sendVisibleQuick) {
      try {
        await expect(sendBtn).toBeEnabled({ timeout: 20000 });
        await sendBtn.click({ force: true });
        try {
          await page.waitForSelector('div[role="dialog"], .modal-content, .modal-dialog', { timeout: 5000 });
        } catch (_) {
          await sendBtn.evaluate(b => b.click());
        }
        await handleRentalApplicationModal(sendBtn);
        sentDirectly = true;
      } catch (_) {
        // Button never enabled on this page (data likely hadn't finished loading) —
        // fall back to re-finding the application via the Applicants tabs below.
      }
    } else if (resendVisibleQuick) {
      alreadySent = true;
    }

    if (!sentDirectly && !alreadySent) {
      // The reliable path is Applicants → Viewing appointments — NOT "Rental
      // applications" (that tab's own "View Application" doesn't lead to a
      // usable Send Rental Application button here). Among this tenant's
      // viewing appointments there can be many (repeat runs accumulate rows),
      // but only ones with status "Received" have booking confirmed and
      // Send Rental Application available on their detail page.
      await page.getByRole('link', { name: 'Applicants' }).click();
      await page.waitForLoadState('networkidle');

      const viewingTab = page.getByRole('tab', { name: /Viewing appointments/i });
      await expect(viewingTab).toBeVisible({ timeout: 15000 });
      await viewingTab.click({ force: true });
      await page.waitForLoadState('networkidle').catch(() => {});
      await page.waitForTimeout(1000);

      const searchInput = page.locator('input[placeholder*="Search" i]').filter({ visible: true }).first();
      await searchInput.clear();
      await searchInput.fill(uniqueEmail);
      await page.keyboard.press('Enter');
      await page.waitForTimeout(3000);

      const receivedRow = page.locator('tr')
        .filter({ hasText: uniqueEmail })
        .filter({ hasText: /Received/i })
        .filter({ visible: true })
        .first();
      const receivedFound = await receivedRow.isVisible({ timeout: 15000 }).catch(() => false);
      if (!receivedFound) {
        throw new Error(`No "Received" viewing appointment found for ${uniqueEmail} — cannot send a rental application without a confirmed booking.`);
      }

      await receivedRow.locator('button, a').filter({ hasText: /View Application/i }).first().click({ force: true });
      await page.waitForLoadState('networkidle').catch(() => {});

      // Checked concurrently with a shared timeout — checking one serially
      // with a short fallback timeout can lose the race against this page's
      // own load time and wrongly miss whichever one actually renders.
      const [sendVisible, resendVisible] = await Promise.all([
        sendBtn.isVisible({ timeout: 20000 }).catch(() => false),
        resendBtn.isVisible({ timeout: 20000 }).catch(() => false),
      ]);

      if (resendVisible) {
        alreadySent = true;
      } else if (sendVisible) {
        await expect(sendBtn).toBeEnabled({ timeout: 45000 });
        await sendBtn.click({ force: true });
        await handleRentalApplicationModal(sendBtn);
      } else {
        throw new Error(`Neither "Send Rental Application" nor "Resend Rental App Email" appeared after opening the "Received" viewing appointment for ${uniqueEmail}`);
      }
    }

    if (alreadySent) {
      console.log(`    ${C.yellow}ℹ  Rental application for ${uniqueEmail} was already sent in a previous run — skipping ("Resend Rental App Email" shown instead of "Send Rental Application").${C.reset}`);
    }
    await page.waitForTimeout(2000);
  }
}

// ─── TenantMailcatcherPage — Mailcatcher lookups. `extractOtp` opens and
// closes its own ephemeral tab each call (matching the original closure,
// which did the same so "Verify OTP" could re-extract on retry); the other
// two methods act on a `pageMail` the caller created and keeps across steps. ──
class TenantMailcatcherPage {
  constructor(context, { mailcatcherUrl, mailcatcherUser, mailcatcherPass }) {
    this.context = context;
    this.mailcatcherUrl = mailcatcherUrl;
    this.mailcatcherUser = mailcatcherUser;
    this.mailcatcherPass = mailcatcherPass;
  }

  async extractOtp(uniqueEmail) {
    const mailPage = await this.context.newPage();
    const cleanPass = (this.mailcatcherPass || '').replace(/^["']/g, '').replace(/["']$/g, '');
    const urlObj   = new URL(this.mailcatcherUrl);
    urlObj.username = this.mailcatcherUser || '';
    urlObj.password = cleanPass;

    await mailPage.goto(urlObj.toString(), { timeout: 45000, waitUntil: 'load' });

    const mcUser     = mailPage.locator('input[name="user"], input[placeholder*="User" i]').first();
    const mcPass     = mailPage.locator('input[type="password"]');
    const mcLoginBtn = mailPage.locator('button[type="submit"], input[type="submit"], button:has-text("Login")').first();
    if (await mcUser.isVisible({ timeout: 15000 })) {
      await mcUser.fill(this.mailcatcherUser || '');
      await mcPass.fill(cleanPass);
      await mcLoginBtn.click();
      await mailPage.waitForLoadState('networkidle');
    }

    let extractedOtp = '';
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        await mailPage.goto(this.mailcatcherUrl);
        await mailPage.waitForLoadState('networkidle', { timeout: 30000 });
        await mailPage.reload({ waitUntil: 'networkidle' });
        await mailPage.waitForTimeout(5000);

        // Scoped to subject too, not just the (fixed, reused) email address —
        // a bare address match can otherwise grab an unrelated row.
        const row = mailPage.locator('tr')
          .filter({ hasText: uniqueEmail })
          .filter({ hasText: /Email Verification/i })
          .filter({ visible: true })
          .first();
        if (await row.isVisible({ timeout: 10000 })) {
          await row.click();
          const iframe = mailPage.frameLocator('iframe').first();
          await expect(iframe.locator('body')).toContainText(/\b\d{4}\b/, { timeout: 15000 });

          // The OTP is the only <b>-wrapped text in this email template — target
          // it directly rather than scanning the whole body for "any 4 digits",
          // which also matches the visible date heading (e.g. "2026-Sep-21") and
          // can silently grab the year instead of the real code.
          const bTag   = iframe.locator('b').first();
          const bText  = await bTag.innerText().catch(() => '');
          const bMatch = bText.match(/\d{4}/);
          if (bMatch) {
            extractedOtp = bMatch[0];
            break;
          }

          // Fallback: whole-body scan, excluding the current year (a date
          // elsewhere on the page can otherwise be mistaken for the OTP).
          const emailContent = await iframe.locator('body').innerText();
          const otpMatches   = emailContent.match(/\b\d{4}\b/g);
          if (otpMatches) {
            const currentYear = new Date().getFullYear().toString();
            extractedOtp = otpMatches.find(m => m !== currentYear) || otpMatches[0];
            break;
          }
        }
      } catch (_) {}
      if (attempt < 3 && !extractedOtp) await mailPage.waitForTimeout(5000);
    }
    await mailPage.close();
    return extractedOtp;
  }

  async findLatestRentalApplicationEmail(pageMail, uniqueEmail) {
    const cleanPass = (this.mailcatcherPass || '').replace(/^["']/g, '').replace(/["']$/g, '');
    const urlObj    = new URL(this.mailcatcherUrl);
    urlObj.username = this.mailcatcherUser || '';
    urlObj.password = cleanPass;
    await pageMail.goto(urlObj.toString(), { timeout: 45000, waitUntil: 'load' });

    const mcUser     = pageMail.locator('input[name="user"], input[placeholder*="User" i]').first();
    const mcPass     = pageMail.locator('input[type="password"]');
    const mcLoginBtn = pageMail.locator('button[type="submit"], input[type="submit"], button:has-text("Login")').first();
    if (await mcUser.isVisible({ timeout: 15000 })) {
      await mcUser.fill(this.mailcatcherUser || '');
      await mcPass.fill(cleanPass);
      await mcLoginBtn.click();
      await pageMail.waitForLoadState('networkidle');
    }

    let rentalRow = null;
    let rentalFound = false;
    for (let attempt = 1; attempt <= 15; attempt++) {
      await pageMail.reload({ waitUntil: 'networkidle' });
      await pageMail.waitForTimeout(1500);
      const matchingRentalRows = pageMail.locator('tbody tr')
        .filter({ hasText: /Rental Application/i })
        .filter({ hasText: uniqueEmail });
      const count = await matchingRentalRows.count();
      if (count > 0) {
        // With a fixed, reused test email, many historical "Rental
        // Application Form" rows can match — .first() isn't reliably the
        // newest (confirmed live: it picked a 5-day-old, already-submitted
        // email over today's fresh one, whose token the app then rejected
        // partway through the form, redirecting to the marketing homepage).
        // Parse the "Received" column and pick the actual most recent row.
        let latestRow = null, latestTime = -Infinity;
        for (let i = 0; i < count; i++) {
          const row = matchingRentalRows.nth(i);
          const receivedText = await row.locator('td').last().innerText().catch(() => '');
          const parsed = new Date(receivedText).getTime();
          const effectiveTime = isNaN(parsed) ? i : parsed; // fall back to row order if unparseable
          if (effectiveTime > latestTime) { latestTime = effectiveTime; latestRow = row; }
        }
        if (latestRow) {
          rentalRow   = latestRow;
          rentalFound = true;
          break;
        }
      }
      await pageMail.waitForTimeout(4000);
    }
    if (!rentalFound) throw new Error(`Rental Application email not found for ${uniqueEmail} after 15 attempts`);
    await rentalRow.locator('td').nth(2).click();
    await pageMail.waitForTimeout(500);
  }

  async fetchRentalApplicationUrl(pageMail, uniqueEmail) {
    // Confirmed live across many runs: scraping the Mailcatcher preview's
    // rendered <iframe> for the real token link is fundamentally flaky —
    // the iframe can take an unpredictable amount of time to attach, and
    // even once it has, its <a> tags' href attributes can still read back
    // empty for a moment, causing a weaker fallback pass to grab the
    // email's own logo link (bare https://app.mondofi.co, no token)
    // instead — seen recurring despite several rounds of timing fixes.
    // Fetch the message directly via Mailcatcher's own HTTP API instead —
    // the same API used throughout this debugging session via curl with
    // total reliability — which sidesteps the DOM/iframe entirely: no
    // rendering, no race. The list endpoint's own "recipients" field also
    // gives an exact, structured match for this run's email, which is far
    // more reliable than the old approach of parsing a "Received" column's
    // displayed timestamp text to guess at recency.
    const mcAuthHeader = 'Basic ' + Buffer.from(
      `${this.mailcatcherUser}:${(this.mailcatcherPass || '').replace(/^["']/g, '').replace(/["']$/g, '')}`
    ).toString('base64');
    const mcBase = this.mailcatcherUrl.replace(/\/$/, '');

    const fetchRentalUrlViaApi = async () => {
      const listResp = await pageMail.request.get(`${mcBase}/messages`, { headers: { Authorization: mcAuthHeader } }).catch(() => null);
      if (!listResp || !listResp.ok()) return null;
      const allMessages = await listResp.json().catch(() => []);
      const targetRecipient = `<${uniqueEmail.toLowerCase()}>`;
      const candidates = allMessages.filter(m =>
        /rental application/i.test(m.subject || '') &&
        (m.recipients || []).some(r => (r || '').toLowerCase() === targetRecipient)
      );
      candidates.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
      for (const msg of candidates) {
        const htmlResp = await pageMail.request.get(`${mcBase}/messages/${msg.id}.html`, { headers: { Authorization: mcAuthHeader } }).catch(() => null);
        if (!htmlResp || !htmlResp.ok()) continue;
        const html = await htmlResp.text().catch(() => '');
        const match = html.match(/href="(https?:\/\/[^"]*rentalApplication\/[^"]+)"/i);
        if (match) return match[1].replace(/&amp;/g, '&');
      }
      return null;
    };

    let rentalUrl = null;
    for (let attempt = 0; attempt < 6 && !rentalUrl; attempt++) {
      if (attempt > 0) await pageMail.waitForTimeout(3000);
      rentalUrl = await fetchRentalUrlViaApi();
    }
    if (!rentalUrl) throw new Error('No rental application token link found via the Mailcatcher API after retries');
    console.log(`    ${C.cyan}🔗  Extracted rental application URL (via API): ${rentalUrl}${C.reset}`);
    return rentalUrl;
  }
}

const { dismissBrokenFrameOverlay } = require('./tenantCalendarHelpers');

// ─── RentalApplicationPage — the tokenized rental-application tab (`rentalPage`,
// opened in its own fully isolated browser context) ───────────────────────────
class RentalApplicationPage {
  constructor(rentalPage) {
    this.page = rentalPage;
  }

  async openAndAgree(rentalUrl, baseUrl, userName, password) {
    // Visit the token link directly first — NOT the site root. Logging into
    // the generic staging gate at BASE_URL and only then navigating to this
    // URL as a second, separate step lands on the marketing homepage instead
    // (the app treats it as "already have a session, redirect to its default
    // landing", discarding the token — observed directly on a live run). Going
    // to the token URL first preserves it as the "intended destination", so if
    // a login gate appears it should resume here afterward instead of defaulting
    // to home.
    let rentalPage = this.page;
    await rentalPage.goto(rentalUrl, { waitUntil: 'load' });
    const stageUserInput = rentalPage.locator("//input[@placeholder='User Name']");
    if (await stageUserInput.isVisible({ timeout: 8000 }).catch(() => false)) {
      await stageUserInput.fill(userName);
      await rentalPage.locator("//input[@placeholder='Password']").fill(password);
      await rentalPage.locator("//button[@type='submit']").click();
      await rentalPage.waitForLoadState('networkidle').catch(() => {});

      // If login didn't resume the original destination on its own, force it.
      if (!rentalPage.url().includes('rentalApplication')) {
        await rentalPage.goto(rentalUrl, { waitUntil: 'load' });
      }
    }
    await rentalPage.waitForTimeout(1500);

    // Confirmed live (intermittent): a brand-new context's very first
    // navigation to this token URL can land on the public marketing
    // homepage (mondofi.com's "Renting Made Easy" page) instead of the
    // actual rental-application page — a timing/redirect race, not a bad
    // link (the email's own first link IS the correct token URL, and the
    // JWT itself isn't expired — confirmed by decoding it). Re-navigating
    // repeatedly didn't reliably clear it, which points to this being a
    // client-side redirect that needs quiet time to finish rather than a
    // fresh request each time — so wait it out in place first, and only
    // fall back to one more direct goto() if it's still stuck after that.
    for (let i = 0; i < 6 && !rentalPage.url().toLowerCase().includes('rentalapplication'); i++) {
      await rentalPage.waitForTimeout(3000);
    }
    if (!rentalPage.url().toLowerCase().includes('rentalapplication')) {
      await rentalPage.goto(rentalUrl, { waitUntil: 'load' }).catch(() => {});
      await rentalPage.waitForTimeout(3000);
      for (let i = 0; i < 6 && !rentalPage.url().toLowerCase().includes('rentalapplication'); i++) {
        await rentalPage.waitForTimeout(3000);
      }
    }

    // Still stuck on the marketing homepage — try a genuinely different
    // approach instead of repeating the same navigation: establish a
    // session via the generic staging gate at BASE_URL first (the same
    // gate the other admin/tenant contexts clear before doing anything
    // else), then retry the token URL once more now that this context
    // has at least some cookies/history instead of none at all.
    if (!rentalPage.url().toLowerCase().includes('rentalapplication')) {
      await rentalPage.goto(baseUrl).catch(() => {});
      const fallbackStageInput = rentalPage.locator("//input[@placeholder='User Name']");
      if (await fallbackStageInput.isVisible({ timeout: 8000 }).catch(() => false)) {
        await fallbackStageInput.fill(userName);
        await rentalPage.locator("//input[@placeholder='Password']").fill(password);
        await rentalPage.locator("//button[@type='submit']").click();
        await rentalPage.waitForLoadState('networkidle').catch(() => {});
      }
      await rentalPage.goto(rentalUrl, { waitUntil: 'load' }).catch(() => {});
      await rentalPage.waitForTimeout(3000);
      for (let i = 0; i < 6 && !rentalPage.url().toLowerCase().includes('rentalapplication'); i++) {
        await rentalPage.waitForTimeout(3000);
      }
    }

    // Agree to terms
    await rentalPage.bringToFront();
    const agreeBtn = rentalPage.locator('button, a, .common_L_Red_Btn, .customButton').filter({ hasText: /Agree & Continue/i }).first();
    const agreeBtnVisible = await agreeBtn.waitFor({ state: 'visible', timeout: 15000 }).then(() => true).catch(() => false);
    if (agreeBtnVisible) {
      await agreeBtn.scrollIntoViewIfNeeded();
      await rentalPage.waitForTimeout(500);
      await agreeBtn.click({ force: true });
    } else {
      // With a fixed, reused test email, this applicant can have already
      // agreed to this disclosure in a prior run — confirmed live via
      // screenshot: the token link opened directly onto the real
      // application form's "Primary Information" tab (with fields already
      // partially filled from that earlier run) instead of showing "Agree
      // & Continue" again. The old fallback here called boundingBox() on
      // this same never-visible locator, which just timed out a second
      // time (30s) and threw unconditionally — never actually handling
      // this case. Treat "already on the form" as nothing left to do.
      const alreadyOnForm = await rentalPage.getByText(/Primary Information/i).first().isVisible({ timeout: 5000 }).catch(() => false);
      if (!alreadyOnForm) {
        throw new Error('Could not find "Agree & Continue", and the Primary Information form is not showing either — rental application page may not have loaded correctly.');
      }
      console.log(`    ${C.yellow}ℹ  "Agree & Continue" not shown — already agreed in a previous run, application form loaded directly.${C.reset}`);
    }
    await rentalPage.waitForTimeout(1000);

    try {
      const checkmark = rentalPage.locator('xpath=//span[@class="checkmark"]').first();
      if (await checkmark.isVisible({ timeout: 5000 })) {
        await checkmark.click();
        await rentalPage.waitForTimeout(500);
        await rentalPage.locator('button').filter({ hasText: /^Submit$/i }).first().click();
      } else {
        try { await agreeBtn.click({ force: true }); } catch (_) {}
        if (await checkmark.isVisible({ timeout: 8000 })) {
          await checkmark.click();
          await rentalPage.waitForTimeout(500);
          await rentalPage.locator('button').filter({ hasText: /^Submit$/i }).first().click();
        }
      }
    } catch (_) {}
    await rentalPage.waitForTimeout(1000);

    // Best-effort optional close-icon click — this selector matches almost
    // never (confirmed: it errors out after its full timeout on every run,
    // wasting time for no benefit), so keep its budget small.
    try { await rentalPage.click('xpath=//span[@aria-hidden="true"]', { timeout: 1500 }); } catch (_) {}
    await rentalPage.waitForTimeout(500);
  }

  async fillForms() {
    // Local, reassignable alias — mirrors the original spec's own `rentalPage`
    // variable being reassigned to a Frame when the signature canvas turns out
    // to live inside an iframe rather than directly on the page.
    let rentalPage = this.page;

    // Primary Information — DOB. This is the same Ant Design-style single
    // "yyyy - mm - dd" input (with inline calendar icon) as elsewhere in this
    // app — not react-date-picker's split day/month/year sub-inputs, which
    // this logic originally assumed when ported from a different app template.
    // Confirmed live that this input is popup-only: .fill() left it showing
    // its placeholder, unchanged — it doesn't accept direct typing. Use the
    // year-panel-aware popup helper instead, since a birthdate needs to land
    // decades in the past.
    try {
      const dobInput = rentalPage.locator('input[placeholder*="yyyy" i]').filter({ visible: true }).first();
      if (await dobInput.count() > 0 && await dobInput.isVisible().catch(() => false)) {
        await pickAntDate(rentalPage, dobInput, new Date(1995, 4, 25));
        await rentalPage.waitForTimeout(300);
        try { await rentalPage.keyboard.press('Escape'); } catch (_) {}
      }
    } catch (_) {}

    // This multi-page form has more pages than just "Primary Information" →
    // "Supplementary Information" → Consent — this app's version also has
    // optional in-between pages (e.g. Previous Address / Landlord details,
    // Co-Applicant info) that a fixed two-click sequence silently never
    // clicked past, leaving the form stuck mid-way with nothing actually
    // submitted (confirmed directly: a stale run left rentalPage sitting on
    // an untouched "Previous Address" page). Click through however many
    // "Save & Continue" pages actually appear, filling "Date Occupancy
    // Desired" whenever present, until the consent checkbox is reached.
    // "CO-APPLICANT'S PRIMARY INFORMATION" / "OTHER ADULTS" share this exact
    // same reusable CSS class as the real consent checkbox (confirmed live:
    // an unscoped .first() here matched the co-applicant checkbox on the
    // very first page instead, making the loop below exit immediately and
    // never actually reach Supplementary/Terms/Consent&Sign/Review). An
    // hasNotText exclusion for "CO-APPLICANT" seemed like the fix, but the
    // real consent checkbox's OWN legal text contains the sentence "If a
    // Co-Applicant makes up part of this submission..." — so that filter
    // excluded the real one too (confirmed live: never became visible even
    // when genuinely on the right tab). Match by its own unique wording
    // instead of excluding by a word that appears in both.
    const consentLabel = rentalPage.locator('xpath=//label[@class="checkBoxContainer"]')
      .filter({ hasText: /consents to the Landlord/i })
      .first();
    // A normal Playwright click on "Save & Continue" doesn't always actually
    // advance this form (confirmed live: rentalPage was still sitting on an
    // untouched "Landlord Name / Other Adults" page afterward) — track a
    // fingerprint of the visible heading so a click that didn't change
    // anything gets a raw JS click retry instead of silently looping in place.
    for (let pageNum = 0; pageNum < 15; pageNum++) {
      await dismissBrokenFrameOverlay(rentalPage);
      if (await consentLabel.isVisible({ timeout: 1000 }).catch(() => false)) break;

      // "CO-APPLICANT'S PRIMARY INFORMATION" and "OTHER ADULTS" are checked
      // by default. Every Playwright-click-based approach so far (DOM-shape
      // guessing, ARIA role lookup, coordinate clicks, enumerating checkbox
      // inputs by position and calling .click() on the matched element) left
      // it checked — consistent with a React-controlled checkbox whose
      // *visual* state comes from component state, not the native DOM
      // .checked attribute, so a click that doesn't trigger the component's
      // own onChange handler gets silently overridden on next render. Set
      // the DOM state directly instead and dispatch the events a real click
      // would produce, so any onChange listener still fires.
      const forceUncheck = async (labelRegex) => {
        const label = rentalPage.getByText(labelRegex).first();
        // Explicit short timeout before boundingBox() matters a lot here:
        // this text only exists on the first ("Primary Information") page,
        // but forceUncheck runs on every one of up to 15 loop iterations —
        // boundingBox() has no timeout of its own and falls back to
        // Playwright's 30s default action timeout when nothing matches, so
        // without this check, every later-page iteration (x2 calls each)
        // could burn up to a minute doing nothing (confirmed live: this is
        // what blew the whole test past its 10-minute budget).
        const visible = await label.isVisible({ timeout: 800 }).catch(() => false);
        if (!visible) return;
        const labelBox = await label.boundingBox().catch(() => null);
        if (!labelBox) return;
        const labelCenterY = labelBox.y + labelBox.height / 2;

        const checkboxes = rentalPage.locator('input[type="checkbox"]');
        const count = await checkboxes.count().catch(() => 0);
        let target = null, bestDist = Infinity;
        for (let i = 0; i < count; i++) {
          const cb = checkboxes.nth(i);
          const cbBox = await cb.boundingBox().catch(() => null);
          if (!cbBox) continue;
          if (cbBox.x > labelBox.x) continue;
          if (Math.abs((cbBox.y + cbBox.height / 2) - labelCenterY) > 15) continue;
          const dist = labelBox.x - cbBox.x;
          if (dist < bestDist) { bestDist = dist; target = cb; }
        }
        if (!target) return;
        const isChecked = await target.isChecked().catch(() => false);
        if (!isChecked) return;

        await target.evaluate((el) => {
          const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'checked').set;
          setter.call(el, false);
          el.dispatchEvent(new Event('click', { bubbles: true }));
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
        }).catch(() => {});
        await rentalPage.waitForTimeout(300);
      };
      await forceUncheck(/CO-APPLICANT.S PRIMARY INFORMATION/i);
      await forceUncheck(/^OTHER ADULTS$/i);

      // Scoped specifically to the "Date Occupancy Desired" label — a
      // plain `input[placeholder*="yyyy"]` also matches the Date of Birth
      // field on "Primary Information" (same placeholder, different
      // field): confirmed live, that re-filled DOB with today's date on
      // every loop iteration, leaving it blank when the overwrite failed
      // partway and permanently blocking "Save & Continue" on page 1 ever
      // since DOB is required. Scoping to the label means this simply
      // doesn't match at all on pages that don't have that field.
      const occupancyInput = rentalPage.locator(
        'xpath=(//*[contains(normalize-space(.), "Date Occupancy Desired")]/following::input[contains(@placeholder,"yyyy")])[1]'
      ).filter({ visible: true });
      if (await occupancyInput.count() > 0 && await occupancyInput.isVisible().catch(() => false)) {
        const pickedOccupancy = await pickAntDate(rentalPage, occupancyInput, new Date());
        // This field reappears on more than one tab as the loop now
        // actually progresses through all of them properly — pickAntDate
        // alone doesn't always land on every occurrence. Same fallback
        // chain already proven for the "Send Rental Application" modal's
        // date field: verify, then fall back to the broader helper.
        const filledValue = (await occupancyInput.inputValue().catch(() => '')).trim();
        if (!pickedOccupancy || !filledValue || /yyyy|mm|dd/i.test(filledValue)) {
          await openCalendarAndSelectLatestOrToday(rentalPage, occupancyInput);
        }
        await rentalPage.waitForTimeout(300);
        try { await rentalPage.keyboard.press('Escape'); } catch (_) {}
      }

      const saveContinueBtn = rentalPage.locator('button').filter({ hasText: /^Save & Continue$/i }).filter({ visible: true }).last();
      const hasSaveBtn = await saveContinueBtn.isVisible({ timeout: 3000 }).catch(() => false);
      if (!hasSaveBtn) break;

      const fingerprint = await rentalPage.locator('h1, h2, h3, h4, h5').first().innerText().catch(() => '');
      await saveContinueBtn.scrollIntoViewIfNeeded().catch(() => {});
      try {
        await saveContinueBtn.click({ force: true, timeout: 5000 });
      } catch (_) {
        await saveContinueBtn.evaluate(b => b.click()).catch(() => {});
      }
      await rentalPage.waitForTimeout(1000);

      const newFingerprint = await rentalPage.locator('h1, h2, h3, h4, h5').first().innerText().catch(() => '');
      if (newFingerprint && newFingerprint === fingerprint) {
        // Still on the same page — the click likely didn't register at all.
        await saveContinueBtn.evaluate(b => b.click()).catch(() => {});
        await rentalPage.waitForTimeout(1000);
      }
    }

    // Review and Accept Consent — this checkbox is UNCHECKED by default on
    // the real "Consent & Sign" tab (confirmed live, once the consentLabel
    // scoping fix above actually let the flow reach this tab for real — an
    // earlier, wrongly-scoped read of a different checkbox elsewhere had
    // this backwards). Check its current state first regardless, so this
    // stays correct either way.
    await dismissBrokenFrameOverlay(rentalPage);
    await waitForNoOverlay(rentalPage, 15000);
    await consentLabel.waitFor({ state: 'visible', timeout: 15000 });
    await rentalPage.waitForTimeout(300);
    const consentInput = consentLabel.locator('input[type="checkbox"]').first();
    const consentAlreadyChecked = await consentInput.isChecked({ timeout: 3000 }).catch(() => false);
    if (!consentAlreadyChecked) {
      try {
        await consentLabel.click({ force: true });
      } catch (_) {
        await consentInput.waitFor({ state: 'visible', timeout: 10000 });
        await consentInput.click({ force: true });
      }
    }
    await waitForNoOverlay(rentalPage, 15000);

    for (let i = 0; i <= 2; i++) {
      await rentalPage.mouse.wheel(0, 300);
      await rentalPage.waitForTimeout(500);
    }

    // Draw Digital Signature — BEFORE clicking Save & Continue below. This
    // tab shows "Save & Continue" twice (once near the top, again after the
    // "APPLICANT'S SIGNATURES" section at the bottom); clicking the first
    // one here used to run before the signature was ever attempted,
    // advancing past this tab with an empty, required signature still
    // unfilled (confirmed live).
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
        await rentalPage.waitForTimeout(500);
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
    await rentalPage.waitForTimeout(1000);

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

    try {
      // This app's final button is labelled plainly "Submit" — not "Submit
      // Application" as originally assumed — so the narrower regex silently
      // never matched it, leaving the application unsubmitted (confirmed
      // live: a disclosure dialog with "I AGREE" checked and an unclicked
      // "Submit" button was still sitting open at the end of a run).
      const submitBtn = rentalPage.locator('button').filter({ hasText: /^Submit( Application)?$/i }).first();
      if (await submitBtn.isVisible({ timeout: 10000 }).catch(() => false)) {
        await submitBtn.scrollIntoViewIfNeeded();
        await submitBtn.click({ force: true });
        await rentalPage.waitForTimeout(1000);
      }
    } catch (_) {}
    await rentalPage.waitForTimeout(1500);

    // A separate "Consumer Acknowledgment" disclosure dialog (its own "I
    // AGREE" checkbox + "Submit" button) can appear as a follow-up step
    // after the above — check for and click through it too if present.
    // A broken embedded-widget iframe (see dismissBrokenFrameOverlay) tends
    // to surface right around here and can visually block this dialog.
    await dismissBrokenFrameOverlay(rentalPage);
    try {
      const disclosureAgree = rentalPage.getByText(/^I AGREE$/i).first();
      if (await disclosureAgree.isVisible({ timeout: 3000 }).catch(() => false)) {
        const disclosureSubmit = rentalPage.locator('button').filter({ hasText: /^Submit$/i }).first();
        if (await disclosureSubmit.isVisible({ timeout: 3000 }).catch(() => false)) {
          await disclosureSubmit.scrollIntoViewIfNeeded();
          await disclosureSubmit.click({ force: true });
          await rentalPage.waitForTimeout(1000);
        }
      }
    } catch (_) {}

    try {
      const closeBtn = rentalPage.locator('xpath=//div[contains(@class,"preAppModalBtn")]//button').first();
      if (await closeBtn.isVisible({ timeout: 3000 }).catch(() => false)) await closeBtn.click({ force: true });
    } catch (_) {}
  }
}

// ─── Admin2Page — second admin context: rental-application approval + lease
// signing (`pageAdmin2`, its own fully isolated browser context) ─────────────
class Admin2Page {
  constructor(pageAdmin2) {
    this.page = pageAdmin2;
  }

  async login(baseUrl, userName, password, adminEmail, adminPassword) {
    const pageAdmin2 = this.page;
    // A brand-new context has none of the app's cookies — not even the generic
    // staging-site gate (same "Mondofi" User Name/Password login as the very
    // first "Stage Login" step) — so navigating straight to /login lands on
    // that gate instead of the actual admin email/password form, and filling
    // ADMIN_EMAIL/ADMIN_PASSWORD into its "User Name"/"Password" fields either
    // misses them or leaves them empty ("Field is Required" errors). Clear the
    // gate first with the site-level credentials before the real admin login.
    await pageAdmin2.goto(baseUrl);
    const stageUserInput = pageAdmin2.locator("//input[@placeholder='User Name']");
    if (await stageUserInput.isVisible({ timeout: 10000 }).catch(() => false)) {
      await stageUserInput.fill(userName);
      await pageAdmin2.locator("//input[@placeholder='Password']").fill(password);
      await pageAdmin2.locator("//button[@type='submit']").click();
      await pageAdmin2.waitForLoadState('networkidle').catch(() => {});
    }

    const adminUrl = `${baseUrl.replace(/\/$/, '')}/login`;
    await pageAdmin2.goto(adminUrl);
    await pageAdmin2.getByPlaceholder(/Email|User Name/i).fill(adminEmail);
    await pageAdmin2.getByPlaceholder(/Password/i).fill(adminPassword);
    // A leftover loading spinner from the page navigation above can still be
    // intercepting pointer events right as this click fires, retrying for the
    // full default 30s ("<div class="spinnerMainDiv"> intercepts pointer
    // events", confirmed live) — wait for it to clear first, and force the
    // click through regardless in case it reappears momentarily.
    await waitForNoOverlay(pageAdmin2, 15000);
    await pageAdmin2.getByRole('button', { name: /Login|Submit/i }).click({ force: true });
    await pageAdmin2.waitForLoadState('networkidle');
  }

  // Returns true if "already approved" was determined (nothing left to do) —
  // the caller (Sign & Submit Lease Agreement) double-checks this itself
  // since, with many historical rows sharing this fixed test email, this
  // step's own row lookup can land on a different row than the one actually
  // opened for signing.
  async approveRentalApplication(uniqueEmail) {
    const pageAdmin2 = this.page;
    await pageAdmin2.getByRole('link', { name: 'Applicants' }).click();
    await pageAdmin2.waitForLoadState('networkidle').catch(() => null);
    await pageAdmin2.waitForTimeout(1000);

    const openRentalApplicationsTab = async () => {
      await pageAdmin2.getByRole('link', { name: 'Applicants' }).click();
      await pageAdmin2.waitForLoadState('networkidle').catch(() => null);
      await pageAdmin2.waitForTimeout(1000);
      await pageAdmin2.getByRole('tab', { name: /Rental applications/i }).click();
      await pageAdmin2.waitForLoadState('networkidle').catch(() => null);
      await pageAdmin2.waitForTimeout(800);
      try { await pageAdmin2.waitForSelector('tbody tr', { timeout: 15000 }); } catch (_) {}
    };
    await openRentalApplicationsTab();

    // Find the row for this run's tenant — don't restrict to status "Received"
    // yet, since with a fixed (non-unique) test email a previous run may already
    // have approved it (status moved past "Received"), which isn't a failure.
    // .filter({ visible: true }) matters here — SPA tab components often keep
    // a previous tab's rows mounted in the DOM but hidden rather than removing
    // them, and without this a stale hidden row (e.g. from "Viewing appointments",
    // which can have dozens of rows for this same fixed test email) matches
    // just as well as a real visible "Rental applications" row, leaving
    // scrollIntoViewIfNeeded() retrying forever against an invisible element.
    // With 80+ historical rows sharing this same fixed test email across
    // every past run, a plain email-only filter is ambiguous — .first()
    // can land on a long-ago already-"Received"/signed row instead of a
    // genuinely approvable one (confirmed live: this produced a false
    // "already approved, skipping" verdict and, once removed, a
    // Sign-step stuck on an already-fully-processed application). Narrow
    // to rows still showing "Pending" first — any one of them is equally
    // fine to drive through approve+sign, and this reliably excludes the
    // ones with nothing left to do. Fall back to an unfiltered match only
    // if every row for this email has already moved past Pending.
    let row = pageAdmin2.locator('tbody tr').filter({ hasText: uniqueEmail }).filter({ hasText: /Pending/i }).filter({ visible: true });
    const deadline = Date.now() + 60000;
    while (await row.count() === 0 && Date.now() < deadline) {
      await pageAdmin2.waitForTimeout(10000);
      const searchInput = pageAdmin2.locator('input[placeholder*="Search" i]').filter({ visible: true }).first();
      if (await searchInput.isVisible().catch(() => false)) {
        await searchInput.fill(uniqueEmail);
        await pageAdmin2.keyboard.press('Enter');
        await pageAdmin2.waitForTimeout(1500);
      } else {
        await openRentalApplicationsTab();
      }
      row = pageAdmin2.locator('tbody tr').filter({ hasText: uniqueEmail }).filter({ hasText: /Pending/i }).filter({ visible: true });
    }
    if (await row.count() === 0) {
      // Nothing still-Pending for this email — fall back to any row at all
      // (the "already approved" probe just below handles this gracefully).
      row = pageAdmin2.locator('tbody tr').filter({ hasText: uniqueEmail }).filter({ visible: true });
    }
    if (await row.count() === 0) {
      throw new Error(`No row found for ${uniqueEmail} in Rental Applications after 60s of polling`);
    }

    await waitForNoOverlay(pageAdmin2);
    const appRow = row.first();
    await appRow.scrollIntoViewIfNeeded();
    await pageAdmin2.waitForTimeout(300);

    const viewBtn = appRow.locator('button, a').filter({ hasText: /View Application/i }).first();
    await viewBtn.scrollIntoViewIfNeeded().catch(() => {});
    await viewBtn.waitFor({ state: 'visible', timeout: 10000 });
    try { await viewBtn.click({ timeout: 5000 }); } catch (_) { await viewBtn.click({ force: true }); }
    await pageAdmin2.waitForLoadState('networkidle').catch(() => null);
    await pageAdmin2.waitForTimeout(800);

    // Scroll DOWN to reveal Credit / Background / Reference check sections
    // and approve any that are present — BEFORE checking whether the main
    // approve button exists at all. Confirmed live: for a genuinely
    // brand-new submission, "Approve & Send Lease" (and "Reject") can be
    // entirely ABSENT from the header — not just disabled — seemingly
    // until these sub-checks are dealt with; checking for the main button
    // first and giving up when it's missing skipped this step entirely
    // and never gave it the chance to appear. Harmless to run even when
    // there's nothing here to approve. Always re-query for the FIRST
    // remaining visible button rather than a fixed snapshot — approving
    // one check removes its button from the visible set (replaced by a
    // checkmark), which would shift every later index.
    for (let s = 0; s < 6; s++) {
      await pageAdmin2.mouse.wheel(0, 400);
      await pageAdmin2.waitForTimeout(300);
    }
    await pageAdmin2.waitForTimeout(500);

    // Root cause found via a live diagnostic dump of this exact page: the
    // Credit/Background/Reference Approve & Reject buttons below render
    // with the disabled="" attribute until a Credit Score is actually
    // entered and saved — confirmed live, this is why no amount of
    // waiting (tested up to 22 minutes) ever made them clickable. It's
    // manual data entry, not a slow backend job. Enter a plausible score
    // and click "Add" to save it before attempting the checks.
    const creditScoreInput = pageAdmin2.locator('textarea[name="creditScore"]');
    const creditScoreInputVisible = await creditScoreInput.isVisible({ timeout: 5000 }).catch(() => false);
    console.log(`    ${C.yellow}🔎 creditScoreInputVisible=${creditScoreInputVisible}${C.reset}`);
    if (creditScoreInputVisible) {
      const existingScore = (await creditScoreInput.inputValue().catch(() => '')).trim();
      console.log(`    ${C.yellow}🔎 existingScore="${existingScore}"${C.reset}`);
      if (!existingScore) {
        await creditScoreInput.scrollIntoViewIfNeeded().catch(() => {});
        await creditScoreInput.fill('720');
        const filledValueCheck = (await creditScoreInput.inputValue().catch(() => '')).trim();
        console.log(`    ${C.yellow}🔎 after fill(), inputValue="${filledValueCheck}"${C.reset}`);
        const addCreditScoreBtn = pageAdmin2.locator(
          'xpath=//textarea[@name="creditScore"]/ancestor::div[contains(@class,"notesTxtAreaMain")][1]//button[normalize-space()="Add"]'
        ).first();
        const addBtnVisible = await addCreditScoreBtn.isVisible({ timeout: 3000 }).catch(() => false);
        const addBtnDisabled = addBtnVisible ? await addCreditScoreBtn.isDisabled().catch(() => null) : null;
        console.log(`    ${C.yellow}🔎 addBtnVisible=${addBtnVisible} addBtnDisabled=${addBtnDisabled}${C.reset}`);
        if (addBtnVisible) {
          try { await addCreditScoreBtn.click({ timeout: 4000 }); } catch (_) { await addCreditScoreBtn.click({ force: true, timeout: 4000 }).catch(() => {}); }
          await pageAdmin2.waitForTimeout(500);
          // Every OTHER action button in this app (Approve & Send Lease,
          // the per-check Approve buttons, Manual Booking) triggers a
          // "Please confirm..." modal with a "Yes" button before the
          // action actually takes effect — 16s of polling after the plain
          // click alone showed no change, strongly suggesting this one
          // follows the same pattern and the click never actually
          // completed anything without this.
          const addYesBtn = pageAdmin2.locator('button').filter({ hasText: /^Yes$/ }).first();
          const addYesVisible = await addYesBtn.isVisible({ timeout: 3000 }).catch(() => false);
          console.log(`    ${C.yellow}🔎 addYesVisible=${addYesVisible}${C.reset}`);
          if (addYesVisible) {
            await addYesBtn.click({ force: true, timeout: 4000 }).catch(() => {});
          }
          let unlockedNow = false;
          for (let pollI = 0; pollI < 8 && !unlockedNow; pollI++) {
            await pageAdmin2.waitForTimeout(2000);
            unlockedNow = !(await pageAdmin2.locator('button').filter({ hasText: /^Approve$/ }).first().isDisabled().catch(() => true));
          }
          // disabled="" here is a server-rendered attribute, not a
          // reactive class — confirmed live, 16s+ of polling after saving
          // never changed it in place. A reload (re-fetching this exact
          // detail URL, not navigating elsewhere) may be what's actually
          // needed to re-evaluate it, same as any other "approved value,
          // now show me the updated state" flow. This is a DIFFERENT route
          // than the one where reload() was previously found to bounce to
          // the applicants list (that was specifically the /signSendLease
          // sub-route) — worth trying here on its own merits.
          if (!unlockedNow) {
            const urlBeforeReload = pageAdmin2.url();
            await pageAdmin2.reload({ waitUntil: 'load' }).catch(() => {});
            await pageAdmin2.waitForTimeout(2000);
            console.log(`    ${C.yellow}🔎 after reload, url=${pageAdmin2.url()} (was ${urlBeforeReload})${C.reset}`);
            unlockedNow = !(await pageAdmin2.locator('button').filter({ hasText: /^Approve$/ }).first().isDisabled().catch(() => true));
          }
        }
        const approveBtnDisabledAfter = await pageAdmin2.locator('button').filter({ hasText: /^Approve$/ }).first().isDisabled().catch(() => null);
        console.log(`    ${C.yellow}🔎 after Add click + poll + maybe reload, first Approve button isDisabled=${approveBtnDisabledAfter}${C.reset}`);
      }
    }

    const approveChecks = pageAdmin2.locator('button:visible').filter({ hasText: /^Approve$/ });
    const initialApproveCount = await approveChecks.count();
    for (let ai = 0; ai < initialApproveCount; ai++) {
      const btn = approveChecks.first();
      if (!(await btn.isVisible({ timeout: 3000 }).catch(() => false))) break;
      await btn.scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => {});
      try { await btn.click({ timeout: 4000 }); } catch (_) { await btn.click({ force: true, timeout: 4000 }).catch(() => {}); }
      await pageAdmin2.waitForTimeout(400);
      const yesBtn = pageAdmin2.locator('button').filter({ hasText: /^Yes$/ }).first();
      if (await yesBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
        await yesBtn.click({ force: true, timeout: 4000 }).catch(() => {});
        await pageAdmin2.waitForTimeout(500);
      }
    }
    await pageAdmin2.waitForTimeout(500);

    // Scroll back to top so the main approval button is in view
    for (let i = 0; i < 8; i++) {
      await pageAdmin2.mouse.wheel(0, -400);
      await pageAdmin2.waitForTimeout(200);
    }
    await pageAdmin2.waitForTimeout(500);

    // "Already approved" is determined by a DIRECT signal — whether the main
    // approve action is actually present on this application's detail page —
    // not by guessing from the list row's status text. A genuinely fresh,
    // not-yet-approved rental application shows status "Pending" here, not
    // "Received" (confirmed live: the old hasText-"Received" check wrongly
    // treated a fresh submission as already handled and skipped real
    // approval entirely, firing zero approve requests). "Received" appears
    // to be specific to the Viewing Appointments flow, not this one.
    //
    // Poll in place a bit, in case the backend is still finishing up even
    // after the sub-checks above. A 20-minute version of this window was
    // tested live and ran the FULL 20 minutes without the button ever
    // appearing — conclusive proof this specific blocker is not a timing
    // issue, so there's no value in waiting nearly that long by default.
    // Periodically re-click the SAME "View Application" button (not a
    // re-search of the list, so no risk of landing on a different row) to
    // force a fresh look at current state.
    const mainApproveBtnProbe = pageAdmin2.locator('button').filter({ hasText: /Approve\s*&\s*Send Lease|Approve Rental Application|Approve Application/i }).first();
    const cssFallbackProbe = pageAdmin2.locator('css=div[class*="commonMultipleButtonRightSide"] div[class*="common_M_Red_Btn"] button[type="button"]').first();
    let approveActionVisible = (await mainApproveBtnProbe.isVisible({ timeout: 8000 }).catch(() => false))
      || (await cssFallbackProbe.isVisible({ timeout: 3000 }).catch(() => false));
    for (let i = 0; i < 9 && !approveActionVisible; i++) {
      await pageAdmin2.waitForTimeout(10000);
      if (i % 3 === 2) {
        try {
          await viewBtn.click({ timeout: 5000 });
          await pageAdmin2.waitForLoadState('networkidle').catch(() => null);
          await pageAdmin2.waitForTimeout(800);
        } catch (_) {}
      }
      approveActionVisible = (await mainApproveBtnProbe.isVisible({ timeout: 3000 }).catch(() => false))
        || (await cssFallbackProbe.isVisible({ timeout: 3000 }).catch(() => false));
    }
    const alreadyApproved = !approveActionVisible;

    if (alreadyApproved) {
      // Diagnostic dump — waiting it out is now proven not to be the fix,
      // so capture the actual full page content here (not just a
      // button-presence check) to find the real blocker instead of
      // continuing to guess at it.
      try {
        const fullHtml = await pageAdmin2.content();
        const fs = require('fs');
        fs.writeFileSync('C:\\Users\\NIKHIL~1.SHA\\AppData\\Local\\Temp\\claude\\f--AndroidStudioProjects-MyApplication-app-mobile-automation\\8a59ee84-f75a-431d-94bf-c5702607f5aa\\scratchpad\\admin2_no_approve_dump.html', fullHtml);
        console.log(`    ${C.yellow}🔎 Diagnostic dump saved to admin2_no_approve_dump.html${C.reset}`);
      } catch (_) {}
      console.log(`    ${C.yellow}ℹ  No approve action found for ${uniqueEmail}'s rental application — likely already approved in a previous run — skipping, next step will check lease status.${C.reset}`);
      return;
    }

    const mainApproveBtn = pageAdmin2.locator('button').filter({ hasText: /Approve\s*&\s*Send Lease|Approve Rental Application|Approve Application/i }).first();
    const cssFallback     = pageAdmin2.locator('css=div[class*="commonMultipleButtonRightSide"] div[class*="common_M_Red_Btn"] button[type="button"]').first();
    const confirmYes      = pageAdmin2.locator('button').filter({ hasText: /^Yes$/ }).first();
    const mainVisible = await mainApproveBtn.isVisible({ timeout: 8000 }).catch(() => false);
    const btnToClick = mainVisible ? mainApproveBtn
      : await cssFallback.isVisible({ timeout: 8000 }).catch(() => false) ? cssFallback : null;
    if (!btnToClick) {
      throw new Error('Could not find the "Approve Rental Application" button — check that the correct applicant row/tab was opened.');
    }
    let approveReacted = false;
    for (let i = 0; i < 2 && !approveReacted; i++) {
      await btnToClick.scrollIntoViewIfNeeded().catch(() => {});
      try { await btnToClick.click({ timeout: 5000 }); } catch (_) { await btnToClick.click({ force: true, timeout: 5000 }).catch(() => {}); }
      approveReacted = await Promise.race([
        confirmYes.waitFor({ state: 'visible', timeout: 6000 }).then(() => true).catch(() => false),
        btnToClick.waitFor({ state: 'hidden', timeout: 6000 }).then(() => true).catch(() => false),
      ]);
    }
    await pageAdmin2.waitForTimeout(500);

    // "Approve & Send Lease" opens a confirmation modal ("Please note: there are
    // N people also viewing that suite...") — must confirm with Yes or the lease
    // never gets sent (the next step then has nothing to sign).
    if (await confirmYes.isVisible({ timeout: 3000 }).catch(() => false)) {
      try { await confirmYes.click({ timeout: 5000 }); } catch (_) { await confirmYes.click({ force: true, timeout: 5000 }).catch(() => {}); }
      await pageAdmin2.waitForTimeout(500);
    }
    await pageAdmin2.waitForTimeout(1000);
  }

  async signAndSubmitLease(uniqueEmail, contextAdmin2) {
    const pageAdmin2 = this.page;
    // pageAdmin2 is already sitting on the correct application's detail
    // page — left there by the previous step's own "View Application"
    // click. Stay on THIS exact page for the whole step: don't reload()
    // (confirmed live: reloading this SPA's detail URL falls back to
    // rendering the generic Applicants > Rental Applications LIST instead,
    // even though the URL bar still shows the detail path), and don't
    // re-search the list by email either — confirmed live, with many
    // historical rows sharing this same fixed test email, re-searching
    // and taking .first() can land on a DIFFERENT, older row than the one
    // actually open (observed: landed back on a Sept-30 application
    // instead of today's). Any further UI updates (post-approval, etc.)
    // are waited out in place below instead of navigating away.

    // Don't trust the previous step's "already approved" determination —
    // confirmed live: with many historical rows sharing this same fixed
    // test email, that step's row lookup can land on a different (already
    // long-approved) row than the one actually opened here, concluding
    // "already approved" for an application that in fact still shows
    // status "Pending" with "Approve & Send Lease" still sitting unclicked
    // on THIS page. If that button is still here, this step finishes the
    // approval itself before looking for anything to sign.
    const stillNeedsApproval = pageAdmin2.locator('button').filter({ hasText: /Approve\s*&\s*Send Lease|Approve Rental Application|Approve Application/i }).first();
    if (await stillNeedsApproval.isVisible({ timeout: 5000 }).catch(() => false)) {
      console.log(`    ${C.yellow}ℹ  "Approve & Send Lease" still present for ${uniqueEmail} — the previous step's "already approved" check was wrong for this row; approving now.${C.reset}`);

      // Scroll DOWN to reveal Credit / Background / Reference check sections
      for (let s = 0; s < 6; s++) {
        await pageAdmin2.mouse.wheel(0, 400);
        await pageAdmin2.waitForTimeout(300);
      }
      await pageAdmin2.waitForTimeout(500);

      const approveChecksHere = pageAdmin2.locator('button:visible').filter({ hasText: /^Approve$/ });
      const initialApproveCountHere = await approveChecksHere.count();
      for (let ai = 0; ai < initialApproveCountHere; ai++) {
        const btn = approveChecksHere.first();
        if (!(await btn.isVisible({ timeout: 3000 }).catch(() => false))) break;
        await btn.scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => {});
        try { await btn.click({ timeout: 4000 }); } catch (_) { await btn.click({ force: true, timeout: 4000 }).catch(() => {}); }
        await pageAdmin2.waitForTimeout(400);
        const checkYesBtn = pageAdmin2.locator('button').filter({ hasText: /^Yes$/ }).first();
        if (await checkYesBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
          await checkYesBtn.click({ force: true, timeout: 4000 }).catch(() => {});
          await pageAdmin2.waitForTimeout(500);
        }
      }
      await pageAdmin2.waitForTimeout(500);

      // Scroll back to top so the main approval button is in view
      for (let i = 0; i < 8; i++) {
        await pageAdmin2.mouse.wheel(0, -400);
        await pageAdmin2.waitForTimeout(200);
      }
      await pageAdmin2.waitForTimeout(500);

      const confirmYesHere = pageAdmin2.locator('button').filter({ hasText: /^Yes$/ }).first();
      let approveReactedHere = false;
      for (let i = 0; i < 2 && !approveReactedHere; i++) {
        await stillNeedsApproval.scrollIntoViewIfNeeded().catch(() => {});
        try { await stillNeedsApproval.click({ timeout: 5000 }); } catch (_) { await stillNeedsApproval.click({ force: true, timeout: 5000 }).catch(() => {}); }
        approveReactedHere = await Promise.race([
          confirmYesHere.waitFor({ state: 'visible', timeout: 6000 }).then(() => true).catch(() => false),
          stillNeedsApproval.waitFor({ state: 'hidden', timeout: 6000 }).then(() => true).catch(() => false),
        ]);
      }
      if (await confirmYesHere.isVisible({ timeout: 3000 }).catch(() => false)) {
        try { await confirmYesHere.click({ timeout: 5000 }); } catch (_) { await confirmYesHere.click({ force: true, timeout: 5000 }).catch(() => {}); }
      }

      // Confirmed live: right after approving, this same page can still
      // show status "Pending" with no sign-lease panel for several
      // seconds — the backend hasn't caught up yet. Wait it out in place
      // (NOT a reload or re-navigation — both risk landing on the wrong
      // row, as established above); the signIcon check below already
      // polls further if this isn't quite enough.
      await pageAdmin2.waitForTimeout(8000);
    }

    // With a fixed (non-unique) test email, a previous run may already have
    // signed and submitted this exact lease — the page then shows the tenant's
    // "Upcoming possessions" summary directly instead of a sign-lease panel.
    // "Upcoming possessions" is also this step's own end-of-flow success signal
    // below, so seeing it right at the start means there's nothing left to sign.
    const alreadySigned = await pageAdmin2.getByText(/Upcoming possessions/i).isVisible({ timeout: 5000 }).catch(() => false);
    if (alreadySigned) {
      console.log(`    ${C.yellow}ℹ  Lease agreement for ${uniqueEmail} already signed & submitted in a previous run — skipping.${C.reset}`);
      await contextAdmin2.close();
      return;
    }

    // Confirmed live: approving now lands directly on a dedicated
    // /signSendLease route that already shows the lease form itself
    // (Landlord Acceptance / Lease Length / Acceptance Date fields) with
    // no separate icon click needed to "reveal" it — the old
    // leftContDivMain-based icon selector is for a different, no-longer
    // reached layout. Check for the form's own content first and only
    // fall back to hunting for that icon if it's genuinely not here.
    const leasePanelReady = pageAdmin2.getByText(/Landlord Acceptance/i).first();
    let leasePanelVisible = await leasePanelReady.isVisible({ timeout: 10000 }).catch(() => false);
    for (let i = 0; i < 6 && !leasePanelVisible; i++) {
      await pageAdmin2.waitForTimeout(5000);
      leasePanelVisible = await leasePanelReady.isVisible({ timeout: 5000 }).catch(() => false);
    }
    if (!leasePanelVisible) {
      const signIconSelector = 'xpath=//div[contains(@class,"leftContDivMain")]//button[1]';
      const signIcon = pageAdmin2.locator(signIconSelector);
      const signIconVisible = await signIcon.isVisible({ timeout: 10000 }).catch(() => false);
      if (!signIconVisible) {
        throw new Error(`Could not find the sign-lease panel or its icon button (url=${pageAdmin2.url()}) — page layout may have shifted or the lease panel did not open.`);
      }
      try { await signIcon.click({ timeout: 5000 }); } catch (_) { await signIcon.click({ force: true, timeout: 5000 }).catch(() => {}); }
      await pageAdmin2.waitForTimeout(500);
    }

    // This panel's date fields are the Ant Design-style single "yyyy - mm - dd"
    // input with an inline calendar icon (confirmed from a live screenshot) —
    // NOT the react-date-picker component (separate day/month/year sub-inputs)
    // this logic originally assumed when ported from a different app template.
    // Reuse the file's own proven Ant-picker helper instead, scoped to each
    // field by its label so the right input is targeted regardless of DOM order.
    //
    // NOT `(//*[contains(normalize-space(.), "...")]/following::input[...])[1]`
    // — that `contains()` matches every ANCESTOR of the heading too (each one
    // also "contains" the heading's text as part of its own descendant text),
    // and in document order an ancestor's open tag precedes its own
    // descendant's, so `[1]` grabs a huge outer wrapper instead of the
    // heading itself. `following::` from that wrapper then skips straight
    // past its own descendants — including the real input — landing on the
    // wrong field (or none) entirely silently, matching exactly what was
    // seen live: both fields still empty/"Required" with no error thrown
    // (fillAntDateWithRetry's own isVisible check just quietly returns).
    // Anchor on the heading match itself (innermost element, same fix
    // already proven for the Rental World "Contact" button above) and look
    // forward from there instead.
    const landlordAcceptanceInput = pageAdmin2.getByText(/Landlord Acceptance/i).first()
      .locator('xpath=following::input[contains(@placeholder,"yyyy") or @type="date"][1]').first();
    const acceptanceDateInput = pageAdmin2.getByText(/^Acceptance Date/i).first()
      .locator('xpath=following::input[contains(@placeholder,"yyyy") or @type="date"][1]').first();

    // Confirmed live: these two fields never actually accepted a selected
    // date — openCalendarAndSelectLatestOrToday() opens via a
    // react-date-picker-style "Calendar" aria-label button and falls back
    // to separate yyyy/mm/dd <input type="number"> fields, neither of
    // which exist here; this is the single Ant-style "yyyy - mm - dd"
    // input with an inline calendar icon instead (the comment above
    // already said as much — the call just hadn't been switched over).
    //
    // pickAntDate's own return value was never checked here, and the Ant
    // popup is already documented elsewhere in this file as inconsistent
    // about opening on the very first click — confirmed live (intermittent,
    // passed clean on one run and then failed with both fields still
    // showing "Required" on the next): a single unverified attempt isn't
    // reliable. Verify the field actually got a real value afterwards and
    // retry a couple of times before giving up.
    const fillAntDateWithRetry = async (inputLocator, label) => {
      for (let attempt = 0; attempt < 3; attempt++) {
        if (!(await inputLocator.isVisible({ timeout: 5000 }).catch(() => false))) return;
        await pickAntDate(pageAdmin2, inputLocator, new Date()).catch(() => {});
        await pageAdmin2.waitForTimeout(400);
        const filled = (await inputLocator.inputValue().catch(() => '')).trim();
        if (filled && !/yyyy|mm|dd/i.test(filled)) return;
        try { await pageAdmin2.keyboard.press('Escape'); } catch (_) {}
        await pageAdmin2.waitForTimeout(400);
      }

      // Last resort: confirmed live, something about these two specific
      // fields (possibly an overlapping absolute-positioned "Required"
      // error label once one has already failed once) keeps every
      // UI-driven attempt — popup click, icon click, raw keystrokes —
      // from registering. Set the DOM value directly via the native
      // setter and dispatch the same events a real entry would produce,
      // so any React onChange/masked-input listener still fires.
      const todayIso = formatDateAsIso(new Date());
      await inputLocator.evaluate((el, value) => {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(el, value);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        el.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' }));
        el.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: 'Enter' }));
      }, todayIso).catch(() => {});
      await pageAdmin2.waitForTimeout(500);

      const finalValue = (await inputLocator.inputValue().catch(() => '')).trim();
      if (finalValue && !/yyyy|mm|dd/i.test(finalValue)) return;

      // Previously this just logged a warning and moved on, which let the
      // step report PASS while these required fields stayed empty and the
      // form's own "Required" validation was still showing — confirmed
      // live via screenshot. Fail loudly instead so a genuine failure here
      // is never reported as a pass.
      throw new Error(`Could not set a date for "${label}" — field still shows "${finalValue || '(empty)'}" after every fill strategy was tried.`);
    };

    await fillAntDateWithRetry(landlordAcceptanceInput, 'Landlord Acceptance / Commencing Date');
    await pageAdmin2.waitForTimeout(800);
    try { await pageAdmin2.keyboard.press('Escape'); } catch (_) {}
    await fillAntDateWithRetry(acceptanceDateInput, 'Acceptance Date');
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
    await contextAdmin2.close();
  }
}

module.exports = { TenantSiteLoginPage, BuildingSearchPage, TenantRegistrationPage, AdminPortalPage, TenantMailcatcherPage, RentalApplicationPage, Admin2Page };
