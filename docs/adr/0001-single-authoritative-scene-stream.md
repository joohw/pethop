---
status: accepted
---

# Use one authoritative actor stream per scene context

Each `Scene Context + Pet` pair has exactly one authoritative state stream: owner snapshots in the Default Desktop Scene and session-host actor frames in a Shared Game Session. Presence messages may advertise scene and animation information but cannot compete with an established authority stream for position; prediction is a presentation overlay and never mutates the retained replica. This keeps low-latency local feedback without allowing desktop snapshots, owner poses, and session authority frames to overwrite one another during scene transitions.
