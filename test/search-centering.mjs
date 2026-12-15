import { expect } from '@playwright/test';

const expectCentered = async (page, evaluate) => {
    await page.mouse.move(8, 88);
    await expect(page.locator('#canvas g.node.select')).toHaveCount(1);
    await expect.poll(() => evaluate(`(async () => {
        const target = document.getElementById('target');
        const samples = [];
        for (let frame = 0; frame < 3; frame++) {
            await new Promise(requestAnimationFrame);
            const selected = target.querySelector('#canvas g.node.select');
            if (!selected) {
                samples.push({ visible: false });
                continue;
            }
            const rect = selected.getBoundingClientRect();
            const viewport = target.getBoundingClientRect();
            const vx = viewport.left + target.clientLeft;
            const vy = viewport.top + target.clientTop;
            const x = target.scrollLeft + rect.left + rect.width / 2 - vx - target.clientWidth / 2;
            const y = target.scrollTop + rect.top + rect.height / 2 - vy - target.clientHeight / 2;
            const left = Math.max(0, Math.min(x, target.scrollWidth - target.clientWidth));
            const top = Math.max(0, Math.min(y, target.scrollHeight - target.clientHeight));
            const error = Math.max(Math.abs(target.scrollLeft - left), Math.abs(target.scrollTop - top));
            const visible = rect.width > 0 && rect.height > 0 && rect.right > vx && rect.bottom > vy &&
                rect.left < vx + target.clientWidth && rect.top < vy + target.clientHeight;
            samples.push({ visible, error, left, top, scrollLeft: target.scrollLeft, scrollTop: target.scrollTop });
        }
        return samples.every(({ visible, error }) => visible && error < 3) ? 'centered' : samples;
    })()`)).toBe('centered');
};

export const checkSearchCentering = async (page, openFind) => {
    // The browser host disables eval, so inspect geometry through CDP.
    const session = await page.context().newCDPSession(page);
    const evaluate = async (expression) => {
        const { result, exceptionDetails } = await session.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
        expect(exceptionDetails).toBeUndefined();
        return result.value;
    };
    try {
        await expect(page.locator('body')).toHaveClass(/default/);
        const stacking = page.locator('#fold-repeated-blocks-button');
        await expect(stacking).toBeEnabled();
        await stacking.click();
        await expect(stacking).toBeEnabled();
        await expect(page.getByRole('button', { name: 'Expand blocks.1', exact: true })).toBeVisible();
        await openFind();
        const search = page.locator('#search');
        await search.fill('"/network/blocks.1/mlp/Relu"');
        const result = page.locator('.sidebar-find-content li').filter({ hasText: '/network/blocks.1/mlp/Relu' });
        await expect(result).toHaveCount(1);
        await result.click();
        await expectCentered(page, evaluate);
        // Re-click a visible node after panning within the old safe area.
        await evaluate(`document.getElementById('target').scrollBy({ top: -80, behavior: 'instant' })`);
        await result.click();
        await expectCentered(page, evaluate);
        await page.setViewportSize({ width: 960, height: 700 });
        await page.locator('#zoom-out-button').click();
        await result.click();
        await expectCentered(page, evaluate);
        await page.setViewportSize({ width: 1600, height: 1000 });
        await page.locator('#zoom-in-button').click();
        await result.dblclick();
        await expectCentered(page, evaluate);
    } finally {
        await session.detach();
    }
};

export const checkDuplicateNameSearch = async (page, openFind) => {
    const session = await page.context().newCDPSession(page);
    const evaluate = async (expression) => {
        const { result, exceptionDetails } = await session.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
        expect(exceptionDetails).toBeUndefined();
        return result.value;
    };
    try {
        const stacking = page.locator('#fold-repeated-blocks-button');
        await expect(stacking).toBeEnabled();
        await stacking.click();
        await expect(page.getByRole('button', { name: 'Expand blocks.1', exact: true })).toBeVisible();
        await openFind();
        await page.locator('#search').fill('"shared-operator"');
        const results = page.locator('.sidebar-find-content li').filter({ hasText: 'shared-operator' });
        await expect(results).toHaveCount(2);
        await results.nth(1).click();
        await expect(page.getByRole('button', { name: 'Expand blocks.0', exact: true })).toBeVisible();
        await expect(page.getByRole('button', { name: 'Collapse blocks.1', exact: true })).toBeVisible();
        await expectCentered(page, evaluate);
    } finally {
        await session.detach();
    }
};

export const searchChain = (length, weights = false) => ({
    ir_version: 8,
    opset_import: [{ domain: '', version: 20 }],
    graph: {
        name: 'Search regression',
        input: [{ name: 't0' }],
        output: [{ name: `t${length}` }],
        node: Array.from({ length }, (_, index) => ({
            name: `op${index}`,
            op_type: weights ? 'Add' : 'Relu',
            input: [`t${index}`, ...(weights ? [index === 658 ? 'w1' : `w${index}`] : [])],
            output: [`t${index + 1}`]
        })),
        ...(weights ? {
            initializer: Array.from({ length }, (_, index) => ({
                name: `w${index}`, dims: [1], data_type: 1, float_data: [1]
            }))
        } : {})
    }
});

export const checkLongSearch = async (page, openFind) => {
    const session = await page.context().newCDPSession(page);
    try {
        await expect(page.locator('body')).toHaveClass(/default/);
        await openFind();
        const search = page.locator('#search');
        const rows = page.locator('.sidebar-find-content li');
        await search.fill('"op5950"');
        await rows.getByText('op5950', { exact: true }).click();
        await expect(page.locator('#node-name-op5950')).toHaveClass(/select/);
        await search.fill('"op52"');
        await rows.getByText('op52', { exact: true }).click();
        await expect(page.locator('#node-name-op52')).toHaveClass(/select/);
        await page.locator('#zoom-in-button').click();
        await page.mouse.move(8, 88);
        const visible = async () => {
            const { result } = await session.send('Runtime.evaluate', {
                expression: `(() => {
                    const target = document.getElementById('target');
                    const node = document.getElementById('node-name-op52');
                    const viewport = target.getBoundingClientRect();
                    const rect = node?.getBoundingClientRect();
                    return {
                        visible: !!rect && rect.height > 0 && rect.top >= viewport.top &&
                            rect.bottom <= viewport.top + target.clientHeight,
                        selected: node?.classList.contains('select'),
                        viewport: { width: target.clientWidth, height: target.clientHeight },
                        scroll: { left: target.scrollLeft, top: target.scrollTop },
                        node: rect?.toJSON(),
                        displayScale: devicePixelRatio
                    };
                })()`,
                returnByValue: true
            });
            return result.value;
        };
        await expect.poll(visible).toMatchObject({ visible: true, selected: true });
        await expect(page.locator('#node-name-op52')).toHaveClass(/select/);
    } finally {
        await session.detach();
    }
};
