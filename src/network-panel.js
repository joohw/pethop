(() => {
  'use strict';

  const stateBadge = document.getElementById('overall-state');
  const portInput = document.getElementById('server-port');
  const addresses = document.getElementById('server-addresses');
  const serverError = document.getElementById('server-error');
  const connectForm = document.getElementById('connect-form');
  const connectInput = document.getElementById('connect-url');
  const connectError = document.getElementById('connect-error');
  const connectionList = document.getElementById('connections');
  const inboundCount = document.getElementById('inbound-count');
  const remotePetCount = document.getElementById('remote-pet-count');

  function button(label, className, action) {
    const element = document.createElement('button');
    element.type = 'button';
    element.className = className;
    element.textContent = label;
    element.addEventListener('click', action);
    return element;
  }

  function render(status) {
    stateBadge.textContent = status.server.running ? '服务器运行中' : '服务器未启动';
    stateBadge.classList.toggle('online', status.server.running);
    if (status.server.port) portInput.value = status.server.port;
    serverError.textContent = status.server.error || '';
    inboundCount.textContent = status.inboundCount;
    remotePetCount.textContent = status.remotePetCount;

    addresses.replaceChildren();
    for (const value of status.server.addresses) {
      const row = document.createElement('div');
      row.className = 'address';
      const code = document.createElement('code');
      code.textContent = value;
      row.append(code, button('复制', 'mini secondary', () => window.petNetworkPanel.copy(value)));
      addresses.append(row);
    }

    connectionList.replaceChildren();
    for (const connection of status.outbound) {
      const row = document.createElement('div');
      row.className = 'connection';
      const label = document.createElement('code');
      label.textContent = `${connection.url} · ${connection.state}`;
      row.append(label, button('断开', 'mini secondary', () => {
        window.petNetworkPanel.disconnect(connection.url);
      }));
      connectionList.append(row);
    }
  }

  document.getElementById('restart-server').addEventListener('click', async () => {
    serverError.textContent = '';
    const result = await window.petNetworkPanel.startServer(Number(portInput.value));
    if (!result.ok) serverError.textContent = result.error;
  });

  connectForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    connectError.textContent = '';
    const result = await window.petNetworkPanel.connect(connectInput.value);
    if (!result.ok) connectError.textContent = result.error;
    else connectInput.value = '';
  });

  window.petNetworkPanel.onStatus(render);
  window.petNetworkPanel.getStatus().then(render);
})();
