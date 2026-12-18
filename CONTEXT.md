# Pethop Scene Context

Pethop presents one local pet across mutually exclusive desktop and shared-world contexts while preserving its identity and assets between them.

## Language

**Scene**:
A coordinate space and rule set in which pets are simulated and presented.
_Avoid_: Mode, page, main scene

**Default Desktop Scene**:
The persistent owner-authoritative scene representing pets on physical displays when no shared game scene is active.
_Avoid_: Main scene, lobby

**Shared Game Session**:
Historical term for a non-desktop shared scene. The current desktop release does not ship playable mini-games; the transport layer keeps `game.event` envelope compatibility for future scene extensions.
_Avoid_: Room

**Scene Context**:
The identity, lifecycle, and authority policy of the single scene currently active on a client.
_Avoid_: Active game

**Authority**:
The participant entitled to decide an actor's canonical state in a scene context; this is the pet owner on the desktop and the session host in a shared game.
_Avoid_: Sender, controller

**Replica**:
A locally retained authoritative state stream for one pet in one scene context.
_Avoid_: Remote pet, display object

**Presentation**:
The interpolated and optionally predicted visual projection of a replica.
_Avoid_: State, replica

**Scene Command**:
A structured input intention addressed to an actor in a scene context.
_Avoid_: Action string, transform update
