import { expect, test } from '@playwright/test';

for (const phase of ['before', 'after']) {
  for (const draft of [false, true]) {
    test(
      'replacement reconciles a rejection ' +
        phase +
        ' commit with ' +
        (draft ? 'newer input' : 'a clean editor'),
      async ({ page }) => {
        await page.goto('/tests/frontend/text-editing/?acceptFailure=' + phase);
        const host = page.locator('#test');
        const field = page.getByRole('textbox', {
          name: 'Subtitle text',
          exact: true,
          includeHidden: true,
        });
        const initial = await field.inputValue();
        await page.getByRole('button', { name: 'Accept Replace All' }).click();
        await expect(host).toHaveAttribute('data-mutations', '1');
        if (draft)
          await field.evaluate((el) => {
            (el as HTMLTextAreaElement).value = 'Unapplied draft';
            el.dispatchEvent(new Event('input', { bubbles: true }));
          });
        await host.dispatchEvent('release-accept');
        await expect(host).toHaveAttribute('data-refreshed', /\d+/);
        await expect(page.locator('dialog [role=alert]')).toHaveAttribute(
          'title',
          /Interrupted text acceptance/,
        );
        await page.getByRole('button', { name: 'Close text tools' }).click();
        const row = page.locator('[data-cue-id="1"]');
        await expect(row).toContainText(phase === 'after' ? 'summer' : 'été');
        if (draft) await expect(field).toHaveValue('Unapplied draft');
        else {
          await expect(field).toHaveValue(
            phase === 'after' ? /summer/ : initial,
          );
          const undo = page.getByRole('button', { name: 'Undo', exact: true });
          if (phase === 'after') await expect(undo).toBeEnabled();
          else await expect(undo).toBeDisabled();
        }
        await expect(host).toHaveAttribute('data-mutations', '1');
      },
    );
  }
}

test('a failed text status read gates the dialog until a read-only retry', async ({
  page,
}) => {
  await page.goto('/tests/frontend/text-editing/?acceptFailure=after');
  const host = page.locator('#test');
  await host.evaluate((el) => el.setAttribute('data-offline', 'true'));
  await page.getByRole('button', { name: 'Accept Replace All' }).click();
  await expect(host).toHaveAttribute('data-mutations', '1');
  await host.dispatchEvent('release-accept');
  await expect(page.locator('dialog [role=alert]')).toHaveAttribute(
    'title',
    /Status offline/,
  );
  await expect(
    page.getByRole('button', { name: 'Preview text changes' }),
  ).toBeDisabled();
  await expect(
    page.getByRole('button', { name: 'Close text tools' }),
  ).toBeDisabled();
  await host.evaluate((el) => el.removeAttribute('data-offline'));
  await page
    .getByRole('button', { name: 'Refresh accepted subtitles' })
    .click();
  await page.getByRole('button', { name: 'Close text tools' }).click();
  await expect(page.getByLabel('Subtitle text', { exact: true })).toHaveValue(
    /summer/,
  );
  await expect(host).toHaveAttribute('data-mutations', '1');
});
