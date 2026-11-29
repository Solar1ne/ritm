import { icon } from './icons.js';

function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  try { link.click(); }
  finally {
    link.remove();
    // Give embedded browsers time to consume the URL before releasing it.
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
}

// Each operation contains a single prepared file. The OS chooser is opened by
// a fresh user click, including when the file was fetched asynchronously.
export function createFileSaver({ inMiniApp, onVisibilityChange }) {
  let active = null;
  function close() {
    if (active?.open) active.close();
  }
  function save(blob, name) {
    if (!inMiniApp()) { download(blob, name); return; }
    close();
    const dialog = document.createElement('dialog');
    active = dialog;
    dialog.className = 'file-save';
    dialog.setAttribute('aria-labelledby', 'file-save-title');
    const file = new File([blob], name, { type: blob.type.split(';')[0] });
    const data = { files: [file] };
    const share = typeof navigator.share === 'function' && navigator.canShare?.(data);
    const picker = typeof window.showSaveFilePicker === 'function';
    dialog.innerHTML = `<div class="dialog-header"><div><h2 id="file-save-title" tabindex="-1">Сохранить файл</h2><p class="file-name"></p></div>
      <button type="button" class="icon-button" data-file="close" aria-label="Закрыть сохранение">${icon('close')}</button></div>
      <div class="file-actions">
      ${share ? '<button type="button" class="button primary" data-file="share">Выбрать, куда сохранить</button><p class="small-print">В меню устройства выберите «Сохранить в Файлы» или файловый менеджер.</p>' : ''}
      ${picker ? `<button type="button" class="button ${share ? 'outline' : 'primary'}" data-file="write">Сохранить на устройство</button>` : ''}
      <button type="button" class="button ${share || picker ? 'outline' : 'primary'}" data-file="download">Скачать файл</button>
      </div><details><summary>Сохранить через текст</summary><p class="small-print">Скопируйте весь текст в текстовый редактор и сохраните в UTF-8 с именем, указанным выше.</p>
      <label class="field"><span class="field-label">Содержимое файла</span><textarea readonly rows="5" spellcheck="false"></textarea></label>
      <button type="button" class="button outline" data-file="copy" disabled>Скопировать текст</button></details>
      <p class="small-print" role="status" aria-live="polite"></p>`;
    dialog.querySelector('.file-name').textContent = name;
    const details = dialog.querySelector('details');
    const field = dialog.querySelector('textarea');
    const status = dialog.querySelector('[role=status]');
    const copy = dialog.querySelector('[data-file=copy]');
    let text;
    details.addEventListener('toggle', async () => {
      if (!details.open || text !== undefined) return;
      try {
        text = await blob.text();
        if (!dialog.open) return;
        field.value = text;
        copy.disabled = false;
      } catch { status.textContent = 'Не удалось прочитать текст. Попробуйте скачать файл.'; }
    });
    dialog.addEventListener('click', async event => {
      const button = event.target.closest('button[data-file]');
      if (!button) return;
      const action = button.dataset.file;
      if (action === 'close') { dialog.close(); return; }
      status.textContent = '';
      button.disabled = true;
      try {
        if (action === 'share') {
          await navigator.share(data);
        } else if (action === 'write') {
          const handle = await window.showSaveFilePicker({ suggestedName: name });
          const writable = await handle.createWritable();
          await blob.stream().pipeTo(writable);
          status.textContent = 'Файл сохранён.';
        } else if (action === 'download') {
          download(blob, name);
          status.textContent = 'Если файл не появился в загрузках, откройте «Сохранить через текст».';
        } else if (action === 'copy') {
          try {
            await navigator.clipboard.writeText(text);
            status.textContent = 'Текст скопирован.';
          } catch {
            field.focus();
            field.select();
            status.textContent = 'Текст выделен. Выберите «Копировать» в меню устройства.';
          }
        }
      } catch (error) {
        if (error.name !== 'AbortError') status.textContent = 'Этот способ сейчас недоступен. Выберите другой способ сохранения.';
      } finally { button.disabled = false; }
    });
    dialog.addEventListener('close', () => {
      if (active === dialog) active = null;
      dialog.remove();
      onVisibilityChange();
    }, { once: true });
    document.body.append(dialog);
    dialog.showModal();
    dialog.querySelector('h2').focus({ preventScroll:true });
    onVisibilityChange();
  }
  return { save, close, isOpen: () => Boolean(active?.open) };
}
