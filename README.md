# AI Virtual Company

A local-first platform where the CEO (you) runs a virtual company of AI employees through a **3D virtual office**, a command-center dashboard, a chat/meeting center, and a CLI (`company-ai`).

> Status: **documentation phase**. No product code exists yet. See [DEVELOPMENT_STATUS.md](DEVELOPMENT_STATUS.md).

## Document map
| Doc | Purpose |
|---|---|
| [PROJECT_VISION.md](PROJECT_VISION.md) | Why, goals, non-goals, principles |
| [docs/architecture/ARCHITECTURE.md](docs/architecture/ARCHITECTURE.md) | Services, boundaries, diagrams, ports, decisions |
| [docs/architecture/VIRTUAL_OFFICE_DESIGN.md](docs/architecture/VIRTUAL_OFFICE_DESIGN.md) | 3D office, avatars, office-state service |
| [docs/architecture/DATABASE_DESIGN.md](docs/architecture/DATABASE_DESIGN.md) | Domain model and schema plan |
| [docs/architecture/IMPLEMENTATION_ROADMAP.md](docs/architecture/IMPLEMENTATION_ROADMAP.md) | Phases, vertical slice, exit criteria |
| [DEVELOPMENT_STATUS.md](DEVELOPMENT_STATUS.md) | Living status, risks, open decisions |

## Reference material
`apps/office-prototype/` is a **clone** of the live CODERSTUFF HQ site (`E:\coderstaff\site`, untouched). It is the visual/layout reference for the 3D office and will be ported to React + React Three Fiber.
