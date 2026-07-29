(() => {
  'use strict';

  const stateBadge = document.getElementById('overall-state');
  const discoveryState = document.getElementById('discovery-state');
  const serviceDetail = document.getElementById('service-detail');
  const pulse = document.querySelector('.pulse');
  const serverError = document.getElementById('server-error');
  const nearbyDevices = document.getElementById('nearby-devices');
  const nearbyEmpty = document.getElementById('nearby-empty');
  const nearbyCount = document.getElementById('nearby-count');
  const remotePetCount = document.getElementById('remote-pet-count');
  const connectError = document.getElementById('connect-error');
  const displayNameForm = document.getElementById('display-name-form');
  const displayNameInput = document.getElementById('display-name');
  const displayNameResult = document.getElementById('display-name-result');
  const pendingConnections = new Set();

  function render(status) {
    const discovery = status.discovery || { running: false, peers: [] };
    const activePeerIds = new Set(
      (status.outbound || [])
        .filter((connection) => connection.state === 'CONNECTING' || connection.state === 'OPEN')
        .map((connection) => connection.peerUserId)
        .filter(Boolean)
    );
    for (const userId of pendingConnections) {
      if (!activePeerIds.has(userId)) pendingConnections.delete(userId);
    }
    const ready = status.server.running && discovery.running;
    stateBadge.textContent = ready ? '网络服务已开启' : '正在启动';
    stateBadge.classList.toggle('online', ready);
    pulse.classList.toggle('online', ready);
    discoveryState.textContent = ready ? '正在搜索附近的 PetHop' : '网络服务正在启动';
    serviceDetail.textContent = ready
      ? '服务器已自动开启，发现设备后可手动连接'
      : '请稍候，无需进行任何设置';
    serverError.textContent = status.server.error || discovery.error || '';
    nearbyCount.textContent = discovery.peers.length;
    remotePetCount.textContent = status.remotePetCount;
    if (document.activeElement !== displayNameInput) {
      displayNameInput.value = status.identity?.displayName || '';
    }

    nearbyDevices.replaceChildren();
    nearbyEmpty.hidden = discovery.peers.length > 0;
    for (const peer of discovery.peers) {
      const row = document.createElement('div');
      row.className = 'device';
      const details = document.createElement('div');
      details.className = 'device-details';
      const name = document.createElement('strong');
      name.textContent = peer.displayName;
      const address = document.createElement('span');
      address.textContent = peer.address;
      details.append(name, address);
      if (peer.connected) {
        const state = document.createElement('span');
        state.className = 'device-state online';
        state.textContent = '已连接';
        row.append(details, state);
      } else {
        const button = document.createElement('button');
        const pending = pendingConnections.has(peer.userId);
        button.type = 'button';
        button.className = 'connect-button';
        button.disabled = pending;
        button.textContent = pending ? '连接中' : '连接';
        button.addEventListener('click', async () => {
          connectError.textContent = '';
          pendingConnections.add(peer.userId);
          button.disabled = true;
          button.textContent = '连接中';
          const result = await window.petNetworkPanel.connectPeer(peer.userId);
          if (!result.ok) {
            pendingConnections.delete(peer.userId);
            connectError.textContent = result.error;
            render(status);
          }
        });
        row.append(details, button);
      }
      nearbyDevices.append(row);
    }
  }

  displayNameForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    displayNameResult.classList.remove('success');
    displayNameResult.textContent = '';
    const result = await window.petNetworkPanel.setDisplayName(displayNameInput.value);
    if (!result.ok) {
      displayNameResult.textContent = result.error;
      return;
    }
    displayNameInput.value = result.displayName;
    displayNameResult.classList.add('success');
    displayNameResult.textContent = '已保存并同步';
  });

  window.petNetworkPanel.onFocusDisplayName(() => {
    displayNameInput.focus();
    displayNameInput.select();
  });
  window.petNetworkPanel.onStatus(render);
  window.petNetworkPanel.getStatus().then(render);
})();
