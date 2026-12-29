// Date / calendar helpers shared by IntellTenant.spec.js's multiple date-picker
// interactions (Pre-Application move-in date, Rental Application DOB/Supplementary
// dates, Lease Agreement dates). Extracted verbatim from the spec file; no logic
// changed from the original inline functions.

function formatDateAsIso(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

async function waitForNoOverlay(page, timeout = 15000) {
  const overlaySelectors = '.spinnerMainDiv, .spinner-border, .loading-overlay, .ant-spin, .overlay, .backdrop, .modal-backdrop';
  try {
    await page.waitForSelector(overlaySelectors, { state: 'hidden', timeout });
  } catch (_) {}
  await page.waitForTimeout(200);
}

async function closeCalendarPopup(page) {
  try {
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press('Escape');
      await page.waitForTimeout(120);
    }
  } catch (_) {}
  try { await page.locator('body').click({ position: { x: 1, y: 1 } }); } catch (_) {}
  try {
    const overlay = page.locator(
      '.react-calendar, .react-datepicker, .ant-picker-dropdown, .rc-picker-panel, .ant-picker-dropdown-container, .ant-picker-panel, .DayPicker, .date-picker, .datepicker, .calendar, .rdp, .rdp-month, .popup, .dropdown'
    ).filter({ visible: true }).first();
    if (await overlay.count() > 0) {
      const box = await overlay.boundingBox();
      if (box) {
        await page.mouse.click(Math.max(1, box.x - 8), Math.max(1, box.y - 8));
        await page.waitForTimeout(200);
      }
    }
  } catch (_) {}
  try { await page.keyboard.press('Escape'); } catch (_) {}
  await page.waitForTimeout(200);
}

async function clickVisibleCalendarDay(page, dayNumber) {
  const dayString = String(dayNumber);
  const selectors = [
    `xpath=//button[not(@disabled) and normalize-space(.)="${dayString}"]`,
    `xpath=//button[not(@disabled) and normalize-space(.)="${dayString}" and not(contains(@class,"react-datepicker__day--outside-month"))]`,
    `xpath=//td[not(contains(@class,"disabled")) and normalize-space(.)="${dayString}"]`,
    `xpath=//td[not(contains(@class,"disabled"))]//button[normalize-space(.)="${dayString}"]`,
    `xpath=//*[@role="gridcell" and not(contains(@aria-disabled,"true")) and normalize-space(.)="${dayString}"]`,
    `xpath=//*[@role="gridcell" and not(contains(@aria-disabled,"true"))]//button[normalize-space(.)="${dayString}"]`,
    `xpath=//div[contains(@class,"DayPicker-Day") and not(contains(@class,"disabled")) and normalize-space(.)="${dayString}"]`,
    `xpath=//div[not(contains(@class,"disabled")) and normalize-space(.)="${dayString}"]`,
    `xpath=//button[contains(@class,"react-datepicker__day") and not(contains(@class,"--outside-month")) and normalize-space(.)="${dayString}"]`,
    `.react-calendar__tile--now`,
    `.react-calendar__month-view__days__day:not(.react-calendar__month-view__days__day--disabled)`,
  ];
  for (const selector of selectors) {
    try {
      const locator = page.locator(selector).filter({ visible: true });
      if (await locator.count() > 0) {
        const match = locator.first();
        await match.scrollIntoViewIfNeeded();
        await page.waitForTimeout(200);
        await match.click({ force: true });
        try { await page.waitForSelector('.react-calendar, .react-datepicker, .ant-picker-dropdown, .rc-picker-panel', { state: 'hidden', timeout: 1000 }); } catch (_) {}
        await page.waitForTimeout(150);
        return true;
      }
    } catch (_) {}
  }
  return false;
}

async function clickLatestAvailableCalendarDay(page) {
  const calendarRoots = page.locator(
    '.react-calendar, .react-datepicker, .ant-picker-dropdown, .rc-picker-panel, .ant-picker-panel, .DayPicker, .date-picker, .datepicker, .calendar, .rdp, .rdp-month, .popup, .dropdown'
  ).filter({ visible: true });
  const scopes = [];
  if (await calendarRoots.count() > 0) scopes.push(calendarRoots.first());
  else scopes.push(page.locator('body'));

  const selectors = [
    'xpath=//td[not(contains(@class,"disabled")) and not(contains(@class,"ant-picker-cell-disabled")) and normalize-space(.)!=""]',
    'xpath=//td[not(contains(@class,"disabled")) and not(contains(@class,"ant-picker-cell-disabled"))]//button[not(@disabled)]',
    'xpath=//button[not(@disabled) and normalize-space(.)!=""]',
    'xpath=//div[not(contains(@class,"disabled")) and normalize-space(.)!=""]',
    '.react-calendar__month-view__days__day:not(.react-calendar__month-view__days__day--disabled)',
    'td.ant-picker-cell-in-view:not(.ant-picker-cell-disabled)',
    'td.ant-picker-cell:not(.ant-picker-cell-disabled):not(.ant-picker-cell-range-start):not(.ant-picker-cell-range-end)',
  ];

  for (const scope of scopes) {
    for (const selector of selectors) {
      try {
        const locator = scope.locator(selector).filter({ visible: true });
        const count   = await locator.count();
        if (count > 0) {
          for (let i = count - 1; i >= 0; i--) {
            const candidate = locator.nth(i);
            const text      = (await candidate.innerText()).trim();
            if (/^\d+$/.test(text)) {
              await candidate.scrollIntoViewIfNeeded();
              await page.waitForTimeout(150);
              await candidate.click({ force: true });
              try { await page.waitForSelector('.react-calendar, .react-datepicker, .ant-picker-dropdown, .rc-picker-panel', { state: 'hidden', timeout: 1000 }); } catch (_) {}
              await page.waitForTimeout(150);
              return true;
            }
          }
        }
      } catch (_) {}
    }
  }
  return false;
}

async function fillDateInputOrCalendar(page, locator, dateValue) {
  const visibleLocator = locator.filter({ visible: true }).first();
  if (await visibleLocator.count() === 0) return false;

  try {
    const tagName = await visibleLocator.evaluate(el => el.tagName.toLowerCase());
    if (tagName === 'input') {
      await visibleLocator.fill(dateValue);
      await visibleLocator.press('Enter');
      return true;
    }
  } catch (_) {}

  try {
    const innerInput = visibleLocator.locator('input').first();
    if (await innerInput.count() > 0 && await innerInput.isVisible().catch(() => false)) {
      await innerInput.fill(dateValue);
      await innerInput.press('Enter');
      return true;
    }
  } catch (_) {}

  try {
    await visibleLocator.click({ force: true }).catch(() => null);
    await page.waitForTimeout(300);
    const calendarBtn = visibleLocator.locator(
      '.react-date-picker__calendar-button, button[aria-label*="calendar" i], .ant-picker-icon, .ant-picker-input, button, svg'
    ).filter({ visible: true }).first();
    if (await calendarBtn.count() > 0) {
      try { await calendarBtn.click({ force: true }); } catch (_) {}
    }
    await page.waitForTimeout(800);
    const dayValue = Number(dateValue.split('-').pop());
    if (await clickVisibleCalendarDay(page, dayValue)) return true;
  } catch (_) {}

  try {
    const candidates = await page.locator('input[placeholder*="yyyy" i], input[type="date"], input[name*="date" i], input[id*="date" i]').all();
    for (const c of candidates) {
      try {
        await c.evaluate((el, val) => {
          el.focus();
          el.value = val;
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
          el.blur();
        }, dateValue);
        await page.waitForTimeout(150);
        return true;
      } catch (_) {}
    }
  } catch (_) {}

  return false;
}

async function selectDate(entryPage, baseSelector, dateValue = null) {
  const locator      = entryPage.locator(baseSelector).filter({ visible: true }).first();
  const locatorCount = await locator.count();
  if (locatorCount === 0) return false;

  if (dateValue) {
    const filled = await fillDateInputOrCalendar(entryPage, locator, dateValue);
    if (filled) { await closeCalendarPopup(entryPage); return true; }
  }

  try {
    await locator.click({ force: true });
    await entryPage.waitForTimeout(800);

    const calendarOpener = locator.locator(
      'button.react-date-picker__calendar-button, button[aria-label*="calendar" i], .ant-picker-icon, .ant-picker-input, svg'
    ).filter({ visible: true }).first();
    if (await calendarOpener.count() > 0 && await calendarOpener.isVisible().catch(() => false)) {
      await calendarOpener.click({ force: true });
      await entryPage.waitForTimeout(800);
    }

    const reactDatePickerButton = entryPage.locator('button.react-date-picker__calendar-button.react-date-picker__button').filter({ visible: true }).first();
    if (await reactDatePickerButton.count() > 0 && await reactDatePickerButton.isVisible().catch(() => false)) {
      await reactDatePickerButton.scrollIntoViewIfNeeded();
      await reactDatePickerButton.click({ force: true });
      await entryPage.waitForTimeout(1000);
    }

    const latestClicked = await clickLatestAvailableCalendarDay(entryPage);
    if (latestClicked) { await closeCalendarPopup(entryPage); return true; }

    const popupCount = await entryPage.locator(
      '.react-calendar, .react-datepicker, .ant-picker-dropdown, .rc-picker-panel, .ant-picker-panel, .DayPicker, .date-picker, .datepicker, .calendar, .rdp, .rdp-month, .popup, .dropdown'
    ).filter({ visible: true }).count();

    if (popupCount === 0) {
      const fallbackDate = formatDateAsIso(new Date(Date.now() + 14 * 24 * 60 * 60 * 1000));
      const directFilled = await fillDateInputOrCalendar(entryPage, locator, fallbackDate);
      if (directFilled) { await closeCalendarPopup(entryPage); return true; }
    }

    const today   = new Date();
    const clicked = await clickVisibleCalendarDay(entryPage, today.getDate());
    if (clicked) await closeCalendarPopup(entryPage);
    return clicked;
  } catch (_) {
    return false;
  }
}

module.exports = {
  formatDateAsIso,
  waitForNoOverlay,
  closeCalendarPopup,
  clickVisibleCalendarDay,
  clickLatestAvailableCalendarDay,
  fillDateInputOrCalendar,
  selectDate,
};
