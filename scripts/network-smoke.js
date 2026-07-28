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

function snapshot(sequence, x) {
  return {
    petId: 'local',
    ownerId: 'local',
    seq: sequence,
    state: 'idle',
    direction: 1,
    space: {
      displayIndex: 0,
      displayRole: 'primary',
      u: x,
      v: 0.5,
      velocityU: 0,
      velocityV: 0
    },
    slingSpace: {
      displayIndex: 0,
      displayRole: 'primary',
      u: 0.1,
      v: 0.9,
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
    dataUrl: 'data:image/png;base64,iVBORw0KGgo='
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
    assert.equal((await betaSeenByAlpha).asset.hash, asset.hash);

    const alphaSeenByBeta = waitFor((done) => {
      beta.on('remote-pet-snapshot', (pet) => {
        if (pet.petId === alpha.identity.petId) done(pet);
      });
    });
    alpha.updateLocalPet(snapshot(1, 0.3));
    const receivedAlpha = await alphaSeenByBeta;
    assert.equal(receivedAlpha.ownerId, alpha.identity.userId);
    assert.equal(receivedAlpha.slingSpace.u, 0.1);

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
