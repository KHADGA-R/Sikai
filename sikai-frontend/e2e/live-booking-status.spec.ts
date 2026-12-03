import { test, expect } from '@playwright/test';

test('student sees the right booking action before opening, while open, and after a prior join', async ({page}) => {
  const now = Date.now();
  const slot = {
    id:'music-session', teacherId:'teacher', start:now+6*60_000, end:now+51*60_000,
    sessionTitle:'Music practice', meetingUrl:'', sikaiVideo:true, classroomAvailable:true,
  };
  const student = { id:'student', name:'Student', email:'student@example.test', role:'student' };
  let joinedAt: number | null = null;
  await page.clock.install({time:now});
  await page.addInitScript(() => sessionStorage.setItem('sikai.api-token','booking-test-token'));
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    let body: unknown = [];
    if (path === '/api/auth/me') body = student;
    if (path === '/api/me/progress') body = {};
    if (path === '/api/me/notifications') body = {items:[], unreadCount:0, total:0, hasMore:false};
    if (path === '/api/me/course-discovery') body = {recent:[], recommended:[], interests:[], personalized:false};
    if (path === '/api/live-classes/bookings') {
      body = [{id:'booking', slotId:slot.id, slot, status:'confirmed', studentId:student.id, studentName:student.name, messages:[], joinedAt}];
    }
    await route.fulfill({json:body});
  });

  await page.goto('/my-learning');
  const viewBooking = page.getByRole('link',{name:'View booking',exact:true});
  await expect(viewBooking).toHaveAttribute('href',/focusSlot=music-session/);
  await viewBooking.click();
  await expect(page.getByRole('heading',{name:'Music practice',exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Join live class',exact:true})).toHaveCount(0);
  await page.clock.fastForward(61_000);
  await expect(page.getByRole('button',{name:'Join live class',exact:true})).toBeVisible();
  joinedAt = now+61_000;
  await page.goto('/my-learning');
  await expect(page.getByRole('button',{name:'Rejoin class',exact:true})).toBeVisible();
  await page.clock.fastForward(51*60_000);
  await expect(page.getByRole('button',{name:'Rejoin class',exact:true})).toHaveCount(0);
});
