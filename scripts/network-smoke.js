const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { PetNetworkManager } = require('../src/network-manager');

function identity(name) {
  return {
    userId: randomUUID(),
    petId: randomUUID(),
    displayName: name
  };
}

function snapshot(sequence, x, state = 'idle') {
  return {
    petId: 'local',
    ownerId: 'local',
    seq: sequence,
    state,
    direction: 1,
    space: {
      displayIndex: 0,
      displayRole: 'primary',
      u: x,
      v: 0.5,
      velocityU: 0,
      velocityV: 0
    }
  };
}

function waitFor(register, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('network smoke test timed out')), timeoutMs);
    register((value) => {
      clearTimeout(timer);
      resolve(value);
    });
  });
}

async function main() {
  const asset = {
    hash: 'test-asset',
    dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
    profile: {
      version: 1,
      name: 'Test Pet'
    }
  };
  const alpha = new PetNetworkManager({ identity: identity('Alpha'), asset });
  const beta = new PetNetworkManager({ identity: identity('Beta'), asset });

  try {
    beta.updateLocalPet(snapshot(1, 0.7));
    await beta.startServer(0);

    const betaSeenByAlpha = waitFor((done) => {
      alpha.on('remote-pet-snapshot', (pet) => {
        if (pet.petId === beta.identity.petId) done(pet);
      });
    });
    alpha.connect(`ws://127.0.0.1:${beta.serverPort}`);
    const initialBeta = await betaSeenByAlpha;
    assert.equal(initialBeta.asset.hash, asset.hash);
    assert.equal(initialBeta.asset.profile.name, 'Test Pet');
    assert.equal('launcher' in initialBeta.asset.profile, false);

    const alphaSeenByBeta = waitFor((done) => {
      beta.on('remote-pet-snapshot', (pet) => {
        if (pet.petId === alpha.identity.petId) done(pet);
      });
    });
    alpha.updateLocalPet(snapshot(1, 0.3, 'sling-ready'));
    const receivedAlpha = await alphaSeenByBeta;
    assert.equal(receivedAlpha.ownerId, alpha.identity.userId);
    assert.equal(receivedAlpha.state, 'sling-ready');
    assert.equal('slingSpace' in receivedAlpha, false);
    assert.equal(beta.status().remotePetCount, 1);

    const alphaUpdateSeenByBeta = waitFor((done) => {
      beta.on('remote-pet-snapshot', (pet) => {
        if (pet.petId === alpha.identity.petId && pet.seq === 2) done(pet);
      });
    });
    alpha.updateLocalPet(snapshot(2, 0.42));
    const updatedAlpha = await alphaUpdateSeenByBeta;
    assert.equal(updatedAlpha.space.u, 0.42);

    const changedAssetSeenByBeta = waitFor((done) => {
      beta.on('remote-pet-snapshot', (pet) => {
        if (pet.petId === alpha.identity.petId && pet.asset?.hash === 'changed-asset') done(pet);
      });
    });
    assert.equal(alpha.setAsset({
      hash: 'changed-asset',
      dataUrl: asset.dataUrl,
      profile: {
        version: 1,
        name: 'Changed Pet'
      }
    }), true);
    assert.equal((await changedAssetSeenByBeta).asset.profile.name, 'Changed Pet');

    const interactionSeenByBeta = waitFor((done) => {
      beta.on('pet-interaction', (event) => {
        if (event.targetPetId === beta.identity.petId) done(event);
      });
    });
    alpha.sendInteraction(beta.identity.petId, 'heart');
    assert.equal((await interactionSeenByBeta).action, 'heart');

    assert.equal(alpha.status().remotePetCount, 1);
    assert.equal(beta.status().inboundCount, 1);
    process.stdout.write('network smoke test passed\n');
  } finally {
    await Promise.all([alpha.shutdown(), beta.shutdown()]);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
