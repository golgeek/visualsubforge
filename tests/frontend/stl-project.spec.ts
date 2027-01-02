import { expect, test } from '@playwright/test';

test('saving text before replacement refreshes the attached STL project', async ({
  page,
}) => {
  await page.goto(
    '/tests/frontend/projects/?referenceTrial=stlProject&replace',
  );
  const body = page.locator('body');
  await page.getByRole('button', { name: 'Use in project' }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /^save/i })
    .click();
  await expect(body).toHaveAttribute('data-subtitle-writes', '1');
  await expect(body).toHaveAttribute('data-saved-studio', /"revision":1/);
  expect(
    JSON.parse((await body.getAttribute('data-saved-studio'))!).settings
      .placements,
  ).toEqual([{ cueId: '77', row: 4, align: 0, offsets: [7] }]);
});

test('project restore binds STL positions to current IDs before a clean quit', async ({
  page,
}) => {
  await page.goto('/tests/frontend/projects/?referenceTrial=stlProject&quit');
  const body = page.locator('body');
  await expect(body).toHaveAttribute('data-exited', 'yes');
  const studio = JSON.parse((await body.getAttribute('data-saved-studio'))!);
  expect(studio).toEqual({
    generation: 1,
    revision: 0,
    profile: '{"schema_version":1,"fps":25,"min_tail_frames":2}',
    lastPicture: '00:00:05:00',
    settings: expect.objectContaining({
      originalTitle: 'Title',
      placements: [{ cueId: '77', row: 4, align: 0, offsets: [7] }],
    }),
  });
});
