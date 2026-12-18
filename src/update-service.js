'use strict';

const { checkDesktopUpdate, downloadAndLaunchDesktopUpdate } = require('./desktop-update');
const DESKTOP_UPDATE_INITIAL_DELAY_MS = 5_000;
const DESKTOP_UPDATE_CHECK_INTERVAL_MS = 30 * 60_000;

function createUpdateService({
  app, dialog, getOverlay, publishClientState, smokeTest, isQuitting
}) {
  let availableDesktopUpdate = null;
  let desktopUpdateDialogOpen = false;
  let desktopUpdateInstallInProgress = false;
  let desktopUpdateInstallProgress = null;
  let desktopUpdateCheckInProgress = false;
  let desktopUpdateInitialTimer = null;
  let desktopUpdateIntervalTimer = null;
  function desktopUpdateStatus() {
    return {
      available: Boolean(availableDesktopUpdate),
      latestVersion: availableDesktopUpdate?.latestVersion || null,
      installing: desktopUpdateInstallInProgress,
      phase: desktopUpdateInstallInProgress
        ? desktopUpdateInstallProgress?.phase || 'downloading'
        : (availableDesktopUpdate ? 'available' : null),
      percent: desktopUpdateInstallInProgress && Number.isFinite(desktopUpdateInstallProgress?.percent)
        ? desktopUpdateInstallProgress.percent
        : null
    };
  }

  function sendDesktopUpdateStatus() {
    publishClientState();
  }

  function setDesktopUpdateInstallProgress(progress) {
    if (!desktopUpdateInstallInProgress || !progress || typeof progress !== 'object') return;
    const allowedPhases = new Set(['downloading', 'verifying', 'ready', 'launching']);
    const phase = allowedPhases.has(progress.phase)
      ? progress.phase
      : desktopUpdateInstallProgress?.phase || 'downloading';
    const percent = Number.isFinite(progress.percent)
      ? Math.max(0, Math.min(100, Math.round(progress.percent)))
      : desktopUpdateInstallProgress?.percent ?? null;
    if (desktopUpdateInstallProgress?.phase === phase && desktopUpdateInstallProgress?.percent === percent) return;
    desktopUpdateInstallProgress = { phase, percent };
    sendDesktopUpdateStatus();
  }

  async function installAvailableDesktopUpdate({ confirmed = false } = {}) {
    const update = availableDesktopUpdate;
    if (!update || desktopUpdateDialogOpen || desktopUpdateInstallInProgress) return;
    desktopUpdateDialogOpen = true;
    try {
      if (!confirmed) {
        const choice = await dialog.showMessageBox(getOverlay(), {
          type: 'info',
          buttons: ['下载并安装', '稍后'],
          defaultId: 0,
          cancelId: 1,
          title: '发现桌宠更新',
          message: `发现 v${update.latestVersion}，当前版本为 v${update.currentVersion}。`,
          detail: '安装包会先下载并校验 SHA-256；校验成功后，应用将退出并完成更新。',
        });
        if (choice.response !== 0) return;
      }

      desktopUpdateInstallInProgress = true;
      desktopUpdateInstallProgress = { phase: 'downloading', percent: 0 };
      sendDesktopUpdateStatus();
      let installerLaunched = false;
      try {
        await downloadAndLaunchDesktopUpdate(update.latestTag, {
          onProgress: setDesktopUpdateInstallProgress
        });
        installerLaunched = true;
        app.quit();
      } catch (error) {
        console.error(`UPDATE_INSTALL_FAILED ${error.message}`);
        await dialog.showMessageBox(getOverlay(), {
          type: 'error',
          title: '更新失败',
          message: '无法安全安装更新。',
          detail: error.message,
        });
      } finally {
        if (!installerLaunched) {
          desktopUpdateInstallInProgress = false;
          desktopUpdateInstallProgress = null;
          sendDesktopUpdateStatus();
        }
      }
    } finally {
      desktopUpdateDialogOpen = false;
    }
  }

  async function discoverDesktopUpdate({ offer = false } = {}) {
    let update;
    try {
      update = await checkDesktopUpdate(app.getVersion());
    } catch (error) {
      console.error(`UPDATE_CHECK_FAILED ${error.message}`);
      return;
    }
    availableDesktopUpdate = update.ok && !update.upToDate ? update : null;
    sendDesktopUpdateStatus();
    if (offer && availableDesktopUpdate) await installAvailableDesktopUpdate();
  }

  function maybeOfferDesktopUpdate() {
    if (smokeTest || !app.isPackaged || process.mas) return;
    const check = async () => {
      if (desktopUpdateCheckInProgress || isQuitting()) return;
      desktopUpdateCheckInProgress = true;
      try {
        await discoverDesktopUpdate();
      } catch (error) {
        console.error(`UPDATE_OFFER_FAILED ${error.message}`);
      } finally {
        desktopUpdateCheckInProgress = false;
      }
    };
    desktopUpdateInitialTimer = setTimeout(() => {
      desktopUpdateInitialTimer = null;
      void check();
      desktopUpdateIntervalTimer = setInterval(() => {
        void check();
      }, DESKTOP_UPDATE_CHECK_INTERVAL_MS);
    }, DESKTOP_UPDATE_INITIAL_DELAY_MS);
  }

  function register(clientControl) {
    clientControl.register('update.install', (payload) => {
      if (!availableDesktopUpdate) throw new Error('当前没有可用更新');
      if (desktopUpdateDialogOpen || desktopUpdateInstallInProgress) {
        return { alreadyStarted: true };
      }
      void installAvailableDesktopUpdate({
        confirmed: payload.confirmed === true
      }).catch((error) => {
        console.error(`UPDATE_OFFER_FAILED ${error.message}`);
      });
      return { started: true };
    });
  }

  function dispose() {
    if (desktopUpdateInitialTimer) clearTimeout(desktopUpdateInitialTimer);
    if (desktopUpdateIntervalTimer) clearInterval(desktopUpdateIntervalTimer);
    desktopUpdateInitialTimer = null;
    desktopUpdateIntervalTimer = null;
  }

  return {
    register, desktopUpdateStatus, maybeOfferDesktopUpdate, sendDesktopUpdateStatus, dispose
  };
}

module.exports = { createUpdateService };
