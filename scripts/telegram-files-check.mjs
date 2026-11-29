import assert from 'node:assert/strict';

// Only OS dialogs and the clipboard are simulated. The authenticated API supplies
// the same JSON and ICS used by the desktop site, and browser downloads use Chrome.
export async function checkMiniFiles(page) {
  await page.evaluate(() => {
    window.qaFiles = { mode:'cancel', shares:[] };
    Object.defineProperties(navigator, {
      canShare: { configurable:true, value: ({files}) => files?.length === 1 },
      share: { configurable:true, value: async ({files}) => {
        const file = files[0];
        window.qaFiles.shares.push({name:file.name, type:file.type, active:navigator.userActivation.isActive, text:await file.text()});
        if (window.qaFiles.mode === 'cancel') throw new DOMException('Canceled', 'AbortError');
      } },
    });
    Object.defineProperty(window, 'showSaveFilePicker', {configurable:true, value:undefined});
    location.hash = 'activities';
  });
  const chooser = page.getByRole('dialog', {name:'Сохранить файл'});
  const closeFile = async () => {
    await page.evaluate(() => window.qaHost.back());
    await chooser.waitFor({state:'hidden'});
  };
  await page.locator('[data-action=import-template]').first().click();
  const share = chooser.getByRole('button', {name:'Выбрать, куда сохранить'});
  assert.equal(await page.evaluate(() => window.qaFiles.shares.length), 0);
  await share.click();
  await page.waitForFunction(() => window.qaFiles.shares.length === 1);
  assert.equal(await chooser.locator('[role=status]').textContent(), '');
  await page.evaluate(() => { window.qaFiles.mode = 'complete'; });
  await share.click();
  await page.waitForFunction(() => window.qaFiles.shares.length === 2);
  const result = await page.evaluate(() => window.qaFiles.shares);
  assert.equal(result.length, 2);
  assert.equal(result[1].active,true);
  assert.equal(result[1].type,'text/csv');
  assert.equal(result[1].name,'rhythm-template.csv');
  assert.match(result[1].text,/^id,date,kind,minutes,distance\nmy-walk-1,/);
  const downloadEvent = page.waitForEvent('download');
  await chooser.getByRole('button', {name:'Скачать файл',exact:true}).click();
  assert.equal((await downloadEvent).suggestedFilename(), 'rhythm-template.csv');
  await closeFile();

  // Represent an older mobile webview with neither file sharing nor clipboard permission.
  await page.evaluate(() => {
    Object.defineProperty(navigator,'canShare',{configurable:true,value:()=>false});
    Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:()=>Promise.reject(new Error('denied'))}});
  });
  await page.getByRole('button',{name:'Настройки и данные',exact:true}).click();
  await page.getByRole('button',{name:'Скачать',exact:true}).click();
  await chooser.waitFor();
  assert.equal(await share.count(), 0);
  await chooser.getByText('Сохранить через текст',{exact:true}).click();
  const copy = chooser.getByRole('button',{name:'Скопировать текст'});
  await copy.click();
  const field = chooser.getByLabel('Содержимое файла');
  const backup = JSON.parse(await field.inputValue());
  assert.equal(backup.exportVersion,2);
  assert.equal(backup.profile.name,'QA Telegram');
  assert.equal(backup.workouts.length,2);
  assert.ok(await field.evaluate(el => el.selectionStart === 0 && el.selectionEnd === el.value.length));
  assert.match(await chooser.getByRole('status').innerText(), /Текст выделен/);
  assert.equal(await page.evaluate(() => window.qaFiles.shares.length),2);
  await closeFile();
  assert.equal(await page.locator('#dialog').evaluate(e=>e.open),true);

  await page.locator('#dialog [data-action=reminders]').click();
  const reminder = page.locator('#reminder-form');
  await reminder.locator('[name=time]').fill('18:30');
  await reminder.locator('[type=submit]').click();
  await page.locator('#dialog').waitFor({state:'hidden'});
  await page.evaluate(() => {
    Object.defineProperty(window, 'showSaveFilePicker', {configurable:true, value:async ({suggestedName}) => {
      const chunks = [];
      return {createWritable: async () => new WritableStream({
        write(chunk) { chunks.push(chunk); },
        async close() { window.qaFiles.written = {name:suggestedName, text:await new Blob(chunks).text()}; },
      })};
    }});
    location.hash = 'week';
  });
  await page.getByRole('button', {name:'В календарь',exact:true}).click();
  await chooser.getByRole('button',{name:'Сохранить на устройство'}).click();
  await chooser.getByText('Файл сохранён.',{exact:true}).waitFor();
  const written = await page.evaluate(() => window.qaFiles.written);
  assert.match(written.name,/^rhythm-\d{4}-\d\d-\d\d\.ics$/);
  assert.match(written.text,/BEGIN:VCALENDAR/);
  assert.match(written.text,/BEGIN:VEVENT/);
  await closeFile();
}
