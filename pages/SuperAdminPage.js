// Page objects for the super-admin "Delete Deactivated Buildings" flow.
// This runs against sadmin.mondofi.co, a separate login/domain from the
// tenant-facing suites (Rental/Carshare), so it gets its own page module.

class SuperAdminLoginPage {
  constructor(page) {
    this.page = page;
  }

  async goto(url) {
    await this.page.goto(url, { waitUntil: 'domcontentloaded' });
  }

  async login(email, password) {
    await this.page.fill('xpath=//input[@placeholder="Email ID"]', email);
    await this.page.fill('xpath=//input[@placeholder="Password"]', password);
    await this.page.click('xpath=//button[@type="Submit"]');
    await this.page.waitForLoadState('networkidle');
    await this.page.waitForTimeout(2000);
  }
}

class BuildingsPage {
  constructor(page) {
    this.page = page;
  }

  get buildingsTab()            { return this.page.locator('a, span, button').filter({ hasText: /^Buildings$/ }).first(); }
  get deactivatedBuildingsTab() { return this.page.locator('a, span, button').filter({ hasText: /^Deactivated Buildings$/ }).first(); }
  get noDataMessage()           { return this.page.locator('h5, h6, p').filter({ hasText: /No data found/i }).first(); }
  get deactivateButton()        { return this.page.locator('button').filter({ hasText: /De.?Activate/i }).first(); }
  get deleteButton()            { return this.page.locator('button').filter({ hasText: /^Delete$/i }).first(); }
  get confirmYesButton()        { return this.page.locator('button').filter({ hasText: /^Yes$/i }).first(); }

  // Same "first row with a View button" locator used for both the active
  // and deactivated building lists in the original script.
  firstViewButton() {
    return this.page.getByRole('row')
      .filter({ has: this.page.getByRole('button', { name: /^View$/ }) })
      .first()
      .getByRole('button', { name: /^View$/ });
  }

  async openBuildingsTab() {
    await this.buildingsTab.waitFor({ state: 'visible', timeout: 10000 });
    await this.buildingsTab.click();
    await this.page.waitForLoadState('networkidle');
    await this.page.waitForTimeout(3000);
  }

  async openFirstBuildingView() {
    const viewBtn = this.firstViewButton();
    await viewBtn.waitFor({ state: 'visible', timeout: 20000 });
    await viewBtn.scrollIntoViewIfNeeded();
    await this.page.waitForTimeout(1500);
    await viewBtn.hover();
    await this.page.waitForTimeout(1000);
    await viewBtn.click();
    await this.page.waitForLoadState('networkidle');
    await this.page.waitForTimeout(3000);
  }

  async isNoDataShown() {
    return this.noDataMessage.isVisible({ timeout: 3000 }).catch(() => false);
  }

  async goBackToList() {
    await this.page.goBack();
    await this.page.waitForLoadState('networkidle');
    await this.page.waitForTimeout(2000);
  }

  async deactivateCurrentBuilding() {
    await this.deactivateButton.waitFor({ state: 'visible', timeout: 15000 });
    await this.page.waitForTimeout(1000);
    await this.deactivateButton.click();

    await this.confirmYesButton.waitFor({ state: 'visible', timeout: 10000 });
    await this.page.waitForTimeout(500);
    await this.confirmYesButton.click();
    await this.page.waitForLoadState('networkidle');
    await this.page.waitForTimeout(2000);
  }

  async openDeactivatedBuildingsTab() {
    await this.deactivatedBuildingsTab.waitFor({ state: 'visible', timeout: 10000 });
    await this.deactivatedBuildingsTab.click();
    await this.page.waitForLoadState('networkidle');
    await this.page.waitForTimeout(3000);
  }

  // Returns false (without throwing) when no deactivated row has a View
  // button yet, matching the original's silent "continue" guard.
  async tryOpenFirstDeactivatedBuildingView() {
    const viewBtn = this.firstViewButton();
    if (!(await viewBtn.isVisible({ timeout: 8000 }).catch(() => false))) return false;

    await viewBtn.scrollIntoViewIfNeeded();
    await this.page.waitForTimeout(1500);
    await viewBtn.hover();
    await this.page.waitForTimeout(1000);
    await viewBtn.click();
    await this.page.waitForLoadState('networkidle');
    await this.page.waitForTimeout(3000);
    return true;
  }

  async deleteCurrentBuilding() {
    await this.deleteButton.waitFor({ state: 'visible', timeout: 10000 });
    await this.page.waitForTimeout(1000);
    await this.deleteButton.click();

    await this.confirmYesButton.waitFor({ state: 'visible', timeout: 10000 });
    await this.page.waitForTimeout(500);
    await this.confirmYesButton.click();
    await this.page.waitForLoadState('networkidle');
    await this.page.waitForTimeout(2000);
  }
}

module.exports = { SuperAdminLoginPage, BuildingsPage };
