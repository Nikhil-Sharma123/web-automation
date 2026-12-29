// Page objects for the ClickCarshare suite. Locators and actions live here;
// the spec file keeps the step sequencing, console output, and assertions.
//
// The login flow (goto/login/loginDaa/selectBuildingIfPrompted) is the same
// sequence as pages/RentalPage.js's RentalLoginPage - kept as its own copy
// here (matching how the original spec files duplicated it) rather than a
// shared import, so a change to one suite's login can't affect the other.

class CarshareLoginPage {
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

  // Mirrors the original three-way check exactly, including that
  // waitForURL resolves to undefined (falsy) on success - so this was
  // already effectively just "hasApplicationsLink || hasLogo" in the
  // original code. Preserved as-is rather than "fixed" during the refactor.
  async hasReachedCarshare() {
    const reachedCarshare = await this.page.waitForURL(/\/auth\/carshare/, { timeout: 10000 }).catch(() => false);
    const hasApplicationsLink = await this.page.getByRole('link', { name: /Applications/i }).first()
      .isVisible({ timeout: 10000 }).catch(() => false);
    const hasLogo = await this.page.locator("//img[@alt='logoimage']").isVisible({ timeout: 10000 }).catch(() => false);
    return !!(reachedCarshare || hasApplicationsLink || hasLogo);
  }
}

class CarshareDashboardPage {
  constructor(page) {
    this.page = page;
  }

  navLink(name) {
    return this.page.locator(`//a[normalize-space()='${name}']`);
  }

  tabLink(name) {
    return this.page.locator(`//nav[@class='nav nav-tabs']//a[@role='tab'][normalize-space()='${name}']`);
  }

  async clickNavLink(name) {
    await this.navLink(name).click();
    await this.page.waitForLoadState('domcontentloaded');
  }

  get deniedApplicationsTab() { return this.page.locator("a[data-rb-event-key='denied']"); }
  async openApplications() {
    await this.navLink('Applications').click();
    await this.page.waitForLoadState('domcontentloaded');
    await this.page.locator("a[data-rb-event-key='rejected']").click();
    await this.page.waitForLoadState('domcontentloaded');
    await this.page.locator("a[data-rb-event-key='denied']").click();
    await this.page.waitForLoadState('domcontentloaded');
  }

  get deactivatedDriversTab() { return this.page.locator("a[data-rb-event-key='deactivated']"); }
  async openDrivers() {
    await this.navLink('Drivers').click();
    await this.page.waitForLoadState('domcontentloaded');
    await this.page.locator("a[data-rb-event-key='suspended']").click();
    await this.page.waitForLoadState('domcontentloaded');
    await this.page.locator("a[data-rb-event-key='deactivated']").click();
    await this.page.waitForLoadState('domcontentloaded');
  }

  async openFeesChain() {
    const names = ['Service Fees', 'Tax', 'Fees', 'Late Fees', 'Open Return Fees', 'Inspection'];
    for (const name of names) {
      await this.navLink(name).click();
      await this.page.waitForLoadState('domcontentloaded');
    }
  }

  get deactivatedUsersLink() { return this.page.locator("//a[contains(normalize-space(),'Deactivated')]"); }
  async openUsers() {
    await this.page.locator("//a[@href='/auth/users']").click();
    await this.page.waitForLoadState('domcontentloaded');
    await this.page.locator("a[data-rb-event-key='all']").click();
    await this.page.waitForLoadState('domcontentloaded');
    await this.page.locator("//a[contains(normalize-space(),'Deactivated')]").click();
    await this.page.waitForLoadState('domcontentloaded');
  }

  get manageToggle() {
    return this.page.locator("//div[contains(@class,'mr-auto newMrAuto navbar-nav')]//div[1]//div[1]//div[1]//a[1]");
  }
  async openManageFlow() {
    await this.manageToggle.click();
    await this.navLink('Administrators').click();
    await this.page.waitForLoadState('domcontentloaded');
    await this.navLink('Admin Roles').click();
    await this.page.waitForLoadState('domcontentloaded');
    await this.manageToggle.click();
    await this.navLink('Set Up').click();
    await this.page.waitForLoadState('domcontentloaded');
    await this.manageToggle.click();
    await this.navLink('MoPoints').click();
    await this.page.waitForLoadState('domcontentloaded');
    await this.navLink('Settings').click();
    await this.page.waitForLoadState('domcontentloaded');
    await this.manageToggle.click();
    await this.navLink('Mobile App URLs').click();
    await this.page.waitForLoadState('domcontentloaded');
  }

  async openInboxFlow() {
    await this.navLink('Inbox').click();
    await this.page.waitForLoadState('domcontentloaded');
    await this.tabLink('Contacts').click();
    await this.page.waitForLoadState('domcontentloaded');
    await this.tabLink('AGENTS').click();
    await this.page.waitForLoadState('domcontentloaded');
    await this.tabLink('DAA').click();
    await this.page.waitForLoadState('domcontentloaded');
    await this.tabLink('Former Users').click();
    await this.page.waitForLoadState('domcontentloaded');
  }

  get viewToggle() {
    return this.page.locator(
      "//body/div[@id='root']/div[@class='publicArea__content_main carshare_only']/div[@class='customLogedHeader']" +
      "/nav[@class='navbar navbar-expand-lg navbar-light fixed-top']/div[@id='responsive-navbar-nav']" +
      "/div[@class='mr-auto newMrAuto navbar-nav']/div[2]/div[1]/div[1]/a[1]"
    );
  }
  get userAppUsageHeading() { return this.page.locator('text=User App Usage Reports'); }
  async openViewUserAppUsage() {
    await this.viewToggle.click();
    await this.navLink('User App Usage').click();
    await this.page.waitForLoadState('domcontentloaded');
  }

  get logo() { return this.page.locator("//img[@alt='logoimage']"); }
  async openDashboardViaLogo() {
    await this.logo.click();
    await this.page.waitForLoadState('domcontentloaded');
  }
}

module.exports = { CarshareLoginPage, CarshareDashboardPage };
