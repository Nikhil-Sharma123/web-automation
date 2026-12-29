// Page objects for the Free Demo building-creation flow, shared by
// FreeDemo.spec.js and FreeDemo_DeleteBuilding.spec.js (the two specs'
// create/approve/confirm steps were verbatim-identical in the original code).
//
// The super-admin deactivate+delete cleanup (FreeDemo_DeleteBuilding's Part 5)
// reuses SuperAdminLoginPage + BuildingsPage from pages/SuperAdminPage.js
// directly, since that logic was already a byte-for-byte copy of
// DeleteBuilding.Spec.js's flow.

class DemoStageLoginPage {
  constructor(page) {
    this.page = page;
  }

  async login(baseUrl, userName, password) {
    await this.page.goto(baseUrl);
    await this.page.waitForTimeout(1000);
    await this.page.fill('xpath=//input[@placeholder="User Name"]', userName);
    await this.page.fill('xpath=//input[@type="password"]', password);
    try { await this.page.click('#Icon_ionic-md-eye-off', { timeout: 3000 }); } catch (_) {}
    await this.page.click('xpath=//button[@class="customButton  btn btn-primary"]');
    await this.page.waitForTimeout(2000);
  }
}

class CreateDemoBuildingPage {
  constructor(page) {
    this.page = page;
  }

  async open() {
    for (let i = 0; i <= 15; i++) {
      await this.page.evaluate(() => window.scrollBy(0, 200));
      await this.page.waitForTimeout(300);
    }
    await this.page.click('xpath=//a[@href="/creatingBuilding"]');
    await this.page.waitForTimeout(1000);
  }

  async fillAndSubmit({ firstName, lastName, email, phone, buildingName, shortName, address, password }) {
    await this.page.fill('xpath=//input[@name="firstName"]', firstName);
    await this.page.waitForTimeout(500);
    await this.page.fill('xpath=//input[@name="lastName"]', lastName);
    await this.page.waitForTimeout(500);
    await this.page.fill('xpath=//input[@name="buildingEmail"]', email);
    await this.page.click('css=.dropbtn');
    await this.page.waitForTimeout(1000);
    await this.page.fill('css=#myInput', '91');
    await this.page.waitForTimeout(1000);
    await this.page.click('xpath=//div[@class="md-country-picker-item false"][normalize-space()="IN +91"]');
    await this.page.waitForTimeout(1000);
    await this.page.fill('xpath=//input[@name="buildingPhone"]', phone);
    await this.page.fill('xpath=//input[@name="buildingName"]', buildingName);
    await this.page.fill('xpath=//input[@name="buildingShortName"]', shortName);
    await this.page.waitForTimeout(1000);
    await this.page.fill('xpath=//input[@placeholder="Enter building address"]', address);
    await this.page.waitForTimeout(3000);
    await this.page.click('xpath=//div[@class="autocomplete-dropdown-container"]/div[2]');
    await this.page.waitForTimeout(2000);
    try {
      await this.page.click('xpath=//div[@class="Select RemoveLine__placeholder css-1wa3eu0-placeholder"]');
      await this.page.click('xpath=//div[@id="react-select-2-option-5"]');
    } catch (_) {}
    await this.page.fill('xpath=//input[@name="password"]', password);
    await this.page.fill('xpath=//input[@placeholder="Confirm password"]', password);
    await this.page.waitForTimeout(2000);
    await this.page.click('xpath=//button[@type="Submit"]');
    await this.page.waitForTimeout(5000);
  }
}

class SuperAdminApprovalPage {
  constructor(page) {
    this.page = page;
  }

  async approveFirstPendingBuilding(superAdminUrl, email, password) {
    await this.page.goto(superAdminUrl);
    await this.page.waitForTimeout(1000);
    await this.page.fill('xpath=//input[@placeholder="Email ID"]', email);
    await this.page.fill('xpath=//input[@placeholder="Password"]', password);
    await this.page.waitForTimeout(1000);
    await this.page.click('xpath=//button[@type="Submit"]');
    await this.page.waitForTimeout(3000);

    const viewBtn = this.page.locator('xpath=//tbody/tr[1]/td[7]/div[1]/button[1]');
    await viewBtn.waitFor({ state: 'visible', timeout: 10000 });
    await viewBtn.click();
    await this.page.waitForTimeout(3000);

    const approveBtn = this.page.locator('xpath=//div[@class="common_M_Red_Btn"]/button');
    await approveBtn.waitFor({ state: 'visible', timeout: 10000 });
    await approveBtn.click();
    await this.page.waitForTimeout(2000);
  }
}

class MailcatcherPage {
  constructor(page) {
    this.page = page;
  }

  // Polls up to 15 times (matches original); returns the matching row, or
  // null if not found so the caller can throw with its own message.
  async findConfirmationEmail(mailcatcherUrl, demoEmail) {
    await this.page.goto(mailcatcherUrl);
    await this.page.waitForTimeout(2000);

    for (let attempt = 1; attempt <= 15; attempt++) {
      await this.page.reload({ waitUntil: 'networkidle' });
      await this.page.waitForTimeout(2000);

      const rows = await this.page.locator('nav#messages table tbody tr').all();
      for (const row of rows) {
        const nameText  = await row.locator('td').nth(1).innerText().catch(() => '');
        const titleText = await row.locator('td').nth(2).innerText().catch(() => '');
        if (
          nameText.toLowerCase().includes(demoEmail.toLowerCase()) &&
          titleText.toLowerCase().includes('confirmation instructions')
        ) {
          return row;
        }
      }
      await this.page.waitForTimeout(4000);
    }
    return null;
  }

  async openEmailFrame(mailRow) {
    await mailRow.locator('td').nth(2).click();
    await this.page.waitForTimeout(2000);
    const frameElement = await this.page.waitForSelector('iframe');
    return frameElement.contentFrame();
  }
}

class ConfirmAccountPage {
  constructor(page) {
    this.page = page;
  }

  async login(email, password) {
    await this.page.bringToFront();
    await this.page.waitForLoadState();
    await this.page.waitForTimeout(3000);
    await this.page.fill('xpath=//input[@placeholder="Email ID"]', email);
    await this.page.fill('xpath=//input[@placeholder="Password"]', password);
    await this.page.waitForTimeout(1000);
    try {
      await this.page.click('xpath=//span[@class="eyeCloseIcon"]//*[name()="svg"]');
      await this.page.waitForTimeout(1000);
    } catch (_) {}
    await this.page.click('xpath=//button[@type="submit"]');
    await this.page.waitForTimeout(5000);
  }
}

module.exports = {
  DemoStageLoginPage,
  CreateDemoBuildingPage,
  SuperAdminApprovalPage,
  MailcatcherPage,
  ConfirmAccountPage,
};
