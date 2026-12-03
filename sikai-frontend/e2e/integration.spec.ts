import { test, expect, Page, WebSocketRoute } from '@playwright/test';

if (process.env.LIVEKIT_URL) {
  test.use({ launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] } });
}

const password = 'IntegrationPass123!';
const activityPicture = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAJCAAAAAAeQfPuAAAAEklEQVR4nGO4BAUfoIBhkAgAALMMfpF8HAEiAAAAAElFTkSuQmCC', 'base64');

function practicePdf(): Buffer {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 2 /Kids [3 0 R 4 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 460] /Resources <<>> /Contents 5 0 R >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 460] /Resources <<>> /Contents 5 0 R >>',
    '<< /Length 19 >>\nstream\n40 380 m 570 380 l S\nendstream',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((object, index) => {
    const offset = pdf.length;
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) pdf += offset.toString().padStart(10, '0') + ' 00000 n \n';
  return Buffer.from(pdf + `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
}

async function register(page: Page, role: 'student' | 'instructor', name: string) {
  const email = `${role}-${Date.now()}-${Math.random().toString(16).slice(2)}@e2e.example`;
  await page.goto('/register');
  await page.getByRole('radio', { name: role === 'instructor' ? 'Teach' : 'Learn', exact: true }).check();
  await page.getByPlaceholder('Full name', { exact: true }).fill(name);
  await page.getByPlaceholder('Email', { exact: true }).fill(email);
  await page.getByPlaceholder('Password', { exact: true }).fill(password);
  await page.getByPlaceholder('Confirm password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await expect(page).toHaveURL(role === 'instructor' ? /\/instructor$/ : /\/my-learning$/);
  return email;
}

test('instructor publishes an uploaded course; student enrolls, opens its file and persists progress', async ({ page, browser }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await register(page, 'instructor', 'Course Teacher');
  await page.goto('/instructor/courses');
  await expect(page.getByRole('link', { name: /Review queue/ })).toHaveAttribute('href', '/instructor/review-queue');
  await expect(page.getByRole('link', { name: /Manage live classes/ })).toHaveAttribute('href', '/live-classes?view=teach&from=my-courses');
  await page.getByRole('button', { name: '+ Create course', exact: true }).click();
  await page.getByLabel('Course title', { exact: true }).fill('Integrated Nepali Course');
  await page.getByLabel('Description', { exact: true }).fill('Learn Nepali with a server-backed lesson.');
  await page.getByRole('combobox', { name: 'Main category', exact: true }).selectOption('Languages');
  await page.getByRole('combobox', { name: 'Subcategory', exact: true }).selectOption('Nepali');
  await page.getByRole('button', { name: '+ Add module', exact: true }).click();
  await page.getByLabel('Upload lesson files', { exact: false }).setInputFiles({ name: 'greetings.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\nSikai integration handout\n%%EOF') });
  await page.getByRole('checkbox', { name: 'Offer the primary lesson file as a free preview' }).check();
  await page.getByRole('button', { name: 'Review and publish', exact: true }).click();
  await page.getByRole('button', { name: 'Publish course', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Course published.' })).toBeVisible();
  await page.reload();
  const desktop = page.viewportSize();
  await page.setViewportSize({width:390,height:844});
  await page.getByRole('button', { name: 'Integrated Nepali Course', exact: false }).click();
  await expect(page.getByRole('heading', { name: 'Integrated Nepali Course', exact: true })).toBeVisible();
  await page.getByRole('button', { name: /Back to course library/ }).click();
  await expect(page.getByRole('heading', { name: 'Course library' })).toBeFocused();
  if (desktop) await page.setViewportSize(desktop);
  await page.getByRole('button', { name: 'Integrated Nepali Course', exact: false }).click();
  await expect(page.getByText('greetings.pdf', { exact: false }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Review and publish', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Publish changes', exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Assignments', exact: true }).click();
  await page.getByText('New assignment', { exact: true }).click();
  await page.getByLabel('Title', { exact: true }).fill('Greeting practice');
  await page.getByLabel('Assignment lesson', { exact: true }).selectOption({ index: 1 });
  await page.getByLabel('Instructions', { exact: true }).fill('Write three Nepali greetings.');
  await page.getByLabel('Maximum points').fill('50');
  await page.getByLabel('Worksheet', { exact: false }).setInputFiles({
    name: 'practice.pdf', mimeType: 'application/pdf', buffer: practicePdf(),
  });
  await page.getByRole('button', { name: 'Publish assignment', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Greeting practice' })).toBeVisible();
  const assignmentsUrl = page.url();
  await page.getByLabel('Title', { exact: true }).fill('Practice upload');
  await page.getByLabel('Worksheet', { exact: false }).setInputFiles({
    name: 'upload-worksheet.pdf', mimeType: 'application/pdf', buffer: practicePdf(),
  });
  await page.getByRole('button', { name: 'Publish assignment', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Practice upload' })).toBeVisible();
  await page.getByRole('link', { name: 'New drag-and-drop activity' }).click();
  await expect(page.getByRole('heading', { name: 'New drag-and-drop activity', exact: true })).toBeVisible();
  await page.getByLabel('Title', { exact: true }).fill('Word groups');
  await page.getByLabel('Prompt 1', { exact: true }).fill('Nouns');
  await page.getByLabel('Prompt 2', { exact: true }).fill('Verbs');
  await page.getByLabel('Card 1', { exact: true }).fill('Dog');
  await page.getByLabel('Card 2', { exact: true }).fill('Tree');
  await page.getByRole('button', { name: 'Preview as student' }).click();
  const preview = page.locator('.preview');
  await preview.getByRole('button', { name: 'Dog', exact: true }).click();
  await preview.getByRole('button', { name: 'Place in Nouns' }).click();
  await preview.getByRole('button', { name: 'Tree', exact: true }).click();
  await preview.getByRole('button', { name: 'Place in Nouns' }).click();
  await expect(preview.locator('.bank').getByRole('button', { name: 'Dog', exact: true })).toBeVisible();
  await page.getByLabel('Activity format').selectOption('sort');
  await page.getByLabel('Correct target for card 1').selectOption({ label: 'Nouns' });
  await page.getByLabel('Correct target for card 2').selectOption({ label: 'Nouns' });
  await page.getByRole('button', { name: 'Publish activity' }).click();
  await expect(page.getByRole('heading', { name: 'Word groups', exact: true })).toBeVisible();
  const wordGroups = page.locator('article').filter({ has: page.getByRole('heading', { name: 'Word groups', exact: true }) });
  await page.once('dialog', dialog => dialog.accept()).locator('article')
    .filter({ has: page.getByRole('heading', { name: 'Word groups', exact: true }) })
    .getByRole('button', { name: 'Unpublish activity' }).click();
  await expect(wordGroups.getByText('Unpublished', { exact: true })).toBeVisible();
  await wordGroups.getByRole('button', { name: 'Republish activity' }).click();
  await expect(wordGroups.getByRole('button', { name: 'Unpublish activity' })).toBeVisible();
  await page.getByRole('link', { name: 'New drag-and-drop activity' }).click();
  await expect(page.getByRole('heading', { name: 'New drag-and-drop activity', exact: true })).toBeVisible();
  await page.getByLabel('Activity format').selectOption('label');
  await page.getByLabel('Title', { exact: true }).fill('Label the diagram');
  await page.getByRole('button', { name: 'Position target 1' }).click();
  await expect(page.getByText('Upload a picture to place your selected target.')).toBeVisible();
  await page.locator('input[type="file"]').setInputFiles({ name: 'diagram.png', mimeType: 'application/octet-stream', buffer: activityPicture });
  await page.getByLabel('Picture description').fill('A practice diagram');
  await page.getByLabel('Target 1', { exact: true }).fill('Left marker');
  await page.getByLabel('Target 2', { exact: true }).fill('Right marker');
  await page.getByRole('button', { name: 'Position target 1' }).click();
  const pictureEditor = page.getByRole('group', { name: 'Position target on picture' });
  await pictureEditor.click({ position: { x: 120, y: 140 } });
  await page.getByRole('button', { name: 'Position target 2' }).click();
  await pictureEditor.click({ position: { x: 420, y: 140 } });
  await page.getByLabel('Card 1', { exact: true }).fill('Stem');
  await page.getByLabel('Card 2', { exact: true }).fill('Leaf');
  await page.getByLabel('Correct target for card 1').selectOption({ label: 'Left marker' });
  await page.getByLabel('Correct target for card 2').selectOption({ label: 'Right marker' });
  await page.getByRole('button', { name: 'Preview as student' }).click();
  await expect(page.locator('.preview .picture-pin')).toHaveCount(2);
  await page.getByRole('button', { name: 'Publish activity' }).click();
  await expect(page.getByRole('heading', { name: 'Label the diagram', exact: true })).toBeVisible();

  const context = await browser.newContext();
  const student = await context.newPage();
  student.on('pageerror', error => errors.push(error.message));
  try {
    await register(student, 'student', 'Course Student');
    await student.goto('/');
    await student.getByRole('link', { name: 'Integrated Nepali Course', exact: false }).first().click();
    await expect(student).toHaveURL(/\/courses\/\d+$/);
    const courseUrl = student.url();
    await student.goto(assignmentsUrl);
    await expect(student.getByRole('alert')).toBeVisible();
    await expect(student.getByRole('heading', { name: 'Greeting practice' })).toHaveCount(0);
    await student.goto(courseUrl);
    await student.getByRole('button', { name: 'Free preview' }).click();
    await expect(student.getByRole('link', { name: 'Open preview PDF' })).toHaveAttribute('href', /\/preview\/\d+$/);
    await student.getByRole('button', { name: 'Add to wishlist', exact: false }).click();
    await expect(student.getByRole('button', { name: 'Saved to wishlist', exact: false })).toBeVisible();
    await student.getByRole('link', { name: 'Enroll for free', exact: true }).click();
    await expect(student).toHaveURL(/\/checkout\/\d+$/);
    await student.getByRole('checkbox', { name: 'I confirm that I want to enroll in this course with the account above.' }).check();
    await student.getByRole('button', { name: 'Complete free enrollment', exact: false }).click();
    await student.getByRole('link', { name: 'Start learning', exact: false }).click();
    await expect(student.getByRole('link', { name: 'Open PDF', exact: true })).toHaveAttribute('href', /^blob:/);
    const playerUrl = new URL(student.url());
    await student.getByRole('button', { name: 'Notes', exact: true }).click();
    await student.getByRole('button', { name: 'Add note' }).click();
    await student.getByLabel('Your note').fill('Practise greetings before the next class.');
    await student.getByRole('button', { name: 'Save note' }).click();
    await expect(student.getByText('Practise greetings before the next class.')).toBeVisible();
    await student.getByRole('button', { name: 'Q&A', exact: true }).click();
    await student.getByLabel('Ask about this lesson').fill('When should I say Namaste?');
    await student.getByRole('button', { name: 'Post question' }).click();
    await expect(student.getByText('When should I say Namaste?')).toBeVisible();
    const teacherPlayer = await page.context().newPage();
    const teacherToken = await page.evaluate(() => sessionStorage.getItem('sikai.api-token'));
    await teacherPlayer.addInitScript(token => sessionStorage.setItem('sikai.api-token', token!), teacherToken);
    await teacherPlayer.goto(playerUrl.pathname + '?tab=Q%26A');
    await teacherPlayer.getByRole('button', { name: 'Reply', exact: true }).click();
    await teacherPlayer.getByLabel('Your reply').fill('Use it as a polite greeting.');
    await teacherPlayer.getByRole('button', { name: 'Post reply', exact: true }).click();
    await expect(teacherPlayer.getByText('Use it as a polite greeting.')).toBeVisible();
    await teacherPlayer.getByLabel('Ask about this lesson').fill('How do you greet a friend?');
    await teacherPlayer.getByRole('button', { name: 'Post question' }).click();
    await expect(teacherPlayer.getByText('How do you greet a friend?')).toBeVisible();
    await teacherPlayer.getByRole('button', { name: 'Notes', exact: true }).click();
    await expect(teacherPlayer.getByText('No notes for this lesson yet.')).toBeVisible();
    await teacherPlayer.getByRole('button', { name: 'Announcements', exact: true }).click();
    await teacherPlayer.getByLabel('Title', { exact: true }).fill('Practice reminder');
    await teacherPlayer.getByLabel('Announcement', { exact: true }).fill('Bring your greetings worksheet to class.');
    await teacherPlayer.getByRole('button', { name: 'Post announcement' }).click();
    await expect(teacherPlayer.getByText('Practice reminder')).toBeVisible();
    await teacherPlayer.close();
    await student.getByRole('button', { name: 'Announcements', exact: true }).click();
    await expect(student.getByText('Practice reminder')).toBeVisible();
    await student.getByRole('button', { name: 'Mark as read' }).click();
    await expect(student.getByRole('button', { name: 'Mark as read' })).toHaveCount(0);
    await student.getByRole('button', { name: 'Q&A', exact: true }).click();
    const thread = student.locator('article').filter({ hasText: 'When should I say Namaste?' });
    await thread.getByRole('button', { name: '1 reply', exact: true }).click();
    await expect(thread.getByText('Use it as a polite greeting.')).toBeVisible();
    await thread.getByRole('button', { name: 'Reply', exact: true }).click();
    await thread.getByLabel('Your reply').fill('Can I use it in the evening?');
    await thread.getByRole('button', { name: 'Post reply', exact: true }).click();
    await expect(thread.getByText('Can I use it in the evening?')).toBeVisible();
    await expect(thread.getByRole('button', { name: '2 replies', exact: true })).toBeVisible();
    await expect(thread.getByRole('button', { name: /Upvote ·/ })).toBeDisabled();
    const otherQuestion = student.locator('article').filter({ hasText: 'How do you greet a friend?' });
    const vote = otherQuestion.getByRole('button', { name: /(?:Upvote|Voted) ·/ });
    await vote.click();
    await expect(vote).toHaveAttribute('aria-pressed', 'true');
    await expect(vote).toContainText('1');
    await student.getByLabel('Sort by').selectOption('votes');
    await expect(student.locator('app-lesson-tools article').first()).toContainText('How do you greet a friend?');
    await expect(vote).toBeDisabled();
    await student.getByRole('button', { name: 'Overview', exact: true }).click();
    await student.getByRole('button', { name: 'Q&A', exact: true }).click();
    await expect(otherQuestion.getByRole('button', { name: 'Voted · 1', exact: true })).toBeDisabled();
    await student.getByRole('button', { name: 'Assignments', exact: true }).click();
    await student.getByRole('link', { name: 'Lesson assignments', exact: true }).click();
    await expect(student.getByRole('link', { name: 'Back to lesson', exact: true })).toBeVisible();
    await expect(student.getByRole('heading', { name: 'Practice upload' })).toHaveCount(0);
    await expect(student.getByRole('heading', { name: 'Greeting practice' })).toBeVisible();
    await expect(student.getByText('Write three Nepali greetings.')).toBeVisible();
    const worksheetDownload = student.waitForEvent('download');
    await student.getByRole('button', { name: 'Download worksheet', exact: true }).click();
    expect((await worksheetDownload).suggestedFilename()).toBe('practice.pdf');
    await student.route('**/worksheet', route => route.fulfill({
      contentType: 'application/pdf', body: '%PDF-1.4\n%%EOF',
    }), { times: 1 });
    await student.getByRole('button', { name: 'Not submitted (1)', exact: true }).click();
    await expect(student).toHaveURL(/status=pending/);
    await student.getByRole('link', { name: 'Open in whiteboard' }).click();
    await expect(student.getByRole('alert')).toHaveText('This PDF is incomplete or damaged. Ask your teacher for a new copy.');
    await expect(student.getByRole('button', { name: 'Download worksheet' })).toBeVisible();
    await student.getByRole('button', { name: 'Retry worksheet' }).click();
    await expect(student.getByAltText('Assignment worksheet, page 1')).toBeVisible();
    await student.getByRole('button', { name: 'Calculator', exact: true }).click();
    const assignmentCalculator = student.getByRole('region', { name: 'Assignment calculator' });
    const worksheetView = student.getByRole('region', { name: 'Worksheet viewing area' });
    const calculatorDock = (await assignmentCalculator.boundingBox())!;
    const dockedWorksheet = (await worksheetView.boundingBox())!;
    expect(calculatorDock.x + calculatorDock.width).toBeLessThan(dockedWorksheet.x);
    expect(Math.abs(calculatorDock.y - dockedWorksheet.y)).toBeLessThan(2);
    const calculatorMode = assignmentCalculator.getByLabel('Calculator mode');
    const calculatorInput = assignmentCalculator.getByLabel('Calculator expression');
    await expect(calculatorMode).toHaveValue('standard');
    await calculatorInput.fill('6*7');
    await assignmentCalculator.getByRole('button', { name: 'Calculate result' }).click();
    await expect(calculatorInput).toHaveValue('42');
    await calculatorMode.selectOption('scientific');
    await expect(assignmentCalculator.getByRole('group', { name: 'Scientific functions' })).toBeVisible();
    await calculatorInput.fill('sqrt(81)');
    await calculatorInput.press('Enter');
    await expect(calculatorInput).toHaveValue('9');
    const handle = assignmentCalculator.getByRole('button', { name: 'Move calculator' });
    await handle.scrollIntoViewIfNeeded();
    const dragBounds = (await handle.boundingBox())!;
    await student.mouse.move(dragBounds.x + 10, dragBounds.y + 10);
    await student.mouse.down();
    await student.mouse.move(dragBounds.x + 210, dragBounds.y + 45, { steps: 5 });
    await student.mouse.up();
    await expect(assignmentCalculator.getByRole('button', { name: 'Dock calculator' })).toBeVisible();
    expect((await assignmentCalculator.boundingBox())!.x).toBeGreaterThan(calculatorDock.x + 100);
    await assignmentCalculator.getByRole('button', { name: 'Dock calculator' }).click();
    expect((await assignmentCalculator.boundingBox())!.x).toBeCloseTo(calculatorDock.x);
    await expect(calculatorInput).toHaveValue('9');
    await assignmentCalculator.getByRole('button', { name: 'Close calculator' }).click();
    await expect(assignmentCalculator).toHaveCount(0);
    const annotations = student.locator('svg[aria-label="Worksheet annotations"]');
    await student.getByRole('button', { name: 'Text', exact: true }).click();
    await annotations.click({ position: { x: 100, y: 100 } });
    const answer = student.getByRole('textbox', { name: 'Type your answer' });
    await expect(answer).toBeFocused();
    await expect(answer).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await answer.fill('Namaste\nGood morning');
    const editor = student.getByRole('form', { name: 'Typed answer editor' });
    const resize = student.getByRole('button', { name: 'Resize answer' });
    const resizeBounds = await resize.boundingBox();
    expect(resizeBounds).not.toBeNull();
    await student.mouse.move(resizeBounds!.x + 12, resizeBounds!.y + 12);
    await student.mouse.down();
    await student.mouse.move(resizeBounds!.x + 55, resizeBounds!.y + 12, { steps: 3 });
    await student.mouse.up();
    const editorBefore = await editor.boundingBox();
    const moveHandle = student.getByRole('button', { name: 'Move answer' });
    const moveBounds = await moveHandle.boundingBox();
    expect(moveBounds).not.toBeNull();
    await student.mouse.move(moveBounds!.x + 12, moveBounds!.y + 12);
    await student.mouse.down();
    await student.mouse.move(moveBounds!.x + 35, moveBounds!.y + 22, { steps: 3 });
    await student.mouse.up();
    expect((await editor.boundingBox())!.x).toBeGreaterThan(editorBefore!.x);
    await student.getByRole('button', { name: 'Apply', exact: true }).click();
    const answerBox = annotations.locator('foreignObject').filter({ hasText: 'Namaste' });
    expect(Number(await answerBox.getAttribute('width'))).toBeGreaterThan(350);
    await answerBox.getByText('Namaste').click();
    await expect(answer).toHaveValue('Namaste\nGood morning');
    await answer.fill('Namaste');
    await student.getByRole('button', { name: 'Apply', exact: true }).click();
    const beforeMove = Number(await answerBox.getAttribute('x'));
    await student.getByRole('button', { name: 'Move', exact: true }).click();
    const answerBounds = await answerBox.getByText('Namaste').boundingBox();
    expect(answerBounds).not.toBeNull();
    await student.mouse.move(answerBounds!.x + 8, answerBounds!.y + 6);
    await student.mouse.down();
    await student.mouse.move(answerBounds!.x + 43, answerBounds!.y + 6, { steps: 3 });
    await student.mouse.up();
    expect(Number(await answerBox.getAttribute('x'))).toBeGreaterThan(beforeMove);
    await expect(student.getByRole('status').filter({ hasText: 'Private draft saved' })).toBeVisible();
    await student.getByRole('button', { name: 'Highlighter' }).click();
    await annotations.evaluate(element => element.scrollIntoView({ block: 'center', behavior: 'instant' }));
    const board = (await annotations.boundingBox())!;
    await student.mouse.move(board.x + 120, board.y + 150);
    await student.mouse.down();
    await student.mouse.move(board.x + 260, board.y + 150, { steps: 12 });
    await student.mouse.up();
    const highlight = annotations.locator('path[opacity="0.36"][data-mark]');
    await expect(highlight).toHaveAttribute('d', / Q /);
    const sampleInk = async () => student.evaluate(async bytes => {
      const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: 'image/png' }));
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context = canvas.getContext('2d')!;
      context.drawImage(bitmap, 0, 0);
      bitmap.close();
      return [135, 190].map(x => Array.from(context.getImageData(x, 150, 1, 1).data));
    }, Array.from(await annotations.screenshot({ scale: 'css' })));
    const originalInk = await sampleInk();
    await student.getByRole('button', { name: 'Eraser' }).click();
    await annotations.evaluate(element => element.scrollIntoView({ block: 'center', behavior: 'instant' }));
    const eraserBoard = (await annotations.boundingBox())!;
    await student.mouse.move(eraserBoard.x + 190, eraserBoard.y + 138);
    await student.mouse.down();
    await student.mouse.move(eraserBoard.x + 190, eraserBoard.y + 167, { steps: 5 });
    await student.mouse.up();
    await student.mouse.move(eraserBoard.x - 5, eraserBoard.y + 167);
    await expect(highlight).toHaveAttribute('mask', /assignment-erase/);
    const erasedInk = await sampleInk();
    expect(erasedInk[0]).toEqual(originalInk[0]);
    expect(erasedInk[1]).not.toEqual(originalInk[1]);
    await student.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(highlight).not.toHaveAttribute('mask');
    await student.getByRole('button', { name: 'Redo', exact: true }).click();
    await expect(highlight).toHaveAttribute('mask', /assignment-erase/);
    await student.getByRole('button', { name: 'Pen', exact: true }).click();
    await annotations.evaluate(element => element.scrollIntoView({ block: 'center', behavior: 'instant' }));
    const penBoard = (await annotations.boundingBox())!;
    const stylus = await context.newCDPSession(student);
    try {
      const y = penBoard.y + 210;
      await stylus.send('Input.dispatchMouseEvent', {
        type: 'mousePressed', pointerType: 'pen', button: 'left', buttons: 1, x: penBoard.x + 120, y, force: .2,
      });
      await stylus.send('Input.dispatchMouseEvent', {
        type: 'mouseMoved', pointerType: 'pen', button: 'left', buttons: 1, x: penBoard.x + 160, y, force: .6,
      });
      await stylus.send('Input.dispatchMouseEvent', {
        type: 'mouseReleased', pointerType: 'pen', button: 'left', buttons: 0, x: penBoard.x + 200, y,
      });
    } finally {
      await stylus.detach();
    }
    const pressureStroke = annotations.locator('path[data-mark][style*="fill"]');
    await expect(pressureStroke).toHaveAttribute('d', / A .* Z$/);
    await expect(pressureStroke).not.toHaveAttribute('mask');
    await expect(student.getByRole('status').filter({ hasText: 'Private draft saved' })).toBeVisible();
    const view = student.getByRole('region', { name: 'Worksheet viewing area' });
    const zoomControls = student.getByRole('group', { name: 'Worksheet zoom' });
    const fitWidth = (await annotations.boundingBox())!.width;
    const answerX = await answerBox.getAttribute('x');
    await zoomControls.getByRole('button', { name: 'Zoom in' }).click();
    await zoomControls.getByRole('button', { name: 'Zoom in' }).click();
    await expect(zoomControls.getByText('150%', { exact: true })).toBeVisible();
    expect((await annotations.boundingBox())!.width).toBeGreaterThan(fitWidth * 1.4);
    await expect(answerBox).toHaveAttribute('x', answerX!);
    await student.getByRole('button', { name: 'Pan', exact: true }).click();
    await view.evaluate(element => element.scrollIntoView({ block: 'center', behavior: 'instant' }));
    const scrollBefore = await view.evaluate(element => element.scrollLeft);
    const viewBounds = (await view.boundingBox())!;
    await student.mouse.move(viewBounds.x + 230, viewBounds.y + 125);
    await student.mouse.down();
    await student.mouse.move(viewBounds.x + 155, viewBounds.y + 110, { steps: 5 });
    await student.mouse.up();
    expect(await view.evaluate(element => element.scrollLeft)).toBeGreaterThan(scrollBefore);
    await zoomControls.getByRole('button', { name: 'Fit width' }).click();
    await expect(zoomControls.getByText('100%', { exact: true })).toBeVisible();
    await expect(answerBox).toHaveAttribute('x', answerX!);
    await student.getByRole('button', { name: 'Equation', exact: true }).click();
    await annotations.click({ position: { x: 360, y: 260 } });
    const equation = student.getByRole('textbox', { name: 'Type your equation' });
    const keypad = student.getByRole('group', { name: 'Equation keypad' });
    await keypad.getByRole('button', { name: 'Fraction', exact: true }).click();
    await expect(equation).toHaveValue('frac(□,□)');
    await expect(student.getByRole('button', { name: 'Apply', exact: true })).toBeDisabled();
    await student.keyboard.type('3');
    await keypad.getByRole('button', { name: 'Next blank', exact: true }).click();
    await keypad.getByRole('button', { name: 'Square root', exact: true }).click();
    await student.keyboard.type('4');
    await expect(equation).toHaveValue('frac(3,sqrt(4))');
    await student.getByRole('button', { name: 'Apply', exact: true }).click();
    const formattedEquation = annotations.locator('mfrac msqrt');
    await expect(formattedEquation).toHaveText('4');
    await expect(student.getByRole('status').filter({ hasText: 'Private draft saved' })).toBeVisible();
    await student.getByRole('button', { name: 'Next page' }).click();
    await expect(student.getByText('Page 2 of 2', { exact: true })).toBeVisible();
    await expect(annotations.getByText('Namaste')).toHaveCount(0);
    await student.reload();
    await expect(annotations.getByText('Namaste')).toBeVisible();
    await expect(highlight).toHaveAttribute('mask', /assignment-erase/);
    await expect(pressureStroke).toHaveAttribute('d', / A .* Z$/);
    await expect(formattedEquation).toHaveText('4');
    await student.setViewportSize({ width: 390, height: 844 });
    await student.context().setOffline(true);
    await student.getByRole('button', { name: 'Pen', exact: true }).click();
    await annotations.scrollIntoViewIfNeeded();
    const mobileBoard = (await annotations.boundingBox())!;
    await student.mouse.move(mobileBoard.x + 40,mobileBoard.y + 45);
    await student.mouse.down();
    await student.mouse.move(mobileBoard.x + 95,mobileBoard.y + 65,{steps: 5});
    await student.mouse.up();
    await expect(student.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
    await student.once('dialog', dialog => dialog.accept()).getByRole('button', { name: 'Submit from whiteboard' }).click();
    await expect(student.getByText('Waiting to submit.', {exact:false})).toBeVisible();
    const submission = student.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith('/submissions'));
    await student.context().setOffline(false);
    await expect(student.getByRole('status').filter({ hasText: 'Assignment submitted' })).toBeVisible();
    const receipt = await submission;
    const replay = await student.request.post(receipt.url(),{
      headers: { Authorization: 'Bearer ' + await student.evaluate(() => sessionStorage.getItem('sikai.api-token')) },
      data: receipt.request().postDataJSON(),
    });
    expect(await replay.json()).toEqual(await receipt.json());
    await student.setViewportSize({ width: 1280, height: 820 });
    await student.getByRole('link', { name: 'Back to assignments' }).click();
    await expect(student).toHaveURL(/lesson=\d+.*status=pending/);
    await student.getByRole('link', { name: 'View all assignments', exact: true }).click();
    await expect(student.getByRole('heading', { name: 'My Assignments' })).toBeVisible();
    const pictureCard = student.locator('article').filter({ has: student.getByRole('heading', { name: 'Label the diagram' }) });
    await pictureCard.getByRole('link', { name: 'Open activity' }).click();
    await expect(student.getByRole('img', { name: 'A practice diagram' })).toBeVisible();
    await student.getByRole('button', { name: 'Stem', exact: true }).click();
    await student.getByRole('button', { name: 'Place in Left marker' }).click();
    const leftPin = student.locator('.picture-pin').filter({ has: student.getByRole('button', { name: 'Place in Left marker' }) });
    await expect(leftPin.getByRole('button', { name: 'Stem', exact: true })).toBeVisible();
    await expect(student.getByText('Progress saved', { exact: true })).toBeVisible();
    await student.reload();
    await expect(leftPin.getByRole('button', { name: 'Stem', exact: true })).toBeVisible();
    await student.getByRole('link', { name: 'Back to assignments' }).click();
    const activityCard = student.locator('article').filter({ has: student.getByRole('heading', { name: 'Word groups' }) });
    await activityCard.getByRole('link', { name: 'Open activity' }).click();
    await student.getByRole('button', { name: 'Dog', exact: true }).press('Enter');
    await student.getByRole('button', { name: 'Place in Nouns' }).press('Space');
    const nouns = student.locator('.target').filter({ has: student.getByRole('button', { name: 'Place in Nouns' }) });
    await student.getByRole('button', { name: 'Tree', exact: true }).dragTo(nouns);
    await expect(nouns.getByRole('button', { name: 'Dog', exact: true })).toBeVisible();
    await expect(nouns.getByRole('button', { name: 'Tree', exact: true })).toBeVisible();
    await expect(student.getByText('Progress saved', { exact: true })).toBeVisible();
    await student.reload();
    await expect(nouns.getByRole('button', { name: 'Tree', exact: true })).toBeVisible();
    await student.getByRole('button', { name: 'Check answers' }).click();
    await expect(student.getByText('All placed cards are correct.')).toBeVisible();
    await student.getByRole('link', { name: 'Back to assignments' }).click();
    await expect(student.getByRole('button', { name: 'In review (1)', exact: true })).toBeVisible();
    const uploaded = student.locator('article').filter({ has: student.getByRole('heading', { name: 'Practice upload' }) });
    await uploaded.getByRole('button', { name: 'Upload & submit' }).click();
    await uploaded.getByLabel('Finished work').setInputFiles({
      name: 'my-work.pdf', mimeType: 'application/pdf', buffer: practicePdf(),
    });
    await student.once('dialog', dialog => dialog.accept()).getByRole('button', { name: 'Submit work', exact: true }).click();
    await expect(student.getByRole('button', { name: 'Completed (1)', exact: true })).toBeVisible();
    const finishedDownload = student.waitForEvent('download');
    await uploaded.getByRole('button', { name: 'Download submission' }).click();
    expect((await finishedDownload).suggestedFilename()).toBe('my-work.pdf');

    const grading = page.locator('article').filter({ has: page.getByRole('heading', { name: 'Greeting practice' }) });
    await page.reload();
    await page.getByLabel('Filter by assignment type').selectOption('homework');
    await expect(page).toHaveURL(/kind=homework/);
    await expect(grading.getByText('1 submission', { exact: true })).toBeVisible();
    await grading.getByRole('link', { name: 'View submissions' }).click();
    await page.getByRole('link', { name: 'View submitted whiteboard' }).click();
    await expect(page.getByText('Namaste', { exact: true })).toBeVisible();
    await expect(page.locator('mfrac msqrt')).toHaveText('4');
    await page.getByRole('button', { name: 'Zoom in' }).click();
    await expect(page.getByRole('group', { name: 'Worksheet zoom' }).getByText('125%', { exact: true })).toBeVisible();
    await expect(page.locator('path[opacity="0.36"][data-mark]')).toHaveAttribute('mask', /assignment-erase/);
    await expect(page.getByRole('button', { name: 'Pen', exact: true })).toHaveCount(0);
    await page.getByRole('link', { name: 'Back to submissions' }).click();
    await page.getByRole('button', { name: 'Next ungraded' }).click();
    await expect(page.getByRole('heading', { name: 'Course Student' })).toBeFocused();
    await page.getByLabel('Score out of 50').fill('42');
    await page.getByLabel('Teacher feedback').fill('Good work on your greetings.');
    await page.getByRole('button', { name: 'Return grade' }).click();
    await expect(page.getByText('Review saved.')).toBeVisible();
    await expect(page.getByText('All submissions graded')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Return grade' })).toHaveCount(0);
    await page.reload();
    await expect(page.getByText('42 / 50', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Edit grade' }).click();
    await expect(page.getByLabel('Teacher feedback')).toHaveValue('Good work on your greetings.');
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.getByRole('link', { name: 'Back to assignments' }).click();
    await expect(page.getByLabel('Filter by assignment type')).toHaveValue('homework');
    await student.reload();
    await expect(student.getByRole('button', { name: 'Graded (1)', exact: true })).toBeVisible();
    await expect(student.getByText('42 / 50', { exact: true })).toBeVisible();
    await student.getByText('View grade and feedback', { exact: true }).click();
    await expect(student.getByText('Good work on your greetings.')).toBeVisible();
    await student.goto(assignmentsUrl);
    await student.getByRole('link', { name: 'Lessons', exact: true }).click();
    await student.getByRole('button', { name: 'Mark lesson complete', exact: false }).click();
    await expect(student.getByRole('button', { name: 'Completed — mark incomplete', exact: false })).toBeVisible();
    await student.reload();
    await expect(student.getByRole('button', { name: 'Completed — mark incomplete', exact: false })).toBeVisible();
    await student.getByRole('link', { name: 'Get your certificate' }).click();
    await student.getByRole('button', { name: 'Generate certificate' }).click();
    await expect(student.getByRole('heading', { name: 'Certificate of Completion' })).toBeVisible();
    await expect(student.getByRole('heading', { name: 'Course Student' })).toBeVisible();
    await expect(student.getByText('Completed on', { exact: true })).toBeVisible();
    await expect(student.getByRole('link', { name: 'Verify this certificate' })).toHaveCount(0);
    await student.getByRole('button', { name: 'Enable public link' }).click();
    const shareHref = await student.getByRole('link', { name: 'LinkedIn' }).getAttribute('href');
    const publicUrl = new URL(shareHref!).searchParams.get('url')!;
    const qr = student.getByRole('link', { name: 'Verify this certificate' });
    await expect(qr).toHaveAttribute('href', publicUrl);
    await expect(qr.locator('img')).toHaveAttribute('src', /^data:image\/png;base64,/);
    const visitorContext = await browser.newContext();
    try {
      const visitor = await visitorContext.newPage();
      await visitor.goto(publicUrl);
      await expect(visitor.getByText('Verified by Sikai')).toBeVisible();
      await expect(visitor.getByRole('heading', { name: 'Integrated Nepali Course' })).toBeVisible();
      await student.getByRole('button', { name: 'Turn off public link' }).click();
      await expect(student.getByRole('button', { name: 'Enable public link' })).toBeVisible();
      await visitor.reload();
      await expect(visitor.getByRole('alert')).toHaveText('This certificate link is unavailable.');
    } finally {
      await visitorContext.close();
    }
    await student.getByRole('link', { name: 'Back to My Achievements' }).click();
    await expect(student.getByRole('link', { name: 'Integrated Nepali Course certificate' })).toBeVisible();
    const finisher = student.locator('.achievement').filter({ has: student.getByRole('heading', { name: 'Course Finisher' }) });
    await expect(finisher.getByRole('link', { name: 'Share on X' })).toHaveAttribute('href', /Course\+Finisher/);
    await expect(student.locator('.achievement').filter({ has: student.getByRole('heading', { name: 'Curious Mind' }) })
      .getByRole('link', { name: 'Share on X' })).toHaveCount(0);
    await student.goto('/my-progress');
    await expect(student).toHaveURL(/\/my-learning\?view=progress$/);
    await expect(student.getByText('100% complete', { exact: false }).first()).toBeVisible();
    await student.goto('/wishlist');
    await expect(student.getByRole('link', { name: 'Integrated Nepali Course', exact: false }).first()).toBeVisible();
    await student.goto('/admin');
    await expect(student).toHaveURL(/\/$/);
    await student.goto(courseUrl);
    await expect(student.getByRole('link', { name: 'Continue learning', exact: false })).toBeVisible();
    await student.getByRole('button', { name: 'Profile menu', exact: true }).click();
    await student.getByRole('button', { name: 'Log out', exact: true }).click();
    await student.goto('/my-learning');
    await expect(student).toHaveURL(/\/login\?returnUrl=/);
  } finally { await context.close(); }
  expect(errors).toEqual([]);
});

test('lesson quizzes persist retries and unlock the next lesson only after a pass', async ({ page, browser }) => {
  await register(page, 'instructor', 'Quiz Teacher');
  const teacherToken = await page.evaluate(() => sessionStorage.getItem('sikai.api-token'));
  const headers = { Authorization: 'Bearer ' + teacherToken };
  const asset = await page.request.post('/api/instructor/workspaces/assets', {
    headers, multipart: { file: { name: 'practice.pdf', mimeType: 'application/pdf', buffer: practicePdf() } },
  });
  expect(asset.ok()).toBeTruthy();
  const { id: assetId } = await asset.json();
  // A half-second VP8 clip exercises the real media ended event in Chromium.
  const clip = Buffer.from('GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAILEU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHWTbuMU6uEElTDZ1OsggEyTbuMU6uEHFO7a1OsggH17AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmsCrXsYMPQkBNgIxMYXZmNjMuMS4xMDJXQYxMYXZmNjMuMS4xMDJEiYhAf0AAAAAAABZUrmvXrgEAAAAAAABO14EBc8WIXtr1d7o4JHicgQAitZyDdW5kiIEAhoVWX1ZQOIOBASPjg4QO5rKA4JCwgRC6gRCagQJVsIRVuYEBVe6BAOwBAAAAAAAAAgAAElTDZ/pzc59jwIBnyJlFo4dFTkNPREVSRIeMTGF2ZjYzLjEuMTAyc3PVY8CLY8WIXtr1d7o4JHhnyKBFo4dFTkNPREVSRIeTTGF2YzYzLjEuMTAyIGxpYnZweGfIoUWjiERVUkFUSU9ORIeTMDA6MDA6MDAuNTAwMDAwMDAwAB9DtnW/54EAo6OBAACAEAIAnQEqEAAQAABHCIWFiIWEiAICAAwNYAD+/6tQgKOVgQD6ALEBAAUQrAAYABhYL/QACAAAHFO7a5G7j7OBALeK94EB8YIBsfCBAw==', 'base64');
  const videoAsset = await page.request.post('/api/instructor/workspaces/assets', {
    headers, multipart: { file: { name: 'greeting.webm', mimeType: 'video/webm', buffer: clip } },
  });
  expect(videoAsset.ok()).toBeTruthy();
  const { id: videoId } = await videoAsset.json();
  const id = 'ce66cbc0-35ff-4c24-8e09-a3bb8dc59377';
  const quiz = [
    { prompt: 'Which phrase is a greeting?', options: ['Hello', 'Goodbye'], correct: 0 },
    { prompt: 'Which phrase is a farewell?', options: ['Hello again', 'See you later'], correct: 1 },
  ];
  const draft = await page.request.put('/api/instructor/workspaces/' + id, { headers, data: { revision: 0, course: {
    id, title: 'Speaking Quiz Course', description: 'Practise greetings.', category: 'Languages', subcategory: 'English',
    level: 'BEGINNER', price: 0, durationHours: 1, emoji: 'A', accent: 'teal',
    topics: [{ id: 'new-topic', title: 'Speaking practice', lessons: [
      { id: 'first', title: 'Greetings', kind: 'video', assetId: videoId, duration: 0.5, quiz },
      { id: 'second', title: 'Farewells', kind: 'pdf', assetId, freePreview: true },
    ] }],
  } } });
  expect(draft.ok()).toBeTruthy();
  const publication = await page.request.post('/api/instructor/workspaces/' + id + '/publish', {
    headers, data: { revision: (await draft.json()).revision },
  });
  expect(publication.ok()).toBeTruthy();
  const { id: courseId } = await publication.json();
  const curriculum = await page.request.get('/api/courses/' + courseId + '/content', { headers });
  const [first, second] = (await curriculum.json())[0].lessons;
  const planPath = '/api/courses/' + courseId + '/weekly-plan';
  const week = await page.request.put(planPath, { headers, data: {
    startsOn:'2026-01-05', objective:'Recognize greetings and farewells.', published:true, lessonId:first.id, assignmentIds:[],
  } });
  expect(week.ok()).toBeTruthy();
  const insightsPath = planPath + '/' + (await week.json()).id + '/insights';
  const student = await browser.newPage();
  try {
    await register(student, 'student', 'Quiz Student');
    const token = await student.evaluate(() => sessionStorage.getItem('sikai.api-token'));
    const studentHeaders = { Authorization: 'Bearer ' + token };
    expect((await student.request.put('/api/me/enrollments/' + courseId, { headers: studentHeaders })).ok()).toBeTruthy();
    const mediaPath = '/api/lessons/' + second.id + '/file';
    expect((await student.request.get(mediaPath, { headers: studentHeaders })).status()).toBe(403);
    expect((await student.request.get('/api/courses/' + courseId + '/preview/' + second.id)).status()).toBe(403);
    expect((await student.request.put(`/api/me/progress/${courseId}/lessons/${first.id}`, { headers: studentHeaders })).status()).toBe(403);
    expect((await student.request.put(`/api/me/resume/${courseId}/lessons/${second.id}`,
      { headers: studentHeaders, data: { seconds: 0 } })).status()).toBe(403);
    const prompts = await student.request.get(`/api/courses/${courseId}/lessons/${first.id}/quiz`, { headers: studentHeaders });
    expect((await prompts.json()).questions[0]).not.toHaveProperty('correct');
    await student.goto(`/learn/${courseId}?lesson=${second.id}`);
    await expect(student.getByText('Pass the quiz for Greetings with at least 90% to unlock this lesson.')).toBeVisible();
    await student.getByRole('button', { name: 'Go to Greetings' }).click();
    const video = student.locator('video');
    await expect.poll(() => video.evaluate(media => (media as HTMLVideoElement).readyState)).toBeGreaterThan(0);
    const savedPosition = student.waitForResponse(response => response.url().includes(`/me/resume/${courseId}/lessons/${first.id}`) &&
      response.request().method() === 'PUT' && response.request().postDataJSON().seconds >= .2);
    await video.evaluate(media => { (media as HTMLVideoElement).currentTime = .25; });
    expect((await savedPosition).ok()).toBeTruthy();
    const secondDevice = await browser.newPage();
    try {
      await secondDevice.addInitScript(value => sessionStorage.setItem('sikai.api-token', value!), token);
      await secondDevice.goto('/my-learning');
      await expect(secondDevice.getByRole('heading', { name: 'Next live class', exact: true })).toBeVisible();
      await expect(secondDevice.getByRole('link', { name: 'View my classes', exact: true })).toBeVisible();
      await expect(secondDevice.getByRole('heading', { name: 'Next assignment due', exact: true })).toBeVisible();
      await expect(secondDevice.getByText('No upcoming assignments due.')).toBeVisible();
      await expect(secondDevice.getByText('Pass this lesson’s quiz with at least 90% to unlock Farewells.')).toBeVisible();
      await secondDevice.getByRole('link', { name: 'Continue lesson', exact: true }).click();
      await expect.poll(() => secondDevice.locator('video').evaluate(media => (media as HTMLVideoElement).currentTime)).toBeGreaterThanOrEqual(.2);
    } finally { await secondDevice.close(); }
    await video.evaluate(async (media: HTMLVideoElement) => { media.muted = true; await media.play(); });
    const quizStage = student.getByRole('region', { name: 'Lesson quiz' });
    await expect(quizStage.getByText('Question 1 of 2')).toBeVisible();
    await expect(video).toBeHidden();
    await expect(quizStage.getByRole('button', { name: 'Next question' })).toBeDisabled();
    await student.getByRole('radio', { name: 'Hello', exact: true }).check();
    await quizStage.getByRole('button', { name: 'Next question' }).click();
    await quizStage.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(student.getByRole('radio', { name: 'Hello', exact: true })).toBeChecked();
    await quizStage.getByRole('button', { name: 'Next question' }).click();
    await student.getByRole('radio', { name: 'Hello again', exact: true }).check();
    await student.getByRole('button', { name: 'Submit quiz' }).click();
    await expect(student.getByText('1 of 2 correct.')).toBeVisible();
    const firstResults = await page.request.get(insightsPath,{headers});
    expect(firstResults.ok()).toBeTruthy();
    expect((await firstResults.json()).summaries[0].prompts[0]).toEqual({
      label:'Which phrase is a farewell?',missed:1,attempted:1,
    });
    await expect(student.getByRole('button', { name: 'Next lesson locked' })).toBeDisabled();
    await student.getByRole('button', { name: 'Retry quiz' }).click();
    await student.getByRole('radio', { name: 'Hello', exact: true }).check();
    await quizStage.getByRole('button', { name: 'Next question' }).click();
    await student.getByRole('radio', { name: 'See you later', exact: true }).check();
    await student.getByRole('button', { name: 'Submit quiz' }).click();
    await expect(student.getByText('2 of 2 correct.')).toBeVisible();
    const retryResults = await page.request.get(insightsPath,{headers});
    expect((await retryResults.json()).summaries[0].prompts).toEqual(quiz.map(q => ({
      label:q.prompt,missed:0,attempted:1,
    })).sort((a,b) => a.label.localeCompare(b.label)));
    await quizStage.getByRole('button', { name: 'Next lesson', exact: true }).click();
    await expect(student).toHaveURL(new RegExp('lesson=' + second.id + '$'));
    await student.reload();
    await expect(student.getByRole('link', { name: 'Open PDF' })).toBeVisible();
    expect((await student.request.get(mediaPath, { headers: studentHeaders })).ok()).toBeTruthy();
  } finally { await student.close(); }
});

test('Nepali interface follows booking, assignments and checkout while course language stays separate', async ({ page, browser }) => {
  await register(page, 'instructor', 'Localization Teacher');
  const published = await page.request.post('/api/instructor/courses', {
    headers: {Authorization: 'Bearer ' + await page.evaluate(() => sessionStorage.getItem('sikai.api-token'))},
    data: {title:'Language metadata course', description:'Teacher-authored description', category:'Languages',
      subcategory:'English', price:0, level:'BEGINNER', durationHours:1, emoji:'E', accent:'teal', published:true, language:'English'},
  });
  expect(published.ok()).toBeTruthy();
  const course = await published.json();
  const student = await browser.newPage();
  try {
    await register(student, 'student', 'Localization Student');
    const change = student.waitForResponse(response => response.url().endsWith('/me/interface-language') &&
      response.request().method() === 'PUT' && response.request().postDataJSON().language === 'ne');
    await student.locator('.language-trigger').click();
    await student.getByRole('button', {name:'नेपाली', exact:true}).click();
    expect((await change).ok()).toBeTruthy();
    await expect(student.locator('html')).toHaveAttribute('lang','ne');
    await student.goto('/live-classes');
    await expect(student.getByRole('button', {name:'कक्षा खोज्नुहोस्', exact:true})).toBeVisible();
    await student.goto('/my-assignments');
    await expect(student.getByRole('heading', {name:'मेरा कार्यहरू', exact:true})).toBeVisible();
    await student.goto('/checkout/' + course.id);
    await expect(student.getByRole('button', {name:'निःशुल्क भर्ना पूरा गर्नुहोस्', exact:true})).toBeVisible();
    await student.goto('/courses/' + course.id);
    await expect(student.getByText('पढाउने भाषा · अङ्ग्रेजी', {exact:true})).toBeVisible();
    await expect(student.getByRole('heading', {name:'Language metadata course', exact:true})).toBeVisible();
  } finally {
    await student.close();
  }
});

test('weekly series enrollment, calendar, rescheduling, and roster share the same sessions', async ({ page, browser }) => {
  await register(page, 'instructor', 'Weekly Music Teacher');
  const teacherToken = await page.evaluate(() => sessionStorage.getItem('sikai.api-token'));
  const teacherHeaders = { Authorization: 'Bearer ' + teacherToken };
  await page.goto('/instructor/about');
  await page.getByRole('combobox', { name: 'Teaching subject', exact: true }).selectOption('Music');
  await page.getByLabel('Introduction', { exact: true }).fill('Weekly rhythm sessions');
  await page.getByLabel('Teaching languages', { exact: true }).fill('English');
  await page.getByRole('button', { name: 'Save teacher profile' }).click();
  await expect(page.getByRole('heading', { name: 'Weekly Music Teacher', exact: true })).toBeVisible();
  await page.goto('/live-classes?view=teach');
  const localInput = (time: number) => {
    const date = new Date(time);
    return new Date(time - date.getTimezoneOffset() * 60000).toISOString().slice(0,16);
  };
  await page.getByRole('combobox', { name: 'Schedule', exact: true }).selectOption({ label: 'Weekly series' });
  await page.getByLabel('Series name').fill('Rhythm cohort');
  await page.getByLabel('Weekly sessions').fill('2');
  await page.getByLabel('Student seats').fill('2');
  await page.getByLabel('Start date and time').fill(localInput(Date.now() + 4 * 60000));
  await page.getByLabel('Meeting link (optional)').fill('https://meet.example.test/rhythm');
  await page.getByRole('button', { name: 'Publish weekly series' }).click();
  await expect(page.getByRole('heading', { name: 'Your weekly series' })).toBeVisible();

  const student = await browser.newPage();
  try {
    await register(student, 'student', 'Weekly Music Student');
    const studentToken = await student.evaluate(() => sessionStorage.getItem('sikai.api-token'));
    const headers = { Authorization: 'Bearer ' + studentToken };
    await student.goto('/live-classes');
    await student.locator('.teacher-card').filter({hasText:'Weekly Music Teacher'}).getByRole('button', {name:'View available times'}).click();
    await student.getByRole('button', {name:/Rhythm cohort.*2 upcoming sessions/}).click();
    await expect(student.locator('.series-dates li')).toHaveCount(2);
    await student.getByRole('button', {name:'Enroll in series'}).click();
    await expect(student.locator('.booking-card').getByRole('heading', {name:'Rhythm cohort'})).toHaveCount(2);
    const downloadPromise = student.waitForEvent('download');
    await student.getByRole('button', {name:'Add series to calendar'}).click();
    expect((await downloadPromise).suggestedFilename()).toBe('sikai-series.ics');

    const bookings = await (await student.request.get('/api/live-classes/bookings', {headers})).json();
    expect(bookings).toHaveLength(2);
    const [first, second] = bookings;
    expect((await student.request.post(`/api/live-classes/cohorts/${first.slot.cohortId}/enroll`, {headers, data:{goals:'',timezone:'UTC'}})).status()).toBe(409);
    expect((await student.request.patch(`/api/live-classes/slots/${second.slotId}/time`, {headers, data:{start:second.slot.start + 86400000}})).status()).toBe(403);
    expect((await student.request.post(`/api/live-classes/slots/${first.slotId}/join`, {headers})).ok()).toBeTruthy();
    await page.reload();
    await page.getByText('Rhythm cohort · 2 sessions', {exact:true}).click();
    const sessions = page.locator('.series-session');
    await sessions.first().getByText('Roster and attendance (1)', {exact:true}).click();
    await expect(sessions.first().getByText('Weekly Music Student', {exact:false})).toBeVisible();
    await expect(sessions.first().getByText('Opened classroom at', {exact:false})).toBeVisible();
    await sessions.last().getByRole('button', {name:'Reschedule session'}).click();
    await sessions.last().getByLabel('New date and time', {exact:false}).fill(localInput(second.slot.start + 86400000));
    await sessions.last().getByRole('button', {name:'Save session time'}).click();
    await expect(page.getByText('Session rescheduled. Enrolled students have been notified.')).toBeVisible();
    const updated = await (await page.request.get('/api/live-classes/bookings', {headers:teacherHeaders})).json();
    expect(updated.map((entry: typeof first) => [entry.id, entry.slot.start])).toEqual([
      [first.id, first.slot.start], [second.id, second.slot.start + 86400000],
    ]);
    const rosterStudent = await browser.newPage();
    try {
      const email = await register(rosterStudent, 'student', 'Roster Music Student');
      await page.getByLabel('Student account email').fill(email);
      await page.getByRole('button', {name:'Enroll student', exact:true}).click();
      await expect(page.getByText('Student enrolled in all upcoming series sessions.')).toBeVisible();
      await rosterStudent.goto('/live-classes?view=bookings');
      await expect(rosterStudent.locator('.booking-card').getByRole('heading', {name:'Rhythm cohort'})).toHaveCount(2);
    } finally {
      await rosterStudent.close();
    }
  } finally {
    await student.close();
  }
});

test('live teacher availability, student booking, messaging, meeting link and cancellation cross accounts', async ({ page, browser }) => {
  test.setTimeout(270_000);
  await register(page, 'instructor', 'Live Teacher');
  const teacherToken = await page.evaluate(() => sessionStorage.getItem('sikai.api-token'));
  const teacherHeaders = { Authorization: 'Bearer ' + teacherToken };
  const course = await page.request.post('/api/instructor/courses', { headers: teacherHeaders, data: {
    title: 'Live music practice', description: 'Sort musical terms.', category: 'Music', subcategory: 'Musical Instruments',
    price: 0, level: 'BEGINNER', durationHours: 1, emoji: '♪', accent: 'blue', published: true,
  } });
  expect(course.ok()).toBeTruthy();
  const liveCourse = await course.json();
  const activity = await page.request.post('/api/courses/' + liveCourse.id + '/assignments/activities', { headers: teacherHeaders, data: {
    assignment: { title: 'Sort instruments', instructions: 'Place each instrument.', kind: 'classwork', maxPoints: 10 },
    image: 'data:image/png;base64,' + activityPicture.toString('base64'),
    activity: { mode: 'label', imageAlt: 'Music practice diagram',
      targets: [{ id: 1, label: 'Drums', x: .25, y: .4 }, { id: 2, label: 'Strings', x: .75, y: .4 }],
      cards: [{ id: 1, label: 'Madal', targetId: 1 }, { id: 2, label: 'Guitar', targetId: 2 }] },
  } });
  expect(activity.ok()).toBeTruthy();
  const activityId = (await activity.json()).id;
  await page.goto('/instructor/about');
  await page.getByRole('combobox', { name: 'Teaching subject', exact: true }).selectOption('Music');
  await page.getByLabel('Introduction', { exact: true }).fill('Learn madal and Nepali rhythms.');
  await page.getByLabel('Teaching languages', { exact: true }).fill('Nepali, English');
  await page.getByRole('button', { name: 'Save teacher profile', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Live Teacher', exact: true })).toBeVisible();
  await page.goto('/live-classes?view=teach');
  const future = new Date(Date.now() + 3 * 86400000);
  const local = new Date(future.getTime() - future.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  await page.getByLabel('Start date and time', { exact: true }).fill(local);
  await page.getByLabel('Session title', { exact: true }).fill('Music practice');
  await page.getByRole('button', { name: 'Publish available time', exact: true }).click();
  await expect(page.getByText('Availability published.', { exact: false })).toBeVisible();

  const context = await browser.newContext(); const student = await context.newPage();
  try {
    await register(student, 'student', 'Live Student');
    await student.goto('/live-classes');
    await student.locator('.teacher-card').filter({ has: student.getByRole('heading', { name: 'Live Teacher', exact: true }) }).getByRole('button', { name: 'View available times', exact: true }).click();
    await student.locator('.slot-list button').first().click();
    await student.getByRole('textbox', { name: 'What would you like to learn?', exact: true }).fill('Practice rhythm');
    await student.getByRole('button', { name: 'Confirm booking', exact: true }).click();
    const booking = student.locator('.booking-card').filter({ hasText: 'Live Teacher' });
    await expect(booking.getByText('Waiting for the instructor to set up the classroom.')).toBeVisible();
    await page.getByRole('textbox', { name: 'Meeting link', exact: true }).fill('https://meet.example.com/sikai-e2e');
    await page.getByRole('button', { name: 'Update link', exact: true }).click();
    await expect(page.getByText('Meeting link updated for this class.', { exact: true })).toBeVisible();
    await student.reload();
    await student.getByRole('button', { name: 'My classes', exact: true }).click();
    const joinLink = booking.getByRole('link', { name: 'Join live class', exact: true });
    await expect(joinLink).toHaveCount(0);
    await student.clock.setFixedTime(new Date(new Date(local).getTime() - 5 * 60_000));
    await expect(joinLink).toHaveAttribute('target', '_blank');
    await expect(booking.getByRole('link', { name: 'Open whiteboard' })).toHaveCount(0);
    await student.locator('summary').filter({ hasText: 'Lesson conversation' }).click();
    await student.getByLabel('Message', { exact: true }).fill('Hello teacher, ready to learn!');
    await student.getByRole('button', { name: 'Send message', exact: true }).click();
    await expect(student.getByText('Hello teacher, ready to learn!', { exact: true })).toBeVisible();
    await page.goto('/live-classes');
    await expect(page.getByText('Practice rhythm', { exact: true })).toBeVisible();
    await page.locator('summary').filter({ hasText: 'Lesson conversation' }).click();
    await expect(page.getByText('Hello teacher, ready to learn!', { exact: true })).toBeVisible();

    await expect(booking.getByRole('link', { name: 'Open whiteboard' })).toHaveCount(0);
    await expect(page.locator('.booking-card').getByRole('link', { name: 'Open whiteboard' })).toHaveCount(0);
    const currentClassTime = new Date(future.getTime() + 60_000);
    await page.clock.setFixedTime(currentClassTime);
    await student.clock.setFixedTime(currentClassTime);
    await page.locator('.booking-card').getByRole('link', { name: 'Open whiteboard' }).click();
    await booking.getByRole('link', { name: 'Open whiteboard' }).click();
    await expect(student.getByRole('heading', { name: 'Class whiteboard' })).toBeVisible();
    await page.getByRole('button', { name: 'Activities', exact: true }).click();
    const library = page.getByLabel('Choose activity');
    await expect(library.locator('option', { hasText: 'Sort instruments' })).toHaveCount(1);
    const newActivity = await page.request.post('/api/courses/' + liveCourse.id + '/assignments/activities', {
      headers: teacherHeaders, data: {
        assignment: { title: 'Published while classroom is open', instructions: '', kind: 'classwork' },
        activity: { mode: 'match', targets: [{ id: 1, label: 'One' }, { id: 2, label: 'Two' }],
          cards: [{ id: 1, label: '1', targetId: 1 }, { id: 2, label: '2', targetId: 2 }] },
      },
    });
    expect(newActivity.ok()).toBeTruthy();
    await page.getByRole('button', { name: 'Refresh activities', exact: true }).click();
    await expect(library.locator('option', { hasText: 'Published while classroom is open' })).toHaveCount(1);
    await page.getByLabel('Choose activity').selectOption(activityId);
    const launchActivity = page.getByRole('button', { name: 'Launch for class', exact: true });
    const unpublishActivity = page.getByRole('button', { name: 'Unpublish activity', exact: true });
    const republishActivity = page.getByRole('button', { name: 'Republish activity', exact: true });
    await page.once('dialog', dialog => dialog.accept()).getByRole('button', { name: 'Unpublish activity', exact: true }).click();
    await expect(launchActivity).toBeDisabled();
    await expect(library).toHaveValue(activityId);
    await expect(library.locator('option', { hasText: /Sort instruments.*Unpublished/ })).toHaveCount(1);
    await republishActivity.click();
    await expect(unpublishActivity).toBeEnabled();
    await expect(launchActivity).toBeEnabled();
    await page.getByRole('button', { name: 'Preview activity', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Preview', exact: true })).toBeVisible();
    const duration = page.getByRole('spinbutton', { name: 'Time limit (minutes)' });
    await duration.fill('0');
    await expect(page.getByRole('button', { name: 'Launch for class' })).toBeDisabled();
    await duration.fill('5');
    await page.getByRole('button', { name: 'Launch for class' }).click();
    const studentActivity = student.getByRole('complementary', { name: 'Class activities' });
    await expect(studentActivity.getByRole('img', { name: 'Music practice diagram' })).toBeVisible();
    await expect(page.getByRole('timer', { name: 'Time remaining' })).toContainText(/(?:4:\d{2}|5:00)/);
    await expect(studentActivity.getByRole('timer', { name: 'Time remaining' })).toContainText(/4:\d{2}|5:00/);
    const teacherViews = page.getByRole('group', { name: 'Whiteboard and activity view' });
    await teacherViews.getByRole('button', { name: 'Split', exact: true }).click();
    const activityDivider = page.getByRole('separator', { name: 'Resize whiteboard and activities' });
    const splitBoard = page.locator('.board-content');
    const splitActivities = page.getByRole('complementary', { name: 'Class activities' });
    await expect(activityDivider).toBeVisible();
    const initialWidth = (await splitBoard.boundingBox())!.width;
    expect(Math.abs((await splitBoard.boundingBox())!.y - (await splitActivities.boundingBox())!.y)).toBeLessThan(2);
    await activityDivider.press('ArrowLeft');
    expect((await splitBoard.boundingBox())!.width).toBeLessThan(initialWidth);
    await teacherViews.getByRole('button', { name: 'Activities', exact: true }).click();
    await expect(splitBoard).toBeHidden();
    const wideStudent = student.viewportSize()!;
    await student.setViewportSize({ width: 768, height: wideStudent.height });
    const studentViews = student.getByRole('group', { name: 'Whiteboard and activity view' });
    await expect(studentViews.getByRole('button', { name: 'Split', exact: true })).toBeHidden();
    await expect(student.locator('.surface')).toBeHidden();
    await expect(studentActivity).toBeVisible();
    await studentViews.getByRole('button', { name: 'Whiteboard', exact: true }).click();
    await expect(student.locator('.surface')).toBeVisible();
    await studentViews.getByRole('button', { name: 'Activities', exact: true }).click();
    await student.setViewportSize(wideStudent);
    await studentActivity.getByRole('button', { name: 'Madal', exact: true }).click();
    await studentActivity.getByRole('button', { name: 'Place in Drums' }).click();
    await expect(studentActivity.getByText('Progress saved', { exact: true })).toBeVisible();
    await student.reload();
    await expect(studentActivity.locator('.target').filter({ has: student.getByRole('button', { name: 'Place in Drums' }) })
      .getByRole('button', { name: 'Madal', exact: true })).toBeVisible();
    await expect(page.getByText('Working', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'View work' }).click();
    await expect(page.getByRole('heading', { name: /’s work/ })).toBeVisible();
    await studentActivity.getByRole('button', { name: 'Guitar', exact: true }).click();
    await studentActivity.getByRole('button', { name: 'Place in Strings' }).click();
    await student.once('dialog', dialog => dialog.accept()).getByRole('button', { name: 'Submit activity' }).click();
    await expect(page.getByText('Finished', { exact: true })).toBeVisible();
    const submissionPath = '/api/courses/' + liveCourse.id + '/assignments/' + activityId + '/submissions';
    const roster = await page.request.get(submissionPath, { headers: teacherHeaders });
    expect(roster.ok()).toBeTruthy();
    const [studentWork] = (await roster.json()).submissions;
    const snapshot = await page.request.get(submissionPath + '/' + studentWork.studentId + '/activity', { headers: teacherHeaders });
    expect(snapshot.ok()).toBeTruthy();
    expect((await snapshot.json()).placements).toHaveLength(2);
    const review = await page.request.put(submissionPath + '/' + studentWork.studentId + '/review', {
      headers: teacherHeaders, data: { score: 10, feedback: 'Both instruments are in the right group.' },
    });
    expect(review.ok()).toBeTruthy();
    await expect(studentActivity.getByText('Grade 10 / 10', { exact: true })).toBeVisible();
    await duration.fill('2');
    await page.once('dialog', dialog => dialog.accept()).getByRole('button', { name: 'Run again', exact: true }).click();
    await expect(studentActivity.getByRole('timer', { name: 'Time remaining' })).toContainText(/1:\d{2}|2:00/);
    await expect(studentActivity.getByText('Your earlier graded submission is saved.', { exact: false })).toBeVisible();
    const bank = studentActivity.locator('.bank');
    await bank.getByRole('button', { name: 'Madal', exact: true }).click();
    await studentActivity.getByRole('button', { name: 'Place in Strings' }).click();
    await bank.getByRole('button', { name: 'Guitar', exact: true }).click();
    await studentActivity.getByRole('button', { name: 'Place in Drums' }).click();
    await studentActivity.getByRole('button', { name: 'Finish activity' }).click();
    await expect(studentActivity.getByText('Activity finished', { exact: true })).toBeVisible();
    await expect(page.getByText(/Needs review.*0 of 2 correct/)).toBeVisible();
    await page.getByRole('checkbox', { name: 'Show private ranking' }).check();
    await expect(page.locator('.progress-row').getByText('#1', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'View work', exact: true }).click();
    await expect(page.getByText(/Madal.*Placed in Strings.*Expected Drums/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Madal, incorrect placement' })).toBeVisible();
    await expect(studentActivity.getByRole('checkbox', { name: 'Show private ranking' })).toHaveCount(0);
    await expect(studentActivity.getByRole('region', { name: 'Class summary' })).toHaveCount(0);
    const original = await page.request.get(submissionPath + '/' + studentWork.studentId + '/activity', { headers: teacherHeaders });
    expect((await original.json()).placements).toEqual([{ cardId: 1, targetId: 1 }, { cardId: 2, targetId: 2 }]);
    await page.getByRole('button', { name: 'Close and reveal answers' }).click();
    await expect(studentActivity.getByRole('heading', { name: 'Correct placements' })).toBeVisible();
    await page.getByRole('button', { name: 'Share class summary' }).click();
    const sharedSummary = studentActivity.getByRole('region', { name: 'Class summary' });
    await expect(sharedSummary.getByText('0 of 1 submissions had every card correct.')).toBeVisible();
    await expect(sharedSummary.getByText('Drums · 1 missed placement')).toBeVisible();
    await page.getByRole('button', { name: 'Hide class summary' }).click();
    await expect(sharedSummary).toHaveCount(0);
    await page.once('dialog', dialog => dialog.accept()).getByRole('button', { name: 'Unpublish activity' }).click();
    await expect(library.locator('option', { hasText: /Sort instruments.*Unpublished/ })).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'Run again', exact: true })).toBeDisabled();
    await expect(studentActivity).toBeHidden();
    await studentViews.getByRole('button', { name: 'Activities', exact: true }).click();
    await expect(studentActivity.getByText('Grade 10 / 10', { exact: true })).toBeVisible();
    await republishActivity.click();
    await expect(page.getByRole('button', { name: 'Run again', exact: true })).toBeEnabled();
    await page.getByRole('button', { name: 'Math K–10' }).click();
    await expect(page.getByRole('heading', { name: 'Count and Match' })).toBeVisible();
    await page.getByLabel('Grade', { exact: true }).selectOption('5');
    await expect(page.getByRole('heading', { name: 'Decimal Number Line' })).toBeVisible();
    await expect(duration).toHaveValue('4');
    await page.getByRole('button', { name: 'Preview activity' }).click();
    await expect(page.getByRole('img', { name: /A number line marked/ })).toBeVisible();
    const grade = page.getByLabel('Grade', { exact: true });
    const mathActivity = page.getByLabel('Math activity', { exact: true });
    for (let gradeNumber = 0; gradeNumber <= 10; gradeNumber++) {
      await grade.selectOption(String(gradeNumber));
      await expect(mathActivity.locator('option')).toHaveCount(gradeNumber >= 9 ? 17 : 15);
    }
    await mathActivity.selectOption('math-cc-10-trig-toolbox');
    await expect(page.getByText('Use similarity, scale factors, and trigonometric ratios.', { exact: false })).toBeVisible();
    await mathActivity.selectOption('math-trig-ratios');
    await expect(page.getByRole('heading', { name: 'Choose the Trig Ratio' })).toBeVisible();
    await page.getByRole('button', { name: 'Preview activity' }).click();
    await expect(page.getByRole('img', { name: /Triangle A highlights/ })).toBeVisible();
    await page.getByRole('button', { name: 'Customize a copy' }).click();
    await page.getByLabel('Course for template copy').selectOption(String(liveCourse.id));
    await expect(page.getByRole('link', { name: 'Open activity editor (new tab)' })).toHaveAttribute('href', /mathTemplate=math-trig-ratios/);
    await page.getByRole('button', { name: 'Launch for class', exact: true }).click();
    await expect(studentActivity.getByRole('img', { name: /Triangle A highlights/ })).toBeVisible();
    for (const [ratio, triangle] of [['sin θ', 'Triangle A'], ['cos θ', 'Triangle B'], ['tan θ', 'Triangle C']]) {
      await studentActivity.getByRole('button', { name: ratio, exact: true }).click();
      await studentActivity.getByRole('button', { name: 'Place in ' + triangle }).click();
    }
    await studentActivity.getByRole('button', { name: 'Finish activity' }).click();
    await expect(page.getByText(/Correct.*3 of 3 correct/)).toBeVisible();
    await student.getByRole('button', { name: 'Back to whiteboard' }).click();
    await page.getByRole('button', { name: 'Back to whiteboard' }).click();
    await expect(student.getByRole('link', { name: 'Open video call' })).toHaveAttribute('href', 'https://meet.example.com/sikai-e2e');
    await student.getByRole('button', { name: 'Calculator', exact: true }).click();
    const calculator = student.locator('app-whiteboard-calculator');
    await expect(student.locator('.board-sidebar .slides + app-whiteboard-calculator')).toBeVisible();
    await expect(student.locator('.surface app-whiteboard-calculator')).toHaveCount(0);
    const display = calculator.getByLabel('Calculator expression');
    await calculator.getByRole('button', { name: '7', exact: true }).click();
    await calculator.getByRole('button', { name: '×', exact: true }).click();
    await calculator.getByRole('button', { name: '6', exact: true }).click();
    await calculator.getByRole('button', { name: 'Calculate result' }).click();
    await expect(display).toHaveValue('42');
    await calculator.getByLabel('Calculator mode').selectOption('scientific');
    await display.fill('sin(30)+sqrt(9)+2^3');
    await display.press('Enter');
    await expect(display).toHaveValue('11.5');
    const calculatorHandle = calculator.getByRole('button', { name: 'Move calculator' });
    await calculatorHandle.scrollIntoViewIfNeeded();
    const originalPanel = (await calculator.boundingBox())!;
    const grip = (await calculatorHandle.boundingBox())!;
    await student.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
    await student.mouse.down();
    await student.mouse.move(grip.x + grip.width / 2 + 110, grip.y + grip.height / 2 - 20, { steps: 5 });
    await student.mouse.up();
    await expect(calculator).toHaveCSS('position', 'fixed');
    expect((await calculator.boundingBox())!.x).toBeGreaterThan(originalPanel.x + 50);
    await expect(display).toHaveValue('11.5');
    await calculator.getByRole('button', { name: 'Dock calculator' }).click();
    await expect(calculator).toHaveCSS('position', 'static');
    await calculator.getByRole('button', { name: 'Close calculator' }).click();
    await expect(calculator).toHaveCount(0);
    await page.getByRole('button', { name: 'Calculator', exact: true }).click();
    const teacherCalculator = page.locator('app-whiteboard-calculator');
    const teacherDisplay = teacherCalculator.getByLabel('Calculator expression');
    const sharedCalculation = student.getByLabel('Teacher calculation', { exact: true });
    await teacherDisplay.fill('8×9');
    await expect(sharedCalculation).toHaveText('8×9');
    await teacherDisplay.press('Enter');
    await expect(sharedCalculation).toHaveText('72');
    const liveCalculator = student.getByRole('region', { name: 'Teacher’s calculator' });
    await expect(liveCalculator.getByText('8×9 =', { exact: true })).toBeVisible();
    await expect(liveCalculator.getByRole('textbox')).toHaveCount(0);
    await teacherCalculator.getByLabel('Calculator mode').selectOption('scientific');
    await expect(liveCalculator.getByText('Scientific · DEG · Live', { exact: true })).toBeVisible();
    await teacherCalculator.getByRole('button', { name: 'Sharing live' }).click();
    await expect(sharedCalculation).toHaveCount(0);
    await teacherCalculator.getByRole('button', { name: 'Close calculator' }).click();
    const beforeSlides = (await page.locator('.surface').boundingBox())!.width;
    await page.getByRole('button', { name: 'Show slides', exact: true }).click();
    expect((await page.locator('.surface').boundingBox())!.width).toBeCloseTo(beforeSlides);
    await page.getByLabel('Slide title').fill('Rhythm notes');
    await page.locator('input[type=file]').setInputFiles({
      name: 'rhythm.png',
      mimeType: 'image/png',
      buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64'),
    });
    await student.getByRole('button', { name: 'Show slides', exact: true }).click();
    await student.getByRole('button', { name: 'Rhythm notes' }).click();
    await student.getByRole('button', { name: 'Close slides drawer' }).click();
    await expect(student.getByRole('img', { name: 'Rhythm notes', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Upload slide image' })).toBeEnabled();
    await page.getByRole('button', { name: 'Close slides drawer' }).click();
    await page.getByRole('button', { name: 'Highlighter' }).click();
    await page.locator('.surface svg').click({ position: { x: 45, y: 40 } });
    await expect(student.locator('.surface [data-tool=highlighter]')).toHaveCount(1);
    await student.getByRole('button', { name: 'Text', exact: true }).click();
    await student.locator('.surface svg').click({ position: { x: 50, y: 65 } });
    const liveAnswerInput = student.getByRole('textbox', { name: 'Type your answer' });
    await expect(liveAnswerInput).toBeFocused();
    await expect(liveAnswerInput).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await liveAnswerInput.fill('Practice here');
    await student.getByRole('button', { name: 'Apply answer' }).click();
    const teacherAnswer = page.locator('.surface [data-live-answer]');
    const studentAnswer = student.locator('.surface [data-live-answer]');
    await expect(teacherAnswer).toHaveText('Practice here');
    const liveX = Number(await teacherAnswer.getAttribute('x'));
    await studentAnswer.getByText('Practice here').click();
    await expect(liveAnswerInput).toHaveValue('Practice here');
    await liveAnswerInput.fill('Practice here\nTry a second rhythm');
    const liveFontSize = student.getByRole('group', { name: 'Font size', exact: true });
    await liveFontSize.getByRole('button', { name: 'Decrease font size' }).click();
    await expect(liveFontSize).toHaveAttribute('aria-description', 'Current size 20');
    await liveFontSize.getByRole('button', { name: 'Increase font size' }).click();
    await liveFontSize.getByRole('button', { name: 'Increase font size' }).click();
    await expect(liveFontSize).toHaveAttribute('aria-description', 'Current size 32');
    await student.getByRole('button', { name: 'Move answer' }).press('ArrowRight');
    await student.getByRole('button', { name: 'Resize answer' }).press('ArrowRight');
    await student.getByRole('button', { name: 'Apply answer' }).click();
    await expect(teacherAnswer).toContainText('Try a second rhythm');
    await expect(teacherAnswer).toHaveAttribute('width', '360');
    await expect(teacherAnswer.locator('.live-answer')).toHaveCSS('font-size', '32px');
    expect(Number(await teacherAnswer.getAttribute('x'))).toBeGreaterThan(liveX);
    await student.getByLabel('Show marks').selectOption({ label: 'Live Teacher (teacher)' });
    await expect(studentAnswer).toHaveCount(0);
    await expect(student.locator('.surface [data-tool=highlighter]')).toHaveCount(1);
    await student.getByRole('button', { name: 'Undo my mark' }).click();
    await expect(teacherAnswer).toHaveCount(0);
    await student.getByLabel('Show marks').selectOption('all');
    await student.getByRole('button', { name: 'Equation', exact: true }).click();
    await student.locator('.surface svg').click({ position: { x: 80, y: 85 } });
    const liveEquation = student.getByRole('textbox', { name: 'Type your equation' });
    const liveKeypad = student.getByRole('group', { name: 'Equation keypad' });
    await liveKeypad.getByRole('button', { name: 'Fraction', exact: true }).click();
    await student.keyboard.type('1');
    await liveKeypad.getByRole('button', { name: 'Next blank', exact: true }).click();
    await liveKeypad.getByRole('button', { name: 'Square root', exact: true }).click();
    await student.keyboard.type('4');
    await expect(liveEquation).toHaveValue('frac(1,sqrt(4))');
    await student.getByRole('button', { name: 'Apply answer' }).click();
    await expect(teacherAnswer.locator('mfrac msqrt')).toHaveText('4');
    await student.getByRole('button', { name: 'Undo my mark' }).click();
    await expect(teacherAnswer).toHaveCount(0);
    await student.getByRole('combobox', { name: 'Shape', exact: true }).selectOption('rectangle');
    await student.getByRole('button', { name: 'Dotted', exact: true }).click();
    const surface = student.locator('.surface svg');
    await surface.scrollIntoViewIfNeeded();
    const bounds = (await surface.boundingBox())!;
    await student.mouse.move(bounds.x + 100, bounds.y + 45);
    await student.mouse.down();
    await student.mouse.move(bounds.x + 190, bounds.y + 95, { steps: 4 });
    await student.mouse.up();
    await expect(page.locator('.surface [data-tool=rectangle]')).toHaveCount(1);
    await expect(page.locator('.surface [data-tool=rectangle]')).toHaveAttribute('stroke-dasharray', '0.1 9');
    await student.getByRole('button', { name: 'Eraser', exact: true }).click();
    const eraserBounds = (await surface.boundingBox())!;
    await student.mouse.move(eraserBounds.x + 140, eraserBounds.y + 40);
    const eraserCursor = student.locator('.eraser-cursor');
    await expect(eraserCursor).toHaveAttribute('r', '15');
    await student.mouse.wheel(0, 100);
    await expect(eraserCursor).toHaveAttribute('r', '12');
    await student.mouse.wheel(0, -100);
    await expect(eraserCursor).toHaveAttribute('r', '15');
    await student.mouse.wheel(0, -100);
    await expect(eraserCursor).toHaveAttribute('r', '18');
    await student.mouse.down();
    await student.mouse.move(eraserBounds.x + 140, eraserBounds.y + 53, { steps: 3 });
    await student.mouse.up();
    await expect(page.locator('.surface mask .erase-mask')).toHaveCount(1);
    await expect(page.locator('.surface mask .erase-mask')).toHaveAttribute('stroke-width', '36');
    await expect(page.locator('.surface g[mask] [data-tool=rectangle]')).toBeVisible();
    await expect(page.locator('.surface [data-tool=highlighter]')).toHaveCount(1);
    await student.getByRole('button', { name: 'Pen', exact: true }).click();
    await student.getByRole('button', { name: 'Bold', exact: true }).click();
    await surface.click({ position: { x: 85, y: 75 } });
    await expect(page.locator('.surface [data-tool=pen]')).toHaveAttribute('stroke-width', '8');
    await student.getByRole('combobox', { name: 'Shape', exact: true }).selectOption('circle');
    await student.getByRole('button', { name: 'Dashed', exact: true }).click();
    await surface.scrollIntoViewIfNeeded();
    const circleBounds = (await surface.boundingBox())!;
    await student.mouse.move(circleBounds.x + 245, circleBounds.y + 95);
    await student.mouse.down();
    await student.mouse.move(circleBounds.x + 280, circleBounds.y + 95, { steps: 4 });
    await student.mouse.up();
    const sharedCircle = page.locator('.surface [data-tool=circle]');
    await expect(sharedCircle).toHaveAttribute('d', / A /);
    await expect(sharedCircle).toHaveAttribute('stroke-dasharray', '12 8');
    await student.getByRole('combobox', { name: 'Sticky note' }).selectOption('pink');
    const studentNote = student.locator('app-whiteboard-note.pink');
    const sharedNote = page.locator('app-whiteboard-note.pink');
    await studentNote.getByRole('textbox').fill('Practice the second line');
    await expect(sharedNote.getByRole('textbox')).toHaveValue('Practice the second line');
    await expect(sharedNote.getByRole('textbox')).not.toBeEditable();
    await studentNote.getByRole('button', { name: 'Move sticky note' }).scrollIntoViewIfNeeded();
    const handle = (await studentNote.getByRole('button', { name: 'Move sticky note' }).boundingBox())!;
    await student.mouse.move(handle.x + 12, handle.y + 10);
    await student.mouse.down();
    await student.mouse.move(handle.x + 85, handle.y + 50, { steps: 4 });
    await student.mouse.up();
    const left = await studentNote.evaluate(note => note.style.left);
    expect(left).not.toBe('6%');
    await expect.poll(() => sharedNote.evaluate(note => note.style.left)).toBe(left);
    const resizeHandle = studentNote.getByRole('button', { name: 'Resize sticky note' });
    await resizeHandle.scrollIntoViewIfNeeded();
    const resize = (await resizeHandle.boundingBox())!;
    await student.mouse.move(resize.x + 10, resize.y + 8);
    await student.mouse.down();
    await student.mouse.move(resize.x + 100, resize.y + 60, { steps: 4 });
    await student.mouse.up();
    await expect.poll(() => studentNote.evaluate(note => note.style.width)).not.toBe('25%');
    const width = await studentNote.evaluate(note => note.style.width);
    await expect.poll(() => sharedNote.evaluate(note => note.style.width)).toBe(width);
    await page.getByRole('combobox', { name: 'Sticky note' }).selectOption('yellow');
    await expect(student.locator('app-whiteboard-note:not(.pink)')).toHaveCount(1);
    const insert = page.getByLabel('Insert whiteboard object');
    for (const [kind, field, value] of [
      ['Table', 'Row 1, column 1', 'Instrument'],
      ['Bar graph', 'Bar 2 value', '12'],
      ['Flowchart', 'Flowchart step 1', 'Listen to the beat'],
    ]) {
      await insert.click();
      await page.getByRole('button', { name: kind, exact: true }).click();
      const editor = page.getByLabel(field, { exact: true });
      await editor.fill(value);
      const sharedField = student.getByLabel(field, { exact: true });
      if (kind === 'Flowchart') {
        const watching = student.locator('app-whiteboard-note').filter({ has: sharedField });
        await expect(watching.getByRole('button', { name: 'Bold' })).toBeDisabled();
        await expect(watching.getByText('Typing in a box')).toBeVisible();
        await expect(sharedField).toHaveValue(value);
      }
      await editor.press('Tab');
      await expect(sharedField).toHaveValue(value);
      await expect(sharedField).toHaveAttribute('readonly', '');
      if (kind === 'Table') {
        const table = page.locator('app-whiteboard-note').filter({ has: editor });
        await table.getByRole('button', { name: '+ Row', exact: true }).click();
        await table.getByRole('button', { name: '+ Column', exact: true }).click();
        await expect(table.getByLabel('Row 4, column 4')).toBeVisible();
        await table.getByRole('button', { name: 'Remove last row' }).click();
        await table.getByRole('button', { name: 'Rotate clockwise' }).click();
        await expect(student.getByLabel('Row 3, column 4')).toBeVisible();
        await expect(student.getByLabel('Row 4, column 4')).toHaveCount(0);
        await expect(student.getByLabel('Whiteboard table').locator('..')).toHaveCSS('rotate', '90deg');
        await expect(sharedField).toHaveValue(value);
      }
      if (kind === 'Bar graph') {
        await expect(student.getByLabel('Bar 2 label')).toHaveValue('B');
        await expect(student.getByRole('img', { name: 'Value axis from 0 to 20' })).toBeVisible();
        await page.getByRole('button', { name: '+ Bar', exact: true }).click();
        await expect(student.getByLabel('Bar 5 label')).toHaveValue('E');
        await page.getByRole('button', { name: 'Remove last bar' }).click();
        await expect(student.getByLabel('Bar 5 label')).toHaveCount(0);
      }
      if (kind === 'Flowchart') {
        const flowchart = page.locator('app-whiteboard-note').filter({ has: editor });
        const handle = flowchart.getByRole('button', { name: 'Resize flowchart step 1' });
        await expect(handle).toBeEmpty();
        await expect(handle).toHaveCSS('cursor', 'nwse-resize');
        await handle.scrollIntoViewIfNeeded();
        const box = (await handle.boundingBox())!;
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 16, { steps: 4 });
        await page.mouse.up();
        await expect(sharedField.locator('..')).toHaveCSS('height', '48px');
        await expect(student.getByLabel('Flowchart step 2').locator('..')).toHaveCSS('height', '32px');
        const palette = flowchart.getByRole('group', { name: 'Flowchart shapes' });
        const shapes = flowchart.getByRole('button', { name: 'Shapes' });
        await expect(palette).toHaveCount(0);
        await shapes.click();
        await palette.getByRole('button', { name: 'Decision', exact: true }).dragTo(editor);
        await shapes.click();
        await page.getByRole('button', { name: 'Add child to flowchart step 1' }).click();
        const child = page.getByLabel('Flowchart step 4', { exact: true });
        await child.fill('Try another rhythm');
        await child.press('Tab');
        const sharedBranch = student.getByRole('list', { name: 'Branches from step 1' });
        await expect(sharedBranch.getByLabel('Flowchart step 4')).toHaveValue('Try another rhythm');
        await expect(sharedField.locator('..')).toHaveAttribute('data-shape', 'decision');
        await editor.click();
        await flowchart.getByRole('button', { name: 'Bold', exact: true }).click();
        await flowchart.getByRole('button', { name: 'Italic', exact: true }).click();
        await flowchart.getByRole('button', { name: 'Increase font size' }).click();
        await flowchart.getByLabel('Box background color').fill('#fff0ab');
        await flowchart.getByLabel('Font color').fill('#334455');
        await expect(sharedField).toHaveCSS('font-weight', '700');
        await expect(sharedField).toHaveCSS('font-style', 'italic');
        await expect(sharedField).toHaveCSS('font-size', '13px');
        await expect(sharedField).toHaveCSS('color', 'rgb(51, 68, 85)');
        await expect(sharedField.locator('..').locator('svg path')).toHaveCSS('fill', 'rgb(255, 240, 171)');
        await flowchart.getByRole('button', { name: 'Connect', exact: true }).click();
        await flowchart.getByRole('button', { name: 'Connect flowchart step 4' }).click();
        await flowchart.getByRole('button', { name: 'Connect flowchart step 2' }).click();
        const sharedLink = student.locator('.flow-links [data-from="3"][data-to="1"] path');
        await expect(sharedLink).toHaveAttribute('d', /^M.+/);
        const originalRoute = await sharedLink.getAttribute('d');
        await expect(flowchart.getByRole('button', { name: 'Adjust arrows' })).toHaveCount(0);
        const grip = flowchart.locator('[data-from="3"][data-to="1"] .flow-link-grip');
        await grip.hover();
        const linkBounds = (await grip.boundingBox())!;
        const linkPoint = { x: linkBounds.x + linkBounds.width / 2, y: linkBounds.y + linkBounds.height / 2 };
        await page.mouse.move(linkPoint.x, linkPoint.y);
        await page.mouse.down();
        await page.mouse.move(linkPoint.x, linkPoint.y + 20, { steps: 4 });
        await page.mouse.up();
        await expect(sharedLink).not.toHaveAttribute('d', originalRoute!);
        const position = (target: typeof sharedField) => target.locator('..').evaluate((box: HTMLElement) => {
          const { x, y } = box.getBoundingClientRect();
          return [Math.round(x), Math.round(y)];
        });
        const originalPosition = await position(sharedField);
        const left = flowchart.getByRole('button', { name: 'Add box on the left of flowchart step 1' });
        await expect(left).toHaveCSS('opacity', '0');
        await left.hover();
        await expect(left).toHaveCSS('opacity', '1');
        await left.click();
        await flowchart.getByRole('button', { name: 'Add box on the right of flowchart step 1' }).click();
        const leftBox = student.getByLabel('Flowchart step 5');
        const rightBox = student.getByLabel('Flowchart step 6');
        await expect(leftBox).toBeVisible();
        await expect(rightBox).toBeVisible();
        expect((await leftBox.boundingBox())!.x).toBeLessThan((await sharedField.boundingBox())!.x);
        expect((await rightBox.boundingBox())!.x).toBeGreaterThan((await sharedField.boundingBox())!.x);
        await expect.poll(() => position(sharedField)).toEqual(originalPosition);
        await expect(student.locator('.flow-links path')).toHaveCount(6);
        const hoverGrip = flowchart.locator('[data-from="0"][data-to="5"] .flow-link-grip');
        await expect(hoverGrip).toHaveCSS('opacity', '0');
        await hoverGrip.hover();
        await expect(hoverGrip).toHaveCSS('opacity', '1');
        const sideLink = student.locator('.flow-links [data-from="0"][data-to="5"] path');
        const sideRoute = await sideLink.getAttribute('d');
        const beforeMove = await position(rightBox);
        const moveEdge = flowchart.locator('[data-flow-index="5"] .flow-move-edge');
        await moveEdge.hover();
        const moveBounds = (await moveEdge.boundingBox())!;
        const moveX = moveBounds.x + moveBounds.width / 2;
        const moveY = moveBounds.y + moveBounds.height / 2;
        await page.mouse.move(moveX, moveY);
        await page.mouse.down();
        await page.mouse.move(moveX, moveY + 24, { steps: 4 });
        await expect(student.getByText('Moving a box', { exact: true })).toBeVisible();
        await expect.poll(() => position(rightBox)).toEqual([beforeMove[0], beforeMove[1] + 24]);
        await page.mouse.up();
        await expect.poll(() => position(rightBox)).toEqual([beforeMove[0], beforeMove[1] + 24]);
        await expect(sideLink).not.toHaveAttribute('d', sideRoute!);
        await expect.poll(() => position(sharedField)).toEqual(originalPosition);
        await page.getByLabel('Flowchart step 6', { exact: true }).press('Delete');
        await expect(rightBox).toHaveCount(0);
        await expect(student.locator('.flow-links path')).toHaveCount(5);
        await flowchart.getByRole('button', { name: 'Select flowchart for zoom' }).click();
        const canvas = flowchart.getByRole('region', { name: /Flowchart canvas/ });
        await canvas.hover();
        await page.mouse.wheel(0, -120);
        await expect(canvas.locator('.flow-tree')).toHaveCSS('zoom', '1.1');
        await page.mouse.wheel(0, 120);
        await expect(canvas.locator('.flow-tree')).toHaveCSS('zoom', '1');
        await flowchart.getByRole('button', { name: 'Rotate clockwise' }).click();
        await expect(student.locator('.flow.rotatable')).toHaveCSS('rotate', '90deg');
        await expect(sharedField).toHaveValue(value);
      }
    }
    await insert.click();
    await page.getByRole('button', { name: 'Histogram', exact: true }).click();
    await page.getByLabel('Bin width', { exact: true }).fill('5');
    await page.getByLabel('Bin width', { exact: true }).press('Tab');
    await page.getByLabel('Bin 2 frequency').fill('7');
    await page.getByLabel('Bin 2 frequency').press('Tab');
    await expect(student.getByLabel('Bin 2 frequency')).toHaveValue('7');
    await expect(student.getByRole('img', { name: 'Frequency axis from 0 to 8' })).toBeVisible();
    await expect(student.getByText('5 to <10', { exact: true })).toBeVisible();
    await insert.click();
    await page.getByRole('button', { name: 'Pie chart', exact: true }).click();
    await page.getByLabel('Slice 1 label', { exact: true }).fill('Practice');
    await page.getByLabel('Slice 1 size', { exact: true }).fill('3');
    await page.getByLabel('Slice 1 size', { exact: true }).press('Tab');
    const pie = student.getByRole('list', { name: 'Pie chart slices' });
    await expect(pie.getByRole('listitem').first()).toContainText('Practice');
    await expect(pie.getByRole('listitem').first()).toContainText('50%');
    await page.getByRole('button', { name: 'Split slice 1', exact: true }).click();
    await expect(pie.getByRole('listitem')).toHaveCount(5);
    await expect(pie.getByRole('listitem').first()).toContainText('25%');

    await insert.click();
    await page.getByRole('button', { name: 'Countdown timer', exact: true }).click();
    const timer = page.locator('app-whiteboard-activity').filter({ has: page.getByRole('timer') });
    const sharedTimer = student.locator('app-whiteboard-activity').filter({ has: student.getByRole('timer') });
    await timer.getByLabel('Timer duration in seconds').fill('30');
    await timer.getByLabel('Timer duration in seconds').press('Tab');
    await timer.getByRole('button', { name: 'Start', exact: true }).click();
    await expect(sharedTimer.getByText('Running', { exact: true })).toBeVisible();
    const tenSecondsLater = new Date(currentClassTime.getTime() + 10_000);
    await page.clock.setFixedTime(tenSecondsLater);
    await student.clock.setFixedTime(tenSecondsLater);
    await expect(sharedTimer.getByRole('timer')).toHaveText('0:20');
    await timer.getByRole('button', { name: 'Pause', exact: true }).click();
    await expect(sharedTimer.getByText('Paused', { exact: true })).toBeVisible();
    await timer.getByRole('button', { name: 'Resume', exact: true }).click();
    await expect(sharedTimer.getByText('Running', { exact: true })).toBeVisible();
    await timer.getByRole('button', { name: 'Reset', exact: true }).click();
    await expect(sharedTimer.getByRole('timer')).toHaveText('0:30');
    await insert.click();
    await expect(page.getByRole('button', { name: 'Number line', exact: true })).toBeHidden();
    await insert.press('Escape');
    const tools = page.getByLabel('Subject tools');
    await tools.click();
    await page.getByRole('button', { name: 'Maths', exact: true }).click();
    const mathsSidebar = page.getByRole('complementary', { name: 'Maths tools' });
    await expect(mathsSidebar).toBeVisible();
    const gradeFilter = mathsSidebar.getByLabel('Maths audience');
    await student.getByLabel('Subject tools').click();
    await student.getByRole('button', { name: 'Maths', exact: true }).click();
    const studentMaths = student.getByRole('complementary', { name: 'Maths tools' });
    await gradeFilter.selectOption('elementary');
    const starterTools = studentMaths.getByRole('group', { name: 'Starter Maths tools' });
    await expect(starterTools.getByRole('button')).toHaveCount(6);
    await expect(starterTools.getByRole('button', { name: 'Number Blocks' })).toBeVisible();
    await expect(studentMaths.getByLabel('Maths audience')).toHaveCount(0);
    await mathsSidebar.getByRole('button', { name: 'Show all tools for class' }).click();
    await expect(studentMaths.getByText('Advanced Math', { exact: false })).toBeVisible();
    await mathsSidebar.getByRole('button', { name: 'Restore grade menu' }).click();
    await expect(starterTools.getByRole('button')).toHaveCount(6);
    await gradeFilter.selectOption('secondary');
    await expect(mathsSidebar.getByText('Basic Maths', { exact: false })).toHaveCount(0);
    await expect(studentMaths.getByText('Trigonometry', { exact: false })).toBeVisible();
    await expect(studentMaths.getByText('Measurement', { exact: false })).toBeVisible();
    await gradeFilter.selectOption('all');
    await studentMaths.getByRole('button', { name: 'Close Maths tools' }).click();
    const mathsSearch = mathsSidebar.getByLabel('Search Maths tools');
    await mathsSearch.fill('unit converter');
    await expect(mathsSidebar.getByRole('button', { name: 'Unit Converter', exact: true })).toBeVisible();
    await mathsSearch.clear();
    await page.getByRole('button', { name: 'Number line', exact: true }).click();
    const step = page.getByLabel('Number line step');
    await step.fill('0.5');
    await step.press('Tab');
    await page.getByRole('button', { name: 'Mark 1.5 on number line', exact: true }).click();
    await expect(student.getByRole('button', { name: 'Mark 1.5 on number line', exact: true })).toHaveAttribute('aria-pressed', 'true');
    const drawOnSurface = async (label: string, startX: number, startY: number, endX: number, endY: number) => {
      const surface = page.getByLabel(label, { exact: true });
      await surface.scrollIntoViewIfNeeded();
      const bounds = (await surface.boundingBox())!;
      await page.mouse.move(bounds.x + bounds.width * startX, bounds.y + bounds.height * startY);
      await page.mouse.down();
      await page.mouse.move(bounds.x + bounds.width * endX, bounds.y + bounds.height * endY, { steps: 4 });
      await page.mouse.up();
    };
    const lineMode = page.getByRole('group', { name: 'Number line mode' });
    await lineMode.getByRole('button', { name: 'Line', exact: true }).click();
    await drawOnSurface('Number line drawing surface', 0.2, 0.25, 0.6, 0.44);
    await expect(student.locator('.number-line-stroke[data-tool="line"]')).toHaveCount(1);
    await lineMode.getByRole('button', { name: 'Undo drawing', exact: true }).click();
    await expect(student.locator('.number-line-stroke')).toHaveCount(0);
    await lineMode.getByRole('button', { name: 'Draw', exact: true }).click();
    await page.getByRole('button', { name: 'Pen', exact: true }).click();
    await drawOnSurface('Number line drawing surface', 0.2, 0.28, 0.45, 0.44);
    await expect(student.locator('.number-line-stroke[data-tool="pen"]')).toHaveCount(1);
    await page.getByLabel('Shape', { exact: true }).selectOption('circle');
    await drawOnSurface('Number line drawing surface', 0.27, 0.4, 0.32, 0.4);
    await expect(student.locator('.number-line-stroke[data-tool="circle"]')).toHaveCount(1);
    await lineMode.getByRole('button', { name: 'Mark values', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Mark 1.5 on number line', exact: true })).toHaveAttribute('aria-pressed', 'true');

    await mathsSidebar.locator('summary').filter({ hasText: 'Fractions & Decimals' }).click();
    await page.getByRole('button', { name: 'Fraction bars', exact: true }).click();
    await page.getByRole('group', { name: 'Fraction bar 1', exact: true }).getByRole('button', { name: 'Shade 2 of 3 parts' }).click();
    await page.getByRole('group', { name: 'Fraction bar 2', exact: true }).getByRole('button', { name: 'Shade 3 of 4 parts' }).click();
    await expect(student.getByText('2/3', { exact: true })).toBeVisible();
    await expect(student.getByText('3/4', { exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'Ten-frame', exact: true }).click();
    await page.getByRole('button', { name: 'Counter 4', exact: true }).click();
    await expect(student.getByRole('button', { name: 'Counter 4', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(student.getByText('1 of 10', { exact: true })).toBeVisible();

    await mathsSidebar.locator('summary').filter({ hasText: 'Graphs & Coordinates' }).click();
    await page.getByRole('button', { name: 'Coordinate Plane', exact: true }).click();
    const plotPoint = page.getByRole('button', { name: 'Point (2, 2)', exact: true });
    await plotPoint.click();
    await expect(student.getByRole('button', { name: 'Point (2, 2)', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(student.getByText('Plotted points (2, 2)', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Pen', exact: true }).click();
    await page.getByRole('group', { name: 'Coordinate grid mode' }).getByRole('button', { name: 'Line', exact: true }).click();
    await drawOnSurface('Coordinate grid drawing surface', 0.28, 0.3, 0.58, 0.5);
    await expect(student.locator('.grid-stroke[data-tool="line"]')).toHaveCount(1);
    await page.getByRole('group', { name: 'Coordinate grid mode' }).getByRole('button', { name: 'Draw', exact: true }).click();
    await page.getByLabel('Shape', { exact: true }).selectOption('rectangle');
    await drawOnSurface('Coordinate grid drawing surface', 0.35, 0.25, 0.7, 0.6);
    await expect(student.locator('.grid-stroke[data-tool="rectangle"]')).toHaveCount(1);
    await page.getByRole('button', { name: 'Pen', exact: true }).click();
    await drawOnSurface('Coordinate grid drawing surface', 0.15, 0.35, 0.48, 0.55);
    await expect(student.locator('.grid-stroke[data-tool="pen"]')).toHaveCount(1);
    await page.getByRole('group', { name: 'Coordinate grid mode' }).getByRole('button', { name: 'Undo drawing', exact: true }).click();
    await expect(student.locator('.grid-stroke[data-tool="pen"]')).toHaveCount(0);
    await page.getByRole('button', { name: 'Plot points', exact: true }).click();
    await expect(plotPoint).toBeEnabled();
    await expect(plotPoint).toHaveAttribute('aria-pressed', 'true');
    await page.getByLabel('Coordinate grid size', { exact: true }).press('ArrowRight');
    await expect(student.getByRole('group', { name: 'Coordinate grid with x and y axes' })).toHaveCSS('width', '240px');
    await expect(student.locator('.grid-stroke[data-tool="line"]')).toHaveCount(1);
    await expect(student.getByRole('button', { name: 'Point (2, 2)', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await mathsSidebar.locator('summary').filter({ hasText: 'Geometry & Shapes' }).click();
    await mathsSidebar.getByRole('button', { name: '2D Shapes', exact: true }).click();
    await page.getByLabel('2D shape', { exact: true }).selectOption('Triangle');
    const triangle = student.getByRole('img', { name: 'Triangle preview' });
    await expect(triangle).toBeVisible();
    const originalTriangle = await triangle.locator('polygon').getAttribute('points');
    await page.getByLabel('Shape width', { exact: true }).fill('65');
    await page.getByLabel('Shape width', { exact: true }).press('Tab');
    await expect(triangle.locator('polygon')).not.toHaveAttribute('points', originalTriangle!);
    await page.getByRole('group', { name: '2D Shapes mode' }).getByRole('button', { name: 'Draw', exact: true }).click();
    await page.getByRole('button', { name: 'Pen', exact: true }).click();
    await drawOnSurface('2D Shapes drawing surface', 0.28, 0.35, 0.55, 0.49);
    await expect(student.locator('.geometry-stroke[data-tool="pen"]')).toHaveCount(1);

    await mathsSidebar.locator('summary').filter({ hasText: 'Measurement' }).click();
    await mathsSidebar.getByRole('button', { name: 'Ruler', exact: true }).click();
    await page.getByLabel('Ruler angle').fill('15');
    await page.getByLabel('Ruler end').fill('6');
    await page.getByLabel('Ruler end').press('Tab');
    await expect(student.getByText('Distance 6 ruler units', { exact: true })).toBeVisible();
    const boardLines = student.locator('.surface > svg .mark-stroke[data-tool="line"]');
    const existingLines = await boardLines.count();
    await page.getByRole('button', { name: 'Trace edge', exact: true }).click();
    await expect(boardLines).toHaveCount(existingLines + 1);
    await mathsSidebar.getByRole('button', { name: 'Number Blocks', exact: true }).click();
    const ones = page.getByRole('button', { name: 'Add ones', exact: true });
    for (let count = 0; count < 10; count++) await ones.click();
    await page.getByRole('button', { name: 'Trade 10 ones', exact: true }).click();
    await expect(student.getByText('Total 10', { exact: true })).toBeVisible();
    await mathsSidebar.getByRole('button', { name: '3D Shapes', exact: true }).click();
    await page.getByLabel('Solid', { exact: true }).selectOption('Cylinder');
    await page.getByLabel('Height', { exact: true }).fill('8');
    await page.getByLabel('Height', { exact: true }).press('Tab');
    await expect(student.getByRole('img', { name: 'Cylinder wireframe · Radius 3 · Height 8' })).toBeVisible();
    await mathsSidebar.getByRole('button', { name: 'Angles', exact: true }).click();
    await page.getByLabel('Angle type', { exact: true }).selectOption('Reflex');
    await expect(student.getByRole('img', { name: 'Reflex angle 225°' })).toBeVisible();
    await mathsSidebar.getByRole('button', { name: 'Polygon Tools', exact: true }).click();
    await page.getByLabel('Polygon type', { exact: true }).selectOption('Custom');
    await page.getByRole('button', { name: 'Add vertex', exact: true }).click();
    await expect(student.getByRole('img', { name: 'Custom polygon · 4 vertices' })).toBeVisible();
    await mathsSidebar.getByRole('button', { name: 'Symmetry Tools', exact: true }).click();
    await page.getByLabel('Mode', { exact: true }).selectOption('Symmetry axes');
    await expect(student.getByRole('img', { name: 'Square · 4 symmetry axes' })).toBeVisible();
    await mathsSidebar.getByRole('button', { name: 'Unit Converter', exact: true }).click();
    await page.getByLabel('Measure', { exact: true }).selectOption('Mass');
    await page.getByLabel('From', { exact: true }).selectOption('kg');
    await page.getByLabel('To', { exact: true }).selectOption('g');
    await expect(student.getByText('1 kg = 1000 g', { exact: true })).toBeVisible();
    await mathsSidebar.getByRole('button', { name: 'Fraction Calculator', exact: true }).click();
    await expect(student.getByText('1/2 + 1/3 = 5/6', { exact: true })).toBeVisible();
    await mathsSidebar.locator('summary').filter({ hasText: /^Algebra/ }).click();
    await mathsSidebar.getByRole('button', { name: 'Equation Solver', exact: true }).click();
    const rightConstant = page.getByLabel('Right constant', { exact: true });
    await rightConstant.fill('13');
    await rightConstant.press('Tab');
    await expect(student.getByText('x = 5', { exact: true })).toBeVisible();
    await mathsSidebar.getByRole('button', { name: 'Inequality Tool', exact: true }).click();
    const coefficient = page.getByLabel('x coefficient', { exact: true });
    await coefficient.fill('-2');
    await coefficient.press('Tab');
    await expect(student.getByText('→ x ≥ -4', { exact: false })).toBeVisible();
    await mathsSidebar.getByRole('button', { name: 'Function Grapher', exact: true }).click();
    const functionExpression = page.getByLabel('Function expression', { exact: true });
    await functionExpression.fill('2x+1');
    await functionExpression.press('Tab');
    const functionGraph = student.getByRole('img', { name: 'Function graph of 2x+1' });
    await expect(functionGraph.locator('.data')).not.toHaveCount(0);
    await mathsSidebar.getByRole('button', { name: 'Point Plotter', exact: true }).click();
    const plotter = page.locator('app-whiteboard-note').filter({ hasText: 'Point Plotter' });
    await plotter.getByRole('button', { name: 'Point (1, 2)', exact: true }).click();
    const sharedPlotter = student.locator('app-whiteboard-note').filter({ hasText: 'Point Plotter' });
    await expect(sharedPlotter.getByText('Plotted points (1, 2)', { exact: true })).toBeVisible();
    await mathsSidebar.locator('summary').filter({ hasText: 'Bar & Pie Charts' }).click();
    await expect(mathsSidebar.getByRole('button', { name: 'Bar graph', exact: true })).toBeVisible();
    await expect(mathsSidebar.getByRole('button', { name: 'Pie chart', exact: true })).toBeVisible();
    await mathsSidebar.locator('summary').filter({ hasText: /^Trigonometry/ }).click();
    await mathsSidebar.getByRole('button', { name: 'Unit Circle', exact: true }).click();
    const degrees = page.getByLabel('Degrees', { exact: true });
    await degrees.fill('90');
    await degrees.press('Tab');
    await expect(student.getByText('90° · (0, 1)', { exact: true })).toBeVisible();
    await mathsSidebar.locator('summary').filter({ hasText: /^Statistics & Probability/ }).click();
    await mathsSidebar.getByRole('button', { name: 'Mean, Median & Mode', exact: true }).click();
    const data = page.getByLabel('Statistics data', { exact: true });
    await data.fill('1, 2, 2, 7');
    await data.press('Tab');
    await expect(student.getByText('Mean 3', { exact: true })).toBeVisible();
    await expect(student.getByText('Median 2', { exact: true })).toBeVisible();
    await expect(student.getByText('Mode 2', { exact: true })).toBeVisible();
    await mathsSidebar.getByRole('button', { name: 'Probability Spinner', exact: true }).click();
    await page.getByRole('button', { name: 'Spin', exact: true }).click();
    await expect(student.getByText('Total trials 1', { exact: true })).toBeVisible();
    await mathsSidebar.locator('summary').filter({ hasText: /^Advanced Math/ }).click();
    await mathsSidebar.getByRole('button', { name: 'Matrix Tool', exact: true }).click();
    const matrixCell = page.getByLabel('Matrix A row 1 column 1', { exact: true });
    await matrixCell.fill('3');
    await matrixCell.press('Tab');
    await expect(student.getByText('Determinant 6', { exact: true })).toBeVisible();
    await mathsSidebar.getByRole('button', { name: 'Integral Graph', exact: true }).click();
    await expect(student.getByText('Signed integral from 0 to 2 ≈ 2.666667', { exact: true })).toBeVisible();
    await expect(student.getByRole('img', { name: 'Integral graph of x^2' }).locator('path.shade')).toHaveCount(1);
    await mathsSidebar.getByRole('button', { name: 'Close Maths tools' }).click();
    await expect(mathsSidebar).toHaveCount(0);
    const pageMenu = page.getByLabel('Page options', { exact: true });
    await expect(student.getByLabel('Page options', { exact: true })).toHaveCount(0);
    const studentToken = await student.evaluate(() => sessionStorage.getItem('sikai.api-token'));
    const resetPath = '/api' + new URL(page.url()).pathname.replace('/live-classes/', '/live-classes/slots/') + '/pages/blank';
    for (const action of ['clear?everyone=true', 'undo-clear']) {
      const forbidden = await student.request.post(resetPath + '/' + action, {
        headers: { Authorization: 'Bearer ' + studentToken },
      });
      expect(forbidden.status()).toBe(403);
    }
    await pageMenu.click();
    await page.getByRole('button', { name: 'My marks', exact: true }).click();
    await expect(student.getByText('Determinant 6', { exact: true })).toHaveCount(0);
    await expect(studentNote.getByRole('textbox')).toHaveValue('Practice the second line');
    await page.getByRole('button', { name: 'Undo clear', exact: true }).click();
    await expect(student.getByText('Determinant 6', { exact: true })).toBeVisible();
    const notesBeforeClear = await student.locator('app-whiteboard-note').count();
    await pageMenu.click();
    page.once('dialog', dialog => dialog.accept());
    await page.getByRole('button', { name: 'Everyone’s marks', exact: true }).click();
    await expect(student.locator('app-whiteboard-note')).toHaveCount(0);
    await student.getByRole('combobox', { name: 'Sticky note' }).selectOption('yellow');
    await expect(student.locator('app-whiteboard-note')).toHaveCount(1);
    await page.getByRole('button', { name: 'Undo clear', exact: true }).click();
    await expect(studentNote.getByRole('textbox')).toHaveValue('Practice the second line');
    await expect(student.locator('app-whiteboard-note')).toHaveCount(notesBeforeClear + 1);
    await student.getByRole('link', { name: 'Back to live classes' }).click();
    await student.route('**/api/live-classes/slots/*/join', route => route.fulfill({
      status: 404, json: { message: 'Endpoint not found' },
    }));
    await context.route('https://meet.example.com/sikai-e2e', route => route.fulfill({ body: 'Local classroom fixture' }));
    const meeting = context.waitForEvent('page');
    await booking.getByRole('link', { name: 'Join live class', exact: true }).click();
    const meetingTab = await meeting;
    await expect(meetingTab).toHaveURL('https://meet.example.com/sikai-e2e');
    await expect(student.getByRole('heading', { name: 'Class whiteboard' })).toBeVisible();
    await meetingTab.close();
    await student.getByRole('link', { name: 'Back to live classes' }).click();
    await student.route('**/api/live-classes/bookings', async route => {
      if (route.request().method() !== 'GET') return route.continue();
      const response = await route.fetch();
      const rows = await response.json();
      const newest = rows[0];
      const older = {
        ...newest,
        id: 'older-booking',
        slotId: 'older-slot',
        goals: 'Older lesson',
        slot: { ...newest.slot, id: 'older-slot', start: newest.slot.start - 86400000, end: newest.slot.end - 86400000 },
      };
      await route.fulfill({ response, json: [...rows, older] });
    });
    await student.clock.setFixedTime(new Date(future.getTime() + 46 * 60_000));
    await student.reload();
    await expect(booking.getByRole('link', { name: 'Open whiteboard' })).toHaveCount(1);
    await expect(student.locator('.booking-card').filter({ hasText: 'Older lesson' }).getByRole('link', { name: 'Open whiteboard' })).toHaveCount(0);
    await student.unroute('**/api/live-classes/bookings');
    await student.clock.setFixedTime(new Date());
    await student.reload();
    student.on('dialog', dialog => dialog.accept());
    await student.getByRole('button', { name: 'Cancel booking', exact: true }).click();
    await expect(student.locator('.booking-card .subject-label')).toHaveText('Cancelled');
    await expect(student.getByRole('link', { name: 'Open whiteboard' })).toHaveCount(0);
  } finally { await context.close(); }
});

test.describe('Sikai Video with a real local media server', () => {
  test.skip(!process.env.LIVEKIT_URL, 'Start LiveKit and configure the local test environment');

  test('teacher and students share media beside the whiteboard', async ({ page, browser, context }) => {
    test.setTimeout(120_000);
    await context.grantPermissions(['camera', 'microphone']);
    await register(page, 'instructor', 'Video Teacher');
    await page.goto('/instructor/about');
    await page.getByRole('combobox', { name: 'Teaching subject', exact: true }).selectOption('Music');
    await page.getByLabel('Introduction', { exact: true }).fill('Music video classes');
    await page.getByLabel('Teaching languages', { exact: true }).fill('English');
    await page.getByRole('button', { name: 'Save teacher profile' }).click();
    await expect(page.getByRole('heading', { name: 'Video Teacher', exact: true })).toBeVisible();
    await page.goto('/live-classes?view=teach');
    const future = new Date(Date.now() + 4 * 60_000);
    const local = new Date(future.getTime() - future.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
    await page.getByLabel('Start date and time').fill(local);
    await page.getByLabel('Session title', { exact: true }).fill('Live classroom practice');
    await page.getByLabel('Student seats').fill('2');
    await page.getByRole('combobox', { name: 'Classroom', exact: true }).selectOption({ label: 'Sikai Video' });
    await page.getByRole('button', { name: 'Publish available time' }).click();
    await expect(page.getByText('Availability published.', { exact: false })).toBeVisible();

    const learnerContext = await browser.newContext({ permissions: ['camera', 'microphone'] });
    const classmateContext = await browser.newContext();
    try {
      const learner = await learnerContext.newPage();
      const classmate = await classmateContext.newPage();
      let learnerSocket: WebSocketRoute | undefined;
      await learner.routeWebSocket(url => url.host === new URL(process.env.LIVEKIT_URL!).host, socket => {
        learnerSocket = socket;
        socket.connectToServer();
      });
      for (const [studentPage, name] of [[learner, 'Video Student'], [classmate, 'Video Classmate']] as const) {
        await register(studentPage, 'student', name);
        await studentPage.goto('/live-classes');
        await studentPage.locator('.teacher-card').filter({ hasText: 'Video Teacher' })
          .getByRole('button', { name: 'View available times' }).click();
        await studentPage.locator('.slot-list button').first().click();
        await studentPage.getByRole('button', { name: 'Confirm booking' }).click();
      }

      await page.getByRole('button', { name: 'Start live class', exact: true }).click();
      await learner.locator('.booking-card').getByRole('button', { name: 'Join live class', exact: true }).click();
      await classmate.locator('.booking-card').getByRole('button', { name: 'Join live class', exact: true }).click();
      const teacherRoom = page.getByRole('region', { name: 'Sikai Video' });
      const learnerRoom = learner.getByRole('region', { name: 'Sikai Video' });
      await teacherRoom.getByRole('button', { name: 'Check camera', exact: true }).click();
      await expect(teacherRoom.getByLabel('Camera preview')).toBeVisible();
      await teacherRoom.getByRole('button', { name: 'Check microphone', exact: true }).click();
      await expect(teacherRoom.getByText('Microphone level', {exact:true})).toBeVisible();
      await teacherRoom.getByRole('button', { name: 'Join class', exact: true }).click();
      await learner.setViewportSize({width: 390,height: 844});
      await learner.evaluate(() => {
        Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
          configurable: true, value: () => Promise.reject(new DOMException('Camera denied for this test', 'NotAllowedError')),
        });
      });
      await learnerRoom.getByRole('button', { name: 'Check camera', exact: true }).click();
      await expect(learnerRoom.getByText('Camera unavailable.', {exact:false})).toBeVisible();
      await learner.evaluate(() => { Reflect.deleteProperty(navigator.mediaDevices, 'getUserMedia'); });
      await learnerRoom.getByRole('button', { name: 'Join with audio only', exact: true }).click();
      await expect(learnerRoom.getByRole('button', { name: 'Audio only', exact: true })).toHaveAttribute('aria-pressed','true');
      await expect(learnerRoom.getByRole('button', { name: 'Turn on camera', exact: true })).toBeDisabled();
      expect(learnerSocket).toBeDefined();
      await learnerSocket!.close({code:1012,reason:'Test connection interruption'});
      await expect(learnerRoom.getByText('Connection restored.', {exact:true})).toBeVisible();
      await expect(learnerRoom.getByRole('button', { name: 'Audio only', exact: true })).toHaveAttribute('aria-pressed','true');
      await classmate.getByRole('button', { name: 'Join class', exact: true }).click();
      await expect(learner.getByText('The whiteboard opens when the class starts.')).toBeVisible();
      await expect(learner.locator('.surface')).toHaveCount(0);
      const teacherCameraGrid = teacherRoom.getByLabel('Participant cameras');
      await expect(teacherCameraGrid.getByText('Video Student', { exact: true })).toBeVisible();
      await expect(teacherCameraGrid.getByText('Video Classmate', { exact: true })).toBeVisible();
      await expect(teacherRoom.getByRole('button', { name: 'Share screen' })).toBeVisible();
      await expect(learnerRoom.getByRole('button', { name: 'Share screen' })).toHaveCount(0);
      await teacherRoom.getByRole('button', { name: 'Turn on camera' }).click();
      const received = learnerRoom.locator('video[aria-label="Video Teacher camera"]');
      await expect(received).toHaveCount(0);
      await learnerRoom.getByRole('button', { name: 'Audio only', exact: true }).click();
      await learner.setViewportSize({width: 1280,height: 820});
      await expect(received).toBeVisible();
      await learner.bringToFront();
      await received.scrollIntoViewIfNeeded();
      await expect.poll(() => received.evaluate((video: HTMLVideoElement) => video.videoWidth)).toBeGreaterThan(0);
      await learnerRoom.getByRole('button', { name: 'Turn on camera' }).click();
      const receivedStudent = teacherRoom.locator('video[aria-label="Video Student camera"]');
      for (const [room, receiver, remoteVideo] of [[teacherRoom, learner, received], [learnerRoom, page, receivedStudent]] as const) {
        const background = room.getByRole('dialog', { name: 'Background effects' });
        await receiver.bringToFront();
        await remoteVideo.scrollIntoViewIfNeeded();
        await expect.poll(() => remoteVideo.evaluate((video: HTMLVideoElement) => video.videoWidth)).toBeGreaterThan(0);
        await room.getByRole('button', { name: 'Background effects', exact: true }).click();
        for (const choice of ['Blur', 'Nepali music', 'Off']) {
          const option = background.getByRole('button', { name: choice, exact: true });
          await option.click();
          await expect(option).toBeEnabled({ timeout: 30000 });
          await expect(room.getByRole('alert')).toHaveCount(0);
          await expect(option).toHaveAttribute('aria-pressed', 'true');
          await receiver.bringToFront();
          await remoteVideo.scrollIntoViewIfNeeded();
          const time = await remoteVideo.evaluate((video: HTMLVideoElement) => video.currentTime);
          await expect.poll(() => remoteVideo.evaluate((video: HTMLVideoElement) => video.currentTime)).toBeGreaterThan(time);
        }
        await background.getByRole('button', { name: 'Close background effects' }).click();
      }
      await expect(learnerRoom.getByRole('button', { name: 'Class controls' })).toHaveCount(0);
      await learnerRoom.getByRole('button', { name: 'Turn on microphone', exact: true }).click();
      await expect(learnerRoom.getByRole('button', { name: 'Mute', exact: true })).toBeVisible();
      await teacherRoom.getByRole('button', { name: 'Class controls' }).click();
      const classControls = teacherRoom.getByRole('dialog', { name: 'Class controls' });
      await classControls.getByRole('button', { name: 'Mute all students' }).click();
      const learnerMicrophone = learnerRoom.getByRole('button', { name: 'Turn on microphone', exact: true });
      await expect(learnerMicrophone).toBeDisabled();
      await classControls.getByLabel('Invite a student to speak').selectOption({ label: 'Video Student' });
      await expect(learnerRoom.getByText('Your teacher invited you to speak.', { exact: false })).toBeVisible();
      await expect(learnerMicrophone).toBeEnabled();
      await expect(classmate.getByRole('button', { name: 'Turn on microphone', exact: true })).toBeDisabled();
      await learnerMicrophone.click();
      await expect(learnerRoom.getByRole('button', { name: 'Mute', exact: true })).toBeVisible();
      await learnerRoom.getByRole('button', { name: 'Mute', exact: true }).click();
      await classControls.getByRole('button', { name: 'Allow all to unmute' }).click();
      await expect(classmate.getByRole('button', { name: 'Turn on microphone', exact: true })).toBeEnabled();
      const classBackground = classControls.getByLabel('Student camera backgrounds');
      const learnerBackground = learnerRoom.getByRole('button', { name: 'Background effects', exact: true });
      await classBackground.selectOption('blur');
      await expect(learnerBackground).toHaveClass(/effect-active/);
      await expect(classmate.getByRole('status').filter({ hasText: 'Your teacher set the background for student cameras.' })).toBeVisible();
      await expect(classmate.getByRole('button', { name: 'Turn on camera', exact: true })).toBeVisible();
      await classBackground.selectOption('music');
      await expect(classBackground).toHaveValue('music');
      await classBackground.selectOption('');
      await expect(learnerBackground).not.toHaveClass(/effect-active/);
      await classControls.getByRole('button', { name: 'Close class controls' }).click();
      await teacherRoom.getByRole('button', { name: 'Turn on microphone' }).click();
      await expect(learnerRoom.locator('audio')).toHaveCount(1);
      // Headless Chrome has no system screen picker. Feed a test stream through the SDK's screen-share path.
      await page.evaluate(() => {
        Object.defineProperty(navigator.mediaDevices, 'getDisplayMedia', {
          configurable: true, value: () => navigator.mediaDevices.getUserMedia({ video: true }),
        });
      });
      await teacherRoom.getByRole('button', { name: 'Share screen', exact: true }).click();
      const screen = classmate.locator('video[aria-label="Video Teacher screen"]');
      await classmate.bringToFront();
      await screen.scrollIntoViewIfNeeded();
      await expect.poll(() => screen.evaluate((video: HTMLVideoElement) => video.videoWidth)).toBeGreaterThan(0);
      await learnerRoom.getByRole('button', { name: 'Audio only', exact: true }).click();
      await expect(received).toHaveCount(0);
      await learnerRoom.getByRole('button', { name: 'Show shared screen' }).click();
      const audioModeScreen = learnerRoom.getByLabel('Video Teacher screen', { exact: true });
      await learner.bringToFront();
      await audioModeScreen.scrollIntoViewIfNeeded();
      await expect.poll(() => audioModeScreen.evaluate(video => (video as HTMLVideoElement).videoWidth)).toBeGreaterThan(0);
      await expect(received).toHaveCount(0);
      await classmate.bringToFront();
      await classmate.clock.setFixedTime(new Date(future.getTime() + 60_000));
      const presentation = classmate.getByRole('button', { name: 'Presentation', exact: true });
      await expect(presentation).toHaveAttribute('aria-pressed', 'true');
      const controls = classmate.getByRole('group', { name: 'Presentation controls' });
      const viewport = classmate.getByRole('region', { name: 'Shared screen viewport' });
      await controls.getByRole('button', { name: 'Zoom in' }).click();
      await expect(controls.getByLabel('Presentation zoom')).toHaveText('125%');
      await expect.poll(() => viewport.evaluate(el => el.scrollWidth > el.clientWidth && el.scrollHeight > el.clientHeight)).toBe(true);
      await expect(learnerRoom.getByLabel('Presentation zoom')).toHaveText('100%');
      await classmate.getByRole('button', { name: 'Fullscreen', exact: true }).click();
      await expect(classmate.getByRole('button', { name: 'Exit fullscreen' })).toBeVisible();
      await classmate.getByRole('button', { name: 'Exit fullscreen' }).click();
      await classmate.getByRole('button', { name: 'Split view' }).click();
      await expect(controls.getByLabel('Presentation zoom')).toHaveText('125%');
      await controls.getByRole('button', { name: 'Fit', exact: true }).click();
      await expect(controls.getByLabel('Presentation zoom')).toHaveText('100%');
      const divider = classmate.getByRole('separator', { name: 'Resize whiteboard and presentation' });
      await divider.focus();
      await classmate.keyboard.press('ArrowRight');
      await expect(divider).toHaveAttribute('aria-valuenow', '55');
      await expect(classmate.locator('.surface')).toBeVisible();
      await expect(screen).toBeVisible();
      const panelOffset = () => classmate.locator('.split-view').evaluate(layout => {
        const board = layout.querySelector('.board-workspace')!.getBoundingClientRect();
        const video = layout.querySelector('.video-panel')!.getBoundingClientRect();
        return Math.abs(board.top - video.top);
      });
      expect(await panelOffset()).toBeLessThan(2);
      await classmate.getByRole('button', { name: 'Swap panels' }).click();
      await expect(divider).toHaveAttribute('aria-valuenow', '45');
      await expect(classmate.locator('.split-view.video-first')).toBeVisible();
      await expect(classmate.locator('.video-grid.compact')).toBeVisible();
      await classmate.getByRole('button', { name: 'Show slides' }).click();
      await expect(classmate.getByRole('heading', { name: 'Slides' })).toBeVisible();
      expect(await panelOffset()).toBeLessThan(2);
      await classmate.getByRole('button', { name: 'Whiteboard view' }).click();
      await expect(classmate.locator('.surface')).toBeVisible();
      await expect(screen).toBeHidden();
      await classmate.getByRole('button', { name: 'All participants (3)' }).click();
      await expect(classmate.locator('.video-grid.gallery figure')).toHaveCount(3);
      await classmate.getByRole('button', { name: 'Hide cameras' }).click();
      await expect(classmate.getByRole('button', { name: 'Leave class' })).toBeVisible();
      await teacherRoom.getByRole('button', { name: 'Stop sharing', exact: true }).click();
      await expect(screen).toHaveCount(0);
      await learnerRoom.getByRole('button', { name: 'Leave class' }).click();
      await expect(teacherRoom.getByText('Video Student', { exact: true })).toHaveCount(0);
      await expect(learner.getByRole('heading', { name: 'My classes' })).toBeVisible();
      await expect(learner.locator('.booking-card').getByRole('button', { name: 'Join live class' })).toBeVisible();
    } finally { await Promise.all([learnerContext.close(), classmateContext.close()]); }
  });
});

test('admin uses real authorization and server errors are visible', async ({ page }) => {
  await page.goto('/login');
  await page.getByPlaceholder('Email', { exact: true }).fill('admin@e2e.example');
  await page.getByPlaceholder('Password', { exact: true }).fill('WrongPassword123!');
  await page.getByRole('button', { name: 'Log In', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Email or password is incorrect');
  await page.getByPlaceholder('Password', { exact: true }).fill('E2eAdminPassword123!');
  await page.getByRole('button', { name: 'Log In', exact: true }).click();
  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.getByRole('heading', { name: 'Courses', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '+ Add course', exact: true }).click();
  await page.getByLabel('Course title', { exact: true }).fill('Admin Integration Course');
  await page.getByLabel('Description', { exact: true }).fill('Created through authenticated admin API.');
  await page.getByRole('combobox', { name: 'Status', exact: true }).selectOption({ label: 'Published' });
  await page.getByRole('button', { name: 'Create course', exact: true }).click();
  await expect(page.getByText('Admin Integration Course', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Edit Admin Integration Course', exact: true }).click();
  await page.getByLabel('Course title', { exact: true }).fill('Admin Updated Course');
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(page.getByText('Admin Updated Course', { exact: true })).toBeVisible();
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'Admin Updated Course', exact: false }).first()).toBeVisible();
  await page.goto('/admin');
  await page.getByRole('button', { name: 'Delete Admin Updated Course', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete course', exact: true }).click();
  await expect(page.getByText('Course deleted.', { exact: true })).toBeVisible();
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'Admin Updated Course', exact: false })).toHaveCount(0);
});

test('revoked sessions return to login and a different account starts with its own learning state', async ({ page }) => {
  await register(page, 'student', 'Expired Session Student');
  const token = await page.evaluate(() => sessionStorage.getItem('sikai.api-token'));
  const revoked = await page.request.post('/api/auth/logout', { headers: { Authorization: `Bearer ${token}` } });
  expect(revoked.ok()).toBeTruthy();
  await page.reload();
  await expect(page).toHaveURL(/\/login\?returnUrl=/);
  expect(await page.evaluate(() => sessionStorage.getItem('sikai.api-token'))).toBeNull();
  await register(page, 'student', 'Another Student');
  await expect(page.getByRole('heading', { name: 'Your learning journey starts here', exact: true })).toBeVisible();
  await page.goto('/wishlist');
  await expect(page.getByRole('heading', { name: 'Nothing saved yet', exact: true })).toBeVisible();
});
