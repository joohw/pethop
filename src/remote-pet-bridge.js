'use strict';

const { materializeNetworkAsset } = require('./network-pet-asset');
const { contentAddressedAsset, validCdnAsset } = require('./pet-asset-reference');

function bindRemotePets({
  networkManager, remoteAssetCache, screen, getSelectedDisplayId, desktopMock, desktopMockId,
  isAvailable, send
}) {
  const subscriptions = [];
  function listen(event, handler) {
    networkManager.on(event, handler);
    subscriptions.push(() => networkManager.off(event, handler));
  }

  const remoteDisplayAssignments = new Map();
  const remoteAssetRequests = new Map();
  let desktopMockConnectedLogged = false;
  const forwardRemotePet = (channel, pet) => {
    const availableDisplays = screen.getAllDisplays();
    const assignedId = remoteDisplayAssignments.get(pet.petId);
    const selectedDisplay = availableDisplays.find((display) =>
      String(display.id) === String(getSelectedDisplayId())
    );
    const assignedDisplay = availableDisplays.find((display) => display.id === assignedId) ||
      selectedDisplay ||
      screen.getPrimaryDisplay();
    remoteDisplayAssignments.set(pet.petId, assignedDisplay.id);
    if (isAvailable()) {
      const wirePet = { ...pet };
      if (wirePet.asset?.dataUrl) {
        try {
          wirePet.asset = materializeNetworkAsset(wirePet.asset);
        } catch (error) {
          console.error(`PET_ASSET_MATERIALIZE_FAILED ${pet.petId} ${error.message}`);
          delete wirePet.asset;
        }
      } else if (wirePet.asset?.assetId) {
        delete wirePet.asset;
      }
      send(channel, {
        ...wirePet,
        targetDisplayId: assignedDisplay.id
      });
    }
    let downloadableAsset = validCdnAsset(pet.asset) ? pet.asset : null;
    if (!downloadableAsset && remoteAssetCache.publicBaseUrl && pet.assetHash) {
      try {
        downloadableAsset = contentAddressedAsset(pet.assetHash, 'application/zip');
      } catch {
        // Older room servers can publish a non-content-addressed assetHash.
      }
    }
    if (downloadableAsset) {
      const currentRequest = remoteAssetRequests.get(pet.petId);
      if (currentRequest?.hash === downloadableAsset.hash) return;
      const request = { hash: downloadableAsset.hash, lastPercent: null };
      remoteAssetRequests.set(pet.petId, request);
      const reportAssetProgress = (progress) => {
        if (remoteAssetRequests.get(pet.petId) !== request ||
            !isAvailable()) return;
        const percent = Number.isFinite(progress.percent)
          ? Math.max(0, Math.min(100, Math.round(progress.percent)))
          : null;
        if (percent !== null && request.lastPercent === percent) return;
        request.lastPercent = percent;
        send('network:remote-pet-asset-progress', {
          petId: pet.petId,
          assetHash: downloadableAsset.hash,
          receivedBytes: progress.receivedBytes,
          totalBytes: progress.totalBytes,
          percent
        });
      };
      reportAssetProgress({ receivedBytes: 0, totalBytes: null, percent: 0 });
      remoteAssetCache.resolveWithRetry(downloadableAsset, {
        onProgress: reportAssetProgress,
        shouldRetry: () => remoteAssetRequests.get(pet.petId) === request &&
          networkManager.remoteRoutes.has(pet.petId)
      }).then((asset) => {
        if (remoteAssetRequests.get(pet.petId) === request &&
            networkManager.remoteRoutes.has(pet.petId) &&
            isAvailable()) {
          const materialized = materializeNetworkAsset(asset);
          send(channel, {
            ...pet,
            asset: materialized,
            targetDisplayId: assignedDisplay.id
          });
        }
      }).catch((error) => {
        if (remoteAssetRequests.get(pet.petId) === request) {
          console.error(`PETNET_ASSET_DOWNLOAD_FAILED ${downloadableAsset.hash} ${error.message}`);
          if (isAvailable()) {
            send('network:remote-pet-asset-failed', {
              petId: pet.petId,
              assetHash: downloadableAsset.hash
            });
          }
        }
      }).finally(() => {
        if (remoteAssetRequests.get(pet.petId) === request) {
          remoteAssetRequests.delete(pet.petId);
        }
      });
    }
  };
  listen('remote-pet-snapshot', (pet) => {
    if (desktopMock && !desktopMockConnectedLogged) {
      desktopMockConnectedLogged = true;
      console.log(`DESKTOP_MOCK_CONNECTED ${desktopMockId} ${pet.petId}`);
    }
    forwardRemotePet('network:remote-pet', pet);
  });
  listen('remote-pet-removed', (petId) => {
    remoteDisplayAssignments.delete(petId);
    remoteAssetRequests.delete(petId);
    if (isAvailable()) send('network:remote-pet-removed', petId);
  });
  listen('pet-interaction', (event) => {
    if (isAvailable()) {
      send('network:pet-interaction', {
        ...event,
        targetLocal: event.targetPetId === networkManager.identity.petId
      });
    }
  });
  return {
    dispose() {
      for (const off of subscriptions.splice(0)) off();
      remoteAssetRequests.clear();
      remoteDisplayAssignments.clear();
    },
    resetDisplays: () => remoteDisplayAssignments.clear()
  };
}

module.exports = { bindRemotePets };
