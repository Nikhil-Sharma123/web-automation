const { test, expect } = require('@playwright/test');
require('dotenv').config();
const { SuperAdminLoginPage, BuildingsPage } = require('../pages/SuperAdminPage');

test.setTimeout(180000);

test('Delete Deactivated Buildings Flow', async ({ page }) => {

    const superAdminUrl = process.env.SUPER_ADMIN_URL || 'https://sadmin.mondofi.co/';
    const superAdminEmail = process.env.SUPER_ADMIN_EMAIL || 'super_admin@yopmail.com';
    const superAdminPassword = process.env.SUPER_ADMIN_PASSWORD || 'Zzex_KKNzW1Kyzmkmx47';

    const loginPage = new SuperAdminLoginPage(page);
    const buildingsPage = new BuildingsPage(page);

    // Step 1: Login
    await loginPage.goto(superAdminUrl);
    await loginPage.login(superAdminEmail, superAdminPassword);

    for (let i = 0; i < 3; i++) {

        // Step 2: Go to Buildings tab and wait for table to fully render
        await buildingsPage.openBuildingsTab();

        // Step 3: Hover over View button then click deliberately
        await buildingsPage.openFirstBuildingView();

        // Step 4: Guard — if detail page shows "No data found", go back and retry next iteration
        if (await buildingsPage.isNoDataShown()) {
            await buildingsPage.goBackToList();
            continue;
        }

        // Step 4 continued → Step 5: Deactivate and confirm
        await buildingsPage.deactivateCurrentBuilding();

        // Step 6: Go to Deactivated Buildings tab and wait for table
        await buildingsPage.openDeactivatedBuildingsTab();

        // Step 7: Hover over View button in deactivated list then click
        if (!(await buildingsPage.tryOpenFirstDeactivatedBuildingView())) continue;

        // Step 8 + 9: Delete and confirm
        await buildingsPage.deleteCurrentBuilding();
        break;
    }
});
