/* Browser adapter for the Mac/Windows Compass HTTP contract. No account cookies are accepted here. */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  if (!$('collector-form') || !window.WorkbenchData) return;
  const metaToken = document.querySelector('meta[name="collector-token"]')?.content || '';
  let connection = null, unregister = null, categories = [], accounts = [], controller = null, latest = null, connectRun = 0;
  const profiles = { mac: { endpoint: metaToken ? location.origin : 'http://127.0.0.1:8766', token: '' },
    windows: { endpoint: 'http://127.0.0.1:8766', token: '' } };
  $('collector-endpoint').value = profiles.mac.endpoint;
  const status = (id, message, error = false) => {
    $(id).setAttribute('role', error ? 'alert' : 'status');
    $(id).textContent = message; $(id).dataset.error = String(error);
  };
  // Handle native number/required validation in the same visible feedback path.
  $('collector-form').noValidate = true;
  function currentProfile() {
    const url = new URL($('collector-endpoint').value.trim());
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || (url.pathname !== '/' && url.pathname !== ''))
      throw Error('服务地址应是 HTTP(S) 地址，不含路径、账号或查询参数。');
    const endpoint = url.origin;
    const token = $('collector-token').value.trim() || (endpoint === location.origin ? metaToken : '');
    if (!token) throw Error('请从本机采集服务入口打开工作台，或填写目标服务的连接口令。');
    return { endpoint, token, platform: $('collector-platform').value };
  }
  async function request(profile, path, { signal, method = 'GET', body } = {}) {
    const timeout = AbortSignal.timeout(30000);
    let response;
    try {
      response = await fetch(profile.endpoint + path, { method, signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        headers: { Authorization: `Bearer ${profile.token}`, 'X-Workbench-Client': '1',
          ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    } catch (error) {
      signal?.throwIfAborted();
      throw Error(timeout.aborted ? '连接采集服务超时。' : '无法连接采集服务。请确认已启动服务，且页面来源已获服务端允许。');
    }
    const data = await response.json().catch(() => null);
    if (!response.ok) throw Error(data?.error?.message || `采集服务返回 HTTP ${response.status}。`);
    if (!data) throw Error('采集服务响应格式无效。');
    return data;
  }
  function removeConnection() {
    connectRun++;
    controller?.abort();
    unregister?.(); unregister = null; connection = null; accounts = [];
    $('collector-start').disabled = true; $('collector-account').disabled = true; $('collector-category').disabled = true;
    status('collector-connection', '连接已变更，请重新连接。');
  }
  $('collector-platform').addEventListener('change', () => {
    removeConnection();
    const profile = profiles[$('collector-platform').value];
    $('collector-endpoint').value = profile.endpoint; $('collector-token').value = profile.token;
  });
  for (const id of ['collector-endpoint', 'collector-token']) $(id).addEventListener('input', removeConnection);
  function renderCategories() {
    const prior = $('collector-category').value, query = $('collector-search').value.trim();
    const filtered = categories.filter(c => c.label.includes(query));
    const shown = filtered.slice(0, 250);
    const previous = categories.find(c => c.key === prior);
    if (previous && !shown.includes(previous)) shown.unshift(previous);
    $('collector-category').replaceChildren(new Option(filtered.length > 250 ? '请输入关键词缩小范围（当前显示前250类）' : '请选择采集类目', ''),
      ...shown.map(c => new Option(c.label, c.key)));
    if (previous) $('collector-category').value = previous.key;
    $('collector-search-help').textContent = query && !filtered.length
      ? '未找到匹配类目，请换一个搜索词。搜索后仍需在下方选择具体采集类目。'
      : '搜索后，请在下方选择具体采集类目。';
  }
  $('collector-search').addEventListener('input', renderCategories);
  function updateAccountState() {
    const account = accounts.find(a => a.id === $('collector-account').value);
    $('collector-start').disabled = !connection || !account?.ready || !!controller;
    if (!controller) status('collector-progress', account?.ready
      ? '服务已就绪。请选择采集类目。'
      : account?.notices?.join(' ') || '请先完成所选店铺的本机授权配置，再刷新服务。');
  }
  $('collector-account').addEventListener('change', updateAccountState);
  async function connect() {
    removeConnection();
    const run = connectRun;
    status('collector-connection', '正在连接…');
    try {
      const profile = currentProfile(), health = await request(profile, '/api/health');
      if (run !== connectRun) return;
      if (health.version !== 1 || health.platform !== profile.platform)
        throw Error(`目标服务运行于 ${health.platform || '未知系统'}，与所选 ${profile.platform === 'mac' ? 'Mac' : 'Windows'} 不一致。请核对服务地址。`);
      const data = await request(profile, '/api/categories');
      if (run !== connectRun) return;
      if (!Array.isArray(data.categories)) throw Error('采集服务未返回类目列表。');
      categories = data.categories;
      connection = profile; accounts = health.accounts;
      profiles[profile.platform] = { endpoint: profile.endpoint, token: $('collector-token').value.trim() };
      $('collector-account').replaceChildren(...health.accounts.map(a => new Option(`${a.name}${a.ready ? '' : '（待配置授权）'}`, a.id)));
      $('collector-account').disabled = !health.accounts.length;
      $('collector-category').disabled = false; renderCategories();
      const notices = health.accounts.flatMap(a => a.notices ?? []);
      status('collector-connection', `已连接 ${profile.platform === 'mac' ? 'Mac' : 'Windows'} · ${health.accounts.length} 个店铺${notices.length ? ' · 授权待配置' : ''}`);
      unregister = window.WorkbenchData.register({ version: 1, load: loadCollection });
      updateAccountState();
    } catch (error) { if (run === connectRun) status('collector-connection', error.message, true); }
  }
  $('collector-connect').addEventListener('click', connect);
  function invalidOption(message, field) {
    const error = Error(message); error.field = field; throw error;
  }
  function options() {
    const category = $('collector-category').value;
    const windows = [...document.querySelectorAll('input[name="collector-window"]:checked')].map(el => el.value);
    if (!$('collector-account').value) invalidOption('请选择一个授权店铺。', $('collector-account'));
    if (!accounts.find(a => a.id === $('collector-account').value)?.ready)
      invalidOption('所选店铺尚未完成本机授权配置，请配置后刷新服务。', $('collector-account'));
    if (!category) invalidOption('请在“采集类目”下拉框中选择一个类目；输入搜索词后仍需选择。', $('collector-category'));
    if (!windows.length) invalidOption('请至少选择一个统计窗口。', document.querySelector('input[name="collector-window"]'));
    for (const [id, message] of [
      ['collector-pages', '每个窗口最多采集页数须为 1 至 100 的整数。'],
      ['collector-detail-limit', '最多补采商品数须为 0 至 200 的整数。']
    ]) if (!$(id).checkValidity()) invalidOption(message, $(id));
    const invalid = [...$('collector-form').elements].find(el => el.willValidate && !el.checkValidity());
    if (invalid) invalidOption(invalid.validationMessage || '请检查采集设置。', invalid);
    return { accountId: $('collector-account').value, categoryKeys: [category], windows,
      maxPages: Number($('collector-pages').value), detailLimit: Number($('collector-detail-limit').value),
      keyword: $('collector-keyword').value.trim(), enrich: $('collector-enrich').checked, compare: $('collector-compare').checked };
  }
  function validatedOptions() {
    $('collector-form').querySelectorAll('[aria-invalid]').forEach(el => el.removeAttribute('aria-invalid'));
    try {
      if (!connection) invalidOption('请先连接采集服务。', $('collector-endpoint'));
      if (controller) throw Error('已有采集任务正在运行。');
      return options();
    } catch (error) {
      status('collector-progress', `${error.message} 工作台原数据已保留。`, true);
      if (error.field) {
        error.field.setAttribute('aria-invalid', 'true');
        const describedBy = new Set((error.field.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean));
        describedBy.add('collector-progress');
        error.field.setAttribute('aria-describedby', [...describedBy].join(' '));
        error.field.focus();
      }
      throw error;
    }
  }
  function pause(ms, signal) {
    return new Promise((resolve, reject) => {
      signal.throwIfAborted();
      const abort = () => { clearTimeout(timer); reject(signal.reason); };
      const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, ms);
      signal.addEventListener('abort', abort, { once: true });
    });
  }
  async function loadCollection({ signal }) {
    const selected = validatedOptions(), profile = connection, local = new AbortController();
    controller = local;
    const combined = signal ? AbortSignal.any([signal, local.signal]) : local.signal;
    let jobId = null;
    $('collector-start').disabled = true; $('collector-cancel').hidden = false;
    $('collector-start').textContent = '采集中…';
    $('collector-form').setAttribute('aria-busy', 'true');
    $('collector-connect').disabled = true;
    latest = null; $('collector-csv').disabled = true; $('collector-json').disabled = true;
    status('collector-progress', '正在创建采集任务…');
    try {
      // Keep the create response readable after a local cancel, so we can always cancel the server job.
      const job = await request(profile, '/api/jobs', { method: 'POST', body: selected });
      jobId = job.id;
      combined.throwIfAborted();
      const deadline = Date.now() + 30 * 60 * 1000;
      while (Date.now() < deadline) {
        const state = await request(profile, `/api/jobs/${jobId}`, { signal: combined });
        const p = state.progress ?? {};
        status('collector-progress', `${p.phase === 'details' ? `补采详情 ${p.detailIndex ?? 0}/${p.detailTotal ?? 0} · ${p.name ?? ''}` : `${p.category ?? ''} · ${p.window ?? ''} · 第 ${p.page ?? 0} 页`} · 已采 ${p.products ?? 0} 款 · ${p.requests ?? 0} 次请求`);
        if (state.state === 'completed') {
          const result = await request(profile, `/api/jobs/${jobId}/result`, { signal: combined });
          combined.throwIfAborted();
          if (!result.products?.length) throw Error('本轮采集没有可用商品，已保留工作台原数据。');
          latest = result;
          $('collector-csv').disabled = false; $('collector-json').disabled = false;
          const limits = result.metadata?.bounded ? '达到设定页数上限，结果为部分榜单。' : '';
          const warnings = result.metadata?.warnings ?? [];
          status('collector-progress', `已采集 ${result.products.length} 款。${limits}${warnings.length ? ` ${warnings.length} 项提示：${warnings.slice(0, 2).join(' ')}` : ''} 7天指标按区间保留，估计成交均价不作为精确客单价筛选。`);
          return { name: `${result.name}${result.metadata?.bounded ? '（限定页数）' : ''}`, csv: result.csv };
        }
        if (state.state === 'failed' || state.state === 'cancelled') {
          if (state.collected > 0) {
            latest = await request(profile, `/api/jobs/${jobId}/result`, { signal: combined });
            $('collector-json').disabled = false; $('collector-csv').disabled = false;
          }
          throw Error(state.error?.message || '采集已停止。');
        }
        await pause(800, combined);
      }
      throw Error('采集超过 30 分钟，已停止；请缩小范围后重试。');
    } catch (error) {
      // Failed collection never replaces existing workbench data.
      if (jobId) await request(profile, `/api/jobs/${jobId}`, { method: 'DELETE' }).catch(() => {});
      const message = combined.aborted ? '已取消采集。' : error.message;
      status('collector-progress', `${message} 工作台原数据已保留。${latest?.metadata?.complete===false?` 可下载中止前的 ${latest.products.length} 款部分结果。`:''}`, !combined.aborted);
      if (combined.aborted) throw new DOMException('已取消采集。', 'AbortError');
      throw error;
    } finally {
      controller = null;
      $('collector-start').disabled = !connection || !accounts.find(a => a.id === $('collector-account').value)?.ready;
      $('collector-start').textContent = '采集并载入工作台';
      $('collector-form').setAttribute('aria-busy', 'false');
      $('collector-cancel').hidden = true; $('collector-connect').disabled = false;
    }
  }
  $('collector-form').addEventListener('submit', event => {
    event.preventDefault();
    try { validatedOptions(); } catch { return; }
    if ($('enterprise-load').disabled) {
      status('collector-progress', '工作台正在加载数据，请稍候再采集。');
      return;
    }
    status('collector-progress', '正在创建采集任务…');
    $('enterprise-load').click();
  });
  $('collector-cancel').addEventListener('click', () => controller?.abort());
  function download(format) {
    if (!latest) return;
    const text = format === 'csv' ? latest.csv : JSON.stringify(latest, null, 2);
    const url = URL.createObjectURL(new Blob([text], { type: format === 'csv' ? 'text/csv;charset=utf-8' : 'application/json;charset=utf-8' }));
    const anchor = document.createElement('a'); anchor.href = url;
    anchor.download = `罗盘采集-${latest.metadata.date}.${format}`; anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  $('collector-json').addEventListener('click', () => download('json'));
  $('collector-csv').addEventListener('click', () => download('csv'));
  if (metaToken) void connect();
})();
