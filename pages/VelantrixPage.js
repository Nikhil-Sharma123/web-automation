// Page objects for the Velantrix suite. Locators and actions live here;
// the spec file keeps the step sequencing, console output, and assertions.

class VelantrixLoginPage {
  constructor(page) {
    this.page = page;
  }

  async goto(baseUrl) {
    await this.page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await this.page.waitForLoadState('networkidle').catch(() => {});
  }

  async login(email, password, otp) {
    await this.page.locator('button:has-text("Login")').first().click();
    await this.page.waitForLoadState('domcontentloaded');

    await this.page.locator('input[name="email"]').fill(email);
    await this.page.locator('input[type="password"]').fill(password);
    await this.page.locator('button[type="submit"]').click();
    await this.page.waitForLoadState('networkidle').catch(() => {});

    await this.page.locator('input[name="otp"]').waitFor({ state: 'visible', timeout: 15000 });
    await this.page.locator('input[name="otp"]').fill(otp);
    await this.page.locator('button:has-text("Submit")').click();
    await this.page.waitForLoadState('networkidle').catch(() => {});
  }

  get dashboardButton() {
    return this.page.locator('button:has-text("Dashboard")');
  }
}

class VelantrixDashboardPage {
  constructor(page) {
    this.page = page;
  }

  navButton(name) { return this.page.locator(`button:has-text("${name}")`).first(); }
  get portfolioValueHeading() { return this.page.locator('text=Total Portfolio Value'); }
  get riskNoticeModal() { return this.page.locator('text=Risk Notice').first(); }

  async openModule(name) {
    await this.navButton(name).click();
    await this.page.waitForLoadState('domcontentloaded');
  }

  // P2P shows a one-time "Risk Notice" modal the first time it's opened.
  async dismissRiskNoticeIfPresent() {
    const modalAppeared = await this.riskNoticeModal
      .waitFor({ state: 'visible', timeout: 8000 }).then(() => true).catch(() => false);
    if (modalAppeared) {
      await this.page.locator('input[type="checkbox"]').first().check();
      await this.page.locator('button:has-text("Confirm")').click();
      await this.riskNoticeModal.waitFor({ state: 'hidden', timeout: 8000 }).catch(() => {});
    }
  }
}

module.exports = { VelantrixLoginPage, VelantrixDashboardPage };
