'use strict';

// One transport per overlay, shared by the desktop renderer, HUD and panels.
(function () {
  /** @param {import('./client-contract').Client} transport
   *  @returns {import('./client-contract').Client} */
  function createClient(transport) {
    /** @type {import('./client-contract').ClientState | undefined} */
    let latest;
    /** @type {Promise<import('./client-contract').ClientState> | undefined} */
    let pending;

    /** @param {import('./client-contract').ClientState} state */
    function accept(state) {
      if (!state || !Number.isInteger(state.revision)) {
        throw new Error('Invalid client snapshot');
      }
      if (!latest || state.revision >= latest.revision) latest = state;
      return latest;
    }

    return {
      invoke: (method, ...args) => transport.invoke(method, ...args),
      on: (topic, callback) => transport.on(topic, callback),
      pathForFile: (file) => transport.pathForFile(file),
      subscribe(callback) {
        return transport.subscribe((state) => {
          if (accept(state) === state) callback(state);
        });
      },
      snapshot() {
        // A pushed revision may overtake the initial RPC reply.
        pending ??= transport.snapshot().then(accept).finally(() => { pending = undefined; });
        return pending;
      }
    };
  }

  if (typeof window !== 'undefined') window.petClient = createClient(window.pethopClient);
  else module.exports = { createClient };
})();
