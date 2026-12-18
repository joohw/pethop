import type { Client } from '../src/client-contract';

// Compiled by check:ui only. A weakened signature makes @ts-expect-error fail.
export async function checkClient(client: Client) {
  const reply = await client.invoke('network.setDisplayName', { value: 'A' });
  if (reply.ok) reply.value.displayName.trim();
  client.on('pets.changed', pets => pets.map(pet => pet.id));
  client.subscribe(state => state.identity.petId.trim());
  // @ts-expect-error unknown command
  await client.invoke('network.setName', { value: 'A' });
  // @ts-expect-error required payload
  await client.invoke('pet.activate');
  // @ts-expect-error invalid payload type
  await client.invoke('settings.setAvoidSystemBars', { enabled: 'yes' });
  // @ts-expect-error wrong topic payload
  client.on('network.status', (value: string) => value.trim());
  // @ts-expect-error command results are specific to the method
  if (reply.ok) reply.value.pets;
}
