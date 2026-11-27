const element = (name, text, className) => {
  const node = document.createElement(name);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
};

function link(label, target) {
  const node = element('a', label);
  node.href = '#' + target;
  return node;
}

function render(spec) {
  const navigation = document.getElementById('navigation');
  const reference = document.getElementById('reference');
  const resolve = value => value?.$ref
    ? value.$ref.slice(2).split('/').reduce((node, field) => node[field], spec)
    : value;

  function section(title, id) {
    const group = element('section');
    group.id = id;
    group.append(element('h2', title));
    reference.append(group);
    navigation.append(link(title, id));
    return group;
  }

  function jsonBlock(label, value) {
    const block = element('details');
    block.append(element('summary', label));
    let imprecise = false;
    const text = JSON.stringify(value, (_key, field) => {
      if (Number.isInteger(field) && !Number.isSafeInteger(field)) imprecise = true;
      return field;
    }, 2);
    if (imprecise) {
      const raw = element('a', 'Открыть исходный JSON с точными границами чисел');
      raw.href = '/docs/openapi.json';
      block.append(raw);
    } else {
      block.append(element('pre', text));
    }
    return block;
  }

  function payload(container, media) {
    if (!media) return;
    const schema = media.schema;
    if (schema?.$ref) {
      const name = schema.$ref.split('/').pop();
      container.append(link('Схема ' + name, 'schema-' + name));
    } else if (schema) {
      container.append(jsonBlock('Схема JSON', schema));
    }
    for (const [name, entry] of Object.entries(media.examples || {})) {
      const example = resolve(entry);
      if ('value' in example) container.append(jsonBlock(example.summary || name, example.value));
    }
    if (Object.hasOwn(media, 'example')) container.append(jsonBlock('Пример JSON', media.example));
  }

  const methods = section('Операции', 'operations');
  for (const [path, item] of Object.entries(spec.paths)) {
    for (const [method, operation] of Object.entries(item)) {
      if (!operation.operationId) continue;
      const panel = element('details', undefined, 'operation');
      panel.id = operation.operationId;
      const title = element('summary');
      title.append(element('span', method.toUpperCase() + ' ', 'method'), element('code', path),
        element('span', operation.summary, 'subtitle'));
      panel.append(title, element('p', operation.description, 'info'));
      const access = operation.security ?? spec.security;
      const optional = access.some(rule => !Object.keys(rule).length);
      const names = (optional ? access.filter(rule => Object.keys(rule).length) : access)
        .map(rule => Object.keys(rule).map(key => spec.components.securitySchemes[key].name).join(' + ')).join(' или ');
      panel.append(element('p', names ? (optional ? 'Первая сессия без cookie. Для существующей — ' : 'Доступ по ') + names : 'Публичная операция.'));
      for (const param of [...(item.parameters || []), ...(operation.parameters || [])].map(resolve)) {
        const line = element('p');
        line.append(element('code', param.name), ' — ', param.description || param.in);
        panel.append(line);
      }
      const body = resolve(operation.requestBody);
      if (body) {
        panel.append(element('h3', 'Тело запроса'));
        payload(panel, body.content['application/json']);
      }
      panel.append(element('h3', 'Ответы'));
      for (const [status, entry] of Object.entries(operation.responses)) {
        const response = resolve(entry);
        const row = element('div', undefined, 'response');
        const description = element('p');
        description.append(element('strong', status + ' '), response.description);
        row.append(description);
        for (const [name, header] of Object.entries(response.headers || {})) {
          row.append(element('p', name + ' — ' + (resolve(header).description || 'заголовок ответа')));
        }
        payload(row, response.content?.['application/json']);
        panel.append(row);
      }
      methods.append(panel);
    }
  }
  const schemas = section('Схемы данных', 'schemas');
  for (const [name, schema] of Object.entries(spec.components.schemas)) {
    const panel = jsonBlock(name, schema);
    panel.className = 'schema';
    panel.id = 'schema-' + name;
    schemas.append(panel);
  }
  // Native fragment links also work when a reader opens a saved deep link.
  function revealFragment() {
    const panel = document.getElementById(location.hash.slice(1));
    if (panel instanceof HTMLDetailsElement) { panel.open = true; panel.scrollIntoView(); }
  }
  window.addEventListener('hashchange', revealFragment);
  revealFragment();
  document.getElementById('status').textContent = 'Версия контракта ' + spec.info.version + ' · OpenAPI ' + spec.openapi;
}

try {
  const response = await fetch('/docs/openapi.json', { credentials: 'omit' });
  if (!response.ok) throw new Error('spec unavailable');
  const spec = JSON.parse(await response.text(), (_key, value, context) => {
    // JSON Schema may contain uint64 bounds beyond the exact integer range of JavaScript.
    if (Number.isInteger(value) && !Number.isSafeInteger(value) && context?.source && JSON.rawJSON) {
      return JSON.rawJSON(context.source);
    }
    return value;
  });
  render(spec);
} catch {
  document.getElementById('status').textContent = 'Не удалось открыть спецификацию. Обновите страницу или скачайте OpenAPI по ссылке выше.';
}
