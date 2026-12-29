// Date / calendar helpers specific to Tenant.spec.js. These are a separate,
// more Ant-Design-aware rewrite of the date-picker logic — NOT the same
// implementation as ../pages/calendarHelpers.js (used by IntellTenant.spec.js),
// despite some shared function names. Do not mix the two modules' same-named
// exports into one file. formatDateAsIso and waitForNoOverlay ARE byte-identical
// between the two source files, so this module reuses calendarHelpers.js's
// formatDateAsIso directly rather than duplicating it a third time.
const { formatDateAsIso } = require('./calendarHelpers');

async function getOpenCalendarPopup(page) {
  return page.locator(
    '.react-calendar, .react-datepicker, .ant-picker-dropdown, .ant-picker-panel, .MuiPickersPopper-root, [role="grid"], [role="dialog"]:has(td), [role="dialog"]:has(button:text-matches("^[0-9]{1,2}$"))'
  ).filter({ visible: true }).last();
}

async function isCalendarPopupOpen(page) {
  return (await getOpenCalendarPopup(page).then(p => p.count())) > 0;
}

async function clickVisibleCalendarDay(page, dayNumber) {
  const dayString = String(dayNumber);
  const popup = await getOpenCalendarPopup(page);
  if ((await popup.count()) === 0) return false;

  const selectors = [
    // Ant Design's day text can repeat across the leading/trailing neighboring-month
    // cells (e.g. "27" appears both in trailing-July and in-August rows) — these
    // precise, unambiguous selectors must be tried before the generic text-match ones.
    `.ant-picker-cell-today.ant-picker-cell-in-view:not(.ant-picker-cell-disabled) .ant-picker-cell-inner`,
    `.react-calendar__tile--now:not([disabled]):not(.react-calendar__tile--disabled)`,
    `xpath=.//button[not(@disabled) and normalize-space(.)="${dayString}"]`,
    `xpath=.//td[contains(@class,"in-view") and not(contains(@class,"disabled"))]//*[normalize-space(text())="${dayString}"]`,
    `xpath=.//td[not(contains(@class,"disabled"))]//*[normalize-space(text())="${dayString}"]`,
    `xpath=.//div[not(contains(@class,"disabled")) and normalize-space(.)="${dayString}"]`,
    `xpath=.//*[@role="gridcell" and not(contains(@aria-disabled,"true")) and normalize-space(.)="${dayString}"]`,
    `xpath=.//button[contains(@class,"react-datepicker__day") and not(contains(@class,"--outside-month")) and normalize-space(.)="${dayString}"]`,
  ];
  for (const selector of selectors) {
    const locator = popup.locator(selector).filter({ visible: true });
    if (await locator.count() > 0) {
      await locator.first().scrollIntoViewIfNeeded();
      await page.waitForTimeout(200);
      await locator.first().click({ force: true });
      await page.waitForTimeout(300);
      return true;
    }
  }
  return false;
}

async function clickLatestAvailableCalendarDay(page) {
  const popup = await getOpenCalendarPopup(page);
  if ((await popup.count()) === 0) return false;

  const enabledDaySelectors = [
    '.react-calendar__month-view__days__day:not([disabled]):not(.react-calendar__tile--disabled):not(.react-calendar__month-view__days__day--neighboringMonth)',
    'button.react-datepicker__day:not(.react-datepicker__day--disabled):not(.react-datepicker__day--outside-month)',
    'td.ant-picker-cell.ant-picker-cell-in-view:not(.ant-picker-cell-disabled) .ant-picker-cell-inner',
    '[role="gridcell"]:not([aria-disabled="true"])',
  ];
  for (const selector of enabledDaySelectors) {
    const locator = popup.locator(selector).filter({ visible: true });
    const count = await locator.count();
    if (count > 0) {
      const latest = locator.last();
      await latest.scrollIntoViewIfNeeded();
      await page.waitForTimeout(200);
      await latest.click({ force: true });
      await page.waitForTimeout(300);
      return true;
    }
  }
  return false;
}

// For Ant Design date inputs that reject direct typing (readonly, popup-only —
// confirmed live: .fill() silently left the field showing its placeholder) and
// need an ARBITRARY date, not just "today"/"latest available". Drills into the
// popup's year panel via its header button, rather than paging back
// month-by-month, so it can reach a birthdate decades in the past cheaply.
async function pickAntDate(page, inputLocator, targetDate) {
  await inputLocator.scrollIntoViewIfNeeded();
  await inputLocator.click({ force: true });
  await page.waitForTimeout(500);

  // Reuse the file's own broad, already-proven popup detector (covers
  // react-calendar / react-datepicker / Ant / MUI / generic role=grid) instead
  // of guessing at one specific library's class names — an Ant-only check here
  // previously matched nothing at all if this particular picker uses a
  // different popup implementation, silently leaving the field unfilled.
  if (!(await isCalendarPopupOpen(page))) {
    await inputLocator.click({ force: true });
    await page.waitForTimeout(500);
  }
  if (!(await isCalendarPopupOpen(page))) {
    // Clicking the text-entry area of the input doesn't open a popup for some
    // of this app's date fields — confirmed live (a field kept accepting typed
    // digits into the DOM without the picker's own state ever registering it,
    // so the surrounding form still failed validation on submit even though
    // the input visually showed a value). A real user would click the small
    // calendar icon at the input's right edge instead — try that directly.
    const box = await inputLocator.boundingBox().catch(() => null);
    if (box) {
      await page.mouse.click(box.x + box.width - 12, box.y + box.height / 2);
      await page.waitForTimeout(500);
    }
  }
  if (!(await isCalendarPopupOpen(page))) return false;
  const popup = await getOpenCalendarPopup(page);

  const targetYear  = targetDate.getFullYear();
  const targetMonth = targetDate.getMonth(); // 0-indexed
  const targetDay   = targetDate.getDate();
  const monthNames  = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  // Fast path: when the target is today, Ant's own "Today" shortcut link at
  // the bottom of the popup sidesteps month navigation entirely — confirmed
  // live the popup can default to opening on some OTHER reference month (e.g.
  // the previous month) rather than the current one, leaving every visible
  // cell disabled/wrong-month until paged forward.
  const now = new Date();
  const isToday = targetYear === now.getFullYear() && targetMonth === now.getMonth() && targetDay === now.getDate();
  if (isToday) {
    const todayLink = popup.getByText(/^today$/i).first();
    if (await todayLink.isVisible({ timeout: 1500 }).catch(() => false)) {
      await todayLink.click({ force: true }).catch(() => {});
      await page.waitForTimeout(300);
      const filled = (await inputLocator.inputValue().catch(() => '')).trim();
      if (filled && !/yyyy|mm|dd/i.test(filled)) return true;
    }
  }

  // Strategy 1: react-datepicker-style <select> dropdowns for year/month.
  const yearSelect = popup.locator('select[class*="year" i], select[aria-label*="year" i]').first();
  if (await yearSelect.isVisible({ timeout: 1500 }).catch(() => false)) {
    await yearSelect.selectOption(String(targetYear)).catch(() => {});
    const monthSelect = popup.locator('select[class*="month" i], select[aria-label*="month" i]').first();
    if (await monthSelect.isVisible({ timeout: 1500 }).catch(() => false)) {
      await monthSelect.selectOption({ index: targetMonth }).catch(() => {});
    }
    await page.waitForTimeout(300);
  } else {
    // Strategy 2: clickable header showing the year (Ant .ant-picker-year-btn,
    // or any header button/element whose text is just a 4-digit year) — click
    // it to drill into a year-grid view, then page backward until the target
    // year is visible, then repeat one level down for the month.
    const yearBtn = popup.locator('.ant-picker-year-btn, button, [role="button"]').filter({ hasText: /^\d{4}$/ }).first();
    if (await yearBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
      await yearBtn.click();
      await page.waitForTimeout(300);

      for (let i = 0; i < 15; i++) {
        const yearCell = popup.locator('.ant-picker-cell-in-view, td, [role="gridcell"]')
          .filter({ hasText: new RegExp(`^${targetYear}$`) }).first();
        if (await yearCell.isVisible({ timeout: 1000 }).catch(() => false)) {
          await yearCell.click();
          break;
        }
        const prevBtn = popup.locator(
          '.ant-picker-header-super-prev-btn, .ant-picker-header-prev-btn, [aria-label*="previous" i], [aria-label*="prev" i]'
        ).first();
        if (await prevBtn.isVisible({ timeout: 1000 }).catch(() => false)) await prevBtn.click();
        await page.waitForTimeout(200);
      }
      await page.waitForTimeout(300);

      const monthCell = popup.locator('.ant-picker-cell-in-view, td, [role="gridcell"]')
        .filter({ hasText: new RegExp(monthNames[targetMonth], 'i') }).first();
      if (await monthCell.isVisible({ timeout: 2000 }).catch(() => false)) {
        await monthCell.click();
        await page.waitForTimeout(300);
      }
    }
  }

  // Every alternative must exclude .ant-picker-cell-disabled, not just
  // [aria-disabled="true"] — confirmed live: an adjacent-month overflow cell
  // showing the same day number ("30", from the previous month) carried
  // ant-picker-cell-disabled but no aria-disabled attribute, so the generic
  // td/gridcell fallbacks matched it anyway, and .first() picked that
  // disabled, wrong-month cell over the real in-view one (which appears later
  // in the grid), hanging on an unclickable element for the full timeout.
  const dayCell = popup.locator(
    '.ant-picker-cell-in-view:not(.ant-picker-cell-disabled), td:not([aria-disabled="true"]):not(.ant-picker-cell-disabled), [role="gridcell"]:not([aria-disabled="true"]):not(.ant-picker-cell-disabled)'
  ).filter({ hasText: new RegExp(`^${targetDay}$`) }).first();
  if (await dayCell.isVisible({ timeout: 3000 }).catch(() => false)) {
    await dayCell.click();
    return true;
  }

  // Last resort: type the date via real keystrokes. This is deliberately NOT
  // .fill() — .fill() sets the DOM value directly and dispatches a generic
  // input/change event, which a controlled/masked date field can silently
  // ignore (confirmed live: it left the field showing its placeholder,
  // unchanged); actual keydown/keypress events per character are more likely
  // to be picked up by the field's own input mask.
  //
  // Digits only, no "-" separators: this field auto-advances between its
  // yyyy/mm/dd segments as digits are typed, and feeding it the literal "-"
  // characters from an ISO string throws that segment tracking off — confirmed
  // live, typing "1995-05-25" landed as year=1995, month=<empty>, day=05
  // (the dashes ate keystrokes instead of advancing the segment cleanly).
  try {
    await inputLocator.click({ force: true });
    const digitsOnly = formatDateAsIso(targetDate).replace(/\D/g, '');
    await page.keyboard.type(digitsOnly, { delay: 80 });
    await page.keyboard.press('Enter');
    await page.waitForTimeout(300);
    const nowFilled = (await inputLocator.inputValue().catch(() => '')).trim();
    if (nowFilled && !nowFilled.includes('mm') && !nowFilled.includes('dd') && !nowFilled.includes('yyyy')) return true;
  } catch (_) {}
  return false;
}

async function openCalendarAndSelectLatestOrToday(page, inputLocator) {
  const today = new Date();
  const opener = page.locator(
    '.react-date-picker__calendar-button, button[aria-label="Calendar" i], button[aria-label*="calendar" i]'
  ).filter({ visible: true }).first();
  const clickTarget = (await opener.count()) > 0 ? opener : inputLocator;

  await clickTarget.scrollIntoViewIfNeeded();
  await clickTarget.click({ force: true });
  await page.waitForTimeout(800);

  if (!(await isCalendarPopupOpen(page))) {
    await inputLocator.click({ force: true });
    await page.waitForTimeout(800);
  }

  if (process.env.DEBUG_CALENDAR) {
    const debugInfo = await page.evaluate(() => {
      const isVisible = el => !!(el.offsetParent || el.getClientRects().length);
      return Array.from(document.querySelectorAll('div,section,ul,table'))
        .filter(el => isVisible(el) && /calendar|datepicker|day-?picker|rdp/i.test(el.className || ''))
        .slice(0, 15)
        .map(el => ({ tag: el.tagName, class: el.className, childCount: el.children.length }));
    });
    console.log('CALENDAR_DEBUG', JSON.stringify(debugInfo));
  }

  if (await clickVisibleCalendarDay(page, today.getDate())) {
    if (!(await isCalendarPopupOpen(page))) return;
  }
  if (await clickLatestAvailableCalendarDay(page)) {
    if (!(await isCalendarPopupOpen(page))) return;
  }

  // react-date-picker style: yyyy/mm/dd are separate <input type="number"> fields —
  // filling a full ISO string into any one of them throws ("Cannot type text into input[type=number]").
  const yyyyInput = page.locator('input[placeholder="yyyy" i]').filter({ visible: true }).first();
  if (await yyyyInput.count() > 0) {
    const mmInput = page.locator('input[placeholder="mm" i]').filter({ visible: true }).first();
    const ddInput = page.locator('input[placeholder="dd" i]').filter({ visible: true }).first();
    if (await mmInput.count() > 0) await mmInput.fill(String(today.getMonth() + 1).padStart(2, '0'));
    if (await ddInput.count() > 0) await ddInput.fill(String(today.getDate()).padStart(2, '0'));
    await yyyyInput.fill(String(today.getFullYear()));
    await yyyyInput.press('Tab');
    return;
  }

  const nativeDateInput = page.locator('input[type="date"]').filter({ visible: true }).first();
  if (await nativeDateInput.count() > 0) {
    await nativeDateInput.fill(formatDateAsIso(today));
    await nativeDateInput.press('Enter');
    return;
  }

  await page.keyboard.type(formatDateAsIso(today));
  await page.keyboard.press('Enter');
}

// Some embedded third-party widget on the rental-application page tries to load
// an iframe pointing at a Google search — confirmed via trace DOM snapshots
// (frame url literally "chrome-error://chromewebdata/") — Google refuses to be
// framed, so Chrome renders its own blank internal error page there instead.
// That error page then sits in a modal overlay (blank body, broken-image icon,
// X close button) on top of the real page content, blocking whatever's
// underneath (e.g. the disclosure's "I AGREE"/"Submit"). This is an app/
// environment-side issue with that embed, not something fixable here — just
// detect and dismiss it so the flow can continue.
async function dismissBrokenFrameOverlay(page) {
  const hasBrokenFrame = page.frames().some(f => f.url().startsWith('chrome-error://'));
  if (!hasBrokenFrame) return false;
  const candidates = [
    page.locator('[aria-label*="close" i]').filter({ visible: true }).first(),
    page.locator('button, span, div').filter({ hasText: /^[×✕xX]$/ }).filter({ visible: true }).first(),
  ];
  for (const candidate of candidates) {
    if (await candidate.isVisible({ timeout: 1000 }).catch(() => false)) {
      await candidate.click({ force: true }).catch(() => {});
      await page.waitForTimeout(500);
      break;
    }
  }
  try { await page.keyboard.press('Escape'); } catch (_) {}
  await page.waitForTimeout(300);
  return true;
}

module.exports = {
  getOpenCalendarPopup,
  isCalendarPopupOpen,
  clickVisibleCalendarDay,
  clickLatestAvailableCalendarDay,
  pickAntDate,
  openCalendarAndSelectLatestOrToday,
  dismissBrokenFrameOverlay,
};
