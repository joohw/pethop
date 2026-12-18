---
status: accepted
---

# Use one authoritative actor stream per scene context

Each `Scene Context + Pet` pair has exactly one authoritative state stream: currently the owner's snapshots in the Default Desktop Scene. Presence messages may advertise optional scene and animation information but cannot compete with the owner stream for position; prediction is a presentation overlay and never mutates the retained replica. Any future shared scene must follow the same single-authority rule and must not let late desktop snapshots, owner poses, or other scene messages overwrite its authority stream.
