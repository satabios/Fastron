import * as fs from 'fs';
import * as path from 'path';
import * as playwright from '@playwright/test';
import * as url from 'url';
import { checkDuplicateNameSearch, checkLongSearch, checkSearchCentering, searchChain } from './search-centering.mjs';
import { hierarchyModel } from './group-fixtures.mjs';

playwright.test.setTimeout(120000);

playwright.test.beforeEach(async ({ context, baseURL }) => {
    await context.addCookies([{ name: 'consent', value: String(Date.now()), url: baseURL }]);
});

playwright.test('browser centers clicked search results across zoom, resize and collapsed groups', async ({ page }) => {
    await page.goto('/');
    await page.waitForSelector('body.welcome');
    const chooser = page.waitForEvent('filechooser');
    await page.locator('.open-file-button').click();
    await (await chooser).setFiles({ name: 'hierarchy.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(hierarchyModel())) });
    await checkSearchCentering(page, async () => {
        await page.locator('#menu-button').click();
        await page.locator('button:has-text("Find...")').click();
    });
});

playwright.test('browser finds duplicate-named operators in the correct collapsed group', async ({ page }) => {
    await page.goto('/');
    await page.waitForSelector('body.welcome');
    const model = hierarchyModel();
    model.graph.node.forEach((node) => {
        node.metadata_props = [{ key: 'namespace', value: node.name }];
    });
    model.graph.node[1].name = 'shared-operator';
    model.graph.node[9].name = 'shared-operator';
    const chooser = page.waitForEvent('filechooser');
    await page.locator('.open-file-button').click();
    await (await chooser).setFiles({ name: 'duplicate-names.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(model)) });
    await checkDuplicateNameSearch(page, async () => {
        await page.locator('#menu-button').click();
        await page.locator('button:has-text("Find...")').click();
    });
});

playwright.test('grouped graph keeps shapes and supports nested keyboard expansion', async ({ page }, testInfo) => {
    await page.goto('/');
    await page.waitForSelector('body.welcome');
    const chooser = page.waitForEvent('filechooser');
    await page.locator('.open-file-button').click();
    await (await chooser).setFiles({ name: 'hierarchy.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(hierarchyModel())) });
    const stack = page.locator('#fold-repeated-blocks-button');
    await playwright.expect(stack).toBeEnabled();
    await stack.click();
    await playwright.expect(stack).toBeEnabled();
    await playwright.expect(stack).toHaveAttribute('aria-pressed', 'true');
    const first = page.getByRole('button', { name: 'Expand blocks.0', exact: true });
    await playwright.expect(first).toBeVisible();
    await playwright.expect(page.locator('.edge-label').filter({ hasText: 'batch×sequence_length×64' }).first()).toBeVisible();
    await first.focus();
    await first.press('Enter');
    await playwright.expect(stack).toBeEnabled();
    await playwright.expect(page.getByRole('button', { name: 'Collapse blocks.0', exact: true })).toBeVisible();
    await playwright.expect(page.getByRole('button', { name: 'Expand attn', exact: true })).toBeVisible();
    await playwright.expect(page.getByRole('button', { name: 'Expand blocks.1', exact: true })).toHaveCount(1);
    await page.screenshot({ path: testInfo.outputPath('grouped-shapes.png'), animations: 'disabled' });
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.screenshot({ path: testInfo.outputPath('grouped-shapes-dark.png'), animations: 'disabled' });
    await page.emulateMedia({ colorScheme: 'light' });
    await page.getByRole('button', { name: 'Expand attn', exact: true }).click();
    await playwright.expect(stack).toBeEnabled();
    await playwright.expect(page.getByRole('button', { name: 'Collapse attn', exact: true })).toBeVisible();
    await playwright.expect(page.locator('.edge-label').filter({ hasText: 'batch×sequence_length×64' }).first()).toBeVisible();
    await page.getByRole('button', { name: 'Collapse blocks.0', exact: true }).click();
    await playwright.expect(stack).toBeEnabled();
    await playwright.expect(page.getByRole('button', { name: 'Expand blocks.0', exact: true })).toBeVisible();
    await stack.click();
    await playwright.expect(stack).toBeEnabled();
    await playwright.expect(stack).toHaveAttribute('aria-pressed', 'false');
    await playwright.expect(page.locator('.node-model-group')).toHaveCount(0);
    await playwright.expect(page.locator('.model-group')).toHaveCount(0);
});

playwright.test('browser', async ({ page }) => {

    const self = url.fileURLToPath(import.meta.url);
    const dir = path.dirname(self);
    const file = path.resolve(dir, '../third_party/test/onnx/candy.onnx');
    playwright.expect(fs.existsSync(file)).toBeTruthy();

    const startupRequests = [];
    page.on('request', (request) => startupRequests.push(new URL(request.url()).pathname));
    // Navigate to the application
    await page.goto('/');

    playwright.expect(page).toBeDefined();
    await page.waitForLoadState('domcontentloaded');

    // Wait for the welcome screen to be ready
    await page.waitForSelector('body.welcome', { timeout: 25000 });
    await page.waitForTimeout(1000);

    playwright.expect(startupRequests.some((name) => /\/(python|hdf5|flatbuffers|flexbuffers|zip|tar)\.js$/.test(name))).toBe(false);

    const consent = page.locator('#message-button');
    try {
        await consent.waitFor({ state: 'visible', timeout: 5000 });
        await consent.click();
    } catch {
        // optional consent prompt
    }

    // Set up file chooser promise before clicking
    const fileChooserPromise = page.waitForEvent('filechooser');
    const openButton = await page.locator('.open-file-button, button:has-text("Open Model")');
    await openButton.click();
    const fileChooser = await fileChooserPromise;
    await fileChooser.setFiles(file);

    // Wait for the graph to render
    await page.waitForSelector('#canvas', { state: 'attached', timeout: 10000 });
    await page.waitForSelector('body.default', { timeout: 10000 });

    // Verify About panel exposes text layout diagnostics.
    const aboutMenuButton = await page.locator('#menu-button');
    await aboutMenuButton.click();
    await page.waitForTimeout(200);
    const aboutMenuItem = page.locator('button:has-text("About")').first();
    await aboutMenuItem.click();
    await page.waitForSelector('body.about', { timeout: 5000 });
    const textLayoutRow = page.locator('#text-layout-info-row');
    await playwright.expect(textLayoutRow).toBeVisible();
    const textLayoutInfoText = ((await page.locator('#text-layout-info').textContent()) || '').toLowerCase();
    playwright.expect(textLayoutInfoText).toContain('legacy');
    await page.keyboard.press('Escape');
    await page.waitForSelector('body:not(.about)', { timeout: 5000 });

    // Open find sidebar
    const menuButton = await page.locator('#menu-button');
    await menuButton.click();
    await page.waitForTimeout(200);
    const findMenuItem = await page.locator('button:has-text("Find...")');
    await findMenuItem.click();
    await page.waitForTimeout(500);
    let search = await page.waitForSelector('#search', { state: 'visible', timeout: 5000 });
    playwright.expect(search).toBeDefined();

    // Enable weights by clicking the weights toggle button and waiting for reload
    const weightsButton = await page.waitForSelector('#weights-toggle-button', { state: 'visible', timeout: 5000 });
    await weightsButton.click();
    await page.waitForSelector('body.default');
    await menuButton.click();
    await findMenuItem.click();
    search = await page.waitForSelector('#search', { state: 'visible' });

    // Find and activate tensor
    await search.fill('convolution1_W');
    await page.waitForSelector('.sidebar-find-content li', { state: 'attached' });
    const firstResult = page.locator('.sidebar-find-content li').first();
    const textEngine = await firstResult.getAttribute('data-text-engine');
    playwright.expect(['legacy', 'shadow', 'pretext']).toContain(textEngine);
    const textWidth = await firstResult.getAttribute('data-text-width');
    playwright.expect(Number(textWidth)).toBeGreaterThan(0);
    const item = await page.waitForSelector('.sidebar-find-content li:has-text("convolution1_W")');
    await item.dblclick();

    // Expand the 'value' field
    const valueEntry = await page.waitForSelector('#sidebar-content .sidebar-item:has(.sidebar-item-name input[value="value"])');
    const valueButton = await valueEntry.waitForSelector('.sidebar-item-value-button');
    await valueButton.click();

    // Locate the rendered preview, which replaces the asynchronous loading placeholder.
    await playwright.expect(page.locator('#sidebar-content .sidebar-item:has(.sidebar-item-name input[value="value"]) pre').last()).toContainText('0.1353299617767334');

});

const openSearchModel = async (page, model) => {
    await page.goto('/');
    await page.waitForSelector('body.welcome');
    const chooser = page.waitForEvent('filechooser');
    await page.locator('.open-file-button').click();
    await (await chooser).setFiles({ name: 'search.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(model)) });
    await playwright.expect(page.locator('body')).toHaveClass(/default/);
};

const openSearchSidebar = async (page) => {
    await page.locator('#menu-button').click();
    await page.locator('button:has-text("Find...")').click();
};

playwright.test('search keeps a distant result visible when zoom follows the click', async ({ page }) => {
    await page.setViewportSize({ width: 1091, height: 593 });
    await openSearchModel(page, searchChain(6000));
    await checkLongSearch(page, () => openSearchSidebar(page));
});

playwright.test('search keeps the horizontal destination visible when Find closes', async ({ page }) => {
    await page.setViewportSize({ width: 1091, height: 593 });
    await openSearchModel(page, searchChain(1500));
    await page.locator('#menu-button').click();
    await page.getByRole('button', { name: 'Show Horizontal' }).click();
    await playwright.expect(page.locator('body')).toHaveClass(/default/);
    await openSearchSidebar(page);
    const search = page.locator('#search');
    const rows = page.locator('.sidebar-find-content li');
    await search.fill('"op1400"');
    await rows.click();
    await playwright.expect(page.locator('#node-name-op1400.select')).toBeInViewport({ ratio: 1 });
    await search.fill('"op160"');
    await rows.click();
    await playwright.expect(page.locator('#node-name-op160.select')).toBeInViewport({ ratio: 1 });
    await page.locator('#sidebar-closebutton').click();
    await playwright.expect(page.locator('#node-name-op160.select')).toBeInViewport({ ratio: 1 });
});

playwright.test('search centers the chosen occurrence of a shared weight in a deferred graph', async ({ page }) => {
    await openSearchModel(page, searchChain(700, true));
    await openSearchSidebar(page);
    await page.locator('#search').fill('"w1"');
    const results = page.locator('.sidebar-find-content li');
    await playwright.expect(results).toHaveCount(2);
    await results.filter({ hasText: 'op658' }).click();
    await page.mouse.move(8, 88);
    const weight = page.locator('#node-name-op658 .node-argument.select');
    await playwright.expect(weight).toBeInViewport({ ratio: 1 });
    await playwright.expect(page.locator('#node-name-op1 .node-argument.select')).toHaveCount(0);
});

playwright.test('search attaches and centers an embedded operator from an off-screen owner', async ({ page }) => {
    await openSearchModel(page, searchChain(4));
    const session = await page.context().newCDPSession(page);
    try {
        const { exceptionDetails } = await session.send('Runtime.evaluate', {
            expression: `(async () => {
                const count = 800;
                const values = Array.from({ length: count + 1 }, (_, i) => ({ name: 't' + i }));
                const arg = (i) => ({ name: 'a', value: [values[i]] });
                const type = { name: 'Relu' };
                const graph = { inputs: [arg(0)], outputs: [arg(count)],
                    nodes: Array.from({ length: count }, (_, i) => ({
                        name: 'parent' + i, type, inputs: [arg(i)], outputs: [arg(i + 1)], attributes: []
                    })) };
                const child = (name, inputs = []) => ({ name, type, inputs, outputs: [], attributes: [] });
                graph.nodes[775].inputs.push({ name: 'child', type: 'object',
                    value: child('needle') });
                graph.nodes[750].inputs.push({ name: 'children', type: 'object[]',
                    value: [child('sibling'), child('array-needle')] });
                graph.nodes[725].inputs.push({ name: 'child', type: 'object', value: child('outer', [
                    { name: 'child', type: 'object', value: child('deep-needle') }
                ]) });
                await window.__view__._updateTarget({ identifier: 'nested', modules: [graph] }, [{ target: graph }]);
            })()`,
            awaitPromise: true
        });
        playwright.expect(exceptionDetails).toBeUndefined();
    } finally {
        await session.detach();
    }
    await openSearchSidebar(page);
    const checkChild = async (owner, name) => {
        await page.locator('#search').fill(`"${name}"`);
        await page.locator('.sidebar-find-content li').click();
        await page.mouse.move(8, 88);
        const child = page.locator(`#node-name-parent${owner} #node-name-${name}.select`);
        await playwright.expect(child).toBeInViewport({ ratio: 1 });
    };
    await checkChild(775, 'needle');
    await checkChild(750, 'array-needle');
    await checkChild(725, 'deep-needle');
});

playwright.test('custom ONNX input names remain local to each operator', async ({ page }) => {
    const model = searchChain(4);
    model.opset_import.push({ domain: 'acme', version: 1 });
    for (const [index, node] of model.graph.node.entries()) {
        Object.assign(node, { domain: 'acme', op_type: 'Custom',
            metadata_props: [{ key: 'input_names', value: `['in${index}']` }] });
    }
    await openSearchModel(page, model);
    const session = await page.context().newCDPSession(page);
    try {
        const { result } = await session.send('Runtime.evaluate', {
            expression: 'window.__view__.activeTarget.nodes.map((node) => node.inputs[0].name)',
            returnByValue: true
        });
        playwright.expect(result.value).toEqual(['in0', 'in1', 'in2', 'in3']);
    } finally {
        await session.detach();
    }
});

playwright.test('search bounds result rows and renders newly visible tiles on resize', async ({ page }) => {
    await page.setViewportSize({ width: 960, height: 400 });
    await openSearchModel(page, searchChain(1500));
    await openSearchSidebar(page);
    const search = page.locator('#search');
    await search.fill('op');
    const rows = page.locator('.sidebar-find-content li');
    await playwright.expect(rows).toHaveCount(200);
    await page.getByRole('button', { name: 'Next results' }).click();
    await playwright.expect(page.getByRole('status').filter({ hasText: '201–400 of 1500 results' })).toBeVisible();
    await playwright.expect(rows).toHaveCount(200);
    await search.fill('"op718"');
    await rows.click();
    const selected = page.locator('#node-name-op718.select');
    await playwright.expect(selected).toBeInViewport({ ratio: 1 });
    const newlyVisible = page.locator('#node-name-op743');
    await playwright.expect(newlyVisible).toHaveCount(0);
    await page.setViewportSize({ width: 1550, height: 2360 });
    await playwright.expect(newlyVisible).toBeInViewport({ ratio: 1 });
});
