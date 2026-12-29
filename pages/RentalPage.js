// Page objects for the ClickRental suite. Locators and actions live here;
// the spec file keeps the step sequencing, console output, and assertions.

class RentalLoginPage {
  constructor(page) {
    this.page = page;
  }

  async goto(baseUrl) {
    await this.page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await this.page.waitForLoadState('networkidle').catch(() => {});
  }

  async login(userName, password) {
    await this.page.locator("//input[@placeholder='User Name']").fill(userName);
    await this.page.locator("//input[@placeholder='Password']").fill(password);
    await this.page.locator("//button[@type='submit']").click();
    await this.page.waitForLoadState('networkidle').catch(() => {});
  }

  async loginDaa(email, password) {
    await this.page.locator("//a[@href='/login']").click();
    await this.page.waitForLoadState('domcontentloaded');
    await this.page.locator("//input[@placeholder='Email ID']").fill(email);
    await this.page.locator("//input[@placeholder='Password']").fill(password);
    await this.page.locator("//button[@type='submit']").click();
    await this.page.waitForLoadState('networkidle').catch(() => {});
  }

  // After DAA login, the app sometimes prompts for a building via a native
  // <select> and sometimes via a custom react-select dropdown. Handles both,
  // matching the original inline branching exactly.
  async selectBuildingIfPrompted() {
    await this.page.locator('.spinnerMainDiv').waitFor({ state: 'hidden', timeout: 15000 }).catch(() => {});

    const nativeSelectVisible = await this.page.locator('select').first().isVisible().catch(() => false);
    if (nativeSelectVisible) {
      await this.page.locator('select').first().selectOption({ index: 1 });
      await this.page.locator("//button[normalize-space()='Continue']").click();
      await this.page.waitForLoadState('networkidle').catch(() => {});
      return;
    }

    const dropdown = this.page.locator("//div[contains(@class,'Select RemoveLine__value-container')]").first();
    if (await dropdown.isVisible().catch(() => false)) {
      await dropdown.click({ timeout: 10000 });
      await this.page.locator("//div[@id='react-select-2-option-0']").click().catch(() => {});
      await this.page.locator("//div[@class='common_L_Red_Btn']/button").click().catch(() => {});
      await this.page.waitForLoadState('networkidle').catch(() => {});
    }
  }

  get dashboardLink() {
    return this.page.locator("//a[normalize-space()='Dashboard']");
  }
}

class RentalDashboardPage {
  constructor(page) {
    this.page = page;
  }

  get dashboardLink()  { return this.page.locator("//a[normalize-space()='Dashboard']"); }
  get applicantsLink() { return this.page.locator("//a[normalize-space()='Applicants']"); }
  get tenantsLink()    { return this.page.locator("//a[contains(@href,'/auth/tenant')]"); }

  get navTabs()      { return this.page.locator("//nav[@class='nav nav-tabs']"); }
  get navTabItems()  { return this.page.locator("//nav[@class='nav nav-tabs']//a[@role='tab']"); }

  get manageMenuTrigger() { return this.page.locator("//*[normalize-space()='Manage']").first(); }
  manageMenuItem(item) {
    return this.page.locator(`//div[contains(@class,'dropdown-menu show')]//a[normalize-space()='${item}']`);
  }

  get inboxLink()    { return this.page.locator("//a[normalize-space()='Inbox']"); }
  get inboxHeading() { return this.page.locator('text=Inbox').first(); }

  get issuesLink()    { return this.page.locator("//a[normalize-space()='Issues']"); }
  get issuesHeading() { return this.page.locator('text=Issues').first(); }

  get viewLink()      { return this.page.locator("//a[contains(normalize-space(),'View')]").first(); }
  get financialLink() { return this.page.locator("//a[contains(normalize-space(),'Financial')]").first(); }
  get dropdownMenuItems() { return this.page.locator("//div[contains(@class,'dropdown-menu show')]//a"); }

  get carShareLink()    { return this.page.locator("//a[normalize-space()='Car Share']"); }
  get carShareHeading() { return this.page.locator('text=Car Share').first(); }

  async openDashboard() {
    await this.dashboardLink.click();
    await this.page.waitForLoadState('domcontentloaded');
  }

  async cycleTabs() {
    const count = await this.navTabItems.count();
    for (let i = 0; i < count; i++) {
      await this.navTabItems.nth(i).click();
      await this.page.waitForLoadState('domcontentloaded');
    }
  }

  async openApplicants() {
    await this.applicantsLink.click();
    await this.page.waitForLoadState('domcontentloaded');
  }

  async openTenants() {
    await this.tenantsLink.click();
    await this.page.waitForLoadState('domcontentloaded');
  }

  async openManageItem(item) {
    await this.manageMenuTrigger.click({ timeout: 10000 });
    await this.manageMenuItem(item).click();
    await this.page.waitForLoadState('domcontentloaded');
  }

  async openInbox() {
    await this.inboxLink.click();
    await this.page.waitForLoadState('domcontentloaded');
  }

  async openIssues() {
    await this.issuesLink.click();
    await this.page.waitForLoadState('domcontentloaded');
  }

  // "View" and "Financial" open a top-level link that may itself reveal a
  // dropdown; when it does, the first item is selected (matches original).
  async openViewMenu() {
    await this.viewLink.click({ timeout: 10000 });
    await this.page.waitForLoadState('domcontentloaded');
    const count = await this.dropdownMenuItems.count().catch(() => 0);
    if (count > 0) {
      await this.dropdownMenuItems.first().click();
      await this.page.waitForLoadState('domcontentloaded');
    }
  }

  async openFinancialMenu() {
    await this.financialLink.click({ timeout: 10000 });
    await this.page.waitForLoadState('domcontentloaded');
    const count = await this.dropdownMenuItems.count().catch(() => 0);
    if (count > 0) {
      await this.dropdownMenuItems.first().click();
      await this.page.waitForLoadState('domcontentloaded');
    }
  }

  async openCarShare() {
    await this.carShareLink.click();
    await this.page.waitForLoadState('domcontentloaded');
  }
}

module.exports = { RentalLoginPage, RentalDashboardPage };
