# CLAUDE.md

## PERMANENT RULE — Lightweight Rendering

WorldForge is an authoring tool, not a replacement Minecraft renderer.

- Simple blocks: texture or representative color.
- Complex/modded blocks: lightweight cube or bounding box.
- Mobs: generic placeholder, approximate hitbox, entity ID and configurable color.
- Large structures: simplified geometry or bounding volume.
- Calamidade effects: markers or simplified previews.
- Full models, animations, shaders and custom rendering remain the responsibility of native Minecraft.

Prefer instancing, bounded caches and lightweight representations. Never require reproducing arbitrary mod renderers.
Visual simplification must not change exported IDs, blockstates, spawn rules, structures or gameplay data.
Prioritize performance over visual fidelity in the editor. Native Minecraft provides high-fidelity validation.
