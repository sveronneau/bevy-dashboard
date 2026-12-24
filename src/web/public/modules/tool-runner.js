import { createEl, createTable, postJsonApi, withBusyAction } from './dom.js';
import {
  DESTRUCTIVE_TOOL_PREFIX_RE,
  WRITE_TOOL_PREFIX_RE,
  classifyToolAccess,
} from './mcp-catalog.js';

let ctx = {
  t: (k) => k,
  getLatestHealth: () => null,
  getEls: () => ({}),
  setGateBanner: () => {},
  clearBanners: () => {},
  showStatus: () => {},
  showMcpResult: () => {},
  confirmAction: async () => true,
};

export function configureToolRunner(next) {
  ctx = { ...ctx, ...next };
}

const t = (k, v) => ctx.t(k, v);
const setGateBanner = (el, msg) => ctx.setGateBanner(el, msg);
const clearBanners = () => ctx.clearBanners();
const showStatus = (m) => ctx.showStatus(m);
const showMcpResult = (title, payload, type) => ctx.showMcpResult(title, payload, type);
const confirmAction = (opts) => ctx.confirmAction(opts);

export function getDiscoveredTools() {
  return discoveredMcpTools;
}

export function setDiscoveredTools(tools) {
  discoveredMcpTools = Array.isArray(tools) ? tools : [];
}

let discoveredMcpTools = [];
let activeRunnerTool = null;
let activeRunnerGetters = [];

export function openMcpToolRunner(tool) {
  const latestHealth = ctx.getLatestHealth();
  const { mcpToolRunnerDialog, mcpToolRunnerTitle, mcpToolRunnerDesc, mcpToolRunnerMeta, mcpToolRunnerError, mcpToolRunnerFields, mcpToolRunnerRawJson } = ctx.getEls();
  if (!mcpToolRunnerDialog || !tool) return;
  activeRunnerTool = tool;
  activeRunnerGetters = [];
  mcpToolRunnerTitle.textContent = `Run Tool: ${tool.name}`;
  mcpToolRunnerDesc.textContent = tool.description || 'Execute this MCP tool directly against the connected server.';
  setGateBanner(mcpToolRunnerError, '');
  if (mcpToolRunnerRawJson) mcpToolRunnerRawJson.value = '';

  const access = classifyToolAccess(tool, latestHealth?.grantedScopes);
  const metaNodes = [createEl('span', { className: access.badgeClass, text: access.label })];
  if (DESTRUCTIVE_TOOL_PREFIX_RE.test(tool.name)) {
    metaNodes.push(createEl('span', { className: 'badge badge-err', text: t('ui.confirmRequired') }));
  } else if (WRITE_TOOL_PREFIX_RE.test(tool.name)) {
    metaNodes.push(createEl('span', { className: 'badge badge-warn', text: t('ui.writeOp') }));
  } else {
    metaNodes.push(createEl('span', { className: 'badge badge-neutral', text: t('ui.readOnly') }));
  }
  mcpToolRunnerMeta.replaceChildren(...metaNodes);

  const schema = tool.inputSchema && typeof tool.inputSchema === 'object' ? tool.inputSchema : {};
  const properties = schema.properties && typeof schema.properties === 'object' ? schema.properties : {};
  const requiredSet = new Set(Array.isArray(schema.required) ? schema.required : []);
  const propEntries = Object.entries(properties);

  if (propEntries.length === 0) {
    mcpToolRunnerFields.replaceChildren(
      createEl('p', { className: 'muted', text: t('ui.toolNoFields') }),
    );
  } else {
    const fieldNodes = [];
    for (const [key, rawProp] of propEntries) {
      const prop = rawProp && typeof rawProp === 'object' ? rawProp : {};
      const isRequired = requiredSet.has(key);
      const propType = Array.isArray(prop.type) ? prop.type.find((t) => t !== 'null') || 'string' : (prop.type || 'string');
      const inputId = `mcp-arg-${key}`;
      const labelText = `${key}${isRequired ? ' *' : ''}${propType ? ` (${propType})` : ''}`;
      const desc = typeof prop.description === 'string' ? prop.description : '';

      if (propType === 'boolean') {
        const wrap = createEl('div', { className: 'field field-checkbox' });
        const input = createEl('input', { attrs: { id: inputId, type: 'checkbox' } });
        const label = createEl('label', { text: labelText, attrs: { for: inputId } });
        wrap.appendChild(input);
        wrap.appendChild(label);
        fieldNodes.push(wrap);
        if (desc) fieldNodes.push(createEl('p', { className: 'help-text', text: desc }));
        activeRunnerGetters.push(() => (input.checked ? [key, true] : isRequired ? [key, false] : null));
      } else if (Array.isArray(prop.enum) && prop.enum.length > 0) {
        const wrap = createEl('div', { className: 'field' });
        wrap.appendChild(createEl('label', { text: labelText, attrs: { for: inputId } }));
        const select = createEl('select', { attrs: { id: inputId, ...(isRequired ? { required: '' } : {}) } });
        if (!isRequired) {
          select.appendChild(createEl('option', { text: t('ui.omit'), attrs: { value: '' } }));
        }
        for (const optVal of prop.enum) {
          select.appendChild(createEl('option', { text: String(optVal), attrs: { value: String(optVal) } }));
        }
        wrap.appendChild(select);
        if (desc) wrap.appendChild(createEl('p', { className: 'help-text', text: desc }));
        fieldNodes.push(wrap);
        activeRunnerGetters.push(() => {
          if (select.value === '' && !isRequired) return null;
          if (propType === 'number' || propType === 'integer') return [key, Number(select.value)];
          return [key, select.value];
        });
      } else if (propType === 'number' || propType === 'integer') {
        const wrap = createEl('div', { className: 'field' });
        wrap.appendChild(createEl('label', { text: labelText, attrs: { for: inputId } }));
        const input = createEl('input', { attrs: { id: inputId, type: 'number', ...(propType === 'integer' ? { step: '1' } : { step: 'any' }), ...(isRequired ? { required: '' } : {}) } });
        wrap.appendChild(input);
        if (desc) wrap.appendChild(createEl('p', { className: 'help-text', text: desc }));
        fieldNodes.push(wrap);
        activeRunnerGetters.push(() => {
          const v = input.value.trim();
          if (v === '') return null;
          const n = Number(v);
          if (!Number.isFinite(n)) throw new Error(t('err.fieldNumber', { key }));
          return [key, n];
        });
      } else if (propType === 'object' || propType === 'array') {
        const wrap = createEl('div', { className: 'field' });
        wrap.appendChild(createEl('label', { text: labelText, attrs: { for: inputId } }));
        const textarea = createEl('textarea', { attrs: { id: inputId, rows: '3', spellcheck: 'false', placeholder: propType === 'array' ? '[]' : '{}', ...(isRequired ? { required: '' } : {}) } });
        wrap.appendChild(textarea);
        if (desc) wrap.appendChild(createEl('p', { className: 'help-text', text: desc }));
        fieldNodes.push(wrap);
        activeRunnerGetters.push(() => {
          const v = textarea.value.trim();
          if (v === '') return null;
          try {
            return [key, JSON.parse(v)];
          } catch {
            throw new Error(t('err.fieldJson', { key }));
          }
        });
      } else {
        const wrap = createEl('div', { className: 'field' });
        wrap.appendChild(createEl('label', { text: labelText, attrs: { for: inputId } }));
        const input = createEl('input', { attrs: { id: inputId, type: 'text', ...(isRequired ? { required: '' } : {}) } });
        wrap.appendChild(input);
        if (desc) wrap.appendChild(createEl('p', { className: 'help-text', text: desc }));
        fieldNodes.push(wrap);
        activeRunnerGetters.push(() => {
          const v = input.value.trim();
          return v === '' && !isRequired ? null : [key, input.value];
        });
      }
    }
    mcpToolRunnerFields.replaceChildren(...fieldNodes);
  }

  mcpToolRunnerDialog.showModal();
}

export function wireToolRunnerForm() {
  const {
    mcpToolRunnerDialog,
    btnToolRunnerClose,
    btnToolRunnerCancel,
    formMcpToolRunner,
    btnToolRunnerSubmit,
    mcpToolRunnerError,
    mcpToolRunnerFields,
    mcpToolRunnerRawJson,
  } = ctx.getEls();
  if (btnToolRunnerClose && mcpToolRunnerDialog) {
    btnToolRunnerClose.addEventListener('click', () => mcpToolRunnerDialog.close());
  }
  if (btnToolRunnerCancel && mcpToolRunnerDialog) {
    btnToolRunnerCancel.addEventListener('click', () => mcpToolRunnerDialog.close());
  }
  if (!formMcpToolRunner) return;
  if (mcpToolRunnerRawJson) {
    const syncRunnerRequiredState = () => {
      const hasRaw = mcpToolRunnerRawJson.value.trim() !== '';
      for (const fieldEl of mcpToolRunnerFields.querySelectorAll('input, select, textarea')) {
        if (hasRaw) {
          if (fieldEl.hasAttribute('required')) {
            fieldEl.dataset.wasRequired = 'true';
            fieldEl.removeAttribute('required');
          }
        } else if (fieldEl.dataset.wasRequired === 'true') {
          fieldEl.setAttribute('required', '');
        }
      }
    };
    mcpToolRunnerRawJson.addEventListener('input', syncRunnerRequiredState);
  }
  formMcpToolRunner.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!activeRunnerTool) return;
    await withBusyAction(btnToolRunnerSubmit, async () => {
      setGateBanner(mcpToolRunnerError, '');
      try {
        let args = {};
        const rawOverride = mcpToolRunnerRawJson ? mcpToolRunnerRawJson.value.trim() : '';
        if (rawOverride !== '') {
          let parsed;
          try {
            parsed = JSON.parse(rawOverride);
          } catch {
            throw new Error(t('err.rawJsonInvalid'));
          }
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            throw new Error(t('err.rawJsonObject'));
          }
          args = parsed;
        } else {
          for (const getter of activeRunnerGetters) {
            const pair = getter();
            if (pair !== null) {
              args[pair[0]] = pair[1];
            }
          }
        }

        const latestHealth = ctx.getLatestHealth();
        const isDestructive = DESTRUCTIVE_TOOL_PREFIX_RE.test(activeRunnerTool.name);
        const isWrite = WRITE_TOOL_PREFIX_RE.test(activeRunnerTool.name);
        if (isDestructive || isWrite) {
          const confirmed = await confirmAction({
            title: isDestructive ? `Confirm Destructive Tool: ${activeRunnerTool.name}` : `Confirm Write Tool: ${activeRunnerTool.name}`,
            message: `Execute "${activeRunnerTool.name}" against ${latestHealth && latestHealth.communityUrl ? latestHealth.communityUrl : 'the connected Bevy community'}?`,
            confirmLabel: isDestructive ? 'Yes, Execute Tool' : 'Execute Write Tool',
            destructive: isDestructive,
          });
          if (!confirmed) {
            return;
          }
        }

        const toolName = activeRunnerTool.name;
        const data = await postJsonApi(`/api/mcp/tools/${encodeURIComponent(toolName)}/call`, { args });
        mcpToolRunnerDialog.close();
        showMcpResult(`MCP Tool: ${toolName}`, data.result, 'generic');
        showStatus(t('toast.ranTool', { name: toolName }));
      } catch (err) {
        setGateBanner(mcpToolRunnerError, err.message);
      }
    });
  });
}

export function renderDiscoveredTools(filterQuery = '') {
  const latestHealth = ctx.getLatestHealth();
  const { mcpToolsOutput } = ctx.getEls();
  const nodes = [];
  const granted = (latestHealth && Array.isArray(latestHealth.grantedScopes)) ? latestHealth.grantedScopes : [];
  if (granted.length > 0) {
    const strip = createEl('div', { className: 'tool-scope-strip' });
    strip.appendChild(createEl('strong', { text: t('ui.grantedScopes') }));
    for (const scope of granted) {
      strip.appendChild(createEl('span', { className: 'badge badge-ok', text: scope }));
    }
    nodes.push(strip);
  }

  const filterRow = createEl('div', { className: 'filter-row' });
  const filterInput = createEl('input', {
    attrs: {
      type: 'search',
      placeholder: t('ui.filterToolsPh'),
      'aria-label': t('ui.filterToolsAria'),
      value: filterQuery,
    },
  });
  const countLabel = createEl('span', { className: 'promo-count-label', text: '' });
  filterRow.appendChild(filterInput);
  filterRow.appendChild(countLabel);
  nodes.push(filterRow);

  const tableHost = createEl('div');
  nodes.push(tableHost);

  const updateFilteredTable = (q) => {
    const needle = String(q || '').trim().toLowerCase();
    const filtered = needle
      ? discoveredMcpTools.filter(
          (tool) =>
            String(tool.name || '').toLowerCase().includes(needle) ||
            String(tool.description || '').toLowerCase().includes(needle),
        )
      : discoveredMcpTools;
    countLabel.textContent = t('ui.showingTools', { shown: filtered.length, total: discoveredMcpTools.length });
    if (filtered.length === 0) {
      tableHost.replaceChildren(createEl('p', { className: 'muted', text: t('ui.noToolsMatch') }));
      return;
    }
    tableHost.replaceChildren(
      createTable(
        [t('th.toolName'), t('th.description'), t('th.scopeStatus'), t('th.action')],
        filtered.map((tool) => {
          const access = classifyToolAccess(tool, latestHealth?.grantedScopes);
          const runBtn = createEl('button', {
            className: 'btn btn-secondary btn-small',
            text: t('ui.runTool'),
            attrs: { type: 'button' },
          });
          runBtn.addEventListener('click', () => openMcpToolRunner(tool));
          return [
            tool.name,
            tool.description || '',
            createEl('span', { className: access.badgeClass, text: access.label }),
            runBtn,
          ];
        }),
        'Discovered MCP tools table',
      ),
    );
  };

  filterInput.addEventListener('input', () => updateFilteredTable(filterInput.value));
  updateFilteredTable(filterQuery);
  mcpToolsOutput.replaceChildren(...nodes);
}
