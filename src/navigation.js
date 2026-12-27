const panels = document.querySelectorAll('[data-panel]');
const tools = document.querySelectorAll('[data-tool]');
const toolbarToggle = document.getElementById('toolbar-toggle');
const toolList = document.getElementById('tool-list');
let activeTool = null;

function showPanel(name) {
  activeTool = name;
  for (const panel of panels) panel.hidden = panel.dataset.panel !== name;
  for (const button of tools) {
    button.setAttribute('aria-expanded', String(button.dataset.tool === name));
  }
}

for (const button of tools) {
  button.addEventListener('click', () => {
    showPanel(activeTool === button.dataset.tool ? null : button.dataset.tool);
  });
}

for (const button of document.querySelectorAll('.panel-close')) {
  button.addEventListener('click', () => {
    const previous = document.querySelector(`[data-tool="${activeTool}"]`);
    showPanel(null);
    (toolList.hidden ? toolbarToggle : previous)?.focus();
  });
}

toolbarToggle.addEventListener('click', () => {
  toolList.hidden = !toolList.hidden;
  const label = toolList.hidden ? 'Expand toolbar' : 'Collapse toolbar';
  toolbarToggle.setAttribute('aria-expanded', String(!toolList.hidden));
  toolbarToggle.setAttribute('aria-label', label);
  toolbarToggle.title = label;
  if (toolList.hidden) showPanel(null);
});
