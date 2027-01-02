(() => {
  const $ = (selector) => document.querySelector(selector);
  const SENSOR_CONFIG = [
    { id: 'tcs_top', label: '頂面', cube: 'cube-top', color: 'color-top', face: 'top' },
    { id: 'tcs_bottom', label: '底面', cube: 'cube-bottom', color: 'color-bottom', face: 'bottom' },
    { id: 'tcs_side_1', label: '側面 A', cube: 'cube-side-1', color: 'color-side-1', face: 'front' },
    { id: 'tcs_side_2', label: '側面 B', cube: 'cube-side-2', color: 'color-side-2', face: 'right' },
    { id: 'tcs_side_3', label: '側面 C', cube: 'cube-side-3', color: 'color-side-3', face: 'back' },
  ];
  const SENSOR_INDEX = Object.fromEntries(SENSOR_CONFIG.map((sensor, index) => [sensor.id, index]));
  const SCENARIO_NAMES = {
    normal: '正常上升',
    stale_sensor: '單一感測器停止更新',
    no_fix: 'GNSS 無定位',
    saturated: '光感飽和',
    sequence_gap: '封包序號缺口',
    duplicate: '重複事件',
    radio_down: '飛行端資料中斷',
    stream_down: '儀表板資料流中斷',
  };
  const STALE_AFTER_MS = 4500;
  const TICK_MS = 1000;
  const MAX_HISTORY = 54;
  const MAX_LOG = 40;
  const state = {
    scenario: 'normal',
    view: 'overview',
    elapsedSeconds: 0,
    frameOffsetMs: 0,
    tick: 0,
    sequence: 0,
    lastSequence: null,
    flightEvents: 0,
    receivedEvents: 0,
    receiverEvents: 0,
    gapCount: 0,
    duplicateCount: 0,
    paused: false,
    selectedSensor: 'tcs_top',
    chart: 'clear',
    lastRadioAt: Date.now(),
    lastDashboardAt: Date.now(),
    latestEvent: null,
    latestBySensor: {},
    sourceReceivedAt: {},
    alertDismissed: false,
    events: [],
    messages: [],
    history: [],
    environment: { humidity: 38.2, pressure: 100820, tin: 24.5, tout: 22.8, heatsink: 25.2, voltage: 7.8 },
    gnss: { latitude: 22.9991, longitude: 120.2214, altitude: 42.5, quality: 1, satellites: 8, hdop: 1.2, altitudeDatum: 'msl' },
    attitude: { yaw: 14, pitch: -3, roll: 6 },
    sensors: Object.fromEntries(SENSOR_CONFIG.map((sensor, index) => [sensor.id, {
      r: 1100 + index * 130,
      g: 1350 + index * 115,
      b: 980 + index * 90,
      clear: 3400 + index * 260,
      quality: 'valid',
      saturated: false,
      sampleTimeMs: 0,
      sequence: 0,
    }])),
  };

  const number = (value, digits = 0) => Number(value).toLocaleString('zh-TW', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const rgbPreview = (sensor) => {
    const peak = Math.max(sensor.r, sensor.g, sensor.b, 1);
    const channels = [sensor.r, sensor.g, sensor.b].map((value) => Math.round((value / peak) * 255));
    return { color: `rgb(${channels.join(' ')})`, label: `相對 RGB 示意：R ${sensor.r}、G ${sensor.g}、B ${sensor.b}` };
  };
  const isoNow = () => new Date().toISOString();
  const formatAge = (milliseconds) => {
    if (!Number.isFinite(milliseconds) || milliseconds < 0) return '—';
    if (milliseconds < 1000) return '剛剛';
    return `${(milliseconds / 1000).toFixed(1)}s 前`;
  };
  const currentAge = (timestamp) => Date.now() - timestamp;
  const currentSampleAge = (sampleTimeMs) => Math.max(0, state.elapsedSeconds * 1000 - sampleTimeMs);

  function addMessage(kind, title, detail) {
    state.messages.unshift({ kind, title, detail, elapsed: state.elapsedSeconds });
    state.messages = state.messages.slice(0, MAX_LOG);
    renderMessages();
  }

  function buildEvent(eventType, sensorId, quality, values) {
    state.sequence = (state.sequence + 1) >>> 0;
    state.frameOffsetMs += 8;
    return {
      schema_version: '0.1-draft',
      flight_id: 'flight-sim-001',
      event_type: eventType,
      sequence: state.sequence,
      sample_time_ms: state.elapsedSeconds * 1000 + state.frameOffsetMs,
      utc_time: isoNow(),
      ...(sensorId ? { sensor_id: sensorId } : {}),
      quality,
      values,
    };
  }

  function calculateSensor(index, time) {
    const phase = time * 0.22 + index * 0.92;
    const base = 2650 + index * 290 + Math.sin(phase) * 620 + Math.sin(time * 0.055 + index) * 180;
    const result = {
      r: Math.max(0, Math.round(base * (0.58 + 0.1 * Math.sin(phase + 1)))),
      g: Math.max(0, Math.round(base * (0.72 + 0.1 * Math.cos(phase + 0.4)))),
      b: Math.max(0, Math.round(base * (0.54 + 0.1 * Math.sin(phase + 2)))),
      clear: Math.max(0, Math.round(base * 1.83)),
      integration_time_ms: 24,
      gain: 4,
      saturated: false,
    };
    if (state.scenario === 'saturated' && index === 0) {
      result.r = 64200;
      result.g = 65120;
      result.b = 63000;
      result.clear = 65535;
      result.saturated = true;
    }
    return result;
  }

  function createFrame() {
    const t = state.elapsedSeconds;
    const altitude = 42.5 + t * 5.2;
    const fix = state.scenario === 'no_fix' ? 0 : 1;
    const lat = 22.9991 + Math.sin(t / 37) * 0.0016;
    const lon = 120.2214 + t * 0.000035;
    const humidity = 38.2 + Math.sin(t / 18) * 3.4;
    const pressure = 100820 * Math.exp(-altitude / 8434);
    const gnss = {
      latitude: fix ? lat : null,
      longitude: fix ? lon : null,
      altitude: fix ? altitude : null,
      quality: fix,
      satellites: fix ? 8 + Math.floor((t % 13) / 4) : 0,
      hdop: fix ? 1.1 + Math.abs(Math.sin(t / 12)) * 0.4 : null,
    };
    const environment = {
      humidity,
      pressure,
      tin: 24.5 - t * 0.008 + Math.sin(t / 14) * 0.3,
      tout: 22.8 - t * 0.011 + Math.sin(t / 19) * 0.25,
      heatsink: 25.2 - t * 0.006 + Math.sin(t / 11) * 0.5,
      voltage: 7.8 - t * 0.0008 + Math.sin(t / 24) * 0.025,
    };
    const attitude = {
      yaw: 14 + Math.sin(t / 8) * 42,
      pitch: -3 + Math.cos(t / 11) * 9,
      roll: 6 + Math.sin(t / 6) * 17,
    };

    const events = [buildEvent('gnss', 'ls2003e_g', fix ? 'valid' : 'no_fix', {
      latitude_deg: fix ? lat : null,
      longitude_deg: fix ? lon : null,
      altitude_m: fix ? altitude : null,
      altitude_datum: 'msl',
      fix_quality: fix,
      satellites: fix ? gnss.satellites : 0,
      hdop: gnss.hdop,
    })];

    SENSOR_CONFIG.forEach((sensor, index) => {
      if (state.scenario === 'stale_sensor' && sensor.id === 'tcs_side_2') return;
      const values = calculateSensor(index, t);
      const quality = values.saturated ? 'partial' : 'valid';
      events.push(buildEvent('light', sensor.id, quality, values));
    });
    events.push(buildEvent('humidity', 'sht31_rh', 'valid', { relative_humidity_pct: Number(humidity.toFixed(1)) }));
    events.push(buildEvent('pressure', 'ms5611', 'valid', { pressure_pa: Math.round(pressure) }));
    events.push(buildEvent('temperature', 'ds18b20_tin', 'valid', { temperature_c: Number(environment.tin.toFixed(2)), probe_role: 'payload_internal' }));
    events.push(buildEvent('temperature', 'ds18b20_tout', 'valid', { temperature_c: Number(environment.tout.toFixed(2)), probe_role: 'external_reference' }));
    events.push(buildEvent('temperature', 'ds18b20_heatsink', 'valid', { temperature_c: Number(environment.heatsink.toFixed(2)), probe_role: 'heatsink_surface' }));
    events.push(buildEvent('attitude', 'ahrs_sim', 'valid', {
      quaternion_wxyz: [0.997, 0.018, 0.038, 0.057],
      ahrs_mode: '9D',
    }));
    events.push(buildEvent('power', 'eps_sim', 'valid', { quantity: 'battery_voltage', value: Number(environment.voltage.toFixed(2)), unit: 'V', measurement_point: 'simulated_payload_bus' }));
    events.push(buildEvent('health', 'system_sim', 'valid', { subsystem: 'flight_computer', state: 'ok', queue_depth_records: 0, dropped_records: 0, error_count: 0 }));

    if (state.scenario === 'sequence_gap' && state.tick % 8 === 0) {
      state.sequence = (state.sequence + 1) >>> 0;
      events.push(buildEvent('health', 'radio_sim', 'valid', { subsystem: 'radio', state: 'warning', error_count: 1 }));
    }
    if (state.scenario === 'duplicate' && state.tick % 8 === 0 && events.length) {
      events.push({ ...events[events.length - 1] });
    }
    return { events, attitude };
  }

  function receiveEvent(event) {
    const isDuplicate = state.lastSequence !== null && event.sequence === state.lastSequence;
    if (state.lastSequence !== null) {
      if (isDuplicate) {
        state.duplicateCount += 1;
        addMessage('warning', '偵測到重複序號', `事件 ${event.sequence} 再次送達`);
      } else if (event.sequence > state.lastSequence + 1) {
        const missing = event.sequence - state.lastSequence - 1;
        state.gapCount += missing;
        addMessage('warning', '事件序號有缺口', `觀察到 ${missing} 個序號未出現；無法推知缺失內容`);
      }
    }
    if (event.sequence !== state.lastSequence) state.lastSequence = event.sequence;
    state.receivedEvents += 1;
    state.lastDashboardAt = Date.now();
    state.latestEvent = event;
    if (isDuplicate) return;
    state.sourceReceivedAt[`${event.event_type}:${event.sensor_id || ''}`] = event.sample_time_ms;

    if (event.event_type === 'gnss') {
      state.gnss = {
        latitude: event.values.latitude_deg,
        longitude: event.values.longitude_deg,
        altitude: event.values.altitude_m,
        quality: event.values.fix_quality,
        satellites: event.values.satellites,
        hdop: event.values.hdop,
        altitudeDatum: event.values.altitude_datum || 'unknown',
      };
    } else if (event.event_type === 'light' && state.sensors[event.sensor_id]) {
      state.latestBySensor[event.sensor_id] = event;
      state.sensors[event.sensor_id] = {
        ...state.sensors[event.sensor_id],
        ...event.values,
        quality: event.quality,
        sampleTimeMs: event.sample_time_ms,
        sequence: event.sequence,
      };
    } else if (event.event_type === 'humidity') {
      state.environment.humidity = event.values.relative_humidity_pct;
    } else if (event.event_type === 'pressure') {
      state.environment.pressure = event.values.pressure_pa;
    } else if (event.event_type === 'temperature') {
      const roleToKey = { payload_internal: 'tin', external_reference: 'tout', heatsink_surface: 'heatsink' };
      const key = roleToKey[event.values.probe_role];
      if (key) state.environment[key] = event.values.temperature_c;
    } else if (event.event_type === 'power' && event.values.quantity === 'battery_voltage') {
      state.environment.voltage = event.values.value;
    }
  }

  function pushHistory() {
    state.history.push({
      altitude: state.gnss.altitude,
      latitude: state.gnss.latitude,
      longitude: state.gnss.longitude,
      satellites: state.gnss.satellites,
      voltage: state.environment.voltage,
      humidity: state.environment.humidity,
      temperature: state.environment.heatsink,
      clear: Object.fromEntries(SENSOR_CONFIG.map(({ id }) => {
        const sensor = state.sensors[id];
        const fresh = currentSampleAge(sensor.sampleTimeMs) <= STALE_AFTER_MS && sensor.quality === 'valid' && !sensor.saturated;
        return [id, fresh ? sensor.clear : null];
      })),
    });
    state.history = state.history.slice(-MAX_HISTORY);
  }

  function pushGapHistory() {
    state.history.push({ altitude: null, latitude: null, longitude: null, satellites: null, voltage: null, humidity: null, temperature: null, clear: Object.fromEntries(SENSOR_CONFIG.map(({ id }) => [id, null])) });
    state.history = state.history.slice(-MAX_HISTORY);
  }

  function runSimulationStep() {
    if (state.paused) return;
    state.elapsedSeconds += 1;
    state.frameOffsetMs = 0;
    state.tick += 1;

    const frame = createFrame();
    state.flightEvents += frame.events.length;
    if (state.scenario === 'radio_down') {
      pushGapHistory();
      render();
      return;
    }

    state.receiverEvents += frame.events.length;
    state.lastRadioAt = Date.now();
    if (state.scenario !== 'stream_down') {
      frame.events.forEach(receiveEvent);
      state.attitude = frame.attitude;
      pushHistory();
    } else pushGapHistory();
    render();
  }

  function renderSensors() {
    const list = $('#sensor-list');
    list.innerHTML = SENSOR_CONFIG.map(({ id, label, color }) => {
      const sensor = state.sensors[id];
      const age = currentSampleAge(sensor.sampleTimeMs);
      const stale = age > STALE_AFTER_MS;
      const status = stale ? 'stale' : sensor.quality === 'partial' ? 'invalid' : sensor.quality === 'error' ? 'error' : 'valid';
      const statusText = stale ? '過期' : status === 'invalid' ? '部分有效' : status === 'error' ? '錯誤' : '有效';
      const preview = rgbPreview(sensor);
      return `<button class="sensor-card ${stale ? 'status-stale' : status !== 'valid' ? 'status-error' : ''} ${state.selectedSensor === id ? 'selected' : ''}" data-sensor="${id}" type="button" aria-pressed="${state.selectedSensor === id}">
        <span class="sensor-card-head"><span class="sensor-name-wrap"><i class="rgb-swatch card-rgb" style="--rgb-color:${preview.color}" title="${preview.label}" aria-label="${preview.label}"></i><span class="sensor-name">${label} · ${id.replace('tcs_', 'TCS-').toUpperCase()}</span></span><span class="quality-chip ${status === 'valid' ? '' : status}">${statusText}</span></span>
        <span class="sensor-values"><span>R<b>${sensor.r}</b></span><span>G<b>${sensor.g}</b></span><span>B<b>${sensor.b}</b></span></span>
        <span class="sensor-foot"><span class="sensor-clear">C ${number(sensor.clear)}</span><span class="sensor-age">${formatAge(age)} · ${sensor.saturated ? '飽和' : '正常'}</span></span>
      </button>`;
    }).join('');
    list.querySelectorAll('[data-sensor]').forEach((button) => button.addEventListener('click', () => selectSensor(button.dataset.sensor)));

    SENSOR_CONFIG.forEach(({ id, cube, color }) => {
      const element = document.getElementById(cube);
      const sensor = state.sensors[id];
      if (element) element.textContent = `C ${number(sensor.clear)}`;
      const colorElement = document.getElementById(color);
      if (colorElement) {
        const preview = rgbPreview(sensor);
        colorElement.style.setProperty('--rgb-color', preview.color);
        colorElement.title = preview.label;
        colorElement.setAttribute('aria-label', preview.label);
      }
    });
    document.querySelectorAll('.sensor-face').forEach((button) => {
      button.classList.toggle('selected', button.dataset.sensor === state.selectedSensor);
    });
  }

  function renderEnvironment() {
    const env = state.environment;
    const cells = [
      ['相對濕度', number(env.humidity, 1), '%RH', 'humidity:sht31_rh'],
      ['氣壓', number(env.pressure), 'Pa', 'pressure:ms5611'],
      ['Tin 酬載內', number(env.tin, 1), '°C', 'temperature:ds18b20_tin'],
      ['Tout 外部', number(env.tout, 1), '°C', 'temperature:ds18b20_tout'],
      ['散熱片', number(env.heatsink, 1), '°C', 'temperature:ds18b20_heatsink'],
      ['酬載電壓', number(env.voltage, 2), 'V', 'power:eps_sim'],
    ];
    $('#environment-grid').innerHTML = cells.map(([label, value, unit, sourceKey]) => {
      const timestamp = state.sourceReceivedAt[sourceKey];
      const age = Number.isFinite(timestamp) ? currentSampleAge(timestamp) : null;
      const stale = age === null || age > STALE_AFTER_MS;
      const freshness = age === null ? '未接收' : `${formatAge(age)}${stale ? ' · 過期' : ''}`;
      return `<div class="environment-cell ${stale ? 'stale-cell' : ''}"><span>${label}</span><strong>${value} <em>${unit}</em></strong><small class="cell-age">${freshness}</small></div>`;
    }).join('');
  }

  function renderSummary() {
    const { gnss } = state;
    const gnssTimestamp = state.sourceReceivedAt['gnss:ls2003e_g'];
    const gnssAge = Number.isFinite(gnssTimestamp) ? currentSampleAge(gnssTimestamp) : null;
    const gnssStale = gnssAge === null || gnssAge > STALE_AFTER_MS;
    $('#altitude-value').textContent = gnss.altitude === null ? '—' : number(gnss.altitude, 1);
    $('#altitude-foot').textContent = gnss.altitude === null ? `等待有效定位 · ${gnssAge === null ? '未接收' : formatAge(gnssAge)}` : `GNSS ${formatAge(gnssAge)}${gnssStale ? ' · 過期' : ''}`;
    $('#altitude-foot').parentElement.classList.toggle('stale-warning', gnssStale);
    $('#position-value').textContent = gnss.quality ? `${gnss.latitude.toFixed(4)}°, ${gnss.longitude.toFixed(4)}°` : '無有效定位';
    $('#fix-status').textContent = gnss.quality ? `GNSS 模擬定位 · ${gnss.satellites} 顆${gnssStale ? ' · 資料過期' : ''}` : 'GNSS 無定位';
    $('#fix-dot').className = `soft-dot ${gnss.quality && !gnssStale ? 'mint' : 'amber'}`;
    $('#voltage-value').textContent = number(state.environment.voltage, 2);
    const powerTimestamp = state.sourceReceivedAt['power:eps_sim'];
    const powerAge = Number.isFinite(powerTimestamp) ? currentSampleAge(powerTimestamp) : null;
    const powerStale = powerAge === null || powerAge > STALE_AFTER_MS;
    $('#voltage-foot').textContent = powerAge === null ? '尚無電力事件' : `最近值 ${formatAge(powerAge)}${powerStale ? ' · 過期' : ''}`;
    $('#voltage-dot').className = `soft-dot ${powerStale ? 'amber' : 'mint'}`;
    $('#voltage-foot').parentElement.classList.toggle('stale-warning', powerStale);
    const healthy = SENSOR_CONFIG.filter(({ id }) => {
      const sensor = state.sensors[id];
      return currentSampleAge(sensor.sampleTimeMs) <= STALE_AFTER_MS && sensor.quality === 'valid' && !sensor.saturated;
    }).length;
    const degraded = SENSOR_CONFIG.length - healthy;
    $('#sensor-health').textContent = `${healthy} / ${SENSOR_CONFIG.length}`;
    $('#health-foot').textContent = degraded ? `${degraded} 個光感來源過期或部分有效` : '五個來源皆有效更新';
    $('#health-dot').className = `soft-dot ${degraded ? 'amber' : 'mint'}`;
  }

  function renderLinks() {
    const pausedText = state.paused ? '模擬已暫停' : '';
    const radioDown = state.scenario === 'radio_down';
    const streamDown = state.scenario === 'stream_down';
    $('#radio-status').textContent = pausedText || (radioDown ? '未收到飛行端資料' : '接收中 · 模擬');
    $('#radio-led').className = `status-led ${radioDown ? 'led-down' : state.paused ? 'led-warn' : 'led-good'}`;
    $('#stream-status').textContent = pausedText || (streamDown ? '資料流中斷' : '資料流連線中 · 模擬');
    $('#stream-led').className = `status-led ${streamDown ? 'led-down' : state.paused ? 'led-warn' : 'led-good'}`;
    $('#last-packet').textContent = formatAge(currentAge(state.lastDashboardAt));
    $('#packet-sequence').textContent = state.lastSequence === null ? '—' : String(state.lastSequence).padStart(6, '0');
    $('#attitude-note').textContent = `合成姿態示意 · yaw ${number(state.attitude.yaw)}° / pitch ${number(state.attitude.pitch)}° / roll ${number(state.attitude.roll)}° · 未連動模型`;
  }

  function activeAlert() {
    if (state.paused) return null;
    if (state.scenario === 'radio_down') return ['error', '飛行端資料中斷', '模擬地面站停止收到飛行端事件；瀏覽器資料連線仍在線。'];
    if (state.scenario === 'stream_down') return ['error', '地面站至儀表板資料流中斷', '模擬接收端仍有資料；瀏覽器沒有收到新事件。'];
    if (state.scenario === 'no_fix') return ['warning', 'GNSS 無定位', '座標不會以零值代替；其他感測器仍持續更新。'];
    if (state.scenario === 'saturated') return ['warning', '光感讀值飽和', '頂面感測器保留原始計數並標示飽和，不能視為有效光強。'];
    if (state.scenario === 'sequence_gap' && state.gapCount > 0) return ['warning', '事件序號有缺口', `目前觀察到 ${state.gapCount} 個缺號；缺失事件內容未知。`];
    if (state.scenario === 'duplicate' && state.duplicateCount > 0) return ['warning', '收到重複事件', `診斷已標出 ${state.duplicateCount} 筆重複序號。`];
    if (state.scenario === 'stale_sensor' && currentSampleAge(state.sensors.tcs_side_2.sampleTimeMs) > STALE_AFTER_MS) return ['warning', '單一光感來源資料過期', '側面 B 停止更新；其餘感測器仍有新資料。'];
    return null;
  }

  function renderAlert() {
    const alert = activeAlert();
    const banner = $('#alert-banner');
    if (!alert || state.alertDismissed) {
      banner.hidden = true;
      return;
    }
    banner.hidden = false;
    banner.classList.toggle('alert-error', alert[0] === 'error');
    $('#alert-title').textContent = alert[1];
    $('#alert-message').textContent = alert[2];
  }

  function renderTrend() {
    const chart = $('#trend-chart');
    let data = [];
    if (state.chart === 'clear') {
      data = state.history.map((point) => point.clear[state.selectedSensor]);
      $('#chart-title').textContent = `Clear 計數 · ${SENSOR_CONFIG[SENSOR_INDEX[state.selectedSensor]].label}`;
      $('#chart-unit').textContent = '計數';
      $('#chart-legend').textContent = '合成資料 · 非絕對光強';
    } else if (state.chart === 'temperature') {
      data = state.history.map((point) => point.temperature);
      $('#chart-title').textContent = '散熱片表面溫度';
      $('#chart-unit').textContent = '°C';
      $('#chart-legend').textContent = '合成 DS18B20 示意值';
    } else if (state.chart === 'altitude') {
      data = state.history.map((point) => point.altitude);
      $('#chart-title').textContent = 'GNSS 高度';
      $('#chart-unit').textContent = 'm';
      $('#chart-legend').textContent = '合成 GNSS 示意值';
    } else {
      data = state.history.map((point) => point.voltage);
      $('#chart-title').textContent = '酬載電壓';
      $('#chart-unit').textContent = 'V';
      $('#chart-legend').textContent = '合成電壓示意值';
    }
    const validData = data.filter(Number.isFinite);
    if (validData.length < 2) {
      $('#chart-line').setAttribute('d', '');
      $('#chart-area').setAttribute('d', '');
      chart.setAttribute('aria-label', '等待足夠的模擬資料以繪製趨勢');
      return;
    }
    const min = Math.min(...validData);
    const max = Math.max(...validData);
    const range = Math.max(1, max - min);
    const points = data.map((value, index) => {
      const x = 42 + (648 * index) / Math.max(1, data.length - 1);
      const y = Number.isFinite(value) ? 156 - ((value - min) / range) * 124 : null;
      return Number.isFinite(y) ? [x, y] : null;
    });
    const segments = [];
    let segment = [];
    points.forEach((point) => {
      if (point) segment.push(point);
      else if (segment.length) { segments.push(segment); segment = []; }
    });
    if (segment.length) segments.push(segment);
    const linePath = segments.map((run) => run.map(([x, y], index) => `${index === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`).join(' ')).join(' ');
    const areaPath = segments.filter((run) => run.length > 1).map((run) => {
      const line = run.map(([x, y], index) => `${index === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
      const [firstX] = run[0];
      const [lastX] = run[run.length - 1];
      return `${line} L ${lastX.toFixed(1)} 156 L ${firstX.toFixed(1)} 156 Z`;
    }).join(' ');
    $('#chart-line').setAttribute('d', linePath);
    $('#chart-area').setAttribute('d', areaPath);
    chart.setAttribute('aria-label', `${$('#chart-title').textContent}，合成趨勢圖，${validData.length} 筆有效值；缺值以空段呈現`);
    $('#chart-window').textContent = `最近 ${state.history.length} 個模擬步進`;
  }

  function renderMessages() {
    const list = $('#event-list');
    list.innerHTML = state.messages.slice(0, 4).map((message) => {
      const marker = message.kind === 'error' ? 'error' : message.kind === 'warning' ? 'warning' : '';
      return `<div class="event-row"><span class="event-marker ${marker}"></span><span><strong>${message.title}</strong><small>${message.detail}</small></span><time>T+${number(message.elapsed)}s</time></div>`;
    }).join('') || '<div class="empty-events">等待模擬事件</div>';
    $('#debug-log').innerHTML = state.messages.map((message) => {
      const rowClass = message.kind === 'error' ? 'error' : message.kind === 'warning' ? 'warning' : '';
      return `<div class="debug-log-row ${rowClass}"><span>T+${number(message.elapsed)}s</span><span class="debug-kind">${message.kind.toUpperCase()}</span><span>${message.title} · ${message.detail}</span></div>`;
    }).join('') || '<div class="debug-log-row"><span>—</span><span class="debug-kind">INFO</span><span>尚無診斷事件</span></div>';
  }

  function renderGnss() {
    const gnss = state.gnss;
    const hasFix = Boolean(gnss.quality) && Number.isFinite(gnss.latitude) && Number.isFinite(gnss.longitude);
    const validTrack = state.history.filter((point) => Number.isFinite(point.latitude) && Number.isFinite(point.longitude));
    $('#gnss-coordinate').textContent = hasFix ? `${gnss.latitude.toFixed(5)}°, ${gnss.longitude.toFixed(5)}°` : '無有效定位';
    $('#gnss-altitude').textContent = Number.isFinite(gnss.altitude) ? number(gnss.altitude, 1) : '—';
    $('#gnss-satellites').textContent = hasFix ? number(gnss.satellites) : '0';
    $('#sky-satellite-count').textContent = hasFix ? number(gnss.satellites) : '0';
    $('#gnss-hdop').textContent = hasFix && Number.isFinite(gnss.hdop) ? number(gnss.hdop, 2) : '—';
    const timestamp = state.sourceReceivedAt['gnss:ls2003e_g'];
    $('#gnss-age').textContent = Number.isFinite(timestamp) ? formatAge(currentSampleAge(timestamp)) : '未接收';
    $('#gnss-datum').textContent = `高度基準：${gnss.altitudeDatum === 'msl' ? '平均海平面（MSL）' : gnss.altitudeDatum || '未知'}`;
    $('#gnss-quality-chip').textContent = hasFix ? '定位有效' : '無定位';
    $('#gnss-quality-chip').className = `quality-chip ${hasFix ? '' : 'invalid'}`;

    const project = (point, bounds) => ({
      x: 70 + ((point.longitude - bounds.minLon) / (bounds.maxLon - bounds.minLon)) * 660,
      y: 375 - ((point.latitude - bounds.minLat) / (bounds.maxLat - bounds.minLat)) * 340,
    });
    if (!validTrack.length) {
      $('#gnss-track').setAttribute('d', '');
      $('#gnss-track-shadow').setAttribute('d', '');
      $('#gnss-position').hidden = true;
      $('#gnss-last-point').hidden = true;
      $('#gnss-map-note').textContent = hasFix ? '累積飛行座標中…' : '尚無有效定位座標';
      $('#map-lon-min').textContent = '經度';
      $('#map-lon-max').textContent = '';
      $('#map-lat-min').textContent = '';
      $('#map-lat-max').textContent = '';
      return;
    }
    const latitudes = validTrack.map((point) => point.latitude);
    const longitudes = validTrack.map((point) => point.longitude);
    const latCenter = (Math.min(...latitudes) + Math.max(...latitudes)) / 2;
    const lonCenter = (Math.min(...longitudes) + Math.max(...longitudes)) / 2;
    const latRadius = Math.max((Math.max(...latitudes) - Math.min(...latitudes)) / 2, 0.00012) * 1.18;
    const lonRadius = Math.max((Math.max(...longitudes) - Math.min(...longitudes)) / 2, 0.00012) * 1.18;
    const bounds = { minLat: latCenter - latRadius, maxLat: latCenter + latRadius, minLon: lonCenter - lonRadius, maxLon: lonCenter + lonRadius };
    const runs = [];
    let run = [];
    state.history.forEach((point) => {
      if (Number.isFinite(point.latitude) && Number.isFinite(point.longitude)) run.push(project(point, bounds));
      else if (run.length) { runs.push(run); run = []; }
    });
    if (run.length) runs.push(run);
    const path = runs.map((points) => points.map(({ x, y }, index) => `${index ? 'L' : 'M'} ${x.toFixed(1)} ${y.toFixed(1)}`).join(' ')).join(' ');
    $('#gnss-track').setAttribute('d', path);
    $('#gnss-track-shadow').setAttribute('d', path);
    const lastTrackPoint = validTrack[validTrack.length - 1];
    const lastPosition = project(lastTrackPoint, bounds);
    $('#gnss-last-point').setAttribute('cx', lastPosition.x.toFixed(1));
    $('#gnss-last-point').setAttribute('cy', lastPosition.y.toFixed(1));
    $('#gnss-last-point').hidden = hasFix;
    $('#gnss-position').hidden = !hasFix;
    if (hasFix) {
      const currentPosition = project(gnss, bounds);
      $('#gnss-position').setAttribute('cx', currentPosition.x.toFixed(1));
      $('#gnss-position').setAttribute('cy', currentPosition.y.toFixed(1));
    }
    $('#gnss-map-note').textContent = hasFix ? '目前座標 · 本機模擬資料' : '目前無定位，保留最後有效軌跡';
    $('#map-lon-min').textContent = `${bounds.minLon.toFixed(5)}°`;
    $('#map-lon-max').textContent = `${bounds.maxLon.toFixed(5)}°`;
    $('#map-lat-max').textContent = `${bounds.maxLat.toFixed(5)}°`;
    $('#map-lat-min').textContent = `${bounds.minLat.toFixed(5)}°`;
  }

  function setView(view) {
    const validViews = ['overview', 'gnss', 'sensors', 'environment', 'events'];
    if (!validViews.includes(view)) return;
    state.view = view;
    document.body.dataset.view = view;
    document.querySelectorAll('.view-tab').forEach((button) => {
      const active = button.dataset.view === view;
      button.classList.toggle('active', active);
      if (active) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    });
    $('#gnss-view').hidden = view !== 'gnss';
    $('.main-grid').hidden = view === 'gnss' || view === 'events';
    $('.lower-grid').hidden = view === 'gnss';
    $('.main-grid').classList.toggle('focus-telemetry', view === 'sensors' || view === 'environment');
    $('.lower-grid').classList.toggle('focus-events', view === 'events');
    $('#payload-panel').hidden = view === 'sensors' || view === 'environment';
    $('#sensor-list').hidden = view === 'environment';
    $('.environment-block').hidden = view === 'sensors';
    $('.chart-panel').hidden = view === 'events';
    renderGnss();
  }

  function renderDebug() {
    const scenarioText = SCENARIO_NAMES[state.scenario];
    $('#debug-summary').innerHTML = [
      ['資料來源', '本機合成事件'],
      ['目前情境', scenarioText],
      ['飛行端產生事件', number(state.flightEvents)],
      ['儀表板收到事件', number(state.receivedEvents)],
      ['接收端事件', number(state.receiverEvents)],
      ['序號缺口', number(state.gapCount)],
      ['重複事件', number(state.duplicateCount)],
      ['模擬過期門檻', '4.5 秒（僅示意）'],
    ].map(([label, value]) => `<div class="debug-stat"><span>${label}</span><strong>${value}</strong></div>`).join('');
    const selectedEvent = state.latestBySensor[state.selectedSensor] || state.latestEvent;
    $('#event-json').textContent = selectedEvent ? JSON.stringify(selectedEvent, null, 2) : '等待模擬事件…';
  }

  function render() {
    renderLinks();
    renderSummary();
    renderSensors();
    renderEnvironment();
    renderAlert();
    renderTrend();
    renderMessages();
    renderDebug();
    renderGnss();
  }

  function selectSensor(sensorId) {
    if (!state.sensors[sensorId]) return;
    state.selectedSensor = sensorId;
    renderSensors();
    renderTrend();
    renderDebug();
  }

  function applyScenario(scenario, announce = true) {
    state.scenario = Object.hasOwn(SCENARIO_NAMES, scenario) ? scenario : 'normal';
    state.alertDismissed = false;
    $('#scenario-select').value = state.scenario;
    if (announce) addMessage(state.scenario === 'normal' ? 'info' : 'warning', '切換模擬情境', SCENARIO_NAMES[state.scenario]);
    render();
  }

  function resetSimulation() {
    state.scenario = 'normal';
    state.elapsedSeconds = 0;
    state.frameOffsetMs = 0;
    state.tick = 0;
    state.sequence = 0;
    state.lastSequence = null;
    state.flightEvents = 0;
    state.alertDismissed = false;
    state.receivedEvents = 0;
    state.receiverEvents = 0;
    state.gapCount = 0;
    state.duplicateCount = 0;
    state.lastRadioAt = Date.now();
    state.lastDashboardAt = Date.now();
    state.latestEvent = null;
    state.latestBySensor = {};
    state.sourceReceivedAt = {};
    state.paused = false;
    state.messages = [];
    state.history = [];
    SENSOR_CONFIG.forEach((sensor, index) => {
      state.sensors[sensor.id] = {
        ...calculateSensor(index, 0),
        quality: 'valid',
        sampleTimeMs: 0,
        sequence: 0,
      };
    });
    applyScenario('normal', false);
    $('#pause-sim').setAttribute('aria-pressed', 'false');
    $('#pause-label').textContent = '暫停';
    $('.pause-glyph').textContent = 'Ⅱ';
    addMessage('info', '模擬已重設', '從起始狀態重新播放合成遙測');
    runSimulationStep();
  }

  function setPaused(paused) {
    state.paused = paused;
    $('#pause-sim').setAttribute('aria-pressed', String(paused));
    $('#pause-label').textContent = paused ? '繼續' : '暫停';
    $('.pause-glyph').textContent = paused ? '▶' : 'Ⅱ';
    addMessage('info', paused ? '模擬已暫停' : '模擬已繼續', paused ? '合成時鐘停止' : '合成事件繼續播放');
    render();
  }

  function setDebugOpen(open) {
    const panel = $('#debug-panel');
    panel.hidden = !open;
    $('#drawer-scrim').hidden = !open;
    $('#debug-toggle').setAttribute('aria-expanded', String(open));
    if (open) $('#close-debug').focus();
    else $('#debug-toggle').focus();
  }

  function setupCubeOrbit() {
    const stage = $('#payload-stage');
    const orbit = $('#cube-orbit');
    let orbitX = -24;
    let orbitY = -34;
    let drag = null;
    const paint = () => { orbit.style.transform = `rotateX(${orbitX}deg) rotateY(${orbitY}deg)`; };
    paint();
    stage.addEventListener('pointerdown', (event) => {
      if (event.target.closest('.cube-face')) return;
      drag = { x: event.clientX, y: event.clientY };
      stage.setPointerCapture(event.pointerId);
    });
    stage.addEventListener('pointermove', (event) => {
      if (!drag) return;
      orbitY += (event.clientX - drag.x) * 0.55;
      orbitX = Math.max(-75, Math.min(75, orbitX - (event.clientY - drag.y) * 0.45));
      drag = { x: event.clientX, y: event.clientY };
      paint();
    });
    const endDrag = () => { drag = null; };
    stage.addEventListener('pointerup', endDrag);
    stage.addEventListener('pointercancel', endDrag);
    $('#reset-view').addEventListener('click', () => { orbitX = -24; orbitY = -34; paint(); });
  }

  $('#scenario-select').addEventListener('change', (event) => applyScenario(event.target.value));
  $('#reset-sim').addEventListener('click', resetSimulation);
  $('#pause-sim').addEventListener('click', () => setPaused(!state.paused));
  $('#debug-toggle').addEventListener('click', () => setDebugOpen(true));
  $('#open-debug').addEventListener('click', () => setDebugOpen(true));
  $('#close-debug').addEventListener('click', () => setDebugOpen(false));
  $('#drawer-scrim').addEventListener('click', () => setDebugOpen(false));
  $('#clear-events').addEventListener('click', () => { state.messages = []; renderMessages(); });
  $('#alert-close').addEventListener('click', () => { state.alertDismissed = true; $('#alert-banner').hidden = true; });
  document.querySelectorAll('.view-tab').forEach((button) => button.addEventListener('click', () => setView(button.dataset.view)));
  document.querySelectorAll('.sensor-face').forEach((button) => button.addEventListener('click', () => selectSensor(button.dataset.sensor)));
  document.querySelectorAll('.chart-tab').forEach((button) => button.addEventListener('click', () => {
    state.chart = button.dataset.chart;
    document.querySelectorAll('.chart-tab').forEach((tab) => tab.classList.toggle('active', tab === button));
    renderTrend();
  }));
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !$('#debug-panel').hidden) setDebugOpen(false);
  });

  setupCubeOrbit();
  addMessage('info', '模擬事件流已啟動', '本機合成資料 · 示意步進 1 秒，非硬體取樣率');
  render();
  runSimulationStep();
  window.setInterval(() => {
    if (!state.paused) runSimulationStep();
    else renderLinks();
  }, TICK_MS);
  window.setInterval(() => {
    if (!state.paused) {
      renderSensors();
      renderSummary();
      renderLinks();
      renderAlert();
    }
  }, 500);
})();
