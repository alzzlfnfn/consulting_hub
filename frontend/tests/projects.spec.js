import {test, expect} from '@playwright/test';

test('로그인, 프로젝트 생성, 단계 변경, 새로고침, 로그아웃', async ({page}) => {
  const name = '인터뷰 준비 ' + crypto.randomUUID();
  await page.goto('/');
  await page.getByLabel('이메일').fill(process.env.AX_TEST_EMAIL ?? 'tester@example.test');
  await page.getByLabel('비밀번호').fill(process.env.AX_TEST_PASSWORD ?? 'test-password-only');
  await page.getByRole('button', {name:'로그인', exact:true}).click();
  await expect(page.getByRole('heading', {name:'프로젝트', exact:true})).toBeVisible();
  await page.getByRole('button', {name:'새 프로젝트'}).click();
  await page.getByRole('menuitem', {name:/빈 프로젝트/}).click();
  await page.getByLabel('프로젝트 이름').fill(name);
  await page.getByRole('button', {name:'프로젝트 만들기'}).click();
  const row = page.getByRole('listitem').filter({hasText:name});
  await expect(page.getByRole('heading', {name, exact:true})).toBeVisible();
  await expect(page.getByText('에이전트를 추가하거나 아래 채팅에서 워크플로우를 만들어 보세요.')).toBeVisible();
  await expect(page.locator('.react-flow__node, .react-flow__edge')).toHaveCount(0);
  await page.getByRole('button', {name:'프로젝트 설정'}).click();
  await page.getByLabel('진행 단계').selectOption('planning');
  await page.getByRole('button', {name:'변경 저장'}).click();
  await page.getByRole('button', {name:'프로젝트 목록'}).click();
  await expect(row).toContainText('기획');
  await page.reload();
  await expect(row).toContainText('기획');
  await page.getByRole('button', {name:'로그아웃'}).click();
  await expect(page.getByRole('heading', {name:'로그인'})).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', {name:'로그인'})).toBeVisible();
});
