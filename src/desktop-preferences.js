'use strict';

const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const crypto = require('node:crypto');

function createDesktopPreferences({
  userData, desktopMock, desktopMockId
}) {
  function displayPreferencePath() {
    return path.join(userData, 'display-preference.json');
  }

  function loadDisplayPreference() {
    try {
      const saved = JSON.parse(fs.readFileSync(displayPreferencePath(), 'utf8'));
      if (saved?.displayId !== undefined && saved?.displayId !== null) {
        return saved.displayId;
      }
    } catch {
      // The primary display is selected when there is no valid saved preference.
    }
    return null;
  }

  function saveDisplayPreference(selectedDisplayId) {
    const preferencePath = displayPreferencePath();
    fs.mkdirSync(path.dirname(preferencePath), { recursive: true });
    fs.writeFileSync(preferencePath, JSON.stringify({ displayId: selectedDisplayId }, null, 2), 'utf8');
  }

  function loadNetworkIdentity() {
    const identityPath = networkIdentityPath();
    try {
      const saved = JSON.parse(fs.readFileSync(identityPath, 'utf8'));
      if (typeof saved.userId === 'string' && typeof saved.petId === 'string') {
        if (desktopMock) {
          saved.displayName = `Mock ${desktopMockId}`;
          saveNetworkIdentity(saved);
        }
        return saved;
      }
    } catch {
      // Create a stable local identity below.
    }
    const userId = crypto.randomUUID();
    const identity = {
      userId,
      petId: `pet-${userId}`,
      displayName: desktopMock ? `Mock ${desktopMockId}` : os.hostname().slice(0, 40)
    };
    saveNetworkIdentity(identity);
    return identity;
  }

  function networkIdentityPath() {
    return path.join(userData, 'network-identity.json');
  }

  function networkSettingsPath() {
    return path.join(userData, 'network-settings.json');
  }

  function appSettingsPath() {
    return path.join(userData, 'app-settings.json');
  }

  function loadLanDiscoveryEnabled() {
    try {
      const saved = JSON.parse(fs.readFileSync(networkSettingsPath(), 'utf8'));
      if (typeof saved.lanDiscoveryEnabled === 'boolean') {
        return saved.lanDiscoveryEnabled;
      }
      return saved.enabled !== false;
    } catch {
      return true;
    }
  }

  function loadAppSettings() {
    try {
      const saved = JSON.parse(fs.readFileSync(appSettingsPath(), 'utf8'));
      return { avoidSystemBars: saved.avoidSystemBars === true };
    } catch {
      return { avoidSystemBars: true };
    }
  }

  function saveNetworkSettings(lanDiscoveryEnabled) {
    const settingsPath = networkSettingsPath();
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
    fs.writeFileSync(
      settingsPath,
      JSON.stringify({ lanDiscoveryEnabled }, null, 2),
      'utf8'
    );
  }

  function saveAppSettings(avoidSystemBars) {
    const settingsPath = appSettingsPath();
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
    fs.writeFileSync(
      settingsPath,
      JSON.stringify({ avoidSystemBars }, null, 2),
      'utf8'
    );
  }

  function saveNetworkIdentity(identity) {
    const identityPath = networkIdentityPath();
    fs.mkdirSync(path.dirname(identityPath), { recursive: true });
    fs.writeFileSync(identityPath, JSON.stringify(identity, null, 2), 'utf8');
  }

  return {
    loadDisplayPreference, saveDisplayPreference, loadAppSettings, saveAppSettings,
    loadLanDiscoveryEnabled, saveNetworkSettings, loadNetworkIdentity, saveNetworkIdentity
  };
}

module.exports = { createDesktopPreferences };
